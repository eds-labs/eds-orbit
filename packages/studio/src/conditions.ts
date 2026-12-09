import { z } from "zod";
import type { StudioText } from "./layout.ts";

export type StudioConditionValue =
  string | number | boolean | null | readonly string[];
export const studioConditionOperators = [
  "eq",
  "ne",
  "empty",
  "notEmpty",
  "gt",
  "lt",
  "contains",
  "and",
  "or",
] as const;
export type StudioConditionOperator = (typeof studioConditionOperators)[number];
export type StudioCondition =
  | { op: "and" | "or"; rules: StudioCondition[] }
  | {
      op: Exclude<StudioConditionOperator, "and" | "or">;
      sourceId: string;
      value?: string | number | boolean;
    };

export type StudioConditionSource = Readonly<{
  id: string;
  label: StudioText;
  type: "string" | "number" | "boolean" | "enum" | "enumList";
  values?: readonly string[];
}>;

const group = z.strictObject({
  op: z.enum(["and", "or"]),
  rules: z.array(z.unknown()).min(2).max(8),
});
const leaf = z.strictObject({
  op: z.enum(["eq", "ne", "empty", "notEmpty", "gt", "lt", "contains"]),
  sourceId: z.string().min(1).max(128),
  value: z.union([z.string().max(160), z.number(), z.boolean()]).optional(),
});
const node = z.discriminatedUnion("op", [group, leaf]);

export function conditionOperatorsForSource(source: StudioConditionSource) {
  switch (source.type) {
    case "number":
      return ["eq", "ne", "empty", "notEmpty", "gt", "lt"] as const;
    case "enumList":
      return ["empty", "notEmpty", "contains"] as const;
    default:
      return ["eq", "ne", "empty", "notEmpty"] as const;
  }
}

/** Inspect one bounded AST without recursive Zod parsing of untrusted data. */
export function parseStudioCondition(
  input: unknown,
  sources: ReadonlyMap<string, StudioConditionSource>,
): StudioCondition | null {
  let count = 0;
  function parse(value: unknown, depth: number): StudioCondition | null {
    if (++count > 24 || depth > 4) return null;
    const parsed = node.safeParse(value);
    if (!parsed.success) return null;
    const condition = parsed.data;
    if ("rules" in condition) {
      const rules: StudioCondition[] = [];
      for (const child of condition.rules) {
        const rule = parse(child, depth + 1);
        if (!rule) return null;
        rules.push(rule);
      }
      return { op: condition.op, rules };
    }
    const source = sources.get(condition.sourceId);
    if (
      !source ||
      !(conditionOperatorsForSource(source) as readonly string[]).includes(
        condition.op,
      )
    )
      return null;
    const operand = condition.value;
    if (condition.op === "empty" || condition.op === "notEmpty")
      return operand === undefined ? condition : null;
    if (source.type === "enum" || source.type === "enumList")
      return typeof operand === "string" && source.values?.includes(operand)
        ? condition
        : null;
    return typeof operand === source.type ? condition : null;
  }

  return parse(input, 1);
}

function isEmpty(value: StudioConditionValue) {
  return (
    value === null ||
    (typeof value === "string" && value.trim() === "") ||
    (Array.isArray(value) && value.length === 0)
  );
}

/** Undefined models an unavailable or unauthorized source. Null is a known empty source. */
export function evaluateStudioCondition(
  rule: StudioCondition | undefined,
  values: Readonly<Record<string, StudioConditionValue | undefined>>,
  sources?: readonly StudioConditionSource[],
): boolean {
  function evaluate(condition: StudioCondition): boolean | undefined {
    if ("rules" in condition) {
      const tests = condition.rules.map(evaluate);
      if (condition.op === "and") {
        if (tests.includes(false)) return false;
        return tests.every((test) => test === true) ? true : undefined;
      }
      if (tests.includes(true)) return true;
      return tests.every((test) => test === false) ? false : undefined;
    }
    if (!Object.hasOwn(values, condition.sourceId)) return undefined;
    const value = values[condition.sourceId];
    if (value === undefined) return undefined;
    const source = sources?.find(({ id }) => id === condition.sourceId);
    if (sources && !source) return undefined;
    if (source && value !== null) {
      const type = source.type;
      if (type === "enum") {
        if (
          typeof value !== "string" ||
          (!isEmpty(value) && !source.values?.includes(value))
        )
          return undefined;
      } else if (type === "enumList") {
        if (
          !Array.isArray(value) ||
          !value.every((item) => source.values?.includes(item))
        )
          return undefined;
      } else if (
        typeof value !== type ||
        (type === "number" && !Number.isFinite(value))
      ) {
        return undefined;
      }
    }
    if (condition.op === "empty") return isEmpty(value);
    if (condition.op === "notEmpty") return !isEmpty(value);
    if (condition.op === "contains")
      return Array.isArray(value) && typeof condition.value === "string"
        ? value.includes(condition.value)
        : undefined;
    if (condition.op === "gt" || condition.op === "lt") {
      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        typeof condition.value !== "number"
      )
        return undefined;
      return condition.op === "gt"
        ? value > condition.value
        : value < condition.value;
    }
    if (value !== null && typeof value !== typeof condition.value)
      return undefined;
    return condition.op === "eq"
      ? value === condition.value
      : value !== condition.value;
  }

  return !rule || evaluate(rule) === true;
}
