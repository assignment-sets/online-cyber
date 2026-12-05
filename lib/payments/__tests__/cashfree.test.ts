import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createCashfreeUpiOrder,
  getCashfreeEnv,
  getConfiguredPaymentProviderName,
  normalizeCashfreePaymentStatus,
  paiseToInrAmount,
  resolveAppBaseUrl,
  sanitizeCustomerPhone,
  verifyCashfreeWebhookSignature,
} from "@/lib/payments";

const { mockPgCreateOrder } = vi.hoisted(() => ({
  mockPgCreateOrder: vi.fn<
    (req: {
      order_id?: string;
      order_amount: number;
      order_currency: string;
      customer_details: Record<string, unknown>;
      order_meta?: Record<string, unknown>;
    }) => Promise<{
      data: {
        cf_order_id?: string;
        order_id?: string;
        payment_session_id?: string;
        order_status?: string;
      };
    }>
  >(),
}));

vi.mock("cashfree-pg", async (importOriginal) => {
  const actual = await importOriginal<typeof import("cashfree-pg")>();
  class MockedCashfree extends actual.Cashfree {
    override PGCreateOrder = (async (req: Parameters<typeof mockPgCreateOrder>[0]) =>
      mockPgCreateOrder(req)) as unknown as typeof actual.Cashfree.prototype.PGCreateOrder;
  }
  return {
    ...actual,
    Cashfree: MockedCashfree,
  };
});

const ORIGINAL_ENV = { ...process.env };

beforeEach(() => {
  process.env = { ...ORIGINAL_ENV };
  mockPgCreateOrder.mockReset();
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

describe("Cashfree helpers & configuration", () => {
  it("resolves provider name and environment safely", () => {
    delete process.env.PAYMENT_PROVIDER;
    expect(getConfiguredPaymentProviderName()).toBe("mock");

    process.env.PAYMENT_PROVIDER = "cashfree";
    expect(getConfiguredPaymentProviderName()).toBe("cashfree");

    delete process.env.CASHFREE_ENV;
    expect(getCashfreeEnv()).toBe("sandbox");

    process.env.CASHFREE_ENV = "production";
    expect(getCashfreeEnv()).toBe("production");

    process.env.CASHFREE_ENV = "sandbox";
    expect(getCashfreeEnv()).toBe("sandbox");
  });

  it("converts integer paise to INR rupees accurately", () => {
    expect(paiseToInrAmount(55000)).toBe(550);
    expect(paiseToInrAmount(27550)).toBe(275.5);
    expect(paiseToInrAmount(105)).toBe(1.05);
    expect(() => paiseToInrAmount(0)).toThrow(/positive integer/);
    expect(() => paiseToInrAmount(12.5)).toThrow(/positive integer/);
  });

  it("sanitizes customer phone to 10 digits with safe fallback", () => {
    expect(sanitizeCustomerPhone("+91 98765 43210")).toBe("9876543210");
    expect(sanitizeCustomerPhone("9123456789")).toBe("9123456789");
    expect(sanitizeCustomerPhone("")).toBe("9999999999");
    expect(sanitizeCustomerPhone(null)).toBe("9999999999");
  });

  it("resolves only public HTTPS origins for Cashfree notify_url/return_url", () => {
    delete process.env.APP_URL;
    delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
    delete process.env.VERCEL_URL;
    expect(resolveAppBaseUrl()).toBeNull();

    process.env.APP_URL = "http://localhost:3000";
    expect(resolveAppBaseUrl()).toBeNull();

    process.env.APP_URL = "https://online-cyber.vercel.app/";
    expect(resolveAppBaseUrl()).toBe("https://online-cyber.vercel.app");

    delete process.env.APP_URL;
    process.env.VERCEL_PROJECT_PRODUCTION_URL = "online-cyber.vercel.app";
    expect(resolveAppBaseUrl()).toBe("https://online-cyber.vercel.app");
  });

  it("creates UPI-only Cashfree orders with dynamic INR amount", async () => {
    process.env.CASHFREE_APP_ID = "TEST_APP_ID";
    process.env.CASHFREE_SECRET_KEY = "TEST_SECRET_KEY";
    process.env.CASHFREE_ENV = "sandbox";

    mockPgCreateOrder.mockResolvedValueOnce({
      data: {
        cf_order_id: "2149460581",
        order_id: "oc_req1_abcd1234",
        payment_session_id: "session_upi_test_123",
        order_status: "ACTIVE",
      },
    });

    const result = await createCashfreeUpiOrder({
      orderId: "oc_req1_abcd1234",
      amountPaise: 27500,
      customerId: "req-1",
      customerPhone: "+91 91234-56789",
      customerEmail: "user@example.com",
      notifyUrl: "https://online-cyber.vercel.app/api/payments/webhook",
      returnUrl: "https://online-cyber.vercel.app/track?order_id=oc_req1_abcd1234",
      orderNote: "JEE Form (advance)",
    });

    expect(mockPgCreateOrder).toHaveBeenCalledTimes(1);
    const payload = mockPgCreateOrder.mock.calls[0][0];
    expect(payload).toMatchObject({
      order_id: "oc_req1_abcd1234",
      order_amount: 275,
      order_currency: "INR",
      customer_details: {
        customer_id: "req-1",
        customer_phone: "9123456789",
        customer_email: "user@example.com",
      },
      order_meta: {
        payment_methods: "upi",
        notify_url: "https://online-cyber.vercel.app/api/payments/webhook",
        return_url:
          "https://online-cyber.vercel.app/track?order_id=oc_req1_abcd1234",
      },
    });

    expect(result).toEqual({
      cfOrderId: "2149460581",
      orderId: "oc_req1_abcd1234",
      paymentSessionId: "session_upi_test_123",
      orderStatus: "ACTIVE",
      environment: "sandbox",
    });
  });

  it("verifies Cashfree HMAC-SHA256 webhook signatures against raw body and rejects stale timestamps", () => {
    const secret = "cfsk_ma_test_unit_secret";
    process.env.CASHFREE_APP_ID = "TEST_APP_ID";
    process.env.CASHFREE_SECRET_KEY = secret;

    const timestamp = String(Date.now());
    const rawBody = JSON.stringify({
      type: "PAYMENT_SUCCESS_WEBHOOK",
      data: { order: { order_id: "oc_123", order_amount: 275.0 } },
    });
    const validSignature = crypto
      .createHmac("sha256", secret)
      .update(timestamp + rawBody)
      .digest("base64");

    expect(() =>
      verifyCashfreeWebhookSignature(rawBody, validSignature, timestamp)
    ).not.toThrow();

    expect(() =>
      verifyCashfreeWebhookSignature(rawBody, "invalid_sig", timestamp)
    ).toThrow(/signature/i);

    expect(() =>
      verifyCashfreeWebhookSignature(
        rawBody.replace("275", "1"),
        validSignature,
        timestamp
      )
    ).toThrow(/signature/i);

    const staleTimestamp = String(Date.now() - 10 * 60 * 1000);
    const staleSig = crypto
      .createHmac("sha256", secret)
      .update(staleTimestamp + rawBody)
      .digest("base64");
    expect(() =>
      verifyCashfreeWebhookSignature(rawBody, staleSig, staleTimestamp)
    ).toThrow(/window|timestamp/i);
  });

  it("normalizes Cashfree statuses into the 4 core states and folds EXPIRED/rare states into FAILED", () => {
    expect(normalizeCashfreePaymentStatus("SUCCESS")).toBe("SUCCESS");
    expect(normalizeCashfreePaymentStatus("pending")).toBe("PENDING");
    expect(normalizeCashfreePaymentStatus(" USER_DROPPED ")).toBe(
      "USER_DROPPED"
    );
    expect(normalizeCashfreePaymentStatus("FAILED")).toBe("FAILED");

    for (const folded of [
      "EXPIRED",
      "TERMINATED",
      "TERMINATION_REQUESTED",
      "CANCELLED",
      "VOID",
      "FLAGGED",
      "NOT_ATTEMPTED",
      "INCOMPLETE",
      "SOME_FUTURE_STATUS",
    ]) {
      expect(normalizeCashfreePaymentStatus(folded)).toBe("FAILED");
    }

    expect(normalizeCashfreePaymentStatus(undefined, "USER_DROPPED")).toBe(
      "USER_DROPPED"
    );
    expect(normalizeCashfreePaymentStatus("", "FAILED")).toBe("FAILED");
  });
});
