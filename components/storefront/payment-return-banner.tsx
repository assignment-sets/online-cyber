"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import {
  AlertCircleIcon,
  CheckCircle2Icon,
  ClockIcon,
  InfoIcon,
  RefreshCwIcon,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

type ReturnVerifyState =
  | { phase: "loading" }
  | { phase: "success"; token: string | null }
  | { phase: "pending"; message: string }
  | { phase: "dropped"; message: string }
  | { phase: "failed"; message: string };

/**
 * Automatically verifies ?order_id=... when Cashfree redirects back to /track
 * on mobile browsers and displays clear status + Recheck Status / Work Token actions.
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
              "Your UPI payment is awaiting bank confirmation. Cashfree will settle it automatically — wait a few seconds and click Recheck Status.",
          });
          return;
        }

        if (payload.status === "USER_DROPPED") {
          setState({
            phase: "dropped",
            message:
              payload.message ??
              "Payment was cancelled or not completed. No money was charged.",
          });
          return;
        }

        setState({
          phase: "failed",
          message:
            payload.error ??
            "Your UPI payment failed. No money was charged — please try again.",
        });
      } catch {
        if (!cancelled) {
          setState({
            phase: "pending",
            message:
              "Could not reach payment verification right now. Please click Recheck Status.",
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
      <Alert>
        <Spinner className="size-4" />
        <AlertTitle>Checking UPI Payment Status</AlertTitle>
        <AlertDescription>
          Verifying payment confirmation with Cashfree…
        </AlertDescription>
      </Alert>
    );
  }

  if (state.phase === "success") {
    return (
      <Alert className="border-success/40 bg-success/10 text-foreground">
        <CheckCircle2Icon className="text-success" aria-hidden="true" />
        <AlertTitle>Payment Confirmed</AlertTitle>
        <AlertDescription className="flex flex-col gap-3">
          <span>
            Your UPI payment succeeded
            {state.token ? (
              <>
                {" "}
                — your Work Token is{" "}
                <strong translate="no" className="font-mono">
                  {state.token}
                </strong>
                .
              </>
            ) : (
              "."
            )}
          </span>
          {state.token ? (
            <div>
              <Link
                href={`/track/${encodeURIComponent(state.token)}`}
                className={buttonVariants({ size: "sm" })}
              >
                Open Request ({state.token})
              </Link>
            </div>
          ) : null}
        </AlertDescription>
      </Alert>
    );
  }

  if (state.phase === "pending") {
    return (
      <Alert className="border-warning/40 bg-warning/10 text-foreground">
        <ClockIcon className="text-warning" aria-hidden="true" />
        <AlertTitle>Payment Pending Bank Confirmation</AlertTitle>
        <AlertDescription className="flex flex-col gap-3">
          <span>{state.message}</span>
          <div>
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
        </AlertDescription>
      </Alert>
    );
  }

  if (state.phase === "dropped") {
    return (
      <Alert>
        <InfoIcon aria-hidden="true" />
        <AlertTitle>Payment Not Completed</AlertTitle>
        <AlertDescription>{state.message}</AlertDescription>
      </Alert>
    );
  }

  return (
    <Alert variant="destructive">
      <AlertCircleIcon aria-hidden="true" />
      <AlertTitle>Payment Failed</AlertTitle>
      <AlertDescription>{state.message}</AlertDescription>
    </Alert>
  );
}
