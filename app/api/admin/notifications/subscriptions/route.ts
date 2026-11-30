import { connection, NextResponse } from "next/server";
import { z } from "zod";
import { requireStaff } from "@/lib/auth/session";
import {
  PushSubscriptionSchema,
  removeStaffPushSubscription,
  upsertStaffPushSubscription,
} from "@/lib/notifications/subscriptions";
import { BadRequestError, handleAdminRouteError, parseJsonBody } from "../../_utils";

const DeleteSubscriptionSchema = z.object({
  endpoint: z.string().trim().min(16).max(2048).optional(),
});

/**
 * POST /api/admin/notifications/subscriptions
 * Registers or refreshes the calling staff member's browser push subscription.
 */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    await connection();
    const staff = await requireStaff();
    const body = await parseJsonBody(request);
    const subscription = PushSubscriptionSchema.parse(body);

    await upsertStaffPushSubscription(
      staff.staffId,
      subscription,
      request.headers.get("user-agent")
    );

    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (err) {
    return handleAdminRouteError(err);
  }
}

/**
 * DELETE /api/admin/notifications/subscriptions
 * Removes a specific browser push subscription endpoint (or all endpoints for the staff user).
 */
export async function DELETE(request: Request): Promise<NextResponse> {
  try {
    await connection();
    const staff = await requireStaff();

    const raw = (await request.text().catch(() => "")).trim();
    let endpoint: string | undefined;

    if (raw) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw new BadRequestError("Invalid JSON request body.");
      }
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new BadRequestError("Request body must be a JSON object.");
      }
      endpoint = DeleteSubscriptionSchema.parse(parsed).endpoint;
    }

    await removeStaffPushSubscription(staff.staffId, endpoint);
    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (err) {
    return handleAdminRouteError(err);
  }
}
