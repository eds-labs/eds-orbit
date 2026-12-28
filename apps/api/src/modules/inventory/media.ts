import { isDeepStrictEqual } from "node:util";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { z } from "zod";
import { audit, DomainError } from "../../shared.ts";
import {
  contentLanguages,
  requireContentLanguage,
} from "./localized-content.ts";
import {
  type MediaAssignmentView,
  type MediaKind,
  type MediaOwner,
  type MediaRole,
  type MediaVersionView,
  type attachMediaInput,
  type mediaUploadQuery,
  type mediaVersionUploadQuery,
  metadataRow,
  type orderMediaInput,
  type patchMediaInput,
  documentMediaRoles,
  imageMediaRoles,
  mediaAssignmentView,
} from "./media-schemas.ts";

export type {
  MediaAssignmentView,
  MediaOwner,
  MediaVersionView,
} from "./media-schemas.ts";

type TextScope = Pick<Scope, "workspaceId" | "projectId">;
type Metadata = z.output<typeof metadataRow>[];
type VersionOptions = {
  distributionSafe?: boolean;
  snapshot?: Prisma.InputJsonValue;
};
export type MediaUploadInput = z.output<typeof mediaUploadQuery> &
  VersionOptions;
export type MediaVersionUploadInput = z.output<typeof mediaVersionUploadQuery> &
  VersionOptions;
type VersionFields = Omit<MediaVersionUploadInput, "version">;
type Assignment = Prisma.InventoryMediaAssignmentGetPayload<object>;
const versionFields = {
  id: true,
  assetId: true,
  number: true,
  label: true,
  title: true,
  language: true,
  fileId: true,
  externalUrl: true,
  issuedOn: true,
  validFrom: true,
  validUntil: true,
  issuer: true,
  changeNote: true,
  predecessorId: true,
  createdAt: true,
  createdBy: true,
  generated: true,
  distributionSafe: true,
} as const;
type Version = Prisma.InventoryMediaVersionGetPayload<{
  select: typeof versionFields;
}>;
const fileFields = {
  id: true,
  name: true,
  mime: true,
  size: true,
  sha256: true,
} as const;
type FileMeta = Prisma.FileGetPayload<{ select: typeof fileFields }>;

const tenant = ({ workspaceId, projectId }: TextScope) => ({
  workspaceId,
  projectId,
});
const ownerKeys = {
  articles: "articleId",
  categories: "categoryId",
  manufacturers: "manufacturerId",
  brands: "brandId",
  "variant-groups": "variantGroupId",
} as const;
const ownerFilter = (s: TextScope, owner: MediaOwner) => ({
  ...tenant(s),
  ownerKind: owner.kind,
  ownerId: owner.id,
  detachedAt: null,
});
const missing = () => new DomainError("NOT_FOUND", 404);
const conflict = () => new DomainError("INVENTORY_MEDIA_VERSION_CONFLICT", 409);
const defaultRole = {
  image: "product",
  document: "other_document",
  video: "product_video",
} as const;
const MAX_ASSIGNMENTS = 250;

const mimeTypes: Record<MediaKind, ReadonlySet<string>> = {
  image: new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]),
  document: new Set(["application/pdf", "text/plain"]),
  video: new Set(["video/mp4"]),
};
function checkedRole(
  kind: MediaKind,
  role: MediaRole = defaultRole[kind],
): MediaRole {
  const values: readonly string[] =
    kind === "image"
      ? imageMediaRoles
      : kind === "document"
        ? documentMediaRoles
        : ["product_video"];
  if (!values.includes(role))
    throw new DomainError("INVENTORY_MEDIA_ROLE_INVALID", 400);
  return role;
}

export async function requireMediaOwner(
  tx: DbTx,
  s: TextScope,
  owner: MediaOwner,
) {
  const args = {
    where: { ...tenant(s), id: owner.id },
    select: { id: true },
  } as const;
  const row =
    owner.kind === "articles"
      ? await tx.inventoryArticle.findFirst(args)
      : owner.kind === "categories"
        ? await tx.inventoryCategory.findFirst(args)
        : owner.kind === "manufacturers"
          ? await tx.inventoryManufacturer.findFirst(args)
          : owner.kind === "brands"
            ? await tx.inventoryBrand.findFirst(args)
            : await tx.inventoryVariantGroup.findFirst(args);
  if (!row) throw missing();
  return row;
}

export async function requireMediaAssignment(
  tx: DbTx,
  s: TextScope,
  owner: MediaOwner,
  id: string,
) {
  const row = await tx.inventoryMediaAssignment.findFirst({
    where: { ...ownerFilter(s, owner), id },
  });
  if (!row) throw missing();
  return row;
}

async function expectedAssignment(
  tx: DbTx,
  s: TextScope,
  owner: MediaOwner,
  id: string,
  version: number,
) {
  const row = await requireMediaAssignment(tx, s, owner, id);
  if (row.version !== version) throw conflict();
  return row;
}

function assetFor(tx: DbTx, s: TextScope, id: string) {
  return tx.inventoryMediaAsset
    .findFirst({ where: { ...tenant(s), id } })
    .then((row) => {
      if (!row?.currentVersionId) throw missing();
      return { ...row, currentVersionId: row.currentVersionId };
    });
}
function versionFor(tx: DbTx, s: TextScope, assetId: string, id: string) {
  return tx.inventoryMediaVersion
    .findFirst({
      where: { ...tenant(s), assetId, id },
      select: versionFields,
    })
    .then((row) => {
      if (!row) throw missing();
      return row;
    });
}
function activeInventoryFiles(s: TextScope) {
  return { ...tenant(s), moduleId: "inventory", deletedAt: null };
}
async function mediaVersionFiles(tx: DbTx, s: TextScope, rows: Version[]) {
  const fileIds = rows.flatMap(({ fileId }) => (fileId ? [fileId] : []));
  if (!fileIds.length) return new Map<string, FileMeta>();
  const files = await tx.file.findMany({
    where: { ...activeInventoryFiles(s), id: { in: fileIds } },
    select: fileFields,
  });
  return new Map(files.map((file) => [file.id, file]));
}
const day = (value: Date | null) => value?.toISOString().slice(0, 10) ?? null;
const date = (value?: string) =>
  value ? new Date(value + "T00:00:00.000Z") : null;

function asVersion(
  row: Version,
  files: Map<string, FileMeta>,
): MediaVersionView {
  const {
    assetId: _assetId,
    fileId,
    issuedOn,
    validFrom,
    validUntil,
    createdAt,
    ...fields
  } = row;
  return {
    ...fields,
    file: fileId ? (files.get(fileId) ?? null) : null,
    issuedOn: day(issuedOn),
    validFrom: day(validFrom),
    validUntil: day(validUntil),
    createdAt: createdAt.toISOString(),
  };
}

export async function assignmentViews(
  tx: DbTx,
  s: TextScope,
  rows: Assignment[],
) {
  if (!rows.length) return [];
  const config = await contentLanguages(tx, s);
  const [assets, releases] = await Promise.all([
    tx.inventoryMediaAsset.findMany({
      where: { ...tenant(s), id: { in: rows.map(({ assetId }) => assetId) } },
      select: { currentVersionId: true, id: true },
    }),
    tx.inventoryMediaRelease.findMany({
      where: {
        ...tenant(s),
        assignmentId: { in: rows.map(({ id }) => id) },
        revokedAt: null,
      },
      select: {
        id: true,
        assignmentId: true,
        versionId: true,
        scope: true,
        releasedAt: true,
      },
    }),
  ]);
  const versions = await tx.inventoryMediaVersion.findMany({
    where: {
      ...tenant(s),
      id: {
        in: assets.flatMap(({ currentVersionId }) =>
          currentVersionId ? [currentVersionId] : [],
        ),
      },
    },
    select: versionFields,
  });
  const files = await mediaVersionFiles(tx, s, versions);
  const versionsByAsset = new Map(versions.map((row) => [row.assetId, row]));
  const releasesByAssignment = new Map(
    releases.map((row) => [row.assignmentId, row]),
  );
  return rows.flatMap((row) => {
    const current = versionsByAsset.get(row.assetId);
    if (!current) return [];
    const release = releasesByAssignment.get(row.id);
    return [
      mediaAssignmentView.parse({
        id: row.id,
        assetId: row.assetId,
        version: row.version,
        kind: row.kind,
        role: row.role,
        sortOrder: row.sortOrder,
        main: row.main,
        visibility: row.visibility,
        metadata: z
          .array(metadataRow)
          .parse(row.metadata)
          .filter(({ locale }) => config.languages.includes(locale)),
        currentVersion: asVersion(current, files),
        poster:
          row.posterAssetId && row.posterVersionId
            ? { assetId: row.posterAssetId, versionId: row.posterVersionId }
            : null,
        release: release
          ? {
              id: release.id,
              versionId: release.versionId,
              scope: release.scope,
              releasedAt: release.releasedAt.toISOString(),
            }
          : null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      }),
    ];
  });
}
async function assignmentView(tx: DbTx, s: TextScope, row: Assignment) {
  const [result] = await assignmentViews(tx, s, [row]);
  if (!result) throw missing();
  return result;
}

export async function listMedia(tx: DbTx, s: TextScope, owner: MediaOwner) {
  await requireMediaOwner(tx, s, owner);
  return assignmentViews(
    tx,
    s,
    await tx.inventoryMediaAssignment.findMany({
      where: ownerFilter(s, owner),
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    }),
  );
}

export async function listMediaLibrary(
  tx: DbTx,
  s: TextScope,
  owner: MediaOwner,
) {
  await requireMediaOwner(tx, s, owner);
  const assigned = await tx.inventoryMediaAssignment.findMany({
    where: ownerFilter(s, owner),
    select: { assetId: true },
  });
  const choices = await tx.inventoryMediaAssignment.findMany({
    where: {
      ...tenant(s),
      detachedAt: null,
      assetId: { notIn: assigned.map(({ assetId }) => assetId) },
    },
    distinct: ["assetId"],
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: MAX_ASSIGNMENTS,
  });
  return (await assignmentViews(tx, s, choices)).map(
    ({ assetId, kind, role, currentVersion }) => ({
      id: assetId,
      kind,
      role,
      currentVersion,
    }),
  );
}

export async function listMediaVersions(
  tx: DbTx,
  s: TextScope,
  owner: MediaOwner,
  id: string,
) {
  const row = await requireMediaAssignment(tx, s, owner, id);
  const versions = await tx.inventoryMediaVersion.findMany({
    where: { ...tenant(s), assetId: row.assetId },
    orderBy: { number: "desc" },
    select: versionFields,
  });
  const files = await mediaVersionFiles(tx, s, versions);
  return versions.map((version) => asVersion(version, files));
}
export async function resolveMediaVersion(
  tx: DbTx,
  s: TextScope,
  owner: MediaOwner,
  assignmentId: string,
  versionId: string,
) {
  const row = await requireMediaAssignment(tx, s, owner, assignmentId);
  const assetId =
    row.posterVersionId === versionId ? row.posterAssetId! : row.assetId;
  const version = await versionFor(tx, s, assetId, versionId);
  return asVersion(version, await mediaVersionFiles(tx, s, [version]));
}

export function externalMediaVideoUrl(value: string) {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new DomainError("INVENTORY_MEDIA_VIDEO_URL_INVALID", 400);
  }
  if (
    parsed.protocol === "https:" &&
    !parsed.port &&
    !parsed.username &&
    !parsed.password
  ) {
    const { hostname, pathname, searchParams } = parsed;
    const youtube =
      hostname === "youtu.be"
        ? pathname.slice(1)
        : ["www.youtube.com", "youtube.com", "m.youtube.com"].includes(
              hostname,
            ) && pathname === "/watch"
          ? searchParams.get("v")
          : null;
    if (youtube && /^[A-Za-z0-9_-]{11}$/.test(youtube))
      return "https://www.youtube.com/watch?v=" + youtube;
    const vimeo = ["vimeo.com", "www.vimeo.com"].includes(hostname)
      ? /^\/(\d{1,15})$/.exec(pathname)?.[1]
      : hostname === "player.vimeo.com"
        ? /^\/video\/(\d{1,15})$/.exec(pathname)?.[1]
        : undefined;
    if (vimeo) return "https://vimeo.com/" + vimeo;
  }
  throw new DomainError("INVENTORY_MEDIA_VIDEO_URL_INVALID", 400);
}

async function validateMetadata(
  tx: DbTx,
  s: Scope,
  kind: MediaKind,
  metadata: Metadata,
  previous: Metadata = [],
) {
  if (!metadata.length && !previous.length) return metadata;
  const config = await contentLanguages(tx, s);
  const old = new Map(previous.map((row) => [row.locale, row]));
  for (const row of metadata) {
    if (
      !config.languages.includes(row.locale) &&
      !isDeepStrictEqual(row, old.get(row.locale))
    )
      requireContentLanguage(config, row.locale);
    if (kind !== "image" && (row.alt != null || row.decorative))
      throw new DomainError("INVENTORY_MEDIA_ALT_IMAGE_ONLY", 400);
  }
  return [
    ...metadata.filter(({ locale }) => config.languages.includes(locale)),
    ...previous.filter(({ locale }) => !config.languages.includes(locale)),
  ];
}

async function versionContent(
  tx: DbTx,
  s: Scope,
  kind: MediaKind,
  fileId: string,
  input: VersionFields,
) {
  const file = await tx.file.findFirst({
    where: { ...activeInventoryFiles(s), id: fileId },
    select: fileFields,
  });
  if (!file) throw missing();
  if (!mimeTypes[kind].has(file.mime))
    throw new DomainError("FILE_TYPE_NOT_ALLOWED", 415);
  if (input.language)
    requireContentLanguage(await contentLanguages(tx, s), input.language);
  if (input.validFrom && input.validUntil && input.validFrom > input.validUntil)
    throw new DomainError("INVENTORY_MEDIA_DATES_INVALID", 400);

  return {
    fileId,
    title: input.title ?? null,
    language: input.language ?? null,
    issuedOn: date(input.issuedOn),
    validFrom: date(input.validFrom),
    validUntil: date(input.validUntil),
    issuer: input.issuer ?? null,
    changeNote: input.changeNote ?? null,
    createdBy: s.userId,
    snapshot: input.snapshot,
    distributionSafe:
      input.distributionSafe === true &&
      (kind === "image" ||
        file.mime === "text/plain" ||
        (file.mime === "application/pdf" && input.snapshot != null)),
  };
}

async function addAssignment(
  tx: DbTx,
  s: Scope,
  owner: MediaOwner,
  assetId: string,
  kind: MediaKind,
  role: MediaRole,
  metadata: Metadata,
  legacyReferenceId?: string,
) {
  const scopedOwner = ownerFilter(s, owner);
  const [attached, position] = await Promise.all([
    tx.inventoryMediaAssignment.findFirst({
      where: { ...scopedOwner, assetId },
      select: { id: true },
    }),
    tx.inventoryMediaAssignment.aggregate({
      where: scopedOwner,
      _max: { sortOrder: true },
      _count: true,
    }),
  ]);
  if (attached) throw new DomainError("INVENTORY_MEDIA_ALREADY_ATTACHED", 409);
  if (position._count >= MAX_ASSIGNMENTS)
    throw new DomainError("INVENTORY_MEDIA_LIMIT", 409);
  const row = await tx.inventoryMediaAssignment.create({
    data: {
      ...ids(s),
      assetId,
      kind,
      role,
      ownerKind: owner.kind,
      [ownerKeys[owner.kind]]: owner.id,
      sortOrder: (position._max.sortOrder ?? -1) + 1,
      metadata,
      legacyReferenceId,
    },
  });
  await audit(tx, s, "inventory.media.attached", row.id, {
    assetId,
    ...owner,
    kind,
    role,
  });
  return row;
}

async function newAsset(
  tx: DbTx,
  s: Scope,
  kind: MediaKind,
  version: Pick<
    Prisma.InventoryMediaVersionUncheckedCreateInput,
    | "fileId"
    | "externalUrl"
    | "title"
    | "language"
    | "issuedOn"
    | "validFrom"
    | "validUntil"
    | "issuer"
    | "changeNote"
    | "snapshot"
    | "distributionSafe"
    | "createdBy"
  >,
  label?: string,
) {
  const asset = await tx.inventoryMediaAsset.create({
    data: { ...ids(s), kind },
  });
  const created = await tx.inventoryMediaVersion.create({
    data: {
      ...ids(s),
      ...version,
      assetId: asset.id,
      number: 1,
      label: label ?? "1",
    },
    select: { id: true },
  });
  await tx.inventoryMediaAsset.updateMany({
    where: { ...tenant(s), id: asset.id },
    data: { currentVersionId: created.id },
  });
  return asset;
}

export async function attachStoredMedia(
  tx: DbTx,
  s: Scope,
  owner: MediaOwner,
  fileId: string,
  input: MediaUploadInput,
) {
  await requireMediaOwner(tx, s, owner);
  const role = checkedRole(input.kind, input.role);
  const version = await versionContent(tx, s, input.kind, fileId, input);
  const asset = await newAsset(tx, s, input.kind, version, input.versionLabel);
  const row = await addAssignment(tx, s, owner, asset.id, input.kind, role, []);
  return assignmentView(tx, s, row);
}

export async function attachMedia(
  tx: DbTx,
  s: Scope,
  owner: MediaOwner,
  input: z.output<typeof attachMediaInput>,
) {
  await requireMediaOwner(tx, s, owner);
  const metadata = input.metadata ?? [];
  if ("externalUrl" in input) {
    const kind = "video";
    const role = checkedRole(kind, input.role);
    await validateMetadata(tx, s, kind, metadata);
    const externalUrl = externalMediaVideoUrl(input.externalUrl);
    const asset = await newAsset(tx, s, kind, {
      externalUrl,
      createdBy: s.userId,
    });
    return assignmentView(
      tx,
      s,
      await addAssignment(tx, s, owner, asset.id, kind, role, metadata),
    );
  }
  const asset = await assetFor(tx, s, input.assetId);
  const prior = await tx.inventoryMediaAssignment.findFirst({
    where: { ...tenant(s), assetId: asset.id, detachedAt: null },
    select: { role: true, kind: true },
  });
  if (!prior) throw missing();
  const kind = prior.kind as MediaKind;
  const role = checkedRole(kind, input.role ?? (prior.role as MediaRole));
  await validateMetadata(tx, s, kind, metadata);
  return assignmentView(
    tx,
    s,
    await addAssignment(tx, s, owner, asset.id, kind, role, metadata),
  );
}

async function switchCurrentMediaVersion(
  tx: DbTx,
  s: Scope,
  assetId: string,
  versionId: string,
) {
  await tx.inventoryMediaAsset.updateMany({
    where: { ...tenant(s), id: assetId },
    data: { currentVersionId: versionId },
  });
  // Every assignment to the logical asset observes this change. Its draft
  // version must invalidate edits based on the previous current version.
  await tx.inventoryMediaAssignment.updateMany({
    where: { ...tenant(s), assetId, detachedAt: null },
    data: { version: { increment: 1 } },
  });
}

export async function addStoredMediaVersion(
  tx: DbTx,
  s: Scope,
  owner: MediaOwner,
  assignmentId: string,
  fileId: string,
  input: MediaVersionUploadInput,
) {
  const row = await expectedAssignment(
    tx,
    s,
    owner,
    assignmentId,
    input.version,
  );
  const version = await versionContent(
    tx,
    s,
    row.kind as MediaKind,
    fileId,
    input,
  );
  return appendMediaVersion(tx, s, owner, row, version, input.versionLabel);
}

async function appendMediaVersion(
  tx: DbTx,
  s: Scope,
  owner: MediaOwner,
  row: Assignment,
  version: Parameters<typeof newAsset>[3],
  label?: string,
) {
  const asset = await assetFor(tx, s, row.assetId);
  const highest = await tx.inventoryMediaVersion.aggregate({
    where: { ...tenant(s), assetId: asset.id },
    _max: { number: true },
  });
  const number = (highest._max.number ?? 0) + 1;
  const current = await versionFor(tx, s, asset.id, asset.currentVersionId);
  const created = await tx.inventoryMediaVersion.create({
    data: {
      ...ids(s),
      ...version,
      assetId: asset.id,
      number,
      label: label ?? String(number),
      title: version.title ?? current.title,
      predecessorId: current.id,
    },
    select: { id: true },
  });
  await switchCurrentMediaVersion(tx, s, row.assetId, created.id);
  await audit(tx, s, "inventory.media.version_added", row.id, {
    assetId: asset.id,
    versionId: created.id,
    number,
  });
  return assignmentView(
    tx,
    s,
    await requireMediaAssignment(tx, s, owner, row.id),
  );
}

export async function restoreMediaVersion(
  tx: DbTx,
  s: Scope,
  owner: MediaOwner,
  assignmentId: string,
  expected: number,
  versionId: string,
) {
  const row = await expectedAssignment(tx, s, owner, assignmentId, expected);
  const asset = await assetFor(tx, s, row.assetId);
  await versionFor(tx, s, row.assetId, versionId);
  if (asset.currentVersionId !== versionId) {
    await switchCurrentMediaVersion(tx, s, row.assetId, versionId);
    await audit(tx, s, "inventory.media.version_restored", row.id, {
      assetId: row.assetId,
      priorVersionId: asset.currentVersionId,
      versionId,
    });
  }
  return assignmentView(
    tx,
    s,
    await requireMediaAssignment(tx, s, owner, row.id),
  );
}

async function updateAssignment(
  tx: DbTx,
  s: Scope,
  row: Assignment,
  data: Prisma.InventoryMediaAssignmentUncheckedUpdateManyInput,
) {
  const result = await tx.inventoryMediaAssignment.updateMany({
    where: { ...tenant(s), id: row.id, version: row.version, detachedAt: null },
    data: { ...data, version: { increment: 1 } },
  });
  if (result.count !== 1) throw conflict();
}

async function revokeActiveRelease(
  tx: DbTx,
  s: Scope,
  assignmentId: string,
  releaseId?: string,
) {
  const removed = await tx.inventoryMediaRelease.updateMany({
    where: { ...tenant(s), id: releaseId, assignmentId, revokedAt: null },
    data: { revokedAt: new Date(), revokedBy: s.userId },
  });
  if (releaseId && !removed.count) throw missing();
  if (removed.count)
    await audit(
      tx,
      s,
      "inventory.media.release_revoked",
      assignmentId,
      releaseId ? { releaseId } : {},
    );
}

export async function patchMedia(
  tx: DbTx,
  s: Scope,
  owner: MediaOwner,
  id: string,
  input: z.output<typeof patchMediaInput>,
) {
  const row = await expectedAssignment(tx, s, owner, id, input.version);
  const kind = row.kind as MediaKind;
  if (input.role) checkedRole(kind, input.role);
  if (input.main && kind !== "image")
    throw new DomainError("INVENTORY_MEDIA_MAIN_IMAGE_ONLY", 400);
  const metadata =
    input.metadata === undefined
      ? undefined
      : await validateMetadata(
          tx,
          s,
          kind,
          input.metadata,
          z.array(metadataRow).parse(row.metadata),
        );
  let poster:
    | { posterAssetId: string | null; posterVersionId: string | null }
    | undefined;
  if (input.posterAssetId !== undefined) {
    if (kind !== "video")
      throw new DomainError("INVENTORY_MEDIA_POSTER_VIDEO_ONLY", 400);
    const asset =
      input.posterAssetId === null
        ? null
        : await assetFor(tx, s, input.posterAssetId);
    if (asset && asset.kind !== "image")
      throw new DomainError("INVENTORY_MEDIA_POSTER_IMAGE_ONLY", 400);
    poster = {
      posterAssetId: asset?.id ?? null,
      posterVersionId: asset?.currentVersionId ?? null,
    };
  }
  if (input.main && !row.main)
    await tx.inventoryMediaAssignment.updateMany({
      where: { ...ownerFilter(s, owner), main: true },
      data: { main: false, version: { increment: 1 } },
    });
  if (
    input.visibility === "internal" ||
    (input.role && input.role !== row.role)
  )
    await revokeActiveRelease(tx, s, row.id);
  await updateAssignment(tx, s, row, {
    role: input.role,
    main: input.main,
    visibility: input.visibility,
    metadata,
    ...poster,
  });
  await audit(tx, s, "inventory.media.updated", row.id, {
    fields: Object.keys(input).filter((key) => key !== "version"),
  });
  return assignmentView(tx, s, await requireMediaAssignment(tx, s, owner, id));
}

export async function detachMedia(
  tx: DbTx,
  s: Scope,
  owner: MediaOwner,
  id: string,
  expected: number,
) {
  const row = await expectedAssignment(tx, s, owner, id, expected);
  await revokeActiveRelease(tx, s, row.id);
  await updateAssignment(tx, s, row, { detachedAt: new Date(), main: false });
  await audit(tx, s, "inventory.media.detached", row.id, {
    assetId: row.assetId,
  });
  return { id, detached: true as const };
}

export async function orderMedia(
  tx: DbTx,
  s: Scope,
  owner: MediaOwner,
  input: z.output<typeof orderMediaInput>,
) {
  await requireMediaOwner(tx, s, owner);
  const current = await tx.inventoryMediaAssignment.findMany({
    where: ownerFilter(s, owner),
  });
  if (current.length !== input.items.length) throw conflict();
  const byId = new Map(current.map((row) => [row.id, row]));
  for (const [sortOrder, desired] of input.items.entries()) {
    const row = byId.get(desired.id);
    if (!row || row.version !== desired.version) throw conflict();
    if (sortOrder !== row.sortOrder)
      await updateAssignment(tx, s, row, { sortOrder });
  }
  await audit(tx, s, "inventory.media.reordered", owner.id, {
    ownerKind: owner.kind,
    ids: input.items.map(({ id }) => id),
  });
  return listMedia(tx, s, owner);
}

async function dateAllowsRelease(tx: DbTx, s: TextScope, version: Version) {
  if (!version.validFrom && !version.validUntil) return true;
  const project = await tx.project.findFirst({
    where: { id: s.projectId, workspaceId: s.workspaceId },
    select: { timezone: true },
  });
  if (!project) return false;
  const [{ today }] = await tx.$queryRaw<[{ today: string }]>`
    SELECT to_char((CURRENT_TIMESTAMP AT TIME ZONE ${project.timezone})::date, 'YYYY-MM-DD') AS today
  `;
  return (
    (!version.validFrom || day(version.validFrom)! <= today) &&
    (!version.validUntil || day(version.validUntil)! >= today)
  );
}

export async function releaseMedia(
  tx: DbTx,
  s: Scope,
  owner: MediaOwner,
  assignmentId: string,
  expected: number,
  versionId: string,
) {
  if ((s.projectRole ?? s.role) !== "owner")
    throw new DomainError("FORBIDDEN", 403);
  const row = await expectedAssignment(tx, s, owner, assignmentId, expected);
  if (row.visibility !== "external")
    throw new DomainError("INVENTORY_MEDIA_PRIVATE", 409);
  const file = await versionFor(tx, s, row.assetId, versionId);
  if (!file.distributionSafe || !file.fileId)
    throw new DomainError("INVENTORY_MEDIA_DISTRIBUTION_BLOCKED", 409);
  if (!(await dateAllowsRelease(tx, s, file)))
    throw new DomainError("INVENTORY_MEDIA_DATES_INVALID", 409);
  if (
    ["certificate", "conformity", "safety_datasheet"].includes(row.role) &&
    !(file.issuer && file.issuedOn)
  )
    throw new DomainError("INVENTORY_MEDIA_ISSUER_REQUIRED", 409);
  const previous = await tx.inventoryMediaRelease.findFirst({
    where: { ...tenant(s), assignmentId, revokedAt: null },
  });
  if (previous) throw new DomainError("INVENTORY_MEDIA_RELEASE_EXISTS", 409);
  const released = await tx.inventoryMediaRelease.create({
    data: {
      ...ids(s),
      assignmentId,
      assetId: row.assetId,
      versionId,
      scope: "public",
      releasedBy: s.userId,
    },
  });
  await updateAssignment(tx, s, row, {});
  await audit(tx, s, "inventory.media.released", assignmentId, {
    releaseId: released.id,
    versionId,
    scope: "public",
  });
  return assignmentView(
    tx,
    s,
    await requireMediaAssignment(tx, s, owner, assignmentId),
  );
}

export async function revokeMedia(
  tx: DbTx,
  s: Scope,
  owner: MediaOwner,
  assignmentId: string,
  expected: number,
  releaseId: string,
) {
  if ((s.projectRole ?? s.role) !== "owner")
    throw new DomainError("FORBIDDEN", 403);
  const row = await expectedAssignment(tx, s, owner, assignmentId, expected);
  await revokeActiveRelease(tx, s, row.id, releaseId);
  await updateAssignment(tx, s, row, {});
  return assignmentView(
    tx,
    s,
    await requireMediaAssignment(tx, s, owner, assignmentId),
  );
}

export async function resolveReleasedMedia(
  tx: DbTx,
  s: TextScope,
  releaseId: string,
) {
  const release = await tx.inventoryMediaRelease.findFirst({
    where: { ...tenant(s), id: releaseId, scope: "public", revokedAt: null },
    select: { assignmentId: true, assetId: true, versionId: true },
  });
  if (!release) throw missing();
  return resolveCommerceMedia(tx, s, release.assignmentId, release.versionId, { publicAssetId: release.assetId });
}

/** Resolve a pinned version only after Commerce checks its channel approval. */
export async function resolveCommerceMedia(
  tx: DbTx, s: TextScope, assignmentId: string, versionId: string, legacy?: { publicAssetId: string },
) {
  const assignment = await tx.inventoryMediaAssignment.findFirst({
    where: { ...tenant(s), id: assignmentId, assetId: legacy?.publicAssetId, detachedAt: null, visibility: "external" },
    select: { assetId: true, role: true },
  });
  if (!assignment) throw missing();
  const version = await versionFor(tx, s, assignment.assetId, versionId);
  if (!version.distributionSafe || !version.fileId || !(await dateAllowsRelease(tx, s, version))
      || (!legacy && ["certificate", "conformity", "safety_datasheet"].includes(assignment.role) && !(version.issuer && version.issuedOn))) throw missing();
  const resolved = asVersion(
    version,
    await mediaVersionFiles(tx, s, [version]),
  );
  if (!resolved.file) throw missing();
  return resolved;
}

/** Impact applies only to the selected use. Retained versions keep their file references. */
export async function previewMediaDetach(
  tx: DbTx,
  s: Scope,
  owner: MediaOwner,
  id: string,
) {
  const row = await requireMediaAssignment(tx, s, owner, id);
  const where = { ...tenant(s), assetId: row.assetId };
  const [otherAssignments, retainedVersions, liveReleases] = await Promise.all([
    tx.inventoryMediaAssignment.count({
      where: { ...where, id: { not: id }, detachedAt: null },
    }),
    tx.inventoryMediaVersion.count({ where }),
    tx.inventoryMediaRelease.count({ where: { ...where, revokedAt: null } }),
  ]);
  return {
    version: row.version,
    otherAssignments,
    retainedVersions,
    liveReleases,
  };
}

async function findLegacyAssignment(
  tx: DbTx,
  s: TextScope,
  owner: MediaOwner,
  legacyReferenceId: string,
  kind: MediaKind,
) {
  return tx.inventoryMediaAssignment.findFirst({
    where: { ...ownerFilter(s, owner), legacyReferenceId, kind },
  });
}

async function mirrorLegacyMedia(
  tx: DbTx,
  s: Scope,
  owner: MediaOwner,
  legacyReferenceId: string,
  kind: MediaKind,
  role: MediaRole,
  version: Parameters<typeof newAsset>[3],
) {
  const row = await findLegacyAssignment(tx, s, owner, legacyReferenceId, kind);
  if (!row) {
    const asset = await newAsset(tx, s, kind, version);
    await addAssignment(
      tx,
      s,
      owner,
      asset.id,
      kind,
      role,
      [],
      legacyReferenceId,
    );
    return;
  }
  if (row.role !== role) {
    await revokeActiveRelease(tx, s, row.id);
    await updateAssignment(tx, s, row, { role });
  }
  await appendMediaVersion(tx, s, owner, row, version);
}

export async function mirrorLegacyManufacturerDocument(
  tx: DbTx,
  s: Scope,
  owner: MediaOwner,
  row: {
    id: string;
    fileId: string;
    kind: string;
    label: string;
    validFrom: Date | null;
    validUntil: Date | null;
  },
) {
  const role: MediaRole =
    row.kind === "catalog"
      ? "catalog"
      : row.kind === "technical"
        ? "datasheet"
        : row.kind === "warranty"
          ? "warranty"
          : "other_document";
  await mirrorLegacyMedia(tx, s, owner, row.id, "document", role, {
    fileId: row.fileId,
    title: row.label,
    validFrom: row.validFrom,
    validUntil: row.validUntil,
    createdBy: s.userId,
  });
}

export async function detachLegacyManufacturerDocument(
  tx: DbTx,
  s: Scope,
  owner: MediaOwner,
  id: string,
) {
  const row = await findLegacyAssignment(tx, s, owner, id, "document");
  if (row) await detachMedia(tx, s, owner, row.id, row.version);
}

export async function mirrorLegacyLogo(
  tx: DbTx,
  s: Scope,
  owner: MediaOwner,
  fileId: string | null,
) {
  if (fileId) {
    await mirrorLegacyMedia(tx, s, owner, owner.id, "image", "logo", {
      fileId,
      createdBy: s.userId,
    });
    return;
  }
  const row = await findLegacyAssignment(tx, s, owner, owner.id, "image");
  if (row) await detachMedia(tx, s, owner, row.id, row.version);
}

/** Explicit duplication shares the logical image, with fresh private visibility. */
export async function copyCategoryImages(
  tx: DbTx,
  s: Scope,
  sourceId: string,
  targetId: string,
) {
  const owner: MediaOwner = { kind: "categories", id: targetId };
  const images = await tx.inventoryMediaAssignment.findMany({
    where: {
      ...ownerFilter(s, { kind: "categories", id: sourceId }),
      kind: "image",
    },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
  });
  for (const image of images) {
    const row = await addAssignment(
      tx,
      s,
      owner,
      image.assetId,
      "image",
      checkedRole("image", image.role as MediaRole),
      z.array(metadataRow).parse(image.metadata),
    );
    if (image.main) await updateAssignment(tx, s, row, { main: true });
  }
}
