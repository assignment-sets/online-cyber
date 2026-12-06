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
  failFinalization: false,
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
        payment_session_id?: string;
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
    private orderBy: { column: string; ascending: boolean } | null = null;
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

    neq(column: string, value: unknown) {
      this.filters.push((row) => row[column] !== value);
      return this;
    }

    in(column: string, values: unknown[]) {
      this.filters.push((row) => values.includes(row[column]));
      return this;
    }

    order(column: string, opts?: { ascending?: boolean }) {
      this.orderBy = { column, ascending: opts?.ascending ?? true };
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
        if (this.table === "payments") {
          const duplicate = store.find(
            (existing) =>
              existing.provider === this.insertRow?.provider &&
              existing.provider_ref === this.insertRow?.provider_ref
          );
          if (duplicate) {
            return {
              data: null,
              error: {
                code: "23505",
                message:
                  'duplicate key value violates unique constraint "payments_provider_ref_unique_idx"',
              },
            };
          }
        }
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
      if (this.orderBy) {
        const { column, ascending } = this.orderBy;
        matched.sort((a, b) => {
          const aVal = String(a[column] ?? "");
          const bVal = String(b[column] ?? "");
          return ascending ? aVal.localeCompare(bVal) : bVal.localeCompare(aVal);
        });
      }
      return { data: this.single ? (matched[0] ?? null) : matched, error: null };
    }
  }

  return {
    getSupabaseAdmin: () => ({
      from: (table: "work_requests" | "payments") => new QueryBuilder(table),
      rpc: (
        name: "finalize_cashfree_payment",
        args: Database["public"]["Functions"]["finalize_cashfree_payment"]["Args"]
      ) => ({
        async single() {
          if (name !== "finalize_cashfree_payment") {
            throw new Error(`Unexpected RPC: ${name}`);
          }
          if (mockState.failFinalization) {
            return { data: null, error: { message: "Work request update failed" } };
          }

          const payment = mockState.payments.find(
            (row) => row.id === args.p_payment_id && row.provider === "cashfree"
          )!;
          const request = mockState.workRequests.find(
            (row) => row.id === payment.request_id
          )!;
          const alreadyFinalized = payment.status === "SUCCESS";
          let tokenIssued = false;

          if (!alreadyFinalized) {
            if (payment.payment_type === "advance") {
              tokenIssued = request.token === null;
              request.token ??= args.p_candidate_token;
              if (tokenIssued || request.status === "DRAFT_AWAITING_ADVANCE") {
                request.status = "PENDING";
              }
              request.files_expire_at = null;
            }
            request.amount_paid_paise += payment.amount_paise;
            payment.status = "SUCCESS";
            payment.completed_at = new Date().toISOString();
            payment.metadata = args.p_metadata;
          }

          return {
            data: {
              already_finalized: alreadyFinalized,
              amount_paid_paise: request.amount_paid_paise,
              request_id: request.id,
              request_status: request.status,
              service_snapshot: request.service_snapshot,
              token: request.token,
              token_issued: tokenIssued,
              total_amount_paise: request.total_amount_paise,
            },
            error: null,
          };
        },
      }),
    }),
  };
});

import { POST as postCheckout } from "@/app/api/payments/checkout/route";
import { POST as postVerify } from "@/app/api/payments/verify/route";
import { POST as postWebhook } from "@/app/api/payments/webhook/route";
import { reconcilePendingCashfreePayments } from "@/lib/payments";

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
  mockState.failFinalization = false;
  mockState.pgCreateOrder.mockReset();
  mockState.pgFetchOrder.mockReset();
  mockState.pgFetchPayments.mockReset();
  seedWorkRequest();
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

const EXPECTED_ADVANCE_ORDER_ID = `oc_${REQ_ID.replace(/-/g, "")}_advance`;
const EXPECTED_BALANCE_ORDER_ID = `oc_${REQ_ID.replace(/-/g, "")}_balance`;

describe("Cashfree UPI Checkout, Verify, and Webhook routes", () => {
  it("POST /api/payments/checkout creates deterministic order_ids for advance and balance payments", async () => {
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
      orderId: EXPECTED_ADVANCE_ORDER_ID,
      paymentSessionId: "session_test_upi_101",
      environment: "sandbox",
    });

    expect(mockState.payments).toHaveLength(1);
    expect(mockState.payments[0]).toMatchObject({
      provider: "cashfree",
      provider_ref: EXPECTED_ADVANCE_ORDER_ID,
      payment_type: "advance",
      amount_paise: 27500,
      status: "PENDING",
    });
    expect(mockState.workRequests[0].status).toBe("DRAFT_AWAITING_ADVANCE");
    expect(mockState.workRequests[0].token).toBeNull();

    // Completed request balance payment uses deterministic _balance order_id
    seedWorkRequest({
      status: "COMPLETED",
      token: "OC-AB12CD",
      amount_paid_paise: 27500,
    });
    mockState.pgCreateOrder.mockImplementationOnce(async (req) => ({
      data: {
        cf_order_id: "cf_ord_102",
        order_id: req.order_id,
        payment_session_id: "session_test_upi_balance",
        order_status: "ACTIVE",
      },
    }));

    const balRes = await postCheckout(
      new NextRequest("http://localhost/api/payments/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: REQ_ID, paymentType: "balance" }),
      })
    );
    expect(balRes.status).toBe(200);
    const balJson = await balRes.json();
    expect(balJson.orderId).toBe(EXPECTED_BALANCE_ORDER_ID);
  });

  it("POST /api/payments/checkout reuses the same order_id and paymentSessionId while ACTIVE (calls PGCreateOrder only once)", async () => {
    mockState.pgCreateOrder.mockImplementationOnce(async (req) => ({
      data: {
        cf_order_id: "cf_ord_201",
        order_id: req.order_id,
        payment_session_id: "session_reusable_201",
        order_status: "ACTIVE",
      },
    }));

    const firstRes = await postCheckout(
      new NextRequest("http://localhost/api/payments/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: REQ_ID, paymentType: "advance" }),
      })
    );
    expect(firstRes.status).toBe(200);
    const firstJson = await firstRes.json();
    expect(firstJson.orderId).toBe(EXPECTED_ADVANCE_ORDER_ID);
    expect(firstJson.paymentSessionId).toBe("session_reusable_201");

    mockState.pgFetchOrder.mockResolvedValueOnce({
      data: {
        cf_order_id: "cf_ord_201",
        order_id: EXPECTED_ADVANCE_ORDER_ID,
        order_status: "ACTIVE",
        order_amount: 275,
        payment_session_id: "session_reusable_201",
      },
    });

    const secondRes = await postCheckout(
      new NextRequest("http://localhost/api/payments/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: REQ_ID, paymentType: "advance" }),
      })
    );
    expect(secondRes.status).toBe(200);
    const secondJson = await secondRes.json();
    expect(secondJson).toMatchObject({
      status: "PENDING",
      provider: "cashfree",
      orderId: EXPECTED_ADVANCE_ORDER_ID,
      paymentSessionId: "session_reusable_201",
    });
    expect(mockState.pgCreateOrder).toHaveBeenCalledTimes(1);
    expect(mockState.payments).toHaveLength(1);
  });

  it("POST /api/payments/checkout finalizes immediately when an existing order is already PAID on Cashfree", async () => {
    mockState.payments.push({
      id: "pay-existing-paid",
      request_id: REQ_ID,
      payment_type: "advance",
      provider: "cashfree",
      provider_ref: EXPECTED_ADVANCE_ORDER_ID,
      amount_paise: 27500,
      status: "PENDING",
      metadata: { payment_session_id: "session_old" },
      created_at: "2026-12-03T10:00:00.000Z",
      completed_at: null,
    });

    mockState.pgFetchOrder.mockResolvedValueOnce({
      data: {
        cf_order_id: "cf_ord_paid",
        order_id: EXPECTED_ADVANCE_ORDER_ID,
        order_status: "PAID",
        order_amount: 275,
      },
    });

    const res = await postCheckout(
      new NextRequest("http://localhost/api/payments/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: REQ_ID, paymentType: "advance" }),
      })
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.status).toBe("SUCCESS");
    expect(json.paymentRef).toBe(EXPECTED_ADVANCE_ORDER_ID);
    expect(json.token).toMatch(WORK_TOKEN_REGEX);
    expect(json.amountPaidPaise).toBe(27500);
    expect(mockState.pgCreateOrder).not.toHaveBeenCalled();
    expect(mockState.payments[0].status).toBe("SUCCESS");
  });

  it("POST /api/payments/checkout marks EXPIRED order FAILED and creates a _2 deterministic order, and recovers from 409 multi-tab race", async () => {
    mockState.payments.push({
      id: "pay-expired-1",
      request_id: REQ_ID,
      payment_type: "advance",
      provider: "cashfree",
      provider_ref: EXPECTED_ADVANCE_ORDER_ID,
      amount_paise: 27500,
      status: "PENDING",
      metadata: { payment_session_id: "session_expired" },
      created_at: "2026-12-03T10:00:00.000Z",
      completed_at: null,
    });

    mockState.pgFetchOrder.mockResolvedValueOnce({
      data: {
        cf_order_id: "cf_ord_exp",
        order_id: EXPECTED_ADVANCE_ORDER_ID,
        order_status: "EXPIRED",
        order_amount: 275,
      },
    });

    mockState.pgCreateOrder.mockImplementationOnce(async (req) => ({
      data: {
        cf_order_id: "cf_ord_v2",
        order_id: req.order_id,
        payment_session_id: "session_v2",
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
    expect(json.orderId).toBe(`${EXPECTED_ADVANCE_ORDER_ID}_2`);
    expect(json.paymentSessionId).toBe("session_v2");
    expect(mockState.payments[0].status).toBe("FAILED");
    expect(mockState.payments[0].metadata).toMatchObject({
      order_status: "EXPIRED",
      payment_status: "FAILED",
      raw_payment_status: "EXPIRED",
    });
    expect(mockState.payments[1].status).toBe("PENDING");

    // Simulate a same-millisecond multi-tab 409 order_already_exists race
    mockState.payments = [];
    mockState.pgCreateOrder.mockRejectedValueOnce({
      response: {
        status: 409,
        data: { code: "order_already_exists" },
      },
    });
    mockState.pgFetchOrder.mockResolvedValueOnce({
      data: {
        cf_order_id: "cf_ord_race",
        order_id: EXPECTED_ADVANCE_ORDER_ID,
        order_status: "ACTIVE",
        order_amount: 275,
        payment_session_id: "session_from_race_fetch",
      },
    });

    const raceRes = await postCheckout(
      new NextRequest("http://localhost/api/payments/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: REQ_ID, paymentType: "advance" }),
      })
    );
    expect(raceRes.status).toBe(200);
    const raceJson = await raceRes.json();
    expect(raceJson).toMatchObject({
      status: "PENDING",
      provider: "cashfree",
      orderId: EXPECTED_ADVANCE_ORDER_ID,
      paymentSessionId: "session_from_race_fetch",
    });
    expect(mockState.payments).toHaveLength(1);
  });

  it("POST /api/payments/verify retries failed finalization and credits a PAID order only once", async () => {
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

    mockState.failFinalization = true;
    await expect(
      postVerify(
        new NextRequest("http://localhost/api/payments/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderId: "oc_test_order_1" }),
        })
      )
    ).rejects.toThrow("Failed to finalize Cashfree payment: Work request update failed");
    expect(mockState.payments[0]).toMatchObject({
      status: "PENDING",
      completed_at: null,
    });
    expect(mockState.workRequests[0]).toMatchObject({
      status: "DRAFT_AWAITING_ADVANCE",
      token: null,
      amount_paid_paise: 0,
    });
    mockState.failFinalization = false;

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

    // ACTIVE order + FAILED attempt -> 402 & row marks FAILED (payment_status: FAILED) while preserving attempt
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
    expect(
      (mockState.payments[0].metadata as { payment_status?: string })
        .payment_status
    ).toBe("FAILED");

    // ACTIVE order + USER_DROPPED attempt -> 409 USER_DROPPED & row marks USER_DROPPED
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
    expect(mockState.payments[0].status).toBe("USER_DROPPED");
    expect(
      (mockState.payments[0].metadata as { payment_status?: string })
        .payment_status
    ).toBe("USER_DROPPED");

    // All three attempts (PENDING, FAILED, USER_DROPPED) are preserved in metadata.attempts
    const syncedMeta = mockState.payments[0].metadata as {
      attempts?: Array<{ cf_payment_id: string; status: string }>;
    };
    expect(syncedMeta.attempts?.map((a) => [a.cf_payment_id, a.status])).toEqual([
      ["cf_pay_pending", "PENDING"],
      ["cf_pay_failed", "FAILED"],
      ["cf_pay_dropped", "USER_DROPPED"],
    ]);

    // ACTIVE order + VOID attempt collapses into FAILED (preserving raw_payment_status: VOID)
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
          cf_payment_id: "cf_pay_void",
          payment_status: "VOID",
          payment_group: "upi",
          payment_time: "2026-12-03T10:03:30.000Z",
        },
      ],
    });
    const voidRes = await postVerify(
      new NextRequest("http://localhost/api/payments/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: "oc_test_order_2" }),
      })
    );
    expect(voidRes.status).toBe(402);
    expect((await voidRes.json()).status).toBe("FAILED");
    expect(mockState.payments[0].status).toBe("FAILED");
    expect(mockState.payments[0].metadata).toMatchObject({
      payment_status: "FAILED",
      raw_payment_status: "VOID",
    });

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
    expect(mockState.payments[0].metadata).toMatchObject({
      order_status: "EXPIRED",
      payment_status: "FAILED",
      raw_payment_status: "EXPIRED",
    });
  });

  it("preserves both USER_DROPPED and subsequent SUCCESS cf_payment_id entries inside payments.metadata.attempts and reuses ACTIVE order on retry", async () => {
    mockState.payments.push({
      id: "pay-attempt-history",
      request_id: REQ_ID,
      payment_type: "advance",
      provider: "cashfree",
      provider_ref: EXPECTED_ADVANCE_ORDER_ID,
      amount_paise: 27500,
      status: "PENDING",
      metadata: { payment_session_id: "session_retry_1" },
      created_at: "2026-12-03T10:00:00.000Z",
      completed_at: null,
    });

    // Attempt 1: USER_DROPPED via verify -> row marks USER_DROPPED
    mockState.pgFetchOrder.mockResolvedValueOnce({
      data: {
        cf_order_id: "cf_ord_hist",
        order_id: EXPECTED_ADVANCE_ORDER_ID,
        order_status: "ACTIVE",
        order_amount: 275,
      },
    });
    mockState.pgFetchPayments.mockResolvedValueOnce({
      data: [
        {
          cf_payment_id: "cf_attempt_dropped_1",
          payment_status: "USER_DROPPED",
          payment_group: "upi",
          payment_time: "2026-12-03T10:01:00.000Z",
        },
      ],
    });

    const dropRes = await postVerify(
      new NextRequest("http://localhost/api/payments/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: EXPECTED_ADVANCE_ORDER_ID }),
      })
    );
    expect(dropRes.status).toBe(409);
    expect(mockState.payments[0].status).toBe("USER_DROPPED");

    // Customer retries checkout after USER_DROPPED -> reuses SAME deterministic order_id and resets row to PENDING
    mockState.pgFetchOrder.mockResolvedValueOnce({
      data: {
        cf_order_id: "cf_ord_hist",
        order_id: EXPECTED_ADVANCE_ORDER_ID,
        order_status: "ACTIVE",
        order_amount: 275,
        payment_session_id: "session_retry_1",
      },
    });

    const retryCheckoutRes = await postCheckout(
      new NextRequest("http://localhost/api/payments/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: REQ_ID, paymentType: "advance" }),
      })
    );
    expect(retryCheckoutRes.status).toBe(200);
    const retryCheckoutJson = await retryCheckoutRes.json();
    expect(retryCheckoutJson.orderId).toBe(EXPECTED_ADVANCE_ORDER_ID);
    expect(retryCheckoutJson.paymentSessionId).toBe("session_retry_1");
    expect(mockState.pgCreateOrder).not.toHaveBeenCalled();
    expect(mockState.payments[0].status).toBe("PENDING");

    // Attempt 2: Customer completes payment on SAME order and succeeds via webhook
    const successRes = await postWebhook(
      makeSignedWebhookRequest({
        type: "PAYMENT_SUCCESS_WEBHOOK",
        event_time: "2026-12-03T10:02:00.000Z",
        data: {
          order: { order_id: EXPECTED_ADVANCE_ORDER_ID, order_amount: 275 },
          payment: {
            cf_payment_id: "cf_attempt_success_2",
            payment_status: "SUCCESS",
            payment_group: "upi",
            bank_reference: "UTR123456789",
            payment_time: "2026-12-03T10:02:00.000Z",
          },
        },
      })
    );
    expect(successRes.status).toBe(200);
    expect(mockState.payments[0].status).toBe("SUCCESS");

    const finalMeta = mockState.payments[0].metadata as {
      attempts?: Array<{
        cf_payment_id: string;
        status: string;
        bank_reference?: string;
      }>;
    };
    expect(finalMeta.attempts).toHaveLength(2);
    expect(finalMeta.attempts?.[0]).toMatchObject({
      cf_payment_id: "cf_attempt_dropped_1",
      status: "USER_DROPPED",
    });
    expect(finalMeta.attempts?.[1]).toMatchObject({
      cf_payment_id: "cf_attempt_success_2",
      status: "SUCCESS",
      bank_reference: "UTR123456789",
    });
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

  it("POST /api/payments/webhook transitions PENDING payments on PAYMENT_FAILED_WEBHOOK / PAYMENT_USER_DROPPED_WEBHOOK and recovers on late SUCCESS", async () => {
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

    // 1. Initially PENDING via webhook
    const pendingRes = await postWebhook(
      makeSignedWebhookRequest({
        type: "PAYMENT_SUCCESS_WEBHOOK",
        event_time: "2026-12-03T10:01:00.000Z",
        data: {
          order: { order_id: "oc_test_webhook_fail", order_amount: 275 },
          payment: {
            cf_payment_id: "1001",
            payment_status: "PENDING",
            payment_group: "upi",
            payment_time: "2026-12-03T10:01:00.000Z",
          },
        },
      })
    );
    expect(pendingRes.status).toBe(200);
    expect(mockState.payments[0].status).toBe("PENDING");

    // 2. Later transitions from PENDING -> USER_DROPPED via webhook
    const dropRes = await postWebhook(
      makeSignedWebhookRequest({
        type: "PAYMENT_USER_DROPPED_WEBHOOK",
        event_time: "2026-12-03T10:05:00.000Z",
        data: {
          order: { order_id: "oc_test_webhook_fail", order_amount: 275 },
          payment: {
            cf_payment_id: "1001",
            payment_status: "USER_DROPPED",
            payment_group: "upi",
            payment_time: "2026-12-03T10:05:00.000Z",
          },
        },
      })
    );

    expect(dropRes.status).toBe(200);
    expect(mockState.payments[0].status).toBe("USER_DROPPED");
    const meta = mockState.payments[0].metadata as {
      payment_status?: string;
      attempts?: Array<{ cf_payment_id: string; status: string }>;
    };
    expect(meta.payment_status).toBe("USER_DROPPED");
    expect(meta.attempts).toEqual([
      expect.objectContaining({
        cf_payment_id: "1001",
        status: "USER_DROPPED",
        payment_group: "upi",
      }),
    ]);
    expect(mockState.workRequests[0].token).toBeNull();
    expect(mockState.workRequests[0].amount_paid_paise).toBe(0);

    // 3. Stale FAILED webhook for an older attempt must not clobber a newer PENDING attempt
    const newPendingRes = await postWebhook(
      makeSignedWebhookRequest({
        type: "PAYMENT_SUCCESS_WEBHOOK",
        event_time: "2026-12-03T10:06:00.000Z",
        data: {
          order: { order_id: "oc_test_webhook_fail", order_amount: 275 },
          payment: {
            cf_payment_id: "1002",
            payment_status: "PENDING",
            payment_group: "upi",
            payment_time: "2026-12-03T10:06:00.000Z",
          },
        },
      })
    );
    expect(newPendingRes.status).toBe(200);
    expect(mockState.payments[0].status).toBe("PENDING");

    const staleFailRes = await postWebhook(
      makeSignedWebhookRequest({
        type: "PAYMENT_FAILED_WEBHOOK",
        event_time: "2026-12-03T10:02:00.000Z",
        data: {
          order: { order_id: "oc_test_webhook_fail", order_amount: 275 },
          payment: {
            cf_payment_id: "1000",
            payment_status: "FAILED",
            payment_group: "upi",
            payment_time: "2026-12-03T10:02:00.000Z",
          },
        },
      })
    );
    expect(staleFailRes.status).toBe(200);
    expect(mockState.payments[0].status).toBe("PENDING");

    // 4. Late PAYMENT_SUCCESS_WEBHOOK recovers directly from USER_DROPPED without double-crediting
    mockState.payments[0].status = "USER_DROPPED";
    const lateSuccessRes = await postWebhook(
      makeSignedWebhookRequest({
        type: "PAYMENT_SUCCESS_WEBHOOK",
        event_time: "2026-12-03T10:07:00.000Z",
        data: {
          order: { order_id: "oc_test_webhook_fail", order_amount: 275 },
          payment: {
            cf_payment_id: "1003",
            payment_status: "SUCCESS",
            payment_group: "upi",
            payment_time: "2026-12-03T10:07:00.000Z",
          },
        },
      })
    );
    expect(lateSuccessRes.status).toBe(200);
    expect(mockState.payments[0].status).toBe("SUCCESS");
    expect(mockState.workRequests[0].amount_paid_paise).toBe(27500);
    expect(mockState.workRequests[0].token).toBeTruthy();
  });

  it("reconcilePendingCashfreePayments updates stale PENDING rows from Cashfree APIs even if webhooks were missed", async () => {
    mockState.payments.push({
      id: "pay-reconcile-dropped",
      request_id: REQ_ID,
      payment_type: "advance",
      provider: "cashfree",
      provider_ref: "oc_stale_pending_drop",
      amount_paise: 27500,
      status: "PENDING",
      metadata: {},
      created_at: "2026-12-03T07:48:48.000Z",
      completed_at: null,
    });

    mockState.pgFetchOrder.mockResolvedValueOnce({
      data: {
        cf_order_id: "cf_ord_stale",
        order_id: "oc_stale_pending_drop",
        order_status: "ACTIVE",
        order_amount: 275,
      },
    });
    mockState.pgFetchPayments.mockResolvedValueOnce({
      data: [
        {
          cf_payment_id: "1481922230292024832",
          payment_status: "USER_DROPPED",
          payment_group: "upi",
          payment_time: "2026-12-03T13:19:52+05:30",
        },
        {
          cf_payment_id: "1481921990112686592",
          payment_status: "FAILED",
          payment_group: "upi",
          payment_time: "2026-12-03T13:18:55+05:30",
        },
      ],
    });

    const changed = await reconcilePendingCashfreePayments(mockState.payments);
    expect(changed).toBe(true);
    expect(mockState.payments[0].status).toBe("USER_DROPPED");
    const reconciledMeta = mockState.payments[0].metadata as {
      payment_status?: string;
      verified_via?: string;
      attempts?: Array<{ cf_payment_id: string; status: string }>;
    };
    expect(reconciledMeta.payment_status).toBe("USER_DROPPED");
    expect(reconciledMeta.verified_via).toBe("admin_reconcile");
    expect(reconciledMeta.attempts).toHaveLength(2);
  });
});
