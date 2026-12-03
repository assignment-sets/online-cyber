import { describe, expect, it } from "vitest";
import { calculateRequestPricing } from "../pricing";
import {
  buildServiceDslJsonSchema,
  formatServiceDslJson,
  fromStoredServiceColumns,
  toStoredServiceColumns,
  validateServiceDsl,
} from "../service-dsl";
import {
  normalizeStoredFormSchema,
  type FormFieldDefinition,
} from "../service-schema";
import { validateWorkRequestInitiation } from "../validation";
import { evaluateVisibility, getVisibleFieldKeys } from "../visibility";

describe("Service Schema DSL v1 — 3-stage validation", () => {
  it("accepts a full valid DSL with sections, new field types, visibleWhen, and pricing rules", () => {
    const raw = JSON.stringify({
      version: "1.0",
      sections: [
        {
          id: "candidate_details",
          title: "Candidate Details",
          description: "Match your 10th marksheet.",
        },
        { id: "documents", title: "Documents" },
      ],
      fields: [
        {
          key: "notice",
          type: "info",
          sectionId: "candidate_details",
          tone: "warning",
          title: "Verify spellings",
          body: "Name must match Aadhaar.",
        },
        {
          key: "pan",
          label: "PAN Number",
          type: "text",
          sectionId: "candidate_details",
          width: "half",
          required: true,
          transform: "uppercase",
          pattern: "^[A-Z]{5}[0-9]{4}[A-Z]$",
          patternMessage: "Invalid PAN format.",
        },
        {
          key: "dob",
          label: "Date of Birth",
          type: "date",
          sectionId: "candidate_details",
          width: "half",
          required: true,
          minDate: "1950-01-01",
          maxDate: "today",
        },
        {
          key: "mobile",
          label: "Mobile",
          type: "phone",
          sectionId: "candidate_details",
          required: true,
          format: "in_mobile",
        },
        {
          key: "email",
          label: "Email",
          type: "email",
          sectionId: "candidate_details",
          required: true,
        },
        {
          key: "portfolio",
          label: "Portfolio",
          type: "url",
          sectionId: "candidate_details",
          required: false,
          allowedProtocols: ["https"],
        },
        {
          key: "category",
          label: "Category",
          type: "radio",
          sectionId: "candidate_details",
          required: true,
          layout: "horizontal",
          options: ["General", "OBC-NCL", "SC", "ST"],
          defaultValue: "General",
        },
        {
          key: "addons",
          label: "Add-ons",
          type: "multiselect",
          required: false,
          options: ["Spiral Binding", "Lamination"],
        },
        {
          key: "caste_cert",
          label: "Caste Certificate",
          type: "file",
          sectionId: "documents",
          required: true,
          allowedMimeTypes: ["application/pdf"],
          maxFileSizeBytes: 5 * 1024 * 1024,
          maxFiles: 2,
          visibleWhen: {
            field: "category",
            operator: "in",
            value: ["OBC-NCL", "SC", "ST"],
          },
        },
      ],
      pricingRules: [
        {
          id: "addon-charges",
          label: "Finishing Add-ons",
          type: "option_surcharge",
          fieldKey: "addons",
          optionSurchargesPaise: {
            "Spiral Binding": 4000,
            Lamination: 3000,
          },
        },
        {
          id: "cert-verify",
          label: "Certificate Verification",
          type: "per_file",
          fieldKey: "caste_cert",
          unitPricePaise: 2500,
        },
      ],
    });

    const result = validateServiceDsl(raw);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(JSON.stringify(result.diagnostics));
    }

    expect(result.document.sections).toHaveLength(2);
    expect(result.document.fields).toHaveLength(9);
    expect(result.document.pricingRules).toHaveLength(2);

    // Round-trip through stored columns & formatted JSON
    const stored = toStoredServiceColumns(result.document);
    const hydrated = fromStoredServiceColumns(
      stored.formSchema,
      stored.pricingRules
    );
    expect(hydrated).toEqual(result.document);
    expect(validateServiceDsl(formatServiceDslJson(hydrated)).ok).toBe(true);
  });

  it("rejects unknown field type like 'pancake' with INVALID_FIELD_TYPE", () => {
    const result = validateServiceDsl(
      JSON.stringify({
        version: "1.0",
        fields: [
          {
            key: "breakfast",
            label: "Order",
            type: "pancake",
            required: true,
          },
        ],
      })
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("Expected failure");
    expect(
      result.diagnostics.some((d) => d.code === "INVALID_FIELD_TYPE")
    ).toBe(true);
  });

  it("rejects unknown properties on strict field objects with UNKNOWN_PROPERTY", () => {
    const result = validateServiceDsl(
      JSON.stringify({
        version: "1.0",
        fields: [
          {
            key: "full_name",
            label: "Full Name",
            type: "text",
            required: true,
            maxFiles: 3,
          },
        ],
      })
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("Expected failure");
    expect(
      result.diagnostics.some((d) => d.code === "UNKNOWN_PROPERTY")
    ).toBe(true);
  });

  it("reports SYNTAX_ERROR with line number on malformed JSON", () => {
    const result = validateServiceDsl('{\n  "version": "1.0",\n  "fields": [\n}');
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("Expected failure");
    expect(result.diagnostics[0]?.code).toBe("SYNTAX_ERROR");
    expect(result.diagnostics[0]?.line).toBeGreaterThanOrEqual(1);
  });

  it("detects circular visibleWhen dependencies", () => {
    const result = validateServiceDsl({
      version: "1.0",
      fields: [
        {
          key: "a",
          label: "A",
          type: "checkbox",
          required: false,
          visibleWhen: { field: "b", operator: "is_truthy" },
        },
        {
          key: "b",
          label: "B",
          type: "checkbox",
          required: false,
          visibleWhen: { field: "a", operator: "is_truthy" },
        },
      ],
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("Expected failure");
    expect(
      result.diagnostics.some((d) => d.code === "CIRCULAR_DEPENDENCY")
    ).toBe(true);
  });

  it("rejects unsafe ReDoS regex patterns", () => {
    const result = validateServiceDsl({
      version: "1.0",
      fields: [
        {
          key: "code",
          label: "Code",
          type: "text",
          required: true,
          pattern: "(a+)+$",
        },
      ],
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("Expected failure");
    expect(result.diagnostics.some((d) => d.code === "UNSAFE_REGEX")).toBe(
      true
    );
  });

  it("normalizes legacy array form_schema seamlessly", () => {
    const legacy = [
      { key: "name", label: "Name", type: "text", required: true },
    ];
    const normalized = normalizeStoredFormSchema(legacy);
    expect(normalized.version).toBe("1.0");
    expect(normalized.sections).toEqual([]);
    expect(normalized.fields).toHaveLength(1);
  });

  it("generates a valid JSON Schema Draft 2020-12 object", () => {
    const schema = buildServiceDslJsonSchema();
    expect(schema).toBeTypeOf("object");
    expect(schema.type).toBe("object");
  });
});

describe("Conditional visibility, new field validation & expanded pricing", () => {
  const fields: FormFieldDefinition[] = [
    {
      key: "pan",
      label: "PAN",
      type: "text",
      required: true,
      transform: "uppercase",
      pattern: "^[A-Z]{5}[0-9]{4}[A-Z]$",
    },
    {
      key: "mobile",
      label: "Mobile",
      type: "phone",
      required: true,
      format: "in_mobile",
    },
    {
      key: "dob",
      label: "DOB",
      type: "date",
      required: true,
      minDate: "1950-01-01",
      maxDate: "2026-12-31",
    },
    {
      key: "category",
      label: "Category",
      type: "radio",
      required: true,
      options: ["General", "OBC-NCL", "SC"],
    },
    {
      key: "addons",
      label: "Add-ons",
      type: "multiselect",
      required: false,
      options: ["Spiral Binding", "Lamination"],
    },
    {
      key: "caste_cert",
      label: "Caste Certificate",
      type: "file",
      required: true,
      allowedMimeTypes: ["application/pdf"],
      maxFileSizeBytes: 5 * 1024 * 1024,
      maxFiles: 2,
      visibleWhen: {
        field: "category",
        operator: "in",
        value: ["OBC-NCL", "SC"],
      },
    },
  ];

  it("bypasses hidden required file fields when visibleWhen is false", () => {
    const res = validateWorkRequestInitiation(fields, {
      customerPhone: "9876543210",
      formData: {
        pan: "abcde1234f",
        mobile: "+91 98765 43210",
        dob: "2000-05-15",
        category: "General",
        addons: ["Spiral Binding", "Lamination"],
      },
      files: [],
    });

    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error(JSON.stringify(res.fieldErrors));
    expect(res.normalizedFormData.pan).toBe("ABCDE1234F");
    expect(res.normalizedFormData.mobile).toBe("9876543210");
    expect(res.normalizedFormData.addons).toEqual([
      "Spiral Binding",
      "Lamination",
    ]);
  });

  it("requires conditional file field when visibleWhen becomes true", () => {
    const res = validateWorkRequestInitiation(fields, {
      customerPhone: "9876543210",
      formData: {
        pan: "ABCDE1234F",
        mobile: "9876543210",
        dob: "2000-05-15",
        category: "OBC-NCL",
      },
      files: [],
    });
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("Expected failure");
    expect(res.fieldErrors.caste_cert).toBeDefined();
  });

  it("rejects impossible calendar dates like 2026-02-31", () => {
    const res = validateWorkRequestInitiation(fields, {
      customerPhone: "9876543210",
      formData: {
        pan: "ABCDE1234F",
        mobile: "9876543210",
        dob: "2026-02-31",
        category: "General",
      },
      files: [],
    });
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("Expected failure");
    expect(res.fieldErrors.dob).toBeDefined();
  });

  it("calculates multiselect option_surcharge + per_file pricing and zeroes hidden fields", () => {
    const rules = [
      {
        id: "addon-charges",
        label: "Add-ons",
        type: "option_surcharge" as const,
        fieldKey: "addons",
        optionSurchargesPaise: { "Spiral Binding": 4000, Lamination: 3000 },
      },
      {
        id: "cert-fee",
        label: "Certificate Fee",
        type: "per_file" as const,
        fieldKey: "caste_cert",
        unitPricePaise: 2500,
      },
    ];

    const hiddenPricing = calculateRequestPricing({
      basePricePaise: 10000,
      formSchema: fields,
      pricingRules: rules,
      formData: {
        category: "General",
        addons: ["Spiral Binding", "Lamination"],
      },
      fileCountsByField: { caste_cert: 2 },
    });
    expect(hiddenPricing.totalAmountPaise).toBe(17000);

    const visiblePricing = calculateRequestPricing({
      basePricePaise: 10000,
      formSchema: fields,
      pricingRules: rules,
      formData: {
        category: "SC",
        addons: ["Spiral Binding"],
      },
      fileCountsByField: { caste_cert: 2 },
    });
    expect(visiblePricing.totalAmountPaise).toBe(19000);
  });

  it("evaluates nested all/any visibility conditions accurately", () => {
    expect(
      evaluateVisibility(
        {
          all: [
            { field: "a", operator: "eq", value: "yes" },
            {
              any: [
                { field: "b", operator: "gte", value: 10 },
                { field: "c", operator: "is_truthy" },
              ],
            },
          ],
        },
        { a: "yes", b: 5, c: true }
      )
    ).toBe(true);

    const visible = getVisibleFieldKeys(fields, { category: "General" });
    expect(visible.has("caste_cert")).toBe(false);
    expect(visible.has("category")).toBe(true);
  });
});
