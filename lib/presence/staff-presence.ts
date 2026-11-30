import { z } from "zod";
import type { StaffRole } from "@/lib/auth/token";
import { getSupabaseAdmin } from "@/lib/db/supabase-admin";
import {
  STAFF_CLIENT_ID_MAX_LENGTH,
  STAFF_CLIENT_ID_MIN_LENGTH,
  STAFF_HEARTBEAT_INTERVAL_MS,
  STAFF_ONLINE_TTL_MS,
} from "./constants";

export {
  STAFF_CLIENT_ID_MAX_LENGTH,
  STAFF_CLIENT_ID_MIN_LENGTH,
  STAFF_HEARTBEAT_INTERVAL_MS,
  STAFF_ONLINE_TTL_MS,
};

export const StaffClientIdSchema = z
  .string()
  .trim()
  .min(
    STAFF_CLIENT_ID_MIN_LENGTH,
    `clientId must be at least ${STAFF_CLIENT_ID_MIN_LENGTH} characters.`
  )
  .max(
    STAFF_CLIENT_ID_MAX_LENGTH,
    `clientId cannot exceed ${STAFF_CLIENT_ID_MAX_LENGTH} characters.`
  );

export const StaffPresencePayloadSchema = z.object({
  clientId: StaffClientIdSchema,
});

export interface StaffPresenceItem {
  staffId: string;
  username: string;
  role: StaffRole;
  isOnline: boolean;
  lastSeenAt: string | null;
  activeClients: number;
}

export interface StaffPresenceSummary {
  staff: StaffPresenceItem[];
  onlineCount: number;
  ttlMs: number;
  asOf: string;
}

/**
 * Extracts an optional `clientId` from a JSON or `sendBeacon` request body.
 * When `strict` is true, malformed JSON or invalid `clientId` values throw.
 */
export async function parseOptionalClientId(
  request: Request,
  options?: { strict?: boolean }
): Promise<string | undefined> {
  const strict = options?.strict ?? false;
  const raw = (await request.text().catch(() => "")).trim();
  if (!raw) {
    return undefined;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    if (strict) {
      throw err;
    }
    return undefined;
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return undefined;
  }

  const candidate = (parsed as { clientId?: unknown }).clientId;
  if (candidate === undefined || candidate === null) {
    return undefined;
  }

  if (strict) {
    return StaffClientIdSchema.parse(candidate);
  }

  const result = StaffClientIdSchema.safeParse(candidate);
  return result.success ? result.data : undefined;
}

/**
 * Records or refreshes a staff browser client's online presence heartbeat.
 */
export async function recordStaffHeartbeat(
  staffId: string,
  clientId: string,
  now: Date = new Date()
): Promise<{ lastSeenAt: string }> {
  const lastSeenAt = now.toISOString();
  const supabase = getSupabaseAdmin();

  const { error } = await supabase.from("staff_presence").upsert(
    {
      staff_id: staffId,
      client_id: clientId,
      last_seen_at: lastSeenAt,
    },
    { onConflict: "staff_id,client_id" }
  );

  if (error) {
    throw new Error(`Failed to record staff heartbeat: ${error.message}`);
  }

  return { lastSeenAt };
}

/**
 * Removes presence for a single staff browser client, or all clients for that staff member when `clientId` is omitted.
 */
export async function markStaffClientOffline(
  staffId: string,
  clientId?: string
): Promise<void> {
  const supabase = getSupabaseAdmin();
  let query = supabase
    .from("staff_presence")
    .delete()
    .eq("staff_id", staffId);

  if (clientId) {
    query = query.eq("client_id", clientId);
  }

  const { error } = await query;
  if (error) {
    throw new Error(`Failed to clear staff presence: ${error.message}`);
  }
}

/**
 * Returns online/offline presence status for all active staff accounts based on the `STAFF_ONLINE_TTL_MS` window.
 */
export async function getStaffPresenceSummary(
  now: Date = new Date()
): Promise<StaffPresenceSummary> {
  const cutoffIso = new Date(now.getTime() - STAFF_ONLINE_TTL_MS).toISOString();
  const supabase = getSupabaseAdmin();

  const [staffResult, presenceResult] = await Promise.all([
    supabase
      .from("staff_users")
      .select("id, username, role")
      .eq("is_active", true)
      .order("username", { ascending: true }),
    supabase
      .from("staff_presence")
      .select("staff_id, client_id, last_seen_at")
      .gte("last_seen_at", cutoffIso),
  ]);

  if (staffResult.error) {
    throw new Error(`Failed to load staff accounts: ${staffResult.error.message}`);
  }

  if (presenceResult.error) {
    throw new Error(
      `Failed to load staff presence: ${presenceResult.error.message}`
    );
  }

  const presenceByStaff = new Map<
    string,
    { activeClients: number; lastSeenAt: string; lastSeenMs: number }
  >();

  for (const row of presenceResult.data ?? []) {
    const seenMs = Date.parse(row.last_seen_at);
    const existing = presenceByStaff.get(row.staff_id);
    if (!existing) {
      presenceByStaff.set(row.staff_id, {
        activeClients: 1,
        lastSeenAt: row.last_seen_at,
        lastSeenMs: Number.isFinite(seenMs) ? seenMs : 0,
      });
      continue;
    }

    existing.activeClients += 1;
    if (Number.isFinite(seenMs) && seenMs > existing.lastSeenMs) {
      existing.lastSeenMs = seenMs;
      existing.lastSeenAt = row.last_seen_at;
    }
  }

  const staff: StaffPresenceItem[] = [];
  for (const user of staffResult.data ?? []) {
    if (user.role !== "owner" && user.role !== "admin") {
      continue;
    }
    const active = presenceByStaff.get(user.id);
    staff.push({
      staffId: user.id,
      username: user.username,
      role: user.role,
      isOnline: Boolean(active && active.activeClients > 0),
      lastSeenAt: active?.lastSeenAt ?? null,
      activeClients: active?.activeClients ?? 0,
    });
  }

  staff.sort((a, b) => {
    if (a.isOnline !== b.isOnline) {
      return a.isOnline ? -1 : 1;
    }
    if (a.role !== b.role) {
      return a.role === "owner" ? -1 : 1;
    }
    return a.username.localeCompare(b.username);
  });

  const onlineCount = staff.filter((item) => item.isOnline).length;

  return {
    staff,
    onlineCount,
    ttlMs: STAFF_ONLINE_TTL_MS,
    asOf: now.toISOString(),
  };
}

/**
 * Convenience helper returning only currently online staff accounts (for notification fan-out).
 */
export async function getOnlineStaff(
  now: Date = new Date()
): Promise<StaffPresenceItem[]> {
  const summary = await getStaffPresenceSummary(now);
  return summary.staff.filter((item) => item.isOnline);
}
