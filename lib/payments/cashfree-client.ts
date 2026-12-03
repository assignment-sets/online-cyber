import crypto from "node:crypto";
import {
  Cashfree,
  CFEnvironment,
  type CreateOrderRequest,
} from "cashfree-pg";
import type { CashfreeEnvironment } from "./types";

const FALLBACK_CUSTOMER_PHONE = "9999999999";

export interface CreateCashfreeUpiOrderInput {
  orderId: string;
  amountPaise: number;
  customerId: string;
  customerPhone?: string | null;
  customerEmail?: string | null;
  notifyUrl?: string | null;
  returnUrl?: string | null;
  orderNote?: string;
}

export interface CreateCashfreeUpiOrderResult {
  cfOrderId: string;
  orderId: string;
  paymentSessionId: string;
  orderStatus: string;
  environment: CashfreeEnvironment;
}

export interface CashfreeOrderStatusResult {
  cfOrderId: string;
  orderId: string;
  orderStatus: string;
  orderAmountPaise: number;
  paymentSessionId?: string | null;
}

/**
 * Returns true when a Cashfree SDK error represents HTTP 409 / order_already_exists
 * (e.g. a same-millisecond multi-tab race creating the same deterministic order_id).
 */
export function isCashfreeOrderAlreadyExistsError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }

  const record = error as {
    status?: number;
    response?: {
      status?: number;
      data?: {
        code?: string;
      };
    };
  };

  if (record.response?.status === 409 || record.status === 409) {
    return true;
  }

  const code = record.response?.data?.code?.toLowerCase() ?? "";
  return code === "order_already_exists";
}

export interface CashfreePaymentAttempt {
  cfPaymentId: string;
  paymentStatus: string;
  paymentGroup?: string | null;
  bankReference?: string | null;
  paymentTime?: string | null;
}

/**
 * Resolves Cashfree target environment. Defaults to "sandbox" unless
 * CASHFREE_ENV is explicitly set to "production".
 */
export function getCashfreeEnv(): CashfreeEnvironment {
  const raw = process.env.CASHFREE_ENV?.trim().toLowerCase();
  return raw === "production" ? "production" : "sandbox";
}

/**
 * Builds an authenticated Cashfree v6 server SDK client from environment variables.
 */
export function createCashfreeClient(): Cashfree {
  const appId = process.env.CASHFREE_APP_ID?.trim();
  const secretKey = process.env.CASHFREE_SECRET_KEY?.trim();

  if (!appId || !secretKey) {
    throw new Error(
      "Cashfree credentials missing: CASHFREE_APP_ID and CASHFREE_SECRET_KEY must be set."
    );
  }

  const env = getCashfreeEnv();
  return new Cashfree(
    env === "production" ? CFEnvironment.PRODUCTION : CFEnvironment.SANDBOX,
    appId,
    secretKey
  );
}

/**
 * Resolves a public HTTPS origin for Cashfree notify_url / return_url.
 * Returns null for localhost or non-HTTPS URLs so sandbox local dev never sends invalid webhook URLs.
 */
export function resolveAppBaseUrl(): string | null {
  const candidates = [
    process.env.APP_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
    process.env.VERCEL_URL,
  ];

  for (const candidate of candidates) {
    const trimmed = candidate?.trim();
    if (!trimmed) {
      continue;
    }

    const withScheme =
      trimmed.startsWith("http://") || trimmed.startsWith("https://")
        ? trimmed
        : `https://${trimmed}`;

    try {
      const url = new URL(withScheme);
      const isLocalHost =
        url.hostname === "localhost" ||
        url.hostname === "127.0.0.1" ||
        url.hostname === "0.0.0.0";

      if (url.protocol !== "https:" || isLocalHost) {
        continue;
      }

      return url.origin;
    } catch {
      continue;
    }
  }

  return null;
}

/**
 * Cashfree requires a 10-digit customer_phone on order creation.
 * Falls back to a safe placeholder when a customer only provides email.
 */
export function sanitizeCustomerPhone(
  phone: string | null | undefined
): string {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (digits.length >= 10) {
    return digits.slice(-10);
  }
  return FALLBACK_CUSTOMER_PHONE;
}

/**
 * Converts integer paise to INR rupees (2 decimal places max).
 */
export function paiseToInrAmount(amountPaise: number): number {
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
    throw new Error("amountPaise must be a positive integer.");
  }
  return Number((amountPaise / 100).toFixed(2));
}

/**
 * Creates a Cashfree order restricted exclusively to UPI payment methods.
 */
export async function createCashfreeUpiOrder(
  input: CreateCashfreeUpiOrderInput
): Promise<CreateCashfreeUpiOrderResult> {
  const cashfree = createCashfreeClient();
  const environment = getCashfreeEnv();

  const orderMeta: NonNullable<CreateOrderRequest["order_meta"]> = {
    payment_methods: "upi",
    ...(input.notifyUrl ? { notify_url: input.notifyUrl } : {}),
    ...(input.returnUrl ? { return_url: input.returnUrl } : {}),
  };

  const request: CreateOrderRequest = {
    order_id: input.orderId,
    order_amount: paiseToInrAmount(input.amountPaise),
    order_currency: "INR",
    customer_details: {
      customer_id: input.customerId,
      customer_phone: sanitizeCustomerPhone(input.customerPhone),
      ...(input.customerEmail?.trim()
        ? { customer_email: input.customerEmail.trim() }
        : {}),
    },
    order_meta: orderMeta,
    ...(input.orderNote ? { order_note: input.orderNote } : {}),
  };

  const response = await cashfree.PGCreateOrder(request);
  const data = response.data;

  if (!data?.payment_session_id || !data?.order_id) {
    throw new Error("Cashfree PGCreateOrder response missing payment_session_id.");
  }

  return {
    cfOrderId: String(data.cf_order_id ?? ""),
    orderId: data.order_id,
    paymentSessionId: data.payment_session_id,
    orderStatus: String(data.order_status ?? "ACTIVE"),
    environment,
  };
}

/**
 * Fetches authoritative order status and amount directly from Cashfree servers.
 */
export async function fetchCashfreeOrder(
  orderId: string
): Promise<CashfreeOrderStatusResult> {
  const cashfree = createCashfreeClient();
  const response = await cashfree.PGFetchOrder(orderId);
  const data = response.data;

  if (!data?.order_id) {
    throw new Error(`Cashfree PGFetchOrder returned empty data for ${orderId}.`);
  }

  return {
    cfOrderId: String(data.cf_order_id ?? ""),
    orderId: data.order_id,
    orderStatus: String(data.order_status ?? ""),
    orderAmountPaise: Math.round(Number(data.order_amount ?? 0) * 100),
    paymentSessionId: data.payment_session_id ?? null,
  };
}

/**
 * Fetches all payment attempts for a Cashfree order so ACTIVE orders can
 * surface exact attempt states (PENDING, USER_DROPPED, FAILED, SUCCESS).
 */
export async function fetchCashfreeOrderPayments(
  orderId: string
): Promise<CashfreePaymentAttempt[]> {
  const cashfree = createCashfreeClient();
  const response = await cashfree.PGOrderFetchPayments(orderId);
  const attempts = Array.isArray(response.data) ? response.data : [];

  return attempts.map((attempt) => ({
    cfPaymentId: String(attempt.cf_payment_id ?? ""),
    paymentStatus: String(attempt.payment_status ?? ""),
    paymentGroup: attempt.payment_group ?? null,
    bankReference: attempt.bank_reference ?? null,
    paymentTime: attempt.payment_time ?? null,
  }));
}

/**
 * Verifies Cashfree webhook HMAC-SHA256 signature against the raw request body
 * using constant-time comparison and enforces a 5-minute timestamp replay window.
 * Throws if timestamp validation or signature verification fails.
 */
export function verifyCashfreeWebhookSignature(
  rawBody: string,
  signature: string,
  timestamp: string
): void {
  const secretKey = process.env.CASHFREE_SECRET_KEY?.trim();
  if (!secretKey) {
    throw new Error("CASHFREE_SECRET_KEY is not configured.");
  }

  const rawNumericTimestamp = Number(timestamp);
  if (!Number.isFinite(rawNumericTimestamp) || rawNumericTimestamp <= 0) {
    throw new Error("Invalid Cashfree webhook timestamp.");
  }

  // Cashfree normally sends epoch milliseconds (13 digits); normalize seconds if ever sent.
  const timestampMs =
    rawNumericTimestamp < 1e12
      ? rawNumericTimestamp * 1000
      : rawNumericTimestamp;
  const maxSkewMs = 5 * 60 * 1000;
  if (Math.abs(Date.now() - timestampMs) > maxSkewMs) {
    throw new Error(
      "Cashfree webhook timestamp outside allowed 5-minute window."
    );
  }

  const expected = crypto
    .createHmac("sha256", secretKey)
    .update(timestamp + rawBody)
    .digest("base64");
  const providedBuf = Buffer.from(signature, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");

  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    throw new Error("Generated signature and received signature did not match.");
  }
}
