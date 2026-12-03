import { z } from "zod";
import {
  PendingFileDescriptorSchema,
  UploadedFileMetadataSchema,
  type FormFieldDefinition,
  type PendingFileDescriptor,
  type UploadedFileMetadata,
} from "./service-schema";
import {
  getVisibleFieldKeys,
  isValidIsoCalendarDate,
  resolveDateToken,
} from "./visibility";

export type FieldErrors = Record<string, string[]>;

export interface FileUploadRequestInput {
  fieldKey: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  existingFieldFileCount?: number;
}

export type FileUploadValidationResult =
  | { ok: true; field: Extract<FormFieldDefinition, { type: "file" }> }
  | { ok: false; message: string; fieldErrors: FieldErrors };

export interface WorkRequestSubmissionPayload {
  customerPhone?: string | null;
  customerEmail?: string | null;
  customerNote?: string | null;
  formData: Record<string, unknown>;
  files: UploadedFileMetadata[];
}

export interface NormalizedContactInfo {
  customerPhone: string | null;
  customerEmail: string | null;
  customerNote: string | null;
}

export type WorkRequestValidationResult =
  | {
      ok: true;
      normalizedFormData: Record<string, unknown>;
      normalizedContact: NormalizedContactInfo;
      files: UploadedFileMetadata[];
    }
  | { ok: false; fieldErrors: FieldErrors };

export interface WorkRequestInitiationPayload {
  customerPhone?: string | null;
  customerEmail?: string | null;
  customerNote?: string | null;
  formData: Record<string, unknown>;
  files: PendingFileDescriptor[];
}

export type WorkRequestInitiationValidationResult =
  | {
      ok: true;
      normalizedFormData: Record<string, unknown>;
      normalizedContact: NormalizedContactInfo;
      files: PendingFileDescriptor[];
    }
  | { ok: false; fieldErrors: FieldErrors };

const PHONE_ALLOWED_CHARS_REGEX = /^[+\d\s().-]+$/;
const INDIAN_MOBILE_REGEX = /^[6-9]\d{9}$/;
const emailSchema = z.string().email();
const MAX_NOTE_LENGTH = 2000;

function addFieldError(
  fieldErrors: FieldErrors,
  key: string,
  message: string
): void {
  const existing = fieldErrors[key];
  if (existing) {
    existing.push(message);
  } else {
    fieldErrors[key] = [message];
  }
}

function normalizeOptionalString(
  value: string | null | undefined
): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeAllowedMimes(
  field: Extract<FormFieldDefinition, { type: "file" }>
): Set<string> {
  return new Set(
    (field.allowedMimeTypes ?? []).map((mime) => mime.trim().toLowerCase())
  );
}

/**
 * Validates a presigned upload request against a single file field in the service schema.
 */
export function validateFileUploadRequest(
  serviceFormSchema: FormFieldDefinition[],
  input: FileUploadRequestInput
): FileUploadValidationResult {
  const fieldErrors: FieldErrors = {};
  const fieldKey =
    typeof input.fieldKey === "string" ? input.fieldKey.trim() : "";

  if (!fieldKey) {
    addFieldError(fieldErrors, "fieldKey", "File field key is required.");
    return {
      ok: false,
      message: "File field key is required.",
      fieldErrors,
    };
  }

  const field = serviceFormSchema.find((item) => item.key === fieldKey);
  if (!field || field.type !== "file") {
    addFieldError(
      fieldErrors,
      fieldKey,
      `Unknown or non-file field "${fieldKey}".`
    );
    return {
      ok: false,
      message: `Unknown or non-file field "${fieldKey}".`,
      fieldErrors,
    };
  }

  const filename =
    typeof input.filename === "string" ? input.filename.trim() : "";
  if (!filename) {
    addFieldError(fieldErrors, "filename", "Filename is required.");
  }

  const normalizedMime =
    typeof input.mimeType === "string"
      ? input.mimeType.trim().toLowerCase()
      : "";
  const allowedMimes = normalizeAllowedMimes(field);
  if (!normalizedMime || !allowedMimes.has(normalizedMime)) {
    const allowedList = Array.from(allowedMimes).join(", ");
    addFieldError(
      fieldErrors,
      field.key,
      `File type "${normalizedMime || "unknown"}" is not allowed. Allowed types: ${allowedList}.`
    );
  }

  const maxBytes = field.maxFileSizeBytes ?? 0;
  if (
    typeof input.sizeBytes !== "number" ||
    !Number.isInteger(input.sizeBytes) ||
    input.sizeBytes <= 0 ||
    input.sizeBytes > maxBytes
  ) {
    addFieldError(
      fieldErrors,
      field.key,
      `File size must be between 1 and ${maxBytes} bytes.`
    );
  }

  const existingCount = input.existingFieldFileCount ?? 0;
  const maxFiles = field.maxFiles ?? 1;
  if (!Number.isInteger(existingCount) || existingCount < 0) {
    addFieldError(
      fieldErrors,
      field.key,
      "Existing file count must be a non-negative integer."
    );
  } else if (existingCount >= maxFiles) {
    addFieldError(
      fieldErrors,
      field.key,
      `Maximum of ${maxFiles} file(s) already reached for "${field.label}".`
    );
  }

  if (Object.keys(fieldErrors).length > 0) {
    const firstMessage =
      Object.values(fieldErrors)[0]?.[0] ?? "Invalid file upload request.";
    return { ok: false, message: firstMessage, fieldErrors };
  }

  return { ok: true, field };
}

function validateAndNormalizeContact(
  payload: {
    customerPhone?: string | null;
    customerEmail?: string | null;
    customerNote?: string | null;
  },
  fieldErrors: FieldErrors
): NormalizedContactInfo {
  const customerPhone = normalizeOptionalString(payload.customerPhone);
  const rawEmail = normalizeOptionalString(payload.customerEmail);
  const customerEmail = rawEmail ? rawEmail.toLowerCase() : null;
  const customerNote = normalizeOptionalString(payload.customerNote);

  if (!customerPhone && !customerEmail) {
    const msg = "Provide at least a phone number or an email address.";
    addFieldError(fieldErrors, "customerPhone", msg);
    addFieldError(fieldErrors, "customerEmail", msg);
  }

  if (customerPhone) {
    const digitsOnly = customerPhone.replace(/\D/g, "");
    if (
      !PHONE_ALLOWED_CHARS_REGEX.test(customerPhone) ||
      digitsOnly.length < 7 ||
      digitsOnly.length > 15
    ) {
      addFieldError(
        fieldErrors,
        "customerPhone",
        "Enter a valid phone number with at least 7 digits."
      );
    }
  }

  if (customerEmail && !emailSchema.safeParse(customerEmail).success) {
    addFieldError(fieldErrors, "customerEmail", "Enter a valid email address.");
  }

  if (customerNote && customerNote.length > MAX_NOTE_LENGTH) {
    addFieldError(
      fieldErrors,
      "customerNote",
      `Customer note cannot exceed ${MAX_NOTE_LENGTH} characters.`
    );
  }

  return { customerPhone, customerEmail, customerNote };
}

function validateTextField(
  field: Extract<FormFieldDefinition, { type: "text" | "textarea" }>,
  rawValue: unknown,
  fieldErrors: FieldErrors
): string | undefined {
  if (rawValue === undefined || rawValue === null) {
    if (field.required) {
      addFieldError(fieldErrors, field.key, `${field.label} is required.`);
    }
    return undefined;
  }

  if (typeof rawValue !== "string") {
    addFieldError(fieldErrors, field.key, `${field.label} must be text.`);
    return undefined;
  }

  let normalized = rawValue.trim();
  if (field.type === "text") {
    if (field.transform === "uppercase") {
      normalized = normalized.toUpperCase();
    } else if (field.transform === "lowercase") {
      normalized = normalized.toLowerCase();
    }
  }

  if (normalized.length === 0) {
    if (field.required) {
      addFieldError(fieldErrors, field.key, `${field.label} is required.`);
    }
    return undefined;
  }

  const minLen = field.minLength ?? field.min;
  const maxLen = field.maxLength ?? field.max;

  if (minLen !== undefined && normalized.length < minLen) {
    addFieldError(
      fieldErrors,
      field.key,
      `${field.label} must be at least ${minLen} characters.`
    );
  }
  if (maxLen !== undefined && normalized.length > maxLen) {
    addFieldError(
      fieldErrors,
      field.key,
      `${field.label} must be at most ${maxLen} characters.`
    );
  }

  if (field.type === "text" && field.pattern) {
    try {
      const regex = new RegExp(field.pattern);
      if (!regex.test(normalized)) {
        addFieldError(
          fieldErrors,
          field.key,
          field.patternMessage ?? `${field.label} does not match the required format.`
        );
      }
    } catch {
      // Invalid regex should already be blocked by DSL validation
    }
  }

  return normalized;
}

function validateNumberField(
  field: Extract<FormFieldDefinition, { type: "number" }>,
  rawValue: unknown,
  fieldErrors: FieldErrors
): number | undefined {
  if (rawValue === undefined || rawValue === null || rawValue === "") {
    if (field.required) {
      addFieldError(fieldErrors, field.key, `${field.label} is required.`);
    }
    return undefined;
  }

  let parsed: number;
  if (typeof rawValue === "number") {
    parsed = rawValue;
  } else if (typeof rawValue === "string") {
    const trimmed = rawValue.trim();
    if (trimmed.length === 0) {
      if (field.required) {
        addFieldError(fieldErrors, field.key, `${field.label} is required.`);
      }
      return undefined;
    }
    parsed = Number(trimmed);
  } else {
    addFieldError(
      fieldErrors,
      field.key,
      `${field.label} must be a valid number.`
    );
    return undefined;
  }

  if (!Number.isFinite(parsed)) {
    addFieldError(
      fieldErrors,
      field.key,
      `${field.label} must be a finite number.`
    );
    return undefined;
  }

  if (field.integerOnly && !Number.isInteger(parsed)) {
    addFieldError(
      fieldErrors,
      field.key,
      `${field.label} must be a whole number.`
    );
  }

  if (field.min !== undefined && parsed < field.min) {
    addFieldError(
      fieldErrors,
      field.key,
      `${field.label} must be at least ${field.min}.`
    );
  }

  if (field.max !== undefined && parsed > field.max) {
    addFieldError(
      fieldErrors,
      field.key,
      `${field.label} must be at most ${field.max}.`
    );
  }

  return parsed;
}

function validateSingleChoiceField(
  field: Extract<FormFieldDefinition, { type: "select" | "radio" }>,
  rawValue: unknown,
  fieldErrors: FieldErrors
): string | undefined {
  if (rawValue === undefined || rawValue === null || rawValue === "") {
    if (field.required) {
      addFieldError(fieldErrors, field.key, `${field.label} is required.`);
    }
    return undefined;
  }

  if (typeof rawValue !== "string") {
    addFieldError(
      fieldErrors,
      field.key,
      `${field.label} must be a string option.`
    );
    return undefined;
  }

  const options = field.options ?? [];
  if (!options.includes(rawValue)) {
    addFieldError(
      fieldErrors,
      field.key,
      `${field.label} must be one of: ${options.join(", ")}.`
    );
    return undefined;
  }

  return rawValue;
}

function validateMultiselectField(
  field: Extract<FormFieldDefinition, { type: "multiselect" }>,
  rawValue: unknown,
  fieldErrors: FieldErrors
): string[] | undefined {
  if (rawValue === undefined || rawValue === null) {
    if (field.required || (field.minSelected ?? 0) > 0) {
      addFieldError(fieldErrors, field.key, `${field.label} is required.`);
    }
    return undefined;
  }

  if (!Array.isArray(rawValue)) {
    addFieldError(
      fieldErrors,
      field.key,
      `${field.label} must be a list of selected options.`
    );
    return undefined;
  }

  const validOptions = new Set(field.options);
  const selectedSet = new Set<string>();
  for (const item of rawValue) {
    if (typeof item !== "string" || !validOptions.has(item)) {
      addFieldError(
        fieldErrors,
        field.key,
        `${field.label} contains invalid option "${String(item)}".`
      );
      continue;
    }
    selectedSet.add(item);
  }

  // Preserve canonical option order
  const normalized = field.options.filter((opt) => selectedSet.has(opt));

  if (normalized.length === 0) {
    if (field.required) {
      addFieldError(
        fieldErrors,
        field.key,
        `Select at least one option for ${field.label}.`
      );
      return undefined;
    }
    if (field.minSelected !== undefined && field.minSelected > 0) {
      addFieldError(
        fieldErrors,
        field.key,
        `${field.label} requires at least ${field.minSelected} selection(s).`
      );
      return undefined;
    }
    return [];
  }

  if (
    field.minSelected !== undefined &&
    normalized.length < field.minSelected
  ) {
    addFieldError(
      fieldErrors,
      field.key,
      `${field.label} requires at least ${field.minSelected} selection(s).`
    );
  }
  if (
    field.maxSelected !== undefined &&
    normalized.length > field.maxSelected
  ) {
    addFieldError(
      fieldErrors,
      field.key,
      `${field.label} allows at most ${field.maxSelected} selection(s).`
    );
  }

  return normalized;
}

function validateCheckboxField(
  field: Extract<FormFieldDefinition, { type: "checkbox" }>,
  rawValue: unknown,
  fieldErrors: FieldErrors
): boolean {
  if (rawValue === undefined || rawValue === null) {
    if (field.required) {
      addFieldError(fieldErrors, field.key, `${field.label} must be checked.`);
    }
    return false;
  }

  if (typeof rawValue !== "boolean") {
    addFieldError(fieldErrors, field.key, `${field.label} must be a boolean.`);
    return false;
  }

  if (field.required && !rawValue) {
    addFieldError(fieldErrors, field.key, `${field.label} must be checked.`);
  }

  return rawValue;
}

function validateEmailField(
  field: Extract<FormFieldDefinition, { type: "email" }>,
  rawValue: unknown,
  fieldErrors: FieldErrors
): string | undefined {
  if (rawValue === undefined || rawValue === null) {
    if (field.required) {
      addFieldError(fieldErrors, field.key, `${field.label} is required.`);
    }
    return undefined;
  }

  if (typeof rawValue !== "string") {
    addFieldError(fieldErrors, field.key, `${field.label} must be an email address.`);
    return undefined;
  }

  const normalized = rawValue.trim().toLowerCase();
  if (normalized.length === 0) {
    if (field.required) {
      addFieldError(fieldErrors, field.key, `${field.label} is required.`);
    }
    return undefined;
  }

  if (!emailSchema.safeParse(normalized).success) {
    addFieldError(
      fieldErrors,
      field.key,
      `Enter a valid email address for ${field.label}.`
    );
    return undefined;
  }

  return normalized;
}

function validatePhoneField(
  field: Extract<FormFieldDefinition, { type: "phone" }>,
  rawValue: unknown,
  fieldErrors: FieldErrors
): string | undefined {
  if (rawValue === undefined || rawValue === null) {
    if (field.required) {
      addFieldError(fieldErrors, field.key, `${field.label} is required.`);
    }
    return undefined;
  }

  if (typeof rawValue !== "string") {
    addFieldError(fieldErrors, field.key, `${field.label} must be a phone number.`);
    return undefined;
  }

  const trimmed = rawValue.trim();
  if (trimmed.length === 0) {
    if (field.required) {
      addFieldError(fieldErrors, field.key, `${field.label} is required.`);
    }
    return undefined;
  }

  if (!PHONE_ALLOWED_CHARS_REGEX.test(trimmed)) {
    addFieldError(
      fieldErrors,
      field.key,
      `Enter a valid phone number for ${field.label}.`
    );
    return undefined;
  }

  const digitsOnly = trimmed.replace(/\D/g, "");
  if (field.format === "in_mobile") {
    let tenDigits = digitsOnly;
    if (tenDigits.length === 12 && tenDigits.startsWith("91")) {
      tenDigits = tenDigits.slice(2);
    } else if (tenDigits.length === 11 && tenDigits.startsWith("0")) {
      tenDigits = tenDigits.slice(1);
    }
    if (!INDIAN_MOBILE_REGEX.test(tenDigits)) {
      addFieldError(
        fieldErrors,
        field.key,
        `${field.label} must be a valid 10-digit Indian mobile number.`
      );
      return undefined;
    }
    return tenDigits;
  }

  if (digitsOnly.length < 7 || digitsOnly.length > 15) {
    addFieldError(
      fieldErrors,
      field.key,
      `${field.label} must contain between 7 and 15 digits.`
    );
    return undefined;
  }

  return trimmed;
}

function validateDateField(
  field: Extract<FormFieldDefinition, { type: "date" }>,
  rawValue: unknown,
  fieldErrors: FieldErrors
): string | undefined {
  if (rawValue === undefined || rawValue === null) {
    if (field.required) {
      addFieldError(fieldErrors, field.key, `${field.label} is required.`);
    }
    return undefined;
  }

  if (typeof rawValue !== "string") {
    addFieldError(fieldErrors, field.key, `${field.label} must be a YYYY-MM-DD date.`);
    return undefined;
  }

  const trimmed = rawValue.trim();
  if (trimmed.length === 0) {
    if (field.required) {
      addFieldError(fieldErrors, field.key, `${field.label} is required.`);
    }
    return undefined;
  }

  if (!isValidIsoCalendarDate(trimmed)) {
    addFieldError(
      fieldErrors,
      field.key,
      `${field.label} must be a valid date in YYYY-MM-DD format.`
    );
    return undefined;
  }

  if (field.minDate) {
    const minResolved = resolveDateToken(field.minDate);
    if (trimmed < minResolved) {
      addFieldError(
        fieldErrors,
        field.key,
        `${field.label} must be on or after ${minResolved}.`
      );
    }
  }

  if (field.maxDate) {
    const maxResolved = resolveDateToken(field.maxDate);
    if (trimmed > maxResolved) {
      addFieldError(
        fieldErrors,
        field.key,
        `${field.label} must be on or before ${maxResolved}.`
      );
    }
  }

  return trimmed;
}

function validateUrlField(
  field: Extract<FormFieldDefinition, { type: "url" }>,
  rawValue: unknown,
  fieldErrors: FieldErrors
): string | undefined {
  if (rawValue === undefined || rawValue === null) {
    if (field.required) {
      addFieldError(fieldErrors, field.key, `${field.label} is required.`);
    }
    return undefined;
  }

  if (typeof rawValue !== "string") {
    addFieldError(fieldErrors, field.key, `${field.label} must be a valid URL.`);
    return undefined;
  }

  const trimmed = rawValue.trim();
  if (trimmed.length === 0) {
    if (field.required) {
      addFieldError(fieldErrors, field.key, `${field.label} is required.`);
    }
    return undefined;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    addFieldError(
      fieldErrors,
      field.key,
      `Enter a valid URL (including https://) for ${field.label}.`
    );
    return undefined;
  }

  const allowedProtocols = field.allowedProtocols ?? ["https", "http"];
  const proto = parsedUrl.protocol.replace(/:$/, "").toLowerCase();
  if (!allowedProtocols.includes(proto as "https" | "http")) {
    addFieldError(
      fieldErrors,
      field.key,
      `${field.label} must use ${allowedProtocols.join(" or ")} protocol.`
    );
    return undefined;
  }

  return trimmed;
}

function validateFilesForField(
  field: Extract<FormFieldDefinition, { type: "file" }>,
  fieldFiles: Array<{
    mimeType: string;
    originalFilename: string;
    sizeBytes: number;
  }>,
  fieldErrors: FieldErrors
): void {
  const maxFiles = field.maxFiles ?? 1;
  const minFiles = field.minFiles ?? (field.required ? 1 : 0);
  const maxBytes = field.maxFileSizeBytes ?? 0;
  const allowedMimes = normalizeAllowedMimes(field);

  if (field.required && fieldFiles.length === 0) {
    addFieldError(
      fieldErrors,
      field.key,
      `At least one file is required for ${field.label}.`
    );
    return;
  }

  if (fieldFiles.length > 0 && fieldFiles.length < minFiles) {
    addFieldError(
      fieldErrors,
      field.key,
      `${field.label} requires at least ${minFiles} file(s).`
    );
  } else if (field.minFiles !== undefined && field.minFiles > 0 && fieldFiles.length < field.minFiles) {
    addFieldError(
      fieldErrors,
      field.key,
      `${field.label} requires at least ${field.minFiles} file(s).`
    );
  }

  if (fieldFiles.length > maxFiles) {
    addFieldError(
      fieldErrors,
      field.key,
      `${field.label} allows at most ${maxFiles} file(s).`
    );
  }

  for (const file of fieldFiles) {
    const normalizedMime = file.mimeType.trim().toLowerCase();
    if (!allowedMimes.has(normalizedMime)) {
      addFieldError(
        fieldErrors,
        field.key,
        `File "${file.originalFilename}" has disallowed MIME type "${normalizedMime}".`
      );
    }
    if (file.sizeBytes <= 0 || file.sizeBytes > maxBytes) {
      addFieldError(
        fieldErrors,
        field.key,
        `File "${file.originalFilename}" exceeds max size of ${maxBytes} bytes.`
      );
    }
  }
}

interface CoreValidationOptions<TFile> {
  fileSchema: z.ZodType<TFile>;
  getDedupeKey: (file: TFile) => string;
  dedupeKeyLabel: string;
  invalidFileFieldMessage: (fieldKey: string) => string;
  rejectNullFileKeyInFormData: boolean;
}

function validateWorkRequestCore<
  TFile extends {
    fieldKey: string;
    originalFilename: string;
    mimeType: string;
    sizeBytes: number;
  },
>(
  serviceFormSchema: FormFieldDefinition[],
  payload: {
    customerPhone?: string | null;
    customerEmail?: string | null;
    customerNote?: string | null;
    formData: Record<string, unknown>;
    files: unknown;
  },
  options: CoreValidationOptions<TFile>
):
  | {
      ok: true;
      normalizedFormData: Record<string, unknown>;
      normalizedContact: NormalizedContactInfo;
      files: TFile[];
    }
  | { ok: false; fieldErrors: FieldErrors } {
  const fieldErrors: FieldErrors = {};

  const normalizedContact = validateAndNormalizeContact(payload, fieldErrors);

  const formData =
    payload.formData &&
    typeof payload.formData === "object" &&
    !Array.isArray(payload.formData)
      ? payload.formData
      : null;

  if (!formData) {
    addFieldError(fieldErrors, "formData", "formData must be an object.");
    return { ok: false, fieldErrors };
  }

  const schemaByKey = new Map<string, FormFieldDefinition>();
  for (const field of serviceFormSchema) {
    schemaByKey.set(field.key, field);
  }

  const visibleKeys = getVisibleFieldKeys(serviceFormSchema, formData);

  for (const key of Object.keys(formData)) {
    const field = schemaByKey.get(key);
    if (!field) {
      addFieldError(fieldErrors, key, `Unknown form field "${key}".`);
    } else if (field.type === "info") {
      if (formData[key] !== undefined && formData[key] !== null && formData[key] !== "") {
        addFieldError(
          fieldErrors,
          key,
          `Display block "${key}" does not accept submitted values.`
        );
      }
    } else if (
      field.type === "file" &&
      formData[key] !== undefined &&
      (options.rejectNullFileKeyInFormData || formData[key] !== null)
    ) {
      addFieldError(
        fieldErrors,
        key,
        `File field "${key}" must be submitted via ${options.rejectNullFileKeyInFormData ? "files" : "uploaded file metadata"}.`
      );
    }
  }

  const filesInput = Array.isArray(payload.files) ? payload.files : null;
  if (!filesInput) {
    addFieldError(fieldErrors, "files", "files must be an array.");
    return { ok: false, fieldErrors };
  }

  const filesByField = new Map<string, TFile[]>();
  const seenDedupeKeys = new Set<string>();
  const normalizedFiles: TFile[] = [];

  for (const rawFile of filesInput) {
    const parsedFile = options.fileSchema.safeParse(rawFile);
    if (!parsedFile.success) {
      const targetKey =
        rawFile &&
        typeof rawFile === "object" &&
        "fieldKey" in rawFile &&
        typeof rawFile.fieldKey === "string" &&
        rawFile.fieldKey.trim()
          ? rawFile.fieldKey.trim()
          : "files";
      addFieldError(
        fieldErrors,
        targetKey,
        parsedFile.error.issues[0]?.message ?? "Invalid file metadata."
      );
      continue;
    }

    const file = parsedFile.data;
    const targetField = schemaByKey.get(file.fieldKey);
    if (!targetField || targetField.type !== "file") {
      addFieldError(
        fieldErrors,
        file.fieldKey,
        options.invalidFileFieldMessage(file.fieldKey)
      );
      continue;
    }

    if (!visibleKeys.has(file.fieldKey)) {
      addFieldError(
        fieldErrors,
        file.fieldKey,
        `File field "${targetField.label}" is not active for the current selections.`
      );
      continue;
    }

    const dedupeVal = options.getDedupeKey(file);
    if (seenDedupeKeys.has(dedupeVal)) {
      addFieldError(
        fieldErrors,
        file.fieldKey,
        `Duplicate ${options.dedupeKeyLabel} "${dedupeVal}" is not allowed.`
      );
      continue;
    }
    seenDedupeKeys.add(dedupeVal);

    normalizedFiles.push(file);
    const bucket = filesByField.get(file.fieldKey);
    if (bucket) {
      bucket.push(file);
    } else {
      filesByField.set(file.fieldKey, [file]);
    }
  }

  const normalizedFormData: Record<string, unknown> = {};

  for (const field of serviceFormSchema) {
    if (field.type === "info") {
      continue;
    }

    // Hidden fields bypass required/type validation and are omitted from normalizedFormData
    if (!visibleKeys.has(field.key)) {
      continue;
    }

    const rawValue = Object.hasOwn(formData, field.key)
      ? formData[field.key]
      : undefined;

    switch (field.type) {
      case "text":
      case "textarea": {
        const normalized = validateTextField(field, rawValue, fieldErrors);
        if (normalized !== undefined) {
          normalizedFormData[field.key] = normalized;
        }
        break;
      }
      case "number": {
        const normalized = validateNumberField(field, rawValue, fieldErrors);
        if (normalized !== undefined) {
          normalizedFormData[field.key] = normalized;
        }
        break;
      }
      case "select":
      case "radio": {
        const normalized = validateSingleChoiceField(
          field,
          rawValue,
          fieldErrors
        );
        if (normalized !== undefined) {
          normalizedFormData[field.key] = normalized;
        }
        break;
      }
      case "multiselect": {
        const normalized = validateMultiselectField(
          field,
          rawValue,
          fieldErrors
        );
        if (normalized !== undefined && normalized.length > 0) {
          normalizedFormData[field.key] = normalized;
        }
        break;
      }
      case "checkbox": {
        normalizedFormData[field.key] = validateCheckboxField(
          field,
          rawValue,
          fieldErrors
        );
        break;
      }
      case "email": {
        const normalized = validateEmailField(field, rawValue, fieldErrors);
        if (normalized !== undefined) {
          normalizedFormData[field.key] = normalized;
        }
        break;
      }
      case "phone": {
        const normalized = validatePhoneField(field, rawValue, fieldErrors);
        if (normalized !== undefined) {
          normalizedFormData[field.key] = normalized;
        }
        break;
      }
      case "date": {
        const normalized = validateDateField(field, rawValue, fieldErrors);
        if (normalized !== undefined) {
          normalizedFormData[field.key] = normalized;
        }
        break;
      }
      case "url": {
        const normalized = validateUrlField(field, rawValue, fieldErrors);
        if (normalized !== undefined) {
          normalizedFormData[field.key] = normalized;
        }
        break;
      }
      case "file": {
        validateFilesForField(
          field,
          filesByField.get(field.key) ?? [],
          fieldErrors
        );
        break;
      }
    }
  }

  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, fieldErrors };
  }

  return {
    ok: true,
    normalizedFormData,
    normalizedContact,
    files: normalizedFiles,
  };
}

/**
 * Strictly validates an incoming work request submission against the active service schema.
 */
export function validateWorkRequestSubmission(
  serviceFormSchema: FormFieldDefinition[],
  payload: WorkRequestSubmissionPayload
): WorkRequestValidationResult {
  return validateWorkRequestCore(serviceFormSchema, payload, {
    fileSchema: UploadedFileMetadataSchema,
    getDedupeKey: (file) => file.storageKey,
    dedupeKeyLabel: "storageKey",
    invalidFileFieldMessage: (fieldKey) =>
      `Uploaded file references unknown or non-file field "${fieldKey}".`,
    rejectNullFileKeyInFormData: false,
  });
}

/**
 * Strictly validates an incoming work request initiation (Upload-on-Submit)
 * against the active service schema before generating presigned upload URLs.
 */
export function validateWorkRequestInitiation(
  serviceFormSchema: FormFieldDefinition[],
  payload: WorkRequestInitiationPayload
): WorkRequestInitiationValidationResult {
  return validateWorkRequestCore(serviceFormSchema, payload, {
    fileSchema: PendingFileDescriptorSchema,
    getDedupeKey: (file) => file.clientFileId,
    dedupeKeyLabel: "clientFileId",
    invalidFileFieldMessage: (fieldKey) =>
      `Pending file references unknown or non-file field "${fieldKey}".`,
    rejectNullFileKeyInFormData: true,
  });
}
