export const PAYMENT_STATUSES = [
  "PENDING",
  "SUCCESS",
  "FAILED",
  "USER_DROPPED",
] as const;

export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
export type NonSuccessPaymentStatus = Exclude<PaymentStatus, "SUCCESS">;
export type FailurePaymentStatus = Exclude<PaymentStatus, "SUCCESS" | "PENDING">;

const PAYMENT_STATUS_SET = new Set<string>(PAYMENT_STATUSES);

/**
 * Normalizes a raw Cashfree payment/order status string into one of the
 * 4 core application statuses (PENDING, SUCCESS, FAILED, USER_DROPPED).
 * EXPIRED and rare gateway states (CANCELLED, VOID, NOT_ATTEMPTED, FLAGGED,
 * INCOMPLETE, TERMINATED) collapse into FAILED.
 */
export function normalizeCashfreePaymentStatus(
  rawStatus?: string | null,
  fallback: PaymentStatus = "FAILED"
): PaymentStatus {
  const normalized = rawStatus?.trim().toUpperCase();
  if (!normalized) {
    return fallback;
  }
  if (PAYMENT_STATUS_SET.has(normalized)) {
    return normalized as PaymentStatus;
  }
  return "FAILED";
}

export type PaymentOutcome = "SUCCESS" | "FAILED";

export type PaymentType = "advance" | "balance" | "full";

export type ConfiguredPaymentProvider = "mock" | "cashfree";

export type CashfreeEnvironment = "sandbox" | "production";

export interface CheckoutRequest {
  requestId: string;
  paymentType: PaymentType;
  amountPaise: number;
  currency: "INR";
  simulatedOutcome?: PaymentOutcome;
  metadata?: Record<string, unknown>;
}

export interface CheckoutResult {
  provider: string;
  providerRef: string;
  status: PaymentOutcome;
  amountPaise: number;
  completedAt: string;
  failureReason?: string;
  metadata?: Record<string, unknown>;
}

export interface CheckoutSuccessPayload {
  status: "SUCCESS";
  paymentRef: string;
  token: string | null;
  requestStatus: string;
  totalAmountPaise: number;
  amountPaidPaise: number;
  balanceDuePaise: number;
}

export interface CashfreeOrderInitPayload {
  status: "PENDING";
  provider: "cashfree";
  orderId: string;
  paymentSessionId: string;
  environment: CashfreeEnvironment;
}

export interface PaymentProvider {
  readonly name: string;
  processOneTimeCheckout(req: CheckoutRequest): Promise<CheckoutResult>;
}
