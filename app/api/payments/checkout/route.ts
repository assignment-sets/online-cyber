import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import type { Json } from "@/lib/db/database.types";
import { getSupabaseAdmin } from "@/lib/db/supabase-admin";
import type { FieldErrors } from "@/lib/domain/validation";
import { logger } from "@/lib/logger";
import { getServiceNameFromSnapshot } from "@/lib/notifications/staff-events";
import {
  applySuccessfulWorkRequestPayment,
  createCashfreeUpiOrder,
  getConfiguredPaymentProviderName,
  getPaymentProvider,
  resolveAppBaseUrl,
} from "@/lib/payments";

const CheckoutBodySchema = z.object({
  requestId: z.string().uuid("requestId must be a valid UUID."),
  paymentType: z.enum(["advance", "balance", "full"]),
  simulatedOutcome: z.enum(["SUCCESS", "FAILED"]).optional(),
});

function toFieldErrors(issues: z.ZodIssue[]): FieldErrors {
  const fieldErrors: FieldErrors = {};
  for (const issue of issues) {
    const key = issue.path[0] ? String(issue.path[0]) : "request";
    if (!fieldErrors[key]) {
      fieldErrors[key] = [issue.message];
    } else {
      fieldErrors[key].push(issue.message);
    }
  }
  return fieldErrors;
}

function buildCashfreeOrderId(requestId: string): string {
  const compactReq = requestId.replace(/-/g, "").slice(0, 12);
  const entropy = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
  return `oc_${compactReq}_${entropy}`;
}

/**
 * POST /api/payments/checkout — Initiates or executes a one-time advance, balance, or full checkout.
 * - In "mock" mode: deterministically completes synchronously.
 * - In "cashfree" mode: computes dynamic amount server-side, creates a UPI-only Cashfree order,
 *   records a PENDING payment row, and returns paymentSessionId for the browser Drop-in modal.
 */
export async function POST(request: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 }
    );
  }

  const parsed = CheckoutBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Validation failed",
        fieldErrors: toFieldErrors(parsed.error.issues),
      },
      { status: 400 }
    );
  }

  const { requestId, paymentType, simulatedOutcome } = parsed.data;

  try {
    const supabase = getSupabaseAdmin();
    const { data: workRequest, error: fetchError } = await supabase
      .from("work_requests")
      .select(
        "id, token, status, service_snapshot, customer_phone, customer_email, total_amount_paise, advance_required_paise, amount_paid_paise, files_purged_at"
      )
      .eq("id", requestId)
      .maybeSingle();

    if (fetchError) {
      throw new Error(`Failed to load work request: ${fetchError.message}`);
    }

    if (!workRequest) {
      return NextResponse.json(
        { error: "Work request not found." },
        { status: 404 }
      );
    }

    if (paymentType === "advance" && workRequest.files_purged_at !== null) {
      return NextResponse.json(
        {
          error:
            "Upload window expired for this draft. Please submit a fresh request.",
        },
        { status: 400 }
      );
    }

    let amountPaise = 0;
    if (paymentType === "advance") {
      if (
        workRequest.status === "DRAFT_AWAITING_ADVANCE" &&
        workRequest.amount_paid_paise < workRequest.advance_required_paise
      ) {
        amountPaise =
          workRequest.advance_required_paise - workRequest.amount_paid_paise;
      }
    } else if (
      workRequest.status === "COMPLETED" &&
      workRequest.amount_paid_paise < workRequest.total_amount_paise
    ) {
      amountPaise =
        workRequest.total_amount_paise - workRequest.amount_paid_paise;
    }

    if (amountPaise <= 0) {
      return NextResponse.json(
        { error: "No payment due for this request in its current state." },
        { status: 400 }
      );
    }

    const providerName = getConfiguredPaymentProviderName();

    if (providerName === "cashfree") {
      const orderId = buildCashfreeOrderId(requestId);
      const baseUrl = resolveAppBaseUrl();
      const serviceName = getServiceNameFromSnapshot(
        workRequest.service_snapshot
      );

      const order = await createCashfreeUpiOrder({
        orderId,
        amountPaise,
        customerId: requestId,
        customerPhone: workRequest.customer_phone,
        customerEmail: workRequest.customer_email,
        notifyUrl: baseUrl ? `${baseUrl}/api/payments/webhook` : null,
        returnUrl: baseUrl
          ? `${baseUrl}/track?order_id=${encodeURIComponent(orderId)}`
          : null,
        orderNote: `${serviceName} (${paymentType})`,
      });

      const { error: pendingInsertError } = await supabase
        .from("payments")
        .insert({
          request_id: requestId,
          payment_type: paymentType,
          provider: "cashfree",
          provider_ref: order.orderId,
          amount_paise: amountPaise,
          status: "PENDING",
          completed_at: null,
          metadata: {
            cf_order_id: order.cfOrderId,
            payment_session_id: order.paymentSessionId,
            environment: order.environment,
            payment_methods: "upi",
          } as Json,
        });

      if (pendingInsertError) {
        throw new Error(
          `Failed to record pending Cashfree payment: ${pendingInsertError.message}`
        );
      }

      return NextResponse.json(
        {
          status: "PENDING",
          provider: "cashfree",
          orderId: order.orderId,
          paymentSessionId: order.paymentSessionId,
          environment: order.environment,
        },
        { status: 200 }
      );
    }

    const result = await getPaymentProvider().processOneTimeCheckout({
      requestId,
      paymentType,
      amountPaise,
      currency: "INR",
      simulatedOutcome,
    });

    const { error: paymentInsertError } = await supabase
      .from("payments")
      .insert({
        request_id: requestId,
        payment_type: paymentType,
        provider: result.provider,
        provider_ref: result.providerRef,
        amount_paise: result.amountPaise,
        status: result.status,
        completed_at: result.status === "SUCCESS" ? result.completedAt : null,
        metadata: (result.metadata ?? {}) as Json,
      });

    if (paymentInsertError) {
      throw new Error(
        `Failed to record payment transaction: ${paymentInsertError.message}`
      );
    }

    if (result.status === "FAILED") {
      return NextResponse.json(
        {
          status: "FAILED",
          error: result.failureReason ?? "Payment failed",
          paymentRef: result.providerRef,
        },
        { status: 402 }
      );
    }

    const payload = await applySuccessfulWorkRequestPayment({
      workRequest,
      paymentType,
      amountPaise,
      paymentRef: result.providerRef,
    });

    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    logger.error("Payment checkout failed", {
      requestId,
      paymentType,
      error: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json(
      { error: "Failed to process payment checkout." },
      { status: 500 }
    );
  }
}
