import type { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  emptyTechnicalData,
  technicalData,
  weeeLink,
  weeeRegistrationData,
  type TechnicalData,
  type TechnicalSafetyView,
  type WeeeRegistrationEdit,
  type technicalEdit,
} from "../../../../../packages/schemas/src/inventory-regulatory-technical.ts";
import { isErpCountryCode } from "../../../../../packages/module-contracts/src/countries.ts";
import {
  ids,
  json,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError } from "../../shared.ts";
import { readProductSafety } from "./product-safety.ts";
import { requireRow, tenant } from "./product-safety-data.ts";

type Proof = { assignmentId: string; fileVersionId: string };
type ProofKind = TechnicalSafetyView["media"][number]["kind"];
const keyOf = ({ assignmentId, fileVersionId }: Proof) =>
  `${assignmentId}:${fileVersionId}`;
export const proofKey = keyOf;

async function articleFor(tx: DbTx, scope: Scope, articleId: string) {
  return requireRow(
    await tx.inventoryArticle.findFirst({
      where: { ...tenant(scope), id: articleId },
      select: { id: true, version: true },
    }),
  );
}

async function advanceVersion(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  version: number,
) {
  await articleFor(tx, scope, articleId);
  const updated = await tx.inventoryArticle.updateMany({
    where: { ...tenant(scope), id: articleId, version },
    data: { version: { increment: 1 } },
  });
  if (!updated.count) throw new DomainError("ARTICLE_VERSION_CONFLICT", 409);
}

export async function activeProofs(tx: DbTx, scope: Scope, proofs: Proof[]) {
  if (!proofs.length)
    return new Map<string, { assetId: string; kind: ProofKind }>();
  const where = tenant(scope);
  const [assignments, versions] = await Promise.all([
    tx.inventoryMediaAssignment.findMany({
      where: {
        ...where,
        id: { in: proofs.map((row) => row.assignmentId) },
        kind: { in: ["document", "image"] },
        detachedAt: null,
      },
      select: { id: true, assetId: true, kind: true },
    }),
    tx.inventoryMediaVersion.findMany({
      where: {
        ...where,
        id: { in: proofs.map((row) => row.fileVersionId) },
        fileId: { not: null },
        generated: false,
      },
      select: { id: true, assetId: true, fileId: true },
    }),
  ]);
  const files = await tx.file.findMany({
    where: {
      ...where,
      id: { in: versions.flatMap((row) => (row.fileId ? [row.fileId] : [])) },
      deletedAt: null,
    },
    select: { id: true, mime: true },
  });
  const byAssignment = new Map(assignments.map((row) => [row.id, row]));
  const byVersion = new Map(versions.map((row) => [row.id, row]));
  const byFile = new Map(files.map((row) => [row.id, row.mime]));
  const result = new Map<string, { assetId: string; kind: ProofKind }>();
  for (const proof of proofs) {
    const assignment = byAssignment.get(proof.assignmentId);
    const version = byVersion.get(proof.fileVersionId);
    if (
      !assignment ||
      !version?.fileId ||
      version.assetId !== assignment.assetId
    )
      continue;
    const mime = byFile.get(version.fileId);
    const kind = assignment.kind as ProofKind;
    if (
      kind === "document"
        ? mime !== "application/pdf"
        : !mime?.startsWith("image/")
    )
      continue;
    result.set(keyOf(proof), { assetId: assignment.assetId, kind });
  }
  return result;
}

async function articleAssignments(tx: DbTx, scope: Scope, articleId: string) {
  const where = tenant(scope);
  const variant = await tx.inventoryVariant.findFirst({
    where: { ...where, articleId },
    select: { groupId: true },
  });
  return tx.inventoryMediaAssignment.findMany({
    where: {
      ...where,
      kind: { in: ["document", "image"] },
      detachedAt: null,
      OR: [
        { ownerKind: "articles", articleId },
        ...(variant
          ? [{ ownerKind: "variant-groups", variantGroupId: variant.groupId }]
          : []),
      ],
    },
    select: { id: true, assetId: true, ownerKind: true, ownerId: true },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
  });
}

async function selectableMedia(
  tx: DbTx,
  scope: Scope,
  articleId: string,
): Promise<TechnicalSafetyView["media"]> {
  const assignments = await articleAssignments(tx, scope, articleId);
  if (!assignments.length) return [];
  const versions = await tx.inventoryMediaVersion.findMany({
    where: {
      ...tenant(scope),
      assetId: { in: assignments.map((row) => row.assetId) },
      fileId: { not: null },
      generated: false,
    },
    select: { id: true, assetId: true, label: true, title: true },
    orderBy: [{ number: "desc" }, { id: "asc" }],
  });
  const rows = assignments.flatMap((assignment) =>
    versions
      .filter((version) => version.assetId === assignment.assetId)
      .map((version) => ({
        assignmentId: assignment.id,
        fileVersionId: version.id,
        title: version.title ?? version.label,
        versionLabel: version.label,
        ownerKind: assignment.ownerKind as "articles" | "variant-groups",
        ownerId: assignment.ownerId!,
      })),
  );
  const active = await activeProofs(tx, scope, rows);
  return rows.flatMap((row) => {
    const proof = active.get(keyOf(row));
    return proof ? [{ ...row, kind: proof.kind }] : [];
  });
}

export async function technicalForArticle(
  tx: DbTx,
  scope: Scope,
  articleId: string,
) {
  const row = await tx.inventoryRegulatoryArticleRevision.findFirst({
    where: { ...tenant(scope), articleId },
    orderBy: { articleVersion: "desc" },
  });
  if (!row)
    return {
      revision: null,
      recordedAt: null,
      recordedBy: null,
      data: emptyTechnicalData,
    };
  const links = await tx.inventoryRegulatoryWeeeCoverage.findMany({
    where: { ...tenant(scope), articleRevisionId: row.id },
    orderBy: { ordinal: "asc" },
    select: {
      registrationId: true,
      holderId: true,
      brand: true,
      equipment: true,
      market: true,
      role: true,
    },
  });
  const saved = technicalData.parse(row.data);
  const data = {
    ...saved,
    weee: { ...saved.weee, links: links.map((link) => weeeLink.parse(link)) },
  };
  return {
    revision: row.id,
    recordedAt: row.recordedAt.toISOString(),
    recordedBy: row.recordedBy,
    data,
  };
}

export async function weeeRegistrations(
  tx: DbTx,
  scope: Scope,
  filter: { selected?: string[]; q?: string; idsOnly?: boolean },
) {
  const where = tenant(scope);
  const selectedIds = filter.selected ?? [];
  if (filter.idsOnly && !selectedIds.length) return [];
  const query = filter.q?.trim();
  const holderMatches = query
    ? await tx.financeCounterparty.findMany({
        where: { ...where, name: { contains: query, mode: "insensitive" } },
        select: { id: true },
      })
    : [];
  const listCondition = query
    ? {
        OR: [
          {
            numberKey: {
              contains: query.replace(/\s/gu, ""),
              mode: "insensitive" as const,
            },
          },
          { holderId: { in: holderMatches.map((row) => row.id) } },
        ],
      }
    : {};
  const registrations = filter.idsOnly
    ? []
    : await tx.inventoryWeeeRegistration.findMany({
        where: { ...where, ...listCondition },
        orderBy: [{ market: "asc" }, { numberKey: "asc" }, { id: "asc" }],
        take: 100,
      });
  const present = new Set(registrations.map((row) => row.id));
  const selected = await tx.inventoryWeeeRegistration.findMany({
    where: {
      ...where,
      id: { in: selectedIds.filter((id) => !present.has(id)) },
    },
    orderBy: { id: "asc" },
  });
  const all = [...registrations, ...selected];
  if (!all.length) return [];
  const [revisions, holders] = await Promise.all([
    tx.inventoryWeeeRegistrationRevision.findMany({
      where: { ...where, registrationId: { in: all.map((row) => row.id) } },
      orderBy: [{ registrationId: "asc" }, { revision: "desc" }],
      distinct: ["registrationId"],
    }),
    tx.financeCounterparty.findMany({
      where: { ...where, id: { in: all.map((row) => row.holderId) } },
      select: { id: true, name: true, version: true },
    }),
  ]);
  const byRevision = new Map(revisions.map((row) => [row.registrationId, row]));
  const byHolder = new Map(holders.map((row) => [row.id, row]));
  return all.flatMap((row) => {
    const detail = byRevision.get(row.id);
    const holder = byHolder.get(row.holderId);
    return detail && holder
      ? [
          {
            id: row.id,
            revision: detail.revision,
            holderName: holder.name,
            holderVersion: holder.version,
            recordedAt: detail.recordedAt.toISOString(),
            data: weeeRegistrationData.parse(detail.data),
          },
        ]
      : [];
  });
}

export async function readTechnicalSafety(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  q?: string,
): Promise<TechnicalSafetyView> {
  await articleFor(tx, scope, articleId);
  const current = await technicalForArticle(tx, scope, articleId);
  const [registrations, media] = await Promise.all([
    weeeRegistrations(tx, scope, {
      selected: current.data.weee.links.map((row) => row.registrationId),
      q,
    }),
    selectableMedia(tx, scope, articleId),
  ]);
  return {
    ...current,
    registrations: registrations.map(({ holderVersion: _, ...row }) => row),
    media,
  };
}

export function evidenceFrom(data: TechnicalData) {
  return [
    ...data.battery.configurations.map((row) => row.evidence),
    ...data.transport.declarations.map((row) => row.evidence),
    data.energy.classification?.label,
    data.energy.classification?.productSheet,
  ].filter((proof): proof is Proof => Boolean(proof));
}

async function validateEvidence(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  proofs: Proof[],
  retained: Proof[],
) {
  if (!proofs.length)
    return new Map<string, { assetId: string; kind: ProofKind }>();
  const [assignments, available] = await Promise.all([
    articleAssignments(tx, scope, articleId),
    activeProofs(tx, scope, proofs),
  ]);
  const visible = new Set(assignments.map((row) => row.id));
  const previous = new Set(retained.map(keyOf));
  for (const proof of proofs) {
    if (
      (!visible.has(proof.assignmentId) && !previous.has(keyOf(proof))) ||
      !available.has(keyOf(proof))
    ) {
      throw new DomainError("REGULATORY_EVIDENCE_NOT_FOUND", 404);
    }
  }
  return available;
}

async function resolveEnergyScheme(
  tx: DbTx,
  scope: Scope,
  data: TechnicalData,
) {
  if (!data.energy.classification) return null;
  const { classes, ...key } = data.energy.classification.scheme;
  const existing = await tx.inventoryEnergyScheme.findFirst({
    where: { ...tenant(scope), ...key },
  });
  if (existing) {
    if (JSON.stringify(existing.classes) !== JSON.stringify(classes)) {
      throw new DomainError("ENERGY_SCHEME_CLASSES_CONFLICT", 422);
    }
    return existing.id;
  }
  const created = await tx.inventoryEnergyScheme.create({
    data: { ...ids(scope), ...key, classes },
  });
  return created.id;
}

export async function saveTechnicalSafety(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  input: z.infer<typeof technicalEdit>,
) {
  const before = await technicalForArticle(tx, scope, articleId);
  await advanceVersion(tx, scope, articleId, input.version);
  const data = input.data;
  const where = tenant(scope);
  for (const link of data.weee.links) {
    if (!isErpCountryCode(link.market))
      throw new DomainError("ERP_COUNTRY_INVALID", 422);
  }
  const registrationIds = [
    ...new Set(data.weee.links.map((link) => link.registrationId)),
  ];
  const holderIds = [...new Set(data.weee.links.map((link) => link.holderId))];
  const [registrations, holders] = await Promise.all([
    tx.inventoryWeeeRegistration.count({
      where: { ...where, id: { in: registrationIds } },
    }),
    tx.financeCounterparty.count({
      where: { ...where, id: { in: holderIds } },
    }),
  ]);
  if (registrations !== registrationIds.length || holders !== holderIds.length)
    throw new DomainError("NOT_FOUND", 404);
  const proofs = [
    ...new Map(
      evidenceFrom(data).map((proof) => [keyOf(proof), proof]),
    ).values(),
  ];
  const availability = await validateEvidence(
    tx,
    scope,
    articleId,
    proofs,
    evidenceFrom(before.data),
  );
  const productSheet = data.energy.classification?.productSheet;
  if (
    productSheet &&
    availability.get(keyOf(productSheet))?.kind !== "document"
  ) {
    throw new DomainError("ENERGY_PRODUCT_SHEET_PDF_REQUIRED", 422);
  }
  const energySchemeId = await resolveEnergyScheme(tx, scope, data);
  const revision = await tx.inventoryRegulatoryArticleRevision.create({
    data: {
      ...ids(scope),
      articleId,
      articleVersion: input.version + 1,
      energySchemeId,
      data: json({ ...data, weee: { ...data.weee, links: [] } }),
      recordedBy: scope.userId,
    },
  });
  if (data.weee.links.length)
    await tx.inventoryRegulatoryWeeeCoverage.createMany({
      data: data.weee.links.map((link, ordinal) => ({
        ...where,
        articleRevisionId: revision.id,
        ordinal,
        ...link,
      })),
    });
  if (proofs.length)
    await tx.inventoryRegulatoryTechnicalEvidence.createMany({
      data: proofs.map((proof) => ({
        ...where,
        articleRevisionId: revision.id,
        assetId: availability.get(keyOf(proof))!.assetId,
        ...proof,
      })),
    });
  await audit(
    tx,
    scope,
    "inventory.regulatory_technical.revision.recorded",
    articleId,
    { revision: revision.id, articleVersion: input.version + 1 },
  );
  return readProductSafety(tx, scope, articleId);
}

export async function saveWeeeRegistration(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  input: WeeeRegistrationEdit,
) {
  await advanceVersion(tx, scope, articleId, input.version);
  const where = tenant(scope);
  const data = input.data;
  if (!isErpCountryCode(data.market))
    throw new DomainError("ERP_COUNTRY_INVALID", 422);
  if (
    data.verification.kind === "externally_checked" &&
    data.verification.checkedOn > new Date().toISOString().slice(0, 10)
  ) {
    throw new DomainError("WEEE_CHECK_DATE_IN_FUTURE", 422);
  }
  requireRow(
    await tx.financeCounterparty.findFirst({
      where: { ...where, id: data.holderId },
      select: { id: true },
    }),
  );
  const identity = {
    holderId: data.holderId,
    market: data.market,
    system: data.system,
    numberKey:
      data.system === "de_ear"
        ? `DE${data.number.replace(/^DE ?/u, "")}`
        : data.number.trim().toLowerCase(),
  };
  const registered = await tx.inventoryWeeeRegistration.findFirst({
    where:
      identity.system === "de_ear"
        ? {
            ...where,
            market: identity.market,
            system: identity.system,
            numberKey: identity.numberKey,
          }
        : { ...where, ...identity },
  });
  if (
    (registered && registered.holderId !== identity.holderId) ||
    (!input.registrationId && registered) ||
    (input.registrationId && registered?.id !== input.registrationId)
  ) {
    throw new DomainError("WEEE_REGISTRATION_IDENTITY_CONFLICT", 409);
  }
  const registration =
    registered ??
    (await tx.inventoryWeeeRegistration.create({
      data: { ...ids(scope), ...identity },
    }));
  const current = await tx.inventoryWeeeRegistrationRevision.findFirst({
    where: { ...where, registrationId: registration.id },
    orderBy: { revision: "desc" },
  });
  if ((current?.revision ?? undefined) !== input.registrationRevision)
    throw new DomainError("WEEE_REGISTRATION_VERSION_CONFLICT", 409);
  const evidence = data.evidence;
  const proof = evidence
    ? (
        await validateEvidence(
          tx,
          scope,
          articleId,
          [evidence],
          current
            ? [weeeRegistrationData.parse(current.data).evidence].filter(
                (value): value is Proof => Boolean(value),
              )
            : [],
        )
      ).get(keyOf(evidence))
    : undefined;
  if (evidence && proof?.kind !== "document")
    throw new DomainError("WEEE_REGISTRATION_PROOF_PDF_REQUIRED", 422);
  const revision = (current?.revision ?? 0) + 1;
  await tx.inventoryWeeeRegistrationRevision.create({
    data: {
      ...ids(scope),
      registrationId: registration.id,
      revision,
      data: json(data),
      evidenceAssignmentId: evidence?.assignmentId ?? null,
      evidenceAssetId: proof?.assetId ?? null,
      evidenceVersionId: evidence?.fileVersionId ?? null,
      recordedBy: scope.userId,
    },
  });
  await audit(
    tx,
    scope,
    "inventory.regulatory_weee.revision.recorded",
    articleId,
    { registrationId: registration.id, revision },
  );
  return readProductSafety(tx, scope, articleId);
}
