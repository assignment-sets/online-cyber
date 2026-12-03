import { connection, NextResponse } from "next/server";
import { requireStaff } from "@/lib/auth/session";
import { getSupabaseAdmin } from "@/lib/db/supabase-admin";
import { reconcilePendingCashfreePayments } from "@/lib/payments";
import { createPresignedDownloadUrl } from "@/lib/storage/r2";
import {
  BadRequestError,
  WORK_REQUEST_WITH_ASSIGNEE_SELECT,
  handleAdminRouteError,
  isPostgresErrorCode,
  type IdRouteContext,
} from "../../_utils";

/**
 * GET /api/admin/requests/[id]
 * Fetches a single work request with presigned download URLs for input/output files and payments.
 */
export async function GET(
  _request: Request,
  context: IdRouteContext
): Promise<NextResponse> {
  try {
    await connection();
    await requireStaff();

    const { id } = await context.params;
    const requestId = id.trim();
    if (!requestId) {
      throw new BadRequestError("Request ID is required.");
    }

    const supabase = getSupabaseAdmin();
    const { data: workRequest, error: requestError } = await supabase
      .from("work_requests")
      .select(WORK_REQUEST_WITH_ASSIGNEE_SELECT)
      .eq("id", requestId)
      .maybeSingle();

    if (requestError) {
      if (isPostgresErrorCode(requestError, "22P02")) {
        throw new BadRequestError("Invalid request ID format.");
      }
      throw new Error(`Failed to fetch work request: ${requestError.message}`);
    }

    if (!workRequest) {
      return NextResponse.json(
        { error: "Work request not found." },
        { status: 404 }
      );
    }

    const [filesResult, paymentsResult] = await Promise.all([
      supabase
        .from("request_files")
        .select("*")
        .eq("request_id", requestId)
        .order("created_at", { ascending: true }),
      supabase
        .from("payments")
        .select("*")
        .eq("request_id", requestId)
        .order("created_at", { ascending: false }),
    ]);

    if (filesResult.error) {
      throw new Error(
        `Failed to fetch request files: ${filesResult.error.message}`
      );
    }
    if (paymentsResult.error) {
      throw new Error(
        `Failed to fetch request payments: ${paymentsResult.error.message}`
      );
    }

    let currentWorkRequest = workRequest;
    let currentPayments = paymentsResult.data ?? [];

    const reconciled = await reconcilePendingCashfreePayments(currentPayments);
    if (reconciled) {
      const [refreshedRequestResult, refreshedPaymentsResult] =
        await Promise.all([
          supabase
            .from("work_requests")
            .select(WORK_REQUEST_WITH_ASSIGNEE_SELECT)
            .eq("id", requestId)
            .maybeSingle(),
          supabase
            .from("payments")
            .select("*")
            .eq("request_id", requestId)
            .order("created_at", { ascending: false }),
        ]);

      if (refreshedRequestResult.data) {
        currentWorkRequest = refreshedRequestResult.data;
      }
      if (refreshedPaymentsResult.data) {
        currentPayments = refreshedPaymentsResult.data;
      }
    }

    const files = filesResult.data ?? [];
    const filesPurged = currentWorkRequest.files_purged_at !== null;

    const filesWithUrls = await Promise.all(
      files.map(async (file) => ({
        ...file,
        downloadUrl: filesPurged
          ? null
          : await createPresignedDownloadUrl({
              storageKey: file.storage_key,
              downloadFilename: file.original_filename,
            }),
      }))
    );

    const inputFiles = filesWithUrls.filter(
      (file) => file.direction === "input"
    );
    const outputFiles = filesWithUrls.filter(
      (file) => file.direction === "output"
    );

    return NextResponse.json(
      {
        request: currentWorkRequest,
        inputFiles,
        outputFiles,
        payments: currentPayments,
      },
      { status: 200 }
    );
  } catch (err) {
    return handleAdminRouteError(err);
  }
}
