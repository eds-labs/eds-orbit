import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  SalesPricingDraftPage,
  SalesPricingDraftRevision,
  SalesPricingDraftValue,
} from "../../../../../packages/schemas/src/sales-pricing-drafts.ts";
import { DomainError } from "../../shared.ts";
import { partnerIdentityProjection } from "../crm/contract.ts";
import { salesPricingArticles } from "../inventory/contract.ts";

type ReferenceFields = NonNullable<SalesPricingDraftRevision["labels"]>;

function references(value: SalesPricingDraftValue): ReferenceFields {
  switch (value.kind) {
    case "derivation":
      return { list: value.listId, referenceList: value.referenceListId };
    case "matrix":
      return {
        customerGroup: value.customerGroupId,
        articleGroup: value.articleGroupId,
      };
    case "customerDiscountMembership":
      return { customer: value.customerId, customerGroup: value.groupId };
    case "articleDiscountMembership":
      return { article: value.articleId, articleGroup: value.groupId };
    default:
      return {};
  }
}

function collect(
  rows: ReferenceFields[],
  ...fields: (keyof ReferenceFields)[]
) {
  return [
    ...new Set(
      rows.flatMap((row) =>
        fields
          .map((field) => row[field])
          .filter((id): id is string => id !== undefined),
      ),
    ),
  ];
}

async function articleLabels(tx: DbTx, s: Scope, ids: string[]) {
  try {
    const articles = await salesPricingArticles(
      tx,
      s,
      ids.map((articleId) => ({ articleId })),
    );
    return new Map(
      articles.flatMap((row) =>
        row ? [[row.id, `${row.sku} · ${row.name}`]] : [],
      ),
    );
  } catch (error) {
    // Match the native Sales price-rule projection when Inventory is unavailable.
    if (
      error instanceof DomainError &&
      (error.status === 403 || error.status === 404)
    )
      return new Map<string, string>();
    throw error;
  }
}

/** Adds current directory labels to a permission-filtered page of immutable revisions. */
export async function withPricingDraftLabels(
  tx: DbTx,
  s: Scope,
  page: SalesPricingDraftPage,
): Promise<SalesPricingDraftPage> {
  const scope = { projectId: s.projectId, workspaceId: s.workspaceId };
  const perRow = page.items.map(({ value }) => references(value));
  const articleIds = collect(perRow, "article");
  const customerIds = collect(perRow, "customer");
  const groupIds = collect(perRow, "customerGroup", "articleGroup");
  const listIds = collect(perRow, "list", "referenceList");
  const [articles, customers, groups, lists] = await Promise.all([
    articleLabels(tx, s, articleIds),
    customerIds.length
      ? tx.$queryRaw<{ id: string; label: string }[]>`
      WITH identities AS (${partnerIdentityProjection(s)})
      SELECT c.id, CONCAT(COALESCE(c."formattedNumber", c."legacyNumber", c.number::text), ' · ', p.name) AS label
      FROM "SalesCustomerProfile" c JOIN identities p ON p.id = c."partnerId"
      WHERE c."workspaceId" = ${s.workspaceId}::uuid AND c."projectId" = ${s.projectId}::uuid
        AND c.id = ANY(${customerIds}::uuid[])
    `
      : [],
    groupIds.length
      ? tx.$queryRaw<{ id: string; kind: string; label: string }[]>`
      SELECT h.id, h.kind, CONCAT(h.code, ' · ', r.value ->> 'name') AS label
      FROM "SalesPricingDraft" h
      CROSS JOIN LATERAL (
        SELECT value FROM "SalesPricingDraftRevision" v
        WHERE v."workspaceId" = h."workspaceId" AND v."projectId" = h."projectId" AND v."draftId" = h.id
        ORDER BY v.version DESC LIMIT 1
      ) r
      WHERE h."workspaceId" = ${s.workspaceId}::uuid AND h."projectId" = ${s.projectId}::uuid
        AND h.id = ANY(${groupIds}::uuid[]) AND h.kind IN ('customerDiscountGroup', 'articleDiscountGroup')
    `
      : [],
    listIds.length
      ? tx.$queryRaw<{ id: string; label: string }[]>`
      SELECT h.id, CONCAT(h.code, ' · ', r.name) AS label
      FROM "SalesPriceList" h
      CROSS JOIN LATERAL (
        SELECT name FROM "SalesPriceListRevision" v
        WHERE v."workspaceId" = h."workspaceId" AND v."projectId" = h."projectId" AND v."listId" = h.id
        ORDER BY v.version DESC LIMIT 1
      ) r
      WHERE h."workspaceId" = ${scope.workspaceId}::uuid AND h."projectId" = ${scope.projectId}::uuid
        AND h.id = ANY(${listIds}::uuid[])
    `
      : [],
  ]);
  const byCustomer = new Map(customers.map(({ id, label }) => [id, label]));
  const byGroup = new Map(
    groups.map(({ id, kind, label }) => [`${kind}:${id}`, label]),
  );
  const byList = new Map(lists.map(({ id, label }) => [id, label]));
  return {
    ...page,
    items: page.items.map((row, index) => {
      const {
        article,
        customer,
        articleGroup,
        customerGroup,
        list,
        referenceList,
      } = perRow[index]!;
      const labels: ReferenceFields = {};
      if (article) labels.article = articles.get(article);
      if (customer) labels.customer = byCustomer.get(customer);
      if (articleGroup)
        labels.articleGroup = byGroup.get(
          `articleDiscountGroup:${articleGroup}`,
        );
      if (customerGroup)
        labels.customerGroup = byGroup.get(
          `customerDiscountGroup:${customerGroup}`,
        );
      if (list) labels.list = byList.get(list);
      if (referenceList) labels.referenceList = byList.get(referenceList);
      return Object.values(labels).some(Boolean) ? { ...row, labels } : row;
    }),
  };
}
