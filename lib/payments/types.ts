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
