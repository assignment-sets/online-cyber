import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/logger";
import {
  type CashfreeAttemptRecord,
  type NonSuccessPaymentStatus,
  finalizeCashfreePayment,
  normalizeCashfreePaymentStatus,
  syncCashfreeAttempts,
  verifyCashfreeWebhookSignature,
} from "@/lib/payments";

interface CashfreeWebhookPayload {
  type?: string;
  event_time?: string;
  data?: {
    order?: {
      order_id?: string;
      order_amount?: number;
      order_currency?: string;
      order_status?: string;
    };
    payment?: {
      cf_payment_id?: string | number;
      payment_status?: string;
      payment_group?: string;
      payment_amount?: number;
      payment_time?: string;
      bank_reference?: string | null;
    };
    error_details?: {
      error_code?: string;
      error_source?: string;
    };
  };
}

const TERMINAL_FAILED_ORDER_STATUSES = new Set([
  "EXPIRED",
  "TERMINATED",
  "TERMINATION_REQUESTED",
]);

const FAILED_PAYMENT_STATUSES = new Set([
  "FAILED",
  "USER_DROPPED",
  "CANCELLED",
  "VOID",
  "NOT_ATTEMPTED",
  "FLAGGED",
  "INCOMPLETE",
]);

/**
 * POST /api/payments/webhook — Receives Cashfree PG webhooks, verifies HMAC-SHA256
 * signature against the raw request body, and idempotently finalizes payment state.
 */
export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  const signature = request.headers.get("x-webhook-signature")?.trim();
  const timestamp = request.headers.get("x-webhook-timestamp")?.trim();

  if (!signature || !timestamp) {
    return NextResponse.json(
      { error: "Missing Cashfree webhook signature headers." },
      { status: 401 }
    );
  }

  try {
    verifyCashfreeWebhookSignature(rawBody, signature, timestamp);
  } catch (error) {
    logger.warn("Invalid Cashfree webhook signature", {
      error: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json(
      { error: "Invalid webhook signature." },
      { status: 401 }
    );
  }

  let payload: CashfreeWebhookPayload;
  try {
    payload = JSON.parse(rawBody) as CashfreeWebhookPayload;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON webhook payload." },
      { status: 400 }
    );
  }

  const eventType = payload.type ?? "";
  const orderId = payload.data?.order?.order_id;
  const orderAmount = payload.data?.order?.order_amount;
  const payment = payload.data?.payment;
  const idempotencyKey = request.headers.get("x-idempotency-key");

  if (!orderId) {
    return NextResponse.json({ received: true }, { status: 200 });
  }

  const attemptRecord: CashfreeAttemptRecord | null = payment?.cf_payment_id
    ? {
        cf_payment_id: String(payment.cf_payment_id),
        status:
          payment.payment_status ??
          (eventType === "PAYMENT_USER_DROPPED_WEBHOOK"
            ? "USER_DROPPED"
            : eventType === "PAYMENT_FAILED_WEBHOOK"
              ? "FAILED"
              : "UNKNOWN"),
        ...(payment.payment_group
          ? { payment_group: payment.payment_group }
          : {}),
        ...(payment.bank_reference
          ? { bank_reference: payment.bank_reference }
          : {}),
        updated_at:
          payment.payment_time ?? payload.event_time ?? new Date().toISOString(),
      }
    : null;
  const attempts = attemptRecord ? [attemptRecord] : [];

  try {
    if (
      eventType === "PAYMENT_SUCCESS_WEBHOOK" &&
      payment?.payment_status === "SUCCESS"
    ) {
      const expectedAmountPaise =
        typeof orderAmount === "number" && Number.isFinite(orderAmount)
          ? Math.round(orderAmount * 100)
          : undefined;

      const result = await finalizeCashfreePayment({
        orderId,
        outcome: "SUCCESS",
        expectedAmountPaise,
        attempts,
        providerMetadata: {
          cf_payment_id: payment.cf_payment_id
            ? String(payment.cf_payment_id)
            : undefined,
          payment_status: payment.payment_status,
          payment_group: payment.payment_group,
          bank_reference: payment.bank_reference ?? undefined,
          webhook_event_type: eventType,
          webhook_idempotency_key: idempotencyKey ?? undefined,
          verified_via: "webhook",
        },
      });

      if (!result.found) {
        logger.warn("Cashfree webhook referenced unknown orderId", {
          orderId,
          eventType,
        });
      } else if ("amountMismatch" in result) {
        logger.error("Cashfree webhook amount mismatch", {
          orderId,
          expectedPaise: result.expectedPaise,
          receivedPaise: result.receivedPaise,
        });
        return NextResponse.json(
          { error: "Order amount mismatch." },
          { status: 400 }
        );
      }

      return NextResponse.json({ received: true }, { status: 200 });
    }

    if (
      eventType === "PAYMENT_SUCCESS_WEBHOOK" &&
      payment?.payment_status === "PENDING"
    ) {
      await syncCashfreeAttempts({
        orderId,
        attempts,
        nextStatus: "PENDING",
        latestStatusMetadata: {
          cf_payment_id: payment.cf_payment_id
            ? String(payment.cf_payment_id)
            : undefined,
          payment_status: payment.payment_status,
          payment_group: payment.payment_group,
          webhook_event_type: eventType,
          webhook_idempotency_key: idempotencyKey ?? undefined,
          verified_via: "webhook",
        },
      });

      return NextResponse.json({ received: true }, { status: 200 });
    }

    const orderStatus = payload.data?.order?.order_status ?? "";
    if (
      eventType === "ORDER_EXPIRED_WEBHOOK" ||
      TERMINAL_FAILED_ORDER_STATUSES.has(orderStatus)
    ) {
      const rawStatus = payment?.payment_status ?? (orderStatus || "EXPIRED");

      await finalizeCashfreePayment({
        orderId,
        outcome: "FAILED",
        failureStatus: "FAILED",
        attempts,
        providerMetadata: {
          order_status: orderStatus || "EXPIRED",
          payment_status: "FAILED",
          raw_payment_status: rawStatus,
          webhook_event_type: eventType,
          webhook_idempotency_key: idempotencyKey ?? undefined,
          verified_via: "webhook",
        },
      });

      return NextResponse.json({ received: true }, { status: 200 });
    }

    const resolvedPaymentStatus =
      payment?.payment_status ??
      (eventType === "PAYMENT_USER_DROPPED_WEBHOOK"
        ? "USER_DROPPED"
        : eventType === "PAYMENT_FAILED_WEBHOOK"
          ? "FAILED"
          : undefined);

    if (
      eventType === "PAYMENT_FAILED_WEBHOOK" ||
      eventType === "PAYMENT_USER_DROPPED_WEBHOOK" ||
      (resolvedPaymentStatus &&
        FAILED_PAYMENT_STATUSES.has(resolvedPaymentStatus))
    ) {
      const normalizedStatus = normalizeCashfreePaymentStatus(
        resolvedPaymentStatus,
        "FAILED"
      );
      const nextStatus: NonSuccessPaymentStatus =
        normalizedStatus === "SUCCESS" ? "FAILED" : normalizedStatus;

      // Update attempt history AND set row status to one of the core non-SUCCESS states
      // (FAILED / USER_DROPPED / PENDING) while preserving raw_payment_status when collapsed.
      await syncCashfreeAttempts({
        orderId,
        attempts,
        nextStatus,
        latestStatusMetadata: {
          cf_payment_id: payment?.cf_payment_id
            ? String(payment.cf_payment_id)
            : undefined,
          payment_status: nextStatus,
          ...(resolvedPaymentStatus && resolvedPaymentStatus !== nextStatus
            ? { raw_payment_status: resolvedPaymentStatus }
            : {}),
          payment_group: payment?.payment_group,
          error_code: payload.data?.error_details?.error_code,
          webhook_event_type: eventType,
          webhook_idempotency_key: idempotencyKey ?? undefined,
          verified_via: "webhook",
        },
      });
    }

    return NextResponse.json({ received: true }, { status: 200 });
  } catch (error) {
    logger.error("Failed to process Cashfree webhook", {
      orderId,
      eventType,
      error: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json(
      { error: "Failed to process webhook." },
      { status: 500 }
    );
  }
}
