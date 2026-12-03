"use client";

import Link from "next/link";
import {
  AlertCircleIcon,
  CheckIcon,
  ChevronDownIcon,
  ClockIcon,
  CreditCardIcon,
  DownloadIcon,
  FileTextIcon,
  MapPinIcon,
  PackageIcon,
  PhoneIcon,
  XCircleIcon,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { formatPaiseToInr } from "@/lib/domain/service-schema";
import { cn } from "@/lib/utils";
import { formatBytes, toTelHref } from "./format";
import type { DeliverableItem, WorkRequestStatus } from "./token-tracker";

interface TokenStatusPanelProps {
  token: string;
  status: WorkRequestStatus;
  isCollectibleOnline: boolean;
  submittedWhileClosed: boolean;
  balanceDuePaise: number;
  cancellationReason: string | null;
  filesPurgedAt: string | null;
  deliverables: DeliverableItem[];
  shopAddress?: string;
  shopPhone?: string;
  onOpenCheckout: () => void;
}

function LifecycleProgressBar({ status }: { status: WorkRequestStatus }) {
  if (status === "CANCELED") {
    return null;
  }

  const activeStep =
    status === "COMPLETED" ? 2 : status === "IN_PROGRESS" ? 1 : 0;

  const steps = [
    { label: "Queued" },
    { label: "In Progress" },
    { label: "Ready" },
  ];

  return (
    <ol aria-label="Request progress" className="grid grid-cols-3 py-1">
      {steps.map((step, index) => {
        const isDone = index < activeStep || (activeStep === 2 && index === 2);
        const isCurrent = index === activeStep && activeStep < 2;
        const leftTrackDone = index > 0 && activeStep >= index;
        const rightTrackDone = index < steps.length - 1 && activeStep > index;

        return (
          <li
            key={step.label}
            aria-current={isCurrent ? "step" : undefined}
            className="relative flex flex-col items-center gap-1.5"
          >
            {index > 0 ? (
              <span
                aria-hidden="true"
                className={cn(
                  "absolute top-3 right-1/2 left-0 h-0.5 -translate-y-1/2 transition-colors duration-200",
                  leftTrackDone ? "bg-success" : "bg-border"
                )}
              />
            ) : null}

            {index < steps.length - 1 ? (
              <span
                aria-hidden="true"
                className={cn(
                  "absolute top-3 right-0 left-1/2 h-0.5 -translate-y-1/2 transition-colors duration-200",
                  rightTrackDone ? "bg-success" : "bg-border"
                )}
              />
            ) : null}

            {isDone ? (
              <span
                aria-hidden="true"
                className="relative z-10 flex size-6 items-center justify-center rounded-full bg-success text-success-foreground"
              >
                <CheckIcon className="size-3.5 stroke-[2.5]" aria-hidden="true" />
              </span>
            ) : isCurrent ? (
              <span
                aria-hidden="true"
                className={cn(
                  "relative z-10 flex size-6 items-center justify-center rounded-full bg-background ring-2",
                  status === "IN_PROGRESS" ? "ring-info" : "ring-warning"
                )}
              >
                <span
                  className={cn(
                    "size-2.5 rounded-full",
                    status === "IN_PROGRESS" ? "bg-info" : "bg-warning"
                  )}
                />
              </span>
            ) : (
              <span
                aria-hidden="true"
                className="relative z-10 flex size-6 items-center justify-center rounded-full border-2 border-border bg-background"
              />
            )}

            <span
              className={cn(
                "text-center text-xs font-medium",
                isDone
                  ? "text-success"
                  : isCurrent
                    ? "text-foreground"
                    : "text-muted-foreground"
              )}
            >
              {step.label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function RetentionDisclosure({
  title,
  detail,
  tone = "muted",
}: {
  title: string;
  detail: string;
  tone?: "muted" | "warning" | "destructive";
}) {
  return (
    <details
      className={cn(
        "group rounded-lg px-3.5 py-2.5 text-sm",
        tone === "destructive"
          ? "bg-destructive/6 text-destructive"
          : tone === "warning"
            ? "bg-warning/8 text-foreground"
            : "bg-muted/45 text-muted-foreground"
      )}
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-md font-medium select-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none [&::-webkit-details-marker]:hidden">
        <span className="inline-flex items-center gap-2">
          <AlertCircleIcon
            className={cn(
              "size-4 shrink-0",
              tone === "destructive"
                ? "text-destructive"
                : tone === "warning"
                  ? "text-warning"
                  : "text-muted-foreground"
            )}
            aria-hidden="true"
          />
          <span>{title}</span>
        </span>
        <ChevronDownIcon
          className="size-4 shrink-0 opacity-70 motion-safe:transition-transform motion-safe:duration-200 group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>
      <p
        className={cn(
          "pt-2 pl-6 text-sm text-pretty",
          tone === "destructive"
            ? "text-destructive/90"
            : "text-muted-foreground"
        )}
      >
        {detail}
      </p>
    </details>
  );
}

/**
 * Calm milestone stepper and focused status outcome panel.
 * Prioritizes the single next action (pickup, download, pay, or resubmit)
 * while tucking secondary retention notes into progressive disclosures.
 */
export function TokenStatusPanel({
  token,
  status,
  isCollectibleOnline,
  submittedWhileClosed,
  balanceDuePaise,
  cancellationReason,
  filesPurgedAt,
  deliverables,
  shopAddress,
  shopPhone,
  onOpenCheckout,
}: TokenStatusPanelProps) {
  const isCompletedOnlinePaid =
    status === "COMPLETED" && balanceDuePaise === 0 && isCollectibleOnline;

  const purgedRetentionCopy =
    status === "CANCELED"
      ? "Files uploaded for canceled requests are automatically purged after 24 hours. Your token and cancellation record remain available."
      : "Deliverables and uploaded files are automatically purged 14 days after completion. Your token and payment records remain available.";

  return (
    <div className="flex flex-col gap-5">
      <LifecycleProgressBar status={status} />

      {status === "CANCELED" ? (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl bg-destructive/6 p-4 text-sm"
        >
          <div className="flex items-start gap-2.5">
            <XCircleIcon
              className="mt-0.5 size-4 shrink-0 text-destructive"
              aria-hidden="true"
            />
            <div className="flex min-w-0 flex-col gap-1">
              <p className="font-medium text-destructive">Request Canceled</p>
              <p className="text-pretty text-foreground">
                {cancellationReason?.trim() || "No reason provided."}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pl-6">
            <Link
              href="/"
              className={cn(
                buttonVariants({ variant: "outline", size: "sm" }),
                "h-10 w-full sm:h-9 sm:w-auto"
              )}
            >
              Submit a New Request
            </Link>
            {shopPhone ? (
              <a
                href={toTelHref(shopPhone)}
                className={cn(
                  buttonVariants({ variant: "ghost", size: "sm" }),
                  "h-10 w-full text-muted-foreground sm:h-9 sm:w-auto"
                )}
              >
                <PhoneIcon data-icon="inline-start" aria-hidden="true" />
                Call shop
              </a>
            ) : null}
          </div>
        </div>
      ) : null}

      {status === "PENDING" ? (
        <output className="flex items-center gap-2.5 rounded-xl bg-muted/45 px-4 py-3 text-sm">
          <ClockIcon
            className="size-4 shrink-0 text-warning"
            aria-hidden="true"
          />
          <span className="text-foreground">
            {submittedWhileClosed
              ? "In after-hours queue. Starts when shop opens."
              : "In queue. Staff will start shortly."}
          </span>
        </output>
      ) : null}

      {status === "IN_PROGRESS" ? (
        <output className="flex items-center gap-2.5 rounded-xl bg-muted/45 px-4 py-3 text-sm">
          <ClockIcon className="size-4 shrink-0 text-info" aria-hidden="true" />
          <span className="text-foreground">Staff is working on this now.</span>
        </output>
      ) : null}

      {status === "COMPLETED" && balanceDuePaise > 0 ? (
        <div
          role="alert"
          className="flex flex-col gap-3.5 rounded-xl bg-success/8 p-4 text-sm"
        >
          <div className="flex items-baseline justify-between gap-3">
            <div className="flex flex-col gap-0.5">
              <p className="font-medium text-foreground">
                Balance Payment Required
              </p>
              <p className="text-muted-foreground">
                {isCollectibleOnline
                  ? "Pay to unlock downloads."
                  : "Pay to view pickup details."}
              </p>
            </div>
            <span className="font-heading text-lg font-semibold text-foreground tabular-nums">
              {formatPaiseToInr(balanceDuePaise)}
            </span>
          </div>

          <Button
            type="button"
            variant="success"
            size="lg"
            onClick={onOpenCheckout}
            className="h-11 w-full sm:w-auto sm:self-start"
          >
            <CreditCardIcon data-icon="inline-start" aria-hidden="true" />
            {`Pay Remaining Balance (${formatPaiseToInr(balanceDuePaise)})`}
          </Button>
        </div>
      ) : null}

      {isCompletedOnlinePaid ? (
        <div className="flex flex-col gap-3">
          {filesPurgedAt !== null ? (
            <RetentionDisclosure
              title="Deliverable files expired"
              detail={purgedRetentionCopy}
              tone="destructive"
            />
          ) : deliverables.length === 0 ? (
            <div
              role="alert"
              className="flex items-center gap-2.5 rounded-xl bg-warning/8 px-4 py-3 text-sm text-foreground"
            >
              <AlertCircleIcon
                className="size-4 shrink-0 text-warning"
                aria-hidden="true"
              />
              <span>No files attached yet. Contact the shop for help.</span>
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="font-heading text-sm font-medium text-foreground tabular-nums">
                  Files ready ({deliverables.length})
                </h2>
                <span className="text-xs text-muted-foreground">
                  Available for 14 days
                </span>
              </div>
              <ul className="divide-y rounded-xl bg-muted/35">
                {deliverables.map((file) => (
                  <li
                    key={file.id}
                    className="flex flex-col justify-between gap-3 p-3 sm:flex-row sm:items-center"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-success/12 text-success">
                        <FileTextIcon className="size-4" aria-hidden="true" />
                      </span>
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate text-sm font-medium text-foreground">
                          {file.filename}
                        </span>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {formatBytes(file.sizeBytes)}
                        </span>
                      </div>
                    </div>

                    <a
                      href={file.downloadUrl}
                      download={file.filename}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={cn(
                        buttonVariants({ variant: "success", size: "sm" }),
                        "h-10 w-full shrink-0 sm:h-9 sm:w-auto"
                      )}
                    >
                      <DownloadIcon
                        data-icon="inline-start"
                        aria-hidden="true"
                      />
                      Download
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : null}

      {status === "COMPLETED" &&
      balanceDuePaise === 0 &&
      !isCollectibleOnline ? (
        <output className="flex flex-col gap-2.5 rounded-xl bg-success/8 p-4 text-sm">
          <div className="flex items-center gap-2 font-medium text-foreground">
            <PackageIcon
              className="size-4 shrink-0 text-success"
              aria-hidden="true"
            />
            <span>Ready for Physical Pickup</span>
          </div>

          {shopAddress ? (
            <p className="flex items-start gap-2 pl-6 text-foreground">
              <MapPinIcon
                className="mt-0.5 size-4 shrink-0 text-success"
                aria-hidden="true"
              />
              <span className="text-pretty">{shopAddress}</span>
            </p>
          ) : null}

          <p className="pl-6 text-muted-foreground">
            Show{" "}
            <span
              translate="no"
              className="font-mono font-medium text-foreground"
            >
              {token}
            </span>{" "}
            at the counter.
          </p>
        </output>
      ) : null}

      {filesPurgedAt !== null && !isCompletedOnlinePaid ? (
        <RetentionDisclosure
          title="Uploaded files purged"
          detail={purgedRetentionCopy}
          tone="warning"
        />
      ) : null}
    </div>
  );
}
