import { NextResponse } from "next/server";
import {
  clearStaffSessionCookie,
  getStaffSessionFromCookies,
} from "@/lib/auth/session";
import {
  markStaffClientOffline,
  parseOptionalClientId,
} from "@/lib/presence/staff-presence";
import { handleAdminRouteError } from "../_utils";

/**
 * POST /api/admin/logout
 * Clears staff presence best-effort and removes the admin session cookie.
 */
export async function POST(request?: Request): Promise<NextResponse> {
  try {
    const session = await getStaffSessionFromCookies();
    if (session) {
      const clientId = request
        ? await parseOptionalClientId(request, { strict: false })
        : undefined;
      try {
        await markStaffClientOffline(session.staffId, clientId);
      } catch {
        // Presence cleanup must never block staff sign-out.
      }
    }

    await clearStaffSessionCookie();
    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (err) {
    return handleAdminRouteError(err);
  }
}
