import { createHash, createHmac } from "node:crypto";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import {
  technicalUnit,
  type AttributeValue,
  type AttributeTranslations,
} from "../../../../../packages/module-contracts/src/item-attributes.ts";
import {
  resolveLocalizedField,
  resolveVariantContentField,
} from "../../../../../packages/schemas/src/inventory-content.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { assertTechnicalPdfLanguage } from "../../platform/documents/technical-pdf.ts";
import {
  readFile,
  storeFileWithReference,
} from "../../platform/files/files.ts";
import { readCompanyDisplayName } from "../../platform/management/company-data.ts";
import { constantEqual, DomainError, hash } from "../../shared.ts";
import { effectiveArticleAttributes } from "./article-attributes.ts";
import { readArticleMakerLinks } from "./article-manufacturer.ts";
import type { DatasheetInput, DatasheetSnapshot } from "./datasheet-schemas.ts";
import {
  datasheetLabels,
  documentRoleLabel,
  renderDatasheet,
  templateLanguage,
} from "./datasheet-template.ts";
import { requireModule } from "./gate.ts";
import {
  contentLanguages,
  requireContentLanguage,
} from "./localized-content.ts";
import { mediaImageRendition } from "./media-formats.ts";
import { assessProductSafety } from "./product-safety-check.ts";
import {
  articleEffectiveCategories,
  effectiveVariantMaster,
} from "./variant-effective.ts";
import { resolveVariantMedia } from "./variant-media.ts";
import {
  addStoredMediaVersion,
  attachStoredMedia,
  listMedia,
  resolveReleasedMedia,
  type MediaAssignmentView,
  type MediaOwner,
} from "./media.ts";

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const ownerFor = (id: string): MediaOwner => ({ kind: "articles", id });
type EffectiveAttribute = Awaited<
  ReturnType<typeof effectiveArticleAttributes>
>["items"][number];
type Artifact = {
  snapshot: DatasheetSnapshot;
  imageFileId?: string;
  logoFileId?: string;
  publicEligible: boolean;
};
const stale = () => new DomainError("DATASHEET_PREVIEW_STALE", 409);

function requireRegulatedSafety(snapshot: DatasheetSnapshot) {
  if (
    snapshot.safety?.mode === "regulated" &&
    snapshot.safety.assessment.status !== "complete"
  )
    throw new DomainError("DATASHEET_PRODUCT_SAFETY_INCOMPLETE", 422);
}

function nameOf(
  source: { name: string; translations: AttributeTranslations },
  language: string,
  fallback: string,
) {
  const rows = Object.entries(source.translations).map(([locale, fields]) => ({
    locale,
    fields,
  }));
  return (
    resolveLocalizedField(
      rows,
      "name",
      language.toLowerCase(),
      fallback.toLowerCase(),
      source.name,
    ).value ?? source.name
  );
}

function attributeValue(
  value: AttributeValue,
  definition: EffectiveAttribute["definition"],
  language: string,
  fallback: string,
) {
  // Preserve the stored decimal precision rather than converting to JS Number.
  const decimal =
    new Intl.NumberFormat(language)
      .formatToParts(0.1)
      .find(({ type }) => type === "decimal")?.value ?? ".";
  switch (value.kind) {
    case "text":
    case "multiline": {
      const rows = Object.entries(value.translations ?? {}).map(
        ([locale, text]) => ({ locale, fields: { text } }),
      );
      return (
        resolveLocalizedField(
          rows,
          "text",
          language.toLowerCase(),
          fallback.toLowerCase(),
          value.text,
        ).value ?? value.text
      );
    }
    case "boolean":
      return datasheetLabels(language)[value.boolean ? "yes" : "no"];
    case "integer":
    case "decimal":
      return value.number.replace(".", decimal);
    case "measurement":
      return `${value.number.replace(".", decimal)} ${technicalUnit(value.unitCode)?.symbol ?? value.unitCode}`;
    case "single":
    case "multi":
      return value.optionIds
        .flatMap((id) => {
          const option = definition.options.find(
            (item) => item.id === id && item.active,
          );
          return option ? [nameOf(option, language, fallback)] : [];
        })
        .join(", ");
  }
}

function activeTechnicalFields(
  items: EffectiveAttribute[],
  language: string,
  fallback: string,
) {
  const fields = [];
  for (const {
    definition,
    group,
    value,
    valueVersion,
    origin,
    sourceGroupVersion,
    conflict,
    issue,
  } of items) {
    if (
      !definition.active ||
      !group.active ||
      conflict ||
      issue ||
      !value ||
      !valueVersion ||
      !["fixed", "own", "group"].includes(origin)
    )
      continue;
    const rendered = attributeValue(value, definition, language, fallback);
    if (!rendered.trim()) continue;
    fields.push({
      id: definition.id,
      groupId: group.id,
      group: nameOf(group, language, fallback),
      label: nameOf(definition, language, fallback),
      value: rendered,
      valueVersion,
      definitionVersion: definition.version,
      origin: origin as "fixed" | "own" | "group",
      sourceGroupVersion: origin === "group" ? sourceGroupVersion : null,
    });
  }
  return fields;
}

function localizedMediaText(
  item: MediaAssignmentView,
  field: "alt" | "title",
  language: string,
  fallback: string,
) {
  const rows = item.metadata.map(({ locale, decorative, alt, title }) => ({
    locale,
    fields: { alt: decorative ? "" : alt, title },
  }));
  return resolveLocalizedField(rows, field, language, fallback).value ?? null;
}

async function documentNumber(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  items: MediaAssignmentView[],
  input: DatasheetInput,
) {
  if (!input.assignmentId) return 1;
  const item = items.find(({ id }) => id === input.assignmentId);
  if (
    !item ||
    item.kind !== "document" ||
    item.role !== "datasheet" ||
    !item.currentVersion.generated
  )
    throw new DomainError("NOT_FOUND", 404);
  if (item.version !== input.version) throw stale();
  const current = await tx.inventoryMediaVersion.findFirst({
    where: {
      ...tenant(scope),
      id: item.currentVersion.id,
      snapshot: { path: ["articleId"], equals: articleId },
    },
    select: { id: true },
  });
  if (!current) throw new DomainError("NOT_FOUND", 404);
  const numbers = await tx.inventoryMediaVersion.aggregate({
    where: { ...tenant(scope), assetId: item.assetId },
    _max: { number: true },
  });
  return (numbers._max.number ?? 0) + 1;
}

type MediaForSheet = {
  original: MediaAssignmentView;
  source: "child" | "option" | "group";
  ownerId: string;
  main: boolean;
  definitionId?: string | null;
  optionId?: string | null;
};

async function approvedSources(
  tx: DbTx,
  scope: Scope,
  items: MediaForSheet[],
  input: DatasheetInput,
  fallback: string,
) {
  const documents: DatasheetSnapshot["documents"] = [];
  const logos = [];
  let main;
  for (const {
    original: item,
    source,
    ownerId,
    main: effectiveMain,
    definitionId,
    optionId,
  } of items) {
    if (
      !item.release ||
      item.visibility !== "external" ||
      (item.kind !== "document" &&
        !(item.kind === "image" && (effectiveMain || item.role === "logo")))
    )
      continue;
    const version = await resolveReleasedMedia(
      tx,
      scope,
      item.release.id,
    ).catch((error: unknown) => {
      if (error instanceof DomainError && error.status === 404) return null;
      throw error;
    });
    if (!version?.file || version.id !== item.release.versionId) continue;
    const reference = {
      assignmentId: item.id,
      versionId: version.id,
      sha256: version.file.sha256,
      ownerId,
      source,
      releaseId: item.release.id,
      ...(definitionId ? { definitionId } : {}),
      ...(optionId ? { optionId } : {}),
    };
    if (item.kind === "image") {
      const candidate = {
        display: {
          ...reference,
          alt: localizedMediaText(item, "alt", input.language, fallback),
        },
        fileId: version.file.id,
      };
      if (effectiveMain) main = candidate;
      if (item.role === "logo")
        logos.push({
          ...candidate,
          id: item.id,
          label:
            localizedMediaText(item, "title", input.language, fallback) ||
            version.title ||
            datasheetLabels(input.language).issuerLogo,
        });
    } else if (
      !version.generated &&
      (version.language === null ||
        [input.language, fallback].includes(version.language))
    ) {
      documents.push({
        ...reference,
        role: item.role,
        language: version.language,
        title:
          version.title ||
          localizedMediaText(item, "title", input.language, fallback) ||
          documentRoleLabel(item.role, input.language),
        versionLabel: version.label,
      });
    }
  }
  const logo = logos.find(({ id }) => id === input.companyLogoAssignmentId);
  if (input.companyLogoAssignmentId && !logo)
    throw new DomainError("DATASHEET_LOGO_UNAVAILABLE", 404);
  const publicEligible =
    (!main || main.display.source === "child") &&
    (!logo || logo.display.source === "child") &&
    documents.every(({ source }) => source === "child");
  return { documents, logos, main, logo, publicEligible };
}

async function collect(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  input: DatasheetInput,
  generatedAt: string,
) {
  await requireModule(tx, scope);
  const base = tenant(scope);
  const where = { ...base, articleId };
  const article = await tx.inventoryArticle.findFirst({
    where: { ...base, id: articleId },
    select: {
      id: true,
      sku: true,
      name: true,
      unit: true,
      version: true,
      ean: true,
      canonicalNameLanguage: true,
      manufacturerId: true,
      brandId: true,
      manufacturerPartNumber: true,
    },
  });
  if (!article) throw new DomainError("NOT_FOUND", 404);
  const { language } = input;
  const config = await contentLanguages(tx, scope);
  requireContentLanguage(config, language);
  assertTechnicalPdfLanguage(language);
  const fallback = config.defaultLanguage;
  const locales = [...new Set([language, fallback])];
  const [values, categories, master, gtin, project, companyName, media] =
    await Promise.all([
      tx.inventoryArticleContent.findMany({
        where: { ...where, locale: { in: locales } },
        select: {
          locale: true,
          name: true,
          shortDescription: true,
          technicalDescription: true,
        },
      }),
      articleEffectiveCategories(tx, scope, articleId),
      effectiveVariantMaster(tx, scope, article),
      tx.inventoryArticleIdentifier.findFirst({
        where: {
          ...where,
          unitCode: null,
          kind: { in: ["gtin", "ean", "upc"] },
        },
        select: { value: true },
        orderBy: [{ kind: "asc" }, { value: "asc" }],
      }),
      tx.project.findFirstOrThrow({
        where: { workspaceId: scope.workspaceId, id: scope.projectId },
        select: { name: true },
      }),
      readCompanyDisplayName(tx, scope),
      listMedia(tx, scope, ownerFor(articleId)),
    ]);
  const groupId = master.groupId;
  const variant = groupId
    ? {
        groupId,
        ...(await (async () => {
          const [texts, effectiveMedia, originals] = await Promise.all([
            tx.inventoryVariantGroupContent.findMany({
              where: { ...base, groupId, locale: { in: locales } },
              select: {
                locale: true,
                version: true,
                name: true,
                shortDescription: true,
                technicalDescription: true,
              },
              orderBy: { locale: "asc" },
            }),
            resolveVariantMedia(tx, scope, articleId),
            listMedia(tx, scope, { kind: "variant-groups", id: groupId }),
          ]);
          const originalsById = new Map(
            [...media, ...originals].map((item) => [item.id, item]),
          );
          const effective: MediaForSheet[] = effectiveMedia.items.flatMap(
            (resolved) => {
              const original = originalsById.get(resolved.media.id);
              if (
                resolved.source !== "child" &&
                original?.release?.versionId !==
                  resolved.media.currentVersion.id
              )
                return [];
              return original
                ? [
                    {
                      original,
                      source: resolved.source,
                      main: resolved.effectiveMain,
                      ownerId:
                        resolved.source === "child" ? articleId : groupId,
                      definitionId: resolved.definitionId,
                      optionId: resolved.optionId,
                    },
                  ]
                : [];
            },
          );
          return { texts, effective, mediaRevision: effectiveMedia.version };
        })()),
      }
    : null;
  const eligible =
    variant?.effective ??
    media.map((item): MediaForSheet => ({
      original: item,
      source: "child",
      main: item.main,
      ownerId: articleId,
    }));
  const rows = values.map(({ locale, ...fields }) => ({ locale, fields }));
  if (article.canonicalNameLanguage) {
    const canonical = rows.find(
      ({ locale }) => locale === article.canonicalNameLanguage,
    );
    if (canonical) canonical.fields.name = article.name;
    else
      rows.push({
        locale: article.canonicalNameLanguage,
        fields: {
          name: article.name,
          shortDescription: null,
          technicalDescription: null,
        },
      });
  }
  const groupText =
    variant?.texts.map(({ locale, version: _version, ...fields }) => ({
      locale,
      fields,
    })) ?? [];
  const name = resolveVariantContentField(
    rows,
    groupText,
    "name",
    language,
    fallback,
  );
  const short = resolveVariantContentField(
    rows,
    groupText,
    "shortDescription",
    language,
    fallback,
  );
  const technical = resolveVariantContentField(
    rows,
    groupText,
    "technicalDescription",
    language,
    fallback,
  );
  const [attributes, approved, documentVersion, links, assessment] =
    await Promise.all([
      effectiveArticleAttributes(
        tx,
        scope,
        articleId,
        categories.categoryIds,
        categories.primaryCategoryId,
      ),
      approvedSources(tx, scope, eligible, input, fallback),
      documentNumber(tx, scope, articleId, media, input),
      readArticleMakerLinks(tx, scope, master),
      input.safety
        ? assessProductSafety(tx, scope, articleId, {
            channel: "datasheet",
            language,
            market: input.safety.market,
            profileId: input.safety.profileId,
          })
        : null,
    ]);
  // Every collect checks current sources. The recorded time is fixed by the
  // rendered preview so a matching check and matching bytes can be proved.
  const safety = assessment && { ...assessment, evaluatedAt: generatedAt };
  const expectedRelease = safety?.product?.identity.image?.releaseId;
  const includedRelease = approved.main?.display.releaseId;
  if (
    safety &&
    safety.status !== "not_checked" &&
    expectedRelease &&
    safety.profile?.rules.includes("released_image") &&
    includedRelease !== expectedRelease
  ) {
    safety.status = "incomplete";
    safety.revision = hash({
      assessment: safety.revision,
      includedRelease: includedRelease ?? null,
    });
    safety.issues = [
      ...safety.issues,
      {
        code: "DATASHEET_RELEASED_IMAGE_NOT_INCLUDED",
        articleId,
        field: "image",
      },
    ];
  }
  const options = activeTechnicalFields(attributes.items, language, fallback);
  const selectedIds = new Set(input.attributeIds);
  const selected = options.filter(({ id }) => selectedIds.has(id));
  if (selected.length !== selectedIds.size)
    throw new DomainError("DATASHEET_ATTRIBUTE_UNAVAILABLE", 422);
  const groups = new Map<string, DatasheetSnapshot["groups"][number]>();
  for (const { groupId, group, ...value } of selected) {
    const groupOfValue = groups.get(groupId);
    if (groupOfValue) groupOfValue.rows.push(value);
    else groups.set(groupId, { id: groupId, name: group, rows: [value] });
  }
  const snapshot: DatasheetSnapshot = {
    articleId,
    articleVersion: article.version,
    ...(variant
      ? {
          variant: {
            groupId: variant.groupId,
            groupVersion: attributes.variantGroupVersion!,
            mediaRevision: variant.mediaRevision,
            groupContentRevisions: variant.texts.map(({ locale, version }) => ({
              locale,
              version,
            })),
            textSources: {
              name: name.source === "missing" ? "canonical" : name.source,
              shortDescription: short.source,
              technicalDescription: technical.source,
            },
          },
        }
      : {}),
    language,
    template: input.template,
    templateLanguage: templateLanguage(language),
    generatedAt,
    createdBy: scope.userId,
    documentVersion,
    companyName: companyName ?? project.name,
    mainImage: approved.main?.display ?? null,
    companyLogo: approved.logo?.display ?? null,
    product: {
      name: name.value ?? article.name,
      sku: article.sku,
      unit: article.unit,
      manufacturer: links.manufacturer?.name ?? null,
      brand: links.brand?.name ?? null,
      manufacturerPartNumber: article.manufacturerPartNumber,
      gtin: gtin?.value ?? article.ean,
      shortDescription: short.value ?? null,
      technicalDescription: technical.value ?? null,
    },
    groups: [...groups.values()],
    documents: safety
      ? approved.documents.filter(({ role }) => role !== "conformity")
      : approved.documents,
    ...(input.safety && safety
      ? { safety: { mode: input.safety.mode, assessment: safety } }
      : {}),
  };
  return {
    snapshot,
    imageFileId: approved.main?.fileId,
    logoFileId: approved.logo?.fileId,
    publicEligible: !input.safety && approved.publicEligible,
    attributeOptions: options.map(({ groupId: _groupId, ...option }) => option),
    logoOptions: approved.logos.map(({ id, label }) => ({ id, label })),
  };
}

export async function datasheetSources(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  language: string,
  safety?: DatasheetInput["safety"],
) {
  const { snapshot, attributeOptions, logoOptions } = await collect(
    tx,
    scope,
    articleId,
    {
      language,
      template: "standard-v1",
      attributeIds: [],
      ...(safety ? { safety } : {}),
    },
    new Date().toISOString(),
  );
  return { snapshot, attributeOptions, logoOptions };
}

let activeRenders = 0;
async function render(scope: Scope, artifact: Artifact) {
  if (activeRenders >= 4) throw new DomainError("DATASHEET_RENDER_BUSY", 503);
  activeRenders++;
  const bitmap = async (
    id: string | undefined,
    expectedHash: string | undefined,
    maxSide: number,
  ) => {
    if (!id) return undefined;
    const { bytes, file } = await readFile(scope, id);
    if (file.sha256 !== expectedHash) throw stale();
    return mediaImageRendition(bytes, file.mime, { maxSide, format: "jpeg" });
  };
  try {
    const { snapshot } = artifact;
    const [image, logo] = await Promise.all([
      bitmap(artifact.imageFileId, snapshot.mainImage?.sha256, 1500),
      bitmap(artifact.logoFileId, snapshot.companyLogo?.sha256, 480),
    ]);
    return await renderDatasheet(snapshot, image, logo);
  } finally {
    activeRenders--;
  }
}

const sourceHash = (
  scope: Scope,
  input: DatasheetInput,
  snapshot: DatasheetSnapshot,
) =>
  hash({
    ...tenant(scope),
    assignmentId: input.assignmentId ?? null,
    version: input.version ?? null,
    snapshot,
  });

// A renderer or font upgrade can change the bytes even if all source values
// match. Tie the proof to both the source snapshot and the rendered artifact.
const previewProof = (source: string, pdf: Buffer) =>
  createHmac("sha256", Buffer.from(loadConfig().CREDENTIAL_KEY, "hex"))
    .update("orbit/inventory/datasheet-preview/v1\0")
    .update(source)
    .update(createHash("sha256").update(pdf).digest())
    .digest("hex");

export async function previewDatasheet(
  scope: Scope,
  articleId: string,
  input: DatasheetInput,
) {
  const generatedAt = new Date().toISOString();
  const artifact = await scoped(scope.workspaceId, scope.projectId, (tx) =>
    collect(tx, scope, articleId, input, generatedAt),
  );
  requireRegulatedSafety(artifact.snapshot);
  const source = sourceHash(scope, input, artifact.snapshot);
  const pdf = await render(scope, artifact);
  const current = await scoped(scope.workspaceId, scope.projectId, (tx) =>
    collect(tx, scope, articleId, input, generatedAt),
  );
  if (sourceHash(scope, input, current.snapshot) !== source) throw stale();
  return {
    snapshot: artifact.snapshot,
    pdfBase64: pdf.toString("base64"),
    previewHash: previewProof(source, pdf),
  };
}

type SaveInput = DatasheetInput & { generatedAt: string; previewHash: string };
const requestHash = (input: SaveInput) =>
  hash({ ...input, attributeIds: [...input.attributeIds].sort() });
async function existingPreview(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  input: SaveInput,
) {
  const saved = await tx.inventoryMediaVersion.findFirst({
    where: {
      ...tenant(scope),
      createdBy: scope.userId,
      generated: true,
      snapshot: { path: ["previewHash"], equals: input.previewHash },
    },
    select: { assetId: true, snapshot: true },
  });
  if (!saved) return null;
  const metadata = saved.snapshot as {
    articleId?: string;
    requestHash?: string;
  };
  if (
    metadata.articleId !== articleId ||
    metadata.requestHash !== requestHash(input)
  )
    throw stale();
  const media = await listMedia(tx, scope, ownerFor(articleId));
  const assignment = media.find(({ assetId }) => assetId === saved.assetId);
  if (!assignment) throw stale();
  return assignment;
}

export async function saveDatasheet(
  scope: Scope,
  articleId: string,
  input: SaveInput,
) {
  const { generatedAt, previewHash } = input;
  const transaction = <T>(run: (tx: DbTx) => Promise<T>) =>
    scoped(scope.workspaceId, scope.projectId, run);
  const owner = ownerFor(articleId);
  const prior = await transaction(async (tx) => {
    await requireModule(tx, scope);
    return existingPreview(tx, scope, articleId, input);
  });
  if (prior) return prior;
  const age = Date.now() - new Date(generatedAt).getTime();
  if (age < 0 || age > 30 * 60 * 1000)
    throw new DomainError("DATASHEET_PREVIEW_EXPIRED", 409);
  const artifact = await transaction((tx) =>
    collect(tx, scope, articleId, input, generatedAt),
  );
  const snapshot = artifact.snapshot;
  requireRegulatedSafety(snapshot);
  const source = sourceHash(scope, input, snapshot);
  const bytes = await render(scope, artifact);
  if (!constantEqual(previewProof(source, bytes), previewHash)) throw stale();
  try {
    return await storeFileWithReference(
      scope,
      {
        moduleId: "inventory",
        mime: "application/pdf",
        bytes,
        name: `${snapshot.product.sku}-${snapshot.language}-v${snapshot.documentVersion}.pdf`,
      },
      async (tx, file) => {
        await requireModule(tx, scope);
        if (await existingPreview(tx, scope, articleId, input))
          throw new DomainError("DATASHEET_ALREADY_SAVED", 409);
        const current = await collect(tx, scope, articleId, input, generatedAt);
        if (sourceHash(scope, input, current.snapshot) !== source)
          throw stale();
        const data = {
          title: `${datasheetLabels(snapshot.language).title} ${snapshot.product.sku}`,
          versionLabel: String(snapshot.documentVersion),
          language: snapshot.language,
          issuedOn: generatedAt.slice(0, 10),
          issuer: snapshot.companyName,
          distributionSafe: artifact.publicEligible,
          snapshot: {
            ...snapshot,
            previewHash,
            requestHash: requestHash(input),
            assignmentId: input.assignmentId ?? null,
          },
        };
        return input.assignmentId
          ? addStoredMediaVersion(
              tx,
              scope,
              owner,
              input.assignmentId,
              file.id,
              { ...data, version: input.version! },
            )
          : attachStoredMedia(tx, scope, owner, file.id, {
              ...data,
              kind: "document",
              role: "datasheet",
            });
      },
    );
  } catch (error) {
    if (
      !(error instanceof DomainError) ||
      error.code !== "DATASHEET_ALREADY_SAVED"
    )
      throw error;
    const existing = await transaction((tx) =>
      existingPreview(tx, scope, articleId, input),
    );
    if (!existing) throw stale();
    return existing;
  }
}
