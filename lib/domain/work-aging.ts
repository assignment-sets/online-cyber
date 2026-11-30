export const WORK_AGING_WARNING_HOURS = 3;
export const WORK_AGING_STALE_HOURS = 12;

const MS_PER_MINUTE = 60 * 1000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;
const MS_PER_DAY = 24 * MS_PER_HOUR;
const IST_OFFSET_MS = (5 * 60 + 30) * MS_PER_MINUTE;

export type WorkAgeTier = "fresh" | "aging" | "stale";
export type WorkAgeFilter = "ALL" | "AGING" | "STALE";
export type WorkloadPeriod = "today" | "7d" | "month" | "2m";

export const WORKLOAD_PERIODS = ["today", "7d", "month", "2m"] as const;

/**
 * Classifies how long an active request has been sitting since its last update.
 * - `< 3h`: fresh (green)
 * - `3h – <12h`: aging (yellow)
 * - `>= 12h`: stale (red)
 */
export function getWorkAgeTier(
  isoTimestamp: string,
  nowMs: number = Date.now()
): WorkAgeTier {
  const ts = Date.parse(isoTimestamp);
  if (!Number.isFinite(ts)) {
    return "fresh";
  }

  const elapsedMs = Math.max(0, nowMs - ts);
  if (elapsedMs >= WORK_AGING_STALE_HOURS * MS_PER_HOUR) {
    return "stale";
  }
  if (elapsedMs >= WORK_AGING_WARNING_HOURS * MS_PER_HOUR) {
    return "aging";
  }
  return "fresh";
}

/**
 * Formats an elapsed duration into a compact, scannable relative age label (e.g. `<1m`, `25m`, `4h`, `2d`).
 */
export function formatRelativeAge(
  isoTimestamp: string,
  nowMs: number = Date.now()
): string {
  const ts = Date.parse(isoTimestamp);
  if (!Number.isFinite(ts)) {
    return "—";
  }

  const elapsedMs = Math.max(0, nowMs - ts);
  if (elapsedMs < MS_PER_MINUTE) {
    return "<1m";
  }
  if (elapsedMs < MS_PER_HOUR) {
    const mins = Math.floor(elapsedMs / MS_PER_MINUTE);
    return `${mins}m`;
  }
  if (elapsedMs < MS_PER_DAY) {
    const hours = Math.floor(elapsedMs / MS_PER_HOUR);
    return `${hours}h`;
  }
  const days = Math.floor(elapsedMs / MS_PER_DAY);
  return `${days}d`;
}

/**
 * Computes the ISO cutoff timestamp for `AGING` (3h+) or `STALE` (12h+) queries (`updated_at <= cutoff`).
 */
export function getAgingCutoffIso(
  filter: "AGING" | "STALE",
  nowMs: number = Date.now()
): string {
  const hours =
    filter === "STALE" ? WORK_AGING_STALE_HOURS : WORK_AGING_WARNING_HOURS;
  return new Date(nowMs - hours * MS_PER_HOUR).toISOString();
}

/**
 * Computes the UTC ISO start timestamp for a workload reporting period in IST (UTC+05:30).
 */
export function getWorkloadPeriodStartIso(
  period: WorkloadPeriod,
  nowMs: number = Date.now()
): string {
  if (period === "7d") {
    return new Date(nowMs - 7 * MS_PER_DAY).toISOString();
  }

  const istNow = new Date(nowMs + IST_OFFSET_MS);
  const year = istNow.getUTCFullYear();
  const month = istNow.getUTCMonth();
  const day = istNow.getUTCDate();

  if (period === "today") {
    const istMidnightUtcMs =
      Date.UTC(year, month, day, 0, 0, 0, 0) - IST_OFFSET_MS;
    return new Date(istMidnightUtcMs).toISOString();
  }

  if (period === "month") {
    const istMonthStartUtcMs =
      Date.UTC(year, month, 1, 0, 0, 0, 0) - IST_OFFSET_MS;
    return new Date(istMonthStartUtcMs).toISOString();
  }

  const istTwoMonthStartUtcMs =
    Date.UTC(year, month - 1, 1, 0, 0, 0, 0) - IST_OFFSET_MS;
  return new Date(istTwoMonthStartUtcMs).toISOString();
}
