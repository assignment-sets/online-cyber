import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logger } from "@/lib/logger";
import {
  type CashfreeAttemptRecord,
  type CashfreePaymentAttempt,
  type NonSuccessPaymentStatus,
  fetchCashfreeOrder,
  fetchCashfreeOrderPayments,
  finalizeCashfreePayment,
  normalizeCashfreePaymentStatus,
  syncCashfreeAttempts,
  toCashfreeAttemptRecord,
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

function mapAttemptRecords(
  attempts: CashfreePaymentAttempt[]
): CashfreeAttemptRecord[] {
  return attempts
    .map((attempt) => toCashfreeAttemptRecord(attempt))
    .filter((record): record is CashfreeAttemptRecord => record !== null);
}

async function safeFetchOrderAttempts(
  orderId: string
): Promise<CashfreePaymentAttempt[]> {
  try {
    return await fetchCashfreeOrderPayments(orderId);
  } catch {
    return [];
  }
}

async function finalizeSuccessAndRespond(params: {
  orderId: string;
  orderAmountPaise: number;
  metadata: Record<string, unknown>;
  attempts?: CashfreeAttemptRecord[];
}) {
  const result = await finalizeCashfreePayment({
    orderId: params.orderId,
    outcome: "SUCCESS",
    expectedAmountPaise: params.orderAmountPaise,
    providerMetadata: params.metadata,
    attempts: params.attempts,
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
      const rawAttempts = await safeFetchOrderAttempts(orderId);
      const attemptRecords = mapAttemptRecords(rawAttempts);
      const successAttempt = rawAttempts.find(
        (attempt) => attempt.paymentStatus === "SUCCESS"
      );

      return finalizeSuccessAndRespond({
        orderId,
        orderAmountPaise: order.orderAmountPaise,
        attempts: attemptRecords,
        metadata: {
          cf_order_id: order.cfOrderId,
          order_status: order.orderStatus,
          ...(successAttempt?.cfPaymentId
            ? { cf_payment_id: successAttempt.cfPaymentId }
            : {}),
          ...(successAttempt?.paymentGroup
            ? { payment_group: successAttempt.paymentGroup }
            : {}),
          ...(successAttempt?.bankReference
            ? { bank_reference: successAttempt.bankReference }
            : {}),
          verified_via: "pg_fetch_order",
        },
      });
    }

    if (TERMINAL_FAILED_ORDER_STATUSES.has(order.orderStatus)) {
      const rawAttempts = await safeFetchOrderAttempts(orderId);
      const attemptRecords = mapAttemptRecords(rawAttempts);

      const failResult = await finalizeCashfreePayment({
        orderId,
        outcome: "FAILED",
        failureStatus: "FAILED",
        attempts: attemptRecords,
        providerMetadata: {
          cf_order_id: order.cfOrderId,
          order_status: order.orderStatus,
          payment_status: "FAILED",
          raw_payment_status: order.orderStatus,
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
    // bank-pending vs failed vs user-dropped while keeping the order row synced for retry.
    const attempts = await fetchCashfreeOrderPayments(orderId);
    const attemptRecords = mapAttemptRecords(attempts);
    const successAttempt = attempts.find((a) => a.paymentStatus === "SUCCESS");
    if (successAttempt) {
      return finalizeSuccessAndRespond({
        orderId,
        orderAmountPaise: order.orderAmountPaise,
        attempts: attemptRecords,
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
    const rawLatestStatus = latestAttempt?.paymentStatus;
    let nextRowStatus: NonSuccessPaymentStatus;
    if (attempts.length === 0) {
      nextRowStatus = "USER_DROPPED";
    } else {
      const normalized = normalizeCashfreePaymentStatus(
        rawLatestStatus,
        "FAILED"
      );
      nextRowStatus = normalized === "SUCCESS" ? "PENDING" : normalized;
    }

    const syncResult = await syncCashfreeAttempts({
      orderId,
      attempts: attemptRecords,
      nextStatus: nextRowStatus,
      latestStatusMetadata: {
        cf_order_id: order.cfOrderId,
        order_status: order.orderStatus,
        ...(latestAttempt?.cfPaymentId
          ? { cf_payment_id: latestAttempt.cfPaymentId }
          : {}),
        payment_status: nextRowStatus,
        ...(rawLatestStatus && rawLatestStatus !== nextRowStatus
          ? { raw_payment_status: rawLatestStatus }
          : {}),
        ...(latestAttempt?.paymentGroup
          ? { payment_group: latestAttempt.paymentGroup }
          : {}),
        verified_via: "pg_fetch_payments",
      },
    });

    if (!syncResult.found) {
      return NextResponse.json(
        { error: "Payment order not found." },
        { status: 404 }
      );
    }

    if (nextRowStatus === "PENDING") {
      return NextResponse.json(
        {
          status: "PENDING",
          paymentStatus: "PENDING",
          paymentRef: orderId,
          orderStatus: order.orderStatus,
          message:
            "Your UPI payment is awaiting bank confirmation. Wait a few seconds and click Recheck Status, or retry with another UPI app on this same order.",
        },
        { status: 202 }
      );
    }

    if (nextRowStatus === "USER_DROPPED") {
      return NextResponse.json(
        {
          status: "USER_DROPPED",
          paymentStatus: "USER_DROPPED",
          paymentRef: orderId,
          orderStatus: order.orderStatus,
          message:
            "Payment was cancelled or not completed. No money was charged — you can try again.",
        },
        { status: 409 }
      );
    }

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
