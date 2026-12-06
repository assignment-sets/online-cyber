"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircleIcon,
  ChevronRightIcon,
  InboxIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SearchIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { SubmittedWhileClosedIndicator } from "@/components/admin/submitted-while-closed-indicator";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  extractApiError,
  formatDateTime,
  formatPaiseToInr,
  getRequestStatusBadge,
  getSnapshotMeta,
  type AdminStaffSession,
  type AssignedStaffSummary,
  type StaffAccount,
  type StaffWorkloadEntry,
  type WorkRequestWithAssignee,
} from "./admin-types";
import {
  formatRelativeAge,
  getWorkAgeTier,
  type WorkAgeFilter,
} from "@/lib/domain/work-aging";
import { cn } from "@/lib/utils";
import { RequestDetailSheet } from "./request-detail-sheet";

const STATUS_FILTER_ITEMS = [
  { value: "ACTIVE", label: "All Active" },
  { value: "PENDING", label: "Pending" },
  { value: "IN_PROGRESS", label: "In Progress" },
  { value: "COMPLETED", label: "Completed" },
  { value: "CANCELED", label: "Canceled" },
  { value: "INITIATED", label: "Initiated (Uploading)" },
  { value: "DRAFT_AWAITING_ADVANCE", label: "Draft (Awaiting Advance)" },
] as const;

type StatusFilterValue = (typeof STATUS_FILTER_ITEMS)[number]["value"];

export const QUEUE_POLL_INTERVAL_MS = 15_000;
export const QUEUE_POLL_MAX_BACKOFF_MS = 60_000;

interface QueueFilters {
  status: StatusFilterValue;
  assignee: string;
  age: WorkAgeFilter;
  q: string;
  from: string;
  to: string;
}

const AGE_FILTER_ITEMS = [
  { value: "ALL", label: "Any Age" },
  { value: "AGING", label: "Aging (3h+)" },
  { value: "STALE", label: "Stale (12h+)" },
] as const;

const BASE_ASSIGNEE_FILTER_ITEMS = [
  { value: "ALL", label: "All Assignees" },
  { value: "ME", label: "Assigned to Me" },
  { value: "UNASSIGNED", label: "Unassigned" },
] as const;

interface QueueTabProps {
  currentStaff?: AdminStaffSession;
  initialAssignee?: string;
}

async function fetchAssignableStaffMembers(): Promise<
  AssignedStaffSummary[] | null
> {
  try {
    const workloadResponse = await fetch(
      "/api/admin/staff/workload?period=today",
      { cache: "no-store" }
    );
    if (workloadResponse.ok) {
      const workloadPayload = (await workloadResponse
        .json()
        .catch(() => null)) as {
        workload?: StaffWorkloadEntry[];
      } | null;

      if (
        workloadPayload?.workload &&
        Array.isArray(workloadPayload.workload)
      ) {
        return workloadPayload.workload.map((entry) => ({
          id: entry.staffId,
          username: entry.username,
          role: entry.role,
          activeCount: entry.activeCount,
          isOnline: entry.isOnline,
        }));
      }
    }

    const staffResponse = await fetch("/api/admin/staff", {
      cache: "no-store",
    });
    if (!staffResponse.ok) return null;
    const staffPayload = (await staffResponse.json().catch(() => null)) as {
      staff?: StaffAccount[];
    } | null;
    if (!staffPayload?.staff) return null;

    return staffPayload.staff
      .filter(
        (member) =>
          member.is_active &&
          (member.role === "owner" || member.role === "admin")
      )
      .map((member) => ({
        id: member.id,
        username: member.username,
        role: member.role as AdminStaffSession["role"],
      }));
  } catch {
    return null;
  }
}

const syncTimeFormatter = new Intl.DateTimeFormat("en-IN", {
  timeStyle: "short",
});

function formatSyncTime(date: Date): string {
  return syncTimeFormatter.format(date);
}

/**
 * Work Queue & Lost-Token Recovery tab for searching, filtering, and inspecting customer requests.
 */
export function QueueTab({
  currentStaff,
  initialAssignee,
}: QueueTabProps = {}) {
  const initialAssigneeValue = initialAssignee || "ALL";
  const [statusFilter, setStatusFilter] =
    useState<StatusFilterValue>("ACTIVE");
  const [assigneeFilter, setAssigneeFilter] =
    useState<string>(initialAssigneeValue);
  const [ageFilter, setAgeFilter] = useState<WorkAgeFilter>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  const [assignableStaff, setAssignableStaff] = useState<
    AssignedStaffSummary[]
  >([]);
  const [requests, setRequests] = useState<WorkRequestWithAssignee[]>([]);
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [syncWarning, setSyncWarning] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(
    null
  );
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  const appliedFiltersRef = useRef<QueueFilters>({
    status: "ACTIVE",
    assignee: initialAssigneeValue,
    age: "ALL",
    q: "",
    from: "",
    to: "",
  });
  const abortControllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const inFlightForegroundRef = useRef(false);
  const pollTimerRef = useRef<number | null>(null);
  const consecutiveFailuresRef = useRef(0);
  const authExpiredRef = useRef(false);
  const mountedRef = useRef(true);
  const loadRequestsRef = useRef<
    (
      filters: QueueFilters,
      options?: { silent?: boolean; isMount?: boolean }
    ) => Promise<void>
  >(async () => {});

  const clearPollTimer = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const scheduleNextPoll = useCallback(() => {
    clearPollTimer();
    if (
      !mountedRef.current ||
      authExpiredRef.current ||
      document.visibilityState !== "visible"
    ) {
      return;
    }

    const delay = Math.min(
      QUEUE_POLL_INTERVAL_MS * 2 ** consecutiveFailuresRef.current,
      QUEUE_POLL_MAX_BACKOFF_MS
    );

    pollTimerRef.current = window.setTimeout(() => {
      pollTimerRef.current = null;
      void loadRequestsRef.current(appliedFiltersRef.current, { silent: true });
    }, delay);
  }, [clearPollTimer]);

  const loadRequests = useCallback(
    async (
      filters: QueueFilters,
      options?: { silent?: boolean; isMount?: boolean }
    ) => {
      const silent = options?.silent ?? false;
      const isMount = options?.isMount ?? false;

      if (silent && (inFlightForegroundRef.current || authExpiredRef.current)) {
        return;
      }

      clearPollTimer();
      abortControllerRef.current?.abort();

      const controller = new AbortController();
      abortControllerRef.current = controller;
      const seq = ++requestSeqRef.current;

      if (!silent) {
        inFlightForegroundRef.current = true;
        authExpiredRef.current = false;
        if (!isMount) {
          setLoading(true);
          setErrorMessage(null);
          setSyncWarning(null);
        }
      }

      try {
        const params = new URLSearchParams();
        if (filters.status !== "ACTIVE") {
          params.set("status", filters.status);
        }
        if (filters.assignee && filters.assignee !== "ALL") {
          params.set("assignee", filters.assignee);
        }
        if (filters.age && filters.age !== "ALL") {
          params.set("age", filters.age);
        }
        if (filters.q.trim()) {
          params.set("q", filters.q.trim());
        }
        if (filters.from) {
          params.set("from", filters.from);
        }
        if (filters.to) {
          params.set("to", filters.to);
        }

        const qs = params.toString();
        const response = await fetch(
          `/api/admin/requests${qs ? `?${qs}` : ""}`,
          { cache: "no-store", signal: controller.signal }
        );

        if (!mountedRef.current || seq !== requestSeqRef.current) {
          return;
        }

        const payload = (await response.json().catch(() => null)) as {
          requests?: WorkRequestWithAssignee[];
          error?: string;
        } | null;

        if (!mountedRef.current || seq !== requestSeqRef.current) {
          return;
        }

        if (response.status === 401) {
          authExpiredRef.current = true;
          clearPollTimer();
          setSyncWarning(null);
          setErrorMessage(
            extractApiError(payload, "Session expired. Please sign in again.")
          );
          if (!silent) {
            setRequests([]);
          }
          return;
        }

        if (!response.ok || !payload?.requests) {
          if (silent) {
            consecutiveFailuresRef.current += 1;
            setSyncWarning("Sync paused · retrying…");
          } else {
            setErrorMessage(
              extractApiError(payload, "Failed to load work requests.")
            );
            setRequests([]);
          }
          return;
        }

        consecutiveFailuresRef.current = 0;
        setRequests(payload.requests);
        setErrorMessage(null);
        setSyncWarning(null);
        setLastSyncedAt(new Date());
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        if (!mountedRef.current || seq !== requestSeqRef.current) {
          return;
        }
        if (silent) {
          consecutiveFailuresRef.current += 1;
          setSyncWarning("Sync paused · retrying…");
        } else {
          setErrorMessage("Network error while fetching work requests.");
          setRequests([]);
        }
      } finally {
        if (mountedRef.current && seq === requestSeqRef.current) {
          if (!silent) {
            inFlightForegroundRef.current = false;
            setLoading(false);
          }
          scheduleNextPoll();
        }
      }
    },
    [clearPollTimer, scheduleNextPoll]
  );

  useEffect(() => {
    loadRequestsRef.current = loadRequests;
  }, [loadRequests]);

  useEffect(() => {
    mountedRef.current = true;
    void loadRequests(appliedFiltersRef.current, {
      silent: false,
      isMount: true,
    });

    function handleVisibilityChange() {
      if (document.visibilityState === "hidden") {
        clearPollTimer();
        return;
      }
      if (document.visibilityState === "visible" && !authExpiredRef.current) {
        void loadRequestsRef.current(appliedFiltersRef.current, {
          silent: true,
        });
      }
    }

    function handleOnline() {
      if (document.visibilityState === "visible" && !authExpiredRef.current) {
        void loadRequestsRef.current(appliedFiltersRef.current, {
          silent: true,
        });
      }
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("online", handleOnline);

    return () => {
      mountedRef.current = false;
      clearPollTimer();
      abortControllerRef.current?.abort();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("online", handleOnline);
    };
  }, [clearPollTimer, loadRequests]);

  const refreshAssignableStaff = useCallback(async () => {
    if (currentStaff?.role !== "owner") {
      return;
    }
    const members = await fetchAssignableStaffMembers();
    if (mountedRef.current && members) {
      setAssignableStaff(members);
    }
  }, [currentStaff?.role]);

  useEffect(() => {
    if (currentStaff?.role !== "owner") {
      return;
    }
    let active = true;
    void fetchAssignableStaffMembers().then((members) => {
      if (active && members) {
        setAssignableStaff(members);
      }
    });
    return () => {
      active = false;
    };
  }, [currentStaff?.role]);

  function handleSearchSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextFilters: QueueFilters = {
      status: statusFilter,
      assignee: assigneeFilter,
      age: ageFilter,
      q: searchQuery,
      from: fromDate,
      to: toDate,
    };
    appliedFiltersRef.current = nextFilters;
    void loadRequests(nextFilters, { silent: false });
  }

  function handleReset() {
    setStatusFilter("ACTIVE");
    setAssigneeFilter("ALL");
    setAgeFilter("ALL");
    setSearchQuery("");
    setFromDate("");
    setToDate("");
    const nextFilters: QueueFilters = {
      status: "ACTIVE",
      assignee: "ALL",
      age: "ALL",
      q: "",
      from: "",
      to: "",
    };
    appliedFiltersRef.current = nextFilters;
    void loadRequests(nextFilters, { silent: false });
  }

  async function handleQuickClaim(requestId: string) {
    setClaimingId(requestId);
    try {
      const response = await fetch(
        `/api/admin/requests/${requestId}/assignment`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "claim" }),
        }
      );

      const payload = (await response.json().catch(() => null)) as {
        request?: WorkRequestWithAssignee;
        error?: string;
      } | null;

      if (response.status === 409) {
        toast.warning(
          extractApiError(payload, "This request was already claimed.")
        );
        void loadRequests(appliedFiltersRef.current, { silent: true });
        void refreshAssignableStaff();
        return;
      }

      if (!response.ok || !payload?.request) {
        toast.error(extractApiError(payload, "Failed to claim request."));
        return;
      }

      const updated = payload.request;
      setRequests((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item))
      );
      toast.success("Request claimed.");
      void loadRequests(appliedFiltersRef.current, { silent: true });
      void refreshAssignableStaff();
    } catch {
      toast.error("Network error while claiming request.");
    } finally {
      setClaimingId(null);
    }
  }

  function handleInspectRequest(id: string) {
    setSelectedRequestId(id);
    void refreshAssignableStaff();
  }

  const effectiveAssignableStaff =
    currentStaff?.role === "owner" ? assignableStaff : [];

  const assigneeFilterItems = [
    ...BASE_ASSIGNEE_FILTER_ITEMS,
    ...effectiveAssignableStaff.map((member) => ({
      value: member.id,
      label:
        member.id === currentStaff?.staffId
          ? `${member.username} (You)`
          : member.username,
    })),
  ];

  const activeExtraFilterCount = [
    statusFilter !== "ACTIVE",
    assigneeFilter !== "ALL",
    ageFilter !== "ALL",
    fromDate !== "",
    toDate !== "",
  ].filter(Boolean).length;

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-col gap-0.5">
              <CardTitle>Work Queue</CardTitle>
              <CardDescription className="hidden sm:block">
                Active jobs. Search by token, phone, or email to recover a lost
                token.
              </CardDescription>
            </div>
            <div className="flex shrink-0 items-center gap-2 sm:gap-3">
              {syncWarning ? (
                <output
                  aria-live="polite"
                  className="text-xs font-medium text-warning tabular-nums"
                >
                  {syncWarning}
                </output>
              ) : lastSyncedAt ? (
                <output
                  aria-live="polite"
                  className="text-xs text-muted-foreground tabular-nums"
                >
                  Updated {formatSyncTime(lastSyncedAt)}
                </output>
              ) : null}
              <Button
                variant="ghost"
                size="sm"
                aria-label="Refresh work queue"
                title="Refresh"
                className="size-8 px-0 sm:w-auto sm:px-2.5"
                onClick={() =>
                  void loadRequests(appliedFiltersRef.current, {
                    silent: false,
                  })
                }
                disabled={loading}
              >
                <RefreshCwIcon data-icon="inline-start" aria-hidden="true" />
                <span className="hidden sm:inline">Refresh</span>
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 sm:gap-4">
          <form
            onSubmit={(event) => {
              handleSearchSubmit(event);
              setMobileFiltersOpen(false);
            }}
            className="flex flex-col gap-2.5 md:grid md:grid-cols-12 md:items-end md:gap-3 md:rounded-lg md:bg-muted/50 md:p-3"
          >
            <div className="flex items-center gap-1.5 md:contents">
              <Field className="min-w-0 flex-1 md:col-span-6">
                <FieldLabel
                  htmlFor="queue-search-input"
                  className="sr-only md:not-sr-only"
                >
                  Token, Phone, or Email
                </FieldLabel>
                <Input
                  id="queue-search-input"
                  name="q"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Search token, phone, or email…"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                />
              </Field>

              <Button
                type="button"
                variant={
                  mobileFiltersOpen || activeExtraFilterCount > 0
                    ? "secondary"
                    : "outline"
                }
                size="icon"
                aria-label="Toggle filters"
                aria-expanded={mobileFiltersOpen}
                onClick={() => setMobileFiltersOpen((prev) => !prev)}
                className="relative shrink-0 md:hidden"
              >
                <SlidersHorizontalIcon aria-hidden="true" />
                {activeExtraFilterCount > 0 ? (
                  <span className="absolute -top-1 -right-1 flex size-4 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground tabular-nums">
                    {activeExtraFilterCount}
                  </span>
                ) : null}
              </Button>

              <Button
                type="submit"
                size="icon"
                aria-label="Apply search"
                disabled={loading}
                className="shrink-0 md:hidden"
              >
                <SearchIcon aria-hidden="true" />
              </Button>
            </div>

            <div
              className={cn(
                "grid grid-cols-2 gap-2.5 rounded-lg border bg-muted/40 p-3 md:contents",
                !mobileFiltersOpen && "hidden md:contents"
              )}
            >
              <Field className="col-span-1 md:col-span-3">
                <FieldLabel htmlFor="queue-status-select">Status</FieldLabel>
                <Select
                  items={[...STATUS_FILTER_ITEMS]}
                  value={statusFilter}
                  onValueChange={(value) => {
                    if (value) {
                      const nextStatus = value as StatusFilterValue;
                      setStatusFilter(nextStatus);
                      const nextFilters: QueueFilters = {
                        status: nextStatus,
                        assignee: assigneeFilter,
                        age: ageFilter,
                        q: searchQuery,
                        from: fromDate,
                        to: toDate,
                      };
                      appliedFiltersRef.current = nextFilters;
                      void loadRequests(nextFilters, { silent: false });
                    }
                  }}
                >
                  <SelectTrigger id="queue-status-select" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectGroup>
                      {STATUS_FILTER_ITEMS.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>

              <Field className="col-span-1 md:col-span-3">
                <FieldLabel htmlFor="queue-assignee-select">
                  Assignee
                </FieldLabel>
                <Select
                  items={assigneeFilterItems}
                  value={assigneeFilter}
                  onValueChange={(value) => {
                    if (value) {
                      setAssigneeFilter(value);
                      const nextFilters: QueueFilters = {
                        status: statusFilter,
                        assignee: value,
                        age: ageFilter,
                        q: searchQuery,
                        from: fromDate,
                        to: toDate,
                      };
                      appliedFiltersRef.current = nextFilters;
                      void loadRequests(nextFilters, { silent: false });
                    }
                  }}
                >
                  <SelectTrigger id="queue-assignee-select" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectGroup>
                      {assigneeFilterItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>

              <Field className="col-span-2 md:col-span-4">
                <FieldLabel htmlFor="queue-age-select">Idle Time</FieldLabel>
                <Select
                  items={[...AGE_FILTER_ITEMS]}
                  value={ageFilter}
                  onValueChange={(value) => {
                    if (value) {
                      const nextAge = value as WorkAgeFilter;
                      setAgeFilter(nextAge);
                      const nextFilters: QueueFilters = {
                        status: statusFilter,
                        assignee: assigneeFilter,
                        age: nextAge,
                        q: searchQuery,
                        from: fromDate,
                        to: toDate,
                      };
                      appliedFiltersRef.current = nextFilters;
                      void loadRequests(nextFilters, { silent: false });
                    }
                  }}
                >
                  <SelectTrigger id="queue-age-select" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectGroup>
                      {AGE_FILTER_ITEMS.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>

              <Field className="col-span-1 md:col-span-3">
                <FieldLabel htmlFor="queue-from-date">From</FieldLabel>
                <Input
                  id="queue-from-date"
                  name="from"
                  type="date"
                  value={fromDate}
                  onChange={(event) => setFromDate(event.target.value)}
                />
              </Field>

              <Field className="col-span-1 md:col-span-3">
                <FieldLabel htmlFor="queue-to-date">To</FieldLabel>
                <Input
                  id="queue-to-date"
                  name="to"
                  type="date"
                  value={toDate}
                  onChange={(event) => setToDate(event.target.value)}
                />
              </Field>

              <div className="col-span-2 flex items-center justify-end gap-2 pt-1 md:col-span-2 md:pt-0">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  title="Reset filters"
                  aria-label="Reset filters"
                  onClick={() => {
                    handleReset();
                    setMobileFiltersOpen(false);
                  }}
                  disabled={loading}
                  className="md:size-7 md:px-0"
                >
                  <RotateCcwIcon
                    data-icon="inline-start"
                    aria-hidden="true"
                  />
                  <span className="md:hidden">Reset</span>
                </Button>
                <Button type="submit" size="sm" disabled={loading}>
                  <SearchIcon data-icon="inline-start" aria-hidden="true" />
                  Filter
                </Button>
              </div>
            </div>
          </form>

          {errorMessage ? (
            <Alert variant="destructive">
              <AlertCircleIcon aria-hidden="true" />
              <AlertTitle>Failed to load queue</AlertTitle>
              <AlertDescription>{errorMessage}</AlertDescription>
            </Alert>
          ) : loading ? (
            <output
              aria-live="polite"
              aria-label="Loading work queue"
              className="flex flex-col gap-2"
            >
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </output>
          ) : requests.length === 0 ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <InboxIcon aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>No matching requests</EmptyTitle>
                <EmptyDescription>
                  Try adjusting your status filter, search query, or date range.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Token</TableHead>
                  <TableHead>Service</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead>Total / Paid</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Assignee</TableHead>
                  <TableHead>Submitted</TableHead>
                  <TableHead className="text-right">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {requests.map((req) => {
                  const snapshot = getSnapshotMeta(req.service_snapshot);
                  const badge = getRequestStatusBadge(req.status);
                  return (
                    <TableRow key={req.id}>
                      <TableCell className="font-mono font-medium">
                        {req.token ? (
                          <Button
                            variant="link"
                            size="sm"
                            translate="no"
                            className="h-auto p-0 font-mono"
                            onClick={() => handleInspectRequest(req.id)}
                          >
                            {req.token}
                          </Button>
                        ) : req.status === "INITIATED" ? (
                          <Badge variant="info">Uploading Files</Badge>
                        ) : (
                          <Badge variant="warning">Awaiting Advance</Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium">{snapshot.name}</span>
                          {req.submitted_while_closed ? (
                            <SubmittedWhileClosedIndicator />
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col text-xs">
                          <span>{req.customer_phone || "—"}</span>
                          <span className="text-muted-foreground">
                            {req.customer_email || "—"}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col text-xs tabular-nums">
                          <span className="font-medium">
                            {formatPaiseToInr(req.total_amount_paise)}
                          </span>
                          <span
                            className={cn(
                              req.total_amount_paise > 0 &&
                                req.amount_paid_paise >= req.total_amount_paise
                                ? "font-medium text-success"
                                : req.status === "COMPLETED" &&
                                    req.amount_paid_paise <
                                      req.total_amount_paise
                                  ? "font-medium text-warning"
                                  : req.amount_paid_paise > 0
                                    ? "font-medium text-warning"
                                    : "text-muted-foreground"
                            )}
                          >
                            {req.total_amount_paise > 0 &&
                            req.amount_paid_paise >= req.total_amount_paise
                              ? "Paid"
                              : req.amount_paid_paise === 0
                                ? "Unpaid"
                                : `Partial · ${formatPaiseToInr(req.amount_paid_paise)} paid`}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col items-start gap-1">
                          <Badge variant={badge.variant}>{badge.label}</Badge>
                          {req.status === "PENDING" ||
                          req.status === "IN_PROGRESS" ? (
                            (() => {
                              const ageTier = getWorkAgeTier(req.updated_at);
                              return (
                                <span
                                  title={`Last activity: ${formatDateTime(req.updated_at)}`}
                                  className={cn(
                                    "inline-flex items-center gap-1 text-xs font-medium tabular-nums",
                                    ageTier === "stale"
                                      ? "text-destructive"
                                      : ageTier === "aging"
                                        ? "text-warning"
                                        : "text-success"
                                  )}
                                >
                                  <span
                                    aria-hidden="true"
                                    className={cn(
                                      "size-1.5 shrink-0 rounded-full",
                                      ageTier === "stale"
                                        ? "bg-destructive"
                                        : ageTier === "aging"
                                          ? "bg-warning"
                                          : "bg-success"
                                    )}
                                  />
                                  {formatRelativeAge(req.updated_at)}
                                </span>
                              );
                            })()
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        {req.assigned_staff ? (
                          <Badge
                            variant={
                              req.assigned_staff.id === currentStaff?.staffId
                                ? "info"
                                : "secondary"
                            }
                            className="max-w-32"
                          >
                            <span className="truncate">
                              {req.assigned_staff.id === currentStaff?.staffId
                                ? "You"
                                : req.assigned_staff.username}
                            </span>
                          </Badge>
                        ) : req.status === "PENDING" ||
                          req.status === "IN_PROGRESS" ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            disabled={claimingId === req.id}
                            onClick={() => void handleQuickClaim(req.id)}
                          >
                            {claimingId === req.id ? (
                              <Spinner data-icon="inline-start" />
                            ) : null}
                            Claim
                          </Button>
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            —
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground tabular-nums">
                        {formatDateTime(req.created_at)}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleInspectRequest(req.id)}
                        >
                          Inspect
                          <ChevronRightIcon
                            data-icon="inline-end"
                            aria-hidden="true"
                          />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <RequestDetailSheet
        key={selectedRequestId ?? "closed"}
        requestId={selectedRequestId}
        currentStaff={currentStaff}
        assignableStaff={effectiveAssignableStaff}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedRequestId(null);
          }
        }}
        onRequestUpdated={() => {
          void loadRequests(appliedFiltersRef.current, { silent: true });
          void refreshAssignableStaff();
        }}
      />
    </div>
  );
}
