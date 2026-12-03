import { z, type ZodIssue } from "zod";
import {
  DSL_QUOTAS,
  FORM_FIELD_TYPES,
  FormFieldDefinitionSchema,
  PricingRuleDefinitionSchema,
  safeNormalizeStoredFormSchema,
  SectionDefinitionSchema,
  SERVICE_DSL_VERSION,
  validateServiceConfigSemantics,
  type FormFieldDefinition,
  type PricingRuleDefinition,
  type SectionDefinition,
  type ServiceFormEnvelope,
} from "./service-schema";

export const SERVICE_DSL_SCHEMA_URI = "/schemas/service-dsl-v1.json";

export type ServiceDslErrorCode =
  | "SYNTAX_ERROR"
  | "PAYLOAD_TOO_LARGE"
  | "UNSUPPORTED_VERSION"
  | "INVALID_FIELD_TYPE"
  | "UNKNOWN_PROPERTY"
  | "INVALID_VALUE"
  | "DUPLICATE_IDENTIFIER"
  | "RESERVED_KEY"
  | "UNKNOWN_REFERENCE"
  | "INCOMPATIBLE_TYPE"
  | "INVALID_BOUNDS"
  | "CIRCULAR_DEPENDENCY"
  | "UNSAFE_REGEX"
  | "QUOTA_EXCEEDED";

export interface ServiceDslDiagnostic {
  code: ServiceDslErrorCode;
  path: string;
  message: string;
  line?: number;
  column?: number;
}

export const ServiceDslDocumentSchema = z
  .object({
    $schema: z.string().trim().min(1).optional(),
    version: z.literal(SERVICE_DSL_VERSION),
    sections: z
      .array(SectionDefinitionSchema)
      .max(
        DSL_QUOTAS.MAX_SECTIONS,
        `Cannot exceed ${DSL_QUOTAS.MAX_SECTIONS} sections`
      )
      .default([]),
    fields: z
      .array(FormFieldDefinitionSchema)
      .max(
        DSL_QUOTAS.MAX_FIELDS,
        `Cannot exceed ${DSL_QUOTAS.MAX_FIELDS} fields`
      ),
    pricingRules: z
      .array(PricingRuleDefinitionSchema)
      .max(
        DSL_QUOTAS.MAX_PRICING_RULES,
        `Cannot exceed ${DSL_QUOTAS.MAX_PRICING_RULES} pricing rules`
      )
      .default([]),
  })
  .strict()
  .superRefine((doc, ctx) => {
    validateServiceConfigSemantics(
      {
        sections: doc.sections,
        fields: doc.fields,
        pricingRules: doc.pricingRules,
      },
      {
        sections: ["sections"],
        fields: ["fields"],
        pricingRules: ["pricingRules"],
      },
      ctx
    );
  });

export type ServiceDslDocument = z.infer<typeof ServiceDslDocumentSchema>;

export type ServiceDslValidationResult =
  | { ok: true; document: ServiceDslDocument; diagnostics: [] }
  | { ok: false; diagnostics: ServiceDslDiagnostic[] };

/**
 * Formats a Zod issue path into readable JSON path notation (e.g. `fields[2].type`).
 */
export function formatJsonPath(path: PropertyKey[]): string {
  if (path.length === 0) return "$";
  let out = "";
  for (const segment of path) {
    if (typeof segment === "number") {
      out += `[${segment}]`;
    } else {
      const str = String(segment);
      out += out.length === 0 ? str : `.${str}`;
    }
  }
  return out;
}

function getLineColumnFromOffset(
  text: string,
  offset: number
): { line: number; column: number } {
  const clamped = Math.max(0, Math.min(offset, text.length));
  let line = 1;
  let lastNewline = -1;
  for (let i = 0; i < clamped; i += 1) {
    if (text.charCodeAt(i) === 10) {
      line += 1;
      lastNewline = i;
    }
  }
  return { line, column: clamped - lastNewline };
}

function extractSyntaxErrorLocation(
  rawText: string,
  error: unknown
): { line: number; column: number; message: string } {
  const message =
    error instanceof Error ? error.message : "Invalid JSON syntax.";

  // V8 / Node format: "... at position 123 (line 5 column 12)" or "line 5 column 12"
  const lineColMatch = /line\s+(\d+)\s+column\s+(\d+)/i.exec(message);
  if (lineColMatch) {
    return {
      line: Number(lineColMatch[1]),
      column: Number(lineColMatch[2]),
      message,
    };
  }
  const posMatch = /position\s+(\d+)/i.exec(message);
  if (posMatch) {
    const loc = getLineColumnFromOffset(rawText, Number(posMatch[1]));
    return { ...loc, message };
  }
  return { line: 1, column: 1, message };
}

/**
 * Best-effort locator mapping a path like `fields[2].type` to a 1-indexed line/column in formatted JSON text.
 */
function locatePathInJsonText(
  rawText: string,
  path: PropertyKey[]
): { line: number; column: number } | undefined {
  if (path.length === 0) return { line: 1, column: 1 };

  let searchStart = 0;
  for (const segment of path) {
    if (typeof segment === "string") {
      const needle = `"${segment}"`;
      const idx = rawText.indexOf(needle, searchStart);
      if (idx === -1) break;
      searchStart = idx;
    } else if (typeof segment === "number") {
      // Advance through array elements starting from the next '['
      const openBracket = rawText.indexOf("[", searchStart);
      if (openBracket === -1) break;
      let depth = 0;
      let elementIdx = 0;
      let inString = false;
      let escaped = false;
      let foundOffset = -1;

      for (let i = openBracket + 1; i < rawText.length; i += 1) {
        const ch = rawText[i];
        if (inString) {
          if (escaped) {
            escaped = false;
          } else if (ch === "\\") {
            escaped = true;
          } else if (ch === '"') {
            inString = false;
          }
          continue;
        }
        if (ch === '"') {
          if (depth === 0 && elementIdx === segment && foundOffset === -1) {
            foundOffset = i;
            break;
          }
          inString = true;
          continue;
        }
        if (ch === "{" || ch === "[") {
          if (depth === 0 && elementIdx === segment && foundOffset === -1) {
            foundOffset = i;
            break;
          }
          depth += 1;
        } else if (ch === "}" || ch === "]") {
          if (depth === 0 && ch === "]") break;
          depth -= 1;
        } else if (ch === "," && depth === 0) {
          elementIdx += 1;
        }
      }

      if (foundOffset !== -1) {
        searchStart = foundOffset;
      }
    }
  }

  return getLineColumnFromOffset(rawText, searchStart);
}

function classifyZodIssue(
  issue: ZodIssue,
  rawParsed: unknown
): { code: ServiceDslErrorCode; message: string } {
  const path = issue.path;
  const last = path[path.length - 1];
  const msg = issue.message;

  if (path.length === 1 && path[0] === "version") {
    return {
      code: "UNSUPPORTED_VERSION",
      message: `Unsupported DSL version. Expected "${SERVICE_DSL_VERSION}".`,
    };
  }

  if (issue.code === "unrecognized_keys") {
    const keys = "keys" in issue && Array.isArray(issue.keys) ? issue.keys : [];
    return {
      code: "UNKNOWN_PROPERTY",
      message:
        keys.length > 0
          ? `Unknown property ${keys.map((k) => `"${k}"`).join(", ")} is not allowed here.`
          : msg,
    };
  }

  if (
    issue.code === "invalid_union" &&
    path[0] === "fields" &&
    typeof path[1] === "number"
  ) {
    const fieldsArr =
      rawParsed &&
      typeof rawParsed === "object" &&
      "fields" in rawParsed &&
      Array.isArray((rawParsed as { fields: unknown }).fields)
        ? (rawParsed as { fields: unknown[] }).fields
        : null;
    const item = fieldsArr?.[path[1]];
    const rawType =
      item && typeof item === "object" && "type" in item
        ? (item as { type: unknown }).type
        : undefined;
    if (
      typeof rawType !== "string" ||
      !(FORM_FIELD_TYPES as readonly string[]).includes(rawType)
    ) {
      return {
        code: "INVALID_FIELD_TYPE",
        message: `Unsupported field type ${JSON.stringify(rawType)}. Allowed types: ${FORM_FIELD_TYPES.join(", ")}.`,
      };
    }
  }

  if (
    last === "type" &&
    path[0] === "fields" &&
    typeof path[1] === "number"
  ) {
    return {
      code: "INVALID_FIELD_TYPE",
      message: `${msg}. Allowed types: ${FORM_FIELD_TYPES.join(", ")}.`,
    };
  }

  if (/Duplicate/i.test(msg)) {
    return { code: "DUPLICATE_IDENTIFIER", message: msg };
  }
  if (/reserved/i.test(msg)) {
    return { code: "RESERVED_KEY", message: msg };
  }
  if (/Circular visibility dependency/i.test(msg)) {
    return { code: "CIRCULAR_DEPENDENCY", message: msg };
  }
  if (/unknown field|unknown sectionId|does not exist/i.test(msg)) {
    return { code: "UNKNOWN_REFERENCE", message: msg };
  }
  if (/not compatible|requires .* field|cannot be referenced/i.test(msg)) {
    return { code: "INCOMPATIBLE_TYPE", message: msg };
  }
  if (/must be greater than|must be less than|must be on or after|cannot exceed the number/i.test(msg)) {
    return { code: "INVALID_BOUNDS", message: msg };
  }
  if (/backtracking|regular expression/i.test(msg)) {
    return { code: "UNSAFE_REGEX", message: msg };
  }
  if (/Cannot exceed \d+/i.test(msg)) {
    return { code: "QUOTA_EXCEEDED", message: msg };
  }

  return { code: "INVALID_VALUE", message: msg };
}

/**
 * 3-stage validator for the Service Schema DSL (Syntax -> Strict Structure -> Semantic Integrity).
 */
export function validateServiceDsl(
  input: string | unknown
): ServiceDslValidationResult {
  let rawText: string | null = null;
  let parsed: unknown = input;

  // Stage 1: Syntax & size check (when given raw JSON text)
  if (typeof input === "string") {
    rawText = input;
    const byteLength = new TextEncoder().encode(input).length;
    if (byteLength > DSL_QUOTAS.MAX_RAW_JSON_BYTES) {
      return {
        ok: false,
        diagnostics: [
          {
            code: "PAYLOAD_TOO_LARGE",
            path: "$",
            message: `DSL JSON exceeds maximum size of ${DSL_QUOTAS.MAX_RAW_JSON_BYTES} bytes (100 KB).`,
            line: 1,
            column: 1,
          },
        ],
      };
    }

    try {
      parsed = JSON.parse(input);
    } catch (error) {
      const loc = extractSyntaxErrorLocation(input, error);
      return {
        ok: false,
        diagnostics: [
          {
            code: "SYNTAX_ERROR",
            path: "$",
            message: loc.message,
            line: loc.line,
            column: loc.column,
          },
        ],
      };
    }
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      diagnostics: [
        {
          code: "INVALID_VALUE",
          path: "$",
          message: "Service DSL root must be a JSON object.",
          ...(rawText ? { line: 1, column: 1 } : {}),
        },
      ],
    };
  }

  // Stage 2 & 3: Strict Structural + Semantic Validation
  const result = ServiceDslDocumentSchema.safeParse(parsed);
  if (result.success) {
    return { ok: true, document: result.data, diagnostics: [] };
  }

  const diagnostics: ServiceDslDiagnostic[] = result.error.issues.map(
    (issue) => {
      const classified = classifyZodIssue(issue, parsed);
      const loc = rawText ? locatePathInJsonText(rawText, issue.path) : undefined;
      return {
        code: classified.code,
        path: formatJsonPath(issue.path),
        message: classified.message,
        ...(loc ? { line: loc.line, column: loc.column } : {}),
      };
    }
  );

  return { ok: false, diagnostics };
}

/**
 * Formats a canonical ServiceDslDocument into deterministic, readable 2-space JSON.
 */
export function formatServiceDslJson(doc: ServiceDslDocument): string {
  const ordered: Record<string, unknown> = {};
  if (doc.$schema) {
    ordered.$schema = doc.$schema;
  }
  ordered.version = doc.version;
  ordered.sections = doc.sections;
  ordered.fields = doc.fields;
  ordered.pricingRules = doc.pricingRules;
  return JSON.stringify(ordered, null, 2);
}

/**
 * Converts a canonical ServiceDslDocument into the two database JSONB columns (`form_schema`, `pricing_rules`).
 */
export function toStoredServiceColumns(doc: ServiceDslDocument): {
  formSchema: ServiceFormEnvelope;
  pricingRules: PricingRuleDefinition[];
} {
  return {
    formSchema: {
      version: SERVICE_DSL_VERSION,
      sections: doc.sections,
      fields: doc.fields,
    },
    pricingRules: doc.pricingRules,
  };
}

/**
 * Hydrates a canonical ServiceDslDocument from stored database columns (`form_schema`, `pricing_rules`).
 */
export function fromStoredServiceColumns(
  formSchemaRaw: unknown,
  pricingRulesRaw: unknown
): ServiceDslDocument {
  const normalized = safeNormalizeStoredFormSchema(formSchemaRaw);
  const pricingRules: PricingRuleDefinition[] = [];
  if (Array.isArray(pricingRulesRaw)) {
    for (const item of pricingRulesRaw) {
      const parsed = PricingRuleDefinitionSchema.safeParse(item);
      if (parsed.success) pricingRules.push(parsed.data);
    }
  }
  return {
    version: SERVICE_DSL_VERSION,
    sections: normalized.sections as SectionDefinition[],
    fields: normalized.fields as FormFieldDefinition[],
    pricingRules,
  };
}

/**
 * Generates a JSON Schema Draft 2020-12 document for IDE / CodeMirror autocomplete.
 */
export function buildServiceDslJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(ServiceDslDocumentSchema, {
    unrepresentable: "any",
  }) as Record<string, unknown>;
}
