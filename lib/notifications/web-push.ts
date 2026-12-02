import { sendNotification } from "web-push";
import { logger } from "@/lib/logger";
import {
  removePushSubscriptionsByEndpoints,
  type StoredPushSubscription,
} from "./subscriptions";

export interface StaffPushPayload {
  title: string;
  body: string;
  tag: string;
  url: string;
}

export interface SendPushResult {
  sent: number;
  failed: number;
  pruned: number;
}

function getVapidConfig(): {
  publicKey: string;
  privateKey: string;
  subject: string;
} | null {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject =
    process.env.VAPID_SUBJECT?.trim() ||
    "https://online-cyber-gourab-mondals-projects.vercel.app";

  if (!publicKey || !privateKey) {
    return null;
  }

  return { publicKey, privateKey, subject };
}

/**
 * Returns true when server-side VAPID credentials are configured for Web Push delivery.
 */
export function isWebPushConfigured(): boolean {
  return getVapidConfig() !== null;
}

function extractHttpStatusCode(err: unknown): number | null {
  if (!err || typeof err !== "object") {
    return null;
  }
  const statusCode = (err as { statusCode?: unknown }).statusCode;
  return typeof statusCode === "number" ? statusCode : null;
}

/**
 * Sends a Web Push notification payload to a deduplicated set of staff subscriptions,
 * automatically pruning 404/410 expired endpoints.
 */
export async function sendPushToSubscriptions(
  subscriptions: StoredPushSubscription[],
  payload: StaffPushPayload
): Promise<SendPushResult> {
  const vapid = getVapidConfig();
  if (!vapid || subscriptions.length === 0) {
    return { sent: 0, failed: 0, pruned: 0 };
  }

  // Deduplicate by endpoint so multiple staff logins sharing one browser profile don't double-notify.
  const uniqueByEndpoint = new Map<string, StoredPushSubscription>();
  for (const sub of subscriptions) {
    if (!uniqueByEndpoint.has(sub.endpoint)) {
      uniqueByEndpoint.set(sub.endpoint, sub);
    }
  }

  const targets = [...uniqueByEndpoint.values()];
  const bodyJson = JSON.stringify(payload);

  const settled = await Promise.allSettled(
    targets.map((sub) =>
      sendNotification(
        {
          endpoint: sub.endpoint,
          keys: {
            p256dh: sub.p256dh,
            auth: sub.auth,
          },
        },
        bodyJson,
        {
          vapidDetails: vapid,
          TTL: 120,
          urgency: "high",
        }
      )
    )
  );

  let sent = 0;
  let failed = 0;
  const expiredEndpoints: string[] = [];

  settled.forEach((result, index) => {
    if (result.status === "fulfilled") {
      sent += 1;
      return;
    }

    failed += 1;
    const statusCode = extractHttpStatusCode(result.reason);
    const target = targets[index];

    if (statusCode === 404 || statusCode === 410) {
      expiredEndpoints.push(target.endpoint);
      return;
    }

    const message =
      result.reason instanceof Error
        ? result.reason.message
        : String(result.reason);
    logger.warn("Web Push delivery failed for staff subscription", {
      staffId: target.staff_id,
      statusCode,
      message,
    });
  });

  if (expiredEndpoints.length > 0) {
    try {
      await removePushSubscriptionsByEndpoints(expiredEndpoints);
    } catch (err) {
      logger.warn("Failed to prune expired push subscriptions", {
        count: expiredEndpoints.length,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    sent,
    failed,
    pruned: expiredEndpoints.length,
  };
}
