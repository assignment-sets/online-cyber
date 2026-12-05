import { z } from "zod";
import {
  ALLOWED_OPERATORS_BY_FIELD_TYPE,
  collectLeafConditions,
  detectVisibilityCycles,
  getVisibilityDepth,
  isValidIsoCalendarDate,
  MAX_VISIBILITY_DEPTH,
  resolveDateToken,
  VisibilityConditionSchema,
  type VisibilityCondition,
} from "./visibility";

/**
 * Threshold in paise at or above which a 50% advance payment is required (₹500.00).
 */
export const ADVANCE_THRESHOLD_PAISE = 50000;

/**
 * Maximum number of services shown under Featured Services on the landing page.
 */
export const MAX_FEATURED_SERVICES = 6;

export const SERVICE_DSL_VERSION = "1.0" as const;

export const DSL_QUOTAS = {
  MAX_RAW_JSON_BYTES: 100 * 1024,
  MAX_SECTIONS: 20,
  MAX_FIELDS: 100,
  MAX_OPTIONS_PER_FIELD: 100,
  MAX_PRICING_RULES: 50,
  MAX_PATTERN_LENGTH: 256,
  MAX_FILE_SIZE_BYTES: 50 * 1024 * 1024,
  MAX_FILES_PER_FIELD: 50,
} as const;

export const RESERVED_FIELD_KEYS = new Set([
  "customerPhone",
  "customerEmail",
  "customerNote",
  "formData",
  "files",
  "serviceId",
  "token",
]);

const inrFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Formats an integer paise amount as an INR currency string (e.g. 50000 -> "₹500.00").
 */
export function formatPaiseToInr(paise: number): string {
  if (!Number.isFinite(paise)) {
    throw new RangeError("Amount in paise must be a finite number");
  }
  return inrFormatter.format(paise / 100);
}

export const FORM_FIELD_TYPES = [
  "text",
  "textarea",
  "number",
  "select",
  "checkbox",
  "file",
  "email",
  "phone",
  "date",
  "radio",
  "multiselect",
  "url",
  "info",
] as const;

export const FormFieldTypeSchema = z.enum(FORM_FIELD_TYPES);
export type FormFieldType = z.infer<typeof FormFieldTypeSchema>;

export const FIELD_KEY_REGEX = /^[a-z][a-z0-9_]*$/;
export const IDENTIFIER_ID_REGEX = /^[a-z][a-z0-9_-]*$/;

const DateBoundSchema = z
  .string()
  .trim()
  .refine(
    (val) => val === "today" || isValidIsoCalendarDate(val),
    'Date bound must be a valid "YYYY-MM-DD" calendar date or "today"'
  );

const IsoDateValueSchema = z
  .string()
  .trim()
  .refine(
    (val) => isValidIsoCalendarDate(val),
    'Date must be a valid "YYYY-MM-DD" calendar date'
  );

/**
 * Heuristic safety check rejecting invalid regex syntax or catastrophic nested-quantifier ReDoS patterns.
 */
export function isSafeRegexPattern(pattern: string): {
  ok: boolean;
  reason?: string;
} {
  if (pattern.length > DSL_QUOTAS.MAX_PATTERN_LENGTH) {
    return {
      ok: false,
      reason: `Pattern exceeds maximum length of ${DSL_QUOTAS.MAX_PATTERN_LENGTH} characters`,
    };
  }
  try {
    new RegExp(pattern);
  } catch {
    return { ok: false, reason: "Pattern is not a valid regular expression" };
  }
  // Detect nested quantifiers like (a+)+, (.*)+, ([a-z]+)*, (a{1,5})+
  const nestedQuantifierRegex = /\((?:[^()\\]|\\.)*[+*?}\]]\s*\)[+*{]/;
  if (nestedQuantifierRegex.test(pattern)) {
    return {
      ok: false,
      reason:
        "Pattern contains nested quantifiers that may cause catastrophic backtracking",
    };
  }
  return { ok: true };
}

export const SectionDefinitionSchema = z
  .object({
    id: z
      .string()
      .trim()
      .max(64, "Section id cannot exceed 64 characters")
      .regex(
        IDENTIFIER_ID_REGEX,
        "Section id must start with a lowercase letter and contain only lowercase letters, numbers, underscores, and hyphens"
      ),
    title: z
      .string()
      .trim()
      .min(1, "Section title is required")
      .max(120, "Section title cannot exceed 120 characters"),
    description: z
      .string()
      .trim()
      .max(500, "Section description cannot exceed 500 characters")
      .optional(),
    collapsible: z.boolean().optional(),
    defaultCollapsed: z.boolean().optional(),
  })
  .strict()
  .superRefine((section, ctx) => {
    if (section.defaultCollapsed === true && section.collapsible !== true) {
      ctx.addIssue({
        code: "custom",
        path: ["defaultCollapsed"],
        message: "defaultCollapsed can only be true when collapsible is true",
      });
    }
  });

export type SectionDefinition = z.infer<typeof SectionDefinitionSchema>;

const FieldWidthSchema = z.enum(["full", "half"]);
export type FieldWidth = z.infer<typeof FieldWidthSchema>;

const BaseKeySchema = z
  .string()
  .trim()
  .max(64, "Field key cannot exceed 64 characters")
  .regex(
    FIELD_KEY_REGEX,
    "Field key must start with a lowercase letter and contain only lowercase letters, numbers, and underscores"
  );

const CommonInputBase = {
  key: BaseKeySchema,
  label: z
    .string()
    .trim()
    .min(1, "Field label is required")
    .max(160, "Field label cannot exceed 160 characters"),
  required: z.boolean(),
  sectionId: z.string().trim().min(1).optional(),
  width: FieldWidthSchema.optional(),
  helpText: z
    .string()
    .max(500, "helpText cannot exceed 500 characters")
    .optional(),
  visibleWhen: VisibilityConditionSchema.optional(),
};

const PlaceholderField = {
  placeholder: z
    .string()
    .max(200, "placeholder cannot exceed 200 characters")
    .optional(),
};

const OptionsArraySchema = z
  .array(z.string().trim().min(1, "Option cannot be empty"))
  .min(1, "Must define at least one option")
  .max(
    DSL_QUOTAS.MAX_OPTIONS_PER_FIELD,
    `Cannot exceed ${DSL_QUOTAS.MAX_OPTIONS_PER_FIELD} options`
  );

const TextFieldSchema = z
  .object({
    ...CommonInputBase,
    ...PlaceholderField,
    type: z.literal("text"),
    minLength: z.number().int().nonnegative().optional(),
    maxLength: z.number().int().positive().optional(),
    // Legacy aliases accepted for backward compatibility
    min: z.number().finite().nonnegative().optional(),
    max: z.number().finite().positive().optional(),
    pattern: z.string().min(1).max(DSL_QUOTAS.MAX_PATTERN_LENGTH).optional(),
    patternMessage: z.string().trim().min(1).max(200).optional(),
    transform: z.enum(["trim", "uppercase", "lowercase"]).optional(),
    defaultValue: z.string().optional(),
  })
  .strict();

const TextareaFieldSchema = z
  .object({
    ...CommonInputBase,
    ...PlaceholderField,
    type: z.literal("textarea"),
    minLength: z.number().int().nonnegative().optional(),
    maxLength: z.number().int().positive().optional(),
    min: z.number().finite().nonnegative().optional(),
    max: z.number().finite().positive().optional(),
    rows: z.number().int().min(2).max(12).optional(),
    defaultValue: z.string().optional(),
  })
  .strict();

const NumberFieldSchema = z
  .object({
    ...CommonInputBase,
    ...PlaceholderField,
    type: z.literal("number"),
    min: z.number().finite("min must be a finite number").optional(),
    max: z.number().finite("max must be a finite number").optional(),
    step: z.number().finite().positive("step must be positive").optional(),
    integerOnly: z.boolean().optional(),
    defaultValue: z.number().finite().optional(),
  })
  .strict();

const SelectFieldSchema = z
  .object({
    ...CommonInputBase,
    ...PlaceholderField,
    type: z.literal("select"),
    options: OptionsArraySchema,
    defaultValue: z.string().optional(),
  })
  .strict();

const CheckboxFieldSchema = z
  .object({
    ...CommonInputBase,
    type: z.literal("checkbox"),
    defaultValue: z.boolean().optional(),
  })
  .strict();

const FileFieldSchema = z
  .object({
    ...CommonInputBase,
    type: z.literal("file"),
    allowedMimeTypes: z
      .array(
        z
          .string()
          .trim()
          .min(1, "MIME type cannot be empty")
          .transform((value) => value.toLowerCase())
      )
      .min(1, "File fields must define at least one allowed MIME type"),
    maxFileSizeBytes: z
      .number()
      .int("maxFileSizeBytes must be an integer")
      .positive("maxFileSizeBytes must be positive")
      .max(
        DSL_QUOTAS.MAX_FILE_SIZE_BYTES,
        `maxFileSizeBytes cannot exceed ${DSL_QUOTAS.MAX_FILE_SIZE_BYTES} bytes (50 MB)`
      ),
    minFiles: z.number().int().nonnegative().optional(),
    maxFiles: z
      .number()
      .int("maxFiles must be an integer")
      .positive("maxFiles must be positive")
      .max(
        DSL_QUOTAS.MAX_FILES_PER_FIELD,
        `maxFiles cannot exceed ${DSL_QUOTAS.MAX_FILES_PER_FIELD}`
      ),
  })
  .strict();

const EmailFieldSchema = z
  .object({
    ...CommonInputBase,
    ...PlaceholderField,
    type: z.literal("email"),
    defaultValue: z.string().trim().email("defaultValue must be a valid email").optional(),
  })
  .strict();

const PhoneFieldSchema = z
  .object({
    ...CommonInputBase,
    ...PlaceholderField,
    type: z.literal("phone"),
    format: z.enum(["any", "in_mobile"]).optional(),
    defaultValue: z.string().optional(),
  })
  .strict();

const DateFieldSchema = z
  .object({
    ...CommonInputBase,
    ...PlaceholderField,
    type: z.literal("date"),
    minDate: DateBoundSchema.optional(),
    maxDate: DateBoundSchema.optional(),
    defaultValue: IsoDateValueSchema.optional(),
  })
  .strict();

const RadioFieldSchema = z
  .object({
    ...CommonInputBase,
    type: z.literal("radio"),
    options: OptionsArraySchema,
    layout: z.enum(["vertical", "horizontal"]).optional(),
    defaultValue: z.string().optional(),
  })
  .strict();

const MultiselectFieldSchema = z
  .object({
    ...CommonInputBase,
    type: z.literal("multiselect"),
    options: OptionsArraySchema,
    minSelected: z.number().int().nonnegative().optional(),
    maxSelected: z.number().int().positive().optional(),
    defaultValue: z.array(z.string()).optional(),
  })
  .strict();

const UrlFieldSchema = z
  .object({
    ...CommonInputBase,
    ...PlaceholderField,
    type: z.literal("url"),
    allowedProtocols: z
      .array(z.enum(["https", "http"]))
      .min(1, "allowedProtocols must include at least one protocol")
      .optional(),
    defaultValue: z.string().url("defaultValue must be a valid URL").optional(),
  })
  .strict();

const InfoFieldSchema = z
  .object({
    key: BaseKeySchema,
    type: z.literal("info"),
    title: z
      .string()
      .trim()
      .min(1, "Info block title is required")
      .max(160, "Info block title cannot exceed 160 characters"),
    body: z
      .string()
      .trim()
      .min(1, "Info block body is required")
      .max(1000, "Info block body cannot exceed 1000 characters"),
    tone: z.enum(["info", "warning", "note"]).optional(),
    sectionId: z.string().trim().min(1).optional(),
    width: FieldWidthSchema.optional(),
    visibleWhen: VisibilityConditionSchema.optional(),
  })
  .strict();

export const FormFieldDefinitionSchema = z
  .discriminatedUnion("type", [
    TextFieldSchema,
    TextareaFieldSchema,
    NumberFieldSchema,
    SelectFieldSchema,
    CheckboxFieldSchema,
    FileFieldSchema,
    EmailFieldSchema,
    PhoneFieldSchema,
    DateFieldSchema,
    RadioFieldSchema,
    MultiselectFieldSchema,
    UrlFieldSchema,
    InfoFieldSchema,
  ])
  .superRefine((field, ctx) => {
    if (RESERVED_FIELD_KEYS.has(field.key)) {
      ctx.addIssue({
        code: "custom",
        path: ["key"],
        message: `Field key "${field.key}" is reserved`,
      });
    }

    if (field.type === "text" || field.type === "textarea") {
      const minLen = field.minLength ?? field.min;
      const maxLen = field.maxLength ?? field.max;
      if (minLen !== undefined && maxLen !== undefined && minLen > maxLen) {
        ctx.addIssue({
          code: "custom",
          path: [field.maxLength !== undefined ? "maxLength" : "max"],
          message: "maxLength must be greater than or equal to minLength",
        });
      }
    }

    if (field.type === "text" && field.pattern !== undefined) {
      const safety = isSafeRegexPattern(field.pattern);
      if (!safety.ok) {
        ctx.addIssue({
          code: "custom",
          path: ["pattern"],
          message: safety.reason ?? "Invalid pattern",
        });
      }
    }

    if (field.type === "number") {
      if (
        field.min !== undefined &&
        field.max !== undefined &&
        field.min > field.max
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["max"],
          message: "max must be greater than or equal to min",
        });
      }
      if (field.defaultValue !== undefined) {
        if (field.integerOnly && !Number.isInteger(field.defaultValue)) {
          ctx.addIssue({
            code: "custom",
            path: ["defaultValue"],
            message: "defaultValue must be an integer when integerOnly is true",
          });
        }
        if (field.min !== undefined && field.defaultValue < field.min) {
          ctx.addIssue({
            code: "custom",
            path: ["defaultValue"],
            message: `defaultValue must be at least ${field.min}`,
          });
        }
        if (field.max !== undefined && field.defaultValue > field.max) {
          ctx.addIssue({
            code: "custom",
            path: ["defaultValue"],
            message: `defaultValue must be at most ${field.max}`,
          });
        }
      }
    }

    if (
      field.type === "select" ||
      field.type === "radio" ||
      field.type === "multiselect"
    ) {
      if (new Set(field.options).size !== field.options.length) {
        ctx.addIssue({
          code: "custom",
          path: ["options"],
          message: "Field options must be unique",
        });
      }
    }

    if (field.type === "select" || field.type === "radio") {
      if (
        field.defaultValue !== undefined &&
        !field.options.includes(field.defaultValue)
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["defaultValue"],
          message: `defaultValue "${field.defaultValue}" must be one of the defined options`,
        });
      }
    }

    if (field.type === "multiselect") {
      if (
        field.minSelected !== undefined &&
        field.maxSelected !== undefined &&
        field.minSelected > field.maxSelected
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["maxSelected"],
          message: "maxSelected must be greater than or equal to minSelected",
        });
      }
      if (
        field.minSelected !== undefined &&
        field.minSelected > field.options.length
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["minSelected"],
          message: "minSelected cannot exceed the number of options",
        });
      }
      if (field.defaultValue !== undefined) {
        const optionSet = new Set(field.options);
        for (const item of field.defaultValue) {
          if (!optionSet.has(item)) {
            ctx.addIssue({
              code: "custom",
              path: ["defaultValue"],
              message: `defaultValue item "${item}" must be one of the defined options`,
            });
          }
        }
      }
    }

    if (field.type === "file") {
      if (field.minFiles !== undefined && field.minFiles > field.maxFiles) {
        ctx.addIssue({
          code: "custom",
          path: ["minFiles"],
          message: "minFiles must be less than or equal to maxFiles",
        });
      }
    }

    if (field.type === "date") {
      if (
        field.minDate &&
        field.maxDate &&
        field.minDate !== "today" &&
        field.maxDate !== "today" &&
        field.minDate > field.maxDate
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["maxDate"],
          message: "maxDate must be on or after minDate",
        });
      }
    }

    if (field.visibleWhen) {
      if (getVisibilityDepth(field.visibleWhen) > MAX_VISIBILITY_DEPTH) {
        ctx.addIssue({
          code: "custom",
          path: ["visibleWhen"],
          message: `visibleWhen nesting depth cannot exceed ${MAX_VISIBILITY_DEPTH}`,
        });
      }
    }
  });

export type FormFieldDefinition = z.infer<typeof FormFieldDefinitionSchema>;
export type InputFormFieldDefinition = Exclude<
  FormFieldDefinition,
  { type: "info" }
>;

const RuleIdSchema = z
  .string()
  .trim()
  .min(1, "Pricing rule id is required")
  .max(64, "Pricing rule id cannot exceed 64 characters")
  .regex(
    IDENTIFIER_ID_REGEX,
    "Pricing rule id must start with a lowercase letter and contain only lowercase letters, numbers, underscores, and hyphens"
  );

const PerUnitPricingRuleSchema = z
  .object({
    id: RuleIdSchema,
    label: z.string().trim().min(1, "Pricing rule label is required"),
    type: z.literal("per_unit"),
    fieldKey: z.string().trim().min(1, "fieldKey is required"),
    unitPricePaise: z
      .number()
      .int("unitPricePaise must be an integer")
      .nonnegative("unitPricePaise cannot be negative"),
  })
  .strict();

const OptionSurchargePricingRuleSchema = z
  .object({
    id: RuleIdSchema,
    label: z.string().trim().min(1, "Pricing rule label is required"),
    type: z.literal("option_surcharge"),
    fieldKey: z.string().trim().min(1, "fieldKey is required"),
    optionSurchargesPaise: z.record(
      z.string().min(1),
      z
        .number()
        .int("Option surcharge must be an integer")
        .nonnegative("Option surcharge cannot be negative")
    ),
  })
  .strict();

const BooleanSurchargePricingRuleSchema = z
  .object({
    id: RuleIdSchema,
    label: z.string().trim().min(1, "Pricing rule label is required"),
    type: z.literal("boolean_surcharge"),
    fieldKey: z.string().trim().min(1, "fieldKey is required"),
    surchargePaise: z
      .number()
      .int("surchargePaise must be an integer")
      .nonnegative("surchargePaise cannot be negative"),
  })
  .strict();

const PerFilePricingRuleSchema = z
  .object({
    id: RuleIdSchema,
    label: z.string().trim().min(1, "Pricing rule label is required"),
    type: z.literal("per_file"),
    fieldKey: z.string().trim().min(1, "fieldKey is required"),
    unitPricePaise: z
      .number()
      .int("unitPricePaise must be an integer")
      .nonnegative("unitPricePaise cannot be negative"),
  })
  .strict();

export const PricingRuleDefinitionSchema = z.discriminatedUnion("type", [
  PerUnitPricingRuleSchema,
  OptionSurchargePricingRuleSchema,
  BooleanSurchargePricingRuleSchema,
  PerFilePricingRuleSchema,
]);

export type PricingRuleDefinition = z.infer<typeof PricingRuleDefinitionSchema>;

export const EXPECTED_FIELD_TYPES_BY_RULE: Record<
  PricingRuleDefinition["type"],
  readonly FormFieldType[]
> = {
  per_unit: ["number"],
  option_surcharge: ["select", "radio", "multiselect"],
  boolean_surcharge: ["checkbox"],
  per_file: ["file"],
};

export const ServiceFormEnvelopeSchema = z
  .object({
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
  })
  .strict();

export type ServiceFormEnvelope = z.infer<typeof ServiceFormEnvelopeSchema>;

/**
 * Normalizes `services.form_schema` from either legacy array format (`FormFieldDefinition[]`)
 * or v1 envelope format (`{ version: "1.0", sections, fields }`) into a canonical envelope.
 */
export function normalizeStoredFormSchema(raw: unknown): ServiceFormEnvelope {
  if (Array.isArray(raw)) {
    const fields = z.array(FormFieldDefinitionSchema).parse(raw);
    return {
      version: SERVICE_DSL_VERSION,
      sections: [],
      fields,
    };
  }
  if (raw && typeof raw === "object") {
    return ServiceFormEnvelopeSchema.parse(raw);
  }
  return {
    version: SERVICE_DSL_VERSION,
    sections: [],
    fields: [],
  };
}

/**
 * Non-throwing variant of `normalizeStoredFormSchema` for UI display / safe parsing.
 */
export function safeNormalizeStoredFormSchema(raw: unknown): ServiceFormEnvelope {
  const result = z
    .union([
      z.array(FormFieldDefinitionSchema).transform((fields) => ({
        version: SERVICE_DSL_VERSION,
        sections: [] as SectionDefinition[],
        fields,
      })),
      ServiceFormEnvelopeSchema,
    ])
    .safeParse(raw);

  if (result.success) {
    return result.data;
  }

  // Fallback: extract valid items if possible
  if (Array.isArray(raw)) {
    const validFields: FormFieldDefinition[] = [];
    for (const item of raw) {
      const parsed = FormFieldDefinitionSchema.safeParse(item);
      if (parsed.success) validFields.push(parsed.data);
    }
    return { version: SERVICE_DSL_VERSION, sections: [], fields: validFields };
  }

  return { version: SERVICE_DSL_VERSION, sections: [], fields: [] };
}

/**
 * Runs semantic & referential integrity checks across sections, fields, visibleWhen, and pricingRules.
 */
export function validateServiceConfigSemantics(
  params: {
    sections: SectionDefinition[];
    fields: FormFieldDefinition[];
    pricingRules: PricingRuleDefinition[];
  },
  pathPrefix: {
    sections: (string | number)[];
    fields: (string | number)[];
    pricingRules: (string | number)[];
  },
  ctx: z.RefinementCtx
): void {
  const sectionIds = new Set<string>();
  params.sections.forEach((section, index) => {
    if (sectionIds.has(section.id)) {
      ctx.addIssue({
        code: "custom",
        path: [...pathPrefix.sections, index, "id"],
        message: `Duplicate section id "${section.id}"`,
      });
    } else {
      sectionIds.add(section.id);
    }
  });

  const fieldMap = new Map<string, FormFieldDefinition>();
  const fieldIndexMap = new Map<string, number>();

  params.fields.forEach((field, index) => {
    if (fieldMap.has(field.key)) {
      ctx.addIssue({
        code: "custom",
        path: [...pathPrefix.fields, index, "key"],
        message: `Duplicate field key "${field.key}"`,
      });
      return;
    }
    fieldMap.set(field.key, field);
    fieldIndexMap.set(field.key, index);

    if (field.sectionId !== undefined && !sectionIds.has(field.sectionId)) {
      ctx.addIssue({
        code: "custom",
        path: [...pathPrefix.fields, index, "sectionId"],
        message: `Field "${field.key}" references unknown sectionId "${field.sectionId}"`,
      });
    }
  });

  // Validate visibleWhen leaf references and operator compatibility
  params.fields.forEach((field, index) => {
    if (!field.visibleWhen) return;
    const leaves = collectLeafConditions(field.visibleWhen);
    for (const leaf of leaves) {
      if (leaf.field === field.key) {
        ctx.addIssue({
          code: "custom",
          path: [...pathPrefix.fields, index, "visibleWhen"],
          message: `Field "${field.key}" cannot reference itself in visibleWhen`,
        });
        continue;
      }
      const target = fieldMap.get(leaf.field);
      if (!target) {
        ctx.addIssue({
          code: "custom",
          path: [...pathPrefix.fields, index, "visibleWhen"],
          message: `visibleWhen references unknown field "${leaf.field}"`,
        });
        continue;
      }
      const allowedOps = ALLOWED_OPERATORS_BY_FIELD_TYPE[target.type] ?? [];
      if (allowedOps.length === 0) {
        ctx.addIssue({
          code: "custom",
          path: [...pathPrefix.fields, index, "visibleWhen"],
          message: `Field "${leaf.field}" of type "${target.type}" cannot be referenced in visibleWhen`,
        });
        continue;
      }
      if (!allowedOps.includes(leaf.operator)) {
        ctx.addIssue({
          code: "custom",
          path: [...pathPrefix.fields, index, "visibleWhen"],
          message: `Operator "${leaf.operator}" is not compatible with "${target.type}" field "${leaf.field}"`,
        });
        continue;
      }

      if (leaf.operator === "is_truthy" || leaf.operator === "is_falsy") {
        if (leaf.value !== undefined) {
          ctx.addIssue({
            code: "custom",
            path: [...pathPrefix.fields, index, "visibleWhen"],
            message: `Operator "${leaf.operator}" must not specify a value`,
          });
        }
        continue;
      }

      if (leaf.value === undefined) {
        ctx.addIssue({
          code: "custom",
          path: [...pathPrefix.fields, index, "visibleWhen"],
          message: `Operator "${leaf.operator}" requires a value`,
        });
        continue;
      }

      if (leaf.operator === "in" || leaf.operator === "not_in") {
        if (!Array.isArray(leaf.value)) {
          ctx.addIssue({
            code: "custom",
            path: [...pathPrefix.fields, index, "visibleWhen"],
            message: `Operator "${leaf.operator}" requires an array of strings`,
          });
          continue;
        }
        if (target.type === "select" || target.type === "radio") {
          const optSet = new Set(target.options);
          for (const v of leaf.value) {
            if (!optSet.has(v)) {
              ctx.addIssue({
                code: "custom",
                path: [...pathPrefix.fields, index, "visibleWhen"],
                message: `visibleWhen value "${v}" does not exist in options of "${target.key}"`,
              });
            }
          }
        }
      } else if (leaf.operator === "contains") {
        if (typeof leaf.value !== "string") {
          ctx.addIssue({
            code: "custom",
            path: [...pathPrefix.fields, index, "visibleWhen"],
            message: `Operator "contains" requires a string value`,
          });
        } else if (
          target.type === "multiselect" &&
          !target.options.includes(leaf.value)
        ) {
          ctx.addIssue({
            code: "custom",
            path: [...pathPrefix.fields, index, "visibleWhen"],
            message: `visibleWhen value "${leaf.value}" does not exist in options of "${target.key}"`,
          });
        }
      } else if (target.type === "checkbox") {
        if (typeof leaf.value !== "boolean") {
          ctx.addIssue({
            code: "custom",
            path: [...pathPrefix.fields, index, "visibleWhen"],
            message: `Operator "${leaf.operator}" on checkbox "${target.key}" requires a boolean value`,
          });
        }
      } else if (target.type === "number") {
        if (typeof leaf.value !== "number") {
          ctx.addIssue({
            code: "custom",
            path: [...pathPrefix.fields, index, "visibleWhen"],
            message: `Operator "${leaf.operator}" on number field "${target.key}" requires a numeric value`,
          });
        }
      } else if (target.type === "date") {
        if (
          typeof leaf.value !== "string" ||
          (leaf.value !== "today" && !isValidIsoCalendarDate(leaf.value))
        ) {
          ctx.addIssue({
            code: "custom",
            path: [...pathPrefix.fields, index, "visibleWhen"],
            message: `Operator "${leaf.operator}" on date field "${target.key}" requires a YYYY-MM-DD date or "today"`,
          });
        } else {
          // ensure resolveDateToken works cleanly
          resolveDateToken(leaf.value);
        }
      } else {
        if (typeof leaf.value !== "string") {
          ctx.addIssue({
            code: "custom",
            path: [...pathPrefix.fields, index, "visibleWhen"],
            message: `Operator "${leaf.operator}" on "${target.key}" requires a string value`,
          });
        } else if (
          (target.type === "select" || target.type === "radio") &&
          !target.options.includes(leaf.value)
        ) {
          ctx.addIssue({
            code: "custom",
            path: [...pathPrefix.fields, index, "visibleWhen"],
            message: `visibleWhen value "${leaf.value}" does not exist in options of "${target.key}"`,
          });
        }
      }
    }
  });

  // Detect circular visibility dependencies
  const cycles = detectVisibilityCycles(
    params.fields as Array<{ key: string; visibleWhen?: VisibilityCondition }>
  );
  for (const cycle of cycles) {
    const idx = fieldIndexMap.get(cycle.fieldKey) ?? 0;
    ctx.addIssue({
      code: "custom",
      path: [...pathPrefix.fields, idx, "visibleWhen"],
      message: `Circular visibility dependency detected: ${cycle.cyclePath.join(" -> ")}`,
    });
  }

  // Validate pricing rules
  const ruleIds = new Set<string>();
  params.pricingRules.forEach((rule, index) => {
    if (ruleIds.has(rule.id)) {
      ctx.addIssue({
        code: "custom",
        path: [...pathPrefix.pricingRules, index, "id"],
        message: `Duplicate pricing rule id "${rule.id}"`,
      });
    }
    ruleIds.add(rule.id);

    const targetField = fieldMap.get(rule.fieldKey);
    if (!targetField) {
      ctx.addIssue({
        code: "custom",
        path: [...pathPrefix.pricingRules, index, "fieldKey"],
        message: `Pricing rule references unknown fieldKey "${rule.fieldKey}"`,
      });
      return;
    }

    const expectedTypes = EXPECTED_FIELD_TYPES_BY_RULE[rule.type];
    if (!expectedTypes.includes(targetField.type)) {
      ctx.addIssue({
        code: "custom",
        path: [...pathPrefix.pricingRules, index, "fieldKey"],
        message: `Pricing rule type "${rule.type}" requires ${expectedTypes.map((t) => `"${t}"`).join(" or ")} field, got "${targetField.type}"`,
      });
      return;
    }

    if (
      rule.type === "option_surcharge" &&
      (targetField.type === "select" ||
        targetField.type === "radio" ||
        targetField.type === "multiselect")
    ) {
      const validOptions = new Set(targetField.options);
      for (const optionKey of Object.keys(rule.optionSurchargesPaise)) {
        if (!validOptions.has(optionKey)) {
          ctx.addIssue({
            code: "custom",
            path: [
              ...pathPrefix.pricingRules,
              index,
              "optionSurchargesPaise",
              optionKey,
            ],
            message: `Option "${optionKey}" does not exist on ${targetField.type} field "${targetField.key}"`,
          });
        }
      }
    }
  });
}

/**
 * Validates a service's form_schema (either legacy array or v1 envelope) and pricing_rules together.
 */
export const ServiceConfigSchema = z
  .object({
    form_schema: z.union([
      z
        .array(FormFieldDefinitionSchema)
        .max(
          DSL_QUOTAS.MAX_FIELDS,
          `Cannot exceed ${DSL_QUOTAS.MAX_FIELDS} fields`
        ),
      ServiceFormEnvelopeSchema,
    ]),
    pricing_rules: z
      .array(PricingRuleDefinitionSchema)
      .max(
        DSL_QUOTAS.MAX_PRICING_RULES,
        `Cannot exceed ${DSL_QUOTAS.MAX_PRICING_RULES} pricing rules`
      ),
  })
  .superRefine((config, ctx) => {
    const sections = Array.isArray(config.form_schema)
      ? []
      : config.form_schema.sections;
    const fields = Array.isArray(config.form_schema)
      ? config.form_schema
      : config.form_schema.fields;
    const isEnvelope = !Array.isArray(config.form_schema);

    validateServiceConfigSemantics(
      {
        sections,
        fields,
        pricingRules: config.pricing_rules,
      },
      {
        sections: isEnvelope ? ["form_schema", "sections"] : ["sections"],
        fields: isEnvelope ? ["form_schema", "fields"] : ["form_schema"],
        pricingRules: ["pricing_rules"],
      },
      ctx
    );
  });

export type ServiceConfig = z.infer<typeof ServiceConfigSchema>;

export const UploadedFileMetadataSchema = z.object({
  fieldKey: z.string().trim().min(1, "fieldKey is required"),
  storageKey: z.string().trim().min(1, "storageKey is required"),
  originalFilename: z.string().trim().min(1, "originalFilename is required"),
  mimeType: z
    .string()
    .trim()
    .min(1, "mimeType is required")
    .transform((value) => value.toLowerCase()),
  sizeBytes: z
    .number()
    .int("sizeBytes must be an integer")
    .positive("sizeBytes must be positive"),
});

export type UploadedFileMetadata = z.infer<typeof UploadedFileMetadataSchema>;

export const PendingFileDescriptorSchema = z.object({
  clientFileId: z
    .string()
    .trim()
    .min(1, "clientFileId is required")
    .max(100, "clientFileId cannot exceed 100 characters"),
  fieldKey: z.string().trim().min(1, "fieldKey is required"),
  originalFilename: z
    .string()
    .trim()
    .min(1, "originalFilename is required")
    .max(255, "originalFilename cannot exceed 255 characters"),
  mimeType: z
    .string()
    .trim()
    .min(1, "mimeType is required")
    .max(120, "mimeType cannot exceed 120 characters")
    .transform((value) => value.toLowerCase()),
  sizeBytes: z
    .number()
    .int("sizeBytes must be an integer")
    .positive("sizeBytes must be positive"),
});

export type PendingFileDescriptor = z.infer<typeof PendingFileDescriptorSchema>;

export const ExpectedUploadItemSchema = PendingFileDescriptorSchema.extend({
  storageKey: z.string().trim().min(1, "storageKey is required"),
});

export type ExpectedUploadItem = z.infer<typeof ExpectedUploadItemSchema>;
