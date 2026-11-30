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
  CardDescription,
  CardFooter,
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
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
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
 * Owner-only Staff Management tab to list, create, and remove Admin operator accounts.
 */
export function StaffTab({
  currentStaffId,
  onInspectStaffQueue,
}: StaffTabProps) {
  const [accounts, setAccounts] = useState<StaffAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [workloadPeriod, setWorkloadPeriod] = useState<WorkloadPeriod>("today");
  const [workload, setWorkload] = useState<StaffWorkloadEntry[]>([]);
  const [workloadSummary, setWorkloadSummary] =
    useState<StaffWorkloadSummary | null>(null);
  const [workloadLoading, setWorkloadLoading] = useState(true);
  const [workloadError, setWorkloadError] = useState<string | null>(null);

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<StaffAccount | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const loadStaff = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const result = await requestStaffAccounts();
    if (result.staff) {
      setAccounts(result.staff);
    } else {
      setLoadError(result.error ?? "Failed to load staff accounts.");
      setAccounts([]);
    }
    setLoading(false);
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

  useEffect(() => {
    let active = true;
    void requestStaffAccounts().then((result) => {
      if (!active) return;
      if (result.staff) {
        setAccounts(result.staff);
        setLoadError(null);
      } else {
        setLoadError(result.error ?? "Failed to load staff accounts.");
        setAccounts([]);
      }
      setLoading(false);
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

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-col gap-1">
              <CardTitle>Staff Workload</CardTitle>
              <CardDescription>
                Live assignment load across owner and admins for manual balancing.
                {workloadSummary ? (
                  <span className="ml-2 font-medium text-foreground tabular-nums">
                    {workloadSummary.onlineStaffCount} online ·{" "}
                    {workloadSummary.idleStaffCount} idle ·{" "}
                    {workloadSummary.busyStaffCount} busy
                    {workloadSummary.totalUnassignedActive > 0
                      ? ` · ${workloadSummary.totalUnassignedActive} unassigned`
                      : ""}
                    {workloadSummary.totalStaleActive > 0 ? (
                      <span className="text-destructive">
                        {" "}
                        · {workloadSummary.totalStaleActive} stale
                      </span>
                    ) : null}
                  </span>
                ) : null}
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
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
                  className="w-36"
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
                onClick={() => void loadWorkload(workloadPeriod)}
                disabled={workloadLoading}
              >
                <RefreshCwIcon data-icon="inline-start" aria-hidden="true" />
                Refresh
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
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </output>
          ) : workload.length === 0 ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <UsersIcon aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>No active staff</EmptyTitle>
                <EmptyDescription>
                  Active staff accounts will appear here once created.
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
                  <TableHead className="text-right">Stale (12h+)</TableHead>
                  <TableHead className="text-right">Completed</TableHead>
                  <TableHead className="text-right">Queue</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {workload.map((entry) => {
                  const isSelf = entry.staffId === currentStaffId;
                  return (
                    <TableRow key={entry.staffId}>
                      <TableCell>
                        <div className="flex flex-col gap-0.5">
                          <div className="flex items-center gap-2">
                            <span className="font-medium">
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
                            className={
                              entry.isOnline
                                ? "inline-flex items-center gap-1 text-xs text-success"
                                : "inline-flex items-center gap-1 text-xs text-muted-foreground"
                            }
                          >
                            <span
                              aria-hidden="true"
                              className={
                                entry.isOnline
                                  ? "size-1.5 shrink-0 rounded-full bg-success"
                                  : "size-1.5 shrink-0 rounded-full bg-muted-foreground/40"
                              }
                            />
                            {entry.isOnline ? "Online" : "Offline"}
                          </span>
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
                      <TableCell className="text-right">
                        {entry.activeCount > 0 && onInspectStaffQueue ? (
                          <Button
                            type="button"
                            variant="link"
                            size="sm"
                            className="h-auto p-0"
                            onClick={() => onInspectStaffQueue(entry.staffId)}
                          >
                            View
                          </Button>
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            —
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <Card className="lg:col-span-4">
        <CardHeader>
          <CardTitle>Create Admin Account</CardTitle>
          <CardDescription>
            Issue credentials for a new operator. Owners can remove admins at
            any time.
          </CardDescription>
        </CardHeader>
        <form onSubmit={handleCreateAdmin}>
          <CardContent className="flex flex-col gap-4">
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
                <FieldDescription>
                  3–40 characters; letters, numbers, dots, underscores, or
                  hyphens.
                </FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="staff-new-password">Password</FieldLabel>
                <Input
                  id="staff-new-password"
                  name="newPassword"
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  placeholder="At least 8 characters"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  disabled={isCreating}
                  required
                />
              </Field>
            </FieldGroup>
          </CardContent>
          <CardFooter className="mt-4">
            <Button type="submit" className="w-full" disabled={isCreating}>
              {isCreating ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <UserPlusIcon data-icon="inline-start" aria-hidden="true" />
              )}
              {isCreating ? "Creating…" : "Create Admin"}
            </Button>
          </CardFooter>
        </form>
      </Card>

      <Card className="min-w-0 lg:col-span-8">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Staff Accounts</CardTitle>
              <CardDescription>
                Active owner and admin accounts for this terminal.
              </CardDescription>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void loadStaff()}
              disabled={loading}
            >
              <RefreshCwIcon data-icon="inline-start" aria-hidden="true" />
              Refresh
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {loadError ? (
            <Alert variant="destructive">
              <AlertCircleIcon aria-hidden="true" />
              <AlertTitle>Unable to load staff accounts</AlertTitle>
              <AlertDescription>{loadError}</AlertDescription>
            </Alert>
          ) : loading ? (
            <output
              aria-live="polite"
              aria-label="Loading staff accounts"
              className="flex flex-col gap-2"
            >
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </output>
          ) : accounts.length === 0 ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <UsersIcon aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>No staff accounts found</EmptyTitle>
                <EmptyDescription>
                  Use the Create Admin form to add an operator.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Username</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {accounts.map((account) => {
                  const isOwner = account.role === "owner";
                  const isSelf = account.id === currentStaffId;
                  return (
                    <TableRow key={account.id}>
                      <TableCell className="font-medium">
                        {account.username}
                        {isSelf ? (
                          <span className="ml-1.5 text-xs text-muted-foreground">
                            (you)
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        <Badge variant={isOwner ? "default" : "info"}>
                          {account.role.toUpperCase()}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={account.is_active ? "success" : "destructive"}
                        >
                          {account.is_active ? "Active" : "Inactive"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground tabular-nums">
                        {formatDateTime(account.created_at)}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="destructive"
                          size="sm"
                          disabled={isOwner || isSelf}
                          onClick={() => setDeleteTarget(account)}
                        >
                          <Trash2Icon data-icon="inline-start" aria-hidden="true" />
                          Delete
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
    </div>
  );
}
