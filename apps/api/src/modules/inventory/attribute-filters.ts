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
    const from = Prisma.sql`
      FROM "InventoryArticleAttribute" value
      WHERE value."workspaceId" = ${workspaceId}::uuid AND value."projectId" = ${projectId}::uuid
        AND value."articleId" = article.id AND value."definitionId" = ${definitionId}::uuid
    `;
    if (filter.op === "present" || filter.op === "missing") {
      const prefix =
        filter.op === "present" ? Prisma.sql`EXISTS` : Prisma.sql`NOT EXISTS`;
      parts.push(Prisma.sql`AND ${prefix} (SELECT 1 ${from})`);
      continue;
    }

    let condition: Prisma.Sql;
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
      condition = Prisma.sql`EXISTS (
        SELECT 1 FROM "InventoryArticleAttributeOption" link
        WHERE link."workspaceId" = ${workspaceId}::uuid AND link."projectId" = ${projectId}::uuid
          AND link."definitionId" = ${definitionId}::uuid AND link."valueId" = value.id AND link."optionId" IN (${options})
      )`;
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
    parts.push(Prisma.sql`AND EXISTS (SELECT 1 ${from} AND ${condition})`);
  }
  return Prisma.join(parts, " ");
}
