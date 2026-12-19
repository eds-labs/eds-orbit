import { randomUUID } from "node:crypto";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesVariantPolicyRevision,
  type SalesVariantPricePolicyRevision,
  type SalesVariantPolicyInput,
} from "../../../../../packages/schemas/src/sales-variant-pricing.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { readSalesPricingVariantGroup, salesPricingArticles } from "../inventory/contract.ts";
import { recordCommercePriceChange } from "./commerce-pricing-events.ts";
import { listAt } from "./pricing-store.ts";

type Row = Awaited<
  ReturnType<DbTx["salesVariantPricePolicyRevision"]["create"]>
>;
type Target = Pick<SalesVariantPolicyInput, "kind" | "currency" | "listId">;
type Lookup = {
  articleId: string;
  variantGroupId: string;
  currency: string;
  on: string;
};
const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const unavailable = () => new DomainError("NOT_FOUND", 404);
const day = (value: Date) => value.toISOString().slice(0, 10);

function view(row: Row): SalesVariantPricePolicyRevision {
  return salesVariantPolicyRevision.parse({
    id: row.id,
    listId: row.listId,
    kind: row.kind,
    currency: row.currency,
    mode: row.mode,
    validFrom: day(row.validFrom),
    version: row.version,
    recordedAt: row.recordedAt.toISOString(),
    recordedBy: row.recordedBy,
    reason: row.reason,
  });
}

export async function readVariantPricePolicy(
  tx: DbTx,
  s: Scope,
  articleId: string,
  target: Target,
  on: string,
) {
  const group = await readSalesPricingVariantGroup(tx, s, articleId);
  if (!group) return { group, latest: null, effective: null, recent: [] };
  const where = {
    ...tenant(s),
    articleId,
    variantGroupId: group.id,
    ...target,
  };
  const [recent, effective] = await Promise.all([
    tx.salesVariantPricePolicyRevision.findMany({
      where,
      orderBy: { version: "desc" },
      take: 20,
    }),
    tx.salesVariantPricePolicyRevision.findFirst({
      where: { ...where, validFrom: { lte: new Date(on) } },
      orderBy: { version: "desc" },
    }),
  ]);
  const items = recent.map(view);
  return {
    group,
    latest: items[0] ?? null,
    effective: effective && view(effective),
    recent: items,
  };
}

export async function publishVariantPricePolicy(
  tx: DbTx,
  s: Scope,
  articleId: string,
  input: SalesVariantPolicyInput,
) {
  const requestHash = hash({ actor: s.userId, articleId, input });
  const replay = await tx.salesVariantPricePolicyRevision.findFirst({
    where: { ...tenant(s), requestId: input.requestId },
  });
  if (replay) {
    if (replay.requestHash !== requestHash)
      throw new DomainError("RETRY_CONFLICT", 409);
    return view(replay);
  }
  const [article] = await salesPricingArticles(tx, s, [{ articleId }]);
  const group = article?.variantGroup;
  if (!group) throw unavailable();
  const {
    mode,
    kind,
    currency,
    listId,
    validFrom,
    expectedVersion,
    requestId,
    reason,
  } = input;
  if (listId) {
    const list = await listAt(tx, s, listId, validFrom);
    if (!list) throw unavailable();
    if (list.currency !== currency)
      throw new DomainError("SALES_PRICE_CURRENCY_MISMATCH", 422);
  }
  if (
    (mode === "inherit" || mode === "reset") &&
    (!group.active || group.baseUnitCode !== article.baseUnit)
  )
    throw new DomainError("SALES_VARIANT_GROUP_UNAVAILABLE", 409);

  const where = {
    ...tenant(s),
    articleId,
    variantGroupId: group.id,
    kind,
    currency,
    listId,
  };
  const latest = await tx.salesVariantPricePolicyRevision.findFirst({
    where,
    orderBy: { version: "desc" },
    select: { version: true },
  });
  if ((latest?.version ?? null) !== expectedVersion)
    throw new DomainError("VERSION_CONFLICT", 409);

  const row = await tx.salesVariantPricePolicyRevision.create({
    data: {
      ...where,
      id: randomUUID(),
      validFrom: new Date(validFrom),
      version: (latest?.version ?? 0) + 1,
      mode: mode === "reset" ? "inherit" : mode,
      requestId,
      requestHash,
      recordedBy: s.userId,
      reason,
    },
  });
  await audit(tx, s, "sales.variant_price_policy.published", row.id);
  await recordCommercePriceChange(tx, s, {
    kind: "variant_policy",
    id: row.id,
    revisionId: row.id,
    version: row.version,
    articleId,
    variantGroupId: group.id,
    ...(listId && { listId }),
  });
  return view(row);
}

/** Load one date-effective revision per policy target in one bounded query for the quote batch. */
export async function loadVariantPricePolicies(
  tx: DbTx,
  s: Scope,
  requests: readonly (Lookup & { position: number })[],
) {
  const result = new Map<number, SalesVariantPricePolicyRevision[]>();
  if (!requests.length) return result;
  const rows = await tx.$queryRaw<(Row & { position: number })[]>`
    SELECT q.position, r.*
    FROM jsonb_to_recordset(${JSON.stringify(requests)}::jsonb)
      AS q(position integer, "articleId" uuid, "variantGroupId" uuid, currency text, "on" date)
    CROSS JOIN LATERAL (
      SELECT DISTINCT ON (p.kind, p."listId") p.*
      FROM "SalesVariantPricePolicyRevision" p
      WHERE p."workspaceId" = ${s.workspaceId}::uuid AND p."projectId" = ${s.projectId}::uuid
        AND p."articleId" = q."articleId" AND p."variantGroupId" = q."variantGroupId"
        AND p.currency = q.currency AND p."validFrom" <= q."on"
      ORDER BY p.kind, p."listId", p.version DESC
      LIMIT 201
    ) r
  `;
  for (const row of rows) {
    const items = result.get(row.position) ?? [];
    if (items.length >= 200) throw new DomainError("SALES_PRICING_LIMIT", 409);
    items.push(view(row));
    result.set(row.position, items);
  }
  return result;
}
