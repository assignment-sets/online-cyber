import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/lib/db/database.types";
import { WORK_TOKEN_REGEX } from "@/lib/domain/tokens";

type WorkRequestRow = Database["public"]["Tables"]["work_requests"]["Row"];
type PaymentRow = Database["public"]["Tables"]["payments"]["Row"];

const mockState = vi.hoisted(() => ({
  workRequests: [] as WorkRequestRow[],
  payments: [] as PaymentRow[],
  pgCreateOrder: vi.fn<
    (req: { order_id?: string }) => Promise<{
      data: {
        cf_order_id?: string;
        order_id?: string;
        payment_session_id?: string;
        order_status?: string;
      };
    }>
  >(),
  pgFetchOrder: vi.fn<
    (orderId: string) => Promise<{
      data: {
        cf_order_id?: string;
        order_id?: string;
        order_status?: string;
        order_amount?: number;
      };
    }>
  >(),
  pgFetchPayments: vi.fn<
    (orderId: string) => Promise<{
      data: Array<{
        cf_payment_id?: string;
        payment_status?: string;
        payment_group?: string;
        bank_reference?: string | null;
        payment_time?: string;
      }>;
    }>
  >(),
}));

vi.mock("cashfree-pg", async (importOriginal) => {
  const actual = await importOriginal<typeof import("cashfree-pg")>();
  class MockedCashfree extends actual.Cashfree {
    override PGCreateOrder = (async (req: { order_id?: string }) =>
      mockState.pgCreateOrder(req)) as unknown as typeof actual.Cashfree.prototype.PGCreateOrder;
    override PGFetchOrder = (async (orderId: string) =>
      mockState.pgFetchOrder(orderId)) as unknown as typeof actual.Cashfree.prototype.PGFetchOrder;
    override PGOrderFetchPayments = (async (orderId: string) =>
      mockState.pgFetchPayments(orderId)) as unknown as typeof actual.Cashfree.prototype.PGOrderFetchPayments;
  }
  return {
    ...actual,
    Cashfree: MockedCashfree,
  };
});

vi.mock("@/lib/notifications/staff-events", () => ({
  dispatchStaffEventInBackground: vi.fn<() => void>(),
  getServiceNameFromSnapshot: vi.fn<() => string>(
    () => "JEE Exam Form Fill-up"
  ),
}));

vi.mock("@/lib/db/supabase-admin", () => {
  class QueryBuilder {
    private table: "work_requests" | "payments";
    private op: "select" | "insert" | "update" = "select";
    private filters: Array<(row: Record<string, unknown>) => boolean> = [];
    private insertRow: Record<string, unknown> | null = null;
    private updatePatch: Record<string, unknown> | null = null;
    private single = false;

    constructor(table: "work_requests" | "payments") {
      this.table = table;
    }

    select() {
      return this;
    }

    insert(payload: Record<string, unknown>) {
      this.op = "insert";
      this.insertRow = payload;
      return this;
    }

    update(patch: Record<string, unknown>) {
      this.op = "update";
      this.updatePatch = patch;
      return this;
    }

    eq(column: string, value: unknown) {
      this.filters.push((row) => row[column] === value);
      return this;
    }

    in(column: string, values: unknown[]) {
      this.filters.push((row) => values.includes(row[column]));
      return this;
    }

    maybeSingle() {
      this.single = true;
      return this.execute();
    }

    then<TResult1 = unknown, TResult2 = never>(
      onfulfilled?: ((value: unknown) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ) {
      return this.execute().then(onfulfilled, onrejected);
    }

    private async execute() {
      const store = (
        this.table === "work_requests"
          ? mockState.workRequests
          : mockState.payments
      ) as unknown as Array<Record<string, unknown>>;

      if (this.op === "insert" && this.insertRow) {
        const row = {
          id: crypto.randomUUID(),
          created_at: new Date().toISOString(),
          ...this.insertRow,
        };
        store.push(row);
        return { data: this.single ? row : [row], error: null };
      }

      if (this.op === "update" && this.updatePatch) {
        const updated: Array<Record<string, unknown>> = [];
        for (const row of store) {
          if (this.filters.every((fn) => fn(row))) {
            Object.assign(row, this.updatePatch);
            updated.push(row);
          }
        }
        return { data: this.single ? (updated[0] ?? null) : updated, error: null };
      }

      const matched = store.filter((row) => this.filters.every((fn) => fn(row)));
      return { data: this.single ? (matched[0] ?? null) : matched, error: null };
    }
  }

  return {
    getSupabaseAdmin: () => ({
      from: (table: "work_requests" | "payments") => new QueryBuilder(table),
    }),
  };
});

import { POST as postCheckout } from "@/app/api/payments/checkout/route";
import { POST as postVerify } from "@/app/api/payments/verify/route";
import { POST as postWebhook } from "@/app/api/payments/webhook/route";

const ORIGINAL_ENV = { ...process.env };
const REQ_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const WEBHOOK_SECRET = "cfsk_ma_test_route_secret";

function seedWorkRequest(overrides: Partial<WorkRequestRow> = {}) {
  mockState.workRequests = [
    {
      id: REQ_ID,
      token: null,
      service_id: "11111111-1111-4111-8111-111111111111",
      service_snapshot: { serviceName: "JEE Exam Form Fill-up" },
      status: "DRAFT_AWAITING_ADVANCE",
      customer_phone: "9123456789",
      customer_email: "student@example.com",
      customer_note: null,
      form_data: {},
      total_amount_paise: 55000,
      advance_required_paise: 27500,
      amount_paid_paise: 0,
      cancellation_reason: null,
      storage_prefix: `requests/${REQ_ID}`,
      submitted_while_closed: false,
      terminal_at: null,
      files_expire_at: "2026-12-04T00:00:00.000Z",
      files_purged_at: null,
      assigned_staff_id: null,
      assigned_by_staff_id: null,
      assigned_at: null,
      created_at: "2026-12-03T10:00:00.000Z",
      updated_at: "2026-12-03T10:00:00.000Z",
      ...overrides,
    },
  ];
}

function makeSignedWebhookRequest(
  bodyObj: unknown,
  secret = WEBHOOK_SECRET,
  timestamp = String(Date.now())
) {
  const rawBody = JSON.stringify(bodyObj);
  const signature = crypto
    .createHmac("sha256", secret)
    .update(timestamp + rawBody)
    .digest("base64");

  return new NextRequest("http://localhost/api/payments/webhook", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-webhook-signature": signature,
      "x-webhook-timestamp": timestamp,
      "x-idempotency-key": "idem_key_1",
    },
    body: rawBody,
  });
}

beforeEach(() => {
  process.env = {
    ...ORIGINAL_ENV,
    PAYMENT_PROVIDER: "cashfree",
    CASHFREE_APP_ID: "TEST_APP_ID",
    CASHFREE_SECRET_KEY: WEBHOOK_SECRET,
    CASHFREE_ENV: "sandbox",
    APP_URL: "https://online-cyber.vercel.app",
  };
  mockState.payments = [];
  mockState.pgCreateOrder.mockReset();
  mockState.pgFetchOrder.mockReset();
  mockState.pgFetchPayments.mockReset();
  seedWorkRequest();
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

describe("Cashfree UPI Checkout, Verify, and Webhook routes", () => {
  it("POST /api/payments/checkout creates a PENDING UPI-only Cashfree order and returns paymentSessionId", async () => {
    mockState.pgCreateOrder.mockImplementationOnce(async (req) => ({
      data: {
        cf_order_id: "cf_ord_101",
        order_id: req.order_id,
        payment_session_id: "session_test_upi_101",
        order_status: "ACTIVE",
      },
    }));

    const res = await postCheckout(
      new NextRequest("http://localhost/api/payments/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: REQ_ID, paymentType: "advance" }),
      })
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toMatchObject({
      status: "PENDING",
      provider: "cashfree",
      paymentSessionId: "session_test_upi_101",
      environment: "sandbox",
    });
    expect(json.orderId).toMatch(/^oc_/);

    expect(mockState.payments).toHaveLength(1);
    expect(mockState.payments[0]).toMatchObject({
      provider: "cashfree",
      provider_ref: json.orderId,
      payment_type: "advance",
      amount_paise: 27500,
      status: "PENDING",
    });
    expect(mockState.workRequests[0].status).toBe("DRAFT_AWAITING_ADVANCE");
    expect(mockState.workRequests[0].token).toBeNull();
  });

  it("POST /api/payments/verify finalizes PAID order once and is idempotent on repeat calls", async () => {
    mockState.payments.push({
      id: "pay-1",
      request_id: REQ_ID,
      payment_type: "advance",
      provider: "cashfree",
      provider_ref: "oc_test_order_1",
      amount_paise: 27500,
      status: "PENDING",
      metadata: {},
      created_at: "2026-12-03T10:00:00.000Z",
      completed_at: null,
    });

    mockState.pgFetchOrder.mockResolvedValue({
      data: {
        cf_order_id: "cf_ord_1",
        order_id: "oc_test_order_1",
        order_status: "PAID",
        order_amount: 275,
      },
    });

    const firstRes = await postVerify(
      new NextRequest("http://localhost/api/payments/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: "oc_test_order_1" }),
      })
    );
    expect(firstRes.status).toBe(200);
    const firstJson = await firstRes.json();
    expect(firstJson.status).toBe("SUCCESS");
    expect(firstJson.token).toMatch(WORK_TOKEN_REGEX);
    expect(firstJson.amountPaidPaise).toBe(27500);
    expect(firstJson.balanceDuePaise).toBe(27500);

    // Repeat verification must not double-credit amount_paid_paise or rotate token
    const secondRes = await postVerify(
      new NextRequest("http://localhost/api/payments/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: "oc_test_order_1" }),
      })
    );
    expect(secondRes.status).toBe(200);
    const secondJson = await secondRes.json();
    expect(secondJson.token).toBe(firstJson.token);
    expect(secondJson.amountPaidPaise).toBe(27500);
    expect(mockState.workRequests[0].amount_paid_paise).toBe(27500);
  });

  it("POST /api/payments/verify rejects amount mismatch and reports EXPIRED/ACTIVE accurately", async () => {
    mockState.payments.push({
      id: "pay-2",
      request_id: REQ_ID,
      payment_type: "advance",
      provider: "cashfree",
      provider_ref: "oc_test_order_2",
      amount_paise: 27500,
      status: "PENDING",
      metadata: {},
      created_at: "2026-12-03T10:00:00.000Z",
      completed_at: null,
    });

    mockState.pgFetchOrder.mockResolvedValueOnce({
      data: {
        cf_order_id: "cf_ord_2",
        order_id: "oc_test_order_2",
        order_status: "PAID",
        order_amount: 1, // tampered amount
      },
    });

    const mismatchRes = await postVerify(
      new NextRequest("http://localhost/api/payments/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: "oc_test_order_2" }),
      })
    );
    expect(mismatchRes.status).toBe(400);
    expect(mockState.workRequests[0].amount_paid_paise).toBe(0);

    mockState.pgFetchOrder.mockResolvedValueOnce({
      data: {
        cf_order_id: "cf_ord_2",
        order_id: "oc_test_order_2",
        order_status: "ACTIVE",
        order_amount: 275,
      },
    });
    mockState.pgFetchPayments.mockResolvedValueOnce({
      data: [
        {
          cf_payment_id: "cf_pay_pending",
          payment_status: "PENDING",
          payment_group: "upi",
          payment_time: "2026-12-03T10:01:00.000Z",
        },
      ],
    });
    const activePendingRes = await postVerify(
      new NextRequest("http://localhost/api/payments/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: "oc_test_order_2" }),
      })
    );
    expect(activePendingRes.status).toBe(202);
    const activePendingJson = await activePendingRes.json();
    expect(activePendingJson.status).toBe("PENDING");
    expect(mockState.payments[0].status).toBe("PENDING");

    // ACTIVE order + FAILED attempt -> 402 & payment marked FAILED
    mockState.pgFetchOrder.mockResolvedValueOnce({
      data: {
        cf_order_id: "cf_ord_2",
        order_id: "oc_test_order_2",
        order_status: "ACTIVE",
        order_amount: 275,
      },
    });
    mockState.pgFetchPayments.mockResolvedValueOnce({
      data: [
        {
          cf_payment_id: "cf_pay_failed",
          payment_status: "FAILED",
          payment_group: "upi",
          payment_time: "2026-12-03T10:02:00.000Z",
        },
      ],
    });
    const activeFailedRes = await postVerify(
      new NextRequest("http://localhost/api/payments/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: "oc_test_order_2" }),
      })
    );
    expect(activeFailedRes.status).toBe(402);
    expect((await activeFailedRes.json()).status).toBe("FAILED");
    expect(mockState.payments[0].status).toBe("FAILED");

    // ACTIVE order + USER_DROPPED attempt -> 409 USER_DROPPED & payment marked FAILED
    mockState.payments[0].status = "PENDING";
    mockState.pgFetchOrder.mockResolvedValueOnce({
      data: {
        cf_order_id: "cf_ord_2",
        order_id: "oc_test_order_2",
        order_status: "ACTIVE",
        order_amount: 275,
      },
    });
    mockState.pgFetchPayments.mockResolvedValueOnce({
      data: [
        {
          cf_payment_id: "cf_pay_dropped",
          payment_status: "USER_DROPPED",
          payment_group: "upi",
          payment_time: "2026-12-03T10:03:00.000Z",
        },
      ],
    });
    const activeDroppedRes = await postVerify(
      new NextRequest("http://localhost/api/payments/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: "oc_test_order_2" }),
      })
    );
    expect(activeDroppedRes.status).toBe(409);
    expect((await activeDroppedRes.json()).status).toBe("USER_DROPPED");
    expect(mockState.payments[0].status).toBe("FAILED");

    mockState.payments[0].status = "PENDING";
    mockState.pgFetchOrder.mockResolvedValueOnce({
      data: {
        cf_order_id: "cf_ord_2",
        order_id: "oc_test_order_2",
        order_status: "EXPIRED",
        order_amount: 275,
      },
    });
    const expiredRes = await postVerify(
      new NextRequest("http://localhost/api/payments/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: "oc_test_order_2" }),
      })
    );
    expect(expiredRes.status).toBe(402);
    expect(mockState.payments[0].status).toBe("FAILED");
  });

  it("POST /api/payments/webhook rejects invalid signature (401) and processes PAYMENT_SUCCESS_WEBHOOK idempotently", async () => {
    mockState.payments.push({
      id: "pay-3",
      request_id: REQ_ID,
      payment_type: "advance",
      provider: "cashfree",
      provider_ref: "oc_test_webhook_1",
      amount_paise: 27500,
      status: "PENDING",
      metadata: {},
      created_at: "2026-12-03T10:00:00.000Z",
      completed_at: null,
    });

    const badSigRes = await postWebhook(
      makeSignedWebhookRequest(
        {
          type: "PAYMENT_SUCCESS_WEBHOOK",
          data: {
            order: { order_id: "oc_test_webhook_1", order_amount: 275 },
            payment: { cf_payment_id: "999", payment_status: "SUCCESS" },
          },
        },
        "wrong_secret"
      )
    );
    expect(badSigRes.status).toBe(401);

    const staleTimestamp = String(Date.now() - 10 * 60 * 1000);
    const staleRes = await postWebhook(
      makeSignedWebhookRequest(
        {
          type: "PAYMENT_SUCCESS_WEBHOOK",
          data: {
            order: { order_id: "oc_test_webhook_1", order_amount: 275 },
            payment: { cf_payment_id: "999", payment_status: "SUCCESS" },
          },
        },
        WEBHOOK_SECRET,
        staleTimestamp
      )
    );
    expect(staleRes.status).toBe(401);

    const payload = {
      type: "PAYMENT_SUCCESS_WEBHOOK",
      data: {
        order: { order_id: "oc_test_webhook_1", order_amount: 275 },
        payment: {
          cf_payment_id: "999",
          payment_status: "SUCCESS",
          payment_group: "upi",
        },
      },
    };

    const okRes = await postWebhook(makeSignedWebhookRequest(payload));
    expect(okRes.status).toBe(200);
    expect(mockState.payments[0].status).toBe("SUCCESS");
    expect(mockState.workRequests[0].status).toBe("PENDING");
    expect(mockState.workRequests[0].token).toMatch(WORK_TOKEN_REGEX);
    expect(mockState.workRequests[0].amount_paid_paise).toBe(27500);

    const firstToken = mockState.workRequests[0].token;

    // Duplicate delivery
    const dupRes = await postWebhook(makeSignedWebhookRequest(payload));
    expect(dupRes.status).toBe(200);
    expect(mockState.workRequests[0].amount_paid_paise).toBe(27500);
    expect(mockState.workRequests[0].token).toBe(firstToken);
  });

  it("POST /api/payments/webhook marks PAYMENT_FAILED_WEBHOOK as FAILED without issuing token", async () => {
    mockState.payments.push({
      id: "pay-4",
      request_id: REQ_ID,
      payment_type: "advance",
      provider: "cashfree",
      provider_ref: "oc_test_webhook_fail",
      amount_paise: 27500,
      status: "PENDING",
      metadata: {},
      created_at: "2026-12-03T10:00:00.000Z",
      completed_at: null,
    });

    const res = await postWebhook(
      makeSignedWebhookRequest({
        type: "PAYMENT_FAILED_WEBHOOK",
        data: {
          order: { order_id: "oc_test_webhook_fail", order_amount: 275 },
          payment: {
            cf_payment_id: "1001",
            payment_status: "FAILED",
            payment_group: "upi",
          },
          error_details: { error_code: "USER_DECLINED" },
        },
      })
    );

    expect(res.status).toBe(200);
    expect(mockState.payments[0].status).toBe("FAILED");
    expect(mockState.workRequests[0].token).toBeNull();
    expect(mockState.workRequests[0].amount_paid_paise).toBe(0);
  });
});
