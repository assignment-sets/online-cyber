"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  AlertCircleIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  Code2Icon,
  EyeIcon,
  LayoutListIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { toast } from "sonner";
import {
  EXPECTED_FIELD_TYPES_BY_RULE,
  FORM_FIELD_TYPES,
  MAX_FEATURED_SERVICES,
  SERVICE_DSL_VERSION,
  type FieldWidth,
  type FormFieldDefinition,
  type FormFieldType,
  type PricingRuleDefinition,
  type SectionDefinition,
} from "@/lib/domain/service-schema";
import {
  formatServiceDslJson,
  toStoredServiceColumns,
  validateServiceDsl,
  type ServiceDslDiagnostic,
  type ServiceDslDocument,
} from "@/lib/domain/service-dsl";
import type { VisibilityCondition } from "@/lib/domain/visibility";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  extractApiError,
  keyifyLabel,
  parseServiceDsl,
  slugifyServiceName,
  type ServiceRecord,
} from "./admin-types";
import { ServiceDslPreview } from "./service-dsl-preview";

const ServiceDslEditor = dynamic(
  () =>
    import("./service-dsl-editor").then((mod) => ({
      default: mod.ServiceDslEditor,
    })),
  {
    ssr: false,
    loading: () => <Skeleton className="h-[460px] w-full rounded-lg" />,
  }
);

const COMMON_MIME_OPTIONS = [
  { label: "PDF", mime: "application/pdf" },
  { label: "JPG", mime: "image/jpeg" },
  { label: "PNG", mime: "image/png" },
  {
    label: "DOCX",
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  },
] as const;

const COMMON_MIME_SET = new Set<string>(
  COMMON_MIME_OPTIONS.map((item) => item.mime)
);

const FIELD_TYPE_ITEMS: Array<{ value: FormFieldType; label: string }> = [
  { value: "text", label: "Text" },
  { value: "textarea", label: "Textarea" },
  { value: "number", label: "Number" },
  { value: "select", label: "Select Dropdown" },
  { value: "radio", label: "Radio Group" },
  { value: "multiselect", label: "Multi-Select" },
  { value: "checkbox", label: "Checkbox" },
  { value: "email", label: "Email" },
  { value: "phone", label: "Phone / Mobile" },
  { value: "date", label: "Date" },
  { value: "url", label: "URL" },
  { value: "file", label: "File Upload" },
  { value: "info", label: "Info Callout (Display)" },
];

const RULE_TYPE_ITEMS: Array<{
  value: PricingRuleDefinition["type"];
  label: string;
}> = [
  { value: "per_unit", label: "Per Unit (Number field)" },
  { value: "option_surcharge", label: "Option Surcharge (Select/Radio/Multi)" },
  { value: "boolean_surcharge", label: "Checkbox Surcharge (Checkbox field)" },
  { value: "per_file", label: "Per Uploaded File (File field)" },
];

const PHONE_FORMAT_ITEMS = [
  { value: "any", label: "Any (7–15 digits)" },
  { value: "in_mobile", label: "Indian Mobile (10 digits)" },
];

const INFO_TONE_ITEMS = [
  { value: "info", label: "Info" },
  { value: "warning", label: "Warning" },
  { value: "note", label: "Note" },
];

type EditorMode = "visual" | "json" | "preview";

interface DraftSection {
  uid: string;
  id: string;
  idManuallyEdited: boolean;
  title: string;
  description: string;
  collapsible?: boolean;
  defaultCollapsed?: boolean;
}

/**
 * Advanced JSON-authored properties preserved losslessly when editing in Visual mode.
 */
interface PreservedAdvancedFieldProps {
  width?: FieldWidth;
  visibleWhen?: VisibilityCondition;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  patternMessage?: string;
  transform?: "trim" | "uppercase" | "lowercase";
  rows?: number;
  step?: number;
  integerOnly?: boolean;
  minFiles?: number;
  minDate?: string;
  maxDate?: string;
  layout?: "vertical" | "horizontal";
  minSelected?: number;
  maxSelected?: number;
  allowedProtocols?: Array<"https" | "http">;
  defaultValue?: unknown;
}

interface DraftField {
  uid: string;
  key: string;
  keyManuallyEdited: boolean;
  label: string;
  type: FormFieldType;
  required: boolean;
  sectionId: string;
  placeholder: string;
  helpText: string;
  min: string;
  max: string;
  optionsText: string;
  selectedMimes: string[];
  customMimesText: string;
  maxFileSizeMb: string;
  maxFiles: string;
  phoneFormat: "any" | "in_mobile";
  infoTitle: string;
  infoBody: string;
  infoTone: "info" | "warning" | "note";
  advanced: PreservedAdvancedFieldProps;
}

interface DraftPricingRule {
  uid: string;
  id: string;
  label: string;
  type: PricingRuleDefinition["type"];
  fieldKey: string;
  unitPriceInr: string;
  surchargeInr: string;
  optionSurchargesInr: Record<string, string>;
}

interface ServiceEditorDialogProps {
  open: boolean;
  service: ServiceRecord | null;
  featuredCount?: number;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}

function makeUid(): string {
  return Math.random().toString(36).slice(2, 10);
}

function paiseToInrInput(paise: number): string {
  return (paise / 100).toFixed(2).replace(/\.00$/, "");
}

function inrInputToPaise(raw: string): number | null {
  const num = Number(raw.trim());
  if (!Number.isFinite(num) || num < 0) {
    return null;
  }
  return Math.round(num * 100);
}

function parseOptionsText(raw: string): string[] {
  const separator = raw.includes("\n") ? /\r?\n/ : ",";
  return raw
    .split(separator)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function toDraftSection(section: SectionDefinition): DraftSection {
  return {
    uid: makeUid(),
    id: section.id,
    idManuallyEdited: true,
    title: section.title,
    description: section.description ?? "",
    collapsible: section.collapsible,
    defaultCollapsed: section.defaultCollapsed,
  };
}

function createEmptyDraftSection(index: number): DraftSection {
  return {
    uid: makeUid(),
    id: `section_${index + 1}`,
    idManuallyEdited: false,
    title: "",
    description: "",
  };
}

function toDraftField(field: FormFieldDefinition): DraftField {
  const baseAdvanced: PreservedAdvancedFieldProps = {
    ...(field.width ? { width: field.width } : {}),
    ...(field.visibleWhen ? { visibleWhen: field.visibleWhen } : {}),
  };

  if (field.type === "info") {
    return {
      uid: makeUid(),
      key: field.key,
      keyManuallyEdited: true,
      label: field.title,
      type: "info",
      required: false,
      sectionId: field.sectionId ?? "",
      placeholder: "",
      helpText: "",
      min: "",
      max: "",
      optionsText: "",
      selectedMimes: ["application/pdf", "image/jpeg", "image/png"],
      customMimesText: "",
      maxFileSizeMb: "5",
      maxFiles: "1",
      phoneFormat: "any",
      infoTitle: field.title,
      infoBody: field.body,
      infoTone: field.tone ?? "info",
      advanced: baseAdvanced,
    };
  }

  const mimes = field.type === "file" ? field.allowedMimeTypes : [];
  const selectedMimes = mimes.filter((m) => COMMON_MIME_SET.has(m));
  const customMimes = mimes.filter((m) => !COMMON_MIME_SET.has(m));
  const options =
    field.type === "select" ||
    field.type === "radio" ||
    field.type === "multiselect"
      ? field.options
      : [];

  const advanced: PreservedAdvancedFieldProps = {
    ...baseAdvanced,
    ...(field.type === "text" || field.type === "textarea"
      ? {
          ...(field.minLength !== undefined
            ? { minLength: field.minLength }
            : {}),
          ...(field.maxLength !== undefined
            ? { maxLength: field.maxLength }
            : {}),
        }
      : {}),
    ...(field.type === "text"
      ? {
          ...(field.pattern !== undefined ? { pattern: field.pattern } : {}),
          ...(field.patternMessage !== undefined
            ? { patternMessage: field.patternMessage }
            : {}),
          ...(field.transform !== undefined
            ? { transform: field.transform }
            : {}),
        }
      : {}),
    ...(field.type === "textarea" && field.rows !== undefined
      ? { rows: field.rows }
      : {}),
    ...(field.type === "number"
      ? {
          ...(field.step !== undefined ? { step: field.step } : {}),
          ...(field.integerOnly !== undefined
            ? { integerOnly: field.integerOnly }
            : {}),
        }
      : {}),
    ...(field.type === "file" && field.minFiles !== undefined
      ? { minFiles: field.minFiles }
      : {}),
    ...(field.type === "date"
      ? {
          ...(field.minDate !== undefined ? { minDate: field.minDate } : {}),
          ...(field.maxDate !== undefined ? { maxDate: field.maxDate } : {}),
        }
      : {}),
    ...(field.type === "radio" && field.layout !== undefined
      ? { layout: field.layout }
      : {}),
    ...(field.type === "multiselect"
      ? {
          ...(field.minSelected !== undefined
            ? { minSelected: field.minSelected }
            : {}),
          ...(field.maxSelected !== undefined
            ? { maxSelected: field.maxSelected }
            : {}),
        }
      : {}),
    ...(field.type === "url" && field.allowedProtocols !== undefined
      ? { allowedProtocols: field.allowedProtocols }
      : {}),
    ...("defaultValue" in field && field.defaultValue !== undefined
      ? { defaultValue: field.defaultValue }
      : {}),
  };

  return {
    uid: makeUid(),
    key: field.key,
    keyManuallyEdited: true,
    label: field.label,
    type: FORM_FIELD_TYPES.includes(field.type) ? field.type : "text",
    required: Boolean(field.required),
    sectionId: field.sectionId ?? "",
    placeholder: "placeholder" in field ? (field.placeholder ?? "") : "",
    helpText: field.helpText ?? "",
    min:
      field.type === "number" && field.min !== undefined
        ? String(field.min)
        : "",
    max:
      field.type === "number" && field.max !== undefined
        ? String(field.max)
        : "",
    optionsText: options.some((opt) => opt.includes(","))
      ? options.join("\n")
      : options.join(", "),
    selectedMimes:
      selectedMimes.length > 0
        ? selectedMimes
        : field.type === "file"
          ? []
          : ["application/pdf", "image/jpeg", "image/png"],
    customMimesText: customMimes.join(", "),
    maxFileSizeMb:
      field.type === "file"
        ? String(Number((field.maxFileSizeBytes / (1024 * 1024)).toFixed(2)))
        : "5",
    maxFiles: field.type === "file" ? String(field.maxFiles) : "1",
    phoneFormat:
      field.type === "phone" && field.format ? field.format : "any",
    infoTitle: "",
    infoBody: "",
    infoTone: "info",
    advanced,
  };
}

function createEmptyDraftField(index: number): DraftField {
  return {
    uid: makeUid(),
    key: `field_${index + 1}`,
    keyManuallyEdited: false,
    label: "",
    type: "text",
    required: true,
    sectionId: "",
    placeholder: "",
    helpText: "",
    min: "",
    max: "",
    optionsText: "",
    selectedMimes: ["application/pdf", "image/jpeg", "image/png"],
    customMimesText: "",
    maxFileSizeMb: "5",
    maxFiles: "1",
    phoneFormat: "any",
    infoTitle: "",
    infoBody: "",
    infoTone: "info",
    advanced: {},
  };
}

function toDraftRule(rule: PricingRuleDefinition): DraftPricingRule {
  if (rule.type === "per_unit" || rule.type === "per_file") {
    return {
      uid: makeUid(),
      id: rule.id,
      label: rule.label,
      type: rule.type,
      fieldKey: rule.fieldKey,
      unitPriceInr: paiseToInrInput(rule.unitPricePaise),
      surchargeInr: "0",
      optionSurchargesInr: {},
    };
  }
  if (rule.type === "boolean_surcharge") {
    return {
      uid: makeUid(),
      id: rule.id,
      label: rule.label,
      type: "boolean_surcharge",
      fieldKey: rule.fieldKey,
      unitPriceInr: "0",
      surchargeInr: paiseToInrInput(rule.surchargePaise),
      optionSurchargesInr: {},
    };
  }
  const optionSurchargesInr: Record<string, string> = {};
  for (const [opt, paise] of Object.entries(rule.optionSurchargesPaise)) {
    optionSurchargesInr[opt] = paiseToInrInput(paise);
  }
  return {
    uid: makeUid(),
    id: rule.id,
    label: rule.label,
    type: "option_surcharge",
    fieldKey: rule.fieldKey,
    unitPriceInr: "0",
    surchargeInr: "0",
    optionSurchargesInr,
  };
}

/**
 * Compiles Visual Builder draft state into a canonical ServiceDslDocument (best-effort or strict).
 */
function buildDslFromDrafts(
  sections: DraftSection[],
  fields: DraftField[],
  rules: DraftPricingRule[]
): { ok: true; doc: ServiceDslDocument } | { ok: false; error: string } {
  const builtSections: SectionDefinition[] = sections.map((s) => ({
    id: s.id.trim(),
    title: s.title.trim(),
    ...(s.description.trim() ? { description: s.description.trim() } : {}),
    ...(s.collapsible !== undefined ? { collapsible: s.collapsible } : {}),
    ...(s.defaultCollapsed !== undefined
      ? { defaultCollapsed: s.defaultCollapsed }
      : {}),
  }));

  const builtFields: FormFieldDefinition[] = [];
  for (const f of fields) {
    const commonLayout = {
      ...(f.sectionId.trim() ? { sectionId: f.sectionId.trim() } : {}),
      ...(f.advanced.width ? { width: f.advanced.width } : {}),
      ...(f.advanced.visibleWhen ? { visibleWhen: f.advanced.visibleWhen } : {}),
    };

    if (f.type === "info") {
      builtFields.push({
        key: f.key.trim(),
        type: "info",
        title: f.infoTitle.trim() || f.label.trim(),
        body: f.infoBody.trim(),
        ...(f.infoTone !== "info" ? { tone: f.infoTone } : {}),
        ...commonLayout,
      });
      continue;
    }

    const commonInput = {
      key: f.key.trim(),
      label: f.label.trim(),
      required: f.required,
      ...(f.helpText.trim() ? { helpText: f.helpText.trim() } : {}),
      ...commonLayout,
    };
    const withPlaceholder = f.placeholder.trim()
      ? { placeholder: f.placeholder.trim() }
      : {};

    switch (f.type) {
      case "text":
        builtFields.push({
          ...commonInput,
          ...withPlaceholder,
          type: "text",
          ...(f.advanced.minLength !== undefined
            ? { minLength: f.advanced.minLength }
            : {}),
          ...(f.advanced.maxLength !== undefined
            ? { maxLength: f.advanced.maxLength }
            : {}),
          ...(f.advanced.pattern !== undefined
            ? { pattern: f.advanced.pattern }
            : {}),
          ...(f.advanced.patternMessage !== undefined
            ? { patternMessage: f.advanced.patternMessage }
            : {}),
          ...(f.advanced.transform !== undefined
            ? { transform: f.advanced.transform }
            : {}),
          ...(typeof f.advanced.defaultValue === "string"
            ? { defaultValue: f.advanced.defaultValue }
            : {}),
        });
        break;

      case "textarea":
        builtFields.push({
          ...commonInput,
          ...withPlaceholder,
          type: "textarea",
          ...(f.advanced.minLength !== undefined
            ? { minLength: f.advanced.minLength }
            : {}),
          ...(f.advanced.maxLength !== undefined
            ? { maxLength: f.advanced.maxLength }
            : {}),
          ...(f.advanced.rows !== undefined ? { rows: f.advanced.rows } : {}),
          ...(typeof f.advanced.defaultValue === "string"
            ? { defaultValue: f.advanced.defaultValue }
            : {}),
        });
        break;

      case "number": {
        let minVal: number | undefined;
        let maxVal: number | undefined;
        if (f.min.trim() !== "") {
          minVal = Number(f.min.trim());
          if (!Number.isFinite(minVal)) {
            return {
              ok: false,
              error: `Field "${f.label || f.key}": min must be a valid number.`,
            };
          }
        }
        if (f.max.trim() !== "") {
          maxVal = Number(f.max.trim());
          if (!Number.isFinite(maxVal)) {
            return {
              ok: false,
              error: `Field "${f.label || f.key}": max must be a valid number.`,
            };
          }
        }
        builtFields.push({
          ...commonInput,
          ...withPlaceholder,
          type: "number",
          ...(minVal !== undefined ? { min: minVal } : {}),
          ...(maxVal !== undefined ? { max: maxVal } : {}),
          ...(f.advanced.step !== undefined ? { step: f.advanced.step } : {}),
          ...(f.advanced.integerOnly !== undefined
            ? { integerOnly: f.advanced.integerOnly }
            : {}),
          ...(typeof f.advanced.defaultValue === "number"
            ? { defaultValue: f.advanced.defaultValue }
            : {}),
        });
        break;
      }

      case "select":
        builtFields.push({
          ...commonInput,
          ...withPlaceholder,
          type: "select",
          options: parseOptionsText(f.optionsText),
          ...(typeof f.advanced.defaultValue === "string"
            ? { defaultValue: f.advanced.defaultValue }
            : {}),
        });
        break;

      case "radio":
        builtFields.push({
          ...commonInput,
          type: "radio",
          options: parseOptionsText(f.optionsText),
          ...(f.advanced.layout !== undefined
            ? { layout: f.advanced.layout }
            : {}),
          ...(typeof f.advanced.defaultValue === "string"
            ? { defaultValue: f.advanced.defaultValue }
            : {}),
        });
        break;

      case "multiselect":
        builtFields.push({
          ...commonInput,
          type: "multiselect",
          options: parseOptionsText(f.optionsText),
          ...(f.advanced.minSelected !== undefined
            ? { minSelected: f.advanced.minSelected }
            : {}),
          ...(f.advanced.maxSelected !== undefined
            ? { maxSelected: f.advanced.maxSelected }
            : {}),
          ...(Array.isArray(f.advanced.defaultValue)
            ? { defaultValue: f.advanced.defaultValue as string[] }
            : {}),
        });
        break;

      case "checkbox":
        builtFields.push({
          ...commonInput,
          type: "checkbox",
          ...(typeof f.advanced.defaultValue === "boolean"
            ? { defaultValue: f.advanced.defaultValue }
            : {}),
        });
        break;

      case "email":
        builtFields.push({
          ...commonInput,
          ...withPlaceholder,
          type: "email",
          ...(typeof f.advanced.defaultValue === "string"
            ? { defaultValue: f.advanced.defaultValue }
            : {}),
        });
        break;

      case "phone":
        builtFields.push({
          ...commonInput,
          ...withPlaceholder,
          type: "phone",
          ...(f.phoneFormat !== "any" ? { format: f.phoneFormat } : {}),
          ...(typeof f.advanced.defaultValue === "string"
            ? { defaultValue: f.advanced.defaultValue }
            : {}),
        });
        break;

      case "date":
        builtFields.push({
          ...commonInput,
          ...withPlaceholder,
          type: "date",
          ...(f.advanced.minDate !== undefined
            ? { minDate: f.advanced.minDate }
            : {}),
          ...(f.advanced.maxDate !== undefined
            ? { maxDate: f.advanced.maxDate }
            : {}),
          ...(typeof f.advanced.defaultValue === "string"
            ? { defaultValue: f.advanced.defaultValue }
            : {}),
        });
        break;

      case "url":
        builtFields.push({
          ...commonInput,
          ...withPlaceholder,
          type: "url",
          ...(f.advanced.allowedProtocols !== undefined
            ? { allowedProtocols: f.advanced.allowedProtocols }
            : {}),
          ...(typeof f.advanced.defaultValue === "string"
            ? { defaultValue: f.advanced.defaultValue }
            : {}),
        });
        break;

      case "file": {
        const customMimes = f.customMimesText
          .split(",")
          .map((item) => item.trim().toLowerCase())
          .filter((item) => item.length > 0);
        const allowedMimeTypes = Array.from(
          new Set([...f.selectedMimes, ...customMimes])
        );
        const mb = Number(f.maxFileSizeMb.trim());
        if (!Number.isFinite(mb) || mb <= 0) {
          return {
            ok: false,
            error: `File field "${f.label || f.key}": Max file size (MB) must be positive.`,
          };
        }
        const maxFiles = Number.parseInt(f.maxFiles.trim(), 10);
        if (!Number.isFinite(maxFiles) || maxFiles <= 0) {
          return {
            ok: false,
            error: `File field "${f.label || f.key}": Max files must be a positive integer.`,
          };
        }
        builtFields.push({
          ...commonInput,
          type: "file",
          allowedMimeTypes,
          maxFileSizeBytes: Math.round(mb * 1024 * 1024),
          ...(f.advanced.minFiles !== undefined
            ? { minFiles: f.advanced.minFiles }
            : {}),
          maxFiles,
        });
        break;
      }
    }
  }

  const builtRules: PricingRuleDefinition[] = [];
  for (const r of rules) {
    if (r.type === "per_unit" || r.type === "per_file") {
      const unitPricePaise = inrInputToPaise(r.unitPriceInr);
      if (unitPricePaise === null) {
        return {
          ok: false,
          error: `Pricing rule "${r.label || r.id}": Unit price must be a non-negative INR amount.`,
        };
      }
      builtRules.push({
        id: r.id.trim(),
        label: r.label.trim(),
        type: r.type,
        fieldKey: r.fieldKey.trim(),
        unitPricePaise,
      });
    } else if (r.type === "boolean_surcharge") {
      const surchargePaise = inrInputToPaise(r.surchargeInr);
      if (surchargePaise === null) {
        return {
          ok: false,
          error: `Pricing rule "${r.label || r.id}": Surcharge must be a non-negative INR amount.`,
        };
      }
      builtRules.push({
        id: r.id.trim(),
        label: r.label.trim(),
        type: "boolean_surcharge",
        fieldKey: r.fieldKey.trim(),
        surchargePaise,
      });
    } else {
      const targetField = builtFields.find((f) => f.key === r.fieldKey.trim());
      const optionSurchargesPaise: Record<string, number> = {};
      const validOpts =
        targetField &&
        (targetField.type === "select" ||
          targetField.type === "radio" ||
          targetField.type === "multiselect")
          ? targetField.options
          : [];
      for (const opt of validOpts) {
        const rawInr = r.optionSurchargesInr[opt] ?? "0";
        const paise = inrInputToPaise(rawInr || "0");
        if (paise === null) {
          return {
            ok: false,
            error: `Pricing rule "${r.label || r.id}": Invalid surcharge for option "${opt}".`,
          };
        }
        optionSurchargesPaise[opt] = paise;
      }
      builtRules.push({
        id: r.id.trim(),
        label: r.label.trim(),
        type: "option_surcharge",
        fieldKey: r.fieldKey.trim(),
        optionSurchargesPaise,
      });
    }
  }

  return {
    ok: true,
    doc: {
      version: SERVICE_DSL_VERSION,
      sections: builtSections,
      fields: builtFields,
      pricingRules: builtRules,
    },
  };
}

/**
 * Create/Edit modal for configuring service metadata, dynamic form fields, sections,
 * and pricing rules using either Visual Builder or direct Service Schema DSL JSON.
 */
export function ServiceEditorDialog({
  open,
  service,
  featuredCount = 0,
  onOpenChange,
  onSaved,
}: ServiceEditorDialogProps) {
  const isEditing = Boolean(service);
  const initialDsl: ServiceDslDocument = service
    ? parseServiceDsl(service.form_schema, service.pricing_rules)
    : {
        version: SERVICE_DSL_VERSION,
        sections: [],
        fields: [],
        pricingRules: [],
      };

  const [name, setName] = useState(service?.name ?? "");
  const [slug, setSlug] = useState(service?.slug ?? "");
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(
    Boolean(service)
  );
  const [description, setDescription] = useState(service?.description ?? "");
  const [basePriceInr, setBasePriceInr] = useState(
    service ? paiseToInrInput(service.base_price_paise) : "50"
  );
  const [estimatedTurnaround, setEstimatedTurnaround] = useState(
    service?.estimated_turnaround ?? "Same day"
  );
  const [displayOrder, setDisplayOrder] = useState(
    service ? String(service.display_order) : "0"
  );
  const [isActive, setIsActive] = useState(service?.is_active ?? true);
  const [isCollectibleOnline, setIsCollectibleOnline] = useState(
    service?.is_collectible_online ?? true
  );
  const [isFeatured, setIsFeatured] = useState(service?.is_featured ?? false);
  const pinLimitReached = !isFeatured && featuredCount >= MAX_FEATURED_SERVICES;

  // Dual-mode state
  const [editorMode, setEditorMode] = useState<EditorMode>("visual");
  const [sections, setSections] = useState<DraftSection[]>(() =>
    initialDsl.sections.map(toDraftSection)
  );
  const [fields, setFields] = useState<DraftField[]>(() =>
    initialDsl.fields.map(toDraftField)
  );
  const [rules, setRules] = useState<DraftPricingRule[]>(() =>
    initialDsl.pricingRules.map(toDraftRule)
  );

  // Canonical last-valid DSL + live JSON buffer
  const [canonicalDsl, setCanonicalDsl] =
    useState<ServiceDslDocument>(initialDsl);
  const [jsonText, setJsonText] = useState<string>(() =>
    formatServiceDslJson(initialDsl)
  );
  const [jsonDiagnostics, setJsonDiagnostics] = useState<
    ServiceDslDiagnostic[]
  >([]);
  const [jsonDirtyInvalid, setJsonDirtyInvalid] = useState(false);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const validationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (validationTimerRef.current) {
        clearTimeout(validationTimerRef.current);
      }
    };
  }, []);

  function hydrateVisualFromDsl(doc: ServiceDslDocument) {
    setSections(doc.sections.map(toDraftSection));
    setFields(doc.fields.map(toDraftField));
    setRules(doc.pricingRules.map(toDraftRule));
  }

  function handleJsonTextChange(nextText: string) {
    setJsonText(nextText);
    setErrorMessage(null);

    if (validationTimerRef.current) {
      clearTimeout(validationTimerRef.current);
    }

    validationTimerRef.current = setTimeout(() => {
      const result = validateServiceDsl(nextText);
      if (result.ok) {
        setJsonDiagnostics([]);
        setJsonDirtyInvalid(false);
        setCanonicalDsl(result.document);
        hydrateVisualFromDsl(result.document);
      } else {
        setJsonDiagnostics(result.diagnostics);
        setJsonDirtyInvalid(true);
      }
    }, 180);
  }

  function handleModeSwitch(nextMode: EditorMode) {
    if (nextMode === editorMode) return;
    setErrorMessage(null);

    // Leaving JSON mode: validate immediately
    if (editorMode === "json") {
      if (validationTimerRef.current) {
        clearTimeout(validationTimerRef.current);
        validationTimerRef.current = null;
      }
      const check = validateServiceDsl(jsonText);
      if (!check.ok) {
        setJsonDiagnostics(check.diagnostics);
        setJsonDirtyInvalid(true);
        setErrorMessage(
          `Fix ${check.diagnostics.length} JSON error${check.diagnostics.length === 1 ? "" : "s"} or click "Revert to last valid" before switching modes.`
        );
        return;
      }
      setJsonDiagnostics([]);
      setJsonDirtyInvalid(false);
      setCanonicalDsl(check.document);
      hydrateVisualFromDsl(check.document);
      setEditorMode(nextMode);
      return;
    }

    // Leaving Visual mode -> sync Visual drafts into JSON / Preview
    if (editorMode === "visual") {
      const built = buildDslFromDrafts(sections, fields, rules);
      if (!built.ok) {
        setErrorMessage(built.error);
        return;
      }
      const formatted = formatServiceDslJson(built.doc);
      setJsonText(formatted);
      const check = validateServiceDsl(built.doc);
      if (check.ok) {
        setCanonicalDsl(check.document);
        setJsonDiagnostics([]);
        setJsonDirtyInvalid(false);
      } else {
        setCanonicalDsl(built.doc);
        setJsonDiagnostics(check.diagnostics);
        setJsonDirtyInvalid(true);
      }
      setEditorMode(nextMode);
      return;
    }

    // Leaving Preview mode
    setEditorMode(nextMode);
  }

  function handleInsertSnippet(nextDoc: ServiceDslDocument) {
    const formatted = formatServiceDslJson(nextDoc);
    setCanonicalDsl(nextDoc);
    setJsonText(formatted);
    setJsonDiagnostics([]);
    setJsonDirtyInvalid(false);
    hydrateVisualFromDsl(nextDoc);
  }

  function handleFormatJson() {
    const check = validateServiceDsl(jsonText);
    if (!check.ok) {
      setJsonDiagnostics(check.diagnostics);
      return;
    }
    setCanonicalDsl(check.document);
    setJsonText(formatServiceDslJson(check.document));
    setJsonDiagnostics([]);
    setJsonDirtyInvalid(false);
  }

  function handleDiscardInvalidJson() {
    setJsonText(formatServiceDslJson(canonicalDsl));
    setJsonDiagnostics([]);
    setJsonDirtyInvalid(false);
    setErrorMessage(null);
  }

  function updateSection(uid: string, patch: Partial<DraftSection>) {
    setSections((prev) =>
      prev.map((item) => (item.uid === uid ? { ...item, ...patch } : item))
    );
  }

  function removeSection(uid: string) {
    const removed = sections.find((s) => s.uid === uid);
    setSections((prev) => prev.filter((item) => item.uid !== uid));
    if (removed) {
      setFields((prev) =>
        prev.map((f) =>
          f.sectionId === removed.id ? { ...f, sectionId: "" } : f
        )
      );
    }
  }

  function updateField(uid: string, patch: Partial<DraftField>) {
    setFields((prev) =>
      prev.map((item) => (item.uid === uid ? { ...item, ...patch } : item))
    );
  }

  function moveField(index: number, direction: -1 | 1) {
    setFields((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
  }

  function removeField(uid: string) {
    setFields((prev) => prev.filter((item) => item.uid !== uid));
  }

  function addPricingRule() {
    const defaultType: PricingRuleDefinition["type"] = "per_unit";
    const matchingFields = fields.filter((f) => f.type === "number");
    const firstKey = matchingFields[0]?.key ?? "";
    setRules((prev) => [
      ...prev,
      {
        uid: makeUid(),
        id: `rule_${prev.length + 1}`,
        label: "",
        type: defaultType,
        fieldKey: firstKey,
        unitPriceInr: "0",
        surchargeInr: "0",
        optionSurchargesInr: {},
      },
    ]);
  }

  function updateRule(uid: string, patch: Partial<DraftPricingRule>) {
    setRules((prev) =>
      prev.map((item) => (item.uid === uid ? { ...item, ...patch } : item))
    );
  }

  function removeRule(uid: string) {
    setRules((prev) => prev.filter((item) => item.uid !== uid));
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    const basePricePaise = inrInputToPaise(basePriceInr);
    if (basePricePaise === null) {
      setErrorMessage("Base price must be a non-negative INR amount.");
      return;
    }

    const parsedOrder = Number.parseInt(displayOrder.trim() || "0", 10);
    if (!Number.isFinite(parsedOrder)) {
      setErrorMessage("Display order must be an integer.");
      return;
    }

    let validatedDoc: ServiceDslDocument;

    if (editorMode === "json") {
      const check = validateServiceDsl(jsonText);
      if (!check.ok) {
        setJsonDiagnostics(check.diagnostics);
        setJsonDirtyInvalid(true);
        setErrorMessage(
          check.diagnostics[0]?.message ?? "Invalid Service Schema DSL JSON."
        );
        return;
      }
      validatedDoc = check.document;
    } else if (editorMode === "preview") {
      const check = validateServiceDsl(canonicalDsl);
      if (!check.ok) {
        setErrorMessage(
          check.diagnostics[0]?.message ?? "Invalid Service Schema DSL."
        );
        return;
      }
      validatedDoc = check.document;
    } else {
      const built = buildDslFromDrafts(sections, fields, rules);
      if (!built.ok) {
        setErrorMessage(built.error);
        return;
      }
      const check = validateServiceDsl(built.doc);
      if (!check.ok) {
        setErrorMessage(
          check.diagnostics[0]?.message ?? "Invalid service configuration."
        );
        return;
      }
      validatedDoc = check.document;
    }

    const stored = toStoredServiceColumns(validatedDoc);

    setIsSaving(true);
    try {
      const endpoint = isEditing
        ? `/api/admin/services/${service!.id}`
        : "/api/admin/services";
      const method = isEditing ? "PATCH" : "POST";

      const response = await fetch(endpoint, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          slug: slug.trim(),
          description: description.trim(),
          basePricePaise,
          estimatedTurnaround: estimatedTurnaround.trim(),
          displayOrder: parsedOrder,
          isActive,
          isCollectibleOnline,
          isFeatured,
          dsl: validatedDoc,
          formSchema: stored.formSchema,
          pricingRules: stored.pricingRules,
        }),
      });

      const payload = (await response.json().catch(() => null)) as {
        service?: ServiceRecord;
        error?: string;
        fieldErrors?: Record<string, string[]>;
        diagnostics?: ServiceDslDiagnostic[];
      } | null;

      if (!response.ok) {
        if (payload?.diagnostics && payload.diagnostics.length > 0) {
          setJsonDiagnostics(payload.diagnostics);
        }
        setErrorMessage(
          extractApiError(payload, "Failed to save service configuration.")
        );
        return;
      }

      toast.success(isEditing ? "Service updated." : "Service created.");
      onOpenChange(false);
      onSaved();
    } catch {
      setErrorMessage("Network error while saving service.");
    } finally {
      setIsSaving(false);
    }
  }

  const sectionSelectItems = [
    { value: "__none__", label: "Default (Unsectioned)" },
    ...sections
      .filter((s) => s.id.trim().length > 0)
      .map((s) => ({
        value: s.id.trim(),
        label: s.title.trim() ? `${s.title.trim()} (${s.id.trim()})` : s.id.trim(),
      })),
  ];

  const previewBasePricePaise = inrInputToPaise(basePriceInr) ?? 0;

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && isSaving) return;
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent
        className={cn(
          "max-h-[90vh] overflow-y-auto overscroll-contain",
          editorMode === "visual" ? "sm:max-w-3xl" : "sm:max-w-5xl"
        )}
      >
        <DialogHeader>
          <DialogTitle>
            {isEditing ? `Edit Service: ${service?.name}` : "Create New Service"}
          </DialogTitle>
          <DialogDescription>
            Configure base pricing, customer form fields, sections, conditional
            logic, and dynamic pricing rules via Visual Builder or strict JSON
            DSL.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex flex-col gap-5">
          {errorMessage ? (
            <Alert variant="destructive">
              <AlertCircleIcon aria-hidden="true" />
              <AlertTitle>Configuration error</AlertTitle>
              <AlertDescription>{errorMessage}</AlertDescription>
            </Alert>
          ) : null}

          <FieldGroup>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="svc-name">Service Name</FieldLabel>
                <Input
                  id="svc-name"
                  autoComplete="off"
                  placeholder="e.g., PAN Card Correction"
                  value={name}
                  onChange={(event) => {
                    const nextName = event.target.value;
                    setName(nextName);
                    if (!isEditing && !slugManuallyEdited) {
                      setSlug(slugifyServiceName(nextName));
                    }
                  }}
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="svc-slug">Slug</FieldLabel>
                <Input
                  id="svc-slug"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="pan-card-correction"
                  value={slug}
                  onChange={(event) => {
                    setSlugManuallyEdited(true);
                    setSlug(event.target.value);
                  }}
                  required
                />
                <FieldDescription>
                  Lowercase letters, numbers, and single hyphens.
                </FieldDescription>
              </Field>
            </div>

            <Field>
              <FieldLabel htmlFor="svc-description">Description</FieldLabel>
              <Textarea
                id="svc-description"
                autoComplete="off"
                rows={2}
                placeholder="Explain what this service covers and what documents are needed."
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            </Field>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Field>
                <FieldLabel htmlFor="svc-base-price">
                  Base Price (INR)
                </FieldLabel>
                <Input
                  id="svc-base-price"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  value={basePriceInr}
                  onChange={(event) => setBasePriceInr(event.target.value)}
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="svc-turnaround">
                  Estimated Turnaround
                </FieldLabel>
                <Input
                  id="svc-turnaround"
                  autoComplete="off"
                  placeholder="e.g., 2 hours / Same day"
                  value={estimatedTurnaround}
                  onChange={(event) =>
                    setEstimatedTurnaround(event.target.value)
                  }
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="svc-order">Display Order</FieldLabel>
                <Input
                  id="svc-order"
                  type="number"
                  inputMode="numeric"
                  step="1"
                  value={displayOrder}
                  onChange={(event) => setDisplayOrder(event.target.value)}
                />
              </Field>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Field orientation="horizontal" className="rounded-lg border p-3">
                <Switch
                  id="svc-active"
                  checked={isActive}
                  onCheckedChange={setIsActive}
                />
                <div className="flex flex-col gap-0.5">
                  <FieldLabel htmlFor="svc-active">
                    Active on Storefront
                  </FieldLabel>
                  <FieldDescription>
                    Disabled services are hidden from customers.
                  </FieldDescription>
                </div>
              </Field>
              <Field orientation="horizontal" className="rounded-lg border p-3">
                <Switch
                  id="svc-online"
                  checked={isCollectibleOnline}
                  onCheckedChange={setIsCollectibleOnline}
                />
                <div className="flex flex-col gap-0.5">
                  <FieldLabel htmlFor="svc-online">
                    Collectible Online
                  </FieldLabel>
                  <FieldDescription>
                    When enabled, staff upload deliverables before completion.
                  </FieldDescription>
                </div>
              </Field>
              <Field orientation="horizontal" className="rounded-lg border p-3">
                <Switch
                  id="svc-featured"
                  checked={isFeatured}
                  disabled={pinLimitReached}
                  onCheckedChange={setIsFeatured}
                />
                <div className="flex flex-col gap-0.5">
                  <FieldLabel htmlFor="svc-featured">
                    Pin as Featured
                  </FieldLabel>
                  <FieldDescription>
                    {pinLimitReached
                      ? `Maximum ${MAX_FEATURED_SERVICES} services pinned. Unpin one first.`
                      : "Show in Featured Services on the landing page."}
                  </FieldDescription>
                </div>
              </Field>
            </div>
          </FieldGroup>

          <Separator />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold">
                Form Schema & Pricing Configuration
              </h3>
              <p className="text-xs text-muted-foreground">
                Switch seamlessly between Visual Builder, strict JSON DSL, and
                interactive Preview.
              </p>
            </div>
            <Tabs
              value={editorMode}
              onValueChange={(nextVal) =>
                handleModeSwitch(nextVal as EditorMode)
              }
            >
              <TabsList>
                <TabsTrigger value="visual">
                  <LayoutListIcon aria-hidden="true" />
                  Visual
                </TabsTrigger>
                <TabsTrigger value="json">
                  <Code2Icon aria-hidden="true" />
                  JSON DSL
                </TabsTrigger>
                <TabsTrigger value="preview">
                  <EyeIcon aria-hidden="true" />
                  Preview
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>

          {editorMode === "json" ? (
            <ServiceDslEditor
              value={jsonText}
              onChange={handleJsonTextChange}
              diagnostics={jsonDiagnostics}
              canonicalDoc={canonicalDsl}
              isValid={jsonDiagnostics.length === 0 && !jsonDirtyInvalid}
              onInsertSnippet={handleInsertSnippet}
              onFormat={handleFormatJson}
              onDiscardInvalid={handleDiscardInvalidJson}
              hasUnsyncedInvalidChanges={jsonDirtyInvalid}
            />
          ) : editorMode === "preview" ? (
            <ServiceDslPreview
              serviceName={name}
              basePricePaise={previewBasePricePaise}
              dsl={canonicalDsl}
            />
          ) : (
            <div className="flex flex-col gap-5">
              {/* Sections Builder */}
              <section className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold">
                      Form Sections ({sections.length})
                    </h4>
                    <p className="text-xs text-muted-foreground">
                      Optional headings to group related fields on the customer
                      form.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setSections((prev) => [
                        ...prev,
                        createEmptyDraftSection(prev.length),
                      ])
                    }
                  >
                    <PlusIcon data-icon="inline-start" aria-hidden="true" />
                    Add Section
                  </Button>
                </div>

                {sections.length > 0 ? (
                  <div className="flex flex-col gap-2.5">
                    {sections.map((section, idx) => (
                      <div
                        key={section.uid}
                        className="flex flex-col gap-2.5 rounded-lg border bg-muted/20 p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <Badge variant="outline">Section #{idx + 1}</Badge>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label={`Remove section ${idx + 1}`}
                            onClick={() => removeSection(section.uid)}
                          >
                            <Trash2Icon aria-hidden="true" />
                          </Button>
                        </div>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                          <Field>
                            <FieldLabel htmlFor={`sec-title-${section.uid}`}>
                              Title
                            </FieldLabel>
                            <Input
                              id={`sec-title-${section.uid}`}
                              autoComplete="off"
                              placeholder="e.g., Candidate Details"
                              value={section.title}
                              onChange={(event) => {
                                const nextTitle = event.target.value;
                                updateSection(section.uid, {
                                  title: nextTitle,
                                  ...(!section.idManuallyEdited
                                    ? { id: keyifyLabel(nextTitle) }
                                    : {}),
                                });
                              }}
                              required
                            />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor={`sec-id-${section.uid}`}>
                              Section ID
                            </FieldLabel>
                            <Input
                              id={`sec-id-${section.uid}`}
                              autoComplete="off"
                              spellCheck={false}
                              className="font-mono"
                              placeholder="candidate_details"
                              value={section.id}
                              onChange={(event) =>
                                updateSection(section.uid, {
                                  id: event.target.value,
                                  idManuallyEdited: true,
                                })
                              }
                              required
                            />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor={`sec-desc-${section.uid}`}>
                              Description
                            </FieldLabel>
                            <Input
                              id={`sec-desc-${section.uid}`}
                              autoComplete="off"
                              placeholder="Optional section subtitle"
                              value={section.description}
                              onChange={(event) =>
                                updateSection(section.uid, {
                                  description: event.target.value,
                                })
                              }
                            />
                          </Field>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
              </section>

              <Separator />

              {/* Form Fields Builder */}
              <section className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold">
                      Form Fields Builder ({fields.length})
                    </h4>
                    <p className="text-xs text-muted-foreground">
                      Define the inputs and document upload slots customers
                      complete.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setFields((prev) => [
                        ...prev,
                        createEmptyDraftField(prev.length),
                      ])
                    }
                  >
                    <PlusIcon data-icon="inline-start" aria-hidden="true" />
                    Add Field
                  </Button>
                </div>

                {fields.length === 0 ? (
                  <div className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                    No custom form fields configured. Customers will only
                    provide contact details and optional notes.
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    {fields.map((field, index) => {
                      const hasAdvancedJson = Boolean(
                        field.advanced.visibleWhen ||
                          field.advanced.pattern ||
                          field.advanced.width === "half" ||
                          field.advanced.transform ||
                          field.advanced.integerOnly ||
                          field.advanced.minDate ||
                          field.advanced.maxDate
                      );

                      return (
                        <div
                          key={field.uid}
                          className="flex flex-col gap-3 rounded-lg border bg-muted/20 p-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge variant="outline">
                                Field #{index + 1}
                              </Badge>
                              <span
                                translate="no"
                                className="font-mono text-xs text-muted-foreground"
                              >
                                {field.key || "unnamed"}
                              </span>
                              {field.advanced.visibleWhen ? (
                                <Badge variant="secondary">Conditional</Badge>
                              ) : null}
                              {field.advanced.pattern ? (
                                <Badge variant="secondary">Regex</Badge>
                              ) : null}
                              {field.advanced.width === "half" ? (
                                <Badge variant="secondary">Half-width</Badge>
                              ) : null}
                            </div>
                            <div className="flex items-center gap-1">
                              {hasAdvancedJson ? (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="xs"
                                  onClick={() => handleModeSwitch("json")}
                                >
                                  Edit in JSON
                                </Button>
                              ) : null}
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                aria-label={`Move field ${index + 1} up`}
                                disabled={index === 0}
                                onClick={() => moveField(index, -1)}
                              >
                                <ArrowUpIcon aria-hidden="true" />
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                aria-label={`Move field ${index + 1} down`}
                                disabled={index === fields.length - 1}
                                onClick={() => moveField(index, 1)}
                              >
                                <ArrowDownIcon aria-hidden="true" />
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                aria-label={`Remove field ${index + 1}`}
                                onClick={() => removeField(field.uid)}
                              >
                                <Trash2Icon aria-hidden="true" />
                              </Button>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                            <Field>
                              <FieldLabel htmlFor={`fld-label-${field.uid}`}>
                                {field.type === "info" ? "Title" : "Label"}
                              </FieldLabel>
                              <Input
                                id={`fld-label-${field.uid}`}
                                autoComplete="off"
                                placeholder={
                                  field.type === "info"
                                    ? "e.g., Important Notice"
                                    : "e.g., Page Count"
                                }
                                value={
                                  field.type === "info"
                                    ? field.infoTitle
                                    : field.label
                                }
                                onChange={(event) => {
                                  const nextVal = event.target.value;
                                  updateField(field.uid, {
                                    ...(field.type === "info"
                                      ? { infoTitle: nextVal, label: nextVal }
                                      : { label: nextVal }),
                                    ...(!field.keyManuallyEdited
                                      ? { key: keyifyLabel(nextVal) }
                                      : {}),
                                  });
                                }}
                                required
                              />
                            </Field>

                            <Field>
                              <FieldLabel htmlFor={`fld-key-${field.uid}`}>
                                Field Key
                              </FieldLabel>
                              <Input
                                id={`fld-key-${field.uid}`}
                                autoComplete="off"
                                spellCheck={false}
                                className="font-mono"
                                placeholder="page_count"
                                value={field.key}
                                onChange={(event) =>
                                  updateField(field.uid, {
                                    key: event.target.value,
                                    keyManuallyEdited: true,
                                  })
                                }
                                required
                              />
                            </Field>

                            <Field>
                              <FieldLabel htmlFor={`fld-type-${field.uid}`}>
                                Type
                              </FieldLabel>
                              <Select
                                items={FIELD_TYPE_ITEMS}
                                value={field.type}
                                onValueChange={(value) => {
                                  if (!value) return;
                                  updateField(field.uid, {
                                    type: value as FormFieldType,
                                  });
                                }}
                              >
                                <SelectTrigger
                                  id={`fld-type-${field.uid}`}
                                  className="w-full"
                                >
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent alignItemWithTrigger={false}>
                                  <SelectGroup>
                                    {FIELD_TYPE_ITEMS.map((item) => (
                                      <SelectItem
                                        key={item.value}
                                        value={item.value}
                                      >
                                        {item.label}
                                      </SelectItem>
                                    ))}
                                  </SelectGroup>
                                </SelectContent>
                              </Select>
                            </Field>

                            {field.type !== "info" ? (
                              <Field
                                orientation="horizontal"
                                className="items-end pb-1"
                              >
                                <Switch
                                  id={`fld-req-${field.uid}`}
                                  checked={field.required}
                                  onCheckedChange={(checked) =>
                                    updateField(field.uid, {
                                      required: checked,
                                    })
                                  }
                                />
                                <FieldLabel htmlFor={`fld-req-${field.uid}`}>
                                  Required
                                </FieldLabel>
                              </Field>
                            ) : (
                              <Field>
                                <FieldLabel htmlFor={`fld-tone-${field.uid}`}>
                                  Tone
                                </FieldLabel>
                                <Select
                                  items={INFO_TONE_ITEMS}
                                  value={field.infoTone}
                                  onValueChange={(value) => {
                                    if (!value) return;
                                    updateField(field.uid, {
                                      infoTone: value as
                                        | "info"
                                        | "warning"
                                        | "note",
                                    });
                                  }}
                                >
                                  <SelectTrigger
                                    id={`fld-tone-${field.uid}`}
                                    className="w-full"
                                  >
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent alignItemWithTrigger={false}>
                                    <SelectGroup>
                                      {INFO_TONE_ITEMS.map((item) => (
                                        <SelectItem
                                          key={item.value}
                                          value={item.value}
                                        >
                                          {item.label}
                                        </SelectItem>
                                      ))}
                                    </SelectGroup>
                                  </SelectContent>
                                </Select>
                              </Field>
                            )}
                          </div>

                          {sections.length > 0 ? (
                            <Field className="max-w-xs">
                              <FieldLabel htmlFor={`fld-sec-${field.uid}`}>
                                Section
                              </FieldLabel>
                              <Select
                                items={sectionSelectItems}
                                value={field.sectionId || "__none__"}
                                onValueChange={(value) =>
                                  updateField(field.uid, {
                                    sectionId:
                                      !value || value === "__none__"
                                        ? ""
                                        : value,
                                  })
                                }
                              >
                                <SelectTrigger
                                  id={`fld-sec-${field.uid}`}
                                  className="w-full"
                                >
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent alignItemWithTrigger={false}>
                                  <SelectGroup>
                                    {sectionSelectItems.map((item) => (
                                      <SelectItem
                                        key={item.value}
                                        value={item.value}
                                      >
                                        {item.label}
                                      </SelectItem>
                                    ))}
                                  </SelectGroup>
                                </SelectContent>
                              </Select>
                            </Field>
                          ) : null}

                          {field.type === "info" ? (
                            <Field>
                              <FieldLabel htmlFor={`fld-body-${field.uid}`}>
                                Callout Body
                              </FieldLabel>
                              <Textarea
                                id={`fld-body-${field.uid}`}
                                rows={2}
                                placeholder="Plain-text instructions displayed to customers."
                                value={field.infoBody}
                                onChange={(event) =>
                                  updateField(field.uid, {
                                    infoBody: event.target.value,
                                  })
                                }
                                required
                              />
                            </Field>
                          ) : (
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                              {field.type === "text" ||
                              field.type === "number" ||
                              field.type === "textarea" ||
                              field.type === "email" ||
                              field.type === "phone" ||
                              field.type === "date" ||
                              field.type === "url" ||
                              field.type === "select" ? (
                                <Field>
                                  <FieldLabel htmlFor={`fld-ph-${field.uid}`}>
                                    Placeholder
                                  </FieldLabel>
                                  <Input
                                    id={`fld-ph-${field.uid}`}
                                    value={field.placeholder}
                                    onChange={(event) =>
                                      updateField(field.uid, {
                                        placeholder: event.target.value,
                                      })
                                    }
                                  />
                                </Field>
                              ) : null}
                              <Field>
                                <FieldLabel htmlFor={`fld-help-${field.uid}`}>
                                  Help Text
                                </FieldLabel>
                                <Input
                                  id={`fld-help-${field.uid}`}
                                  value={field.helpText}
                                  onChange={(event) =>
                                    updateField(field.uid, {
                                      helpText: event.target.value,
                                    })
                                  }
                                />
                              </Field>
                            </div>
                          )}

                          {field.type === "phone" ? (
                            <Field className="max-w-xs">
                              <FieldLabel htmlFor={`fld-pfmt-${field.uid}`}>
                                Phone Format
                              </FieldLabel>
                              <Select
                                items={PHONE_FORMAT_ITEMS}
                                value={field.phoneFormat}
                                onValueChange={(value) => {
                                  if (!value) return;
                                  updateField(field.uid, {
                                    phoneFormat: value as "any" | "in_mobile",
                                  });
                                }}
                              >
                                <SelectTrigger
                                  id={`fld-pfmt-${field.uid}`}
                                  className="w-full"
                                >
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent alignItemWithTrigger={false}>
                                  <SelectGroup>
                                    {PHONE_FORMAT_ITEMS.map((item) => (
                                      <SelectItem
                                        key={item.value}
                                        value={item.value}
                                      >
                                        {item.label}
                                      </SelectItem>
                                    ))}
                                  </SelectGroup>
                                </SelectContent>
                              </Select>
                            </Field>
                          ) : null}

                          {field.type === "number" ? (
                            <div className="grid grid-cols-2 gap-3">
                              <Field>
                                <FieldLabel htmlFor={`fld-min-${field.uid}`}>
                                  Min Value
                                </FieldLabel>
                                <Input
                                  id={`fld-min-${field.uid}`}
                                  type="number"
                                  value={field.min}
                                  onChange={(event) =>
                                    updateField(field.uid, {
                                      min: event.target.value,
                                    })
                                  }
                                />
                              </Field>
                              <Field>
                                <FieldLabel htmlFor={`fld-max-${field.uid}`}>
                                  Max Value
                                </FieldLabel>
                                <Input
                                  id={`fld-max-${field.uid}`}
                                  type="number"
                                  value={field.max}
                                  onChange={(event) =>
                                    updateField(field.uid, {
                                      max: event.target.value,
                                    })
                                  }
                                />
                              </Field>
                            </div>
                          ) : null}

                          {field.type === "select" ||
                          field.type === "radio" ||
                          field.type === "multiselect" ? (
                            <Field>
                              <FieldLabel htmlFor={`fld-opts-${field.uid}`}>
                                Options (comma- or newline-separated)
                              </FieldLabel>
                              <Textarea
                                id={`fld-opts-${field.uid}`}
                                rows={2}
                                placeholder="Standard, Express, Priority"
                                value={field.optionsText}
                                onChange={(event) =>
                                  updateField(field.uid, {
                                    optionsText: event.target.value,
                                  })
                                }
                              />
                            </Field>
                          ) : null}

                          {field.type === "file" ? (
                            <div className="flex flex-col gap-3 rounded-md border bg-background p-3">
                              <FieldSet>
                                <FieldLegend variant="label">
                                  Allowed File Types
                                </FieldLegend>
                                <FieldGroup className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                                  {COMMON_MIME_OPTIONS.map((opt) => {
                                    const checked =
                                      field.selectedMimes.includes(opt.mime);
                                    const checkId = `fld-mime-${field.uid}-${opt.label}`;
                                    return (
                                      <Field
                                        key={opt.mime}
                                        orientation="horizontal"
                                      >
                                        <Checkbox
                                          id={checkId}
                                          checked={checked}
                                          onCheckedChange={(isChecked) => {
                                            const next = isChecked
                                              ? Array.from(
                                                  new Set([
                                                    ...field.selectedMimes,
                                                    opt.mime,
                                                  ])
                                                )
                                              : field.selectedMimes.filter(
                                                  (m) => m !== opt.mime
                                                );
                                            updateField(field.uid, {
                                              selectedMimes: next,
                                            });
                                          }}
                                        />
                                        <FieldLabel
                                          htmlFor={checkId}
                                          className="font-normal"
                                        >
                                          {opt.label}
                                        </FieldLabel>
                                      </Field>
                                    );
                                  })}
                                </FieldGroup>
                              </FieldSet>

                              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                                <Field>
                                  <FieldLabel
                                    htmlFor={`fld-cmime-${field.uid}`}
                                  >
                                    Extra MIME Types
                                  </FieldLabel>
                                  <Input
                                    id={`fld-cmime-${field.uid}`}
                                    autoComplete="off"
                                    spellCheck={false}
                                    placeholder="image/webp"
                                    value={field.customMimesText}
                                    onChange={(event) =>
                                      updateField(field.uid, {
                                        customMimesText: event.target.value,
                                      })
                                    }
                                  />
                                </Field>
                                <Field>
                                  <FieldLabel
                                    htmlFor={`fld-maxmb-${field.uid}`}
                                  >
                                    Max File Size (MB)
                                  </FieldLabel>
                                  <Input
                                    id={`fld-maxmb-${field.uid}`}
                                    type="number"
                                    inputMode="decimal"
                                    min="0.1"
                                    step="0.1"
                                    value={field.maxFileSizeMb}
                                    onChange={(event) =>
                                      updateField(field.uid, {
                                        maxFileSizeMb: event.target.value,
                                      })
                                    }
                                  />
                                </Field>
                                <Field>
                                  <FieldLabel
                                    htmlFor={`fld-maxfiles-${field.uid}`}
                                  >
                                    Max Files
                                  </FieldLabel>
                                  <Input
                                    id={`fld-maxfiles-${field.uid}`}
                                    type="number"
                                    inputMode="numeric"
                                    min="1"
                                    step="1"
                                    value={field.maxFiles}
                                    onChange={(event) =>
                                      updateField(field.uid, {
                                        maxFiles: event.target.value,
                                      })
                                    }
                                  />
                                </Field>
                              </div>
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              <Separator />

              {/* Pricing Rules Builder */}
              <section className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold">
                      Pricing Rules Builder ({rules.length})
                    </h4>
                    <p className="text-xs text-muted-foreground">
                      Add dynamic surcharges tied to number, select, radio,
                      multi-select, checkbox, or file fields.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={addPricingRule}
                  >
                    <PlusIcon data-icon="inline-start" aria-hidden="true" />
                    Add Rule
                  </Button>
                </div>

                {rules.length === 0 ? (
                  <div className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                    No dynamic pricing rules. Service uses base price only.
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    {rules.map((rule, index) => {
                      const expectedTypes =
                        EXPECTED_FIELD_TYPES_BY_RULE[rule.type];
                      const expectedLabel = expectedTypes.join(" / ");
                      const compatibleFields = fields.filter(
                        (f) =>
                          expectedTypes.includes(f.type) &&
                          f.key.trim().length > 0
                      );
                      const fieldSelectItems =
                        compatibleFields.length > 0
                          ? compatibleFields.map((f) => ({
                              value: f.key.trim(),
                              label: f.label.trim()
                                ? `${f.label.trim()} (${f.key.trim()})`
                                : f.key.trim(),
                            }))
                          : [
                              {
                                value: "__none__",
                                label: `No ${expectedLabel} fields`,
                              },
                            ];

                      const selectedOptionField = fields.find(
                        (f) => f.key.trim() === rule.fieldKey.trim()
                      );
                      const optionFieldChoices =
                        rule.type === "option_surcharge" && selectedOptionField
                          ? parseOptionsText(selectedOptionField.optionsText)
                          : [];

                      return (
                        <div
                          key={rule.uid}
                          className="flex flex-col gap-3 rounded-lg border bg-muted/20 p-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <Badge variant="outline">Rule #{index + 1}</Badge>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              aria-label={`Remove pricing rule ${index + 1}`}
                              onClick={() => removeRule(rule.uid)}
                            >
                              <Trash2Icon aria-hidden="true" />
                            </Button>
                          </div>

                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                            <Field>
                              <FieldLabel htmlFor={`rule-label-${rule.uid}`}>
                                Rule Label
                              </FieldLabel>
                              <Input
                                id={`rule-label-${rule.uid}`}
                                autoComplete="off"
                                placeholder="e.g., Extra Color Pages"
                                value={rule.label}
                                onChange={(event) =>
                                  updateRule(rule.uid, {
                                    label: event.target.value,
                                  })
                                }
                                required
                              />
                            </Field>

                            <Field>
                              <FieldLabel htmlFor={`rule-type-${rule.uid}`}>
                                Rule Type
                              </FieldLabel>
                              <Select
                                items={RULE_TYPE_ITEMS}
                                value={rule.type}
                                onValueChange={(value) => {
                                  if (!value) return;
                                  const nextType =
                                    value as PricingRuleDefinition["type"];
                                  const nextExpected =
                                    EXPECTED_FIELD_TYPES_BY_RULE[nextType];
                                  const firstCompatible = fields.find(
                                    (f) =>
                                      nextExpected.includes(f.type) &&
                                      f.key.trim().length > 0
                                  );
                                  updateRule(rule.uid, {
                                    type: nextType,
                                    fieldKey: firstCompatible?.key.trim() ?? "",
                                  });
                                }}
                              >
                                <SelectTrigger
                                  id={`rule-type-${rule.uid}`}
                                  className="w-full"
                                >
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent alignItemWithTrigger={false}>
                                  <SelectGroup>
                                    {RULE_TYPE_ITEMS.map((item) => (
                                      <SelectItem
                                        key={item.value}
                                        value={item.value}
                                      >
                                        {item.label}
                                      </SelectItem>
                                    ))}
                                  </SelectGroup>
                                </SelectContent>
                              </Select>
                            </Field>

                            <Field>
                              <FieldLabel htmlFor={`rule-field-${rule.uid}`}>
                                Target Field ({expectedLabel})
                              </FieldLabel>
                              <Select
                                items={fieldSelectItems}
                                value={
                                  compatibleFields.some(
                                    (f) =>
                                      f.key.trim() === rule.fieldKey.trim()
                                  )
                                    ? rule.fieldKey.trim()
                                    : "__none__"
                                }
                                onValueChange={(value) => {
                                  if (!value || value === "__none__") return;
                                  updateRule(rule.uid, { fieldKey: value });
                                }}
                              >
                                <SelectTrigger
                                  id={`rule-field-${rule.uid}`}
                                  className="w-full"
                                >
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent alignItemWithTrigger={false}>
                                  <SelectGroup>
                                    {fieldSelectItems.map((item) => (
                                      <SelectItem
                                        key={item.value}
                                        value={item.value}
                                        disabled={item.value === "__none__"}
                                      >
                                        {item.label}
                                      </SelectItem>
                                    ))}
                                  </SelectGroup>
                                </SelectContent>
                              </Select>
                            </Field>
                          </div>

                          {rule.type === "per_unit" ||
                          rule.type === "per_file" ? (
                            <Field className="max-w-xs">
                              <FieldLabel htmlFor={`rule-unit-${rule.uid}`}>
                                {rule.type === "per_file"
                                  ? "Price Per Uploaded File (INR)"
                                  : "Price Per Unit (INR)"}
                              </FieldLabel>
                              <Input
                                id={`rule-unit-${rule.uid}`}
                                type="number"
                                inputMode="decimal"
                                min="0"
                                step="0.01"
                                value={rule.unitPriceInr}
                                onChange={(event) =>
                                  updateRule(rule.uid, {
                                    unitPriceInr: event.target.value,
                                  })
                                }
                              />
                            </Field>
                          ) : null}

                          {rule.type === "boolean_surcharge" ? (
                            <Field className="max-w-xs">
                              <FieldLabel htmlFor={`rule-bool-${rule.uid}`}>
                                Surcharge When Checked (INR)
                              </FieldLabel>
                              <Input
                                id={`rule-bool-${rule.uid}`}
                                type="number"
                                inputMode="decimal"
                                min="0"
                                step="0.01"
                                value={rule.surchargeInr}
                                onChange={(event) =>
                                  updateRule(rule.uid, {
                                    surchargeInr: event.target.value,
                                  })
                                }
                              />
                            </Field>
                          ) : null}

                          {rule.type === "option_surcharge" ? (
                            <div className="flex flex-col gap-2">
                              <div className="text-xs font-medium">
                                Option Surcharges (INR)
                              </div>
                              {optionFieldChoices.length === 0 ? (
                                <div className="text-xs text-muted-foreground">
                                  Select a target choice field with options to
                                  configure per-option surcharges.
                                </div>
                              ) : (
                                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                                  {optionFieldChoices.map((option) => (
                                    <Field key={option}>
                                      <FieldLabel
                                        htmlFor={`rule-opt-${rule.uid}-${option}`}
                                      >
                                        {option}
                                      </FieldLabel>
                                      <Input
                                        id={`rule-opt-${rule.uid}-${option}`}
                                        type="number"
                                        inputMode="decimal"
                                        min="0"
                                        step="0.01"
                                        value={
                                          rule.optionSurchargesInr[option] ??
                                          "0"
                                        }
                                        onChange={(event) =>
                                          updateRule(rule.uid, {
                                            optionSurchargesInr: {
                                              ...rule.optionSurchargesInr,
                                              [option]: event.target.value,
                                            },
                                          })
                                        }
                                      />
                                    </Field>
                                  ))}
                                </div>
                              )}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isSaving}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                isSaving || (editorMode === "json" && jsonDirtyInvalid)
              }
            >
              {isSaving ? <Spinner data-icon="inline-start" /> : null}
              {isSaving
                ? "Saving…"
                : isEditing
                  ? "Save Changes"
                  : "Create Service"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
