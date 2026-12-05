import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import type { Json } from "@/lib/db/database.types";
import { getSupabaseAdmin } from "@/lib/db/supabase-admin";
import type { FieldErrors } from "@/lib/domain/validation";
import { logger } from "@/lib/logger";
import { getServiceNameFromSnapshot } from "@/lib/notifications/staff-events";
import {
  type PaymentType,
  applySuccessfulWorkRequestPayment,
  createCashfreeUpiOrder,
  fetchCashfreeOrder,
  finalizeCashfreePayment,
  getCashfreeEnv,
  getConfiguredPaymentProviderName,
  getPaymentProvider,
  isCashfreeOrderAlreadyExistsError,
  resolveAppBaseUrl,
  syncCashfreeAttempts,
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

const TERMINAL_FAILED_ORDER_STATUSES = new Set([
  "EXPIRED",
  "TERMINATED",
  "TERMINATION_REQUESTED",
]);

function buildCashfreeOrderId(
  requestId: string,
  paymentType: PaymentType,
  attemptNumber = 1
): string {
  const compactReq = requestId.replace(/-/g, "");
  const suffix = attemptNumber > 1 ? `_${attemptNumber}` : "";
  return `oc_${compactReq}_${paymentType}${suffix}`;
}

function getMetadataString(
  metadata: Json | null | undefined,
  key: string
): string | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return null;
  }
  const value = (metadata as Record<string, unknown>)[key];
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function toCheckoutSuccessResponse(
  result: Extract<
    Awaited<ReturnType<typeof finalizeCashfreePayment>>,
    { status: "SUCCESS" }
  >
) {
  return NextResponse.json(
    {
      status: "SUCCESS" as const,
      paymentRef: result.paymentRef,
      token: result.token,
      requestStatus: result.requestStatus,
      totalAmountPaise: result.totalAmountPaise,
      amountPaidPaise: result.amountPaidPaise,
      balanceDuePaise: result.balanceDuePaise,
    },
    { status: 200 }
  );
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
      const { data: existingPayments, error: existingFetchError } =
        await supabase
          .from("payments")
          .select("id, provider_ref, status, amount_paise, metadata, created_at")
          .eq("provider", "cashfree")
          .eq("request_id", requestId)
          .eq("payment_type", paymentType)
          .order("created_at", { ascending: false });

      if (existingFetchError) {
        throw new Error(
          `Failed to check existing Cashfree payments: ${existingFetchError.message}`
        );
      }

      const environment = getCashfreeEnv();
      const existingList = existingPayments ?? [];
      const latestExisting = existingList[0];

      if (latestExisting && latestExisting.status !== "SUCCESS") {
        const existingOrder = await fetchCashfreeOrder(
          latestExisting.provider_ref
        );

        if (existingOrder.orderStatus === "PAID") {
          const finalized = await finalizeCashfreePayment({
            orderId: latestExisting.provider_ref,
            outcome: "SUCCESS",
            expectedAmountPaise: existingOrder.orderAmountPaise,
            providerMetadata: {
              cf_order_id: existingOrder.cfOrderId,
              order_status: existingOrder.orderStatus,
              verified_via: "checkout_reconcile",
            },
          });

          if ("amountMismatch" in finalized) {
            logger.error("Cashfree checkout reconcile amount mismatch", {
              orderId: latestExisting.provider_ref,
              expectedPaise: finalized.expectedPaise,
              receivedPaise: finalized.receivedPaise,
            });
            return NextResponse.json(
              { error: "Order amount mismatch during verification." },
              { status: 400 }
            );
          }

          if (finalized.found && finalized.status === "SUCCESS") {
            return toCheckoutSuccessResponse(finalized);
          }
        }

        if (existingOrder.orderStatus === "ACTIVE") {
          const reusableSessionId =
            existingOrder.paymentSessionId ??
            getMetadataString(latestExisting.metadata, "payment_session_id");

          if (
            reusableSessionId &&
            (existingOrder.orderAmountPaise === 0 ||
              existingOrder.orderAmountPaise === amountPaise)
          ) {
            if (latestExisting.status !== "PENDING") {
              await syncCashfreeAttempts({
                orderId: latestExisting.provider_ref,
                nextStatus: "PENDING",
                latestStatusMetadata: {
                  cf_order_id: existingOrder.cfOrderId,
                  order_status: existingOrder.orderStatus,
                  payment_status: "PENDING",
                },
              });
            }

            return NextResponse.json(
              {
                status: "PENDING",
                provider: "cashfree",
                orderId: latestExisting.provider_ref,
                paymentSessionId: reusableSessionId,
                environment,
              },
              { status: 200 }
            );
          }
        }

        if (TERMINAL_FAILED_ORDER_STATUSES.has(existingOrder.orderStatus)) {
          await finalizeCashfreePayment({
            orderId: latestExisting.provider_ref,
            outcome: "FAILED",
            failureStatus: "FAILED",
            providerMetadata: {
              cf_order_id: existingOrder.cfOrderId,
              order_status: existingOrder.orderStatus,
              payment_status: "FAILED",
              raw_payment_status: existingOrder.orderStatus,
              verified_via: "checkout_reconcile",
            },
          });
        }
      }

      const usedOrderIds = new Set(existingList.map((row) => row.provider_ref));
      let attemptNumber = 1;
      while (
        usedOrderIds.has(
          buildCashfreeOrderId(requestId, paymentType, attemptNumber)
        )
      ) {
        attemptNumber += 1;
      }

      const orderId = buildCashfreeOrderId(
        requestId,
        paymentType,
        attemptNumber
      );
      const baseUrl = resolveAppBaseUrl();
      const serviceName = getServiceNameFromSnapshot(
        workRequest.service_snapshot
      );

      let order: {
        cfOrderId: string;
        orderId: string;
        paymentSessionId: string;
        environment: typeof environment;
      };

      try {
        order = await createCashfreeUpiOrder({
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
      } catch (createError) {
        if (!isCashfreeOrderAlreadyExistsError(createError)) {
          throw createError;
        }

        const racedOrder = await fetchCashfreeOrder(orderId);

        const { error: raceInsertError } = await supabase
          .from("payments")
          .insert({
            request_id: requestId,
            payment_type: paymentType,
            provider: "cashfree",
            provider_ref: racedOrder.orderId,
            amount_paise: amountPaise,
            status: "PENDING",
            completed_at: null,
            metadata: {
              cf_order_id: racedOrder.cfOrderId,
              ...(racedOrder.paymentSessionId
                ? { payment_session_id: racedOrder.paymentSessionId }
                : {}),
              environment,
              payment_methods: "upi",
            } as Json,
          });

        if (raceInsertError && raceInsertError.code !== "23505") {
          throw new Error(
            `Failed to record concurrent Cashfree payment: ${raceInsertError.message}`
          );
        }

        if (racedOrder.orderStatus === "PAID") {
          const finalized = await finalizeCashfreePayment({
            orderId: racedOrder.orderId,
            outcome: "SUCCESS",
            expectedAmountPaise: racedOrder.orderAmountPaise,
            providerMetadata: {
              cf_order_id: racedOrder.cfOrderId,
              order_status: racedOrder.orderStatus,
              verified_via: "checkout_race_reconcile",
            },
          });

          if ("amountMismatch" in finalized) {
            logger.error("Cashfree checkout race reconcile amount mismatch", {
              orderId: racedOrder.orderId,
              expectedPaise: finalized.expectedPaise,
              receivedPaise: finalized.receivedPaise,
            });
            return NextResponse.json(
              { error: "Order amount mismatch during verification." },
              { status: 400 }
            );
          }

          if (finalized.found && finalized.status === "SUCCESS") {
            return toCheckoutSuccessResponse(finalized);
          }
        }

        if (racedOrder.orderStatus === "ACTIVE" && racedOrder.paymentSessionId) {
          return NextResponse.json(
            {
              status: "PENDING",
              provider: "cashfree",
              orderId: racedOrder.orderId,
              paymentSessionId: racedOrder.paymentSessionId,
              environment,
            },
            { status: 200 }
          );
        }

        throw createError;
      }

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

      if (pendingInsertError && pendingInsertError.code !== "23505") {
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
