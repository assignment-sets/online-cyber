"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircleIcon,
  CheckCircle2Icon,
  CheckIcon,
  CopyIcon,
  PlayIcon,
  RefreshCwIcon,
  UploadIcon,
  UserIcon,
  XCircleIcon,
} from "lucide-react";
import { toast } from "sonner";
import { PaymentSummaryStrip } from "@/components/shared/payment-summary-strip";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { SubmittedWhileClosedIndicator } from "@/components/admin/submitted-while-closed-indicator";
import {
  extractApiError,
  formatDateTime,
  formatPaiseToInr,
  getEffectivePaymentStatus,
  getPaymentStatusBadge,
  getRequestStatusBadge,
  getSnapshotMeta,
  type AdminStaffSession,
  type AssignedStaffSummary,
  type PaymentRecord,
  type RequestFileWithUrl,
  type WorkRequestWithAssignee,
} from "./admin-types";
import { formatRelativeAge, getWorkAgeTier } from "@/lib/domain/work-aging";
import { cn } from "@/lib/utils";
import { RequestFileList } from "./request-file-list";

interface RequestDetailPayload {
  request: WorkRequestWithAssignee;
  inputFiles: RequestFileWithUrl[];
  outputFiles: RequestFileWithUrl[];
  payments: PaymentRecord[];
}

interface RequestDetailSheetProps {
  requestId: string | null;
  currentStaff?: AdminStaffSession;
  assignableStaff?: AssignedStaffSummary[];
  onOpenChange: (open: boolean) => void;
  onRequestUpdated: () => void;
}

interface PaymentAttemptItem {
  cfPaymentId: string;
  status: string;
  paymentGroup?: string;
  updatedAt?: string;
}

function parsePaymentAttempts(metadata: PaymentRecord["metadata"]): PaymentAttemptItem[] {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return [];
  }

  const rawAttempts = (metadata as Record<string, unknown>).attempts;
  if (!Array.isArray(rawAttempts)) {
    return [];
  }

  const attempts: PaymentAttemptItem[] = [];
  for (const item of rawAttempts) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      continue;
    }
    const record = item as Record<string, unknown>;
    const cfPaymentId =
      typeof record.cf_payment_id === "string"
        ? record.cf_payment_id.trim()
        : typeof record.cf_payment_id === "number"
          ? String(record.cf_payment_id)
          : "";
    const status =
      typeof record.status === "string" ? record.status.trim() : "";

    if (!cfPaymentId || !status) {
      continue;
    }

    attempts.push({
      cfPaymentId,
      status,
      paymentGroup:
        typeof record.payment_group === "string" && record.payment_group.trim()
          ? record.payment_group.trim()
          : undefined,
      updatedAt:
        typeof record.updated_at === "string" && record.updated_at.trim()
          ? record.updated_at.trim()
          : undefined,
    });
  }

  return attempts;
}

function formatFormValue(value: unknown): string {
  if (value === null || value === undefined || value === "") {
    return "—";
  }
  if (typeof value === "boolean") {
    return value ? "Yes" : "No";
  }
  if (typeof value === "string" || typeof value === "number") {
    return String(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => formatFormValue(item)).join(", ");
  }
  return JSON.stringify(value);
}

async function fetchRequestDetailPayload(id: string): Promise<{
  detail?: RequestDetailPayload;
  error?: string;
}> {
  try {
    const response = await fetch(`/api/admin/requests/${id}`, {
      cache: "no-store",
    });
    const payload = (await response.json().catch(() => null)) as
      | RequestDetailPayload
      | { error?: string }
      | null;

    if (!response.ok || !payload || !("request" in payload)) {
      return {
        error: extractApiError(payload, "Failed to load request details."),
      };
    }

    return { detail: payload };
  } catch {
    return { error: "Network error while loading request details." };
  }
}

function formatFieldKey(key: string): string {
  const words = key
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!words) return key;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function CopyInlineButton({
  value,
  label,
  text,
  tooltip,
}: {
  value: string;
  label: string;
  text?: string;
  tooltip?: string;
}) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("Unable to copy to clipboard.");
    }
  }

  const button = (
    <Button
      type="button"
      variant="ghost"
      size={text ? "xs" : "icon-xs"}
      aria-label={label}
      onClick={() => void handleCopy()}
      className={cn(
        "shrink-0 text-muted-foreground hover:text-foreground",
        text && "h-6 px-1.5 text-xs font-normal"
      )}
    >
      {copied ? (
        <CheckIcon
          data-icon={text ? "inline-start" : undefined}
          className="text-success"
          aria-hidden="true"
        />
      ) : (
        <CopyIcon
          data-icon={text ? "inline-start" : undefined}
          aria-hidden="true"
        />
      )}
      {text ? <span>{copied ? "Copied" : text}</span> : null}
    </Button>
  );

  if (!tooltip) {
    return button;
  }

  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipContent side="top" sideOffset={4}>
        {copied ? "Copied" : tooltip}
      </TooltipContent>
    </Tooltip>
  );
}

function DisabledTooltipWrap({
  reason,
  className,
  children,
}: {
  reason: string | null;
  className?: string;
  children: React.ReactNode;
}) {
  if (!reason) {
    return <>{children}</>;
  }

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className={cn(
              "inline-flex cursor-not-allowed outline-none",
              className
            )}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={6}>
        {reason}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * Side-sheet inspector for a single work request: form answers, files, deliverables, payments, and lifecycle transitions.
 */
export function RequestDetailSheet({
  requestId,
  currentStaff,
  assignableStaff = [],
  onOpenChange,
  onRequestUpdated,
}: RequestDetailSheetProps) {
  const [detail, setDetail] = useState<RequestDetailPayload | null>(null);
  const [loading, setLoading] = useState(Boolean(requestId));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [statusPending, setStatusPending] = useState<string | null>(null);
  const [assignmentPending, setAssignmentPending] = useState(false);
  const [uploadingFiles, setUploadingFiles] = useState(false);

  const cancelReasonRef = useRef<HTMLTextAreaElement | null>(null);
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [cancellationReason, setCancellationReason] = useState("");
  const [cancelValidationError, setCancelValidationError] = useState<
    string | null
  >(null);

  const fetchDetail = useCallback(async (id: string) => {
    setLoading(true);
    setLoadError(null);
    setActionError(null);
    const result = await fetchRequestDetailPayload(id);
    if (result.detail) {
      setDetail(result.detail);
    } else {
      setLoadError(result.error ?? "Failed to load request details.");
      setDetail(null);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!requestId) return;
    let active = true;
    void fetchRequestDetailPayload(requestId).then((result) => {
      if (!active) return;
      if (result.detail) {
        setDetail(result.detail);
        setLoadError(null);
      } else {
        setLoadError(result.error ?? "Failed to load request details.");
        setDetail(null);
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [requestId]);

  async function handleStatusTransition(
    targetStatus: "IN_PROGRESS" | "COMPLETED" | "CANCELED",
    reason?: string
  ) {
    if (!detail) return;
    setActionError(null);
    setStatusPending(targetStatus);

    try {
      const response = await fetch(
        `/api/admin/requests/${detail.request.id}/status`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            status: targetStatus,
            ...(reason !== undefined ? { cancellationReason: reason } : {}),
          }),
        }
      );

      const payload = (await response.json().catch(() => null)) as
        | { request?: WorkRequestWithAssignee; error?: string; fieldErrors?: Record<string, string[]> }
        | null;

      if (!response.ok) {
        const message = extractApiError(
          payload,
          `Failed to update request to ${targetStatus}.`
        );
        setActionError(message);
        if (targetStatus === "CANCELED") {
          setCancelValidationError(message);
        } else {
          toast.error(message);
        }
        return;
      }

      toast.success(
        targetStatus === "IN_PROGRESS"
          ? "Work started."
          : targetStatus === "COMPLETED"
            ? "Request marked completed."
            : "Request canceled."
      );

      if (targetStatus === "CANCELED") {
        setCancelDialogOpen(false);
        setCancellationReason("");
        setCancelValidationError(null);
      }

      await fetchDetail(detail.request.id);
      onRequestUpdated();
    } catch {
      const message = "Network error while updating request status.";
      setActionError(message);
      toast.error(message);
    } finally {
      setStatusPending(null);
    }
  }

  async function uploadDeliverableFiles(files: File[]) {
    if (files.length === 0 || !detail) {
      return;
    }

    setUploadingFiles(true);
    setActionError(null);

    try {
      for (const file of files) {
        const mimeType = file.type || "application/octet-stream";

        const uploadUrlRes = await fetch(
          `/api/admin/requests/${detail.request.id}/deliverables/upload-url`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              filename: file.name,
              mimeType,
              sizeBytes: file.size,
            }),
          }
        );

        const uploadUrlPayload = (await uploadUrlRes.json().catch(() => null)) as
          | { uploadUrl?: string; storageKey?: string; error?: string }
          | null;

        if (
          !uploadUrlRes.ok ||
          !uploadUrlPayload?.uploadUrl ||
          !uploadUrlPayload?.storageKey
        ) {
          throw new Error(
            extractApiError(
              uploadUrlPayload,
              `Failed to get upload URL for ${file.name}.`
            )
          );
        }

        const putRes = await fetch(uploadUrlPayload.uploadUrl, {
          method: "PUT",
          headers: {
            "Content-Type": mimeType,
          },
          body: file,
        });

        if (!putRes.ok) {
          throw new Error(`Storage upload failed for ${file.name}.`);
        }

        const registerRes = await fetch(
          `/api/admin/requests/${detail.request.id}/deliverables`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              storageKey: uploadUrlPayload.storageKey,
              originalFilename: file.name,
              mimeType,
              sizeBytes: file.size,
            }),
          }
        );

        const registerPayload = await registerRes.json().catch(() => null);
        if (!registerRes.ok) {
          throw new Error(
            extractApiError(
              registerPayload,
              `Failed to register deliverable ${file.name}.`
            )
          );
        }
      }

      toast.success(
        files.length === 1
          ? `Uploaded ${files[0].name}`
          : `Uploaded ${files.length} deliverables`
      );
      await fetchDetail(detail.request.id);
      onRequestUpdated();
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Failed to upload deliverable file.";
      setActionError(message);
      toast.error(message);
    } finally {
      setUploadingFiles(false);
    }
  }

  async function handleDeliverableUpload(
    event: React.ChangeEvent<HTMLInputElement>
  ) {
    const fileList = event.target.files;
    if (!fileList || fileList.length === 0) {
      return;
    }

    const files = Array.from(fileList);
    event.target.value = "";
    await uploadDeliverableFiles(files);
  }

  async function handleAssignment(
    body:
      | { action: "claim" }
      | {
          action: "assign";
          assigneeStaffId: string;
          expectedAssigneeId: string | null;
        }
      | {
          action: "unassign";
          expectedAssigneeId: string | null;
        }
  ) {
    if (!detail) return;
    setActionError(null);
    setAssignmentPending(true);
    const wasInProgress = detail.request.status === "IN_PROGRESS";

    try {
      const response = await fetch(
        `/api/admin/requests/${detail.request.id}/assignment`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      );

      const payload = (await response.json().catch(() => null)) as
        | { request?: WorkRequestWithAssignee; error?: string; fieldErrors?: Record<string, string[]> }
        | null;

      if (response.status === 409) {
        const message = extractApiError(
          payload,
          "Assignment changed concurrently. Refreshed latest state."
        );
        toast.warning(message);
        await fetchDetail(detail.request.id);
        onRequestUpdated();
        return;
      }

      if (!response.ok || !payload?.request) {
        const message = extractApiError(
          payload,
          "Failed to update assignment."
        );
        setActionError(message);
        toast.error(message);
        return;
      }

      if (body.action === "claim") {
        toast.success("Request claimed.");
      } else if (body.action === "unassign") {
        toast.success(
          wasInProgress
            ? "Request released back to Pending."
            : "Request released."
        );
      } else {
        const targetName =
          payload.request.assigned_staff?.username ?? "staff member";
        toast.success(`Assigned to ${targetName}.`);
      }

      await fetchDetail(detail.request.id);
      onRequestUpdated();
    } catch {
      const message = "Network error while updating assignment.";
      setActionError(message);
      toast.error(message);
    } finally {
      setAssignmentPending(false);
    }
  }

  function handleCancelSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = cancellationReason.trim();
    if (trimmed.length < 3) {
      setCancelValidationError(
        "Cancellation reason must be at least 3 characters."
      );
      cancelReasonRef.current?.focus();
      return;
    }
    setCancelValidationError(null);
    void handleStatusTransition("CANCELED", trimmed);
  }

  const workRequest = detail?.request ?? null;
  const snapshotMeta = workRequest
    ? getSnapshotMeta(workRequest.service_snapshot)
    : null;
  const statusInfo = workRequest
    ? getRequestStatusBadge(workRequest.status)
    : null;
  const formEntries =
    workRequest &&
    workRequest.form_data &&
    typeof workRequest.form_data === "object" &&
    !Array.isArray(workRequest.form_data)
      ? Object.entries(workRequest.form_data as Record<string, unknown>)
      : [];

  const canWorkOnRequest =
    workRequest?.status === "PENDING" || workRequest?.status === "IN_PROGRESS";
  const isOwner = currentStaff?.role === "owner";
  const currentAssignee = workRequest?.assigned_staff ?? null;
  const isAssigned = Boolean(workRequest?.assigned_staff_id);
  const isAssignedToMe = Boolean(
    workRequest?.assigned_staff_id &&
      currentStaff?.staffId &&
      workRequest.assigned_staff_id === currentStaff.staffId
  );
  const isAssignedToOther = isAssigned && !isAssignedToMe;
  // Backwards-compatible fallback: if currentStaff wasn't passed (e.g. isolated render), don't break non-assignment UI.
  const hasStaffContext = Boolean(currentStaff);
  const canActOnWork =
    !hasStaffContext || (isAssigned && (isAssignedToMe || isOwner));
  const canCancelRequest =
    !hasStaffContext || !isAssigned || isAssignedToMe || isOwner;
  const assignTargets = [...assignableStaff]
    .filter((member) => member.id !== workRequest?.assigned_staff_id)
    .sort((a, b) => {
      const aOnline = a.isOnline === true ? 0 : 1;
      const bOnline = b.isOnline === true ? 0 : 1;
      if (aOnline !== bOnline) {
        return aOnline - bOnline;
      }
      return (
        (a.activeCount ?? 0) - (b.activeCount ?? 0) ||
        a.username.localeCompare(b.username)
      );
    })
    .map((member) => {
      const baseName =
        member.id === currentStaff?.staffId
          ? `${member.username} (You)`
          : member.username;
      const details: string[] = [];
      if (member.isOnline !== undefined) {
        details.push(member.isOnline ? "Online" : "Offline");
      }
      if (member.activeCount !== undefined) {
        details.push(`${member.activeCount} active`);
      }
      return {
        value: member.id,
        label:
          details.length > 0 ? `${baseName} · ${details.join(" · ")}` : baseName,
      };
    });
  const currentAssigneeMeta = workRequest?.assigned_staff_id
    ? assignableStaff.find(
        (member) => member.id === workRequest.assigned_staff_id
      )
    : undefined;
  const activeAgeTier =
    canWorkOnRequest && workRequest
      ? getWorkAgeTier(workRequest.updated_at)
      : null;
  const activeAgeLabel =
    canWorkOnRequest && workRequest
      ? formatRelativeAge(workRequest.updated_at)
      : null;
  const assignSelectItems = [
    {
      value: "",
      label: isAssigned ? "Reassign…" : "Assign to…",
    },
    ...assignTargets,
  ];
  const missingOnlineDeliverable =
    Boolean(snapshotMeta?.isCollectibleOnline) &&
    (detail?.outputFiles.length ?? 0) === 0;
  const balanceDuePaise = workRequest
    ? Math.max(0, workRequest.total_amount_paise - workRequest.amount_paid_paise)
    : 0;
  const assigneeDisplayName = currentAssignee?.username ?? "another staff";
  const workBlockedReason =
    hasStaffContext && !isAssigned
      ? "Claim or assign first"
      : hasStaffContext && isAssignedToOther && !isOwner
        ? `Assigned to ${assigneeDisplayName}`
        : null;
  const startWorkDisabledReason = workBlockedReason;
  const completeDisabledReason =
    workBlockedReason ??
    (missingOnlineDeliverable ? "Upload a deliverable first" : null);
  const cancelDisabledReason = !canCancelRequest
    ? `Assigned to ${assigneeDisplayName}`
    : null;
  const assigneeInitial = currentAssignee?.username
    ? currentAssignee.username.trim().charAt(0).toUpperCase()
    : "";

  return (
    <>
      <Sheet open={Boolean(requestId)} onOpenChange={onOpenChange}>
        <SheetContent
          side="right"
          className="gap-0 overflow-hidden p-0 data-[side=right]:w-full data-[side=right]:max-w-none data-[side=right]:border-l-0 data-[side=right]:sm:max-w-[520px] data-[side=right]:sm:border-l data-[side=right]:lg:max-w-[560px]"
        >
          <SheetHeader className="shrink-0 gap-1 border-b bg-popover px-5 pt-[max(1rem,env(safe-area-inset-top))] pb-3.5 pr-12">
            <div className="flex flex-wrap items-center gap-2">
              <SheetTitle
                translate={workRequest?.token ? "no" : undefined}
                className="text-base font-semibold tracking-tight"
              >
                {workRequest?.token
                  ? `Token ${workRequest.token}`
                  : "Request Details"}
              </SheetTitle>
              {workRequest?.token ? (
                <CopyInlineButton
                  value={workRequest.token}
                  label={`Copy token ${workRequest.token}`}
                  tooltip="Copy token"
                />
              ) : null}
              {statusInfo ? (
                <Badge variant={statusInfo.variant}>{statusInfo.label}</Badge>
              ) : null}
              {workRequest?.submitted_while_closed ? (
                <SubmittedWhileClosedIndicator />
              ) : null}
            </div>
            <SheetDescription className="text-xs text-muted-foreground">
              {snapshotMeta
                ? `${snapshotMeta.name} · ${snapshotMeta.isCollectibleOnline ? "Online Download" : "Physical Pickup"}`
                : "Request details"}
            </SheetDescription>
          </SheetHeader>

          {!loading &&
          !loadError &&
          detail &&
          workRequest &&
          workRequest.status !== "INITIATED" &&
          workRequest.status !== "DRAFT_AWAITING_ADVANCE" ? (
            <div className="flex shrink-0 flex-col gap-2.5 border-b bg-muted/30 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className={cn(
                    "flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-medium",
                    isAssigned
                      ? "bg-foreground/10 text-foreground"
                      : "border border-dashed border-muted-foreground/40 text-muted-foreground"
                  )}
                >
                  {isAssigned ? (
                    assigneeInitial || "S"
                  ) : (
                    <UserIcon className="size-3.5" />
                  )}
                </span>

                <div className="flex min-w-0 flex-col">
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm">
                    {isAssigned ? (
                      <span className="truncate font-medium text-foreground">
                        {isAssignedToMe ? (
                          <>
                            You{" "}
                            <span className="font-normal text-muted-foreground">
                              ({currentAssignee?.username ?? "assigned"})
                            </span>
                          </>
                        ) : (
                          (currentAssignee?.username ?? "Assigned")
                        )}
                      </span>
                    ) : (
                      <span className="font-medium text-muted-foreground">
                        Unassigned
                      </span>
                    )}

                    {isAssigned &&
                    canWorkOnRequest &&
                    currentAssigneeMeta?.isOnline === false ? (
                      <span className="text-xs text-muted-foreground">
                        · Offline
                      </span>
                    ) : null}

                    {activeAgeTier && activeAgeLabel ? (
                      <span
                        title={`Last activity: ${formatDateTime(workRequest.updated_at)}`}
                        className={cn(
                          "inline-flex items-center gap-1 text-xs tabular-nums",
                          activeAgeTier === "stale"
                            ? "font-medium text-destructive"
                            : activeAgeTier === "aging"
                              ? "font-medium text-warning"
                              : "text-muted-foreground"
                        )}
                      >
                        <span aria-hidden="true">·</span>
                        {activeAgeTier !== "fresh" ? (
                          <span
                            aria-hidden="true"
                            className={cn(
                              "size-1.5 shrink-0 rounded-full",
                              activeAgeTier === "stale"
                                ? "bg-destructive"
                                : "bg-warning"
                            )}
                          />
                        ) : null}
                        Idle {activeAgeLabel}
                      </span>
                    ) : null}
                  </div>

                  {workRequest.assigned_at ? (
                    <span className="text-xs text-muted-foreground tabular-nums">
                      Assigned {formatDateTime(workRequest.assigned_at)}
                    </span>
                  ) : null}
                </div>
              </div>

              {canWorkOnRequest && hasStaffContext ? (
                <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0">
                  {!isAssigned ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={assignmentPending || statusPending !== null}
                      onClick={() => void handleAssignment({ action: "claim" })}
                    >
                      {assignmentPending ? (
                        <Spinner data-icon="inline-start" />
                      ) : null}
                      Claim
                    </Button>
                  ) : null}

                  {isAssignedToOther && isOwner && currentStaff ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={assignmentPending || statusPending !== null}
                      onClick={() =>
                        void handleAssignment({
                          action: "assign",
                          assigneeStaffId: currentStaff.staffId,
                          expectedAssigneeId: workRequest.assigned_staff_id,
                        })
                      }
                    >
                      {assignmentPending ? (
                        <Spinner data-icon="inline-start" />
                      ) : null}
                      Take Over
                    </Button>
                  ) : null}

                  {isOwner && assignTargets.length > 0 ? (
                    <Select
                      items={assignSelectItems}
                      value=""
                      disabled={assignmentPending || statusPending !== null}
                      onValueChange={(value) => {
                        if (value) {
                          void handleAssignment({
                            action: "assign",
                            assigneeStaffId: value,
                            expectedAssigneeId:
                              workRequest.assigned_staff_id ?? null,
                          });
                        }
                      }}
                    >
                      <SelectTrigger
                        aria-label={
                          isAssigned
                            ? "Reassign request"
                            : "Assign request to staff"
                        }
                        size="sm"
                        className="min-w-32 bg-background"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent
                        align="end"
                        alignItemWithTrigger={false}
                        className="w-auto min-w-60 max-w-80"
                      >
                        <SelectGroup>
                          {assignTargets.map((item) => (
                            <SelectItem key={item.value} value={item.value}>
                              {item.label}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  ) : null}

                  {isAssigned && (isAssignedToMe || isOwner) ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={assignmentPending || statusPending !== null}
                      onClick={() =>
                        void handleAssignment({
                          action: "unassign",
                          expectedAssigneeId: workRequest.assigned_staff_id,
                        })
                      }
                    >
                      Release
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5">
            {loading ? (
              <output
                aria-live="polite"
                aria-label="Loading request details"
                className="flex flex-col gap-4 py-5"
              >
                <Skeleton className="h-16 w-full rounded-lg" />
                <Skeleton className="h-24 w-full rounded-lg" />
                <Skeleton className="h-24 w-full rounded-lg" />
              </output>
            ) : loadError ? (
              <div className="py-5">
                <Alert variant="destructive">
                  <AlertCircleIcon aria-hidden="true" />
                  <AlertTitle>Unable to load request</AlertTitle>
                  <AlertDescription className="flex flex-col gap-2">
                    <span>{loadError}</span>
                    {requestId ? (
                      <Button
                        variant="outline"
                        size="sm"
                        className="w-fit"
                        onClick={() => void fetchDetail(requestId)}
                      >
                        <RefreshCwIcon
                          data-icon="inline-start"
                          aria-hidden="true"
                        />
                        Retry
                      </Button>
                    ) : null}
                  </AlertDescription>
                </Alert>
              </div>
            ) : detail && workRequest ? (
              <div className="divide-y divide-border/70">
                {actionError ||
                workRequest.status === "INITIATED" ||
                (workRequest.status === "CANCELED" &&
                  workRequest.cancellation_reason) ? (
                  <div className="flex flex-col gap-2.5 py-4">
                    {actionError ? (
                      <Alert variant="destructive">
                        <AlertCircleIcon aria-hidden="true" />
                        <AlertTitle>Action failed</AlertTitle>
                        <AlertDescription>{actionError}</AlertDescription>
                      </Alert>
                    ) : null}

                    {workRequest.status === "INITIATED" ? (
                      <Alert variant="info">
                        <AlertCircleIcon aria-hidden="true" />
                        <AlertTitle>File Uploads In Progress</AlertTitle>
                        <AlertDescription>
                          Customer started submitting this request; file uploads
                          have not finalized yet. Auto-purges after 24 hours if
                          abandoned.
                        </AlertDescription>
                      </Alert>
                    ) : null}

                    {workRequest.status === "CANCELED" &&
                    workRequest.cancellation_reason ? (
                      <Alert variant="destructive">
                        <XCircleIcon aria-hidden="true" />
                        <AlertTitle>Cancellation Reason</AlertTitle>
                        <AlertDescription>
                          {workRequest.cancellation_reason}
                        </AlertDescription>
                      </Alert>
                    ) : null}
                  </div>
                ) : null}

                <section className="flex flex-col gap-3 py-4">
                  <h3 className="text-xs font-medium text-muted-foreground">
                    Customer &amp; timing
                  </h3>
                  <div className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-xs text-muted-foreground">
                        Phone
                      </span>
                      <div className="flex items-center gap-1">
                        <span className="font-medium tabular-nums">
                          {workRequest.customer_phone || "—"}
                        </span>
                        {workRequest.customer_phone ? (
                          <CopyInlineButton
                            value={workRequest.customer_phone}
                            label="Copy customer phone"
                            tooltip="Copy phone"
                          />
                        ) : null}
                      </div>
                    </div>

                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-xs text-muted-foreground">
                        Email
                      </span>
                      <div className="flex min-w-0 items-center gap-1">
                        <span
                          className="truncate font-medium"
                          title={workRequest.customer_email ?? undefined}
                        >
                          {workRequest.customer_email || "—"}
                        </span>
                        {workRequest.customer_email ? (
                          <CopyInlineButton
                            value={workRequest.customer_email}
                            label="Copy customer email"
                            tooltip="Copy email"
                          />
                        ) : null}
                      </div>
                    </div>

                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-xs text-muted-foreground">
                        Submitted
                      </span>
                      <span className="tabular-nums text-foreground">
                        {formatDateTime(workRequest.created_at)}
                      </span>
                    </div>

                    {workRequest.terminal_at ? (
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <span className="text-xs text-muted-foreground">
                          {workRequest.status === "CANCELED"
                            ? "Canceled"
                            : "Completed"}
                        </span>
                        <span className="tabular-nums text-foreground">
                          {formatDateTime(workRequest.terminal_at)}
                        </span>
                      </div>
                    ) : null}
                  </div>

                  {workRequest.customer_note ? (
                    <div className="flex flex-col gap-1 pt-1">
                      <span className="text-xs text-muted-foreground">
                        Note
                      </span>
                      <p className="border-l-2 border-border pl-3 text-sm whitespace-pre-wrap text-foreground">
                        {workRequest.customer_note}
                      </p>
                    </div>
                  ) : null}
                </section>

                {formEntries.length > 0 ? (
                  <section className="flex flex-col gap-3 py-4">
                    <h3 className="text-xs font-medium text-muted-foreground">
                      Form details
                    </h3>
                    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                      {formEntries.map(([key, value]) => (
                        <div key={key} className="flex min-w-0 flex-col gap-0.5">
                          <dt
                            title={key}
                            className="truncate text-xs text-muted-foreground"
                          >
                            {formatFieldKey(key)}
                          </dt>
                          <dd className="break-words font-medium text-foreground">
                            {formatFormValue(value)}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </section>
                ) : null}

                <section className="flex flex-col gap-4 py-4">
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-medium text-muted-foreground">
                        Input files
                      </h3>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {detail.inputFiles.length}
                      </span>
                    </div>
                    <RequestFileList
                      files={detail.inputFiles}
                      kind="input"
                      emptyMessage="No input files."
                    />
                  </div>

                  {snapshotMeta?.isCollectibleOnline ? (
                    <div className="flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-xs font-medium text-muted-foreground">
                          Deliverables
                        </h3>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {detail.outputFiles.length}
                        </span>
                      </div>

                      {detail.outputFiles.length > 0 ? (
                        <RequestFileList
                          files={detail.outputFiles}
                          kind="deliverable"
                          emptyMessage="No deliverables uploaded."
                        />
                      ) : !(canWorkOnRequest && canActOnWork) ? (
                        <p className="text-xs text-muted-foreground">
                          No deliverables uploaded.
                        </p>
                      ) : null}

                      {canWorkOnRequest && canActOnWork ? (
                        <div>
                          <input
                            id="deliverable-upload-input"
                            name="deliverables"
                            type="file"
                            multiple
                            disabled={uploadingFiles}
                            onChange={handleDeliverableUpload}
                            className="peer sr-only"
                          />
                          <label
                            htmlFor="deliverable-upload-input"
                            className={cn(
                              "flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-dashed border-border bg-muted/20 px-3.5 py-2.5 text-sm transition-colors hover:border-foreground/30 hover:bg-muted/40 peer-focus-visible:border-ring peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50",
                              uploadingFiles && "pointer-events-none opacity-60"
                            )}
                          >
                            <span className="flex items-center gap-2.5 font-medium text-foreground">
                              {uploadingFiles ? (
                                <Spinner />
                              ) : (
                                <UploadIcon
                                  className="size-4 text-muted-foreground"
                                  aria-hidden="true"
                                />
                              )}
                              <span aria-live="polite">
                                {uploadingFiles
                                  ? "Uploading…"
                                  : "Upload Deliverable(s)"}
                              </span>
                            </span>
                            <span className="text-xs text-muted-foreground">
                              Browse
                            </span>
                          </label>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </section>

                <section className="flex flex-col gap-3 py-4">
                  <h3 className="text-xs font-medium text-muted-foreground">
                    Payments
                  </h3>
                  <PaymentSummaryStrip
                    totalAmountPaise={workRequest.total_amount_paise}
                    amountPaidPaise={workRequest.amount_paid_paise}
                    balanceDuePaise={balanceDuePaise}
                    compact
                    className="rounded-lg border-border/70 bg-muted/30"
                  />

                  {detail.payments.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      No payment records yet.
                    </p>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {detail.payments.map((payment) => {
                        const badge = getPaymentStatusBadge(
                          getEffectivePaymentStatus(payment)
                        );
                        const attempts = parsePaymentAttempts(payment.metadata);
                        return (
                          <div
                            key={payment.id}
                            className="overflow-hidden rounded-lg border border-border/80 bg-card/60"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-medium capitalize text-foreground">
                                  {payment.payment_type}
                                </span>
                                <span className="text-sm font-semibold text-foreground tabular-nums">
                                  {formatPaiseToInr(payment.amount_paise)}
                                </span>
                                <Badge variant={badge.variant}>
                                  {badge.label}
                                </Badge>
                              </div>

                              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                                <span className="tabular-nums">
                                  {formatDateTime(payment.created_at)}
                                </span>
                                {payment.provider_ref ? (
                                  <CopyInlineButton
                                    value={payment.provider_ref}
                                    label="Copy order ID"
                                    text="Order ID"
                                    tooltip={`Copy ${payment.provider_ref}`}
                                  />
                                ) : null}
                              </div>
                            </div>

                            {attempts.length > 0 ? (
                              <ul className="divide-y divide-border/60 border-t bg-muted/20">
                                {attempts.map((attempt) => {
                                  const attemptBadge = getPaymentStatusBadge(
                                    attempt.status
                                  );
                                  const dotClass =
                                    attemptBadge.variant === "success"
                                      ? "bg-success"
                                      : attemptBadge.variant === "destructive"
                                        ? "bg-destructive"
                                        : attemptBadge.variant === "warning"
                                          ? "bg-warning"
                                          : "bg-muted-foreground";
                                  const textClass =
                                    attemptBadge.variant === "success"
                                      ? "text-success"
                                      : attemptBadge.variant === "destructive"
                                        ? "text-destructive"
                                        : attemptBadge.variant === "warning"
                                          ? "text-warning"
                                          : "text-muted-foreground";
                                  return (
                                    <li
                                      key={attempt.cfPaymentId}
                                      className="flex items-center justify-between gap-2 px-3.5 py-2 text-xs"
                                    >
                                      <div className="flex min-w-0 items-center gap-2">
                                        <span
                                          aria-hidden="true"
                                          className={cn(
                                            "size-1.5 shrink-0 rounded-full",
                                            dotClass
                                          )}
                                        />
                                        <span
                                          className={cn(
                                            "font-medium",
                                            textClass
                                          )}
                                        >
                                          {attemptBadge.label}
                                        </span>
                                        {attempt.paymentGroup ? (
                                          <span className="text-muted-foreground uppercase">
                                            {attempt.paymentGroup}
                                          </span>
                                        ) : null}
                                      </div>

                                      <div className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
                                        <span className="tabular-nums">
                                          {formatDateTime(attempt.updatedAt)}
                                        </span>
                                        <CopyInlineButton
                                          value={attempt.cfPaymentId}
                                          label={`Copy payment ID ${attempt.cfPaymentId}`}
                                          text="ID"
                                          tooltip={`Copy CF #${attempt.cfPaymentId}`}
                                        />
                                      </div>
                                    </li>
                                  );
                                })}
                              </ul>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>
            ) : null}
          </div>

          {workRequest && canWorkOnRequest ? (
            <SheetFooter className="shrink-0 border-t bg-popover px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
                <DisabledTooltipWrap
                  reason={cancelDisabledReason}
                  className="w-full sm:w-auto"
                >
                  <Button
                    variant="destructive"
                    className="w-full sm:w-auto"
                    disabled={
                      !canCancelRequest ||
                      statusPending !== null ||
                      uploadingFiles ||
                      assignmentPending
                    }
                    onClick={() => {
                      setCancelValidationError(null);
                      setCancelDialogOpen(true);
                    }}
                  >
                    <XCircleIcon data-icon="inline-start" aria-hidden="true" />
                    Cancel / Reject
                  </Button>
                </DisabledTooltipWrap>

                <div className="flex items-center gap-2">
                  {workRequest.status === "PENDING" ? (
                    <DisabledTooltipWrap
                      reason={startWorkDisabledReason}
                      className="flex-1 sm:flex-none"
                    >
                      <Button
                        variant="secondary"
                        className="w-full sm:w-auto"
                        disabled={
                          !canActOnWork ||
                          statusPending !== null ||
                          uploadingFiles ||
                          assignmentPending
                        }
                        onClick={() =>
                          void handleStatusTransition("IN_PROGRESS")
                        }
                      >
                        {statusPending === "IN_PROGRESS" ? (
                          <Spinner data-icon="inline-start" />
                        ) : (
                          <PlayIcon
                            data-icon="inline-start"
                            aria-hidden="true"
                          />
                        )}
                        Start Work
                      </Button>
                    </DisabledTooltipWrap>
                  ) : null}

                  <DisabledTooltipWrap
                    reason={completeDisabledReason}
                    className="flex-1 sm:flex-none"
                  >
                    <Button
                      variant="success"
                      className="w-full sm:w-auto"
                      disabled={
                        !canActOnWork ||
                        statusPending !== null ||
                        uploadingFiles ||
                        assignmentPending ||
                        missingOnlineDeliverable
                      }
                      onClick={() => void handleStatusTransition("COMPLETED")}
                    >
                      {statusPending === "COMPLETED" ? (
                        <Spinner data-icon="inline-start" />
                      ) : (
                        <CheckCircle2Icon
                          data-icon="inline-start"
                          aria-hidden="true"
                        />
                      )}
                      Mark Completed
                    </Button>
                  </DisabledTooltipWrap>
                </div>
              </div>
            </SheetFooter>
          ) : null}
        </SheetContent>
      </Sheet>

      <Dialog
        open={cancelDialogOpen}
        onOpenChange={(nextOpen) => {
          if (statusPending === "CANCELED") return;
          setCancelDialogOpen(nextOpen);
        }}
      >
        <DialogContent className="gap-4 p-5 overscroll-contain sm:max-w-md">
          <DialogHeader className="gap-1 pr-8">
            <DialogTitle>Cancel / Reject Request</DialogTitle>
            <DialogDescription>
              Shown to the customer on token lookup.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCancelSubmit} className="flex flex-col gap-5">
            <FieldGroup>
              <Field data-invalid={Boolean(cancelValidationError) || undefined}>
                <FieldLabel htmlFor="cancellation-reason-input">
                  Cancellation Reason
                </FieldLabel>
                <Textarea
                  ref={cancelReasonRef}
                  id="cancellation-reason-input"
                  name="cancellationReason"
                  autoComplete="off"
                  placeholder="Reason for canceling…"
                  rows={3}
                  className="resize-none"
                  value={cancellationReason}
                  onChange={(event) => {
                    setCancellationReason(event.target.value);
                    if (cancelValidationError) {
                      setCancelValidationError(null);
                    }
                  }}
                  aria-invalid={Boolean(cancelValidationError) || undefined}
                  disabled={statusPending === "CANCELED"}
                />
                {cancelValidationError ? (
                  <FieldError>{cancelValidationError}</FieldError>
                ) : null}
              </Field>
            </FieldGroup>
            <DialogFooter className="-mx-5 -mb-5 px-5 py-3.5">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCancelDialogOpen(false)}
                disabled={statusPending === "CANCELED"}
              >
                Back
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={statusPending === "CANCELED"}
              >
                {statusPending === "CANCELED" ? (
                  <Spinner data-icon="inline-start" />
                ) : null}
                Confirm Cancellation
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
