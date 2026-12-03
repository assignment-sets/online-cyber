import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logger } from "@/lib/logger";
import {
  type CashfreePaymentAttempt,
  fetchCashfreeOrder,
  fetchCashfreeOrderPayments,
  finalizeCashfreePayment,
} from "@/lib/payments";

const VerifyBodySchema = z.object({
  orderId: z
    .string()
    .trim()
    .min(3, "orderId is required.")
    .max(64, "orderId is too long."),
});

const TERMINAL_FAILED_ORDER_STATUSES = new Set([
  "EXPIRED",
  "TERMINATED",
  "TERMINATION_REQUESTED",
]);

function pickLatestAttempt(
  attempts: CashfreePaymentAttempt[]
): CashfreePaymentAttempt | null {
  if (attempts.length === 0) {
    return null;
  }

  return [...attempts].sort((a, b) => {
    const timeA = Date.parse(a.paymentTime ?? "") || 0;
    const timeB = Date.parse(b.paymentTime ?? "") || 0;
    return timeB - timeA;
  })[0];
}

async function finalizeSuccessAndRespond(params: {
  orderId: string;
  orderAmountPaise: number;
  metadata: Record<string, unknown>;
}) {
  const result = await finalizeCashfreePayment({
    orderId: params.orderId,
    outcome: "SUCCESS",
    expectedAmountPaise: params.orderAmountPaise,
    providerMetadata: params.metadata,
  });

  if (!result.found) {
    return NextResponse.json(
      { error: "Payment order not found." },
      { status: 404 }
    );
  }

  if ("amountMismatch" in result) {
    logger.error("Cashfree verify amount mismatch", {
      orderId: params.orderId,
      expectedPaise: result.expectedPaise,
      receivedPaise: result.receivedPaise,
    });
    return NextResponse.json(
      { error: "Order amount mismatch during verification." },
      { status: 400 }
    );
  }

  return NextResponse.json(result, { status: 200 });
}

/**
 * POST /api/payments/verify — Authoritatively verifies a Cashfree order via PGFetchOrder
 * (and PGOrderFetchPayments for ACTIVE orders) and idempotently updates payment state.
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

  const parsed = VerifyBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid orderId." },
      { status: 400 }
    );
  }

  const { orderId } = parsed.data;

  try {
    const order = await fetchCashfreeOrder(orderId);

    if (order.orderStatus === "PAID") {
      return finalizeSuccessAndRespond({
        orderId,
        orderAmountPaise: order.orderAmountPaise,
        metadata: {
          cf_order_id: order.cfOrderId,
          order_status: order.orderStatus,
          verified_via: "pg_fetch_order",
        },
      });
    }

    if (TERMINAL_FAILED_ORDER_STATUSES.has(order.orderStatus)) {
      const failResult = await finalizeCashfreePayment({
        orderId,
        outcome: "FAILED",
        providerMetadata: {
          cf_order_id: order.cfOrderId,
          order_status: order.orderStatus,
          verified_via: "pg_fetch_order",
        },
      });

      if (!failResult.found) {
        return NextResponse.json(
          { error: "Payment order not found." },
          { status: 404 }
        );
      }

      return NextResponse.json(
        {
          status: "FAILED",
          paymentStatus: "FAILED",
          error: "Payment expired or was terminated before completion.",
          paymentRef: orderId,
          orderStatus: order.orderStatus,
        },
        { status: 402 }
      );
    }

    // Order is still ACTIVE — inspect actual attempt payment_status to distinguish
    // bank-pending vs failed vs user-dropped.
    const attempts = await fetchCashfreeOrderPayments(orderId);
    const successAttempt = attempts.find((a) => a.paymentStatus === "SUCCESS");
    if (successAttempt) {
      return finalizeSuccessAndRespond({
        orderId,
        orderAmountPaise: order.orderAmountPaise,
        metadata: {
          cf_order_id: order.cfOrderId,
          cf_payment_id: successAttempt.cfPaymentId,
          payment_status: "SUCCESS",
          payment_group: successAttempt.paymentGroup ?? undefined,
          bank_reference: successAttempt.bankReference ?? undefined,
          verified_via: "pg_fetch_payments",
        },
      });
    }

    const latestAttempt = pickLatestAttempt(attempts);
    const latestStatus = latestAttempt?.paymentStatus ?? "USER_DROPPED";

    if (latestStatus === "PENDING") {
      return NextResponse.json(
        {
          status: "PENDING",
          paymentStatus: "PENDING",
          paymentRef: orderId,
          orderStatus: order.orderStatus,
          message:
            "Your UPI payment is awaiting bank confirmation. Cashfree will settle it automatically — wait a few seconds and click Recheck Status before paying again.",
        },
        { status: 202 }
      );
    }

    const attemptMetadata = {
      cf_order_id: order.cfOrderId,
      cf_payment_id: latestAttempt?.cfPaymentId || undefined,
      payment_status: latestStatus,
      payment_group: latestAttempt?.paymentGroup ?? undefined,
      verified_via: "pg_fetch_payments",
    };

    const failResult = await finalizeCashfreePayment({
      orderId,
      outcome: "FAILED",
      providerMetadata: attemptMetadata,
    });

    if (!failResult.found) {
      return NextResponse.json(
        { error: "Payment order not found." },
        { status: 404 }
      );
    }

    if (latestStatus === "FAILED") {
      return NextResponse.json(
        {
          status: "FAILED",
          paymentStatus: "FAILED",
          paymentRef: orderId,
          orderStatus: order.orderStatus,
          error: "Your UPI payment failed. No money was charged — please try again.",
        },
        { status: 402 }
      );
    }

    // USER_DROPPED, CANCELLED, VOID, NOT_ATTEMPTED, or empty attempts
    return NextResponse.json(
      {
        status: "USER_DROPPED",
        paymentStatus: latestStatus,
        paymentRef: orderId,
        orderStatus: order.orderStatus,
        message:
          "Payment was cancelled or not completed. No money was charged — you can try again.",
      },
      { status: 409 }
    );
  } catch (error) {
    logger.error("Cashfree payment verify failed", {
      orderId,
      error: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json(
      { error: "Failed to verify payment status." },
      { status: 500 }
    );
  }
}
