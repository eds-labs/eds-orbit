import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import {
  attributeValueSchema,
  hasAttributeValue,
  validateAttributeValue,
  type AttributeValue,
} from "../../../../../packages/module-contracts/src/item-attributes.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import { definitionAttributeRules } from "./attribute-admin.ts";
import type { attributeDefinitionView } from "./attribute-admin-schemas.ts";
import type { z } from "zod";

type Definition = z.output<typeof attributeDefinitionView>;
type ArticleRow = Prisma.InventoryArticleAttributeGetPayload<object>;
type GroupRow = Prisma.InventoryVariantGroupAttributeGetPayload<object>;
export type StoredAttribute<Row = ArticleRow | GroupRow> = {
  row: Row;
  value: AttributeValue | null;
  optionIds: string[];
};
export const attributeScope = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

function unwrapValue(row: ArticleRow | GroupRow, optionIds: string[]) {
  const base = { kind: row.kind };
  let candidate: unknown;
  switch (row.kind) {
    case "text":
    case "multiline":
      candidate = {
        ...base,
        text: row.textValue,
        translations: row.translations,
      };
      break;
    case "boolean":
      candidate = { ...base, boolean: row.booleanValue };
      break;
    case "single":
    case "multi":
      candidate = { ...base, optionIds };
      break;
    case "measurement":
      candidate = {
        ...base,
        number: row.numericValue?.toFixed(),
        unitCode: row.unitCode,
      };
      break;
    default:
      candidate = { ...base, number: row.numericValue?.toFixed() };
  }
  return attributeValueSchema.safeParse(candidate).data ?? null;
}

function records<Row extends ArticleRow | GroupRow>(
  rows: Row[],
  links: { valueId: string; optionId: string }[],
): StoredAttribute<Row>[] {
  const selected = new Map<string, string[]>();
  for (const { valueId, optionId } of links) {
    const list = selected.get(valueId) ?? [];
    list.push(optionId);
    selected.set(valueId, list);
  }
  return rows.map((row) => {
    const optionIds = selected.get(row.id) ?? [];
    return { row, optionIds, value: unwrapValue(row, optionIds) };
  });
}

export async function articleAttributeRecords(
  tx: DbTx,
  scope: Scope,
  articleIds: readonly string[],
  definitionIds?: readonly string[],
) {
  const tenant = attributeScope(scope);
  const rows = await tx.inventoryArticleAttribute.findMany({
    where: {
      ...tenant,
      articleId: { in: [...articleIds] },
      ...(definitionIds ? { definitionId: { in: [...definitionIds] } } : {}),
    },
  });
  const links = rows.length
    ? await tx.inventoryArticleAttributeOption.findMany({
        where: { ...tenant, valueId: { in: rows.map(({ id }) => id) } },
        select: { valueId: true, optionId: true },
        orderBy: { optionId: "asc" },
      })
    : [];
  return records(rows, links);
}

export async function groupAttributeRecords(
  tx: DbTx,
  scope: Scope,
  groupId: string,
) {
  const tenant = attributeScope(scope);
  const rows = await tx.inventoryVariantGroupAttribute.findMany({
    where: { ...tenant, groupId },
  });
  const links = rows.length
    ? await tx.inventoryVariantGroupAttributeOption.findMany({
        where: { ...tenant, valueId: { in: rows.map(({ id }) => id) } },
        select: { valueId: true, optionId: true },
        orderBy: { optionId: "asc" },
      })
    : [];
  return new Map(
    records(rows, links).map((stored) => [stored.row.definitionId, stored]),
  );
}

export function attributeValueData(value: AttributeValue) {
  return {
    textValue: "text" in value ? value.text : null,
    booleanValue: "boolean" in value ? value.boolean : null,
    numericValue: "number" in value ? value.number : null,
    unitCode: "unitCode" in value ? value.unitCode : null,
    translations: "text" in value ? (value.translations ?? {}) : {},
  };
}

export function checkedAttributeValue(
  value: AttributeValue,
  definition: Definition,
  retained?: string[],
) {
  if (!definition.active)
    throw new DomainError("ATTRIBUTE_DEFINITION_INACTIVE", 409);
  const checked = validateAttributeValue(
    value,
    definitionAttributeRules(definition),
    retained,
  );
  if (checked.issue)
    throw new DomainError(
      checked.issue === "inactive-option"
        ? "ATTRIBUTE_OPTION_INACTIVE"
        : "ATTRIBUTE_VALUE_INVALID",
      400,
    );
  return checked.value;
}

export function actualAttributeIssue(
  definition: Definition,
  value: AttributeValue | null,
  supplied: boolean,
  required: boolean,
  invalidDefault = false,
) {
  if (!definition.active) return "archived-definition" as const;
  const options = value && "optionIds" in value ? value.optionIds : [];
  if (supplied) {
    if (
      !value ||
      validateAttributeValue(
        value,
        definitionAttributeRules(definition),
        options,
      ).issue !== null
    )
      return "invalid-value" as const;
    if (
      definition.options.some(
        ({ id, active }) => !active && options.includes(id),
      )
    )
      return "archived-option" as const;
  } else if (invalidDefault) return "invalid-value" as const;
  if (required && !hasAttributeValue(value)) return "missing-required" as const;
  return null;
}
