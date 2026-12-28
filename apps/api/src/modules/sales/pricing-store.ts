import { createHash, randomUUID } from "node:crypto";
import type { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import {
  decimalToMicros,
  formatMicros,
} from "../../../../../packages/money/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesPriceListRevision,
  salesPriceRuleRevision,
  type SalesPriceListInput,
  salesPriceListQuery,
  type SalesPriceListRevision,
  type SalesPriceRuleInput,
  salesPriceRuleQuery,
  type SalesPriceRuleRevision,
} from "../../../../../packages/schemas/src/sales-pricing.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError } from "../../shared.ts";
import { partnerIdentityProjection } from "../crm/contract.ts";
import { salesPricingArticles, salesPricingSubjectFilter, salesPricingVariantGroups } from "../inventory/contract.ts";
import { lockPriceRulePolicies, type MarginRevision } from "./article-margin-policy.ts";
import { CONDITIONS_READ } from "./permissions.ts";
import { recordCommercePriceChange } from "./commerce-pricing-events.ts";
import { assertSalesPriceChannels } from "./pricing-channel.ts";

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const today = () => new Date().toISOString().slice(0, 10);
const date = (value: string) => new Date(`${value}T00:00:00.000Z`);
const day = (value: Date) => value.toISOString().slice(0, 10);
const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

const notFound = () => new DomainError("NOT_FOUND", 404);
const stale = () => new DomainError("VERSION_CONFLICT", 409);
const invalid = (code = "SALES_PRICE_RULE_INVALID") =>
  new DomainError(code, 422);

type ListRow = Awaited<ReturnType<DbTx["salesPriceList"]["create"]>>;
type ListRevisionRow = Awaited<
  ReturnType<DbTx["salesPriceListRevision"]["create"]>
>;
type RuleRow = Awaited<ReturnType<DbTx["salesPriceRule"]["create"]>>;
type RuleRevisionRow = Awaited<
  ReturnType<DbTx["salesPriceRuleRevision"]["create"]>
>;
type TimedRow = {
  id: string;
  version: number;
  validFrom: Date;
  validUntil: Date | null;
  archived: boolean;
  recordedBy: string;
  recordedAt: Date;
};
type ResolvedListRow = ListRevisionRow &
  Pick<ListRow, "code" | "currency" | "standard">;
type ResolvedRuleRow = RuleRevisionRow &
  Omit<RuleRow, "id" | "workspaceId" | "projectId">;

function timedView(row: TimedRow) {
  return {
    id: row.id,
    version: row.version,
    validFrom: day(row.validFrom),
    validUntil: row.validUntil ? day(row.validUntil) : null,
    archived: row.archived,
    recordedBy: row.recordedBy,
    recordedAt: row.recordedAt.toISOString(),
  };
}

function listView(row: ResolvedListRow): SalesPriceListRevision {
  return salesPriceListRevision.parse({
    ...timedView(row),
    listId: row.listId,
    code: row.code,
    name: row.name,
    currency: row.currency,
    standard: row.standard,
  });
}

function ruleView(row: ResolvedRuleRow): SalesPriceRuleRevision {
  const net =
    row.amountMicros === null ? null : formatMicros(row.amountMicros, 6);
  const details = row.details as Record<string, unknown>;
  const options = row.resolverOptions as {
    channelId?: string;
    channelActive?: boolean;
    combineQuantityDiscount?: boolean;
  } | null;
  const value = {
    kind: row.kind,
    ...details,
    ...(options?.channelId ? { channelId: options.channelId } : {}),
    ...(options?.combineQuantityDiscount !== undefined
      ? { combineQuantityDiscount: options.combineQuantityDiscount }
      : {}),
  };
  if (row.kind === "price" || row.kind === "floor" || row.kind === "retail")
    Object.assign(value, { net });
  if (row.kind === "discount" && net !== null)
    Object.assign(value, { discount: { type: "fixed", net } });
  return salesPriceRuleRevision.parse({
    ...timedView(row),
    ...(options?.channelId && { archived: options.channelActive !== true }),
    ruleId: row.ruleId,
    articleId: row.articleId,
    ...(row.variantGroupId && { variantGroupId: row.variantGroupId }),
    listId: row.listId,
    currency: row.currency,
    unitCode: row.unitCode,
    customerId: row.customerId,
    groupId: row.groupId,
    kind: row.kind,
    scope: row.scope,
    priority: row.priority,
    unit: row.baseUnit && {
      baseUnit: row.baseUnit,
      numerator: row.numerator,
      denominator: row.denominator,
    },
    value,
  });
}

function persistedRule(value: SalesPriceRuleInput["value"], archived: boolean): {
  amountMicros: bigint | null;
  details: Prisma.InputJsonObject;
  resolverOptions?: Prisma.InputJsonObject;
} {
  switch (value.kind) {
    case "price": {
      const { kind: _kind, net, channelId, combineQuantityDiscount, ...details } = value;
      const resolverOptions = {
        ...(channelId && { channelId, channelActive: !archived }),
        ...(combineQuantityDiscount !== undefined && { combineQuantityDiscount }),
      };
      return {
        amountMicros: decimalToMicros(net),
        details,
        ...(Object.keys(resolverOptions).length > 0 && { resolverOptions }),
      };
    }
    case "floor":
    case "retail":
      return {
        amountMicros: decimalToMicros(value.net),
        details: { convert: value.convert },
      };
    case "discount":
      return value.discount.type === "fixed"
        ? { amountMicros: decimalToMicros(value.discount.net), details: {} }
        : { amountMicros: null, details: { discount: value.discount } };
    case "assignment":
      return { amountMicros: null, details: { exclusive: value.exclusive } };
  }
}

function pagination(query: {
  page?: number | undefined;
  pageSize?: number | undefined;
}) {
  const pageSize = Math.min(query.pageSize ?? 30, 50);
  const page = query.page ?? 1;
  return { page, pageSize, offset: (page - 1) * pageSize };
}

const listSelect = Prisma.sql`h.code, h.currency, h.standard, r.*`;
const ruleSelect = Prisma.sql`h.kind, h.scope, h.currency, h."articleId", h."unitCode",
    h."customerId", h."groupId", h."listId", h."variantGroupId", r.*`;
const listScope = (s: Scope) =>
  Prisma.sql`h."workspaceId" = ${s.workspaceId}::uuid AND h."projectId" = ${s.projectId}::uuid`;
const ruleScope = listScope;
function businessDay(on: string | Prisma.Sql) {
  return typeof on === "string" ? Prisma.sql`${on}::date` : on;
}
const when = (on?: string | Prisma.Sql) =>
  on ? Prisma.sql`AND v."validFrom" <= ${businessDay(on)}` : Prisma.empty;
const valid = (on: string | Prisma.Sql) =>
  Prisma.sql`AND NOT r.archived AND (r."validUntil" IS NULL OR r."validUntil" >= ${businessDay(on)})`;
// A v1 reader treats channel-only rules as archived. The extended reader
// applies their separate activation bit before matching the authorized channel.
const ruleArchived = Prisma.sql`(r.archived AND NOT COALESCE(r."resolverOptions" @> '{"channelActive":true}'::jsonb, false))`;
const validRule = (on: string | Prisma.Sql) =>
  Prisma.sql`AND NOT ${ruleArchived} AND (r."validUntil" IS NULL OR r."validUntil" >= ${businessDay(on)})`;

const effectiveLists = (on?: string | Prisma.Sql) => Prisma.sql`
  FROM "SalesPriceList" h
  CROSS JOIN LATERAL (
    SELECT v.* FROM "SalesPriceListRevision" v
    WHERE v."projectId" = h."projectId" AND v."listId" = h.id ${when(on)}
    ORDER BY v.version DESC LIMIT 1
  ) r`;

const effectiveRules = (on?: string | Prisma.Sql) => Prisma.sql`
  FROM "SalesPriceRule" h
  CROSS JOIN LATERAL (
    SELECT v.* FROM "SalesPriceRuleRevision" v
    WHERE v."projectId" = h."projectId" AND v."ruleId" = h.id ${when(on)}
    ORDER BY v.version DESC LIMIT 1
  ) r`;

export async function standardListHead(tx: DbTx, s: Scope, currency: SalesPriceListRevision["currency"]) {
  return tx.salesPriceList.findFirst({
    where: { ...tenant(s), currency, standard: true },
    select: { id: true },
  });
}

export async function listAt(tx: DbTx, s: Scope, listId: string, on?: string) {
  const [row] = await tx.$queryRaw<ResolvedListRow[]>`
    SELECT ${listSelect} ${effectiveLists(on)}
    WHERE ${listScope(s)} AND h.id = ${listId}::uuid
    ${on ? valid(on) : Prisma.empty}
  `;
  return row ? listView(row) : null;
}

function condition(scope: SalesPriceRuleInput["scope"]) {
  return scope === "customer" || scope === "group";
}

const ruleAccess = (conditions: boolean) =>
  conditions
    ? Prisma.sql`h.scope IN ('customer', 'group')`
    : Prisma.sql`h.scope IN ('list', 'standard')`;

export async function currentRule(
  tx: DbTx,
  s: Scope,
  ruleId: string,
  conditions: boolean,
) {
  const [row] = await tx.$queryRaw<ResolvedRuleRow[]>`
    SELECT ${ruleSelect} ${effectiveRules()}
    WHERE ${ruleScope(s)} AND h.id = ${ruleId}::uuid AND ${ruleAccess(conditions)}
  `;
  return row ? ruleView(row) : null;
}

function byString(value: string | undefined, column: Prisma.Sql, uuid = false) {
  return value === undefined
    ? Prisma.empty
    : Prisma.sql`AND ${column} = ${value}${uuid ? Prisma.sql`::uuid` : Prisma.empty}`;
}

export async function listPriceLists(
  tx: DbTx,
  s: Scope,
  query: z.output<typeof salesPriceListQuery>,
  { excludeStandard = false }: { excludeStandard?: boolean } = {},
) {
  const { page, pageSize, offset } = pagination(query);
  const { on, q } = query;
  const from = Prisma.sql`
    ${effectiveLists(on)} WHERE ${listScope(s)}
    ${byString(query.listId, Prisma.sql`h.id`, true)}
    ${byString(query.currency, Prisma.sql`h.currency`)}
    ${excludeStandard ? Prisma.sql`AND NOT h.standard` : Prisma.empty}
    ${on ? valid(on) : Prisma.empty}
    ${q ? Prisma.sql`AND (strpos(lower(h.code), lower(${q})) > 0 OR strpos(lower(r.name), lower(${q})) > 0)` : Prisma.empty}
  `;
  const order = query.order === "desc" ? Prisma.sql`DESC` : Prisma.sql`ASC`;
  const column =
    query.sort === "name"
      ? Prisma.sql`r.name`
      : query.sort === "currency"
        ? Prisma.sql`h.currency`
        : Prisma.sql`h.code`;
  const rows = await tx.$queryRaw<ResolvedListRow[]>`
    SELECT ${listSelect} ${from} ORDER BY ${column} ${order}, h.id
    LIMIT ${pageSize} OFFSET ${offset}`;
  const [count] = await tx.$queryRaw<
    { count: number }[]
  >`SELECT COUNT(*)::int AS count ${from}`;
  return { items: rows.map(listView), total: count!.count, page, pageSize };
}


/** Published list metadata visible to a Commerce key: standard plus explicitly granted lists. */
export async function commercePriceLists(
  tx: DbTx,
  s: Scope,
  query: { on: string; currency: string; after?: string; ids: readonly string[]; limit: number },
) {
  const { on, currency, after, ids, limit } = query;
  const rows = await tx.$queryRaw<ResolvedListRow[]>`
    SELECT ${listSelect} ${effectiveLists(on)}
    WHERE ${listScope(s)} AND h.currency = ${currency}
      AND (h.standard ${ids.length ? Prisma.sql`OR h.id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})` : Prisma.empty})
      ${after ? Prisma.sql`AND h.id > ${after}::uuid` : Prisma.empty}
      ${valid(on)}
    ORDER BY h.id LIMIT ${limit}`;
  return rows.map(listView);
}

function priceRuleStatus(on: string) {
  return Prisma.sql`(CASE
    WHEN ${ruleArchived} THEN 'archived'
    WHEN r."validFrom" > ${on}::date THEN 'future'
    WHEN r."validUntil" < ${on}::date THEN 'historical'
    ELSE 'current'
  END)`;
}

function discountGroupFilter(groupId: string, conditions: boolean) {
  const kind = conditions ? "customerDiscountMembership" : "articleDiscountMembership";
  const member = conditions ? Prisma.sql`d."customerId" = h."customerId"` : Prisma.sql`d."articleId" = h."articleId"`;
  return Prisma.sql`AND EXISTS (
    SELECT 1 FROM "SalesPricingDraft" d
    CROSS JOIN LATERAL (
      SELECT e."revisionId", e.active FROM "SalesPricingPublicationEntry" e
      WHERE (e."workspaceId", e."projectId", e."draftId") = (d."workspaceId", d."projectId", d.id)
      ORDER BY e."publicationVersion" DESC LIMIT 1
    ) pin
    JOIN "SalesPricingDraftRevision" revision
      ON (revision."workspaceId", revision."projectId", revision."draftId", revision.id)
       = (d."workspaceId", d."projectId", d.id, pin."revisionId")
    WHERE (d."workspaceId", d."projectId") = (h."workspaceId", h."projectId")
      AND d.kind = ${kind} AND ${member} AND pin.active AND NOT revision.archived
      AND revision."groupId" = ${groupId}::uuid
  )`;
}

export async function listPriceRules(
  tx: DbTx,
  s: Scope,
  query: z.output<typeof salesPriceRuleQuery>,
  conditions: boolean,
) {
  const { page, pageSize, offset } = pagination(query);
  const { on, archived, status, channelId, discountGroupId, recordedFrom, recordedUntil } = query;
  if (discountGroupId) authorize(s, CONDITIONS_READ);
  if (channelId) await assertSalesPriceChannels(tx, s, [channelId]);
  if (recordedFrom && recordedUntil && recordedFrom > recordedUntil)
    throw invalid("SALES_PRICE_HISTORY_INTERVAL_INVALID");
  const inventory = await salesPricingSubjectFilter(tx, s, {
    articleId: Prisma.sql`h."articleId"`,
    variantGroupId: Prisma.sql`h."variantGroupId"`,
  }, query);
  // Current and expired status reflect the latest revision at the selected date.
  // Scheduled and archived filters inspect the latest authored revision.
  const day = on ?? today();
  const effectiveOn = status === "current" || status === "historical"
    ? day : status ? undefined : on;
  const from = Prisma.sql`
    ${effectiveRules(effectiveOn)} WHERE ${ruleScope(s)} AND ${ruleAccess(conditions)}
    ${byString(query.kind, Prisma.sql`h.kind`)}
    ${byString(query.articleId, Prisma.sql`h."articleId"`, true)}
    ${byString(query.variantGroupId, Prisma.sql`h."variantGroupId"`, true)}
    ${byString(query.customerId, Prisma.sql`h."customerId"`, true)}
    ${byString(query.groupId, Prisma.sql`h."groupId"`, true)}
    ${byString(query.listId, Prisma.sql`h."listId"`, true)}
    ${byString(query.currency, Prisma.sql`h.currency`)}
    ${archived === undefined ? Prisma.empty : Prisma.sql`AND ${ruleArchived} = ${archived === "true"}`}
    ${status ? Prisma.sql`AND ${priceRuleStatus(day)} = ${status}` : Prisma.empty}
    ${on && !status ? Prisma.sql`AND (r."validUntil" IS NULL OR r."validUntil" >= ${on}::date)` : Prisma.empty}
    ${byString(query.unitCode, Prisma.sql`h."unitCode"`)}
    ${byString(channelId, Prisma.sql`r."resolverOptions"->>'channelId'`)}
    ${discountGroupId ? discountGroupFilter(discountGroupId, conditions) : Prisma.empty}
    ${recordedFrom ? Prisma.sql`AND r."recordedAt" >= (${recordedFrom}::date::timestamp AT TIME ZONE 'UTC')` : Prisma.empty}
    ${recordedUntil ? Prisma.sql`AND r."recordedAt" < ((${recordedUntil}::date + 1)::timestamp AT TIME ZONE 'UTC')` : Prisma.empty}
    ${inventory}
  `;
  const order = query.order === "asc" ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  const sorts = {
    kind: Prisma.sql`h.kind`,
    amount: Prisma.sql`r."amountMicros"`,
    unit: Prisma.sql`h."unitCode"`,
    currency: Prisma.sql`h.currency`,
    validFrom: Prisma.sql`r."validFrom"`,
    version: Prisma.sql`r.version`,
  };
  const sort = query.sort ? sorts[query.sort] : Prisma.sql`r."recordedAt"`;
  const rows = await tx.$queryRaw<ResolvedRuleRow[]>`
    SELECT ${ruleSelect} ${from} ORDER BY ${sort} ${order} NULLS LAST, r.id
    LIMIT ${pageSize} OFFSET ${offset}`;
  const [count] = await tx.$queryRaw<
    { count: number }[]
  >`SELECT COUNT(*)::int AS count ${from}`;
  const byArticle = new Map<string, { sku: string; name: string }>();
  const articleIds = [
    ...new Set(rows.flatMap(({ articleId }) => (articleId ? [articleId] : []))),
  ];
  if (articleIds.length) {
    try {
      const articles = await salesPricingArticles(
        tx,
        s,
        articleIds.map((articleId) => ({ articleId })),
      );
      for (const article of articles)
        if (article)
          byArticle.set(article.id, { sku: article.sku, name: article.name });
    } catch (error) {
      if (!(error instanceof DomainError) || ![403, 404].includes(error.status))
        throw error;
    }
  }
  const variantGroupIds = [...new Set(rows.flatMap(({ variantGroupId }) =>
    variantGroupId ? [variantGroupId] : [],
  ))];
  const variantGroupLabels = new Map<string, { sku: string; name: string }>();
  if (variantGroupIds.length) {
    try {
      const groups = await salesPricingVariantGroups(tx, s, variantGroupIds);
      for (const { id, code, name } of groups)
        variantGroupLabels.set(id, { sku: code, name });
    } catch (error) {
      if (!(error instanceof DomainError) || ![403, 404].includes(error.status))
        throw error;
    }
  }
  const assignedListIds = [
    ...new Set(
      rows.flatMap(({ kind, listId }) =>
        kind === "assignment" && listId ? [listId] : [],
      ),
    ),
  ];
  const assignedLists = assignedListIds.length
    ? await tx.$queryRaw<
        { listId: string; code: string; name: string; archived: boolean }[]
      >`
        SELECT h.id AS "listId", h.code, r.name, r.archived
        ${effectiveLists(on)}
        WHERE ${listScope(s)} AND h.id = ANY(${assignedListIds}::uuid[])
      `
    : [];
  const byList = new Map(
    assignedLists.map(({ listId, ...label }) => [listId, label]),
  );
  return {
    items: rows.map((row) => ({
      ...ruleView(row),
      article: row.articleId
        ? (byArticle.get(row.articleId) ?? null)
        : row.variantGroupId
          ? (variantGroupLabels.get(row.variantGroupId) ?? null)
          : null,
      ...(row.kind === "assignment" && row.listId
        ? { list: byList.get(row.listId) ?? null }
        : {}),
    })),
    total: count!.count,
    page,
    pageSize,
  };
}

/** Project every native revision for one concrete article before paging. */
export async function articlePriceRuleHistory(
  tx: DbTx,
  s: Scope,
  articleId: string,
  query: { page?: number; pageSize?: number; listId?: string; currency?: string; on?: string },
  conditions: boolean,
) {
  const { page, pageSize, offset } = pagination(query);
  const on = query.on ?? today();
  const from = Prisma.sql`
    FROM "SalesPriceRule" h
    JOIN "SalesPriceRuleRevision" r
      ON (r."workspaceId", r."projectId", r."ruleId") = (h."workspaceId", h."projectId", h.id)
    LEFT JOIN "SalesPriceList" list
      ON (list."workspaceId", list."projectId", list.id) = (h."workspaceId", h."projectId", h."listId")
    WHERE ${ruleScope(s)} AND h."articleId" = ${articleId}::uuid AND ${ruleAccess(conditions)}
    ${byString(query.currency, Prisma.sql`h.currency`)}
    ${byString(query.listId, Prisma.sql`h."listId"`, true)}
  `;
  type HistoryRow = ResolvedRuleRow & {
    listCode: string | null;
    historyStatus: "current" | "future" | "historical" | "archived";
  };
  const rows = await tx.$queryRaw<HistoryRow[]>`
    SELECT ${ruleSelect}, list.code AS "listCode",
      CASE
        WHEN ${ruleArchived} THEN 'archived'
        WHEN r."validFrom" > ${on}::date THEN 'future'
        WHEN (r."validUntil" IS NULL OR r."validUntil" >= ${on}::date)
          AND r.version = MAX(r.version) FILTER (WHERE r."validFrom" <= ${on}::date) OVER (PARTITION BY h.id)
          THEN 'current'
        ELSE 'historical'
      END AS "historyStatus"
    ${from} ORDER BY r."recordedAt" DESC, r.id
    LIMIT ${pageSize} OFFSET ${offset}`;
  const [count] = await tx.$queryRaw<{ count: number }[]>`
    SELECT COUNT(*)::int AS count ${from}`;
  return {
    items: rows.map((row) => ({
      ...ruleView(row), listCode: row.listCode, historyStatus: row.historyStatus,
    })),
    total: count!.count, page, pageSize,
  };
}

export async function priceListHistory(
  tx: DbTx,
  s: Scope,
  listId: string,
  query: { page?: number; pageSize?: number },
) {
  const { page, pageSize, offset } = pagination(query);
  const head = await tx.salesPriceList.findFirst({
    where: { ...tenant(s), id: listId },
  });
  if (!head) throw notFound();
  const where = { ...tenant(s), listId };
  const rows = await tx.salesPriceListRevision.findMany({
    where,
    orderBy: { version: "desc" },
    skip: offset,
    take: pageSize,
  });
  return {
    items: rows.map((row) => listView({ ...head, ...row })),
    total: await tx.salesPriceListRevision.count({ where }),
    page,
    pageSize,
  };
}

export async function priceRuleHistory(
  tx: DbTx,
  s: Scope,
  ruleId: string,
  query: { page?: number; pageSize?: number },
  conditions: boolean,
) {
  const { page, pageSize, offset } = pagination(query);
  const head = await tx.salesPriceRule.findFirst({
    where: {
      ...tenant(s),
      id: ruleId,
      scope: { in: conditions ? ["customer", "group"] : ["standard", "list"] },
    },
  });
  if (!head) throw notFound();
  const where = { ...tenant(s), ruleId };
  const rows = await tx.salesPriceRuleRevision.findMany({
    where,
    orderBy: { version: "desc" },
    skip: offset,
    take: pageSize,
  });
  return {
    items: rows.map((row) => ruleView({ ...head, ...row })),
    total: await tx.salesPriceRuleRevision.count({ where }),
    page,
    pageSize,
  };
}

export async function previewPriceList(
  tx: DbTx,
  s: Scope,
  input: SalesPriceListInput,
) {
  const { expectedVersion, requestId: _requestId, ...candidate } = input;
  const before = await listAt(tx, s, input.listId);
  if ((before?.version ?? null) !== expectedVersion) throw stale();
  if (before) {
    if (
      before.code !== input.code ||
      before.currency !== input.currency ||
      before.standard !== input.standard
    )
      throw invalid("SALES_PRICE_LIST_IDENTITY_FIXED");
  } else {
    if (input.archived) throw invalid("SALES_PRICE_NOT_PUBLISHED");
    const clash = await tx.salesPriceList.findFirst({
      where: {
        ...tenant(s),
        OR: [
          { code: input.code },
          ...(input.standard
            ? [{ standard: true, currency: input.currency }]
            : []),
        ],
      },
      select: { id: true },
    });
    if (clash) throw new DomainError("SALES_PRICE_LIST_CONFLICT", 409);
  }
  return { before, candidate };
}

function checkReplay(stored: { requestHash: string }, inputHash: string) {
  if (stored.requestHash !== inputHash)
    throw new DomainError("RETRY_CONFLICT", 409);
}

export async function publishPriceList(
  tx: DbTx,
  s: Scope,
  input: SalesPriceListInput,
) {
  const where = tenant(s);
  const inputHash = hash(input);
  const replay = await tx.salesPriceListRevision.findFirst({
    where: { ...where, requestId: input.requestId },
  });
  if (replay) {
    checkReplay(replay, inputHash);
    const head = await tx.salesPriceList.findFirstOrThrow({
      where: { ...where, id: replay.listId },
    });
    return listView({ ...head, ...replay });
  }
  const { before } = await previewPriceList(tx, s, input);
  const head = before
    ? await tx.salesPriceList.findFirstOrThrow({
        where: { ...where, id: input.listId },
      })
    : await tx.salesPriceList.create({
        data: {
          ...where,
          id: input.listId,
          code: input.code,
          currency: input.currency,
          standard: input.standard,
        },
      });
  const row = await tx.salesPriceListRevision.create({
    data: {
      ...where,
      id: randomUUID(),
      listId: input.listId,
      version: (before?.version ?? 0) + 1,
      name: input.name,
      archived: input.archived,
      validFrom: date(input.validFrom),
      validUntil: input.validUntil ? date(input.validUntil) : null,
      requestId: input.requestId,
      requestHash: inputHash,
      recordedBy: s.userId,
    },
  });
  await audit(
    tx,
    s,
    input.archived ? "sales.price_list.archived" : "sales.price_list.published",
    row.id,
  );
  await recordCommercePriceChange(tx, s, {
    kind: "list", id: head.id, revisionId: row.id, version: row.version,
  });
  return listView({ ...head, ...row });
}

function identity(input: SalesPriceRuleInput) {
  return {
    kind: input.value.kind,
    scope: input.scope,
    currency: input.currency,
    articleId: input.articleId,
    ...(input.variantGroupId && { variantGroupId: input.variantGroupId }),
    unitCode: input.unitCode,
    customerId: input.customerId,
    groupId: input.groupId,
    listId: input.listId,
  };
}

function validateRuleShape(input: SalesPriceRuleInput, conditions: boolean) {
  const { scope, articleId, variantGroupId, unitCode, customerId, groupId, listId, value } =
    input;
  if (conditions !== condition(scope)) throw notFound();
  if (
    (scope === "customer") !== Boolean(customerId) ||
    (scope === "group") !== Boolean(groupId)
  )
    throw invalid();
  if ((scope === "list" || value.kind === "assignment") !== Boolean(listId))
    throw invalid();
  if (variantGroupId && (articleId || conditions ||
      !["price", "retail", "floor"].includes(value.kind)))
    throw invalid();
  switch (value.kind) {
    case "assignment":
      if (!conditions || articleId || unitCode) throw invalid();
      break;
    case "floor":
    case "retail":
      if (scope !== "standard" || (!articleId && !variantGroupId) || !unitCode) throw invalid();
      break;
    case "price":
      if (scope === "standard" || (!articleId && !variantGroupId) || !unitCode) throw invalid();
      if (value.combineQuantityDiscount && !value.combinable) throw invalid();
      break;
    case "discount":
      if (
        scope !== "customer" ||
        (unitCode && !articleId) ||
        (value.discount.type === "fixed" && (!articleId || !unitCode))
      )
        throw invalid();
      break;
  }
}

async function validateActiveReferences(
  tx: DbTx,
  s: Scope,
  input: SalesPriceRuleInput,
  article?: Awaited<ReturnType<typeof salesPricingArticles>>[number],
  plannedList?: SalesPriceListInput,
) {
  const where = tenant(s);
  const { listId, customerId, groupId, articleId, variantGroupId, unitCode, value } = input;
  if (value.kind === "price" && value.channelId)
    await assertSalesPriceChannels(tx, s, [value.channelId]);
  if (listId) {
    const list = plannedList?.listId === listId &&
      !plannedList.archived && plannedList.validFrom <= input.validFrom &&
      (!plannedList.validUntil || input.validFrom <= plannedList.validUntil)
      ? plannedList
      : await listAt(tx, s, listId, input.validFrom);
    if (!list) throw notFound();
    if (list.currency !== input.currency)
      throw invalid("SALES_PRICE_CURRENCY_MISMATCH");
  }
  if (
    customerId &&
    !(await tx.salesCustomerProfile.findFirst({
      where: { ...where, id: customerId, active: true },
      select: { id: true },
    }))
  )
    throw notFound();
  if (
    groupId &&
    !(await tx.salesCustomerGroup.findFirst({
      where: { ...where, id: groupId, active: true },
      select: { id: true },
    }))
  )
    throw notFound();
  if (variantGroupId) {
    const [group] = await salesPricingVariantGroups(tx, s, [variantGroupId]);
    if (!group || !group.active) throw notFound();
    if (group.baseUnitCode !== unitCode)
      throw invalid("SALES_PRICE_UNIT_NOT_AVAILABLE");
    return { baseUnit: unitCode, numerator: "1", denominator: "1" };
  }
  if (!articleId) return null;
  const ref =
    article === undefined
      ? (await salesPricingArticles(tx, s, [{ articleId }]))[0]
      : article;
  if (!ref) throw notFound();
  if (!unitCode) return null;
  const unit = ref.units.find(({ code }) => code === unitCode);
  if (!unit) throw invalid("SALES_PRICE_UNIT_NOT_AVAILABLE");
  return {
    baseUnit: ref.baseUnit,
    numerator: unit.numerator,
    denominator: unit.denominator,
  };
}

export async function previewPriceRule(
  tx: DbTx,
  s: Scope,
  input: SalesPriceRuleInput,
  conditions: boolean,
  article?: Awaited<ReturnType<typeof salesPricingArticles>>[number],
  plannedList?: SalesPriceListInput,
) {
  validateRuleShape(input, conditions);
  const { expectedVersion, requestId: _requestId, ...candidate } = input;
  const before = await currentRule(tx, s, input.ruleId, conditions);
  if ((before?.version ?? null) !== expectedVersion) throw stale();
  if (
    before &&
    Object.entries(identity(input)).some(
      ([key, value]) => before[key as keyof SalesPriceRuleRevision] !== value,
    )
  )
    throw invalid("SALES_PRICE_RULE_IDENTITY_FIXED");
  if (
    before?.value.kind === "price" &&
    input.value.kind === "price" &&
    before.value.channelId !== input.value.channelId
  ) throw invalid("SALES_PRICE_RULE_IDENTITY_FIXED");
  if (input.archived && !before) throw invalid("SALES_PRICE_NOT_PUBLISHED");
  const unit = input.archived
    ? before!.unit
    : await validateActiveReferences(tx, s, input, article, plannedList);
  return { before, candidate, unit };
}

async function replayPriceRule(
  tx: DbTx,
  s: Scope,
  input: SalesPriceRuleInput,
  conditions: boolean,
  inputHash: string,
) {
  const where = tenant(s);
  const row = await tx.salesPriceRuleRevision.findFirst({
    where: { ...where, requestId: input.requestId },
  });
  if (!row) return null;
  const head = await tx.salesPriceRule.findFirst({
    where: {
      ...where,
      id: row.ruleId,
      scope: { in: conditions ? ["customer", "group"] : ["standard", "list"] },
    },
  });
  if (!head) throw notFound();
  checkReplay(row, inputHash);
  return ruleView({ ...head, ...row });
}

async function savePriceRule(
  tx: DbTx,
  s: Scope,
  input: SalesPriceRuleInput,
  preview: Awaited<ReturnType<typeof previewPriceRule>>,
  inputHash: string,
) {
  const where = tenant(s);
  const { before, unit } = preview;
  const head = before
    ? await tx.salesPriceRule.findFirstOrThrow({
        where: { ...where, id: input.ruleId },
      })
    : await tx.salesPriceRule.create({
        data: { ...where, id: input.ruleId, ...identity(input) },
      });
  const row = await tx.salesPriceRuleRevision.create({
    data: {
      ...where,
      id: randomUUID(),
      ruleId: input.ruleId,
      version: (before?.version ?? 0) + 1,
      priority: input.priority,
      archived: input.archived || (input.value.kind === "price" && Boolean(input.value.channelId)),
      validFrom: date(input.validFrom),
      validUntil: input.validUntil ? date(input.validUntil) : null,
      ...persistedRule(input.archived ? before!.value : input.value, input.archived),
      baseUnit: unit?.baseUnit,
      numerator: unit?.numerator,
      denominator: unit?.denominator,
      requestId: input.requestId,
      requestHash: inputHash,
      recordedBy: s.userId,
    },
  });
  await audit(
    tx,
    s,
    input.archived ? "sales.price_rule.archived" : "sales.price_rule.published",
    row.id,
  );
  if (!condition(head.scope as SalesPriceRuleInput["scope"])) {
    const value = input.archived ? before!.value : input.value;
    await recordCommercePriceChange(tx, s, {
      kind: "rule",
      id: head.id,
      revisionId: row.id,
      version: row.version,
      ...(head.articleId && { articleId: head.articleId }),
      ...(head.variantGroupId && { variantGroupId: head.variantGroupId }),
      ...(head.listId && { listId: head.listId }),
      ...(value.kind === "price" && value.channelId && { channelId: value.channelId }),
    });
  }
  return ruleView({ ...head, ...row });
}

type ReviewedCalculation = {
  command: unknown;
  revalidate: (
    policy: MarginRevision | null,
    preview: Awaited<ReturnType<typeof previewPriceRule>>,
  ) => Promise<void>;
  recorded: (revision: SalesPriceRuleRevision) => Promise<void>;
};

export async function publishPriceRule(
  tx: DbTx,
  s: Scope,
  input: SalesPriceRuleInput,
  conditions: boolean,
  calculation?: ReviewedCalculation,
) {
  const inputHash = hash(calculation ? { input, command: calculation.command } : input);
  const replay = await replayPriceRule(tx, s, input, conditions, inputHash);
  if (replay) return replay;
  const policies = await lockPriceRulePolicies(tx, s, [input]);
  const policy = policies.get(`${input.articleId}:${input.currency}`) ?? null;
  if (!calculation && policy && policy.mode !== "off")
    throw new DomainError("SALES_MARGIN_REVIEW_REQUIRED", 409);
  const preview = await previewPriceRule(tx, s, input, conditions);
  if (calculation) await calculation.revalidate(policy, preview);
  const revision = await savePriceRule(tx, s, input, preview, inputHash);
  if (calculation) await calculation.recorded(revision);
  return revision;
}

export async function previewPriceRules(
  tx: DbTx,
  s: Scope,
  inputs: SalesPriceRuleInput[],
  conditions: boolean,
) {
  if (
    new Set(inputs.map(({ ruleId }) => ruleId)).size !== inputs.length ||
    new Set(inputs.map(({ requestId }) => requestId)).size !== inputs.length
  )
    throw invalid("SALES_PRICE_BATCH_DUPLICATE");
  const ids = [
    ...new Set(
      inputs.flatMap(({ articleId, archived }) =>
        articleId && !archived ? [articleId] : [],
      ),
    ),
  ];
  const articles = ids.length
    ? await salesPricingArticles(
        tx,
        s,
        ids.map((articleId) => ({ articleId })),
      )
    : [];
  const byArticle = new Map(ids.map((id, i) => [id, articles[i] ?? null]));
  const entries = [];
  for (const input of inputs)
    entries.push(
      await previewPriceRule(
        tx,
        s,
        input,
        conditions,
        input.articleId ? byArticle.get(input.articleId) : undefined,
      ),
    );
  return {
    entries,
    previewHash: hash({
      ...tenant(s),
      conditions,
      inputs,
      versions: entries.map(({ before, unit }) => [before?.id ?? null, unit]),
    }),
  };
}

export async function publishPriceRules(
  tx: DbTx,
  s: Scope,
  inputs: SalesPriceRuleInput[],
  conditions: boolean,
  previewHash: string,
) {
  const inputHashes = inputs.map((input) => hash({ previewHash, input }));
  const items = [];
  for (const [index, input] of inputs.entries())
    items.push(
      await replayPriceRule(tx, s, input, conditions, inputHashes[index]!),
    );
  if (items.every((item) => item !== null)) return { items };
  if (items.some((item) => item !== null))
    throw new DomainError("RETRY_CONFLICT", 409);
  const policies = await lockPriceRulePolicies(tx, s, inputs);
  if ([...policies.values()].some((policy) => policy && policy.mode !== "off"))
    throw new DomainError("SALES_MARGIN_REVIEW_REQUIRED", 409);
  const fresh = await previewPriceRules(tx, s, inputs, conditions);
  if (fresh.previewHash !== previewHash) throw stale();
  const created = [];
  for (const [index, input] of inputs.entries())
    created.push(
      await savePriceRule(
        tx,
        s,
        input,
        fresh.entries[index]!,
        inputHashes[index]!,
      ),
    );
  return { items: created };
}

type CandidateInput = {
  articleId: string;
  variantGroupId?: string | undefined;
  currency: SalesPriceRuleRevision["currency"];
  on: string;
  customerId?: string | undefined;
  groupId?: string | undefined;
  partnerId?: string | undefined;
  channelId?: string;
  listId?: string;
};
type CandidateCustomer = {
  id: string;
  groupId: string | null;
  version: number;
  groupVersion: number | null;
};
type Candidates = {
  customer: CandidateCustomer | null;
  rules: SalesPriceRuleRevision[];
  lists: SalesPriceListRevision[];
};

type Lookup<T> = T & { position: number };
type CustomerLookup = {
  customerId: string | null;
  partnerId: string | null;
  scopedPartnerId: string | null;
  version: number | null;
  active: boolean | null;
  groupId: string | null;
  groupVersion: number | null;
};

// The fixed three reads (customer, current eligible rules, source lists) handle
// a bounded quote batch without issuing one SQL query per order line.
export async function loadPricingCandidateBatch(
  tx: DbTx,
  s: Scope,
  inputs: CandidateInput[],
  references: readonly { listId: string; referenceListId: string; validFrom: string; validUntil: string | null }[] = [],
): Promise<Candidates[]> {
  if (!inputs.length) return [];
  if (inputs.length > 50) throw new DomainError("PRICING_BATCH_TOO_LARGE", 422);
  const customerRows = await tx.$queryRaw<Lookup<CustomerLookup>[]>`
    SELECT q.position, c.id AS "customerId", c."partnerId", c.version, c.active,
      partner.id AS "scopedPartnerId", g.id AS "groupId", g.version AS "groupVersion"
    FROM jsonb_to_recordset(${JSON.stringify(inputs.map((input, position) => ({ ...input, position })))}::jsonb)
      AS q(position integer, "customerId" uuid, "partnerId" uuid)
    LEFT JOIN (${partnerIdentityProjection(s)}) partner ON partner.id = q."partnerId"
    LEFT JOIN "SalesCustomerProfile" c ON (
      c."workspaceId" = ${s.workspaceId}::uuid AND c."projectId" = ${s.projectId}::uuid
      AND (c.id = q."customerId" OR (q."customerId" IS NULL AND c."partnerId" = q."partnerId"))
    )
    LEFT JOIN "SalesCustomerGroup" g ON (
      g."workspaceId" = ${s.workspaceId}::uuid AND g."projectId" = ${s.projectId}::uuid
      AND g.id = c."groupId" AND g.active
    )
  `;
  const customers = new Map<number, CandidateCustomer | null>();
  for (const row of customerRows) {
    const input = inputs[row.position]!;
    if (
      (input.customerId && !row.customerId) ||
      (input.partnerId && !row.scopedPartnerId) ||
      (input.partnerId && row.customerId && row.partnerId !== input.partnerId)
    )
      throw notFound();
    if (row.active === false)
      throw new DomainError("SALES_PRICE_CUSTOMER_INACTIVE", 409);
    customers.set(
      row.position,
      row.customerId
        ? {
            id: row.customerId,
            version: row.version!,
            groupId: row.groupId,
            groupVersion: row.groupVersion,
          }
        : null,
    );
  }

  const requests = inputs.map((input, position) => ({
    ...input,
    position,
    customerId: customers.get(position)?.id,
    groupId: customers.get(position)?.groupId ?? input.groupId,
  }));
  const ruleRows = await tx.$queryRaw<Lookup<ResolvedRuleRow>[]>`
    SELECT q.position, selected.*
    FROM jsonb_to_recordset(${JSON.stringify(requests)}::jsonb)
      AS q(position integer, "articleId" uuid, "variantGroupId" uuid, currency text, "on" date, "customerId" uuid, "groupId" uuid, "channelId" text)
    CROSS JOIN LATERAL (
      SELECT ${ruleSelect} ${effectiveRules(Prisma.sql`q."on"`)}
      WHERE ${ruleScope(s)} AND h.currency = q.currency
        AND (h."articleId" = q."articleId" OR h."variantGroupId" = q."variantGroupId"
          OR (h."articleId" IS NULL AND h."variantGroupId" IS NULL AND h.scope IN ('customer', 'group')))
        AND (h.scope IN ('standard', 'list') OR h."customerId" = q."customerId" OR h."groupId" = q."groupId")
        AND (r."resolverOptions" ->> 'channelId' IS NULL OR r."resolverOptions" ->> 'channelId' = q."channelId")
        ${validRule(Prisma.sql`q."on"`)}
      LIMIT 201
    ) selected
  `;
  const rules = inputs.map((): SalesPriceRuleRevision[] => []);
  for (const row of ruleRows) {
    const items = rules[row.position]!;
    if (items.length >= 200) throw new DomainError("SALES_PRICING_LIMIT", 409);
    items.push(ruleView(row));
  }

  const listRequests = inputs.map((input, position) => ({
    ...input,
    position,
    listIds: [
      ...new Set(
        [
          ...(input.listId ? [input.listId] : []),
          ...rules[position]!.flatMap(({ listId }) => (listId ? [listId] : [])),
          ...references.filter(({ validFrom, validUntil }) => validFrom <= input.on && (!validUntil || input.on <= validUntil))
            .flatMap(({ listId, referenceListId }) => [listId, referenceListId]),
        ],
      ),
    ],
  }));
  const listRows = await tx.$queryRaw<Lookup<ResolvedListRow>[]>`
    SELECT q.position, selected.*
    FROM jsonb_to_recordset(${JSON.stringify(listRequests)}::jsonb)
      AS q(position integer, currency text, "on" date, "listIds" uuid[])
    CROSS JOIN LATERAL (
      SELECT ${listSelect} ${effectiveLists(Prisma.sql`q."on"`)}
      WHERE ${listScope(s)} AND h.currency = q.currency AND (h.standard OR h.id = ANY(q."listIds"))
        ${valid(Prisma.sql`q."on"`)}
    ) selected
  `;
  const lists = inputs.map((): SalesPriceListRevision[] => []);
  for (const row of listRows) lists[row.position]!.push(listView(row));
  return inputs.map((_input, position) => ({
    customer: customers.get(position) ?? null,
    rules: rules[position]!,
    lists: lists[position]!,
  }));
}

/** The effective native fixed candidates for a single list and concrete article. */
export async function loadFixedListPrices(
  tx: DbTx,
  s: Scope,
  list: SalesPriceListRevision,
  articleId: string,
  on: string,
  variantGroupId?: string,
) {
  const rows = await tx.$queryRaw<ResolvedRuleRow[]>`
    SELECT ${ruleSelect} ${effectiveRules(on)}
    WHERE ${ruleScope(s)} AND h.scope = 'list' AND h.kind = 'price'
      AND h."listId" = ${list.listId}::uuid AND (h."articleId" = ${articleId}::uuid OR h."variantGroupId" = ${variantGroupId ?? null}::uuid)
      AND h.currency = ${list.currency} AND r."resolverOptions" ->> 'channelId' IS NULL ${validRule(on)}
    LIMIT 201
  `;
  if (rows.length > 200) throw new DomainError("SALES_PRICING_LIMIT", 409);
  return rows.map(ruleView);
}

export async function loadPricingCandidates(
  tx: DbTx,
  s: Scope,
  input: CandidateInput,
): Promise<Candidates> {
  const [result] = await loadPricingCandidateBatch(tx, s, [input]);
  return result!;
}

/** A leaked rule ID or reason is unnecessary here; native manual writes need only the policy fact. */
export async function hasPricingPolicy(
  tx: DbTx,
  s: Scope,
  articleId: string,
  currency?: string,
  channelId?: string,
) {
  const [row] = await tx.$queryRaw<{ present: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 ${effectiveRules(today())} WHERE ${ruleScope(s)}
        AND h."articleId" = ${articleId}::uuid AND h.kind IN ('price', 'floor')
        ${byString(currency, Prisma.sql`h.currency`)}
        AND (r."resolverOptions" ->> 'channelId' IS NULL OR r."resolverOptions" ->> 'channelId' = ${channelId ?? null})
        ${validRule(today())}
    ) OR EXISTS (
      SELECT 1 FROM "SalesVariantPricePolicyRevision" p
      WHERE p."workspaceId" = ${s.workspaceId}::uuid AND p."projectId" = ${s.projectId}::uuid
        AND p."articleId" = ${articleId}::uuid AND p.kind IN ('price','floor')
        AND p."validFrom" <= ${today()}::date
        ${byString(currency, Prisma.sql`p.currency`)}
    ) AS present
  `;
  return row!.present;
}

/** Find dates that can change an anonymous, concrete article price after approval. */
export async function commercePriceBoundaries(
  tx: DbTx, scope: Scope, input: {
    articleId: string; variantGroupId?: string; currency: string; channelId: string;
    on: string; listIds: readonly string[];
  },
) {
  const { workspaceId, projectId } = scope;
  const rows = await tx.$queryRaw<{ day: string }[]>`
    WITH dates AS (
      SELECT r."validFrom" AS starts, r."validUntil" AS ends
      FROM "SalesPriceRule" h JOIN "SalesPriceRuleRevision" r
      ON (h."workspaceId", h."projectId", h.id) = (r."workspaceId", r."projectId", r."ruleId")
      WHERE h."workspaceId" = ${workspaceId}::uuid AND h."projectId" = ${projectId}::uuid
        AND h.currency = ${input.currency} AND h.scope IN ('standard', 'list')
        AND (h."articleId" = ${input.articleId}::uuid OR h."variantGroupId" = ${input.variantGroupId ?? null}::uuid)
        AND (h."listId" IS NULL OR h."listId" = ANY(${[...input.listIds]}::uuid[]))
        AND (r."resolverOptions" ->> 'channelId' IS NULL OR r."resolverOptions" ->> 'channelId' = ${input.channelId})
      UNION ALL
      SELECT r."validFrom", r."validUntil"
      FROM "SalesPriceList" h JOIN "SalesPriceListRevision" r
      ON (h."workspaceId", h."projectId", h.id) = (r."workspaceId", r."projectId", r."listId")
      WHERE h."workspaceId" = ${workspaceId}::uuid AND h."projectId" = ${projectId}::uuid
        AND h.currency = ${input.currency} AND (h.standard OR h.id = ANY(${[...input.listIds]}::uuid[]))
      UNION ALL
      SELECT p."validFrom", NULL::date FROM "SalesVariantPricePolicyRevision" p
      WHERE p."workspaceId" = ${workspaceId}::uuid AND p."projectId" = ${projectId}::uuid
        AND p."articleId" = ${input.articleId}::uuid AND p."variantGroupId" = ${input.variantGroupId ?? null}::uuid
        AND p.currency = ${input.currency}
        AND (p."listId" IS NULL OR p."listId" = ANY(${[...input.listIds]}::uuid[]))
    )
    SELECT DISTINCT day::text AS day
    FROM dates CROSS JOIN LATERAL (VALUES (starts), (ends + 1)) boundaries(day)
    WHERE day > ${input.on}::date AND day <= DATE '9999-12-31'
    ORDER BY day LIMIT 50
  `;
  return rows.map(({ day }) => day);
}
