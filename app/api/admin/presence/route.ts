import { connection, NextResponse } from "next/server";
import { requireStaff } from "@/lib/auth/session";
import { getStaffPresenceSummary } from "@/lib/presence/staff-presence";
import { handleAdminRouteError } from "../_utils";

/**
 * GET /api/admin/presence
 * Returns online/offline presence status for all active staff accounts.
 */
export async function GET(): Promise<NextResponse> {
  try {
    await connection();
    await requireStaff();
    const summary = await getStaffPresenceSummary();
    return NextResponse.json(summary, { status: 200 });
  } catch (err) {
    return handleAdminRouteError(err);
  }
}
