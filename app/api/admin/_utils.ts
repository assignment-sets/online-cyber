import { NextResponse } from "next/server";
import { z, ZodError, type ZodIssue } from "zod";
import { AuthError } from "@/lib/auth/session";
import {
  SERVICE_DSL_VERSION,
  ServiceConfigSchema,
  type PricingRuleDefinition,
  type ServiceFormEnvelope,
} from "@/lib/domain/service-schema";
import {
  toStoredServiceColumns,
  validateServiceDsl,
  type ServiceDslDiagnostic,
} from "@/lib/domain/service-dsl";
import { logger } from "@/lib/logger";

export type FieldErrors = Record<string, string[]>;

export const WORK_REQUEST_WITH_ASSIGNEE_SELECT =
  "*, assigned_staff:staff_users!work_requests_assigned_staff_id_fkey(id, username, role)";

export interface IdRouteContext {
  params: Promise<{ id: string }>;
}

/**
 * Error thrown when an incoming request payload or parameter is syntactically invalid.
 */
export class BadRequestError extends Error {
  public readonly fieldErrors?: FieldErrors;

  constructor(message: string, fieldErrors?: FieldErrors) {
    super(message);
    this.name = "BadRequestError";
    this.fieldErrors = fieldErrors;
  }
}

/**
 * Parses a JSON request body and throws `BadRequestError` on malformed JSON or non-object payloads.
 */
export async function parseJsonBody(request: Request): Promise<unknown> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new BadRequestError("Invalid JSON request body.");
  }

  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw new BadRequestError("Request body must be a JSON object.");
  }

  return body;
}

/**
 * Converts a `ZodError` into field-level error lists keyed by dot-joined field path.
 */
export function formatZodFieldErrors(error: ZodError): FieldErrors {
  const fieldErrors: FieldErrors = {};

  for (const issue of error.issues) {
    const key =
      issue.path.length > 0 ? issue.path.map(String).join(".") : "_root";
    if (!fieldErrors[key]) {
      fieldErrors[key] = [];
    }
    fieldErrors[key].push(issue.message);
  }

  return fieldErrors;
}

/**
 * Checks whether an error object from Supabase/PostgREST carries a specific Postgres error code.
 */
export function isPostgresErrorCode(
  error: { code?: string | null } | null | undefined,
  code: string
): boolean {
  return error?.code === code;
}

export const SERVICE_SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const GeoLocationSchema = z.object({
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  accuracy: z.number().finite().nonnegative().optional(),
});

export const ServiceSlugSchema = z
  .string()
  .trim()
  .min(1, "Slug is required.")
  .max(100, "Slug cannot exceed 100 characters.")
  .regex(
    SERVICE_SLUG_REGEX,
    "Slug must contain lowercase alphanumeric words separated by single hyphens."
  );

/**
 * Error thrown when a submitted Service Schema DSL fails syntax, structural, or semantic validation.
 */
export class ServiceDslValidationError extends BadRequestError {
  public readonly diagnostics: ServiceDslDiagnostic[];

  constructor(diagnostics: ServiceDslDiagnostic[]) {
    const first = diagnostics[0];
    const fieldErrors: FieldErrors = {};
    for (const d of diagnostics) {
      const key = d.path || "_root";
      if (!fieldErrors[key]) {
        fieldErrors[key] = [];
      }
      fieldErrors[key].push(d.message);
    }
    super(first?.message ?? "Invalid service DSL configuration.", fieldErrors);
    this.name = "ServiceDslValidationError";
    this.diagnostics = diagnostics;
  }
}

/**
 * Validates combined `formSchema` (legacy array or v1 envelope) and `pricingRules`,
 * or a unified `dsl` document, returning normalized database column payloads.
 */
export function validateServiceConfig(
  formSchema: unknown,
  pricingRules: unknown,
  dsl?: unknown
): {
  form_schema: ServiceFormEnvelope;
  pricing_rules: PricingRuleDefinition[];
} {
  if (dsl !== undefined) {
    const result = validateServiceDsl(dsl);
    if (!result.ok) {
      throw new ServiceDslValidationError(result.diagnostics);
    }
    const stored = toStoredServiceColumns(result.document);
    return {
      form_schema: stored.formSchema,
      pricing_rules: stored.pricingRules,
    };
  }

  const result = ServiceConfigSchema.safeParse({
    form_schema: formSchema,
    pricing_rules: pricingRules,
  });

  if (!result.success) {
    const mappedIssues: ZodIssue[] = result.error.issues.map((issue) => {
      const [head, ...rest] = issue.path;
      const mappedHead =
        head === "form_schema"
          ? "formSchema"
          : head === "pricing_rules"
            ? "pricingRules"
            : head;
      return {
        ...issue,
        path: mappedHead !== undefined ? [mappedHead, ...rest] : issue.path,
      };
    });
    throw new ZodError(mappedIssues);
  }

  const normalizedEnvelope: ServiceFormEnvelope = Array.isArray(
    result.data.form_schema
  )
    ? {
        version: SERVICE_DSL_VERSION,
        sections: [],
        fields: result.data.form_schema,
      }
    : result.data.form_schema;

  return {
    form_schema: normalizedEnvelope,
    pricing_rules: result.data.pricing_rules,
  };
}

/**
 * Centralized error handler for all `/api/admin/*` route handlers.
 */
export function handleAdminRouteError(err: unknown): NextResponse {
  if (err instanceof AuthError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }

  if (err instanceof ServiceDslValidationError) {
    return NextResponse.json(
      {
        error: err.message,
        ...(err.fieldErrors ? { fieldErrors: err.fieldErrors } : {}),
        diagnostics: err.diagnostics,
      },
      { status: 400 }
    );
  }

  if (err instanceof ZodError) {
    const fieldErrors = formatZodFieldErrors(err);
    const firstMessage = err.issues[0]?.message ?? "Validation failed.";
    return NextResponse.json(
      {
        error: firstMessage,
        fieldErrors,
        details: err.issues,
      },
      { status: 400 }
    );
  }

  if (err instanceof BadRequestError) {
    return NextResponse.json(
      {
        error: err.message,
        ...(err.fieldErrors ? { fieldErrors: err.fieldErrors } : {}),
      },
      { status: 400 }
    );
  }

  const message = err instanceof Error ? err.message : String(err);
  logger.error("Unhandled admin API route error", {
    error: message,
  });

  return NextResponse.json(
    { error: "Internal server error." },
    { status: 500 }
  );
}
