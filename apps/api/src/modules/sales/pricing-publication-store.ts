import { randomUUID } from "node:crypto";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesPricingDraftRevision,
  type SalesPricingDraftRevision,
  type SalesPricingDraftValue,
} from "../../../../../packages/schemas/src/sales-pricing-drafts.ts";
import type {
  SalesPricingPublicationInput,
  SalesPricingPublicationPreviewInput,
  SalesPricingPublicationReceipt,
} from "../../../../../packages/schemas/src/sales-pricing-publications.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  requireSalesPricingUnit,
  salesPricingArticles,
} from "../inventory/contract.ts";
import { recordCommercePriceChange } from "./commerce-pricing-events.ts";
import { CONDITIONS_READ } from "./permissions.ts";
import { MAX_PRICING_DRAFT_DERIVATION_DEPTH } from "./pricing-draft-store.ts";
import { listAt } from "./pricing-store.ts";

type Period = { validFrom: string; validUntil: string | null };
type Derivation = Extract<SalesPricingDraftValue, { kind: "derivation" }>;
type Change = SalesPricingPublicationPreviewInput["entries"][number];
type RevisionRow = Omit<
  SalesPricingDraftRevision,
  "recordedAt" | "value" | "labels"
> & {
  recordedAt: Date;
  value: unknown;
};

const activeLimit = 1000;
const graphVisitLimit = 50_000;
const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const conflict = (code: string) => new DomainError(code, 409);
const notFound = () => new DomainError("NOT_FOUND", 404);

const columns = Prisma.sql`
  r.id, r."draftId", r.version, r.archived, r.reason, r."recordedBy", r."recordedAt", r.value`;

function revision(row: RevisionRow) {
  return salesPricingDraftRevision.parse({
    ...row,
    recordedAt: row.recordedAt.toISOString(),
  });
}

function pin(draft: SalesPricingDraftRevision) {
  return {
    draftId: draft.draftId,
    draftVersion: draft.version,
    kind: draft.value.kind,
  };
}

/** Internal authoritative state. Its values and identities are never an HTTP projection. */
export async function loadPublishedPricing(
  tx: DbTx,
  s: Scope,
  kind?: SalesPricingDraftValue["kind"],
): Promise<SalesPricingDraftRevision[]> {
  const { workspaceId, projectId } = s;
  const rows = await tx.$queryRaw<RevisionRow[]>`
    SELECT ${columns}
    FROM "SalesPricingDraft" h
    CROSS JOIN LATERAL (
      SELECT e."revisionId", e.active
      FROM "SalesPricingPublicationEntry" e
      WHERE (e."workspaceId", e."projectId", e."draftId") = (h."workspaceId", h."projectId", h.id)
      ORDER BY e."publicationVersion" DESC LIMIT 1
    ) current_pin
    JOIN "SalesPricingDraftRevision" r
      ON (r."workspaceId", r."projectId", r."draftId", r.id)
       = (h."workspaceId", h."projectId", h.id, current_pin."revisionId")
    WHERE h."workspaceId" = ${workspaceId}::uuid AND h."projectId" = ${projectId}::uuid
      AND current_pin.active AND NOT r.archived
      ${kind ? Prisma.sql`AND h.kind = ${kind}` : Prisma.empty}
    ORDER BY h.id
    LIMIT ${activeLimit + 1}
  `;
  if (rows.length > activeLimit)
    throw conflict("SALES_PRICING_PUBLICATION_LIMIT");
  return rows.map(revision);
}

function latestPublication(tx: DbTx, s: Scope) {
  return tx.salesPricingPublication.findFirst({
    where: tenant(s),
    orderBy: { version: "desc" },
    select: { version: true },
  });
}

export async function readPricingPublication(tx: DbTx, s: Scope) {
  const confidential = can(s, CONDITIONS_READ);
  const [active, latest] = await Promise.all([
    loadPublishedPricing(tx, s),
    confidential ? latestPublication(tx, s) : null,
  ]);
  return {
    version: latest?.version ?? null,
    entries: active
      .filter(
        ({ value }) =>
          confidential ||
          ![
            "matrix",
            "customerDiscountGroup",
            "customerDiscountMembership",
          ].includes(value.kind),
      )
      .map(pin),
  };
}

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

function addInterval<T extends Period>(
  index: Map<string, T[]>,
  track: string,
  value: T,
) {
  const previous = index.get(track) ?? [];
  if (previous.some((candidate) => intersection(candidate, value)))
    throw conflict("SALES_PRICING_PUBLICATION_OVERLAP");
  previous.push(value);
  index.set(track, previous);
}

/** Check the staged operative graph, independently of everything left unapproved in drafts. */
function validateGraph(active: Map<string, SalesPricingDraftRevision>) {
  const formulas = new Map<string, Derivation[]>();
  const matrices = new Map<string, Period[]>();
  const requireGroup = (
    groupId: string,
    kind: "customerDiscountGroup" | "articleDiscountGroup",
  ) => {
    if (active.get(groupId)?.value.kind !== kind)
      throw conflict("SALES_PRICING_PUBLICATION_DEPENDENCY_REQUIRED");
  };

  for (const { value } of active.values()) {
    if (value.kind === "derivation") addInterval(formulas, value.listId, value);
    else if (value.kind === "customerDiscountMembership")
      requireGroup(value.groupId, "customerDiscountGroup");
    else if (value.kind === "articleDiscountMembership")
      requireGroup(value.groupId, "articleDiscountGroup");
    else if (value.kind === "matrix") {
      requireGroup(value.customerGroupId, "customerDiscountGroup");
      requireGroup(value.articleGroupId, "articleDiscountGroup");
      addInterval(
        matrices,
        [
          value.customerGroupId,
          value.articleGroupId,
          value.currency,
          value.unitCode,
          value.priority,
        ].join(":"),
        value,
      );
    }
  }

  let visitedEdges = 0;
  function walk(id: string, during: Period, visited: Set<string>) {
    if (visited.has(id)) throw conflict("SALES_PRICING_PUBLICATION_CYCLE");
    const previous = new Set([...visited, id]);
    for (const edge of formulas.get(id) ?? []) {
      if (++visitedEdges > graphVisitLimit)
        throw conflict("SALES_PRICING_PUBLICATION_LIMIT");
      const overlap = intersection(during, edge);
      if (!overlap) continue;
      if (previous.size > MAX_PRICING_DRAFT_DERIVATION_DEPTH)
        throw conflict("SALES_PRICING_PUBLICATION_CHAIN_LIMIT");
      walk(edge.referenceListId, overlap, previous);
    }
  }

  for (const [id, rules] of formulas) {
    for (const rule of rules) walk(id, rule, new Set());
  }
}

async function validateReferences(
  tx: DbTx,
  s: Scope,
  revisions: SalesPricingDraftRevision[],
) {
  const articles: string[] = [];
  const customers = new Set<string>();
  const units = new Set<string>();
  const derivations: Derivation[] = [];
  for (const { value } of revisions) {
    if (value.kind === "derivation") derivations.push(value);
    if (value.kind === "matrix") units.add(value.unitCode);
    if (value.kind === "articleDiscountMembership")
      articles.push(value.articleId);
    if (value.kind === "customerDiscountMembership")
      customers.add(value.customerId);
  }
  if (
    articles.length &&
    (
      await salesPricingArticles(
        tx,
        s,
        articles.map((articleId) => ({ articleId })),
      )
    ).some((article) => !article)
  )
    throw notFound();
  if (
    customers.size &&
    (await tx.salesCustomerProfile.count({
      where: { ...tenant(s), id: { in: [...customers] }, active: true },
    })) !== customers.size
  )
    throw notFound();

  for (const unit of units) await requireSalesPricingUnit(tx, s, unit);
  const listEvidence: string[] = [];
  const cache = new Map<string, ReturnType<typeof listAt>>();
  const readList = (id: string, on: string) => {
    const key = `${id}:${on}`;
    const earlier = cache.get(key);
    if (earlier) return earlier;
    const pending = listAt(tx, s, id, on);
    cache.set(key, pending);
    return pending;
  };
  for (const { listId, referenceListId, validFrom } of derivations) {
    const [target, reference] = await Promise.all([
      readList(listId, validFrom),
      readList(referenceListId, validFrom),
    ]);
    if (!target || !reference) throw notFound();
    if (target.currency !== reference.currency)
      throw new DomainError("SALES_PRICE_CURRENCY_MISMATCH", 422);
    listEvidence.push(target.id, reference.id);
  }
  return listEvidence.sort();
}

function normalized(
  input: SalesPricingPublicationPreviewInput,
): SalesPricingPublicationPreviewInput {
  return {
    expectedVersion: input.expectedVersion,
    entries: [...input.entries].sort((a, b) =>
      a.draftId.localeCompare(b.draftId),
    ),
    reason: input.reason,
  };
}

async function readSelected(tx: DbTx, s: Scope, changes: readonly Change[]) {
  const rows = await tx.$queryRaw<RevisionRow[]>`
    SELECT ${columns}
    FROM "SalesPricingDraft" h
    CROSS JOIN LATERAL (
      SELECT v.* FROM "SalesPricingDraftRevision" v
      WHERE (v."workspaceId", v."projectId", v."draftId") = (h."workspaceId", h."projectId", h.id)
      ORDER BY v.version DESC LIMIT 1
    ) r
    WHERE h."workspaceId" = ${s.workspaceId}::uuid AND h."projectId" = ${s.projectId}::uuid
    AND h.id IN (${Prisma.join(changes.map(({ draftId }) => Prisma.sql`${draftId}::uuid`))})
  `;
  const byId = new Map(rows.map((row) => [row.draftId, revision(row)]));
  return changes.map((change) => {
    const draft = byId.get(change.draftId);
    if (!draft) throw notFound();
    if (draft.version !== change.expectedDraftVersion)
      throw conflict("VERSION_CONFLICT");
    if (change.active && draft.archived)
      throw conflict("SALES_PRICING_PUBLICATION_ARCHIVED");
    return { draft, active: change.active };
  });
}

async function prepare(
  tx: DbTx,
  s: Scope,
  input: SalesPricingPublicationPreviewInput,
) {
  const [latest, previous, selected] = await Promise.all([
    latestPublication(tx, s),
    loadPublishedPricing(tx, s),
    readSelected(tx, s, input.entries),
  ]);
  if ((latest?.version ?? null) !== input.expectedVersion)
    throw conflict("VERSION_CONFLICT");
  const operative = new Map(previous.map((draft) => [draft.draftId, draft]));
  for (const { draft, active } of selected) {
    if (active) operative.set(draft.draftId, draft);
    else if (!operative.delete(draft.draftId))
      throw conflict("SALES_PRICING_PUBLICATION_NOT_ACTIVE");
  }
  if (operative.size > activeLimit)
    throw conflict("SALES_PRICING_PUBLICATION_LIMIT");
  validateGraph(operative);
  const listEvidence = await validateReferences(
    tx,
    s,
    selected.filter(({ active }) => active).map(({ draft }) => draft),
  );
  return {
    selected,
    fingerprint: hash({
      policy: "orbit-sales-pricing-publication-v1",
      ...tenant(s),
      actorId: s.userId,
      input,
      selected: selected.map(({ draft }) => draft.id),
      listEvidence,
    }),
  };
}

export async function previewPricingPublication(
  tx: DbTx,
  s: Scope,
  raw: SalesPricingPublicationPreviewInput,
) {
  const input = normalized(raw);
  return { ...input, fingerprint: (await prepare(tx, s, input)).fingerprint };
}

type Publication = {
  id: string;
  version: number;
  recordedAt: Date;
};

function receipt(
  publication: Publication,
  selected: { draft: SalesPricingDraftRevision; active: boolean }[],
): SalesPricingPublicationReceipt {
  return {
    publicationId: publication.id,
    version: publication.version,
    recordedAt: publication.recordedAt.toISOString(),
    entries: selected.map(({ draft, active }) => ({ ...pin(draft), active })),
  };
}

/** The HTTP caller performs owner authorization and executes in the native locked project transaction. */
export async function publishPricingPublication(
  tx: DbTx,
  s: Scope,
  raw: SalesPricingPublicationInput,
) {
  const { requestId, fingerprint } = raw;
  const input = normalized(raw);
  const where = tenant(s);
  const requestHash = hash({ actorId: s.userId, input, fingerprint });
  const replay = await tx.salesPricingPublication.findFirst({
    where: { ...where, requestId },
  });
  if (replay) {
    if (replay.requestHash !== requestHash) throw conflict("RETRY_CONFLICT");
    const rows = await tx.$queryRaw<(RevisionRow & { active: boolean })[]>`
      SELECT ${columns}, e.active FROM "SalesPricingPublicationEntry" e
      JOIN "SalesPricingDraftRevision" r
        ON (r."workspaceId", r."projectId", r."draftId", r.id)
         = (e."workspaceId", e."projectId", e."draftId", e."revisionId")
      WHERE e."workspaceId" = ${s.workspaceId}::uuid AND e."projectId" = ${s.projectId}::uuid
        AND e."publicationId" = ${replay.id}::uuid
      ORDER BY e."draftId"
    `;
    return receipt(
      replay,
      rows.map(({ active, ...row }) => ({ draft: revision(row), active })),
    );
  }

  const prepared = await prepare(tx, s, input);
  if (prepared.fingerprint !== fingerprint)
    throw conflict("SALES_PRICING_PUBLICATION_STALE_PREVIEW");
  const publication = await tx.salesPricingPublication.create({
    data: {
      ...where,
      id: randomUUID(),
      version: (input.expectedVersion ?? 0) + 1,
      reason: input.reason,
      requestId,
      requestHash,
      recordedBy: s.userId,
    },
  });
  await tx.salesPricingPublicationEntry.createMany({
    data: prepared.selected.map(({ draft, active }) => ({
      ...where,
      publicationId: publication.id,
      publicationVersion: publication.version,
      draftId: draft.draftId,
      revisionId: draft.id,
      active,
    })),
  });
  await audit(tx, s, "sales.pricing_publication.published", publication.id);
  for (const { draft } of prepared.selected) {
    if (draft.value.kind === "derivation")
      await recordCommercePriceChange(tx, s, {
        kind: "derivation",
        id: draft.draftId,
        revisionId: draft.id,
        version: publication.version,
        listId: draft.value.listId,
      });
  }

  return receipt(publication, prepared.selected);
}
