import { connection, NextResponse } from "next/server";
import { requireStaff } from "@/lib/auth/session";
import {
  markStaffClientOffline,
  parseOptionalClientId,
} from "@/lib/presence/staff-presence";
import { BadRequestError, handleAdminRouteError } from "../../_utils";

/**
 * POST /api/admin/presence/offline
 * Marks a single client tab (when `clientId` is provided) or all clients for the staff user offline.
 */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    await connection();
    const staff = await requireStaff();

    let clientId: string | undefined;
    try {
      clientId = await parseOptionalClientId(request, { strict: true });
    } catch (err) {
      if (err instanceof SyntaxError) {
        throw new BadRequestError("Invalid JSON request body.");
      }
      throw err;
    }

    await markStaffClientOffline(staff.staffId, clientId);
    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (err) {
    return handleAdminRouteError(err);
  }
}
