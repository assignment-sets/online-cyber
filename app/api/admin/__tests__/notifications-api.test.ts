import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ADMIN_SESSION_COOKIE_NAME,
  signSessionToken,
} from "@/lib/auth/session";
import type { StaffPresenceItem } from "@/lib/presence/staff-presence";

const {
  mockCookies,
  mockConnection,
  mockAfter,
  mockGetSupabaseAdmin,
  mockSendNotification,
  mockGetOnlineStaff,
} = vi.hoisted(() => ({
  mockCookies: vi.fn<() => Promise<ReturnType<typeof createCookieStore>>>(),
  mockConnection: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  mockAfter: vi.fn<(fn: () => void | Promise<void>) => void>(),
  mockGetSupabaseAdmin: vi.fn<() => unknown>(),
  mockSendNotification: vi.fn<
    (
      subscription: unknown,
      payload: string,
      options?: unknown
    ) => Promise<unknown>
  >(),
  mockGetOnlineStaff: vi.fn<() => Promise<StaffPresenceItem[]>>(),
}));

vi.mock("next/headers", () => ({
  cookies: mockCookies,
}));

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return {
    ...actual,
    connection: mockConnection,
    after: mockAfter,
  };
});

vi.mock("@/lib/db/supabase-admin", () => ({
  getSupabaseAdmin: mockGetSupabaseAdmin,
}));

vi.mock("web-push", () => ({
  default: {
    sendNotification: mockSendNotification,
  },
}));

vi.mock("@/lib/presence/staff-presence", () => ({
  getOnlineStaff: mockGetOnlineStaff,
}));

import {
  DELETE as subscriptionDelete,
  POST as subscriptionPost,
} from "@/app/api/admin/notifications/subscriptions/route";
import { emitStaffEvent } from "@/lib/notifications/staff-events";

const ORIGINAL_ENV = { ...process.env };
const TEST_SECRET = "test-notif-session-secret-32-chars!";

function createCookieStore(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    get: vi.fn<(name: string) => { name: string; value: string } | undefined>(
      (name) => {
        const value = store.get(name);
        return value !== undefined ? { name, value } : undefined;
      }
    ),
    set: vi.fn<() => void>(),
    delete: vi.fn<() => void>(),
  };
}

interface QueryResponse {
  data: unknown;
  error: { message: string; code?: string } | null;
}

interface RecordedOperation {
  table: string;
  action: "select" | "upsert" | "delete" | null;
  payload: unknown;
  options: unknown;
  filters: Array<{ method: string; args: unknown[] }>;
}

function createSupabaseMock(
  responses: QueryResponse[],
  rpcHandler?: (
    fn: string,
    args: Record<string, unknown>
  ) => Promise<QueryResponse>
) {
  const operations: RecordedOperation[] = [];
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  let cursor = 0;

  function nextResponse(): QueryResponse {
    if (cursor < responses.length) {
      return responses[cursor++];
    }
    return { data: null, error: null };
  }

  return {
    operations,
    rpcCalls,
    rpc: vi.fn<
      (fn: string, args: Record<string, unknown>) => Promise<QueryResponse>
    >(async (fn, args) => {
      rpcCalls.push({ fn, args });
      if (rpcHandler) {
        return rpcHandler(fn, args);
      }
      return nextResponse();
    }),
    from: vi.fn<(table: string) => Record<string, unknown>>((table: string) => {
      const op: RecordedOperation = {
        table,
        action: null,
        payload: null,
        options: null,
        filters: [],
      };
      operations.push(op);

      const chain: Record<string, unknown> = {
        select: vi.fn<() => Record<string, unknown>>(() => {
          op.action ??= "select";
          return chain;
        }),
        upsert: vi.fn<
          (payload: unknown, options?: unknown) => Record<string, unknown>
        >((payload: unknown, options?: unknown) => {
          op.action = "upsert";
          op.payload = payload;
          op.options = options ?? null;
          return chain;
        }),
        delete: vi.fn<() => Record<string, unknown>>(() => {
          op.action = "delete";
          return chain;
        }),
        eq: vi.fn<(...args: unknown[]) => Record<string, unknown>>(
          (...args: unknown[]) => {
            op.filters.push({ method: "eq", args });
            return chain;
          }
        ),
        in: vi.fn<(...args: unknown[]) => Record<string, unknown>>(
          (...args: unknown[]) => {
            op.filters.push({ method: "in", args });
            return chain;
          }
        ),
        maybeSingle: vi.fn<() => Promise<QueryResponse>>(async () =>
          nextResponse()
        ),
        then: (
          onFulfilled: (value: QueryResponse) => unknown,
          onRejected?: (reason: unknown) => unknown
        ) => Promise.resolve(nextResponse()).then(onFulfilled, onRejected),
      };

      return chain;
    }),
  };
}

async function createStaffCookieStore(
  staffId = "staff-admin-1",
  username = "desk_admin",
  role: "admin" | "owner" = "admin"
) {
  const token = await signSessionToken({ staffId, username, role });
  return createCookieStore({ [ADMIN_SESSION_COOKIE_NAME]: token });
}

describe("Staff Web Push Subscriptions API & Event Dispatcher", () => {
  beforeEach(() => {
    process.env = {
      ...ORIGINAL_ENV,
      ADMIN_SESSION_SECRET: TEST_SECRET,
      NEXT_PUBLIC_VAPID_PUBLIC_KEY: "BTestPublicKeyValue1234567890",
      VAPID_PRIVATE_KEY: "TestPrivateKeyValue1234567890",
      VAPID_SUBJECT: "mailto:admin@onlinecyber.local",
      SHOP_LATITUDE: "",
      SHOP_LONGITUDE: "",
      SHOP_GEOFENCE_RADIUS_M: "",
    };
    mockConnection.mockClear();
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    vi.clearAllMocks();
  });

  it("POST /api/admin/notifications/subscriptions requires auth, validates payload, and upserts subscription", async () => {
    mockCookies.mockResolvedValue(createCookieStore());
    const unauthRes = await subscriptionPost(
      new Request("http://localhost/api/admin/notifications/subscriptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      })
    );
    expect(unauthRes.status).toBe(401);

    mockCookies.mockResolvedValue(await createStaffCookieStore());
    const dbBad = createSupabaseMock([
      {
        data: {
          id: "staff-admin-1",
          username: "desk_admin",
          role: "admin",
          is_active: true,
        },
        error: null,
      },
    ]);
    mockGetSupabaseAdmin.mockReturnValue(dbBad);

    const badRes = await subscriptionPost(
      new Request("http://localhost/api/admin/notifications/subscriptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          endpoint: "not-a-url",
          keys: { p256dh: "short", auth: "short" },
        }),
      })
    );
    expect(badRes.status).toBe(400);

    const dbGood = createSupabaseMock([
      {
        data: {
          id: "staff-admin-1",
          username: "desk_admin",
          role: "admin",
          is_active: true,
        },
        error: null,
      },
      { data: null, error: null },
    ]);
    mockGetSupabaseAdmin.mockReturnValue(dbGood);

    const okRes = await subscriptionPost(
      new Request("http://localhost/api/admin/notifications/subscriptions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "user-agent": "Vitest Browser",
        },
        body: JSON.stringify({
          endpoint: "https://fcm.googleapis.com/fcm/send/sub-endpoint-123456",
          keys: {
            p256dh: "BP256dhTestKeyMaterial1234567890",
            auth: "AuthSecret1234",
          },
        }),
      })
    );

    expect(okRes.status).toBe(200);
    expect(dbGood.operations[1]).toMatchObject({
      table: "staff_push_subscriptions",
      action: "upsert",
      options: { onConflict: "staff_id,endpoint" },
      payload: {
        staff_id: "staff-admin-1",
        endpoint: "https://fcm.googleapis.com/fcm/send/sub-endpoint-123456",
        user_agent: "Vitest Browser",
      },
    });
  });

  it("DELETE /api/admin/notifications/subscriptions deletes specific endpoint or all staff endpoints", async () => {
    mockCookies.mockResolvedValue(await createStaffCookieStore());
    const dbSingle = createSupabaseMock([
      {
        data: {
          id: "staff-admin-1",
          username: "desk_admin",
          role: "admin",
          is_active: true,
        },
        error: null,
      },
      { data: null, error: null },
    ]);
    mockGetSupabaseAdmin.mockReturnValue(dbSingle);

    const singleRes = await subscriptionDelete(
      new Request("http://localhost/api/admin/notifications/subscriptions", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          endpoint: "https://fcm.googleapis.com/fcm/send/sub-endpoint-123456",
        }),
      })
    );
    expect(singleRes.status).toBe(200);
    expect(dbSingle.operations[1]).toMatchObject({
      table: "staff_push_subscriptions",
      action: "delete",
      filters: [
        { method: "eq", args: ["staff_id", "staff-admin-1"] },
        {
          method: "eq",
          args: [
            "endpoint",
            "https://fcm.googleapis.com/fcm/send/sub-endpoint-123456",
          ],
        },
      ],
    });
  });

  it("emitStaffEvent fans out to online staff only, deduplicates endpoints, and prunes 410 Gone", async () => {
    mockGetOnlineStaff.mockResolvedValue([
      {
        staffId: "staff-owner-1",
        username: "owner",
        role: "owner",
        isOnline: true,
        lastSeenAt: "2026-11-30T13:45:00.000Z",
        activeClients: 1,
      },
      {
        staffId: "staff-admin-1",
        username: "desk_admin",
        role: "admin",
        isOnline: true,
        lastSeenAt: "2026-11-30T13:45:00.000Z",
        activeClients: 2,
      },
    ]);

    const db = createSupabaseMock(
      [
        {
          data: [
            {
              id: "sub-1",
              staff_id: "staff-owner-1",
              endpoint: "https://push.example/owner-device",
              p256dh: "p256dh-owner-123456",
              auth: "auth-owner-1",
            },
            {
              id: "sub-2",
              staff_id: "staff-admin-1",
              endpoint: "https://push.example/admin-device-expired",
              p256dh: "p256dh-admin-123456",
              auth: "auth-admin-1",
            },
            // Duplicate endpoint should only be sent once
            {
              id: "sub-3",
              staff_id: "staff-admin-1",
              endpoint: "https://push.example/owner-device",
              p256dh: "p256dh-owner-123456",
              auth: "auth-owner-1",
            },
          ],
          error: null,
        },
        // Prune expired endpoint delete response
        { data: null, error: null },
      ],
      async (fn) => {
        if (fn === "claim_staff_notification_dispatch") {
          return {
            data: [{ should_dispatch: true, batch_count: 1, retry_after_ms: 0 }],
            error: null,
          };
        }
        return { data: null, error: null };
      }
    );
    mockGetSupabaseAdmin.mockReturnValue(db);

    mockSendNotification
      .mockResolvedValueOnce({ statusCode: 201 })
      .mockRejectedValueOnce({ statusCode: 410 });

    const result = await emitStaffEvent({
      type: "WORK_SUBMITTED",
      requestId: "req-1",
      token: "OC-7K9P3M",
      serviceName: "Bulk Xerox",
    });

    expect(result).toEqual({ sent: 1, failed: 1, pruned: 1 });
    expect(mockSendNotification).toHaveBeenCalledTimes(2);
    expect(mockSendNotification).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ endpoint: "https://push.example/owner-device" }),
      JSON.stringify({
        title: "New Work Request",
        body: "OC-7K9P3M · Bulk Xerox",
        tag: "work-submitted",
        url: "/admin",
      }),
      expect.objectContaining({ TTL: 120, urgency: "high" })
    );

    const pruneOp = db.operations.find((op) => op.action === "delete");
    expect(pruneOp).toMatchObject({
      table: "staff_push_subscriptions",
      action: "delete",
      filters: [
        {
          method: "in",
          args: ["endpoint", ["https://push.example/admin-device-expired"]],
        },
      ],
    });
  });

  it("emitStaffEvent coalesces burst traffic during cooldown and dispatches summary on flush", async () => {
    mockGetOnlineStaff.mockResolvedValue([
      {
        staffId: "staff-owner-1",
        username: "owner",
        role: "owner",
        isOnline: true,
        lastSeenAt: "2026-11-30T13:45:00.000Z",
        activeClients: 1,
      },
    ]);

    const sleepMock = vi.fn<(ms: number) => Promise<void>>(async () => {});
    const db = createSupabaseMock(
      [
        {
          data: [
            {
              id: "sub-1",
              staff_id: "staff-owner-1",
              endpoint: "https://push.example/owner-device",
              p256dh: "p256dh-owner-123456",
              auth: "auth-owner-1",
            },
          ],
          error: null,
        },
      ],
      async (fn) => {
        if (fn === "claim_staff_notification_dispatch") {
          return {
            data: [
              { should_dispatch: false, batch_count: 1, retry_after_ms: 4500 },
            ],
            error: null,
          };
        }
        if (fn === "flush_staff_notification_dispatch") {
          return { data: 5, error: null };
        }
        return { data: null, error: null };
      }
    );
    mockGetSupabaseAdmin.mockReturnValue(db);
    mockSendNotification.mockResolvedValue({ statusCode: 201 });

    const result = await emitStaffEvent(
      {
        type: "WORK_SUBMITTED",
        requestId: "req-burst-2",
        token: "OC-BURST2",
        serviceName: "PAN Card",
      },
      { cooldownSeconds: 20, sleep: sleepMock }
    );

    expect(sleepMock).toHaveBeenCalledWith(4500);
    expect(result).toEqual({ sent: 1, failed: 0, pruned: 0 });
    expect(mockSendNotification).toHaveBeenCalledWith(
      expect.anything(),
      JSON.stringify({
        title: "5 New Work Requests",
        body: "Multiple new requests are waiting in the queue.",
        tag: "work-submitted",
        url: "/admin",
      }),
      expect.anything()
    );

    // Subsequent burst item (batch_count > 1) suppresses without extra sleep or push
    const dbSubsequent = createSupabaseMock([], async () => ({
      data: [{ should_dispatch: false, batch_count: 3, retry_after_ms: 3000 }],
      error: null,
    }));
    mockGetSupabaseAdmin.mockReturnValue(dbSubsequent);
    mockSendNotification.mockClear();
    sleepMock.mockClear();

    const subResult = await emitStaffEvent(
      {
        type: "WORK_SUBMITTED",
        requestId: "req-burst-3",
        token: "OC-BURST3",
        serviceName: "PAN Card",
      },
      { cooldownSeconds: 20, sleep: sleepMock }
    );

    expect(subResult).toEqual({ sent: 0, failed: 0, pruned: 0 });
    expect(sleepMock).not.toHaveBeenCalled();
    expect(mockSendNotification).not.toHaveBeenCalled();
  });
});
