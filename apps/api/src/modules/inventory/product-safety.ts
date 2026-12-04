import type { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { isErpCountryCode } from "../../../../../packages/module-contracts/src/countries.ts";
import {
  canonicalizeContentDocument,
  richContent,
} from "../../../../../packages/schemas/src/inventory-content.ts";
import {
  safetySettings,
  safetyProfile,
  type SafetyArticle,
  type safetyProfileEdit,
  type safetySettingsEdit,
  type safetyWarningEdit,
  type safetyDeclarationEdit,
} from "../../../../../packages/schemas/src/inventory-safety.ts";
import {
  ids,
  json,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import { audit, DomainError } from "../../shared.ts";
import {
  contentLanguages,
  requireContentLanguage,
} from "./localized-content.ts";
import {
  businessAddressTypes,
  businessContactTypes,
  euMemberStates,
  validEmail,
  requireRow,
  warningView,
  declarationsFor,
  releasedId,
  safetyProfiles,
  safetySource,
  tenant,
  validateDesignation,
} from "./product-safety-data.ts";

const date = (value: string | null) => (value ? new Date(value) : null);

async function changeArticleVersion(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  version: number,
) {
  const where = { ...tenant(scope), id: articleId };
  if (!(await tx.inventoryArticle.findFirst({ where, select: { id: true } })))
    throw new DomainError("NOT_FOUND", 404);
  const { count } = await tx.inventoryArticle.updateMany({
    where: { ...where, version },
    data: { version: { increment: 1 } },
  });
  if (!count) throw new DomainError("ARTICLE_VERSION_CONFLICT", 409);
}

async function declarationMedia(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  groupId: string | null,
) {
  const where = tenant(scope);
  const assignments = await tx.inventoryMediaAssignment.findMany({
    where: {
      ...where,
      kind: "document",
      detachedAt: null,
      OR: [
        { ownerKind: "articles", articleId },
        ...(groupId
          ? [{ ownerKind: "variant-groups", variantGroupId: groupId }]
          : []),
      ],
    },
    select: { id: true, assetId: true, ownerKind: true, ownerId: true },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
  });
  const versions = await tx.inventoryMediaVersion.findMany({
    where: {
      ...where,
      assetId: { in: assignments.map(({ assetId }) => assetId) },
      fileId: { not: null },
      generated: false,
    },
    orderBy: { number: "desc" },
  });
  const files = await tx.file.findMany({
    where: {
      ...where,
      id: { in: versions.map((v) => v.fileId!) },
      deletedAt: null,
      mime: "application/pdf",
    },
    select: { id: true },
  });
  const active = new Set(files.map(({ id }) => id));
  return Promise.all(
    assignments.flatMap((a) =>
      versions
        .filter((v) => v.assetId === a.assetId && active.has(v.fileId!))
        .map(async (v) => ({
          assignmentId: a.id,
          fileVersionId: v.id,
          versionLabel: v.label,
          title: v.title,
          issuer: v.issuer,
          language: v.language,
          ownerKind: a.ownerKind as "articles" | "variant-groups",
          ownerId: a.ownerId!,
          releaseId: await releasedId(tx, scope, a.id, v.id),
        })),
    ),
  );
}

export async function readProductSafety(
  tx: DbTx,
  scope: Scope,
  articleId: string,
): Promise<SafetyArticle> {
  const where = tenant(scope);
  const config = await contentLanguages(tx, scope);
  const base = await safetySource(
    tx,
    scope,
    articleId,
    config.defaultLanguage,
    config.defaultLanguage,
  );
  const groupId = base.identity.variant?.groupId ?? null;
  const members = groupId
    ? await tx.inventoryVariant.findMany({
        where: { ...where, groupId, articleId: { not: articleId } },
        select: { articleId: true },
      })
    : [];
  const [media, declarations, { items: profiles }, warningSources, history] =
    await Promise.all([
      declarationMedia(tx, scope, articleId, groupId),
      declarationsFor(tx, scope, articleId, true),
      safetyProfiles(tx, scope),
      tx.inventorySafetyWarningRevision.findMany({
        where: {
          ...where,
          articleId: { in: members.map(({ articleId: id }) => id) },
          status: "ready",
          body: { not: Prisma.DbNull },
        },
        orderBy: [{ language: "asc" }, { recordedAt: "desc" }, { id: "asc" }],
        take: 100,
      }),
      tx.inventoryProductSafetyRevision.findMany({
        where: { ...where, articleId },
        orderBy: { articleVersion: "desc" },
      }),
    ]);
  return {
    articleId,
    version: base.version,
    groupId,
    identity: base.identity,
    manufacturer:
      base.maker && base.manufacturer
        ? { id: base.maker.id, party: base.manufacturer.party }
        : null,
    resolvedResponsible: base.designated?.party ?? null,
    settings: base.settings,
    updatedAt: base.row?.updatedAt.toISOString() ?? null,
    updatedBy: base.row?.updatedBy ?? null,
    settingsHistory: history.map(
      ({ id, articleVersion, settings, recordedBy, recordedAt }) => ({
        id,
        articleVersion,
        settings: safetySettings.parse(settings),
        recordedBy,
        recordedAt: recordedAt.toISOString(),
      }),
    ),
    warnings: base.warnings.map(warningView),
    warningSources: warningSources.map(warningView),
    declarations: declarations.map(
      ({
        usable: _,
        fileHash: _hash,
        assignmentVersion: _av,
        recordedAt: _created,
        recordedBy: _actor,
        archivedBy: _archiveActor,
        ...rest
      }) => rest,
    ),
    media,
    profiles,
    languages: config.languages,
    defaultLanguage: config.defaultLanguage,
  };
}

export async function writeProductSafety(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  input: z.infer<typeof safetySettingsEdit>,
) {
  const { version, responsible, ce, model, warningApplicability } = input;
  if (responsible) await validateDesignation(tx, scope, responsible);
  await changeArticleVersion(tx, scope, articleId, version);
  const updatedAt = new Date();
  const fields = {
    model,
    partnerId: responsible?.partnerId ?? null,
    addressId: responsible?.addressId ?? null,
    contactId: responsible?.contactId ?? null,
    responsibleRole: responsible?.role ?? null,
    responsibleReason: responsible?.reason ?? null,
    responsibleFrom: date(responsible?.validFrom ?? null),
    responsibleUntil: date(responsible?.validUntil ?? null),
    warningState: warningApplicability.state,
    warningReason: warningApplicability.reason,
    ceState: ce.state,
    ceReason: ce.reason,
    ceMarking: ce.marking,
    updatedAt,
    updatedBy: scope.userId,
  };
  await tx.inventoryProductSafety.upsert({
    where: { projectId_articleId: { projectId: scope.projectId, articleId } },
    create: { ...tenant(scope), articleId, ...fields },
    update: fields,
  });
  await tx.inventoryProductSafetyRevision.create({
    data: {
      ...ids(scope),
      articleId,
      articleVersion: version + 1,
      settings: json({ model, responsible, warningApplicability, ce }),
      recordedAt: updatedAt,
      recordedBy: scope.userId,
    },
  });
  await audit(tx, scope, "inventory.product_safety.updated", articleId, {
    version: version + 1,
    ceState: ce.state,
    warningState: warningApplicability.state,
  });
  return readProductSafety(tx, scope, articleId);
}

export async function saveSafetyWarning(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  input: z.infer<typeof safetyWarningEdit>,
) {
  const where = tenant(scope);
  requireContentLanguage(await contentLanguages(tx, scope), input.language);
  await changeArticleVersion(tx, scope, articleId, input.version);
  let body = input.body;
  if (input.sourceRevisionId) {
    const source = requireRow(
      await tx.inventorySafetyWarningRevision.findFirst({
        where: {
          ...where,
          id: input.sourceRevisionId,
          language: input.language,
          status: "ready",
        },
      }),
    );
    const [origin, recipient] = await Promise.all([
      tx.inventoryVariant.findFirst({
        where: { ...where, articleId: source.articleId },
        select: { groupId: true },
      }),
      tx.inventoryVariant.findFirst({
        where: { ...where, articleId },
        select: { groupId: true },
      }),
    ]);
    if (
      !origin ||
      origin.groupId !== recipient?.groupId ||
      source.articleId === articleId ||
      source.body === null
    )
      throw new DomainError("SAFETY_WARNING_SOURCE_INVALID", 422);
    if (body === null) body = richContent.parse(source.body);
  }
  const old = await tx.inventorySafetyWarningRevision.findFirst({
    where: { ...where, articleId, language: input.language },
    orderBy: { revision: "desc" },
    select: { revision: true },
  });
  const row = await tx.inventorySafetyWarningRevision.create({
    data: {
      ...ids(scope),
      articleId,
      language: input.language,
      status: input.status,
      body:
        body === null ? Prisma.DbNull : json(canonicalizeContentDocument(body)),
      revision: (old?.revision ?? 0) + 1,
      sourceRevisionId: input.sourceRevisionId ?? null,
      source: input.source ?? null,
      recordedBy: scope.userId,
    },
  });
  await audit(tx, scope, "inventory.safety_warning.versioned", articleId, {
    revisionId: row.id,
    language: row.language,
    status: row.status,
  });
  return readProductSafety(tx, scope, articleId);
}

export async function addSafetyDeclaration(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  input: z.infer<typeof safetyDeclarationEdit>,
) {
  const where = tenant(scope);
  const coverage = [...new Set(input.coverage)];
  if (
    !coverage.includes(articleId) ||
    coverage.length !== input.coverage.length
  )
    throw new DomainError("SAFETY_COVERAGE_INVALID", 422);
  if (
    (await tx.inventoryArticle.count({
      where: { ...where, id: { in: coverage } },
    })) !== coverage.length
  )
    throw new DomainError("NOT_FOUND", 404);
  const group = await tx.inventoryVariant.findFirst({
    where: { ...where, articleId },
    select: { groupId: true },
  });
  const assignment = requireRow(
    await tx.inventoryMediaAssignment.findFirst({
      where: {
        ...where,
        id: input.assignmentId,
        kind: "document",
        detachedAt: null,
        OR: [
          { ownerKind: "articles", articleId },
          ...(group
            ? [{ ownerKind: "variant-groups", variantGroupId: group.groupId }]
            : []),
        ],
      },
      select: { id: true, assetId: true },
    }),
  );
  const fileVersion = requireRow(
    await tx.inventoryMediaVersion.findFirst({
      where: {
        ...where,
        id: input.fileVersionId,
        assetId: assignment.assetId,
        generated: false,
        fileId: { not: null },
      },
      select: { fileId: true },
    }),
  );
  requireRow(
    await tx.file.findFirst({
      where: {
        ...where,
        id: fileVersion.fileId!,
        deletedAt: null,
        mime: "application/pdf",
      },
      select: { id: true },
    }),
  );
  if (
    await tx.inventoryProductDeclaration.findFirst({
      where: {
        ...where,
        ownerArticleId: articleId,
        assignmentId: input.assignmentId,
        fileVersionId: input.fileVersionId,
        archivedAt: null,
      },
      select: { id: true },
    })
  )
    throw new DomainError("SAFETY_DECLARATION_DUPLICATE", 409);
  await changeArticleVersion(tx, scope, articleId, input.version);
  const declaration = await tx.inventoryProductDeclaration.create({
    data: {
      ...ids(scope),
      ownerArticleId: articleId,
      assignmentId: input.assignmentId,
      assetId: assignment.assetId,
      fileVersionId: input.fileVersionId,
      reviewOn: date(input.reviewOn),
      reference: input.reference,
      recordedBy: scope.userId,
    },
  });
  await tx.inventoryProductDeclarationArticle.createMany({
    data: coverage.map((covered) => ({
      ...where,
      articleId: covered,
      declarationId: declaration.id,
    })),
  });
  await audit(tx, scope, "inventory.safety_declaration.attached", articleId, {
    declarationId: declaration.id,
    fileVersionId: input.fileVersionId,
    coverageCount: coverage.length,
  });
  return readProductSafety(tx, scope, articleId);
}

export async function archiveSafetyDeclaration(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  declarationId: string,
  version: number,
) {
  await changeArticleVersion(tx, scope, articleId, version);
  const { count } = await tx.inventoryProductDeclaration.updateMany({
    where: {
      ...tenant(scope),
      id: declarationId,
      ownerArticleId: articleId,
      archivedAt: null,
    },
    data: { archivedAt: new Date(), archivedBy: scope.userId },
  });
  if (!count) throw new DomainError("NOT_FOUND", 404);
  await audit(tx, scope, "inventory.safety_declaration.archived", articleId, {
    declarationId,
  });
  return readProductSafety(tx, scope, articleId);
}

export async function createSafetyProfile(
  tx: DbTx,
  scope: Scope,
  input: z.infer<typeof safetyProfileEdit>,
) {
  const { baseVersion, ...profile } = input;
  if (!isErpCountryCode(profile.market))
    throw new DomainError("SAFETY_MARKET_INVALID", 422);
  if (
    (profile.requireModel || profile.requireGtin) &&
    !profile.rules.includes("identity")
  )
    throw new DomainError("SAFETY_PROFILE_RULE_DEPENDENCY", 422);
  if (profile.warningLanguages.length && !profile.rules.includes("warning"))
    throw new DomainError("SAFETY_PROFILE_RULE_DEPENDENCY", 422);
  const current = await tx.inventorySafetyProfile.findFirst({
    where: { ...tenant(scope), key: input.key },
    orderBy: { version: "desc" },
    select: { version: true },
  });
  if ((current?.version ?? null) !== baseVersion)
    throw new DomainError("SAFETY_PROFILE_VERSION_CONFLICT", 409);
  const row = await tx.inventorySafetyProfile.create({
    data: {
      ...ids(scope),
      ...profile,
      version: (current?.version ?? 0) + 1,
      recordedBy: scope.userId,
    },
  });
  await audit(tx, scope, "inventory.safety_profile.versioned", row.id, {
    key: row.key,
    version: row.version,
  });
  const {
    workspaceId: _,
    projectId: _project,
    recordedAt: _time,
    recordedBy: _actor,
    ...value
  } = row;
  return safetyProfile.parse(value);
}

export async function searchSafetyParties(tx: DbTx, scope: Scope, q: string) {
  const where = tenant(scope);
  const parties = await tx.financeCounterparty.findMany({
    where: {
      ...where,
      ...(q ? { name: { contains: q, mode: "insensitive" } } : {}),
    },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    take: 30,
    select: { id: true, name: true },
  });
  const partnerId = { in: parties.map(({ id }) => id) };
  const [addresses, contacts] = await Promise.all([
    tx.businessPartnerAddress.findMany({
      where: {
        ...where,
        partnerId,
        audience: "inventory",
        kind: { in: businessAddressTypes },
        countryCode: { in: [...euMemberStates] },
      },
      orderBy: [{ kind: "asc" }, { id: "asc" }],
      select: {
        id: true,
        partnerId: true,
        street: true,
        houseNumber: true,
        postalCode: true,
        city: true,
        countryCode: true,
      },
    }),
    tx.businessPartnerContact.findMany({
      where: {
        ...where,
        partnerId,
        audience: "inventory",
        kind: { in: businessContactTypes },
        email: { not: null },
      },
      orderBy: [{ preferred: "desc" }, { id: "asc" }],
      select: {
        id: true,
        partnerId: true,
        name: true,
        email: true,
        kind: true,
      },
    }),
  ]);
  return {
    items: parties.map((party) => ({
      ...party,
      addresses: addresses
        .filter((row) => row.partnerId === party.id)
        .map(({ partnerId: _, ...rest }) => rest),
      contacts: contacts
        .filter((row) => row.partnerId === party.id && validEmail(row.email))
        .map(({ partnerId: _, ...rest }) => rest),
    })),
  };
}
