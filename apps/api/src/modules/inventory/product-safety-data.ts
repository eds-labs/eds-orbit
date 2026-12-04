import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { richContent } from "../../../../../packages/schemas/src/inventory-content.ts";
import {
  safetySettings,
  safetyProfile,
  type SafetyArticle,
  type SafetySettings,
} from "../../../../../packages/schemas/src/inventory-safety.ts";
import { DomainError } from "../../shared.ts";
import { effectiveVariantMaster } from "./variant-effective.ts";
import { offerArticleTextDefaults } from "./purpose-content.ts";
import { articleMediaSummaryJoin } from "./media-list.ts";
import { resolveReleasedMedia } from "./media.ts";

export const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
export const businessAddressTypes = ["business", "registered"];
export const businessContactTypes = ["general", "support"];
export const euMemberStates = new Set(
  "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE".split(
    " ",
  ),
);
export const validEmail = (value: string | null | undefined) =>
  z.email().safeParse(value).success;
export const day = (value: Date | null) =>
  value ? value.toISOString().slice(0, 10) : null;
export function requireRow<T>(value: T | null | undefined): T {
  if (!value) throw new DomainError("NOT_FOUND", 404);
  return value;
}

export function settingsOf(
  row: Prisma.InventoryProductSafetyGetPayload<object> | null,
): SafetySettings {
  return safetySettings.parse({
    model: row?.model ?? null,
    responsible: row?.partnerId
      ? {
          partnerId: row.partnerId,
          addressId: row.addressId,
          contactId: row.contactId,
          role: row.responsibleRole,
          reason: row.responsibleReason,
          validFrom: day(row.responsibleFrom),
          validUntil: day(row.responsibleUntil),
        }
      : null,
    warningApplicability: {
      state: row?.warningState ?? "unknown",
      reason: row?.warningReason ?? null,
    },
    ce: {
      state: row?.ceState ?? "unknown",
      reason: row?.ceReason ?? null,
      marking: row?.ceMarking ?? null,
    },
  });
}

export function warningView(
  row: Prisma.InventorySafetyWarningRevisionGetPayload<object>,
): SafetyArticle["warnings"][number] {
  return {
    id: row.id,
    articleId: row.articleId,
    language: row.language,
    revision: row.revision,
    status: row.status as "draft" | "ready",
    sourceRevisionId: row.sourceRevisionId,
    source: row.source,
    body: row.body === null ? null : richContent.parse(row.body),
    recordedAt: row.recordedAt.toISOString(),
    recordedBy: row.recordedBy,
  };
}

export async function safetyProfiles(tx: DbTx, scope: Scope) {
  const rows = await tx.inventorySafetyProfile.findMany({
    where: tenant(scope),
    orderBy: [{ key: "asc" }, { version: "desc" }],
  });
  const latest = new Map<string, z.infer<typeof safetyProfile>>();
  for (const {
    recordedBy: _,
    recordedAt: _time,
    workspaceId: _workspace,
    projectId: _project,
    ...row
  } of rows) {
    if (!latest.has(row.key)) latest.set(row.key, safetyProfile.parse(row));
  }
  return { items: [...latest.values()] };
}

async function partyDetails(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  selection?: { addressId: string; contactId: string },
) {
  const where = tenant(scope);
  const inventoryParty = { ...where, partnerId, audience: "inventory" };
  const [partner, address, contact] = await Promise.all([
    tx.financeCounterparty.findFirst({
      where: { ...where, id: partnerId },
      select: { name: true, version: true },
    }),
    tx.businessPartnerAddress.findFirst({
      where: {
        ...inventoryParty,
        kind: { in: businessAddressTypes },
        ...(selection ? { id: selection.addressId } : {}),
      },
      orderBy: [{ kind: "asc" }, { id: "asc" }],
      select: {
        id: true,
        street: true,
        houseNumber: true,
        postalCode: true,
        city: true,
        countryCode: true,
      },
    }),
    tx.businessPartnerContact.findFirst({
      where: {
        ...inventoryParty,
        kind: { in: businessContactTypes },
        email: { not: null },
        ...(selection ? { id: selection.contactId } : {}),
      },
      orderBy: [{ preferred: "desc" }, { id: "asc" }],
      select: { id: true, email: true },
    }),
  ]);
  if (!partner) return null;
  return {
    revision: {
      partnerVersion: partner.version,
      addressId: address?.id ?? null,
      contactId: contact?.id ?? null,
    },
    party: {
      name: partner.name,
      street: address?.street ?? null,
      houseNumber: address?.houseNumber ?? null,
      postalCode: address?.postalCode ?? null,
      city: address?.city ?? null,
      countryCode: address?.countryCode ?? null,
      email: contact?.email ?? null,
    },
  };
}

export async function validateDesignation(
  tx: DbTx,
  scope: Scope,
  designation: NonNullable<SafetySettings["responsible"]>,
) {
  const result = await partyDetails(
    tx,
    scope,
    designation.partnerId,
    designation,
  );
  if (!result?.revision.addressId || !result.revision.contactId)
    throw new DomainError("NOT_FOUND", 404);
  if (
    !result.party.countryCode ||
    !euMemberStates.has(result.party.countryCode) ||
    !validEmail(result.party.email)
  )
    throw new DomainError("SAFETY_RESPONSIBLE_CONTACT_INVALID", 422);
}

export async function safetyIdentityFor(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  language: string,
  defaultLanguage: string,
  model: string | null,
) {
  const where = tenant(scope);
  const article = requireRow(
    await tx.inventoryArticle.findFirst({
      where: { ...where, id: articleId },
      select: {
        id: true,
        name: true,
        version: true,
        sku: true,
        ean: true,
        articleType: true,
        manufacturerPartNumber: true,
      },
    }),
  );
  const [variant, names, media, master] = await Promise.all([
    tx.inventoryVariant.findFirst({
      where: { ...where, articleId },
      select: { groupId: true, optionIds: true },
    }),
    offerArticleTextDefaults(tx, scope, [{ articleId }], language),
    tx.$queryRaw<
      { mainImage: { assignmentId: string; versionId: string } | null }[]
    >`
      SELECT media_status."mainImage" FROM "InventoryArticle" article ${articleMediaSummaryJoin(language, defaultLanguage)}
      WHERE (article."workspaceId",article."projectId",article.id) = (${scope.workspaceId}::uuid,${scope.projectId}::uuid,${articleId}::uuid)
    `,
    effectiveVariantMaster(tx, scope, article),
  ]);
  const options = variant
    ? await tx.inventoryAttributeOption.findMany({
        where: { ...where, id: { in: variant.optionIds } },
        select: { id: true, name: true },
        orderBy: { id: "asc" },
      })
    : [];
  const chosen = media[0]?.mainImage;
  const image = chosen
    ? {
        assignmentId: chosen.assignmentId,
        versionId: chosen.versionId,
        releaseId: await releasedId(
          tx,
          scope,
          chosen.assignmentId,
          chosen.versionId,
        ),
      }
    : null;
  return {
    version: article.version,
    manufacturerId: master.manufacturerId,
    identity: {
      articleId,
      name: names.lines[0]!.articleName,
      sku: article.sku,
      gtin: article.ean,
      mpn: article.manufacturerPartNumber,
      model,
      articleType: article.articleType,
      image,
      variant: variant
        ? {
            groupId: variant.groupId,
            options: options.map(({ id, name }) => ({
              optionId: id,
              label: name,
            })),
          }
        : null,
    },
  };
}

export async function releasedId(
  tx: DbTx,
  scope: Scope,
  assignmentId: string,
  versionId: string,
) {
  const release = await tx.inventoryMediaRelease.findFirst({
    where: {
      ...tenant(scope),
      assignmentId,
      versionId,
      revokedAt: null,
      scope: "public",
    },
    select: { id: true },
    orderBy: { releasedAt: "desc" },
  });
  if (!release) return null;
  try {
    await resolveReleasedMedia(tx, scope, release.id);
    return release.id;
  } catch (error) {
    if (error instanceof DomainError && error.status === 404) return null;
    throw error;
  }
}

export async function declarationsFor(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  includeArchived = false,
) {
  const where = tenant(scope);
  const grants = await tx.inventoryProductDeclarationArticle.findMany({
    where: { ...where, articleId },
    select: { declarationId: true },
  });
  const declarations = await tx.inventoryProductDeclaration.findMany({
    where: {
      ...where,
      ...(includeArchived ? {} : { archivedAt: null }),
      OR: [
        { ownerArticleId: articleId },
        { id: { in: grants.map(({ declarationId }) => declarationId) } },
      ],
    },
    orderBy: [{ recordedAt: "desc" }, { id: "asc" }],
  });
  const [coverages, versions, assignments] = await Promise.all([
    tx.inventoryProductDeclarationArticle.findMany({
      where: {
        ...where,
        declarationId: { in: declarations.map(({ id }) => id) },
      },
      orderBy: { articleId: "asc" },
    }),
    tx.inventoryMediaVersion.findMany({
      where: {
        ...where,
        id: { in: declarations.map(({ fileVersionId }) => fileVersionId) },
      },
    }),
    tx.inventoryMediaAssignment.findMany({
      where: {
        ...where,
        id: { in: declarations.map(({ assignmentId }) => assignmentId) },
      },
    }),
  ]);
  const files = await tx.file.findMany({
    where: {
      ...where,
      id: { in: versions.flatMap((v) => (v.fileId ? [v.fileId] : [])) },
      deletedAt: null,
      mime: "application/pdf",
    },
    select: { id: true, sha256: true },
  });
  const fileById = new Map(files.map((file) => [file.id, file]));
  const versionById = new Map(versions.map((value) => [value.id, value]));
  const assignmentById = new Map(assignments.map((value) => [value.id, value]));
  return Promise.all(
    declarations.map(async (d) => {
      const v = requireRow(versionById.get(d.fileVersionId));
      const a = assignmentById.get(d.assignmentId);
      const file = v.fileId ? fileById.get(v.fileId) : undefined;
      return {
        id: d.id,
        ownerArticleId: d.ownerArticleId,
        assignmentId: d.assignmentId,
        fileVersionId: d.fileVersionId,
        reference: d.reference,
        coverage: coverages
          .filter(({ declarationId }) => declarationId === d.id)
          .map(({ articleId: covered }) => covered),
        reviewOn: day(d.reviewOn),
        archivedAt: d.archivedAt?.toISOString() ?? null,
        title: v.title,
        issuer: v.issuer,
        language: v.language,
        issuedOn: day(v.issuedOn),
        validFrom: day(v.validFrom),
        validUntil: day(v.validUntil),
        versionLabel: v.label,
        releaseId: d.archivedAt
          ? null
          : await releasedId(tx, scope, d.assignmentId, d.fileVersionId),
        usable: Boolean(a && !a.detachedAt && file && !v.generated),
        fileHash: file?.sha256 ?? null,
        assignmentVersion: a?.version ?? null,
        recordedAt: d.recordedAt.toISOString(),
        recordedBy: d.recordedBy,
        archivedBy: d.archivedBy,
      };
    }),
  );
}

export async function safetySource(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  language: string,
  defaultLanguage: string,
) {
  const where = tenant(scope);
  const [row, warnings, declarations] = await Promise.all([
    tx.inventoryProductSafety.findFirst({ where: { ...where, articleId } }),
    tx.inventorySafetyWarningRevision.findMany({
      where: { ...where, articleId },
      orderBy: [{ language: "asc" }, { revision: "desc" }],
    }),
    declarationsFor(tx, scope, articleId),
  ]);
  const settings = settingsOf(row);
  const details = await safetyIdentityFor(
    tx,
    scope,
    articleId,
    language,
    defaultLanguage,
    settings.model,
  );
  const maker = details.manufacturerId
    ? await tx.inventoryManufacturer.findFirst({
        where: { ...where, id: details.manufacturerId },
        select: { id: true, partnerId: true, version: true, active: true },
      })
    : null;
  const [manufacturer, designated] = await Promise.all([
    maker ? partyDetails(tx, scope, maker.partnerId) : null,
    settings.responsible
      ? partyDetails(
          tx,
          scope,
          settings.responsible.partnerId,
          settings.responsible,
        )
      : null,
  ]);
  return {
    ...details,
    row,
    settings,
    maker,
    manufacturer,
    designated,
    warnings,
    declarations,
  };
}
