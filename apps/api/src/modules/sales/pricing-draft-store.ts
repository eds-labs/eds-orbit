import { createHash, randomUUID } from "node:crypto";
import type { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesPricingDraftRevision,
  type SalesPricingDraftInput,
  type SalesPricingDraftKind,
  type SalesPricingDraftRevision,
  type SalesPricingDraftValue,
  type salesPricingDraftQuery,
  type salesPricingDraftHistoryQuery,
} from "../../../../../packages/schemas/src/sales-pricing-drafts.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError } from "../../shared.ts";
import {
  requireSalesPricingUnit,
  salesPricingArticles,
} from "../inventory/contract.ts";
import { CONDITIONS_WRITE } from "./permissions.ts";
import { listAt } from "./pricing-store.ts";
import { MAX_PRICING_DRAFT_DERIVATION_DEPTH } from "./pricing-arithmetic.ts";

export { MAX_PRICING_DRAFT_DERIVATION_DEPTH } from "./pricing-arithmetic.ts";

type Derivation = Extract<SalesPricingDraftValue, { kind: "derivation" }>;
type Matrix = Extract<SalesPricingDraftValue, { kind: "matrix" }>;
type DraftRow = Pick<
  Awaited<ReturnType<DbTx["salesPricingDraftRevision"]["create"]>>,
  | "draftId"
  | "id"
  | "version"
  | "archived"
  | "reason"
  | "recordedBy"
  | "recordedAt"
  | "value"
>;
type HistoryQuery = z.output<typeof salesPricingDraftHistoryQuery>;
type PageQuery = z.output<typeof salesPricingDraftQuery>;

const referenceLimit = 200;
const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const notFound = () => new DomainError("NOT_FOUND", 404);
const conflict = (code = "SALES_PRICING_DRAFT_CONFLICT") =>
  new DomainError(code, 409);
const invalid = (code: string) => new DomainError(code, 422);
const payloadHash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

const scope = (s: Scope) =>
  Prisma.sql`h."workspaceId" = ${s.workspaceId}::uuid AND h."projectId" = ${s.projectId}::uuid`;
const latest = Prisma.sql`
  FROM "SalesPricingDraft" h
  CROSS JOIN LATERAL (
    SELECT r.* FROM "SalesPricingDraftRevision" r
    WHERE r."workspaceId" = h."workspaceId" AND r."projectId" = h."projectId" AND r."draftId" = h.id
    ORDER BY r.version DESC LIMIT 1
  ) v`;
const draftFields = Prisma.sql`
  v."draftId", v.id, v.version, v.archived, v.reason, v."recordedBy", v."recordedAt", v.value`;
const subject = (id: string) => Prisma.sql`(
  h."listId" = ${id}::uuid OR h."customerId" = ${id}::uuid OR h."articleId" = ${id}::uuid
  OR h."customerGroupId" = ${id}::uuid OR h."articleGroupId" = ${id}::uuid
)`;

function view(row: DraftRow) {
  return salesPricingDraftRevision.parse({
    draftId: row.draftId,
    id: row.id,
    version: row.version,
    archived: row.archived,
    reason: row.reason,
    recordedBy: row.recordedBy,
    recordedAt: row.recordedAt.toISOString(),
    value: row.value,
  });
}

function pagination(query: HistoryQuery) {
  const pageSize = Math.min(query.pageSize ?? 30, 50);
  const page = query.page ?? 1;
  return { page, pageSize, offset: (page - 1) * pageSize };
}

export async function listPricingDrafts(
  tx: DbTx,
  s: Scope,
  query: PageQuery,
  kinds: SalesPricingDraftKind[],
) {
  const { page, pageSize, offset } = pagination(query);
  if (!kinds.length) return { page, pageSize, total: 0, items: [] };
  const filter = Prisma.sql`${scope(s)} AND h.kind IN (${Prisma.join(kinds)})
    ${query.subjectId ? Prisma.sql`AND ${subject(query.subjectId)}` : Prisma.empty}
    ${query.archived !== "all" ? Prisma.sql`AND v.archived = ${query.archived === "true"}` : Prisma.empty}
    ${
      query.q
        ? Prisma.sql`AND (
      strpos(lower(h.code), lower(${query.q})) > 0
      OR strpos(lower(v.value ->> 'name'), lower(${query.q})) > 0
    )`
        : Prisma.empty
    }`;
  const [[{ total } = { total: 0 }], rows] = await Promise.all([
    tx.$queryRaw<
      { total: number }[]
    >`SELECT COUNT(*)::int AS total ${latest} WHERE ${filter}`,
    tx.$queryRaw<DraftRow[]>`
      SELECT ${draftFields} ${latest} WHERE ${filter}
      ORDER BY v.archived, h.kind, h.code, h.id LIMIT ${pageSize} OFFSET ${offset}`,
  ]);
  return { page, pageSize, total, items: rows.map(view) };
}

export async function findPricingDraft(
  tx: DbTx,
  s: Scope,
  draftId: string,
  kinds: readonly SalesPricingDraftKind[],
) {
  if (!kinds.length) return null;
  const [row] = await tx.$queryRaw<DraftRow[]>`
    SELECT ${draftFields} ${latest} WHERE ${scope(s)} AND h.id = ${draftId}::uuid
    AND h.kind IN (${Prisma.join(kinds)})`;
  return row ? view(row) : null;
}

function unlessId(draftId: string | undefined) {
  return draftId ? Prisma.sql`AND h.id <> ${draftId}::uuid` : Prisma.empty;
}

async function currentActive(
  tx: DbTx,
  s: Scope,
  kind: SalesPricingDraftKind,
  filter: Prisma.Sql,
  excludedId?: string,
) {
  const rows = await tx.$queryRaw<DraftRow[]>`
    SELECT ${draftFields} ${latest}
    WHERE ${scope(s)} AND h.kind = ${kind} AND NOT v.archived
    ${unlessId(excludedId)} AND ${filter} LIMIT ${referenceLimit + 1}`;
  if (rows.length > referenceLimit) throw conflict("SALES_PRICING_DRAFT_LIMIT");
  return rows.map(view);
}

export function findPricingDraftsBySubject(
  tx: DbTx,
  s: Scope,
  kind: SalesPricingDraftKind,
  subjectId: string,
) {
  return currentActive(tx, s, kind, subject(subjectId));
}

/** The HTTP caller checks the kind-specific read permission before reading history. */
export async function pricingDraftHistory(
  tx: DbTx,
  s: Scope,
  draftId: string,
  query: HistoryQuery,
) {
  const { page, pageSize, offset } = pagination(query);
  const where = { ...tenant(s), draftId };
  const [rows, total] = await Promise.all([
    tx.salesPricingDraftRevision.findMany({
      where,
      orderBy: { version: "desc" },
      skip: offset,
      take: pageSize,
    }),
    tx.salesPricingDraftRevision.count({ where }),
  ]);
  return { page, pageSize, total, items: rows.map(view) };
}

function identity(value: SalesPricingDraftValue) {
  const { kind } = value;
  switch (kind) {
    case "derivation":
      return { kind, listId: value.listId };
    case "customerDiscountGroup":
    case "articleDiscountGroup":
      return { kind, code: value.code };
    case "customerDiscountMembership":
      return { kind, customerId: value.customerId };
    case "articleDiscountMembership":
      return { kind, articleId: value.articleId };
    case "matrix": {
      const { customerGroupId, articleGroupId, currency, unitCode } = value;
      return { kind, customerGroupId, articleGroupId, currency, unitCode };
    }
  }
}

function sameIdentity(
  before: SalesPricingDraftValue,
  after: SalesPricingDraftValue,
) {
  return JSON.stringify(identity(before)) === JSON.stringify(identity(after));
}

async function requireGroup(
  tx: DbTx,
  s: Scope,
  id: string,
  kind: "customerDiscountGroup" | "articleDiscountGroup",
) {
  const group = await findPricingDraft(tx, s, id, [kind]);
  if (!group || group.archived || group.value.kind !== kind) throw notFound();
}

type Period = { validFrom: string; validUntil: string | null };
function intersection(a: Period, b: Period): Period | null {
  const validFrom = a.validFrom > b.validFrom ? a.validFrom : b.validFrom;
  const validUntil =
    !b.validUntil || (a.validUntil && a.validUntil <= b.validUntil)
      ? a.validUntil
      : b.validUntil;
  return validUntil === null || validFrom <= validUntil
    ? { validFrom, validUntil }
    : null;
}

async function validateDerivation(
  tx: DbTx,
  s: Scope,
  candidate: Derivation,
  draftId?: string,
) {
  const { listId, referenceListId, validFrom } = candidate;
  if (listId === referenceListId) throw conflict("SALES_PRICING_DRAFT_CYCLE");
  const [target, reference] = await Promise.all([
    listAt(tx, s, listId, validFrom),
    listAt(tx, s, referenceListId, validFrom),
  ]);
  if (!target || !reference) throw notFound();
  if (target.currency !== reference.currency)
    throw invalid("SALES_PRICE_CURRENCY_MISMATCH");

  const cache = new Map<string, Derivation[]>();
  // The revision index finds plausible reverse edges; the lateral latest
  // revision check then discards obsolete and archived references.
  const reverseEdge = (id: string) => Prisma.sql`
    v."referenceListId" = ${id}::uuid AND h.id IN (
      SELECT r."draftId" FROM "SalesPricingDraftRevision" r
      WHERE r."workspaceId" = ${s.workspaceId}::uuid AND r."projectId" = ${s.projectId}::uuid
        AND r."referenceListId" = ${id}::uuid
    )`;
  async function edges(id: string, upstream: boolean) {
    const key = `${upstream}:${id}`;
    const previous = cache.get(key);
    if (previous) return previous;
    if (cache.size >= referenceLimit)
      throw conflict("SALES_PRICING_DRAFT_LIMIT");
    const drafts = await currentActive(
      tx,
      s,
      "derivation",
      upstream ? reverseEdge(id) : Prisma.sql`h."listId" = ${id}::uuid`,
      draftId,
    );
    const values = drafts
      .map((draft) => draft.value)
      .filter((value) => value.kind === "derivation");
    cache.set(key, values);
    return values;
  }

  if (
    (await edges(listId, false)).some((rule) => intersection(candidate, rule))
  )
    throw conflict();

  // Check only dates on which all links coexist. Also check ancestors: the
  // candidate can lengthen chains whose first link points to its target.
  let visits = 0;
  async function walk(
    id: string,
    during: Period,
    depth: number,
    upstream: boolean,
  ) {
    if (++visits > referenceLimit) throw conflict("SALES_PRICING_DRAFT_LIMIT");
    if (upstream ? id === referenceListId : id === listId)
      throw conflict("SALES_PRICING_DRAFT_CYCLE");
    if (depth > MAX_PRICING_DRAFT_DERIVATION_DEPTH)
      throw conflict("SALES_PRICING_DRAFT_CHAIN_LIMIT");
    if (upstream) await walk(referenceListId, during, depth, false);
    for (const edge of await edges(id, upstream)) {
      const overlap = intersection(during, edge);
      if (overlap)
        await walk(
          upstream ? edge.listId : edge.referenceListId,
          overlap,
          depth + 1,
          upstream,
        );
    }
  }
  await walk(listId, candidate, 1, true);
}

async function validateMatrix(
  tx: DbTx,
  s: Scope,
  value: Matrix,
  draftId?: string,
) {
  const { customerGroupId, articleGroupId, currency, unitCode, priority } =
    value;
  await Promise.all([
    requireGroup(tx, s, customerGroupId, "customerDiscountGroup"),
    requireGroup(tx, s, articleGroupId, "articleDiscountGroup"),
    requireSalesPricingUnit(tx, s, unitCode),
  ]);
  const possible = await currentActive(
    tx,
    s,
    "matrix",
    Prisma.sql`
    h."customerGroupId" = ${customerGroupId}::uuid AND h."articleGroupId" = ${articleGroupId}::uuid
    AND h.currency = ${currency} AND h."unitCode" = ${unitCode}
  `,
    draftId,
  );
  if (
    possible.some(
      ({ value: rule }) =>
        rule.kind === "matrix" &&
        rule.priority === priority &&
        intersection(value, rule),
    )
  )
    throw conflict();
}

async function validateValue(
  tx: DbTx,
  s: Scope,
  value: SalesPricingDraftValue,
  draftId?: string,
) {
  const where = tenant(s);
  switch (value.kind) {
    case "derivation":
      await validateDerivation(tx, s, value, draftId);
      return;
    case "customerDiscountMembership":
      if (
        !(await tx.salesCustomerProfile.findFirst({
          where: { ...where, id: value.customerId, active: true },
          select: { id: true },
        }))
      )
        throw notFound();
      await requireGroup(tx, s, value.groupId, "customerDiscountGroup");
      break;
    case "articleDiscountMembership":
      if (
        !(
          await salesPricingArticles(tx, s, [{ articleId: value.articleId }])
        )[0]
      )
        throw notFound();
      await requireGroup(tx, s, value.groupId, "articleDiscountGroup");
      break;
    case "matrix":
      await validateMatrix(tx, s, value, draftId);
      return;
  }
  const exists = await tx.salesPricingDraft.findFirst({
    where: {
      ...where,
      ...identity(value),
      ...(draftId ? { id: { not: draftId } } : {}),
    },
    select: { id: true },
  });
  if (exists) throw conflict();
}

export async function validatePricingDraftValue(
  tx: DbTx,
  s: Scope,
  value: SalesPricingDraftValue,
  draftId?: string,
) {
  if (draftId) {
    const before = await findPricingDraft(tx, s, draftId, [value.kind]);
    if (!before) throw notFound();
    if (!sameIdentity(before.value, value))
      throw invalid("SALES_PRICING_DRAFT_IDENTITY_FIXED");
  }
  await validateValue(tx, s, value, draftId);
}

async function validateArchive(
  tx: DbTx,
  s: Scope,
  before: SalesPricingDraftRevision,
) {
  const { draftId, value } = before;
  if (
    value.kind !== "articleDiscountGroup" &&
    value.kind !== "customerDiscountGroup"
  )
    return;
  const [row] = await tx.$queryRaw<{ used: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 ${latest} WHERE ${scope(s)} AND NOT v.archived
      AND (v."groupId" = ${draftId}::uuid OR h."customerGroupId" = ${draftId}::uuid
        OR h."articleGroupId" = ${draftId}::uuid)
    ) AS used`;
  if (row?.used) throw conflict("SALES_PRICING_DRAFT_IN_USE");
}

/** Writes only from the native locked Sales project transaction. */
export async function savePricingDraft(
  tx: DbTx,
  s: Scope,
  input: SalesPricingDraftInput,
) {
  const { archived, draftId, expectedVersion, reason, requestId, value } =
    input;
  if (archived && value.kind === "articleDiscountGroup")
    authorize(s, CONDITIONS_WRITE);
  const where = tenant(s);
  const requestHash = payloadHash({ input, actorId: s.userId });
  const replay = await tx.salesPricingDraftRevision.findFirst({
    where: { ...where, requestId },
  });
  if (replay) {
    if (replay.requestHash !== requestHash) throw conflict("RETRY_CONFLICT");
    return view(replay);
  }
  const before = await findPricingDraft(tx, s, draftId, [value.kind]);
  if (!before && expectedVersion !== null) throw notFound();
  if ((before?.version ?? null) !== expectedVersion)
    throw conflict("VERSION_CONFLICT");
  if (before && !sameIdentity(before.value, value))
    throw invalid("SALES_PRICING_DRAFT_IDENTITY_FIXED");

  if (archived) {
    if (!before) throw notFound();
    if (payloadHash(before.value) !== payloadHash(value))
      throw invalid("SALES_PRICING_DRAFT_ARCHIVE_VALUE_CHANGED");
    await validateArchive(tx, s, before);
  } else {
    await validateValue(tx, s, value, draftId);
  }

  if (!before) {
    const inserted = await tx.salesPricingDraft.createMany({
      data: { ...where, ...identity(value), id: draftId },
      skipDuplicates: true,
    });
    if (!inserted.count) throw conflict();
  }
  const revision = await tx.salesPricingDraftRevision.create({
    data: {
      ...where,
      id: randomUUID(),
      kind: value.kind,
      draftId,
      version: (before?.version ?? 0) + 1,
      archived,
      reason,
      value,
      referenceListId:
        value.kind === "derivation" ? value.referenceListId : null,
      groupId: "groupId" in value ? value.groupId : null,
      requestId,
      requestHash,
      recordedBy: s.userId,
    },
  });
  await audit(
    tx,
    s,
    archived ? "sales.pricing_draft.archived" : "sales.pricing_draft.saved",
    revision.id,
  );
  return view(revision);
}
