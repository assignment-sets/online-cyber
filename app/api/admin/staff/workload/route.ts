import { connection, NextResponse } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth/session";
import { getSupabaseAdmin } from "@/lib/db/supabase-admin";
import {
  WORKLOAD_PERIODS,
  getAgingCutoffIso,
  getWorkloadPeriodStartIso,
  type WorkloadPeriod,
} from "@/lib/domain/work-aging";
import { BadRequestError, handleAdminRouteError } from "../../_utils";

const WorkloadPeriodSchema = z.enum(WORKLOAD_PERIODS);

/**
 * GET /api/admin/staff/workload?period=today|7d|month|2m
 * Owner-only endpoint summarizing per-staff assignment load, stale tasks, and completed counts.
 */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    await connection();
    await requireOwner();

    const { searchParams } = new URL(request.url);
    const rawPeriod = searchParams.get("period")?.trim();

    let period: WorkloadPeriod = "today";
    if (rawPeriod) {
      const parsed = WorkloadPeriodSchema.safeParse(rawPeriod);
      if (!parsed.success) {
        throw new BadRequestError("Invalid 'period' filter.", {
          period: ["Period must be one of: today, 7d, month, 2m."],
        });
      }
      period = parsed.data;
    }

    const nowMs = Date.now();
    const periodStartIso = getWorkloadPeriodStartIso(period, nowMs);
    const staleCutoffMs = Date.parse(getAgingCutoffIso("STALE", nowMs));

    const supabase = getSupabaseAdmin();
    const [staffResult, activeResult, completedResult] = await Promise.all([
      supabase
        .from("staff_users")
        .select("id, username, role, is_active")
        .eq("is_active", true)
        .order("username", { ascending: true }),
      supabase
        .from("work_requests")
        .select("assigned_staff_id, status, updated_at")
        .in("status", ["PENDING", "IN_PROGRESS"]),
      supabase
        .from("work_requests")
        .select("assigned_staff_id, terminal_at")
        .eq("status", "COMPLETED")
        .not("assigned_staff_id", "is", null)
        .gte("terminal_at", periodStartIso),
    ]);

    if (staffResult.error) {
      throw new Error(
        `Failed to list active staff: ${staffResult.error.message}`
      );
    }
    if (activeResult.error) {
      throw new Error(
        `Failed to fetch active workload: ${activeResult.error.message}`
      );
    }
    if (completedResult.error) {
      throw new Error(
        `Failed to fetch completed counts: ${completedResult.error.message}`
      );
    }

    const activeStaff = staffResult.data ?? [];
    const activeRequests = activeResult.data ?? [];
    const completedRequests = completedResult.data ?? [];

    const byStaff = new Map<
      string,
      {
        staffId: string;
        username: string;
        role: "owner" | "admin";
        pendingCount: number;
        inProgressCount: number;
        staleCount: number;
        completedCount: number;
      }
    >();

    for (const member of activeStaff) {
      if (member.role !== "owner" && member.role !== "admin") continue;
      byStaff.set(member.id, {
        staffId: member.id,
        username: member.username,
        role: member.role,
        pendingCount: 0,
        inProgressCount: 0,
        staleCount: 0,
        completedCount: 0,
      });
    }

    let totalActiveAssigned = 0;
    let totalUnassignedActive = 0;
    let totalStaleActive = 0;

    for (const req of activeRequests) {
      const updatedMs = Date.parse(req.updated_at);
      const isStale = Number.isFinite(updatedMs) && updatedMs <= staleCutoffMs;
      if (isStale) {
        totalStaleActive += 1;
      }

      if (!req.assigned_staff_id) {
        totalUnassignedActive += 1;
        continue;
      }

      totalActiveAssigned += 1;
      const entry = byStaff.get(req.assigned_staff_id);
      if (!entry) continue;

      if (req.status === "PENDING") {
        entry.pendingCount += 1;
      } else if (req.status === "IN_PROGRESS") {
        entry.inProgressCount += 1;
      }
      if (isStale) {
        entry.staleCount += 1;
      }
    }

    for (const req of completedRequests) {
      if (!req.assigned_staff_id) continue;
      const entry = byStaff.get(req.assigned_staff_id);
      if (entry) {
        entry.completedCount += 1;
      }
    }

    const workload = Array.from(byStaff.values())
      .map((entry) => {
        const activeCount = entry.pendingCount + entry.inProgressCount;
        return {
          ...entry,
          activeCount,
          loadState: (activeCount === 0 ? "idle" : "busy") as "idle" | "busy",
        };
      })
      .sort(
        (a, b) =>
          a.activeCount - b.activeCount || a.username.localeCompare(b.username)
      );

    let idleStaffCount = 0;
    let busyStaffCount = 0;
    for (const item of workload) {
      if (item.loadState === "idle") {
        idleStaffCount += 1;
      } else {
        busyStaffCount += 1;
      }
    }

    return NextResponse.json(
      {
        period,
        summary: {
          totalActiveAssigned,
          totalUnassignedActive,
          totalStaleActive,
          idleStaffCount,
          busyStaffCount,
        },
        workload,
      },
      { status: 200 }
    );
  } catch (err) {
    return handleAdminRouteError(err);
  }
}
