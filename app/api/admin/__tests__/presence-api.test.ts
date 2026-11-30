import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ADMIN_SESSION_COOKIE_NAME,
  signSessionToken,
} from "@/lib/auth/session";

const { mockCookies, mockConnection, mockGetSupabaseAdmin } = vi.hoisted(
  () => ({
    mockCookies: vi.fn<() => Promise<ReturnType<typeof createCookieStore>>>(),
    mockConnection: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    mockGetSupabaseAdmin: vi.fn<() => unknown>(),
  })
);

vi.mock("next/headers", () => ({
  cookies: mockCookies,
}));

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return {
    ...actual,
    connection: mockConnection,
  };
});

vi.mock("@/lib/db/supabase-admin", () => ({
  getSupabaseAdmin: mockGetSupabaseAdmin,
}));

import { POST as logoutPost } from "@/app/api/admin/logout/route";
import { POST as heartbeatPost } from "@/app/api/admin/presence/heartbeat/route";
import { POST as offlinePost } from "@/app/api/admin/presence/offline/route";
import { GET as presenceGet } from "@/app/api/admin/presence/route";

const ORIGINAL_ENV = { ...process.env };
const TEST_SECRET = "test-presence-session-secret-32-chars!";

function createCookieStore(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  const deleteCalls: string[] = [];

  return {
    get: vi.fn<(name: string) => { name: string; value: string } | undefined>(
      (name) => {
        const value = store.get(name);
        return value !== undefined ? { name, value } : undefined;
      }
    ),
    set: vi.fn<() => void>(),
    delete: vi.fn<(name: string) => void>((name) => {
      store.delete(name);
      deleteCalls.push(name);
    }),
    deleteCalls,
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

function createSupabaseMock(responses: QueryResponse[]) {
  const operations: RecordedOperation[] = [];
  let cursor = 0;

  function nextResponse(): QueryResponse {
    if (cursor < responses.length) {
      return responses[cursor++];
    }
    return { data: null, error: null };
  }

  return {
    operations,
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
        gte: vi.fn<(...args: unknown[]) => Record<string, unknown>>(
          (...args: unknown[]) => {
            op.filters.push({ method: "gte", args });
            return chain;
          }
        ),
        order: vi.fn<(...args: unknown[]) => Record<string, unknown>>(
          (...args: unknown[]) => {
            op.filters.push({ method: "order", args });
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

async function createStaffCookieHeader(
  staffId = "staff-admin-1",
  username = "desk_admin",
  role: "admin" | "owner" = "admin"
) {
  const token = await signSessionToken({ staffId, username, role });
  return createCookieStore({ [ADMIN_SESSION_COOKIE_NAME]: token });
}

describe("Admin Staff Presence API", () => {
  beforeEach(() => {
    process.env = {
      ...ORIGINAL_ENV,
      ADMIN_SESSION_SECRET: TEST_SECRET,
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

  it("POST /api/admin/presence/heartbeat returns 401 when unauthenticated", async () => {
    mockCookies.mockResolvedValue(createCookieStore());

    const res = await heartbeatPost(
      new Request("http://localhost/api/admin/presence/heartbeat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId: "tab-12345678" }),
      })
    );

    expect(res.status).toBe(401);
  });

  it("POST /api/admin/presence/heartbeat validates clientId and upserts presence", async () => {
    mockCookies.mockResolvedValue(await createStaffCookieHeader());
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

    const badRes = await heartbeatPost(
      new Request("http://localhost/api/admin/presence/heartbeat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId: "short" }),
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

    const okRes = await heartbeatPost(
      new Request("http://localhost/api/admin/presence/heartbeat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId: "tab-abcdef123456" }),
      })
    );

    expect(okRes.status).toBe(200);
    const json = (await okRes.json()) as {
      ok: boolean;
      lastSeenAt: string;
      ttlMs: number;
    };
    expect(json.ok).toBe(true);
    expect(json.ttlMs).toBe(90_000);
    expect(Date.parse(json.lastSeenAt)).toBeGreaterThan(0);

    const upsertOp = dbGood.operations.find((op) => op.action === "upsert");
    expect(upsertOp).toMatchObject({
      table: "staff_presence",
      options: { onConflict: "staff_id,client_id" },
      payload: {
        staff_id: "staff-admin-1",
        client_id: "tab-abcdef123456",
      },
    });
  });

  it("POST /api/admin/presence/offline deletes single clientId or all clients for staff", async () => {
    mockCookies.mockResolvedValue(await createStaffCookieHeader());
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

    const singleRes = await offlinePost(
      new Request("http://localhost/api/admin/presence/offline", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId: "tab-abcdef123456" }),
      })
    );
    expect(singleRes.status).toBe(200);
    expect(dbSingle.operations[1]).toMatchObject({
      table: "staff_presence",
      action: "delete",
      filters: [
        { method: "eq", args: ["staff_id", "staff-admin-1"] },
        { method: "eq", args: ["client_id", "tab-abcdef123456"] },
      ],
    });

    const dbAll = createSupabaseMock([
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
    mockGetSupabaseAdmin.mockReturnValue(dbAll);

    const allRes = await offlinePost(
      new Request("http://localhost/api/admin/presence/offline", {
        method: "POST",
      })
    );
    expect(allRes.status).toBe(200);
    expect(dbAll.operations[1]).toMatchObject({
      table: "staff_presence",
      action: "delete",
      filters: [{ method: "eq", args: ["staff_id", "staff-admin-1"] }],
    });
  });

  it("GET /api/admin/presence computes onlineCount, activeClients, and latest lastSeenAt", async () => {
    mockCookies.mockResolvedValue(await createStaffCookieHeader());
    const db = createSupabaseMock([
      {
        data: {
          id: "staff-admin-1",
          username: "desk_admin",
          role: "admin",
          is_active: true,
        },
        error: null,
      },
      {
        data: [
          { id: "staff-owner-1", username: "owner", role: "owner" },
          { id: "staff-admin-1", username: "desk_admin", role: "admin" },
          { id: "staff-admin-2", username: "night_admin", role: "admin" },
        ],
        error: null,
      },
      {
        data: [
          {
            staff_id: "staff-admin-1",
            client_id: "tab-11111111",
            last_seen_at: "2026-11-30T11:50:00.000Z",
          },
          {
            staff_id: "staff-admin-1",
            client_id: "tab-22222222",
            last_seen_at: "2026-11-30T11:50:20.000Z",
          },
          {
            staff_id: "staff-owner-1",
            client_id: "tab-33333333",
            last_seen_at: "2026-11-30T11:50:10.000Z",
          },
        ],
        error: null,
      },
    ]);
    mockGetSupabaseAdmin.mockReturnValue(db);

    const res = await presenceGet();
    expect(res.status).toBe(200);

    const body = (await res.json()) as {
      onlineCount: number;
      ttlMs: number;
      staff: Array<{
        staffId: string;
        username: string;
        role: string;
        isOnline: boolean;
        lastSeenAt: string | null;
        activeClients: number;
      }>;
    };

    expect(body.onlineCount).toBe(2);
    expect(body.ttlMs).toBe(90_000);
    expect(body.staff).toEqual([
      {
        staffId: "staff-owner-1",
        username: "owner",
        role: "owner",
        isOnline: true,
        lastSeenAt: "2026-11-30T11:50:10.000Z",
        activeClients: 1,
      },
      {
        staffId: "staff-admin-1",
        username: "desk_admin",
        role: "admin",
        isOnline: true,
        lastSeenAt: "2026-11-30T11:50:20.000Z",
        activeClients: 2,
      },
      {
        staffId: "staff-admin-2",
        username: "night_admin",
        role: "admin",
        isOnline: false,
        lastSeenAt: null,
        activeClients: 0,
      },
    ]);
  });

  it("POST /api/admin/logout clears presence for active session and never fails logout on DB error", async () => {
    const cookieStore = await createStaffCookieHeader("staff-owner-1", "owner", "owner");
    mockCookies.mockResolvedValue(cookieStore);
    const db = createSupabaseMock([
      { data: null, error: { message: "transient failure" } },
    ]);
    mockGetSupabaseAdmin.mockReturnValue(db);

    const res = await logoutPost(
      new Request("http://localhost/api/admin/logout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId: "tab-owner-1234" }),
      })
    );

    expect(res.status).toBe(200);
    expect(db.operations[0]).toMatchObject({
      table: "staff_presence",
      action: "delete",
      filters: [
        { method: "eq", args: ["staff_id", "staff-owner-1"] },
        { method: "eq", args: ["client_id", "tab-owner-1234"] },
      ],
    });
    expect(cookieStore.deleteCalls).toContain(ADMIN_SESSION_COOKIE_NAME);
  });
});
