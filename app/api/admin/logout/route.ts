import { NextResponse } from "next/server";
import { z } from "zod";
import {
  clearStaffSessionCookie,
  getStaffSessionFromCookies,
} from "@/lib/auth/session";
import { removeStaffPushSubscription } from "@/lib/notifications/subscriptions";
import {
  markStaffClientOffline,
  StaffClientIdSchema,
} from "@/lib/presence/staff-presence";
import { handleAdminRouteError } from "../_utils";

const LogoutPayloadSchema = z.object({
  clientId: StaffClientIdSchema.optional(),
  pushEndpoint: z.string().trim().min(16).max(2048).optional(),
});

async function parseLogoutPayload(request?: Request): Promise<{
  clientId?: string;
  pushEndpoint?: string;
}> {
  if (!request) {
    return {};
  }

  const raw = (await request.text().catch(() => "")).trim();
  if (!raw) {
    return {};
  }

  try {
    const json: unknown = JSON.parse(raw);
    const parsed = LogoutPayloadSchema.safeParse(json);
    if (!parsed.success) {
      return {};
    }
    return {
      clientId: parsed.data.clientId,
      pushEndpoint: parsed.data.pushEndpoint,
    };
  } catch {
    return {};
  }
}

/**
 * POST /api/admin/logout
 * Clears staff presence and device push subscription best-effort, then removes the admin session cookie.
 */
export async function POST(request?: Request): Promise<NextResponse> {
  try {
    const session = await getStaffSessionFromCookies();
    if (session) {
      const { clientId, pushEndpoint } = await parseLogoutPayload(request);

      await Promise.allSettled([
        markStaffClientOffline(session.staffId, clientId),
        ...(pushEndpoint
          ? [removeStaffPushSubscription(session.staffId, pushEndpoint)]
          : []),
      ]);
    }

    await clearStaffSessionCookie();
    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (err) {
    return handleAdminRouteError(err);
  }
}
