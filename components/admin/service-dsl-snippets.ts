import type {
  FormFieldDefinition,
  PricingRuleDefinition,
  SectionDefinition,
} from "@/lib/domain/service-schema";
import type { ServiceDslDocument } from "@/lib/domain/service-dsl";

export type DslSnippetCategory = "section" | "field" | "pricingRule";

export interface DslSnippet {
  id: string;
  label: string;
  category: DslSnippetCategory;
  apply: (doc: ServiceDslDocument) => ServiceDslDocument;
}

function uniqueKey(base: string, existing: Set<string>): string {
  if (!existing.has(base)) return base;
  let i = 2;
  while (existing.has(`${base}_${i}`)) {
    i += 1;
  }
  return `${base}_${i}`;
}

function addField(
  doc: ServiceDslDocument,
  factory: (key: string) => FormFieldDefinition
): ServiceDslDocument {
  const existingKeys = new Set(doc.fields.map((f) => f.key));
  const field = factory(uniqueKey("field", existingKeys));
  return { ...doc, fields: [...doc.fields, field] };
}

function addNamedField(
  doc: ServiceDslDocument,
  baseKey: string,
  factory: (key: string) => FormFieldDefinition
): ServiceDslDocument {
  const existingKeys = new Set(doc.fields.map((f) => f.key));
  const field = factory(uniqueKey(baseKey, existingKeys));
  return { ...doc, fields: [...doc.fields, field] };
}

export const SERVICE_DSL_SNIPPETS: DslSnippet[] = [
  {
    id: "section",
    label: "Section (Group)",
    category: "section",
    apply: (doc) => {
      const existingIds = new Set(doc.sections.map((s) => s.id));
      const id = uniqueKey("section", existingIds);
      const section: SectionDefinition = {
        id,
        title: "New Section",
        description: "Describe what customers should fill in this section.",
      };
      return { ...doc, sections: [...doc.sections, section] };
    },
  },
  {
    id: "text_regex",
    label: "Text + Regex (e.g. PAN)",
    category: "field",
    apply: (doc) =>
      addNamedField(doc, "pan_number", (key) => ({
        key,
        label: "PAN Number",
        type: "text",
        required: true,
        transform: "uppercase",
        pattern: "^[A-Z]{5}[0-9]{4}[A-Z]$",
        patternMessage: "Enter a valid 10-character PAN (e.g. ABCDE1234F).",
        placeholder: "ABCDE1234F",
      })),
  },
  {
    id: "phone_in",
    label: "Indian Mobile Number",
    category: "field",
    apply: (doc) =>
      addNamedField(doc, "mobile_number", (key) => ({
        key,
        label: "Mobile Number",
        type: "phone",
        required: true,
        format: "in_mobile",
        placeholder: "9876543210",
        helpText: "10-digit Indian mobile number.",
      })),
  },
  {
    id: "email",
    label: "Email Address",
    category: "field",
    apply: (doc) =>
      addNamedField(doc, "applicant_email", (key) => ({
        key,
        label: "Email Address",
        type: "email",
        required: true,
        placeholder: "name@example.com",
      })),
  },
  {
    id: "date",
    label: "Date (DOB / Deadline)",
    category: "field",
    apply: (doc) =>
      addNamedField(doc, "date_of_birth", (key) => ({
        key,
        label: "Date of Birth",
        type: "date",
        required: true,
        minDate: "1940-01-01",
        maxDate: "today",
      })),
  },
  {
    id: "radio",
    label: "Radio Group",
    category: "field",
    apply: (doc) =>
      addNamedField(doc, "choice", (key) => ({
        key,
        label: "Select Option",
        type: "radio",
        required: true,
        layout: "horizontal",
        options: ["Option A", "Option B", "Option C"],
      })),
  },
  {
    id: "multiselect",
    label: "Multi-Select Checkboxes",
    category: "field",
    apply: (doc) =>
      addNamedField(doc, "addons", (key) => ({
        key,
        label: "Optional Add-ons",
        type: "multiselect",
        required: false,
        options: ["Spiral Binding", "Lamination", "Hardcover"],
      })),
  },
  {
    id: "url",
    label: "Website / Portfolio URL",
    category: "field",
    apply: (doc) =>
      addNamedField(doc, "portfolio_url", (key) => ({
        key,
        label: "Portfolio / Portal Link",
        type: "url",
        required: false,
        allowedProtocols: ["https", "http"],
        placeholder: "https://example.com",
      })),
  },
  {
    id: "file",
    label: "Document Upload Slot",
    category: "field",
    apply: (doc) =>
      addNamedField(doc, "document_upload", (key) => ({
        key,
        label: "Supporting Document",
        type: "file",
        required: true,
        allowedMimeTypes: ["application/pdf", "image/jpeg", "image/png"],
        maxFileSizeBytes: 5 * 1024 * 1024,
        maxFiles: 1,
        helpText: "PDF, JPG, or PNG up to 5 MB.",
      })),
  },
  {
    id: "conditional_field",
    label: "Conditional Field (visibleWhen)",
    category: "field",
    apply: (doc) => {
      const target = doc.fields.find(
        (f) => f.type !== "file" && f.type !== "info"
      );
      return addField(doc, (key) => ({
        key,
        label: "Additional Details",
        type: "text",
        required: true,
        ...(target
          ? {
              visibleWhen: {
                field: target.key,
                operator: "is_truthy",
              },
            }
          : {}),
      }));
    },
  },
  {
    id: "info",
    label: "Info Callout (Display-Only)",
    category: "field",
    apply: (doc) =>
      addNamedField(doc, "notice", (key) => ({
        key,
        type: "info",
        tone: "info",
        title: "Important Instructions",
        body: "Please verify all spellings match your official ID before submitting.",
      })),
  },
  {
    id: "pricing_per_file",
    label: "Pricing Rule (Per Uploaded File)",
    category: "pricingRule",
    apply: (doc) => {
      const fileField = doc.fields.find((f) => f.type === "file");
      const existingRuleIds = new Set(doc.pricingRules.map((r) => r.id));
      const id = uniqueKey("per_file_charge", existingRuleIds);
      const nextFields = fileField
        ? doc.fields
        : [
            ...doc.fields,
            {
              key: uniqueKey(
                "documents",
                new Set(doc.fields.map((f) => f.key))
              ),
              label: "Documents",
              type: "file" as const,
              required: true,
              allowedMimeTypes: ["application/pdf", "image/jpeg", "image/png"],
              maxFileSizeBytes: 5 * 1024 * 1024,
              maxFiles: 10,
            },
          ];
      const targetKey =
        fileField?.key ?? nextFields[nextFields.length - 1]!.key;
      const rule: PricingRuleDefinition = {
        id,
        label: "Per-document processing fee (₹20/file)",
        type: "per_file",
        fieldKey: targetKey,
        unitPricePaise: 2000,
      };
      return {
        ...doc,
        fields: nextFields,
        pricingRules: [...doc.pricingRules, rule],
      };
    },
  },
];
