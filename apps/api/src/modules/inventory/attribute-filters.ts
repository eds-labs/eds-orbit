import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import {
  compareAttributeNumbers,
  validateAttributeValue,
  type AttributeFilter,
} from "../../../../../packages/module-contracts/src/item-attributes.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import { readAttributeDefinitions } from "./attribute-admin.ts";

function badFilter(): never {
  throw new DomainError("ATTRIBUTE_FILTER_INVALID", 400);
}

export async function attributeFilterSql(
  tx: DbTx,
  scope: Scope,
  filters: AttributeFilter[] | undefined,
) {
  if (!filters?.length) return Prisma.empty;
  const { workspaceId, projectId } = scope;
  const definitions = await readAttributeDefinitions(
    tx,
    scope,
    filters.map(({ definitionId }) => definitionId),
  );
  const parts: Prisma.Sql[] = [];
  for (const filter of filters) {
    const { definitionId } = filter;
    const def = definitions.find(({ id }) => id === definitionId);
    if (!def?.active || !def.filterable) badFilter();
    const variantScope = Prisma.sql`variant."workspaceId" = article."workspaceId"
      AND variant."projectId" = article."projectId" AND variant."articleId" = article.id`;
    const fromAxis = Prisma.sql`
      FROM "InventoryVariant" variant
      JOIN "InventoryVariantGroup" template ON
        (template."workspaceId", template."projectId", template.id) =
        (variant."workspaceId", variant."projectId", variant."groupId")
      WHERE ${variantScope} AND ${definitionId}::uuid = ANY(template."axisIds")`;
    const fixed = Prisma.sql`EXISTS (SELECT 1 ${fromAxis})`;
    const fromOwn = Prisma.sql`
      FROM "InventoryArticleAttribute" value
      WHERE value."workspaceId" = ${workspaceId}::uuid AND value."projectId" = ${projectId}::uuid
        AND value."articleId" = article.id AND value."definitionId" = ${definitionId}::uuid`;
    const actualOwn = Prisma.sql`EXISTS (SELECT 1 ${fromOwn})`;
    const fromGroup = Prisma.sql`
      FROM "InventoryVariant" variant
      JOIN "InventoryVariantGroupAttribute" value ON
        (value."workspaceId", value."projectId", value."groupId") =
        (variant."workspaceId", variant."projectId", variant."groupId")
      WHERE ${variantScope} AND value."definitionId" = ${definitionId}::uuid
        AND NOT ${actualOwn}
        AND NOT EXISTS (SELECT 1 FROM "InventoryVariantAttributeEmpty" empty
          WHERE (empty."workspaceId", empty."projectId", empty."articleId", empty."definitionId") =
                (article."workspaceId", article."projectId", article.id, ${definitionId}::uuid))`;
    if (filter.op === "present" || filter.op === "missing") {
      const any = Prisma.sql`(${fixed} OR ${actualOwn} OR EXISTS (SELECT 1 ${fromGroup}))`;
      parts.push(
        filter.op === "present"
          ? Prisma.sql`AND ${any}`
          : Prisma.sql`AND NOT ${any}`,
      );
      continue;
    }

    let condition: Prisma.Sql;
    let groupCondition: Prisma.Sql | undefined;
    let fixedCondition: Prisma.Sql = Prisma.sql`FALSE`;
    if (filter.op === "options") {
      if (
        (def.kind !== "single" && def.kind !== "multi") ||
        filter.optionIds.some(
          (id) => !def.options.some((option) => option.id === id),
        )
      )
        badFilter();
      const options = Prisma.join(
        filter.optionIds.map((id) => Prisma.sql`${id}::uuid`),
      );
      const match = Prisma.sql`WHERE link."workspaceId" = ${workspaceId}::uuid AND link."projectId" = ${projectId}::uuid
          AND link."definitionId" = ${definitionId}::uuid AND link."valueId" = value.id AND link."optionId" IN (${options})`;
      condition = Prisma.sql`EXISTS (SELECT 1 FROM "InventoryArticleAttributeOption" link ${match})`;
      groupCondition = Prisma.sql`EXISTS (SELECT 1 FROM "InventoryVariantGroupAttributeOption" link ${match})`;
      fixedCondition = Prisma.sql`EXISTS (SELECT 1 ${fromAxis}
        AND variant."optionIds"[array_position(template."axisIds", ${definitionId}::uuid)] IN (${options}))`;
    } else if (filter.op === "range") {
      if (
        def.kind !== "integer" &&
        def.kind !== "decimal" &&
        def.kind !== "measurement"
      )
        badFilter();
      const { min, max } = filter;
      if (
        min !== undefined &&
        max !== undefined &&
        compareAttributeNumbers(min, max) > 0
      )
        badFilter();
      const lower =
        min === undefined
          ? Prisma.sql`TRUE`
          : Prisma.sql`value."numericValue" >= ${min}::numeric`;
      const upper =
        max === undefined
          ? Prisma.sql`TRUE`
          : Prisma.sql`value."numericValue" <= ${max}::numeric`;
      condition = Prisma.sql`${lower} AND ${upper}`;
    } else if (filter.op === "equals") {
      const normalized = validateAttributeValue(filter.value, {
        kind: def.kind,
        unitCode: def.unitCode,
        translatable: false,
      });
      if (normalized.issue || "optionIds" in normalized.value) badFilter();
      const match = normalized.value;
      if ("text" in match)
        condition = Prisma.sql`value."textValue" = ${match.text}`;
      else if ("boolean" in match)
        condition = Prisma.sql`value."booleanValue" = ${match.boolean}`;
      else
        condition = Prisma.sql`value."numericValue" = ${match.number}::numeric`;
    } else {
      badFilter();
    }
    parts.push(Prisma.sql`AND (
      ${fixedCondition} OR (NOT ${fixed} AND (
        EXISTS (SELECT 1 ${fromOwn} AND ${condition}) OR
        EXISTS (SELECT 1 ${fromGroup} AND ${groupCondition ?? condition})
      ))
    )`);
  }
  return Prisma.join(parts, " ");
}
