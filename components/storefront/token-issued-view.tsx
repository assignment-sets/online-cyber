"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRightIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ClipboardCheckIcon,
  ClockIcon,
  CopyIcon,
  RotateCcwIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { formatPaiseToInr } from "@/lib/domain/service-schema";
import { cn } from "@/lib/utils";

export interface IssuedTokenSummary {
  token: string;
  totalAmountPaise: number;
  amountPaidPaise: number;
  balanceDuePaise: number;
  submittedWhileClosed: boolean;
}

interface TokenIssuedViewProps {
  summary: IssuedTokenSummary;
  serviceName: string;
  onStartAnother: () => void;
}

/**
 * Post-submission confirmation ticket displaying the issued Work Token,
 * single-click copy state, collapsible payment receipt, and tracking CTA.
 */
export function TokenIssuedView({
  summary,
  serviceName,
  onStartAnother,
}: TokenIssuedViewProps) {
  const [copyStatus, setCopyStatus] = useState<
    "copied" | "failed" | "pending"
  >("pending");

  useEffect(() => {
    let active = true;
    async function autoCopy() {
      try {
        if (
          typeof navigator !== "undefined" &&
          navigator.clipboard &&
          typeof navigator.clipboard.writeText === "function"
        ) {
          await navigator.clipboard.writeText(summary.token);
          if (active) {
            setCopyStatus("copied");
          }
        } else if (active) {
          setCopyStatus("failed");
        }
      } catch {
        if (active) {
          setCopyStatus("failed");
        }
      }
    }
    void autoCopy();
    return () => {
      active = false;
    };
  }, [summary.token]);

  async function handleManualCopy() {
    try {
      if (
        typeof navigator !== "undefined" &&
        navigator.clipboard &&
        typeof navigator.clipboard.writeText === "function"
      ) {
        await navigator.clipboard.writeText(summary.token);
        setCopyStatus("copied");
        toast.success("Work Token copied");
      } else {
        setCopyStatus("failed");
        toast.error("Could not copy automatically. Please write down the token.");
      }
    } catch {
      setCopyStatus("failed");
      toast.error("Clipboard blocked. Please copy the token manually.");
    }
  }

  const hasBalanceDue = summary.balanceDuePaise > 0;
  const isSettled = !hasBalanceDue && summary.totalAmountPaise > 0;

  return (
    <section
      aria-label="Work Token issued"
      className="mx-auto flex w-full max-w-lg flex-col rounded-xl bg-card ring-1 ring-foreground/10"
    >
      <div className="flex flex-col gap-5 p-5 sm:p-6">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-success/12 text-success">
            <CheckCircle2Icon className="size-4.5" aria-hidden="true" />
          </span>
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 className="font-heading text-xl font-semibold tracking-tight text-foreground">
              Request Submitted
            </h2>
            <p className="truncate text-sm text-muted-foreground">
              {serviceName}
            </p>
          </div>
        </div>

        <div className="flex flex-col items-center gap-3 rounded-xl bg-muted/45 px-5 py-6 text-center">
          <div
            translate="no"
            className="font-mono text-3xl font-bold tracking-widest text-foreground select-all sm:text-4xl"
          >
            {summary.token}
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleManualCopy}
            className="h-9 bg-background px-4"
          >
            {copyStatus === "copied" ? (
              <>
                <ClipboardCheckIcon
                  data-icon="inline-start"
                  className="text-success"
                  aria-hidden="true"
                />
                Copied
              </>
            ) : (
              <>
                <CopyIcon data-icon="inline-start" aria-hidden="true" />
                Copy Token
              </>
            )}
          </Button>

          <p className="text-xs text-muted-foreground">
            {copyStatus === "copied"
              ? "Saved to clipboard. Keep this code to track your request."
              : copyStatus === "failed"
                ? "Save or screenshot this code to track your request."
                : "Keep this code to track your request."}
          </p>

          <span className="sr-only" aria-live="polite">
            {copyStatus === "copied"
              ? "Work Token copied to your clipboard!"
              : copyStatus === "failed"
                ? "Automatic copy blocked. Use Copy Token or write down the token."
                : ""}
          </span>
        </div>

        {summary.submittedWhileClosed ? (
          <div className="flex items-center gap-2 rounded-lg bg-warning/8 px-3.5 py-2.5 text-sm text-foreground">
            <ClockIcon
              className="size-4 shrink-0 text-warning"
              aria-hidden="true"
            />
            <span>After-hours queue. Starts when shop opens.</span>
          </div>
        ) : null}
      </div>

      <Separator />

      <details className="group">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-5 py-3 text-sm select-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none [&::-webkit-details-marker]:hidden sm:px-6">
          <span className="flex items-center gap-2 tabular-nums">
            <span
              className={cn(
                "font-medium",
                isSettled
                  ? "text-success"
                  : hasBalanceDue
                    ? "text-foreground"
                    : "text-foreground"
              )}
            >
              {isSettled
                ? `Paid ${formatPaiseToInr(summary.amountPaidPaise)}`
                : summary.amountPaidPaise > 0
                  ? `${formatPaiseToInr(summary.amountPaidPaise)} paid`
                  : `Total ${formatPaiseToInr(summary.totalAmountPaise)}`}
            </span>
            {hasBalanceDue ? (
              <span className="text-muted-foreground">
                · {formatPaiseToInr(summary.balanceDuePaise)} due later
              </span>
            ) : null}
          </span>
          <span className="inline-flex items-center gap-1 text-muted-foreground">
            <span>Receipt</span>
            <ChevronDownIcon
              className="size-4 motion-safe:transition-transform motion-safe:duration-200 group-open:rotate-180"
              aria-hidden="true"
            />
          </span>
        </summary>

        <dl className="flex flex-col gap-2 border-t bg-muted/20 px-5 py-4 text-sm tabular-nums sm:px-6">
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted-foreground">Total</dt>
            <dd className="font-medium text-foreground">
              {formatPaiseToInr(summary.totalAmountPaise)}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted-foreground">Paid</dt>
            <dd
              className={cn(
                "font-medium",
                summary.amountPaidPaise > 0 ? "text-success" : "text-foreground"
              )}
            >
              {formatPaiseToInr(summary.amountPaidPaise)}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted-foreground">Balance</dt>
            <dd
              className={cn(
                "font-medium",
                hasBalanceDue
                  ? "text-warning"
                  : isSettled
                    ? "text-success"
                    : "text-foreground"
              )}
            >
              {formatPaiseToInr(summary.balanceDuePaise)}
            </dd>
          </div>
        </dl>
      </details>

      <Separator />

      <div className="flex flex-col-reverse gap-2 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <Button
          type="button"
          variant="ghost"
          onClick={onStartAnother}
          className="h-11 w-full text-muted-foreground hover:text-foreground sm:h-10 sm:w-auto"
        >
          <RotateCcwIcon data-icon="inline-start" aria-hidden="true" />
          Submit another
        </Button>

        <Link
          href={`/track/${encodeURIComponent(summary.token)}`}
          className={cn(
            buttonVariants({ variant: "default" }),
            "h-11 w-full sm:h-10 sm:w-auto"
          )}
        >
          <span>Track Request Status</span>
          <ArrowRightIcon data-icon="inline-end" aria-hidden="true" />
        </Link>
      </div>
    </section>
  );
}
