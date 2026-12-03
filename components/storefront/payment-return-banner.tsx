"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import {
  AlertCircleIcon,
  ArrowRightIcon,
  CheckCircle2Icon,
  ClockIcon,
  InfoIcon,
  RefreshCwIcon,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

type ReturnVerifyState =
  | { phase: "loading" }
  | { phase: "success"; token: string | null }
  | { phase: "pending"; message: string }
  | { phase: "dropped"; message: string }
  | { phase: "failed"; message: string };

/**
 * Automatically verifies ?order_id=... when Cashfree redirects back to /track
 * and surfaces a concise status banner with the immediate next action.
 */
export function PaymentReturnBanner() {
  const searchParams = useSearchParams();
  const orderId = searchParams.get("order_id")?.trim() ?? "";
  const [state, setState] = useState<ReturnVerifyState>({ phase: "loading" });
  const [recheckCount, setRecheckCount] = useState(0);

  useEffect(() => {
    if (!orderId) {
      return;
    }

    let cancelled = false;

    async function runVerify() {
      try {
        const response = await fetch("/api/payments/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderId }),
        });

        const payload = (await response.json().catch(() => ({}))) as {
          status?: string;
          token?: string | null;
          message?: string;
          error?: string;
        };

        if (cancelled) {
          return;
        }

        if (response.ok && payload.status === "SUCCESS") {
          setState({ phase: "success", token: payload.token ?? null });
          return;
        }

        if (payload.status === "PENDING") {
          setState({
            phase: "pending",
            message:
              payload.message ??
              "Awaiting bank confirmation. Wait a few seconds and recheck.",
          });
          return;
        }

        if (payload.status === "USER_DROPPED") {
          setState({
            phase: "dropped",
            message: payload.message ?? "Payment cancelled. No charge made.",
          });
          return;
        }

        setState({
          phase: "failed",
          message: payload.error ?? "Payment failed. No charge made.",
        });
      } catch {
        if (!cancelled) {
          setState({
            phase: "pending",
            message: "Could not verify payment right now. Tap Recheck.",
          });
        }
      }
    }

    void runVerify();

    return () => {
      cancelled = true;
    };
  }, [orderId, recheckCount]);

  if (!orderId) {
    return null;
  }

  if (state.phase === "loading") {
    return (
      <output className="flex items-center gap-3 rounded-xl bg-muted/50 px-4 py-3.5 text-sm text-foreground ring-1 ring-foreground/10">
        <Spinner className="size-4 shrink-0" />
        <span className="font-medium">Checking payment status…</span>
      </output>
    );
  }

  if (state.phase === "success") {
    return (
      <output className="flex flex-col gap-3 rounded-xl bg-success/8 p-4 text-sm ring-1 ring-success/25 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2.5">
          <CheckCircle2Icon
            className="size-4 shrink-0 text-success"
            aria-hidden="true"
          />
          <span className="font-medium text-foreground">
            Payment confirmed
            {state.token ? (
              <>
                {" · "}
                <span translate="no" className="font-mono">
                  {state.token}
                </span>
              </>
            ) : null}
          </span>
        </div>

        {state.token ? (
          <Link
            href={`/track/${encodeURIComponent(state.token)}`}
            className={cn(
              buttonVariants({ variant: "success", size: "sm" }),
              "h-10 w-full shrink-0 sm:h-9 sm:w-auto"
            )}
          >
            <span>Open Request</span>
            <ArrowRightIcon data-icon="inline-end" aria-hidden="true" />
          </Link>
        ) : null}
      </output>
    );
  }

  if (state.phase === "pending") {
    return (
      <div
        role="alert"
        className="flex flex-col gap-3 rounded-xl bg-warning/8 p-4 text-sm ring-1 ring-warning/25"
      >
        <div className="flex items-start gap-2.5">
          <ClockIcon
            className="mt-0.5 size-4 shrink-0 text-warning"
            aria-hidden="true"
          />
          <div className="flex flex-col gap-0.5">
            <p className="font-medium text-foreground">Payment Pending</p>
            <p className="text-muted-foreground">{state.message}</p>
          </div>
        </div>
        <div className="pl-6">
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setState({ phase: "loading" });
              setRecheckCount((c) => c + 1);
            }}
          >
            <RefreshCwIcon data-icon="inline-start" aria-hidden="true" />
            Recheck Status
          </Button>
        </div>
      </div>
    );
  }

  if (state.phase === "dropped") {
    return (
      <output className="flex items-start gap-2.5 rounded-xl bg-muted/50 p-4 text-sm ring-1 ring-foreground/10">
        <InfoIcon
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
        <div className="flex flex-col gap-0.5">
          <p className="font-medium text-foreground">Payment Not Completed</p>
          <p className="text-muted-foreground">{state.message}</p>
        </div>
      </output>
    );
  }

  return (
    <div
      role="alert"
      className="flex items-start gap-2.5 rounded-xl bg-destructive/6 p-4 text-sm ring-1 ring-destructive/25"
    >
      <AlertCircleIcon
        className="mt-0.5 size-4 shrink-0 text-destructive"
        aria-hidden="true"
      />
      <div className="flex flex-col gap-0.5">
        <p className="font-medium text-destructive">Payment Failed</p>
        <p className="text-destructive/90">{state.message}</p>
      </div>
    </div>
  );
}
