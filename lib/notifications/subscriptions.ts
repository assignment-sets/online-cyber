import { z } from "zod";
import { getSupabaseAdmin } from "@/lib/db/supabase-admin";

export const PushSubscriptionSchema = z.object({
  endpoint: z
    .string()
    .trim()
    .url("Push subscription endpoint must be a valid URL.")
    .min(16, "Push subscription endpoint is too short.")
    .max(2048, "Push subscription endpoint is too long."),
  keys: z.object({
    p256dh: z
      .string()
      .trim()
      .min(16, "Push subscription p256dh key is invalid.")
      .max(512, "Push subscription p256dh key is too long."),
    auth: z
      .string()
      .trim()
      .min(8, "Push subscription auth key is invalid.")
      .max(256, "Push subscription auth key is too long."),
  }),
});

export type PushSubscriptionInput = z.infer<typeof PushSubscriptionSchema>;

export interface StoredPushSubscription {
  id: string;
  staff_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/**
 * Registers or refreshes a staff member's Web Push subscription for a browser device.
 */
export async function upsertStaffPushSubscription(
  staffId: string,
  subscription: PushSubscriptionInput,
  userAgent?: string | null
): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from("staff_push_subscriptions").upsert(
    {
      staff_id: staffId,
      endpoint: subscription.endpoint,
      p256dh: subscription.keys.p256dh,
      auth: subscription.keys.auth,
      user_agent: userAgent ? userAgent.slice(0, 512) : null,
    },
    { onConflict: "staff_id,endpoint" }
  );

  if (error) {
    throw new Error(
      `Failed to save staff push subscription: ${error.message}`
    );
  }
}

/**
 * Removes a single push subscription endpoint (or all endpoints for the staff user when omitted).
 */
export async function removeStaffPushSubscription(
  staffId: string,
  endpoint?: string
): Promise<void> {
  const supabase = getSupabaseAdmin();
  let query = supabase
    .from("staff_push_subscriptions")
    .delete()
    .eq("staff_id", staffId);

  if (endpoint) {
    query = query.eq("endpoint", endpoint);
  }

  const { error } = await query;
  if (error) {
    throw new Error(
      `Failed to delete staff push subscription: ${error.message}`
    );
  }
}

/**
 * Prunes expired or revoked push endpoints (e.g. HTTP 404/410 from push services).
 */
export async function removePushSubscriptionsByEndpoints(
  endpoints: string[]
): Promise<void> {
  if (endpoints.length === 0) {
    return;
  }

  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from("staff_push_subscriptions")
    .delete()
    .in("endpoint", endpoints);

  if (error) {
    throw new Error(
      `Failed to prune expired push subscriptions: ${error.message}`
    );
  }
}

/**
 * Loads active Web Push subscriptions belonging to the given staff IDs.
 */
export async function getSubscriptionsForStaffIds(
  staffIds: string[]
): Promise<StoredPushSubscription[]> {
  if (staffIds.length === 0) {
    return [];
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("staff_push_subscriptions")
    .select("id, staff_id, endpoint, p256dh, auth")
    .in("staff_id", staffIds);

  if (error) {
    throw new Error(
      `Failed to load staff push subscriptions: ${error.message}`
    );
  }

  return data ?? [];
}
