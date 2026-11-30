import { connection, NextResponse } from "next/server";
import { requireStaff } from "@/lib/auth/session";
import {
  recordStaffHeartbeat,
  STAFF_ONLINE_TTL_MS,
  StaffPresencePayloadSchema,
} from "@/lib/presence/staff-presence";
import { handleAdminRouteError, parseJsonBody } from "../../_utils";

/**
 * POST /api/admin/presence/heartbeat
 * Records or refreshes the calling staff client's online heartbeat.
 */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    await connection();
    const staff = await requireStaff();
    const body = await parseJsonBody(request);
    const { clientId } = StaffPresencePayloadSchema.parse(body);

    const { lastSeenAt } = await recordStaffHeartbeat(staff.staffId, clientId);
    return NextResponse.json(
      { ok: true, lastSeenAt, ttlMs: STAFF_ONLINE_TTL_MS },
      { status: 200 }
    );
  } catch (err) {
    return handleAdminRouteError(err);
  }
}
