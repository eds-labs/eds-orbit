import {
  validateAttributeValue,
  type AttributeValidationRules,
  type AttributeValue,
} from "../../../../../packages/module-contracts/src/item-attributes.ts";
import { canonical } from "../../shared.ts";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";

export type CategoryAttributeSource = {
  assignedCategoryId: string;
  categoryId: string;
  categoryName: string;
  distance: number;
  definitionId: string;
  required: boolean;
  inherit: boolean;
  sortOrder: number;
  defaultValue: Prisma.JsonValue;
};

export async function findCategoryAttributeRules(
  tx: DbTx,
  { workspaceId, projectId }: Scope,
  categoryIds: readonly string[],
  includeDirect = true,
) {
  if (!categoryIds.length) return [];
  return tx.$queryRaw<CategoryAttributeSource[]>(Prisma.sql`
    WITH RECURSIVE paths AS (
      SELECT category.id AS "assignedCategoryId", category.id, category.name, category."parentId",
             0 AS distance, ARRAY[category.id] AS trail
      FROM "InventoryCategory" category
      WHERE category."workspaceId" = ${workspaceId}::uuid
        AND category."projectId" = ${projectId}::uuid
        AND category.id IN (${Prisma.join(categoryIds.map((id) => Prisma.sql`${id}::uuid`))})
      UNION ALL
      SELECT child."assignedCategoryId", parent.id, parent.name, parent."parentId",
             child.distance + 1, child.trail || parent.id
      FROM paths child
      JOIN "InventoryCategory" parent ON parent.id = child."parentId"
        AND parent."workspaceId" = ${workspaceId}::uuid
        AND parent."projectId" = ${projectId}::uuid
      WHERE parent.id <> ALL(child.trail)
    )
    SELECT DISTINCT ON (paths."assignedCategoryId", rule."definitionId")
      paths."assignedCategoryId", paths.id AS "categoryId", paths.name AS "categoryName",
      paths.distance, rule."definitionId", rule.required, rule.inherit, rule."sortOrder", rule."defaultValue"
    FROM paths JOIN "InventoryCategoryAttribute" rule ON rule."categoryId" = paths.id
      AND rule."workspaceId" = ${workspaceId}::uuid AND rule."projectId" = ${projectId}::uuid
    WHERE (paths.distance = 0 AND ${includeDirect}) OR (paths.distance > 0 AND rule.inherit)
    ORDER BY paths."assignedCategoryId", rule."definitionId", paths.distance
  `);
}

export function suggestAttributeValue(
  defaultValue: AttributeValue | null,
  validation: AttributeValidationRules,
  rules: CategoryAttributeSource[],
  primary: string | null,
) {
  const preferred = rules.find(
    (rule) => rule.assignedCategoryId === primary && rule.defaultValue !== null,
  );
  const candidates = preferred
    ? [preferred.defaultValue]
    : rules
        .filter((rule) => rule.defaultValue !== null)
        .map((rule) => rule.defaultValue);
  if (!candidates.length && defaultValue !== null)
    candidates.push(defaultValue);
  const distinct = new Map<string, AttributeValue>();
  let invalid = false;
  for (const candidate of candidates) {
    const result = validateAttributeValue(candidate, validation);
    if (result.issue) invalid = true;
    else distinct.set(canonical(result.value), result.value);
  }
  const conflict = distinct.size > 1 || (invalid && distinct.size > 0);
  return {
    conflict,
    invalid,
    suggested:
      conflict || invalid ? null : (distinct.values().next().value ?? null),
  };
}
