import { after } from "next/server";
import { getSupabaseAdmin } from "@/lib/db/supabase-admin";
import { logger } from "@/lib/logger";
import { getOnlineStaff } from "@/lib/presence/staff-presence";
import {
  NOTIFICATION_COOLDOWN_SECONDS,
  NOTIFICATION_DEFAULT_URL,
  NOTIFICATION_TAG_WORK_SUBMITTED,
} from "./constants";
import { getSubscriptionsForStaffIds } from "./subscriptions";
import {
  isWebPushConfigured,
  sendPushToSubscriptions,
  type SendPushResult,
  type StaffPushPayload,
} from "./web-push";

export type StaffEvent = {
  type: "WORK_SUBMITTED";
  requestId: string;
  token: string;
  serviceName: string;
};

export interface EmitStaffEventOptions {
  cooldownSeconds?: number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Extracts a displayable service name from `work_requests.service_snapshot`.
 */
export function getServiceNameFromSnapshot(snapshot: unknown): string {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
    return "Service Request";
  }
  const name = (snapshot as { name?: unknown }).name;
  return typeof name === "string" && name.trim().length > 0
    ? name.trim()
    : "Service Request";
}

/**
 * Builds the browser notification payload for either a single event or a coalesced burst summary.
 */
export function buildNotificationPayload(
  event: StaffEvent,
  batchCount: number
): StaffPushPayload {
  if (batchCount <= 1) {
    return {
      title: "New Work Request",
      body: `${event.token} · ${event.serviceName}`,
      tag: NOTIFICATION_TAG_WORK_SUBMITTED,
      url: NOTIFICATION_DEFAULT_URL,
    };
  }

  return {
    title: `${batchCount} New Work Requests`,
    body: "Multiple new requests are waiting in the queue.",
    tag: NOTIFICATION_TAG_WORK_SUBMITTED,
    url: NOTIFICATION_DEFAULT_URL,
  };
}

async function fanOutToOnlineStaff(
  payload: StaffPushPayload
): Promise<SendPushResult> {
  const onlineStaff = await getOnlineStaff();
  if (onlineStaff.length === 0) {
    return { sent: 0, failed: 0, pruned: 0 };
  }

  const subscriptions = await getSubscriptionsForStaffIds(
    onlineStaff.map((member) => member.staffId)
  );
  if (subscriptions.length === 0) {
    return { sent: 0, failed: 0, pruned: 0 };
  }

  return sendPushToSubscriptions(subscriptions, payload);
}

/**
 * Emits a typed staff event with atomic Postgres burst coalescing and online-staff fan-out.
 */
export async function emitStaffEvent(
  event: StaffEvent,
  options?: EmitStaffEventOptions
): Promise<SendPushResult> {
  if (!isWebPushConfigured()) {
    return { sent: 0, failed: 0, pruned: 0 };
  }

  const cooldownSeconds =
    options?.cooldownSeconds ?? NOTIFICATION_COOLDOWN_SECONDS;
  const sleep = options?.sleep ?? defaultSleep;
  const supabase = getSupabaseAdmin();

  const { data: claimRows, error: claimError } = await supabase.rpc(
    "claim_staff_notification_dispatch",
    {
      p_event_type: event.type,
      p_cooldown_seconds: cooldownSeconds,
    }
  );

  if (claimError) {
    throw new Error(
      `Failed to claim staff notification dispatch: ${claimError.message}`
    );
  }

  const claim = Array.isArray(claimRows) ? claimRows[0] : claimRows;
  if (!claim) {
    return { sent: 0, failed: 0, pruned: 0 };
  }

  if (claim.should_dispatch) {
    const payload = buildNotificationPayload(event, claim.batch_count);
    const result = await fanOutToOnlineStaff(payload);
    logger.info("Staff notification dispatched", {
      eventType: event.type,
      batchCount: claim.batch_count,
      ...result,
    });
    return result;
  }

  // Only the first suppressed event in a burst window waits to flush a trailing summary push.
  if (claim.batch_count !== 1) {
    return { sent: 0, failed: 0, pruned: 0 };
  }

  const waitMs = Math.min(
    Math.max(claim.retry_after_ms, 250),
    cooldownSeconds * 1000 + 250
  );
  await sleep(waitMs);

  const { data: flushedCount, error: flushError } = await supabase.rpc(
    "flush_staff_notification_dispatch",
    {
      p_event_type: event.type,
      p_cooldown_seconds: cooldownSeconds,
    }
  );

  if (flushError) {
    throw new Error(
      `Failed to flush coalesced staff notification: ${flushError.message}`
    );
  }

  const count = typeof flushedCount === "number" ? flushedCount : 0;
  if (count <= 0) {
    return { sent: 0, failed: 0, pruned: 0 };
  }

  const summaryPayload = buildNotificationPayload(event, count);
  const result = await fanOutToOnlineStaff(summaryPayload);
  logger.info("Staff burst notification flushed", {
    eventType: event.type,
    batchCount: count,
    ...result,
  });
  return result;
}

/**
 * Schedules staff event dispatch asynchronously after the HTTP response via Next.js `after()`.
 * Notification errors are logged and never propagated to customer request flows.
 */
export function dispatchStaffEventInBackground(event: StaffEvent): void {
  if (!isWebPushConfigured()) {
    return;
  }

  const run = async () => {
    try {
      await emitStaffEvent(event);
    } catch (err) {
      logger.error("Failed to dispatch staff notification event", {
        eventType: event.type,
        requestId: event.requestId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };

  try {
    after(run);
  } catch {
    // Fallback when invoked outside a Next.js request scope (e.g. unit tests).
    void run();
  }
}
