import { z } from "zod";

export const MAX_VISIBILITY_DEPTH = 2;

export const VISIBILITY_OPERATORS = [
  "eq",
  "neq",
  "in",
  "not_in",
  "contains",
  "gt",
  "gte",
  "lt",
  "lte",
  "is_truthy",
  "is_falsy",
] as const;

export type VisibilityOperator = (typeof VISIBILITY_OPERATORS)[number];

export const VisibilityOperatorSchema = z.enum(VISIBILITY_OPERATORS);

const VisibilityValueSchema = z.union([
  z.string(),
  z.number().finite(),
  z.boolean(),
  z.array(z.string()),
]);

export type VisibilityValue = z.infer<typeof VisibilityValueSchema>;

export const LeafConditionSchema = z
  .object({
    field: z.string().trim().min(1, "Condition field is required"),
    operator: VisibilityOperatorSchema,
    value: VisibilityValueSchema.optional(),
  })
  .strict();

export type LeafCondition = z.infer<typeof LeafConditionSchema>;

export type VisibilityCondition =
  | LeafCondition
  | { all: VisibilityCondition[] }
  | { any: VisibilityCondition[] };

export const VisibilityConditionSchema: z.ZodType<VisibilityCondition> = z.lazy(
  () =>
    z.union([
      LeafConditionSchema,
      z
        .object({
          all: z
            .array(VisibilityConditionSchema)
            .min(1, "all must contain at least one condition"),
        })
        .strict(),
      z
        .object({
          any: z
            .array(VisibilityConditionSchema)
            .min(1, "any must contain at least one condition"),
        })
        .strict(),
    ])
);

const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Validates that a string is a real YYYY-MM-DD calendar date (e.g. rejects 2026-02-31).
 */
export function isValidIsoCalendarDate(value: string): boolean {
  const match = ISO_DATE_REGEX.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/**
 * Returns today's date as YYYY-MM-DD (UTC unless overridden).
 */
export function getTodayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Resolves a date bound token ("today" or "YYYY-MM-DD") to an ISO date string.
 */
export function resolveDateToken(value: string, todayIso?: string): string {
  if (value === "today") {
    return todayIso ?? getTodayIsoDate();
  }
  return value;
}

/**
 * Computes the nesting depth of a VisibilityCondition tree (leaf = 0, top-level all/any = 1, etc.).
 */
export function getVisibilityDepth(condition: VisibilityCondition): number {
  if ("all" in condition) {
    return 1 + Math.max(...condition.all.map(getVisibilityDepth));
  }
  if ("any" in condition) {
    return 1 + Math.max(...condition.any.map(getVisibilityDepth));
  }
  return 0;
}

/**
 * Collects all LeafConditions from a VisibilityCondition tree.
 */
export function collectLeafConditions(
  condition: VisibilityCondition
): LeafCondition[] {
  if ("all" in condition) {
    return condition.all.flatMap(collectLeafConditions);
  }
  if ("any" in condition) {
    return condition.any.flatMap(collectLeafConditions);
  }
  return [condition];
}

/**
 * Collects all referenced field keys in a VisibilityCondition tree.
 */
export function collectConditionFieldRefs(
  condition: VisibilityCondition
): string[] {
  return collectLeafConditions(condition).map((leaf) => leaf.field);
}

/**
 * Detects circular dependencies among fields' `visibleWhen` graphs using DFS.
 */
export function detectVisibilityCycles(
  fields: Array<{ key: string; visibleWhen?: VisibilityCondition }>
): Array<{ fieldKey: string; cyclePath: string[] }> {
  const adjacency = new Map<string, string[]>();
  for (const field of fields) {
    if (field.visibleWhen) {
      adjacency.set(
        field.key,
        Array.from(new Set(collectConditionFieldRefs(field.visibleWhen)))
      );
    }
  }

  const state = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=done
  const cycles: Array<{ fieldKey: string; cyclePath: string[] }> = [];
  const reported = new Set<string>();

  function dfs(node: string, stack: string[]): void {
    state.set(node, 1);
    const deps = adjacency.get(node) ?? [];
    for (const dep of deps) {
      const depState = state.get(dep) ?? 0;
      if (depState === 1) {
        const startIdx = stack.indexOf(dep);
        const cyclePath =
          startIdx >= 0 ? [...stack.slice(startIdx), dep] : [node, dep, node];
        const sig = [...cyclePath].sort().join("|");
        if (!reported.has(sig)) {
          reported.add(sig);
          cycles.push({ fieldKey: cyclePath[0] ?? node, cyclePath });
        }
      } else if (depState === 0 && adjacency.has(dep)) {
        dfs(dep, [...stack, dep]);
      }
    }
    state.set(node, 2);
  }

  for (const field of fields) {
    if ((state.get(field.key) ?? 0) === 0 && adjacency.has(field.key)) {
      dfs(field.key, [field.key]);
    }
  }

  return cycles;
}

function isTruthyValue(raw: unknown): boolean {
  if (raw === undefined || raw === null || raw === false) return false;
  if (typeof raw === "string") return raw.trim().length > 0;
  if (typeof raw === "number") return Number.isFinite(raw) && raw !== 0;
  if (Array.isArray(raw)) return raw.length > 0;
  return Boolean(raw);
}

function toFiniteNumber(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === "string" && raw.trim().length > 0) {
    const parsed = Number(raw.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function evaluateLeafCondition(
  leaf: LeafCondition,
  formData: Record<string, unknown>,
  fieldTypeByKey?: Map<string, string>,
  todayIso?: string
): boolean {
  const raw = Object.hasOwn(formData, leaf.field)
    ? formData[leaf.field]
    : undefined;
  const targetType = fieldTypeByKey?.get(leaf.field);

  switch (leaf.operator) {
    case "is_truthy":
      return isTruthyValue(raw);
    case "is_falsy":
      return !isTruthyValue(raw);
    case "eq": {
      if (targetType === "number") {
        const left = toFiniteNumber(raw);
        return left !== null && typeof leaf.value === "number"
          ? left === leaf.value
          : false;
      }
      if (targetType === "date" && typeof leaf.value === "string") {
        const expected = resolveDateToken(leaf.value, todayIso);
        return typeof raw === "string" && raw.trim() === expected;
      }
      return raw === leaf.value;
    }
    case "neq": {
      if (targetType === "number") {
        const left = toFiniteNumber(raw);
        return left !== null && typeof leaf.value === "number"
          ? left !== leaf.value
          : true;
      }
      if (targetType === "date" && typeof leaf.value === "string") {
        const expected = resolveDateToken(leaf.value, todayIso);
        return typeof raw !== "string" || raw.trim() !== expected;
      }
      return raw !== leaf.value;
    }
    case "in": {
      if (!Array.isArray(leaf.value) || typeof raw !== "string") return false;
      return leaf.value.includes(raw);
    }
    case "not_in": {
      if (!Array.isArray(leaf.value)) return true;
      if (typeof raw !== "string") return true;
      return !leaf.value.includes(raw);
    }
    case "contains": {
      if (!Array.isArray(raw) || typeof leaf.value !== "string") return false;
      return raw.includes(leaf.value);
    }
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      if (targetType === "date" || typeof leaf.value === "string") {
        if (typeof raw !== "string" || typeof leaf.value !== "string") {
          return false;
        }
        const left = raw.trim();
        const right = resolveDateToken(leaf.value, todayIso);
        if (!isValidIsoCalendarDate(left) || !isValidIsoCalendarDate(right)) {
          return false;
        }
        if (leaf.operator === "gt") return left > right;
        if (leaf.operator === "gte") return left >= right;
        if (leaf.operator === "lt") return left < right;
        return left <= right;
      }

      const left = toFiniteNumber(raw);
      const right = typeof leaf.value === "number" ? leaf.value : null;
      if (left === null || right === null) return false;
      if (leaf.operator === "gt") return left > right;
      if (leaf.operator === "gte") return left >= right;
      if (leaf.operator === "lt") return left < right;
      return left <= right;
    }
  }
}

/**
 * Evaluates a declarative `visibleWhen` condition tree against form data.
 */
export function evaluateVisibility(
  condition: VisibilityCondition | undefined,
  formData: Record<string, unknown>,
  fieldTypeByKey?: Map<string, string>,
  todayIso?: string
): boolean {
  if (!condition) return true;
  if ("all" in condition) {
    return condition.all.every((child) =>
      evaluateVisibility(child, formData, fieldTypeByKey, todayIso)
    );
  }
  if ("any" in condition) {
    return condition.any.some((child) =>
      evaluateVisibility(child, formData, fieldTypeByKey, todayIso)
    );
  }
  return evaluateLeafCondition(condition, formData, fieldTypeByKey, todayIso);
}

/**
 * Computes the set of visible field keys for a list of fields, respecting chained
 * visibility dependencies (a hidden field behaves as empty/unset for downstream conditions).
 */
export function getVisibleFieldKeys(
  fields: Array<{
    key: string;
    type: string;
    visibleWhen?: VisibilityCondition;
  }>,
  formData: Record<string, unknown>,
  todayIso?: string
): Set<string> {
  const fieldTypeByKey = new Map<string, string>();
  for (const field of fields) {
    fieldTypeByKey.set(field.key, field.type);
  }

  const effectiveData: Record<string, unknown> = { ...formData };
  const visible = new Set<string>(fields.map((f) => f.key));

  // Fixed-point iteration (max fields.length + 1 passes) guarantees topological convergence for any DAG
  const maxPasses = Math.min(fields.length + 1, 105);
  for (let pass = 0; pass < maxPasses; pass += 1) {
    let changed = false;
    for (const field of fields) {
      const nextVisible = evaluateVisibility(
        field.visibleWhen,
        effectiveData,
        fieldTypeByKey,
        todayIso
      );
      const wasVisible = visible.has(field.key);
      if (nextVisible !== wasVisible) {
        changed = true;
        if (nextVisible) {
          visible.add(field.key);
          if (Object.hasOwn(formData, field.key)) {
            effectiveData[field.key] = formData[field.key];
          }
        } else {
          visible.delete(field.key);
          delete effectiveData[field.key];
        }
      }
    }
    if (!changed) break;
  }

  return visible;
}

export const ALLOWED_OPERATORS_BY_FIELD_TYPE: Record<
  string,
  readonly VisibilityOperator[]
> = {
  checkbox: ["is_truthy", "is_falsy", "eq", "neq"],
  select: ["eq", "neq", "in", "not_in", "is_truthy", "is_falsy"],
  radio: ["eq", "neq", "in", "not_in", "is_truthy", "is_falsy"],
  multiselect: ["contains", "is_truthy", "is_falsy"],
  number: ["eq", "neq", "gt", "gte", "lt", "lte", "is_truthy", "is_falsy"],
  date: ["eq", "neq", "gt", "gte", "lt", "lte", "is_truthy", "is_falsy"],
  text: ["eq", "neq", "in", "not_in", "is_truthy", "is_falsy"],
  textarea: ["eq", "neq", "in", "not_in", "is_truthy", "is_falsy"],
  email: ["eq", "neq", "in", "not_in", "is_truthy", "is_falsy"],
  phone: ["eq", "neq", "in", "not_in", "is_truthy", "is_falsy"],
  url: ["eq", "neq", "in", "not_in", "is_truthy", "is_falsy"],
  file: [],
  info: [],
};
