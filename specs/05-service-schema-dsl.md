# 05 — Service Schema DSL & Dual-Mode Configurator Specification

> **Status:** Proposed Specification  
> **DSL Version:** `1.0`  
> **Scope:** Service configuration schema (`form_schema`, `pricing_rules`), `/admin` Service Configurator (`ServiceEditorDialog`), Storefront Dynamic Form Renderer, and Server-Side Validation & Pricing Engines.

---

## 1. Problem Statement & Design Goals

### 1.1 Why GUI-Only Breaks Down
Currently, configuring a service in `/admin` (`components/admin/service-editor-dialog.tsx`) is strictly GUI-driven. While a visual form builder is approachable for simple 3-field services, it becomes slow, repetitive, and rigid for real-world cyber café workflows (such as government exam forms, PAN/Aadhaar corrections, passport applications, or multi-tier printing jobs) where forms frequently have:
- 10–30+ heterogeneous inputs (dates, mobile numbers, emails, radio buttons, multi-selects, file upload slots, instructional notices)
- Logical grouping into sections
- Conditional fields (e.g., requiring a Caste Certificate upload *only* when Category is not `"General"`)
- Pattern/format constraints and dynamic pricing modifiers

Clicking through dozens of nested cards to build or clone such forms is painful.

### 1.2 Design Goals
1. **AWS-Policy-Style Declarative DSL:** Provide a strict, versioned, human-readable **JSON DSL** alongside the existing GUI—modeled after AWS IAM / S3 Bucket Policies. The vocabulary is strictly closed: unknown types (e.g. `"type": "pancake"`) and unknown properties are deterministically rejected with exact JSON-path diagnostics.
2. **Lossless Bidirectional Sync:** Admins can switch freely between **Visual** and **JSON** modes within `ServiceEditorDialog`. Edits in Visual mode immediately reflect in JSON; valid edits in JSON immediately reflect in Visual mode—without stripping advanced properties that only JSON exposes.
3. **Zero Breaking Migrations:** Existing services stored as flat `FormFieldDefinition[]` arrays in `services.form_schema` and historical `work_requests.service_snapshot` records continue to work unchanged via a transparent normalizer.
4. **Backend-Authoritative Security:** The exact same Zod schema and semantic validator execute on both client (editor feedback) and server (`POST /api/admin/services`, `PATCH /api/admin/services/[id]`, and customer request submission/pricing).

### 1.3 Explicit Non-Goals
- **Not a programming language:** No arbitrary JavaScript expressions, `eval`, custom functions, or Turing-complete scripting.
- **No arbitrary HTML/CSS injection:** Display blocks (`info`) render plain text only.
- **No external schema fetches at runtime:** Validation is 100% self-contained in TypeScript/Zod.

---

## 2. Format Decision: Strict JSON

| Criterion | **JSON (Chosen)** | YAML | TOML |
| :--- | :--- | :--- | :--- |
| **Native to stack** | 1:1 with Postgres `jsonb`, TypeScript, Zod, Next.js APIs | Requires parser dep (`yaml`/`js-yaml`) | Requires parser dep (`smol-toml`) |
| **Syntax footguns** | Minimal; strict, unambiguous grammar | Indentation errors, implicit coercion (`NO` → `false`, `1.10` → `1.1`), anchor bombs | Awkward for deeply nested arrays of heterogeneous objects (`[[fields]]`, `[[pricingRules]]`) |
| **IDE / Editor tooling** | First-class JSON Schema Draft 2020-12 autocomplete & linting | Harder schema-to-cursor mapping | Limited browser JSON-Schema linting |
| **LLM & Copy-Paste ergonomics** | Universal; admins can paste/clone or draft with AI tools effortlessly | Indentation breaks easily on copy-paste | Less familiar for web workflows |
| **Round-trip fidelity** | Exact lossless serialization | Comments/formatting lost on GUI sync | Comments/table order lost on GUI sync |

**Decision:** **Strict JSON (RFC 8259)** is the canonical format for both the editor and storage. Comments and trailing commas are not permitted.

---

## 3. Document Envelope, Storage Mapping & Compatibility

### 3.1 Canonical DSL Envelope (`version: "1.0"`)
The Service Schema DSL governs the dynamic form structure and pricing rules of a service. Service-level scalar metadata (`name`, `slug`, `description`, `basePricePaise`, `estimatedTurnaround`, `displayOrder`, `isActive`, `isCollectibleOnline`) remains in the top metadata bar of `ServiceEditorDialog` (and may additionally be exported/imported via a separate "Full Service JSON" utility action).

```json
{
  "$schema": "/schemas/service-dsl-v1.json",
  "version": "1.0",
  "sections": [],
  "fields": [],
  "pricingRules": []
}
```

| Root Key | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `$schema` | `string` | No | Optional JSON Schema URI hint for external editors (ignored at runtime; validated as string if present). |
| `version` | `"1.0"` | **Yes** | Literal DSL version discriminator. Enables future non-breaking v2 evolution. |
| `sections` | `SectionDefinition[]` | No (default `[]`) | Optional ordered list of visual sections for grouping fields. |
| `fields` | `FieldDefinition[]` | **Yes** | Ordered list of form fields and display blocks. |
| `pricingRules` | `PricingRuleDefinition[]` | No (default `[]`) | Ordered list of dynamic pricing modifiers referencing fields in `fields`. |

### 3.2 Monetary Unit Convention
All monetary values in the DSL (`unitPricePaise`, `surchargePaise`, `optionSurchargesPaise`) are **non-negative integers in paise** (`100` paise = `₹1.00`), matching `services.base_price_paise`, `lib/domain/pricing.ts`, and `scripts/seed.ts`. This guarantees zero floating-point rounding drift during round-trips. The Visual Builder continues to display/accept INR (`₹`) and converts via `paiseToInrInput` / `inrInputToPaise`, while the JSON Editor shows inline INR hints in the validation/summary bar.

### 3.3 Database Storage & Backward Compatibility
No breaking database migration is required. The existing `services` table columns are used directly:
- `services.form_schema` (`jsonb`):
  - **New/updated services** store the normalized envelope: `{ "version": "1.0", "sections": [...], "fields": [...] }`.
  - **Legacy services** (and historical `work_requests.service_snapshot` rows) stored as a bare array `FormFieldDefinition[]` are automatically upgraded in-memory by `normalizeStoredFormSchema(raw)` into `{ version: "1.0", sections: [], fields: raw }`.
- `services.pricing_rules` (`jsonb`):
  - Continues to store `PricingRuleDefinition[]`.

---

## 4. Closed Vocabulary — Formal DSL Reference

Every object in the DSL uses **strict object validation** (`.strict()` in Zod / `additionalProperties: false` in JSON Schema). Any unrecognized key or unrecognized `type` is rejected.

### 4.1 Identifier Rules & Resource Quotas

| Entity | Format Regex | Max Length | Uniqueness Scope |
| :--- | :--- | :--- | :--- |
| `field.key` | `/^[a-z][a-z0-9_]*$/` | 64 chars | Unique across `fields[]` |
| `section.id` | `/^[a-z][a-z0-9_-]*$/` | 64 chars | Unique across `sections[]` |
| `pricingRule.id` | `/^[a-z][a-z0-9_-]*$/` | 64 chars | Unique across `pricingRules[]` |

**Reserved Field Keys** (rejected to prevent collisions with request-level fields):
`customerPhone`, `customerEmail`, `customerNote`, `formData`, `files`, `serviceId`, `token`.

**Hard Resource Quotas** (enforced on save to prevent UI hangs or payload abuse):
- Max raw JSON payload size: **100 KB**
- Max `sections`: **20**
- Max `fields`: **100**
- Max `options` per `select` / `radio` / `multiselect` field: **100**
- Max `pricingRules`: **50**
- Max `visibleWhen` nesting depth: **2**
- Max `pattern` regex length: **256 chars** (must compile cleanly and pass safe-regex checks against catastrophic backtracking)

---

### 4.2 Sections (`sections[]`)

```ts
interface SectionDefinition {
  id: string;                 // Unique identifier matching /^[a-z][a-z0-9_-]*$/
  title: string;              // Non-empty heading (max 120 chars)
  description?: string;       // Optional helper copy (max 500 chars)
  collapsible?: boolean;      // Default: false
  defaultCollapsed?: boolean; // Default: false (only valid when collapsible: true)
}
```

- Fields referencing a `sectionId` render inside that section in their declared order.
- Fields without a `sectionId` render in an implicit default group before sectioned groups (preserving legacy flat forms).
- File fields inside sections still participate in Upload-on-Submit; on mobile progressive steps, sections containing only `file` fields group under **Documents** and non-file sections group under **Details** (mixed sections render their non-file fields in Details and file fields in Documents under the same section heading).

---

### 4.3 Common Field Properties

All **input** field types (everything except `info`) share these base properties:

| Property | Type | Required | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `key` | `string` | **Yes** | — | Stable machine key stored in `work_requests.form_data`. |
| `label` | `string` | **Yes** | — | Human-readable label shown to customers & staff (1–160 chars). |
| `type` | `FieldType` | **Yes** | — | Closed enum of 13 allowed types (see §4.4). |
| `required` | `boolean` | **Yes** | — | Whether customer must supply a value (bypassed when hidden by `visibleWhen`). |
| `sectionId` | `string` | No | `undefined` | Must match an `id` in `sections[]`. |
| `width` | `"full" \| "half"` | No | `"full"` | Desktop grid span (always `"full"` on mobile). |
| `placeholder` | `string` | No | — | Input placeholder hint (max 200 chars; not valid on `checkbox`, `radio`, `multiselect`, `file`). |
| `helpText` | `string` | No | — | Helper description rendered below the input (max 500 chars). |
| `visibleWhen` | `VisibilityCondition` | No | — | Declarative conditional visibility rule (see §4.5). |

---

### 4.4 Closed Vocabulary: Allowed Field Types (13 Types)

The vocabulary consists of **6 existing types** (retained and enhanced) and **7 new types** designed for cyber café, government, and document workflows.

| # | `type` | Status | Stored `form_data` Value | Pricing-Eligible? | Type-Specific Properties |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 1 | `text` | Existing (Enhanced) | `string` | No | `minLength?`, `maxLength?`, `pattern?`, `patternMessage?`, `transform?` (`"trim" \| "uppercase" \| "lowercase"`), `defaultValue?` (`string`). *(Legacy `min`/`max` aliases accepted as `minLength`/`maxLength` for backward compatibility.)* |
| 2 | `textarea` | Existing (Enhanced) | `string` | No | `minLength?`, `maxLength?`, `rows?` (int `2..12`, default `4`), `defaultValue?` (`string`). |
| 3 | `number` | Existing (Enhanced) | `number` | **Yes** (`per_unit`) | `min?`, `max?`, `step?` (positive finite number, default `1`), `integerOnly?` (`boolean`, default `false`), `defaultValue?` (`number`). |
| 4 | `select` | Existing | `string` | **Yes** (`option_surcharge`) | `options` (**required**, non-empty array of unique non-empty strings), `defaultValue?` (must exist in `options`). |
| 5 | `checkbox` | Existing | `boolean` | **Yes** (`boolean_surcharge`) | `defaultValue?` (`boolean`, default `false`). |
| 6 | `file` | Existing (Enhanced) | *(stored in `request_files`, not `form_data`)* | **Yes** (`per_file`) | `allowedMimeTypes` (**required**, non-empty lowercase MIME strings), `maxFileSizeBytes` (**required**, positive int, max `50 * 1024 * 1024`), `minFiles?` (int `>= 0`, `<= maxFiles`), `maxFiles` (**required**, int `1..50`). |
| 7 | `email` | **New** | `string` (lowercased) | No | `defaultValue?` (`string`). Validated via RFC/Zod email check; renders `type="email"`, `inputMode="email"`. |
| 8 | `phone` | **New** | `string` (trimmed) | No | `format?` (`"any" \| "in_mobile"`, default `"any"`), `defaultValue?` (`string`). `"any"` enforces 7–15 digits + `^[+\d\s().-]+$`; `"in_mobile"` enforces Indian 10-digit mobile (`^[6-9]\d{9}$` after stripping optional `+91` / spaces). Renders `type="tel"`, `inputMode="tel"`. |
| 9 | `date` | **New** | `string` (`YYYY-MM-DD`) | No | `minDate?` (`YYYY-MM-DD` or `"today"`), `maxDate?` (`YYYY-MM-DD` or `"today"`), `defaultValue?` (`YYYY-MM-DD`). Renders native date input; server validates real calendar dates (rejects `2026-02-31`). |
| 10 | `radio` | **New** | `string` | **Yes** (`option_surcharge`) | `options` (**required**, unique non-empty strings), `layout?` (`"vertical" \| "horizontal"`, default `"vertical"`), `defaultValue?` (must exist in `options`). |
| 11 | `multiselect` | **New** | `string[]` (unique, ordered) | **Yes** (`option_surcharge` — sums selected) | `options` (**required**, unique non-empty strings), `minSelected?` (int `>= 0`), `maxSelected?` (int `>= 1`), `defaultValue?` (`string[]`, all in `options`). |
| 12 | `url` | **New** | `string` | No | `allowedProtocols?` (subset of `["https", "http"]`, default `["https", "http"]`), `defaultValue?` (`string`). Renders `type="url"`, `inputMode="url"`. |
| 13 | `info` | **New** (Display-only) | *(none — omitted from `form_data`)* | No | `key` (unique), `type: "info"`, `title` (**required**, 1–160 chars), `body` (**required**, plain text, 1–1000 chars), `tone?` (`"info" \| "warning" \| "note"`, default `"info"`), `sectionId?`, `visibleWhen?`. Has no `required`, `label`, or `placeholder`. |

> [!NOTE]
> **Why `pattern` is allowed on `text`:** Cyber café forms frequently collect structured Indian IDs (e.g., PAN `^[A-Z]{5}[0-9]{4}[A-Z]$`, PIN code `^[1-9][0-9]{5}$`, Roll Numbers). Combining `transform: "uppercase"` + `pattern` + `patternMessage` handles all of these cleanly without inventing dozens of one-off field types.

---

### 4.5 Conditional Visibility (`visibleWhen`)

A field (or `info` block) may declare `visibleWhen` to appear only when other form values match a condition.

#### Grammar
```ts
type LeafCondition = {
  field: string; // Key of another field in fields[]
  operator:
    | "eq"
    | "neq"
    | "in"
    | "not_in"
    | "contains"
    | "gt"
    | "gte"
    | "lt"
    | "lte"
    | "is_truthy"
    | "is_falsy";
  value?: string | number | boolean | string[];
};

type VisibilityCondition =
  | LeafCondition
  | { all: VisibilityCondition[] } // Logical AND (non-empty)
  | { any: VisibilityCondition[] }; // Logical OR (non-empty)
```

#### Operator Compatibility Matrix

| Referenced Field Type | Allowed Operators | Expected `value` Type |
| :--- | :--- | :--- |
| `checkbox` | `is_truthy`, `is_falsy`, `eq`, `neq` | Omit for `is_truthy`/`is_falsy`; `boolean` for `eq`/`neq` |
| `select`, `radio` | `eq`, `neq`, `in`, `not_in`, `is_truthy`, `is_falsy` | `string` for `eq`/`neq`; `string[]` for `in`/`not_in` (every item must exist in target `options`) |
| `multiselect` | `contains`, `is_truthy`, `is_falsy` | `string` (must exist in target `options`) |
| `number` | `eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `is_truthy`, `is_falsy` | `number` |
| `date` | `eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `is_truthy`, `is_falsy` | `YYYY-MM-DD` string or `"today"` |
| `text`, `textarea`, `email`, `phone`, `url` | `eq`, `neq`, `in`, `not_in`, `is_truthy`, `is_falsy` | `string` or `string[]` |
| `file`, `info` | **Disallowed** (cannot be referenced in `visibleWhen`) | — |

#### Static & Runtime Rules
1. **Acyclic Dependency Graph:** `visibleWhen` references must form a DAG (no self-reference `A -> A` and no cycle `A -> B -> A`).
2. **Hidden Field Semantics (Client + Server):**
   - Hidden fields are **not rendered** in the storefront UI.
   - Hidden fields **bypass `required` validation**.
   - Hidden fields are **omitted** from `normalizedFormData` on submission, and any uploaded files targeting a hidden `file` field are rejected during initiation.
   - Any `pricingRules` targeting a hidden field evaluate to **`0` paise**.

---

### 4.6 Pricing Rules (`pricingRules[]`)

All pricing rules are a strict discriminated union on `type`.

| Rule `type` | Allowed Target Field Types | Required Properties | Calculation |
| :--- | :--- | :--- | :--- |
| `per_unit` | `number` | `id`, `label`, `fieldKey`, `unitPricePaise` (int `>= 0`) | `Math.round(fieldValue * unitPricePaise)` |
| `option_surcharge` | `select`, `radio`, `multiselect` | `id`, `label`, `fieldKey`, `optionSurchargesPaise` (`Record<string, int >= 0>`) | For `select`/`radio`: `optionSurchargesPaise[val] ?? 0`. For `multiselect`: sum of `optionSurchargesPaise[opt] ?? 0` for each selected option. |
| `boolean_surcharge` | `checkbox` | `id`, `label`, `fieldKey`, `surchargePaise` (int `>= 0`) | `fieldValue === true ? surchargePaise : 0` |
| `per_file` *(New)* | `file` | `id`, `label`, `fieldKey`, `unitPricePaise` (int `>= 0`) | `uploadedFileCountForField * unitPricePaise` |

**Semantic checks on `pricingRules`:**
- Every `id` must be unique.
- Every `fieldKey` must reference an existing field of a compatible `type`.
- For `option_surcharge`, every key in `optionSurchargesPaise` must exist in the target field's `options[]`.

---

## 5. Three-Stage Validation Pipeline & Error Contract

Both the Admin JSON Editor and the API routes (`POST /api/admin/services`, `PATCH /api/admin/services/[id]`) execute the exact same pure TypeScript validator: `validateServiceDsl(rawJsonOrObject)`.

### 5.1 Pipeline Stages
1. **Stage 1 — Syntax Parse (`JSON.parse`):**
   - Rejects malformed JSON, trailing commas, comments, or payloads exceeding 100 KB.
   - Extracts `line` and `column` from the syntax error position.
2. **Stage 2 — Structural & Vocabulary Validation (Zod `.strict()` Discriminated Unions):**
   - Verifies `version === "1.0"`.
   - Verifies every field `type` is one of the 13 closed vocabulary types (e.g., `"type": "pancake"` → `INVALID_FIELD_TYPE`).
   - Rejects unknown properties on any object (e.g., `"maxFiles"` on a `"text"` field → `UNKNOWN_PROPERTY`).
   - Enforces primitive types, integer constraints, string lengths, and array bounds.
3. **Stage 3 — Semantic & Referential Integrity Validation:**
   - Unique `field.key`, `section.id`, and `pricingRule.id`; no reserved field keys.
   - Every `field.sectionId` exists in `sections[]`.
   - Bounds consistency: `min <= max`, `minLength <= maxLength`, `minFiles <= maxFiles`, `minSelected <= maxSelected`, `minDate <= maxDate`.
   - `defaultValue` satisfies the field's own constraints (e.g., exists in `options`, within `min..max`).
   - Regex safety check on `pattern` (valid `RegExp` syntax + linear-time safety check).
   - `visibleWhen` referential integrity, operator/type compatibility, max depth `<= 2`, and DFS cycle detection.
   - `pricingRules` target field existence, type compatibility, and valid `optionSurchargesPaise` keys.

### 5.2 Standardized Diagnostic Format
```ts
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
  path: string;        // e.g. "fields[2].type" or "pricingRules[0].fieldKey"
  message: string;     // Human-readable actionable fix hint
  line?: number;       // 1-indexed line in JSON text (editor only)
  column?: number;     // 1-indexed column in JSON text (editor only)
}
```

---

## 6. Admin UI: Dual-Mode Visual ↔ JSON Editor

### 6.1 Mode Switcher inside `ServiceEditorDialog`
Inside `components/admin/service-editor-dialog.tsx`, the Form Fields & Pricing Rules section gains a 3-way segmented switcher (and widens the dialog to `sm:max-w-5xl` when in JSON or Preview mode):
- **Visual** — Existing card-based GUI builder (upgraded to support sections and the new field types).
- **JSON** — Direct DSL code editor with syntax highlighting, line numbers, JSON Schema autocomplete, and live validation diagnostics.
- **Preview** — Live read-only render of `DynamicServiceForm` (using the current draft DSL) so the admin can test conditional visibility (`visibleWhen`), layout, and live pricing calculation before saving!

### 6.2 Sync State Machine

```mermaid
stateDiagram-v2
    [*] --> VisualMode
    VisualMode --> VisualMode: GUI edit updates canonical DSL\n+ regenerates formatted jsonText
    VisualMode --> JsonMode: Switch to JSON\n(jsonText already in sync)

    JsonMode --> JsonMode: Keystroke updates raw jsonText\n(200ms debounced 3-stage validation)
    JsonMode --> JsonValid: 0 errors\n(updates canonical DSL)
    JsonMode --> JsonInvalid: >= 1 error\n(canonical DSL frozen, Save disabled)

    JsonValid --> VisualMode: Switch to Visual\n(lossless sync)
    JsonValid --> PreviewMode: Switch to Preview
    JsonInvalid --> JsonMode: Fix errors inline
    JsonInvalid --> VisualMode: Explicit "Discard JSON edits"\n(reverts jsonText from canonical DSL)

    VisualMode --> PreviewMode: Switch to Preview
    PreviewMode --> VisualMode: Return to Visual
    PreviewMode --> JsonMode: Return to JSON
```

### 6.3 Lossless Round-Trip Invariant
If an admin authors an advanced property in **JSON** mode (such as a nested `visibleWhen` condition or a `pattern` regex) and then switches to **Visual** mode to tweak a label or reorder fields:
- Visual mode **must never discard** properties it does not render as editable inputs.
- Each field card in Visual mode displays compact metadata badges for advanced properties (e.g., `Conditional`, `Regex`, `Half-width`) with a one-click **"Edit in JSON"** link that jumps straight to that field in the JSON tab.

### 6.4 Editor Implementation & Toolbar Ergonomics
- **Editor Engine:** **CodeMirror 6** (`@codemirror/view`, `@codemirror/state`, `@codemirror/lang-json`, `@codemirror/lint`, `codemirror-json-schema`), dynamically imported (`next/dynamic` with `ssr: false`) so it adds **0 KB** to customer storefront bundles and loads only when an admin opens the JSON tab.
- **JSON Toolbar Actions:**
  - **Status Pill:** `Valid · 2 sections · 8 fields · 2 rules` (green) or `3 errors` (red).
  - **Format:** Prettifies JSON (2-space indent, canonical key order).
  - **Insert Snippet:** Dropdown inserting ready-to-edit JSON templates (`Section`, `Text + Regex`, `Email`, `Indian Mobile`, `Date`, `Radio`, `Multi-Select`, `File Upload`, `Conditional Field`, `Info Callout`, `Pricing Rule`).
  - **Copy / Download `.json` / Upload `.json`:** Enables instant cloning of complex services across environments or archiving templates locally.
  - **Clickable Diagnostics Drawer:** Lists all current `ServiceDslDiagnostic[]` items beneath the editor; clicking an error scrolls and focuses the exact line/column.

---

## 7. End-to-End Examples

### 7.1 Example A: Complex Exam Form (`jee-exam-form`) with Sections, New Types & Conditional Upload

```json
{
  "$schema": "/schemas/service-dsl-v1.json",
  "version": "1.0",
  "sections": [
    {
      "id": "candidate_details",
      "title": "Candidate Details",
      "description": "Enter details exactly as printed on your Class 10 certificate."
    },
    {
      "id": "documents",
      "title": "Required Documents",
      "description": "Upload clear, legible scans. Blurry photos may delay filing."
    }
  ],
  "fields": [
    {
      "key": "name_mismatch_notice",
      "type": "info",
      "sectionId": "candidate_details",
      "tone": "warning",
      "title": "Name Consistency Check",
      "body": "Ensure your name and date of birth match your Class 10 marksheet and Aadhaar card."
    },
    {
      "key": "candidate_name",
      "label": "Candidate Full Name",
      "type": "text",
      "sectionId": "candidate_details",
      "width": "half",
      "required": true,
      "transform": "uppercase",
      "minLength": 2,
      "maxLength": 100,
      "placeholder": "AS ON 10TH MARKSHEET"
    },
    {
      "key": "dob",
      "label": "Date of Birth",
      "type": "date",
      "sectionId": "candidate_details",
      "width": "half",
      "required": true,
      "minDate": "1990-01-01",
      "maxDate": "today"
    },
    {
      "key": "candidate_mobile",
      "label": "Candidate Mobile Number",
      "type": "phone",
      "sectionId": "candidate_details",
      "width": "half",
      "required": true,
      "format": "in_mobile",
      "helpText": "10-digit Indian mobile number used for OTP verification."
    },
    {
      "key": "candidate_email",
      "label": "Candidate Email",
      "type": "email",
      "sectionId": "candidate_details",
      "width": "half",
      "required": true
    },
    {
      "key": "category",
      "label": "Category",
      "type": "radio",
      "sectionId": "candidate_details",
      "required": true,
      "layout": "horizontal",
      "options": ["General", "OBC-NCL", "EWS", "SC", "ST"]
    },
    {
      "key": "aadhaar_card",
      "label": "Aadhaar Card",
      "type": "file",
      "sectionId": "documents",
      "required": true,
      "allowedMimeTypes": ["application/pdf", "image/jpeg", "image/png"],
      "maxFileSizeBytes": 5242880,
      "maxFiles": 1
    },
    {
      "key": "category_certificate",
      "label": "Category / Caste Certificate",
      "type": "file",
      "sectionId": "documents",
      "required": true,
      "allowedMimeTypes": ["application/pdf"],
      "maxFileSizeBytes": 5242880,
      "maxFiles": 1,
      "helpText": "Required for OBC-NCL, EWS, SC, and ST candidates (PDF only, max 5 MB).",
      "visibleWhen": {
        "field": "category",
        "operator": "in",
        "value": ["OBC-NCL", "EWS", "SC", "ST"]
      }
    }
  ],
  "pricingRules": []
}
```

### 7.2 Example B: Dynamic Priced Service (`bulk-print-xerox`)

```json
{
  "version": "1.0",
  "sections": [],
  "fields": [
    {
      "key": "total_pages",
      "label": "Total Pages",
      "type": "number",
      "required": true,
      "integerOnly": true,
      "min": 1,
      "max": 5000,
      "placeholder": "e.g. 100"
    },
    {
      "key": "print_mode",
      "label": "Print Mode",
      "type": "radio",
      "required": true,
      "layout": "horizontal",
      "options": ["B&W Single-Sided", "B&W Double-Sided", "Color"],
      "defaultValue": "B&W Single-Sided"
    },
    {
      "key": "finishing",
      "label": "Optional Finishing",
      "type": "multiselect",
      "required": false,
      "options": ["Spiral Binding", "Lamination", "Hardcover"]
    },
    {
      "key": "documents",
      "label": "Documents to Print",
      "type": "file",
      "required": true,
      "allowedMimeTypes": ["application/pdf", "image/jpeg", "image/png"],
      "maxFileSizeBytes": 15728640,
      "maxFiles": 50
    }
  ],
  "pricingRules": [
    {
      "id": "per-page",
      "label": "Per-page printing (₹3/page)",
      "type": "per_unit",
      "fieldKey": "total_pages",
      "unitPricePaise": 300
    },
    {
      "id": "color-surcharge",
      "label": "Color printing surcharge",
      "type": "option_surcharge",
      "fieldKey": "print_mode",
      "optionSurchargesPaise": { "Color": 20000 }
    },
    {
      "id": "finishing-surcharges",
      "label": "Finishing add-ons",
      "type": "option_surcharge",
      "fieldKey": "finishing",
      "optionSurchargesPaise": {
        "Spiral Binding": 4000,
        "Lamination": 3000,
        "Hardcover": 15000
      }
    }
  ]
}
```

### 7.3 Example C: Invalid DSL & Expected Diagnostics

**Input:**
```json
{
  "version": "1.0",
  "fields": [
    { "key": "breakfast", "label": "Order", "type": "pancake", "required": true },
    {
      "key": "a",
      "label": "A",
      "type": "checkbox",
      "required": false,
      "visibleWhen": { "field": "b", "operator": "is_truthy" }
    },
    {
      "key": "b",
      "label": "B",
      "type": "checkbox",
      "required": false,
      "visibleWhen": { "field": "a", "operator": "is_truthy" }
    }
  ],
  "pricingRules": [
    { "id": "r1", "label": "Missing", "type": "per_unit", "fieldKey": "ghost", "unitPricePaise": 100 }
  ]
}
```

**Diagnostics returned:**
```json
[
  {
    "code": "INVALID_FIELD_TYPE",
    "path": "fields[0].type",
    "message": "Unsupported field type \"pancake\". Allowed types: text, textarea, number, select, checkbox, file, email, phone, date, radio, multiselect, url, info."
  },
  {
    "code": "CIRCULAR_DEPENDENCY",
    "path": "fields[1].visibleWhen",
    "message": "Circular visibility dependency detected: a -> b -> a."
  },
  {
    "code": "UNKNOWN_REFERENCE",
    "path": "pricingRules[0].fieldKey",
    "message": "Pricing rule \"r1\" references unknown fieldKey \"ghost\"."
  }
]
```

---

## 8. Codebase Integration & Phased Rollout Plan

### 8.1 Affected Modules

| Layer | Files | Responsibility |
| :--- | :--- | :--- |
| **Domain Schema & Compiler** | `lib/domain/service-schema.ts` *(extended)*, `lib/domain/service-dsl.ts` *(new)*, `lib/domain/visibility.ts` *(new)* | Closed 13-type Zod discriminated union, `normalizeStoredFormSchema()`, 3-stage `validateServiceDsl()`, DAG cycle check, `evaluateVisibility()`, JSON Schema generator (`z.toJSONSchema()`). |
| **Validation & Pricing** | `lib/domain/validation.ts`, `lib/domain/pricing.ts` | Support new field types (`email`, `phone`, `date`, `radio`, `multiselect`, `url`, `info`), hidden-field bypass/stripping via `evaluateVisibility()`, `multiselect` option surcharges, and `per_file` pricing rule. |
| **Data & Admin API** | `lib/data/public.ts`, `app/api/admin/_utils.ts`, `app/api/admin/services/route.ts`, `app/api/admin/services/[id]/route.ts`, `app/api/requests/route.ts` | Read/write normalized `form_schema` envelope; return structured `ServiceDslDiagnostic[]` on `400` validation errors; expose static `/schemas/service-dsl-v1.json`. |
| **Admin Editor UI** | `components/admin/service-editor-dialog.tsx`, `components/admin/service-dsl-editor.tsx` *(new, lazy-loaded CodeMirror 6)*, `components/admin/service-dsl-snippets.ts` *(new)* | Visual / JSON / Preview tabs, lossless bidirectional sync, snippet inserter, format/copy/import/export, clickable diagnostics drawer. |
| **Storefront & Staff View** | `components/storefront/service-field-renderer.tsx`, `components/storefront/dynamic-service-form.tsx`, `components/admin/request-detail-sheet.tsx` | Render new field types (`email`, `phone`, `date`, `radio`, `multiselect`, `url`, `info`), render `sections[]` and `width: "half"` grids, live `visibleWhen` evaluation, and display `multiselect` arrays cleanly in staff request detail view. |

### 8.2 Phased Implementation Order
1. **Phase 1 — Core DSL Engine & Backward Compatibility:**
   - Implement `lib/domain/service-dsl.ts` and `lib/domain/visibility.ts` with full Vitest coverage (syntax errors, unknown types like `"pancake"`, cycles, operator mismatches, legacy array normalization).
   - Update `lib/domain/validation.ts`, `lib/domain/pricing.ts`, `lib/data/public.ts`, and `/api/admin/services` routes.
2. **Phase 2 — Dual-Mode Admin Editor (`Visual` ↔ `JSON`):**
   - Add lazy-loaded CodeMirror 6 JSON editor (`service-dsl-editor.tsx`) with JSON Schema autocomplete, toolbar actions, and diagnostics drawer.
   - Refactor `ServiceEditorDialog` to use a canonical `ServiceDslDocument` draft state with lossless bidirectional sync.
3. **Phase 3 — Storefront Renderers, Sections & Conditional Visibility:**
   - Extend `ServiceFieldRenderer` and `DynamicServiceForm` for all 7 new field types, `sections[]`, `width`, and live `visibleWhen`.
   - Update `RequestDetailSheet` to format `multiselect` and `date` values cleanly for staff.
4. **Phase 4 — Live Preview Tab & Static JSON Schema Export:**
   - Add the **Preview** tab inside `ServiceEditorDialog`.
   - Emit `/public/schemas/service-dsl-v1.json` (generated from Zod via `z.toJSONSchema()`) for IDE autocomplete when editing service configs externally.
