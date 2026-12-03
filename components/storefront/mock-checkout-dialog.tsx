"use client";

import type { CashfreeInstance } from "@cashfreepayments/cashfree-js";
import { useState } from "react";
import {
  AlertCircleIcon,
  ClockIcon,
  CreditCardIcon,
  InfoIcon,
  QrCodeIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { formatPaiseToInr } from "@/lib/domain/service-schema";

export interface CheckoutSuccessPayload {
  status: "SUCCESS";
  paymentRef: string;
  token: string | null;
  requestStatus: string;
  totalAmountPaise: number;
  amountPaidPaise: number;
  balanceDuePaise: number;
}

interface CashfreePendingResponse {
  status: "PENDING";
  provider: "cashfree";
  orderId: string;
  paymentSessionId: string;
  environment: "sandbox" | "production";
}

type CheckoutApiPayload = Partial<Omit<CheckoutSuccessPayload, "status">> &
  Partial<Omit<CashfreePendingResponse, "status">> & {
    status?: string;
    error?: string;
  };

type VerifyApiPayload = Partial<Omit<CheckoutSuccessPayload, "status">> & {
  status?: string;
  paymentStatus?: string;
  message?: string;
  error?: string;
};

type DialogStatusKind = "error" | "dropped" | "pending" | null;

interface MockCheckoutDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  requestId: string;
  paymentType: "advance" | "balance";
  amountPaise: number;
  serviceName: string;
  onSuccess: (result: CheckoutSuccessPayload) => void;
}

const cashfreeInstanceCache = new Map<
  "sandbox" | "production",
  Promise<CashfreeInstance>
>();

/**
 * Loads and initializes the Cashfree.js v3 SDK once per mode at module level.
 */
function getCashfreeSdk(
  mode: "sandbox" | "production"
): Promise<CashfreeInstance> {
  const existing = cashfreeInstanceCache.get(mode);
  if (existing) {
    return existing;
  }

  const initPromise = import("@cashfreepayments/cashfree-js")
    .then(({ load }) => load({ mode }))
    .then((instance) => {
      if (!instance) {
        throw new Error("Cashfree.js failed to initialize in browser.");
      }
      return instance;
    })
    .catch((err) => {
      cashfreeInstanceCache.delete(mode);
      throw err;
    });

  cashfreeInstanceCache.set(mode, initPromise);
  return initPromise;
}

function isCashfreeConfiguredClient(): boolean {
  return (
    process.env.NEXT_PUBLIC_PAYMENT_PROVIDER?.trim().toLowerCase() ===
    "cashfree"
  );
}

async function verifyCashfreeOrder(
  orderId: string,
  maxAttempts = 1
): Promise<{
  ok: boolean;
  statusCode: number;
  payload: VerifyApiPayload;
}> {
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const response = await fetch("/api/payments/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderId }),
    });

    const payload = (await response
      .json()
      .catch(() => ({}))) as VerifyApiPayload;

    if (response.status !== 202 || attempt === maxAttempts - 1) {
      return { ok: response.ok, statusCode: response.status, payload };
    }

    await new Promise((resolve) => setTimeout(resolve, 1200));
  }

  return { ok: false, statusCode: 202, payload: { status: "PENDING" } };
}

/**
 * One-time payment checkout dialog supporting Cashfree UPI Drop-in checkout
 * (QR code, UPI ID, and UPI apps) and deterministic mock mode for tests.
 */
export function MockCheckoutDialog({
  open,
  onOpenChange,
  requestId,
  paymentType,
  amountPaise,
  serviceName,
  onSuccess,
}: MockCheckoutDialogProps) {
  const [submittingOutcome, setSubmittingOutcome] = useState<
    "SUCCESS" | "FAILED" | "RECHECK" | null
  >(null);
  const [cashfreeModalActive, setCashfreeModalActive] = useState(false);
  const [pendingOrderId, setPendingOrderId] = useState<string | null>(null);
  const [statusKind, setStatusKind] = useState<DialogStatusKind>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const isProcessing = submittingOutcome !== null || cashfreeModalActive;
  const isCashfreeMode = isCashfreeConfiguredClient();

  function notifySuccessAndFinish(payload: CheckoutSuccessPayload) {
    setPendingOrderId(null);
    setStatusKind(null);
    setStatusMessage(null);
    toast.success(
      paymentType === "advance"
        ? "Advance payment received! Generating your Work Token."
        : "Balance payment completed!"
    );
    onSuccess(payload);
  }

  function applyVerificationResult(
    orderId: string,
    verification: { ok: boolean; statusCode: number; payload: VerifyApiPayload }
  ) {
    if (verification.ok && verification.payload.status === "SUCCESS") {
      notifySuccessAndFinish(verification.payload as CheckoutSuccessPayload);
      return;
    }

    if (verification.payload.status === "PENDING") {
      const msg =
        verification.payload.message ??
        "Your UPI payment is awaiting bank confirmation. Wait a few seconds and click Recheck Status, or retry with another UPI app on this same order.";
      setPendingOrderId(orderId);
      setStatusKind("pending");
      setStatusMessage(msg);
      toast.info("Payment is awaiting bank confirmation.");
      return;
    }

    if (verification.payload.status === "USER_DROPPED") {
      const msg =
        verification.payload.message ??
        "Payment was cancelled or not completed. No money was charged — you can try again.";
      setPendingOrderId(null);
      setStatusKind("dropped");
      setStatusMessage(msg);
      toast.info("Payment was not completed.");
      return;
    }

    const failMsg =
      verification.payload.error ??
      "Your UPI payment failed. No money was charged — please try again.";
    setPendingOrderId(null);
    setStatusKind("error");
    setStatusMessage(failMsg);
    toast.error(failMsg);
  }

  async function handleRecheckPending() {
    if (!pendingOrderId) {
      return;
    }
    setSubmittingOutcome("RECHECK");
    try {
      const verification = await verifyCashfreeOrder(pendingOrderId, 1);
      applyVerificationResult(pendingOrderId, verification);
    } catch {
      const msg = "Network error while rechecking payment status. Please retry.";
      setStatusKind("pending");
      setStatusMessage(msg);
      toast.error(msg);
    } finally {
      setSubmittingOutcome(null);
    }
  }

  async function handleCheckout(simulatedOutcome?: "SUCCESS" | "FAILED") {
    setStatusKind(null);
    setStatusMessage(null);
    setPendingOrderId(null);
    setSubmittingOutcome(simulatedOutcome ?? "SUCCESS");

    try {
      const response = await fetch("/api/payments/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId,
          paymentType,
          ...(simulatedOutcome ? { simulatedOutcome } : {}),
        }),
      });

      const data = (await response
        .json()
        .catch(() => ({}))) as CheckoutApiPayload;

      if (!response.ok) {
        const message =
          data.error ?? "Payment could not be completed. Please try again.";
        setStatusKind("error");
        setStatusMessage(message);
        toast.error(message);
        return;
      }

      if (data.status === "SUCCESS") {
        notifySuccessAndFinish(data as CheckoutSuccessPayload);
        return;
      }

      if (
        data.status === "PENDING" &&
        data.provider === "cashfree" &&
        data.paymentSessionId &&
        data.orderId
      ) {
        const environment =
          data.environment === "production" ? "production" : "sandbox";
        const cashfree = await getCashfreeSdk(environment);

        setCashfreeModalActive(true);
        const checkoutResult = await cashfree.checkout({
          paymentSessionId: data.paymentSessionId,
          redirectTarget: "_modal",
        });
        setCashfreeModalActive(false);

        if (checkoutResult.redirect) {
          return;
        }

        // Always query /api/payments/verify so PENDING, USER_DROPPED, FAILED,
        // and SUCCESS all surface exact UI feedback and update DB rows cleanly.
        const maxAttempts = checkoutResult.paymentDetails ? 2 : 1;
        const verification = await verifyCashfreeOrder(
          data.orderId,
          maxAttempts
        );
        applyVerificationResult(data.orderId, verification);
        return;
      }

      const fallbackMessage =
        data.error ?? "Payment could not be completed. Please try again.";
      setStatusKind("error");
      setStatusMessage(fallbackMessage);
      toast.error(fallbackMessage);
    } catch {
      setCashfreeModalActive(false);
      const message = "Network error while processing payment. Please retry.";
      setStatusKind("error");
      setStatusMessage(message);
      toast.error(message);
    } finally {
      setSubmittingOutcome(null);
    }
  }

  return (
    <Dialog
      open={open && !cashfreeModalActive}
      onOpenChange={(nextOpen) => {
        if (!isProcessing) {
          if (!nextOpen) {
            setStatusKind(null);
            setStatusMessage(null);
          }
          onOpenChange(nextOpen);
        }
      }}
    >
      <DialogContent className="overscroll-contain sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {isCashfreeMode ? (
              <QrCodeIcon className="size-4 text-primary" aria-hidden="true" />
            ) : (
              <CreditCardIcon
                className="size-4 text-primary"
                aria-hidden="true"
              />
            )}
            <span>
              {paymentType === "advance"
                ? "50% Advance Payment Required"
                : "Pay Remaining Balance"}
            </span>
          </DialogTitle>
          <DialogDescription>
            {paymentType === "advance"
              ? "Complete the 50% advance payment to finalize your request and issue your Work Token."
              : "Complete your remaining balance to unlock your completed order."}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3 rounded-lg border border-primary/20 bg-primary/5 p-4">
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="shrink-0 text-muted-foreground">Service</span>
            <span className="min-w-0 truncate text-right font-medium text-foreground">
              {serviceName}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="text-muted-foreground">Payment Type</span>
            <span className="font-medium text-foreground">
              {paymentType === "advance" ? "50% Advance" : "Final Balance"}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2 border-t border-primary/15 pt-2.5">
            <span className="text-sm font-medium text-foreground">
              Amount Due Now
            </span>
            <span className="font-heading text-xl font-bold text-primary tabular-nums">
              {formatPaiseToInr(amountPaise)}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 rounded-md bg-info/10 px-3 py-2 text-xs text-muted-foreground">
          <ShieldCheckIcon
            className="size-4 shrink-0 text-info"
            aria-hidden="true"
          />
          <span>
            {isCashfreeMode
              ? "Pay securely via UPI QR code, UPI ID, or any UPI app."
              : "Simulated checkout: choose an outcome below to test success or decline."}
          </span>
        </div>

        {statusKind === "error" && statusMessage ? (
          <Alert variant="destructive">
            <AlertCircleIcon aria-hidden="true" />
            <AlertTitle>Payment Failed</AlertTitle>
            <AlertDescription>{statusMessage}</AlertDescription>
          </Alert>
        ) : null}

        {statusKind === "dropped" && statusMessage ? (
          <Alert>
            <InfoIcon aria-hidden="true" />
            <AlertTitle>Payment Not Completed</AlertTitle>
            <AlertDescription>{statusMessage}</AlertDescription>
          </Alert>
        ) : null}

        {statusKind === "pending" && statusMessage ? (
          <Alert variant="warning">
            <ClockIcon aria-hidden="true" />
            <AlertTitle>Payment Pending Bank Confirmation</AlertTitle>
            <AlertDescription className="flex flex-col gap-1.5">
              <span>{statusMessage}</span>
              <span className="text-xs text-muted-foreground">
                Retrying reopens this same order — Cashfree automatically
                refunds any rare late duplicate payment.
              </span>
            </AlertDescription>
          </Alert>
        ) : null}

        <DialogFooter className="flex-col-reverse gap-2 sm:flex-row sm:justify-between">
          {!isCashfreeMode ? (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={isProcessing}
                onClick={() => handleCheckout("FAILED")}
                className="h-11 w-full sm:h-9 sm:w-auto"
              >
                {submittingOutcome === "FAILED" ? (
                  <>
                    <Spinner data-icon="inline-start" />
                    Simulating Failure…
                  </>
                ) : (
                  "Simulate Payment Failure"
                )}
              </Button>
              <Button
                type="button"
                variant="default"
                disabled={isProcessing}
                onClick={() => handleCheckout("SUCCESS")}
                className="h-11 w-full sm:h-9 sm:w-auto"
              >
                {submittingOutcome === "SUCCESS" ? (
                  <>
                    <Spinner data-icon="inline-start" />
                    Processing…
                  </>
                ) : (
                  `Pay ${formatPaiseToInr(amountPaise)}`
                )}
              </Button>
            </>
          ) : statusKind === "pending" && pendingOrderId ? (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={isProcessing}
                onClick={() => handleCheckout()}
                className="h-11 w-full sm:h-9 sm:w-auto"
              >
                {submittingOutcome === "SUCCESS" ? (
                  <>
                    <Spinner data-icon="inline-start" />
                    Opening UPI Checkout…
                  </>
                ) : (
                  "Retry with Another UPI App"
                )}
              </Button>
              <Button
                type="button"
                variant="default"
                disabled={isProcessing}
                onClick={handleRecheckPending}
                className="h-11 w-full sm:h-9 sm:w-auto"
              >
                {submittingOutcome === "RECHECK" ? (
                  <>
                    <Spinner data-icon="inline-start" />
                    Checking Status…
                  </>
                ) : (
                  <>
                    <RefreshCwIcon data-icon="inline-start" aria-hidden="true" />
                    Recheck Status
                  </>
                )}
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="default"
              disabled={isProcessing}
              onClick={() => handleCheckout()}
              className="h-11 w-full sm:h-10"
            >
              {submittingOutcome === "SUCCESS" ? (
                <>
                  <Spinner data-icon="inline-start" />
                  Opening UPI Checkout…
                </>
              ) : (
                `Pay ${formatPaiseToInr(amountPaise)} via UPI`
              )}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
