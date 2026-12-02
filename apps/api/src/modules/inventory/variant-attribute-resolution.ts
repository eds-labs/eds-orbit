import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { AttributeValue } from "../../../../../packages/module-contracts/src/item-attributes.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { z } from "zod";
import { definitionAttributeRules } from "./attribute-admin.ts";
import type { attributeDefinitionView } from "./attribute-admin-schemas.ts";
import { actualAttributeIssue, attributeScope } from "./attribute-records.ts";
import {
  suggestAttributeValue,
  type CategoryAttributeSource,
} from "./attribute-resolution.ts";

type Definition = z.output<typeof attributeDefinitionView>;
type Versioned = { value: AttributeValue | null; version: number };
export type AttributeOrigin =
  "fixed" | "own" | "empty" | "group" | "category" | "missing";

export async function variantAttributeContext(
  tx: DbTx,
  scope: Scope,
  articleId: string,
) {
  const where = attributeScope(scope);
  const membership = await tx.inventoryVariant.findFirst({
    where: { ...where, articleId },
    select: { groupId: true, optionIds: true },
  });
  if (!membership) return null;
  const group = await tx.inventoryVariantGroup.findFirstOrThrow({
    where: { ...where, id: membership.groupId },
    select: { id: true, axisIds: true, version: true },
  });
  return { ...group, optionIds: membership.optionIds };
}

export function fixedAttributeValue(
  axisIds: readonly string[],
  options: readonly string[],
  definitionId: string,
): Versioned | undefined {
  const axis = axisIds.indexOf(definitionId);
  if (axis < 0) return undefined;
  const id = options[axis];
  return { value: id ? { kind: "single", optionIds: [id] } : null, version: 1 };
}

export function attributeState(input: {
  definition: Definition;
  categoryRules: CategoryAttributeSource[];
  primaryCategoryId: string | null;
  variant: boolean;
  fixed?: Versioned;
  own?: Versioned;
  empty?: boolean;
  inherited?: Versioned;
}) {
  const {
    definition,
    categoryRules,
    primaryCategoryId,
    variant,
    fixed,
    own,
    empty,
    inherited,
  } = input;
  const required = categoryRules.some((rule) => rule.required);
  const actual = fixed ?? own ?? (empty ? undefined : inherited);
  const higherPrecedence = variant && (Boolean(actual) || empty);
  const suggested = higherPrecedence
    ? { conflict: false, invalid: false, suggested: null }
    : suggestAttributeValue(
        definition.defaultValue,
        definitionAttributeRules(definition),
        categoryRules,
        primaryCategoryId,
      );
  const value = actual?.value ?? null;
  let origin: AttributeOrigin = "missing";
  if (fixed) origin = "fixed";
  else if (own) origin = "own";
  else if (empty) origin = "empty";
  else if (inherited) origin = "group";
  else if (suggested.suggested) origin = "category";
  return {
    origin,
    value,
    valueVersion: actual?.version ?? null,
    ownValue: fixed ? null : (own?.value ?? null),
    inheritedValue: inherited?.value ?? null,
    identityLocked: Boolean(fixed),
    suggested:
      actual || empty || !definition.active ? null : suggested.suggested,
    required,
    conflict: suggested.conflict,
    issue: actualAttributeIssue(
      definition,
      value,
      Boolean(actual),
      required,
      suggested.invalid,
    ),
  };
}
