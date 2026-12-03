import type { Json } from "@/lib/db/database.types";
import { getSupabaseAdmin } from "@/lib/db/supabase-admin";
import { generateWorkToken } from "@/lib/domain/tokens";
import {
  dispatchStaffEventInBackground,
  getServiceNameFromSnapshot,
} from "@/lib/notifications/staff-events";
import type { CashfreePaymentAttempt } from "./cashfree-client";
import type { CheckoutSuccessPayload, PaymentType } from "./types";

const MAX_TOKEN_UPDATE_ATTEMPTS = 5;

export interface CashfreeAttemptRecord {
  cf_payment_id: string;
  status: string;
  payment_group?: string;
  bank_reference?: string;
  updated_at: string;
}

function isTokenUniqueCollision(error: {
  code?: string;
  message?: string;
  details?: string | null;
}): boolean {
  if (error.code !== "23505") {
    return false;
  }
  const combined = `${error.message ?? ""} ${error.details ?? ""}`.toLowerCase();
  return combined.includes("token");
}

function asPlainObject(
  value: Json | null | undefined
): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function normalizeAttemptRecord(raw: unknown): CashfreeAttemptRecord | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const item = raw as Record<string, unknown>;
  const cfPaymentId =
    typeof item.cf_payment_id === "string"
      ? item.cf_payment_id.trim()
      : typeof item.cf_payment_id === "number"
        ? String(item.cf_payment_id)
        : "";
  const status = typeof item.status === "string" ? item.status.trim() : "";

  if (!cfPaymentId || !status) {
    return null;
  }

  return {
    cf_payment_id: cfPaymentId,
    status,
    ...(typeof item.payment_group === "string" && item.payment_group.trim()
      ? { payment_group: item.payment_group.trim() }
      : {}),
    ...(typeof item.bank_reference === "string" && item.bank_reference.trim()
      ? { bank_reference: item.bank_reference.trim() }
      : {}),
    updated_at:
      typeof item.updated_at === "string" && item.updated_at.trim()
        ? item.updated_at.trim()
        : new Date().toISOString(),
  };
}

/**
 * Converts a Cashfree PGOrderFetchPayments item into a normalized CashfreeAttemptRecord.
 */
export function toCashfreeAttemptRecord(
  attempt: CashfreePaymentAttempt,
  fallbackTimestamp = new Date().toISOString()
): CashfreeAttemptRecord | null {
  const cfPaymentId = attempt.cfPaymentId.trim();
  if (!cfPaymentId) {
    return null;
  }

  return {
    cf_payment_id: cfPaymentId,
    status: attempt.paymentStatus.trim() || "UNKNOWN",
    ...(attempt.paymentGroup?.trim()
      ? { payment_group: attempt.paymentGroup.trim() }
      : {}),
    ...(attempt.bankReference?.trim()
      ? { bank_reference: attempt.bankReference.trim() }
      : {}),
    updated_at: attempt.paymentTime?.trim() || fallbackTimestamp,
  };
}

/**
 * Upserts Cashfree payment attempt records by `cf_payment_id` into `metadata.attempts[]`,
 * preserving earlier PENDING / USER_DROPPED / FAILED attempts even after a later SUCCESS.
 */
export function mergeAttemptHistory(
  existingMetadata: Json | null | undefined,
  incomingAttempts?: CashfreeAttemptRecord[]
): CashfreeAttemptRecord[] {
  const base = asPlainObject(existingMetadata);
  const existingRaw = Array.isArray(base.attempts) ? base.attempts : [];

  const byId = new Map<
    string,
    { record: CashfreeAttemptRecord; order: number }
  >();
  let seq = 0;

  for (const item of existingRaw) {
    const normalized = normalizeAttemptRecord(item);
    if (!normalized) {
      continue;
    }
    byId.set(normalized.cf_payment_id, { record: normalized, order: seq });
    seq += 1;
  }

  for (const rawIncoming of incomingAttempts ?? []) {
    const incoming = normalizeAttemptRecord(rawIncoming);
    if (!incoming) {
      continue;
    }
    const existing = byId.get(incoming.cf_payment_id);
    if (existing) {
      // Never downgrade an already-SUCCESS attempt due to out-of-order events.
      const nextStatus =
        existing.record.status === "SUCCESS" && incoming.status !== "SUCCESS"
          ? "SUCCESS"
          : incoming.status;
      byId.set(incoming.cf_payment_id, {
        order: existing.order,
        record: {
          cf_payment_id: incoming.cf_payment_id,
          status: nextStatus,
          ...(incoming.payment_group ?? existing.record.payment_group
            ? {
                payment_group:
                  incoming.payment_group ?? existing.record.payment_group,
              }
            : {}),
          ...(incoming.bank_reference ?? existing.record.bank_reference
            ? {
                bank_reference:
                  incoming.bank_reference ?? existing.record.bank_reference,
              }
            : {}),
          updated_at: incoming.updated_at || existing.record.updated_at,
        },
      });
    } else {
      byId.set(incoming.cf_payment_id, { record: incoming, order: seq });
      seq += 1;
    }
  }

  return [...byId.values()]
    .sort((a, b) => {
      const timeA = Date.parse(a.record.updated_at);
      const timeB = Date.parse(b.record.updated_at);
      const validA = Number.isFinite(timeA);
      const validB = Number.isFinite(timeB);
      if (validA && validB && timeA !== timeB) {
        return timeA - timeB;
      }
      return a.order - b.order;
    })
    .map((entry) => entry.record);
}

function mergeMetadata(
  existing: Json | null | undefined,
  extra?: Record<string, unknown>,
  attempts?: CashfreeAttemptRecord[]
): Json {
  const base = asPlainObject(existing);
  const mergedAttempts = mergeAttemptHistory(existing, attempts);
  return {
    ...base,
    ...(extra ?? {}),
    ...(mergedAttempts.length > 0 ? { attempts: mergedAttempts } : {}),
  } as Json;
}

export interface WorkRequestSnapshot {
  id: string;
  token: string | null;
  status: string;
  service_snapshot: Json;
  total_amount_paise: number;
  amount_paid_paise: number;
}

/**
 * Applies a newly succeeded payment amount to a work_request row, issuing a
 * Work Token and transitioning DRAFT_AWAITING_ADVANCE -> PENDING for advance payments.
 */
export async function applySuccessfulWorkRequestPayment(params: {
  workRequest: WorkRequestSnapshot;
  paymentType: PaymentType | string;
  amountPaise: number;
  paymentRef: string;
}): Promise<CheckoutSuccessPayload> {
  const { workRequest, paymentType, amountPaise, paymentRef } = params;
  const supabase = getSupabaseAdmin();
  const updatedAmountPaidPaise = workRequest.amount_paid_paise + amountPaise;

  if (paymentType === "advance") {
    let issuedToken: string | null = workRequest.token;

    if (!issuedToken) {
      for (let attempt = 0; attempt < MAX_TOKEN_UPDATE_ATTEMPTS; attempt += 1) {
        const candidateToken = generateWorkToken();
        const { error: updateError } = await supabase
          .from("work_requests")
          .update({
            token: candidateToken,
            status: "PENDING",
            amount_paid_paise: updatedAmountPaidPaise,
            files_expire_at: null,
          })
          .eq("id", workRequest.id);

        if (!updateError) {
          issuedToken = candidateToken;
          break;
        }

        if (!isTokenUniqueCollision(updateError)) {
          throw new Error(
            `Failed to finalize advance payment: ${updateError.message}`
          );
        }
      }

      if (!issuedToken) {
        throw new Error(
          "Failed to generate a unique work token after advance payment."
        );
      }

      dispatchStaffEventInBackground({
        type: "WORK_SUBMITTED",
        requestId: workRequest.id,
        token: issuedToken,
        serviceName: getServiceNameFromSnapshot(workRequest.service_snapshot),
      });
    } else {
      const { error: updateError } = await supabase
        .from("work_requests")
        .update({
          status:
            workRequest.status === "DRAFT_AWAITING_ADVANCE"
              ? "PENDING"
              : workRequest.status,
          amount_paid_paise: updatedAmountPaidPaise,
          files_expire_at: null,
        })
        .eq("id", workRequest.id);

      if (updateError) {
        throw new Error(
          `Failed to finalize advance payment: ${updateError.message}`
        );
      }
    }

    const balanceDuePaise = Math.max(
      0,
      workRequest.total_amount_paise - updatedAmountPaidPaise
    );

    return {
      status: "SUCCESS",
      paymentRef,
      token: issuedToken,
      requestStatus:
        workRequest.status === "DRAFT_AWAITING_ADVANCE"
          ? "PENDING"
          : workRequest.status,
      totalAmountPaise: workRequest.total_amount_paise,
      amountPaidPaise: updatedAmountPaidPaise,
      balanceDuePaise,
    };
  }

  const { error: balanceUpdateError } = await supabase
    .from("work_requests")
    .update({
      amount_paid_paise: updatedAmountPaidPaise,
    })
    .eq("id", workRequest.id);

  if (balanceUpdateError) {
    throw new Error(
      `Failed to update request paid amount: ${balanceUpdateError.message}`
    );
  }

  return {
    status: "SUCCESS",
    paymentRef,
    token: workRequest.token,
    requestStatus: workRequest.status,
    totalAmountPaise: workRequest.total_amount_paise,
    amountPaidPaise: updatedAmountPaidPaise,
    balanceDuePaise: Math.max(
      0,
      workRequest.total_amount_paise - updatedAmountPaidPaise
    ),
  };
}

export type SyncCashfreeAttemptsResult =
  | { found: false }
  | { found: true; status: string };

/**
 * Syncs per-attempt Cashfree history into `payments.metadata.attempts[]` without
 * marking an ACTIVE order row FAILED (allowing customers to retry on the same order_id).
 */
export async function syncCashfreeAttempts(params: {
  orderId: string;
  attempts?: CashfreeAttemptRecord[];
  latestStatusMetadata?: Record<string, unknown>;
}): Promise<SyncCashfreeAttemptsResult> {
  const { orderId, attempts, latestStatusMetadata } = params;
  const supabase = getSupabaseAdmin();

  const { data: payment, error: paymentFetchError } = await supabase
    .from("payments")
    .select("id, status, metadata")
    .eq("provider", "cashfree")
    .eq("provider_ref", orderId)
    .maybeSingle();

  if (paymentFetchError) {
    throw new Error(
      `Failed to load Cashfree payment record: ${paymentFetchError.message}`
    );
  }

  if (!payment) {
    return { found: false };
  }

  // If the order is already SUCCESS, only backfill attempts without overwriting top-level status metadata.
  const nextMetadata =
    payment.status === "SUCCESS"
      ? mergeMetadata(payment.metadata, undefined, attempts)
      : mergeMetadata(payment.metadata, latestStatusMetadata, attempts);

  const { error: updateError } = await supabase
    .from("payments")
    .update({
      metadata: nextMetadata,
    })
    .eq("id", payment.id);

  if (updateError) {
    throw new Error(
      `Failed to sync Cashfree payment attempts: ${updateError.message}`
    );
  }

  return {
    found: true,
    status: payment.status,
  };
}

export type FinalizeCashfreeResult =
  | { found: false }
  | { found: true; amountMismatch: true; expectedPaise: number; receivedPaise: number }
  | ({
      found: true;
      alreadyFinalized: boolean;
    } & CheckoutSuccessPayload)
  | {
      found: true;
      alreadyFinalized: boolean;
      status: "FAILED";
      paymentRef: string;
    };

/**
 * Idempotently transitions a Cashfree PENDING payment row to SUCCESS or FAILED
 * and updates the linked work_request exactly once, even under concurrent webhook/verify calls.
 */
export async function finalizeCashfreePayment(params: {
  orderId: string;
  outcome: "SUCCESS" | "FAILED";
  expectedAmountPaise?: number;
  providerMetadata?: Record<string, unknown>;
  attempts?: CashfreeAttemptRecord[];
}): Promise<FinalizeCashfreeResult> {
  const { orderId, outcome, expectedAmountPaise, providerMetadata, attempts } =
    params;
  const supabase = getSupabaseAdmin();

  const { data: payment, error: paymentFetchError } = await supabase
    .from("payments")
    .select("id, request_id, payment_type, amount_paise, status, metadata")
    .eq("provider", "cashfree")
    .eq("provider_ref", orderId)
    .maybeSingle();

  if (paymentFetchError) {
    throw new Error(
      `Failed to load Cashfree payment record: ${paymentFetchError.message}`
    );
  }

  if (!payment) {
    return { found: false };
  }

  if (
    outcome === "SUCCESS" &&
    expectedAmountPaise !== undefined &&
    expectedAmountPaise !== payment.amount_paise
  ) {
    return {
      found: true,
      amountMismatch: true,
      expectedPaise: payment.amount_paise,
      receivedPaise: expectedAmountPaise,
    };
  }

  const { data: workRequest, error: requestFetchError } = await supabase
    .from("work_requests")
    .select(
      "id, token, status, service_snapshot, total_amount_paise, amount_paid_paise"
    )
    .eq("id", payment.request_id)
    .maybeSingle();

  if (requestFetchError || !workRequest) {
    throw new Error(
      `Failed to load work request for payment ${orderId}: ${requestFetchError?.message ?? "not found"}`
    );
  }

  if (payment.status === "SUCCESS") {
    if (attempts && attempts.length > 0) {
      const enrichedMetadata = mergeMetadata(
        payment.metadata,
        undefined,
        attempts
      );
      await supabase
        .from("payments")
        .update({ metadata: enrichedMetadata })
        .eq("id", payment.id);
    }

    return {
      found: true,
      alreadyFinalized: true,
      status: "SUCCESS",
      paymentRef: orderId,
      token: workRequest.token,
      requestStatus: workRequest.status,
      totalAmountPaise: workRequest.total_amount_paise,
      amountPaidPaise: workRequest.amount_paid_paise,
      balanceDuePaise: Math.max(
        0,
        workRequest.total_amount_paise - workRequest.amount_paid_paise
      ),
    };
  }

  const mergedMetadata = mergeMetadata(
    payment.metadata,
    providerMetadata,
    attempts
  );

  if (outcome === "FAILED") {
    if (payment.status === "PENDING") {
      const { error: failUpdateError } = await supabase
        .from("payments")
        .update({
          status: "FAILED",
          metadata: mergedMetadata,
        })
        .eq("id", payment.id)
        .eq("status", "PENDING");

      if (failUpdateError) {
        throw new Error(
          `Failed to mark Cashfree payment FAILED: ${failUpdateError.message}`
        );
      }
    }

    return {
      found: true,
      alreadyFinalized: payment.status === "FAILED",
      status: "FAILED",
      paymentRef: orderId,
    };
  }

  // Atomically claim PENDING -> SUCCESS so concurrent webhook & verify never double-credit.
  // Also allow recovering a previously FAILED payment if Cashfree confirms PAID.
  const nowIso = new Date().toISOString();
  const { data: claimedPayment, error: claimError } = await supabase
    .from("payments")
    .update({
      status: "SUCCESS",
      completed_at: nowIso,
      metadata: mergedMetadata,
    })
    .eq("id", payment.id)
    .in("status", ["PENDING", "FAILED"])
    .select("id")
    .maybeSingle();

  if (claimError) {
    throw new Error(
      `Failed to claim Cashfree payment completion: ${claimError.message}`
    );
  }

  if (!claimedPayment) {
    const { data: latestRequest, error: reloadError } = await supabase
      .from("work_requests")
      .select(
        "id, token, status, service_snapshot, total_amount_paise, amount_paid_paise"
      )
      .eq("id", payment.request_id)
      .maybeSingle();

    if (reloadError || !latestRequest) {
      throw new Error(
        `Failed to reload work request after concurrent payment finalization.`
      );
    }

    return {
      found: true,
      alreadyFinalized: true,
      status: "SUCCESS",
      paymentRef: orderId,
      token: latestRequest.token,
      requestStatus: latestRequest.status,
      totalAmountPaise: latestRequest.total_amount_paise,
      amountPaidPaise: latestRequest.amount_paid_paise,
      balanceDuePaise: Math.max(
        0,
        latestRequest.total_amount_paise - latestRequest.amount_paid_paise
      ),
    };
  }

  const payload = await applySuccessfulWorkRequestPayment({
    workRequest,
    paymentType: payment.payment_type,
    amountPaise: payment.amount_paise,
    paymentRef: orderId,
  });

  return {
    found: true,
    alreadyFinalized: false,
    ...payload,
  };
}
