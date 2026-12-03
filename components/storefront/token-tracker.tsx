"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeftIcon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  RefreshCwIcon,
  SearchXIcon,
} from "lucide-react";
import { toast } from "sonner";
import {
  getFulfillmentMeta,
  RequestStatusBadge,
} from "@/components/shared/status-badges";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { formatPaiseToInr } from "@/lib/domain/service-schema";
import { cn } from "@/lib/utils";
import { formatTimestamp } from "./format";
import { MockCheckoutDialog } from "./mock-checkout-dialog";
import { TokenStatusPanel } from "./token-status-panel";
import { TrackTokenForm } from "./track-token-form";

export type WorkRequestStatus =
  | "DRAFT_AWAITING_ADVANCE"
  | "PENDING"
  | "IN_PROGRESS"
  | "COMPLETED"
  | "CANCELED";

export interface DeliverableItem {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  downloadUrl: string;
}

export interface TokenLookupResponse {
  token: string;
  requestId: string;
  serviceName: string;
  isCollectibleOnline: boolean;
  status: WorkRequestStatus;
  submittedWhileClosed: boolean;
  totalAmountPaise: number;
  advanceRequiredPaise: number;
  amountPaidPaise: number;
  balanceDuePaise: number;
  cancellationReason: string | null;
  filesPurgedAt: string | null;
  createdAt: string;
  updatedAt: string;
  terminalAt: string | null;
  deliverables: DeliverableItem[];
}

interface TokenTrackerProps {
  initialToken: string;
  shopAddress?: string;
  shopPhone?: string;
}

function ReceiptRows({
  totalAmountPaise,
  amountPaidPaise,
  balanceDuePaise,
}: {
  totalAmountPaise: number;
  amountPaidPaise: number;
  balanceDuePaise: number;
}) {
  const isPaid = amountPaidPaise > 0;
  const hasBalanceDue = balanceDuePaise > 0;
  const isSettled = !hasBalanceDue && totalAmountPaise > 0;

  return (
    <dl className="flex flex-col gap-2 text-sm tabular-nums">
      <div className="flex items-center justify-between gap-3">
        <dt className="text-muted-foreground">Total</dt>
        <dd className="font-medium text-foreground">
          {formatPaiseToInr(totalAmountPaise)}
        </dd>
      </div>
      <div className="flex items-center justify-between gap-3">
        <dt className="text-muted-foreground">Paid</dt>
        <dd
          className={cn(
            "font-medium",
            isPaid ? "text-success" : "text-foreground"
          )}
        >
          {formatPaiseToInr(amountPaidPaise)}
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
          {formatPaiseToInr(balanceDuePaise)}
        </dd>
      </div>
    </dl>
  );
}

/** Compact three-up payment summary for narrow screens. */
function PaymentStrip({
  totalAmountPaise,
  amountPaidPaise,
  balanceDuePaise,
}: {
  totalAmountPaise: number;
  amountPaidPaise: number;
  balanceDuePaise: number;
}) {
  const hasBalanceDue = balanceDuePaise > 0;
  const isSettled = !hasBalanceDue && totalAmountPaise > 0;
  const items = [
    {
      label: "Total",
      value: formatPaiseToInr(totalAmountPaise),
      tone: "text-foreground",
    },
    {
      label: "Paid",
      value: formatPaiseToInr(amountPaidPaise),
      tone: amountPaidPaise > 0 ? "text-success" : "text-foreground",
    },
    {
      label: "Balance",
      value: formatPaiseToInr(balanceDuePaise),
      tone: hasBalanceDue
        ? "text-warning"
        : isSettled
          ? "text-success"
          : "text-foreground",
    },
  ];

  return (
    <dl className="grid grid-cols-3 divide-x rounded-lg bg-muted/40 tabular-nums">
      {items.map((item) => (
        <div key={item.label} className="flex min-w-0 flex-col gap-1 px-3 py-2.5">
          <dt className="text-xs text-muted-foreground">{item.label}</dt>
          <dd className={cn("truncate text-sm font-semibold", item.tone)}>
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function TimelineRows({
  createdAt,
  updatedAt,
  terminalAt,
  status,
}: {
  createdAt: string;
  updatedAt: string;
  terminalAt: string | null;
  status: WorkRequestStatus;
}) {
  const submittedLabel = formatTimestamp(createdAt);
  const updatedLabel = formatTimestamp(updatedAt);
  const terminalLabel = terminalAt ? formatTimestamp(terminalAt) : null;
  const showUpdated = !terminalLabel && updatedLabel !== submittedLabel;

  return (
    <dl className="flex flex-col gap-2 text-sm tabular-nums">
      <div className="flex items-center justify-between gap-3">
        <dt className="text-muted-foreground">Submitted</dt>
        <dd className="text-right text-foreground">{submittedLabel}</dd>
      </div>
      {showUpdated ? (
        <div className="flex items-center justify-between gap-3">
          <dt className="text-muted-foreground">Updated</dt>
          <dd className="text-right text-foreground">{updatedLabel}</dd>
        </div>
      ) : null}
      {terminalLabel ? (
        <div className="flex items-center justify-between gap-3">
          <dt className="text-muted-foreground">
            {status === "COMPLETED" ? "Completed" : "Closed"}
          </dt>
          <dd className="text-right text-foreground">{terminalLabel}</dd>
        </div>
      ) : null}
    </dl>
  );
}

/**
 * Interactive Work Token status tracker with calm progressive disclosure.
 * Mobile uses a single ticket card with expandable receipt and activity details;
 * desktop pairs the primary status ticket with a compact receipt rail.
 */
export function TokenTracker({
  initialToken,
  shopAddress,
  shopPhone,
}: TokenTrackerProps) {
  const normalizedToken = initialToken.trim().toUpperCase();
  const [data, setData] = useState<TokenLookupResponse | null>(null);
  const [isLoading, setIsLoading] = useState(() => Boolean(normalizedToken));
  const [errorState, setErrorState] = useState<{
    notFound: boolean;
    message: string;
  } | null>(() =>
    normalizedToken
      ? null
      : {
          notFound: true,
          message: "Work token not found.",
        }
  );
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);

  const loadTokenDetails = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!normalizedToken) {
        setErrorState({
          notFound: true,
          message: "Work token not found.",
        });
        setIsLoading(false);
        return;
      }

      if (options?.silent) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setErrorState(null);

      try {
        const response = await fetch(
          `/api/tokens/${encodeURIComponent(normalizedToken)}`,
          { cache: "no-store" }
        );
        const body = (await response.json().catch(() => ({}))) as Partial<
          TokenLookupResponse & { error?: string }
        >;

        if (!response.ok) {
          setData(null);
          setErrorState({
            notFound: response.status === 404,
            message:
              body.error ??
              (response.status === 404
                ? "Work token not found."
                : "Failed to load work token details."),
          });
          return;
        }

        setData(body as TokenLookupResponse);
      } catch {
        setErrorState({
          notFound: false,
          message: "Network error while checking your Work Token. Please retry.",
        });
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [normalizedToken]
  );

  useEffect(() => {
    if (!normalizedToken) {
      return;
    }

    let cancelled = false;

    async function fetchInitial() {
      try {
        const response = await fetch(
          `/api/tokens/${encodeURIComponent(normalizedToken)}`,
          { cache: "no-store" }
        );
        const body = (await response.json().catch(() => ({}))) as Partial<
          TokenLookupResponse & { error?: string }
        >;

        if (cancelled) {
          return;
        }

        if (!response.ok) {
          setData(null);
          setErrorState({
            notFound: response.status === 404,
            message:
              body.error ??
              (response.status === 404
                ? "Work token not found."
                : "Failed to load work token details."),
          });
        } else {
          setErrorState(null);
          setData(body as TokenLookupResponse);
        }
      } catch {
        if (!cancelled) {
          setErrorState({
            notFound: false,
            message:
              "Network error while checking your Work Token. Please retry.",
          });
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }

    void fetchInitial();

    return () => {
      cancelled = true;
    };
  }, [normalizedToken]);

  async function handleCopyToken(tokenText: string) {
    try {
      await navigator.clipboard.writeText(tokenText);
      setCopiedToken(true);
      toast.success("Work Token copied");
      window.setTimeout(() => setCopiedToken(false), 2500);
    } catch {
      toast.error("Could not copy token automatically.");
    }
  }

  if (isLoading) {
    return (
      <output
        aria-live="polite"
        aria-label="Loading token details"
        className="mx-auto flex w-full max-w-3xl flex-col gap-4"
      >
        <div className="flex items-center justify-between">
          <Skeleton className="h-8 w-36" />
          <Skeleton className="h-8 w-24" />
        </div>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_17.5rem]">
          <Skeleton className="h-72 w-full rounded-xl" />
          <Skeleton className="hidden h-44 w-full rounded-xl lg:block" />
        </div>
      </output>
    );
  }

  if (errorState || !data) {
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-6">
        <Card>
          <CardContent className="pt-4">
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <SearchXIcon aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>
                  {errorState?.notFound
                    ? `Token "${normalizedToken || "-"}" not found`
                    : "Unable to load token"}
                </EmptyTitle>
                <EmptyDescription>
                  {errorState?.message ?? "Check your token code and try again."}
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent className="w-full max-w-md">
                <TrackTokenForm
                  initialToken={normalizedToken}
                  submitLabel="Try Again"
                />
                {!errorState?.notFound ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void loadTokenDetails()}
                    className="h-11 w-full sm:h-10 sm:w-auto"
                  >
                    <RefreshCwIcon data-icon="inline-start" aria-hidden="true" />
                    Retry
                  </Button>
                ) : null}
              </EmptyContent>
            </Empty>
          </CardContent>
        </Card>
      </div>
    );
  }

  const fulfillment = getFulfillmentMeta(data.isCollectibleOnline);
  const FulfillmentIcon = fulfillment.icon;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <Link
          href="/track"
          className={cn(
            buttonVariants({ variant: "ghost", size: "sm" }),
            "-ml-2 h-10 text-muted-foreground hover:text-foreground"
          )}
        >
          <ArrowLeftIcon data-icon="inline-start" aria-hidden="true" />
          Another token
        </Link>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="-mr-2 h-10 text-muted-foreground hover:text-foreground"
          disabled={isRefreshing}
          onClick={() => void loadTokenDetails({ silent: true })}
        >
          <RefreshCwIcon
            data-icon="inline-start"
            className={cn(isRefreshing ? "motion-safe:animate-spin" : "")}
            aria-hidden="true"
          />
          Refresh
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_17.5rem] lg:items-start">
        <section
          aria-label="Request status"
          className="flex flex-col rounded-xl bg-card ring-1 ring-foreground/10"
        >
          <div className="flex flex-col gap-4 p-4 sm:p-6">
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs text-muted-foreground">
                <RequestStatusBadge status={data.status} className="shrink-0" />
                <span className="inline-flex items-center gap-1.5">
                  <FulfillmentIcon className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>{fulfillment.label}</span>
                </span>
              </div>
              <h1 className="font-heading text-xl leading-tight font-semibold tracking-tight text-pretty break-words text-foreground sm:text-2xl">
                {data.serviceName}
              </h1>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed bg-muted/30 py-1.5 pr-1.5 pl-3 sm:self-start sm:pl-3.5">
              <div className="flex min-w-0 flex-col">
                <span className="text-[0.6875rem] leading-none font-medium tracking-wide text-muted-foreground uppercase">
                  Work token
                </span>
                <span
                  translate="no"
                  className="truncate pt-1 font-mono text-base font-semibold tracking-wider text-foreground"
                >
                  {data.token}
                </span>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => void handleCopyToken(data.token)}
                aria-label={`Copy token ${data.token}`}
                className="h-10 shrink-0 gap-1.5 px-3 text-muted-foreground hover:text-foreground"
              >
                {copiedToken ? (
                  <CheckIcon
                    data-icon="inline-start"
                    className="text-success"
                    aria-hidden="true"
                  />
                ) : (
                  <CopyIcon data-icon="inline-start" aria-hidden="true" />
                )}
                {copiedToken ? "Copied" : "Copy"}
              </Button>
              <span className="sr-only" aria-live="polite">
                {copiedToken
                  ? `Work Token ${data.token} copied to clipboard.`
                  : ""}
              </span>
            </div>
          </div>

          <Separator />

          <div className="p-4 sm:p-6">
            <TokenStatusPanel
              token={data.token}
              status={data.status}
              isCollectibleOnline={data.isCollectibleOnline}
              submittedWhileClosed={data.submittedWhileClosed}
              balanceDuePaise={data.balanceDuePaise}
              cancellationReason={data.cancellationReason}
              filesPurgedAt={data.filesPurgedAt}
              deliverables={data.deliverables}
              shopAddress={shopAddress}
              shopPhone={shopPhone}
              onOpenCheckout={() => setCheckoutOpen(true)}
            />
          </div>

          <div className="lg:hidden">
            <Separator />
            <div className="flex flex-col gap-3 p-4 sm:p-6">
              <h2 className="font-heading text-sm font-medium text-foreground">
                Payment
              </h2>
              <PaymentStrip
                totalAmountPaise={data.totalAmountPaise}
                amountPaidPaise={data.amountPaidPaise}
                balanceDuePaise={data.balanceDuePaise}
              />
            </div>
            <Separator />
            <details className="group">
              <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-b-xl px-4 py-3 text-sm font-medium text-muted-foreground select-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none group-open:rounded-none [&::-webkit-details-marker]:hidden sm:px-6">
                <span>Activity timeline</span>
                <ChevronDownIcon
                  className="size-4 motion-safe:transition-transform motion-safe:duration-200 group-open:rotate-180"
                  aria-hidden="true"
                />
              </summary>
              <div className="px-4 pb-4 sm:px-6 sm:pb-5">
                <TimelineRows
                  createdAt={data.createdAt}
                  updatedAt={data.updatedAt}
                  terminalAt={data.terminalAt}
                  status={data.status}
                />
              </div>
            </details>
          </div>
        </section>

        <aside
          aria-label="Receipt and activity"
          className="hidden flex-col gap-4 rounded-xl bg-card p-5 ring-1 ring-foreground/10 lg:flex"
        >
          <div className="flex flex-col gap-3">
            <h2 className="font-heading text-sm font-medium text-foreground">
              Payment
            </h2>
            <ReceiptRows
              totalAmountPaise={data.totalAmountPaise}
              amountPaidPaise={data.amountPaidPaise}
              balanceDuePaise={data.balanceDuePaise}
            />
          </div>

          <Separator />

          <details className="group">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-md text-sm font-medium text-muted-foreground select-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none [&::-webkit-details-marker]:hidden">
              <span>Activity timeline</span>
              <ChevronDownIcon
                className="size-4 motion-safe:transition-transform motion-safe:duration-200 group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>
            <div className="pt-3">
              <TimelineRows
                createdAt={data.createdAt}
                updatedAt={data.updatedAt}
                terminalAt={data.terminalAt}
                status={data.status}
              />
            </div>
          </details>
        </aside>
      </div>

      {data.status === "COMPLETED" && data.balanceDuePaise > 0 ? (
        <MockCheckoutDialog
          open={checkoutOpen}
          onOpenChange={setCheckoutOpen}
          requestId={data.requestId}
          paymentType="balance"
          amountPaise={data.balanceDuePaise}
          serviceName={data.serviceName}
          onSuccess={() => {
            setCheckoutOpen(false);
            void loadTokenDetails({ silent: true });
          }}
        />
      ) : null}
    </div>
  );
}
