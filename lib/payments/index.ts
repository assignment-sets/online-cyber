import { MockPaymentProvider } from "./mock-provider";
import type { ConfiguredPaymentProvider, PaymentProvider } from "./types";

export type {
  CashfreeEnvironment,
  CashfreeOrderInitPayload,
  CheckoutRequest,
  CheckoutResult,
  CheckoutSuccessPayload,
  ConfiguredPaymentProvider,
  FailurePaymentStatus,
  NonSuccessPaymentStatus,
  PaymentOutcome,
  PaymentProvider,
  PaymentStatus,
  PaymentType,
} from "./types";
export {
  PAYMENT_STATUSES,
  normalizeCashfreePaymentStatus,
} from "./types";
export { MockPaymentProvider } from "./mock-provider";
export type { CashfreePaymentAttempt } from "./cashfree-client";
export {
  createCashfreeClient,
  createCashfreeUpiOrder,
  fetchCashfreeOrder,
  fetchCashfreeOrderPayments,
  getCashfreeEnv,
  isCashfreeOrderAlreadyExistsError,
  paiseToInrAmount,
  resolveAppBaseUrl,
  sanitizeCustomerPhone,
  verifyCashfreeWebhookSignature,
} from "./cashfree-client";
export type {
  CashfreeAttemptRecord,
  ReconcilePaymentCandidate,
} from "./finalize";
export {
  applySuccessfulWorkRequestPayment,
  finalizeCashfreePayment,
  mergeAttemptHistory,
  reconcilePendingCashfreePayments,
  syncCashfreeAttempts,
  toCashfreeAttemptRecord,
} from "./finalize";

/**
 * Resolves the configured payment provider name from PAYMENT_PROVIDER env var.
 * Defaults to "mock" when unset or empty.
 */
export function getConfiguredPaymentProviderName(): ConfiguredPaymentProvider {
  const raw = process.env.PAYMENT_PROVIDER?.trim();
  const providerName = raw ? raw.toLowerCase() : "mock";

  switch (providerName) {
    case "mock":
    case "cashfree":
      return providerName;
    default:
      throw new Error(
        `Unsupported or unconfigured payment provider: "${providerName}". Supported providers: mock, cashfree.`
      );
  }
}

/**
 * Resolves the synchronous PaymentProvider implementation when using "mock".
 */
export function getPaymentProvider(): PaymentProvider {
  const providerName = getConfiguredPaymentProviderName();

  switch (providerName) {
    case "mock":
      return new MockPaymentProvider();
    default:
      throw new Error(
        `Unsupported or unconfigured payment provider: "${providerName}". Supported providers: mock.`
      );
  }
}
