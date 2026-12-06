"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertCircleIcon,
  RefreshCwIcon,
  Trash2Icon,
  UserPlusIcon,
  UsersIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import {
  extractApiError,
  formatDateTime,
  type StaffAccount,
  type StaffWorkloadEntry,
  type StaffWorkloadSummary,
  type WorkloadPeriod,
} from "./admin-types";

const WORKLOAD_PERIOD_ITEMS = [
  { value: "today", label: "Today" },
  { value: "7d", label: "Last 7 Days" },
  { value: "month", label: "This Month" },
  { value: "2m", label: "Last 2 Months" },
] as const;

interface StaffTabProps {
  currentStaffId: string;
  onInspectStaffQueue?: (staffId: string) => void;
}

async function requestStaffWorkload(period: WorkloadPeriod): Promise<{
  workload?: StaffWorkloadEntry[];
  summary?: StaffWorkloadSummary;
  error?: string;
}> {
  try {
    const response = await fetch(`/api/admin/staff/workload?period=${period}`, {
      cache: "no-store",
    });
    const payload = (await response.json().catch(() => null)) as {
      workload?: StaffWorkloadEntry[];
      summary?: StaffWorkloadSummary;
      error?: string;
    } | null;

    if (!response.ok || !payload?.workload || !payload?.summary) {
      return {
        error: extractApiError(payload, "Failed to load staff workload."),
      };
    }

    return {
      workload: payload.workload,
      summary: payload.summary,
    };
  } catch {
    return { error: "Network error while loading staff workload." };
  }
}

async function requestStaffAccounts(): Promise<{
  staff?: StaffAccount[];
  error?: string;
}> {
  try {
    const response = await fetch("/api/admin/staff", { cache: "no-store" });
    const payload = (await response.json().catch(() => null)) as {
      staff?: StaffAccount[];
      error?: string;
    } | null;

    if (!response.ok || !payload?.staff) {
      return {
        error: extractApiError(payload, "Failed to load staff accounts."),
      };
    }

    return { staff: payload.staff };
  } catch {
    return { error: "Network error while loading staff accounts." };
  }
}

/**
 * Owner-only Staff dashboard: live KPI overview, unified workload & account directory, and Add Admin modal.
 */
export function StaffTab({
  currentStaffId,
  onInspectStaffQueue,
}: StaffTabProps) {
  const [accounts, setAccounts] = useState<StaffAccount[]>([]);
  const [accountsLoading, setAccountsLoading] = useState(true);

  const [workloadPeriod, setWorkloadPeriod] = useState<WorkloadPeriod>("today");
  const [workload, setWorkload] = useState<StaffWorkloadEntry[]>([]);
  const [workloadSummary, setWorkloadSummary] =
    useState<StaffWorkloadSummary | null>(null);
  const [workloadLoading, setWorkloadLoading] = useState(true);
  const [workloadError, setWorkloadError] = useState<string | null>(null);

  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<{
    id: string;
    username: string;
  } | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const loadStaff = useCallback(async () => {
    setAccountsLoading(true);
    const result = await requestStaffAccounts();
    if (result.staff) {
      setAccounts(result.staff);
    } else {
      setAccounts([]);
    }
    setAccountsLoading(false);
  }, []);

  const loadWorkload = useCallback(async (period: WorkloadPeriod) => {
    setWorkloadLoading(true);
    setWorkloadError(null);
    const result = await requestStaffWorkload(period);
    if (result.workload && result.summary) {
      setWorkload(result.workload);
      setWorkloadSummary(result.summary);
    } else {
      setWorkloadError(result.error ?? "Failed to load staff workload.");
      setWorkload([]);
      setWorkloadSummary(null);
    }
    setWorkloadLoading(false);
  }, []);

  const handleRefreshAll = useCallback(async () => {
    await Promise.all([loadWorkload(workloadPeriod), loadStaff()]);
  }, [loadStaff, loadWorkload, workloadPeriod]);

  useEffect(() => {
    let active = true;
    void requestStaffAccounts().then((result) => {
      if (!active) return;
      if (result.staff) {
        setAccounts(result.staff);
      } else {
        setAccounts([]);
      }
      setAccountsLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    void requestStaffWorkload(workloadPeriod).then((result) => {
      if (!active) return;
      if (result.workload && result.summary) {
        setWorkload(result.workload);
        setWorkloadSummary(result.summary);
        setWorkloadError(null);
      } else {
        setWorkloadError(result.error ?? "Failed to load staff workload.");
        setWorkload([]);
        setWorkloadSummary(null);
      }
      setWorkloadLoading(false);
    });
    return () => {
      active = false;
    };
  }, [workloadPeriod]);

  async function handleCreateAdmin(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreateError(null);
    setIsCreating(true);

    try {
      const response = await fetch("/api/admin/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: username.trim(),
          password,
        }),
      });

      const payload = (await response.json().catch(() => null)) as {
        staff?: StaffAccount;
        error?: string;
        fieldErrors?: Record<string, string[]>;
      } | null;

      if (!response.ok || !payload?.staff) {
        setCreateError(
          extractApiError(payload, "Failed to create admin account.")
        );
        return;
      }

      toast.success(`Admin account "${payload.staff.username}" created.`);
      setUsername("");
      setPassword("");
      setCreateDialogOpen(false);
      await Promise.all([loadStaff(), loadWorkload(workloadPeriod)]);
    } catch {
      setCreateError("Network error while creating admin account.");
    } finally {
      setIsCreating(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      const response = await fetch(`/api/admin/staff/${deleteTarget.id}`, {
        method: "DELETE",
      });
      const payload = await response.json().catch(() => null);

      if (!response.ok) {
        toast.error(
          extractApiError(payload, "Failed to delete admin account.")
        );
        return;
      }

      toast.success(`Removed admin "${deleteTarget.username}".`);
      setDeleteTarget(null);
      await Promise.all([loadStaff(), loadWorkload(workloadPeriod)]);
    } catch {
      toast.error("Network error while deleting admin account.");
    } finally {
      setIsDeleting(false);
    }
  }

  const accountById = new Map(accounts.map((acc) => [acc.id, acc]));
  const totalStaffCount = workloadSummary
    ? workloadSummary.onlineStaffCount + workloadSummary.offlineStaffCount
    : workload.length;
  const isRefreshing = workloadLoading || accountsLoading;

  return (
    <div className="flex flex-col gap-4">
      {workloadLoading && !workloadSummary ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Skeleton className="h-[88px] rounded-xl" />
          <Skeleton className="h-[88px] rounded-xl" />
          <Skeleton className="h-[88px] rounded-xl" />
          <Skeleton className="h-[88px] rounded-xl" />
        </div>
      ) : workloadSummary ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="flex flex-col justify-between gap-2 rounded-xl border bg-card px-4 py-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                Online Staff
              </span>
              <span
                aria-hidden="true"
                className={cn(
                  "size-2 shrink-0 rounded-full",
                  workloadSummary.onlineStaffCount > 0
                    ? "bg-success"
                    : "bg-muted-foreground/30"
                )}
              />
            </div>
            <div className="flex items-baseline gap-1.5 tabular-nums">
              <span className="font-heading text-2xl font-semibold tracking-tight text-foreground">
                {workloadSummary.onlineStaffCount}
              </span>
              <span className="text-xs text-muted-foreground">
                / {totalStaffCount}
              </span>
            </div>
            <span className="text-xs text-muted-foreground tabular-nums">
              {workloadSummary.offlineStaffCount > 0
                ? `${workloadSummary.offlineStaffCount} offline`
                : "All online"}
            </span>
          </div>

          <div className="flex flex-col justify-between gap-2 rounded-xl border bg-card px-4 py-3.5">
            <span className="text-xs font-medium text-muted-foreground">
              Active Load
            </span>
            <div className="flex items-baseline gap-1.5 tabular-nums">
              <span className="font-heading text-2xl font-semibold tracking-tight text-foreground">
                {workloadSummary.busyStaffCount}
              </span>
              <span className="text-xs text-muted-foreground">busy</span>
            </div>
            <span className="text-xs text-muted-foreground tabular-nums">
              {workloadSummary.idleStaffCount} idle
            </span>
          </div>

          <div className="flex flex-col justify-between gap-2 rounded-xl border bg-card px-4 py-3.5">
            <span className="text-xs font-medium text-muted-foreground">
              Unassigned Queue
            </span>
            <div className="flex items-baseline gap-1.5 tabular-nums">
              <span
                className={cn(
                  "font-heading text-2xl font-semibold tracking-tight",
                  workloadSummary.totalUnassignedActive > 0
                    ? "text-warning"
                    : "text-foreground"
                )}
              >
                {workloadSummary.totalUnassignedActive}
              </span>
              <span className="text-xs text-muted-foreground">
                {workloadSummary.totalUnassignedActive === 1 ? "job" : "jobs"}
              </span>
            </div>
            <span className="text-xs text-muted-foreground">
              {workloadSummary.totalUnassignedActive > 0
                ? "Waiting to be claimed"
                : "All jobs assigned"}
            </span>
          </div>

          <div
            className={cn(
              "flex flex-col justify-between gap-2 rounded-xl border px-4 py-3.5",
              workloadSummary.totalStaleActive > 0
                ? "border-destructive/30 bg-destructive/4"
                : "bg-card"
            )}
          >
            <span className="text-xs font-medium text-muted-foreground">
              Stale (12h+)
            </span>
            <div className="flex items-baseline gap-1.5 tabular-nums">
              <span
                className={cn(
                  "font-heading text-2xl font-semibold tracking-tight",
                  workloadSummary.totalStaleActive > 0
                    ? "text-destructive"
                    : "text-foreground"
                )}
              >
                {workloadSummary.totalStaleActive}
              </span>
              <span className="text-xs text-muted-foreground">
                {workloadSummary.totalStaleActive === 1 ? "job" : "jobs"}
              </span>
            </div>
            <span
              className={cn(
                "text-xs",
                workloadSummary.totalStaleActive > 0
                  ? "text-destructive/90"
                  : "text-muted-foreground"
              )}
            >
              {workloadSummary.totalStaleActive > 0
                ? "Needs attention"
                : "No overdue work"}
            </span>
          </div>
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>Staff Workload</CardTitle>
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <Select
                items={[...WORKLOAD_PERIOD_ITEMS]}
                value={workloadPeriod}
                onValueChange={(value) => {
                  if (value) {
                    setWorkloadPeriod(value as WorkloadPeriod);
                  }
                }}
              >
                <SelectTrigger
                  aria-label="Completed count period"
                  size="sm"
                  className="w-28 sm:w-36"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    {WORKLOAD_PERIOD_ITEMS.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <Button
                variant="outline"
                size="sm"
                aria-label="Refresh staff"
                title="Refresh"
                className="size-7 px-0 sm:w-auto sm:px-2.5"
                onClick={() => void handleRefreshAll()}
                disabled={isRefreshing}
              >
                <RefreshCwIcon data-icon="inline-start" aria-hidden="true" />
                <span className="hidden sm:inline">Refresh</span>
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  setCreateError(null);
                  setCreateDialogOpen(true);
                }}
              >
                <UserPlusIcon data-icon="inline-start" aria-hidden="true" />
                <span>Add Admin</span>
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {workloadError ? (
            <Alert variant="destructive">
              <AlertCircleIcon aria-hidden="true" />
              <AlertTitle>Unable to load staff workload</AlertTitle>
              <AlertDescription>{workloadError}</AlertDescription>
            </Alert>
          ) : workloadLoading ? (
            <output
              aria-live="polite"
              aria-label="Loading staff workload"
              className="flex flex-col gap-2"
            >
              <Skeleton className="h-12 w-full rounded-lg" />
              <Skeleton className="h-12 w-full rounded-lg" />
            </output>
          ) : workload.length === 0 ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <UsersIcon aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>No active staff</EmptyTitle>
                <EmptyDescription>
                  Add an admin account to start balancing work.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Staff</TableHead>
                  <TableHead>Load</TableHead>
                  <TableHead className="text-right">Pending</TableHead>
                  <TableHead className="text-right">In Progress</TableHead>
                  <TableHead className="text-right">Stale</TableHead>
                  <TableHead className="text-right">Completed</TableHead>
                  <TableHead className="hidden lg:table-cell">Joined</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {workload.map((entry) => {
                  const isSelf = entry.staffId === currentStaffId;
                  const isOwnerRole = entry.role === "owner";
                  const account = accountById.get(entry.staffId);
                  const initial = entry.username.trim().charAt(0).toUpperCase();
                  const canDelete = !isOwnerRole && !isSelf;

                  return (
                    <TableRow key={entry.staffId}>
                      <TableCell>
                        <div className="flex items-center gap-2.5">
                          <div className="relative flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-foreground">
                            {initial || "S"}
                            <span
                              aria-hidden="true"
                              className={cn(
                                "absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-card",
                                entry.isOnline
                                  ? "bg-success"
                                  : "bg-muted-foreground/40"
                              )}
                            />
                          </div>
                          <div className="flex min-w-0 flex-col">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate font-medium text-foreground">
                                {entry.username}
                              </span>
                              {isSelf ? (
                                <span className="text-xs text-muted-foreground">
                                  (you)
                                </span>
                              ) : null}
                            </div>
                            <span
                              title={
                                entry.lastSeenAt
                                  ? `Last active: ${formatDateTime(entry.lastSeenAt)}`
                                  : undefined
                              }
                              className="flex items-center gap-1 text-xs text-muted-foreground"
                            >
                              <span
                                className={
                                  entry.isOnline
                                    ? "text-success"
                                    : "text-muted-foreground"
                                }
                              >
                                {entry.isOnline ? "Online" : "Offline"}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="capitalize">{entry.role}</span>
                            </span>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            entry.loadState === "idle" ? "success" : "secondary"
                          }
                        >
                          {entry.loadState === "idle" ? "Idle" : "Busy"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {entry.pendingCount}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {entry.inProgressCount}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {entry.staleCount > 0 ? (
                          <Badge variant="destructive">
                            {entry.staleCount}
                          </Badge>
                        ) : (
                          <span className="text-muted-foreground">0</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right font-medium tabular-nums">
                        {entry.completedCount}
                      </TableCell>
                      <TableCell className="hidden text-xs text-muted-foreground tabular-nums lg:table-cell">
                        {account ? formatDateTime(account.created_at) : "—"}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1">
                          {entry.activeCount > 0 && onInspectStaffQueue ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              onClick={() => onInspectStaffQueue(entry.staffId)}
                            >
                              View
                            </Button>
                          ) : null}
                          {canDelete ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              aria-label={`Delete ${entry.username}`}
                              title={`Remove ${entry.username}`}
                              className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                              onClick={() =>
                                setDeleteTarget({
                                  id: entry.staffId,
                                  username: entry.username,
                                })
                              }
                            >
                              <Trash2Icon aria-hidden="true" />
                            </Button>
                          ) : null}
                          {!(entry.activeCount > 0 && onInspectStaffQueue) &&
                          !canDelete ? (
                            <span className="px-1.5 text-xs text-muted-foreground">
                              —
                            </span>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={createDialogOpen}
        onOpenChange={(open) => {
          if (!isCreating) {
            setCreateDialogOpen(open);
            if (!open) setCreateError(null);
          }
        }}
      >
        <DialogContent className="gap-4 p-5 overscroll-contain sm:max-w-md">
          <DialogHeader className="gap-1 pr-8">
            <DialogTitle>Add Admin</DialogTitle>
            <DialogDescription>
              Create credentials for a new operator.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateAdmin} className="flex flex-col gap-5">
            {createError ? (
              <Alert variant="destructive">
                <AlertCircleIcon aria-hidden="true" />
                <AlertTitle>Unable to create admin</AlertTitle>
                <AlertDescription>{createError}</AlertDescription>
              </Alert>
            ) : null}

            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="staff-new-username">Username</FieldLabel>
                <Input
                  id="staff-new-username"
                  name="newUsername"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="desk_operator"
                  minLength={3}
                  maxLength={40}
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  disabled={isCreating}
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="staff-new-password">Password</FieldLabel>
                <Input
                  id="staff-new-password"
                  name="newPassword"
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  placeholder="Min 8 characters"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  disabled={isCreating}
                  required
                />
              </Field>
            </FieldGroup>

            <DialogFooter className="-mx-5 -mb-5 px-5 py-3.5">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateDialogOpen(false)}
                disabled={isCreating}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isCreating}>
                {isCreating ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <UserPlusIcon data-icon="inline-start" aria-hidden="true" />
                )}
                {isCreating ? "Creating…" : "Create Admin"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !isDeleting) {
            setDeleteTarget(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Admin Account</AlertDialogTitle>
            <AlertDialogDescription>
              Remove access for{" "}
              <span className="font-medium text-foreground">
                {deleteTarget?.username}
              </span>
              ? They will immediately lose access to `/admin`.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={isDeleting}
              onClick={() => void handleConfirmDelete()}
            >
              {isDeleting ? <Spinner data-icon="inline-start" /> : null}
              {isDeleting ? "Deleting…" : "Delete Admin"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
