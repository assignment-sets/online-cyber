import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaff } from "@/lib/auth/session";
import { getSupabaseAdmin } from "@/lib/db/supabase-admin";
import { logger } from "@/lib/logger";
import {
  BadRequestError,
  WORK_REQUEST_WITH_ASSIGNEE_SELECT,
  handleAdminRouteError,
  isPostgresErrorCode,
  parseJsonBody,
  type IdRouteContext,
} from "../../../_utils";

const AssignmentActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("claim"),
  }),
  z.object({
    action: z.literal("assign"),
    assigneeStaffId: z.string().uuid("Invalid staff member ID."),
    expectedAssigneeId: z.string().uuid().nullable().optional(),
  }),
  z.object({
    action: z.literal("unassign"),
    expectedAssigneeId: z.string().uuid().nullable().optional(),
  }),
]);

interface AssigneeSummary {
  id: string;
  username: string;
  role: string;
}

function isAssignableStatus(status: string): boolean {
  return status === "PENDING" || status === "IN_PROGRESS";
}

function nonAssignableStatusResponse(status: string): NextResponse {
  if (status === "INITIATED" || status === "DRAFT_AWAITING_ADVANCE") {
    return NextResponse.json(
      { error: "Cannot assign an incomplete or unpaid draft request." },
      { status: 400 }
    );
  }
  return NextResponse.json(
    { error: `Cannot change assignment on a ${status} request.` },
    { status: 400 }
  );
}

function extractAssignee(record: {
  assigned_staff?: unknown;
}): AssigneeSummary | null {
  const raw = record.assigned_staff;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const candidate = raw as Record<string, unknown>;
  if (
    typeof candidate.id === "string" &&
    typeof candidate.username === "string" &&
    typeof candidate.role === "string"
  ) {
    return {
      id: candidate.id,
      username: candidate.username,
      role: candidate.role,
    };
  }
  return null;
}

function conflictResponse(
  code: "ALREADY_ASSIGNED" | "ASSIGNMENT_CONFLICT",
  currentAssignee: AssigneeSummary | null
): NextResponse {
  const message = currentAssignee
    ? `This request is already assigned to ${currentAssignee.username}.`
    : "Assignment changed concurrently. Please review the latest state.";

  return NextResponse.json(
    {
      error: message,
      code,
      currentAssignee,
    },
    { status: 409 }
  );
}

async function fetchRequestWithAssignee(requestId: string) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("work_requests")
    .select(WORK_REQUEST_WITH_ASSIGNEE_SELECT)
    .eq("id", requestId)
    .maybeSingle();

  if (error) {
    if (isPostgresErrorCode(error, "22P02")) {
      throw new BadRequestError("Invalid request ID format.");
    }
    throw new Error(`Failed to fetch work request: ${error.message}`);
  }

  return data;
}

/**
 * PATCH /api/admin/requests/[id]/assignment
 * Atomically claims, assigns/reassigns (owner only), or releases a work request.
 */
export async function PATCH(
  request: Request,
  context: IdRouteContext
): Promise<NextResponse> {
  try {
    const staff = await requireStaff();

    const { id } = await context.params;
    const requestId = id.trim();
    if (!requestId) {
      throw new BadRequestError("Request ID is required.");
    }

    const body = await parseJsonBody(request);
    const parsed = AssignmentActionSchema.parse(body);
    const supabase = getSupabaseAdmin();

    if (parsed.action === "claim") {
      const { data: updated, error: updateError } = await supabase
        .from("work_requests")
        .update({
          assigned_staff_id: staff.staffId,
          assigned_by_staff_id: staff.staffId,
          assigned_at: new Date().toISOString(),
        })
        .eq("id", requestId)
        .is("assigned_staff_id", null)
        .in("status", ["PENDING", "IN_PROGRESS"])
        .select(WORK_REQUEST_WITH_ASSIGNEE_SELECT)
        .maybeSingle();

      if (updateError) {
        if (isPostgresErrorCode(updateError, "22P02")) {
          throw new BadRequestError("Invalid request ID format.");
        }
        throw new Error(`Failed to claim work request: ${updateError.message}`);
      }

      if (updated) {
        logger.info("work_request_claimed", {
          requestId,
          staffId: staff.staffId,
        });
        return NextResponse.json({ request: updated }, { status: 200 });
      }

      const existing = await fetchRequestWithAssignee(requestId);
      if (!existing) {
        return NextResponse.json(
          { error: "Work request not found." },
          { status: 404 }
        );
      }

      if (!isAssignableStatus(existing.status)) {
        return nonAssignableStatusResponse(existing.status);
      }

      if (existing.assigned_staff_id === staff.staffId) {
        return NextResponse.json({ request: existing }, { status: 200 });
      }

      return conflictResponse("ALREADY_ASSIGNED", extractAssignee(existing));
    }

    if (parsed.action === "assign") {
      if (staff.role !== "owner") {
        return NextResponse.json(
          {
            error:
              "Only the owner can assign or reassign requests to staff members.",
          },
          { status: 403 }
        );
      }

      const { data: targetStaff, error: staffError } = await supabase
        .from("staff_users")
        .select("id, username, role, is_active")
        .eq("id", parsed.assigneeStaffId)
        .maybeSingle();

      if (staffError) {
        if (isPostgresErrorCode(staffError, "22P02")) {
          throw new BadRequestError("Invalid staff member ID.");
        }
        throw new Error(`Failed to verify target staff: ${staffError.message}`);
      }

      if (!targetStaff || targetStaff.is_active !== true) {
        return NextResponse.json(
          {
            error: "Selected staff member is inactive or does not exist.",
            fieldErrors: {
              assigneeStaffId: [
                "Selected staff member is inactive or does not exist.",
              ],
            },
          },
          { status: 400 }
        );
      }

      let updateQuery = supabase
        .from("work_requests")
        .update({
          assigned_staff_id: targetStaff.id,
          assigned_by_staff_id: staff.staffId,
          assigned_at: new Date().toISOString(),
        })
        .eq("id", requestId)
        .in("status", ["PENDING", "IN_PROGRESS"]);

      if (parsed.expectedAssigneeId === null) {
        updateQuery = updateQuery.is("assigned_staff_id", null);
      } else if (typeof parsed.expectedAssigneeId === "string") {
        updateQuery = updateQuery.eq(
          "assigned_staff_id",
          parsed.expectedAssigneeId
        );
      }

      const { data: updated, error: updateError } = await updateQuery
        .select(WORK_REQUEST_WITH_ASSIGNEE_SELECT)
        .maybeSingle();

      if (updateError) {
        if (isPostgresErrorCode(updateError, "22P02")) {
          throw new BadRequestError("Invalid request ID format.");
        }
        throw new Error(`Failed to assign work request: ${updateError.message}`);
      }

      if (updated) {
        const eventName = parsed.expectedAssigneeId
          ? "work_request_reassigned"
          : "work_request_assigned";
        logger.info(eventName, {
          requestId,
          assigneeStaffId: targetStaff.id,
          assignedByStaffId: staff.staffId,
        });
        return NextResponse.json({ request: updated }, { status: 200 });
      }

      const existing = await fetchRequestWithAssignee(requestId);
      if (!existing) {
        return NextResponse.json(
          { error: "Work request not found." },
          { status: 404 }
        );
      }

      if (!isAssignableStatus(existing.status)) {
        return nonAssignableStatusResponse(existing.status);
      }

      return conflictResponse("ASSIGNMENT_CONFLICT", extractAssignee(existing));
    }

    // action === "unassign"
    let unassignQuery = supabase
      .from("work_requests")
      .update({
        assigned_staff_id: null,
        assigned_by_staff_id: null,
        assigned_at: null,
        status: "PENDING",
      })
      .eq("id", requestId)
      .in("status", ["PENDING", "IN_PROGRESS"]);

    if (staff.role !== "owner") {
      unassignQuery = unassignQuery.eq("assigned_staff_id", staff.staffId);
    } else if (typeof parsed.expectedAssigneeId === "string") {
      unassignQuery = unassignQuery.eq(
        "assigned_staff_id",
        parsed.expectedAssigneeId
      );
    }

    const { data: updated, error: unassignError } = await unassignQuery
      .select(WORK_REQUEST_WITH_ASSIGNEE_SELECT)
      .maybeSingle();

    if (unassignError) {
      if (isPostgresErrorCode(unassignError, "22P02")) {
        throw new BadRequestError("Invalid request ID format.");
      }
      throw new Error(
        `Failed to release work request: ${unassignError.message}`
      );
    }

    if (updated) {
      logger.info("work_request_unassigned", {
        requestId,
        releasedByStaffId: staff.staffId,
      });
      return NextResponse.json({ request: updated }, { status: 200 });
    }

    const existing = await fetchRequestWithAssignee(requestId);
    if (!existing) {
      return NextResponse.json(
        { error: "Work request not found." },
        { status: 404 }
      );
    }

    if (!isAssignableStatus(existing.status)) {
      return nonAssignableStatusResponse(existing.status);
    }

    if (existing.assigned_staff_id === null) {
      return NextResponse.json({ request: existing }, { status: 200 });
    }

    if (staff.role !== "owner" && existing.assigned_staff_id !== staff.staffId) {
      return NextResponse.json(
        {
          error:
            "Only the owner can release a request assigned to another staff member.",
        },
        { status: 403 }
      );
    }

    return conflictResponse("ASSIGNMENT_CONFLICT", extractAssignee(existing));
  } catch (err) {
    return handleAdminRouteError(err);
  }
}
