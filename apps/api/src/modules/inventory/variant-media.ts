import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  assignmentViews,
  listMediaVersions,
  requireMediaOwner,
  resolveMediaVersion,
} from "./media.ts";
import type { MediaAssignmentView } from "./media-schemas.ts";
import {
  optionImageIdentity,
  type VariantMediaExclusionsInput,
  type VariantOptionImageInput,
} from "./variant-media-schemas.ts";
import {
  defaultMediaAxisPriority,
  effectiveVariantMediaSelection,
  type EffectiveMediaIdentity,
} from "./variant-media-selection.ts";

type TextScope = Pick<Scope, "workspaceId" | "projectId">;
type ResolvedMedia = Omit<EffectiveMediaIdentity, "id"> & {
  media: MediaAssignmentView;
  reviewRequired: boolean;
};
const tenant = ({ workspaceId, projectId }: TextScope) => ({
  workspaceId,
  projectId,
});
const missing = () => new DomainError("NOT_FOUND", 404);
const stale = () =>
  new DomainError("INVENTORY_VARIANT_MEDIA_VERSION_CONFLICT", 409);
const invalid = () =>
  new DomainError("INVENTORY_VARIANT_MEDIA_SOURCE_INVALID", 400);
const reviewRoles = new Set(["safety_datasheet", "certificate", "conformity"]);

async function optionContext(tx: DbTx, s: TextScope, groupId: string) {
  const where = { ...tenant(s), groupId };
  const groupPriority = defaultMediaAxisPriority({
    workspace: Prisma.sql`template."workspaceId"`,
    project: Prisma.sql`template."projectId"`,
    axes: Prisma.sql`template."axisIds"`,
  });
  const [groups, links, sources] = await Promise.all([
    tx.$queryRaw<{ axes: string[]; active: boolean; axisPriority: string[] }[]>`
      SELECT template."axisIds" AS axes, template.active,
        COALESCE(preferences."axisPriority", ${groupPriority}) AS "axisPriority"
      FROM "InventoryVariantGroup" AS template
      LEFT JOIN "InventoryVariantMediaGroupPreference" AS preferences
        ON (preferences."workspaceId",preferences."projectId",preferences."groupId") =
          (template."workspaceId",template."projectId",template.id)
      WHERE (template."workspaceId",template."projectId",template.id) =
        (${s.workspaceId}::uuid,${s.projectId}::uuid,${groupId}::uuid)
    `,
    tx.inventoryVariantOptionImage.findMany({
      where,
      select: {
        assignmentId: true,
        definitionId: true,
        optionId: true,
        sortOrder: true,
        preferredMain: true,
      },
      orderBy: [
        { definitionId: "asc" },
        { optionId: "asc" },
        { sortOrder: "asc" },
        { assignmentId: "asc" },
      ],
    }),
    tx.inventoryMediaAssignment.findMany({
      where: {
        ...tenant(s),
        variantGroupId: groupId,
        kind: "image",
        detachedAt: null,
      },
      select: { id: true, version: true },
      orderBy: { id: "asc" },
    }),
  ]);
  const group = groups[0];
  if (!group) throw missing();
  const version = hash([groupId, group, links, sources]);
  return { group, links, sources, version };
}

function optionView(state: Awaited<ReturnType<typeof optionContext>>) {
  return {
    version: state.version,
    axisPriority: state.group.axisPriority,
    items: state.links,
  };
}
export async function listVariantOptionImages(
  tx: DbTx,
  s: TextScope,
  groupId: string,
) {
  return optionView(await optionContext(tx, s, groupId));
}

export async function updateVariantOptionImages(
  tx: DbTx,
  s: Scope,
  groupId: string,
  input: VariantOptionImageInput,
) {
  const current = await optionContext(tx, s, groupId);
  if (input.version !== current.version) throw stale();
  const { group, links, sources } = current;
  const axisPriority = input.axisPriority ?? group.axisPriority;
  if (
    axisPriority.length !== group.axes.length ||
    new Set(axisPriority).size !== group.axes.length ||
    axisPriority.some((definitionId) => !group.axes.includes(definitionId))
  )
    throw new DomainError("INVENTORY_VARIANT_MEDIA_AXIS_PRIORITY_INVALID", 400);

  const prior = new Map(links.map((link) => [optionImageIdentity(link), link]));
  const sourceIds = new Set(sources.map(({ id }) => id));
  const added = input.items.filter(
    (link) => !prior.has(optionImageIdentity(link)),
  );
  const choices = added.length
    ? await tx.inventoryAttributeOption.findMany({
        where: {
          ...tenant(s),
          definitionId: { in: group.axes },
          id: { in: added.map(({ optionId }) => optionId) },
          active: true,
        },
        select: { definitionId: true, id: true },
      })
    : [];
  const activeAxes = choices.length
    ? new Set(
        (
          await tx.inventoryAttributeDefinition.findMany({
            where: {
              ...tenant(s),
              id: { in: choices.map(({ definitionId }) => definitionId) },
              active: true,
              kind: "single",
              variantAxis: true,
            },
            select: { id: true },
          })
        ).map(({ id }) => id),
      )
    : new Set<string>();
  const validChoices = new Set(
    choices
      .filter(({ definitionId }) => activeAxes.has(definitionId))
      .map(({ definitionId, id }) => definitionId + ":" + id),
  );
  if (
    added.some(
      ({ definitionId, optionId, assignmentId }) =>
        !group.active ||
        !validChoices.has(definitionId + ":" + optionId) ||
        !sourceIds.has(assignmentId),
    )
  )
    throw invalid();

  const preferred = new Set<string>();
  const linksToWrite = input.items.map((row, position) => {
    const earlier = prior.get(optionImageIdentity(row));
    const preferredMain = row.preferredMain ?? earlier?.preferredMain ?? false;
    if (preferredMain) {
      const key = row.definitionId + ":" + row.optionId;
      if (preferred.has(key))
        throw new DomainError("INVENTORY_VARIANT_MEDIA_MULTIPLE_MAIN", 400);
      preferred.add(key);
    }
    return {
      ...row,
      preferredMain,
      sortOrder: row.sortOrder ?? earlier?.sortOrder ?? position,
    };
  });
  const where = { ...tenant(s), groupId };
  await tx.inventoryVariantOptionImage.deleteMany({ where });
  if (linksToWrite.length)
    await tx.inventoryVariantOptionImage.createMany({
      data: linksToWrite.map((row) => ({ ...where, ...row })),
    });
  if (input.axisPriority) {
    await tx.inventoryVariantMediaGroupPreference.deleteMany({ where });
    await tx.inventoryVariantMediaGroupPreference.create({
      data: { ...where, axisPriority },
    });
  }
  await audit(tx, s, "inventory.variant_media.option_images_set", groupId, {
    links: linksToWrite.length,
    priorityChanged: axisPriority.some(
      (id, index) => id !== group.axisPriority[index],
    ),
  });
  return listVariantOptionImages(tx, s, groupId);
}

async function variantMediaContext(tx: DbTx, s: TextScope, articleId: string) {
  await requireMediaOwner(tx, s, { kind: "articles", id: articleId });
  const where = { ...tenant(s), articleId };
  const [variant, preference, exclusions, identities] = await Promise.all([
    tx.inventoryVariant.findFirst({ where, select: { groupId: true } }),
    tx.inventoryVariantMediaPreference.findFirst({
      where,
      select: { replaceGallery: true, noMain: true },
    }),
    tx.inventoryVariantMediaExclusion.findMany({
      where,
      select: { assignmentId: true, sourceKind: true },
      orderBy: { assignmentId: "asc" },
    }),
    tx.$queryRaw<EffectiveMediaIdentity[]>(
      effectiveVariantMediaSelection({
        workspace: Prisma.sql`${s.workspaceId}::uuid`,
        project: Prisma.sql`${s.projectId}::uuid`,
        id: Prisma.sql`${articleId}::uuid`,
      }),
    ),
  ]);
  return { variant, preference, exclusions, identities };
}

async function mediaForContext(tx: DbTx, s: TextScope, articleId: string) {
  const { variant, preference, exclusions, identities } =
    await variantMediaContext(tx, s, articleId);
  const sourceRows = identities.length
    ? await tx.inventoryMediaAssignment.findMany({
        where: {
          ...tenant(s),
          id: { in: identities.map(({ id }) => id) },
          detachedAt: null,
        },
      })
    : [];
  const mediaViews = new Map(
    (await assignmentViews(tx, s, sourceRows)).map((row) => [row.id, row]),
  );
  const items: ResolvedMedia[] = [];
  const excludedItems: ResolvedMedia[] = [];
  for (const { id, ...resolution } of identities) {
    const original = mediaViews.get(id);
    if (!original) continue;
    const projected: ResolvedMedia = {
      ...resolution,
      media:
        resolution.source === "child"
          ? original
          : { ...original, visibility: "internal", release: null },
      reviewRequired:
        resolution.exclusion === "explicit" && reviewRoles.has(original.role),
    };
    (resolution.exclusion ? excludedItems : items).push(projected);
  }
  const state = {
    articleId,
    groupId: variant?.groupId ?? null,
    replaceGallery: preference?.replaceGallery ?? false,
    noMain: preference?.noMain ?? false,
    excludedAssignmentIds: exclusions.map(({ assignmentId }) => assignmentId),
  };
  return {
    existingExclusions: exclusions,
    response: {
      ...state,
      version: hash([
        state,
        identities,
        items.map(({ media }) => [media.id, media.version]),
        excludedItems.map(({ media }) => [media.id, media.version]),
      ]),
      items,
      excludedItems,
    },
  };
}

export async function effectiveMediaAssignmentIds(tx: DbTx, s: TextScope, articleId: string) {
  const identities = await tx.$queryRaw<EffectiveMediaIdentity[]>(
    effectiveVariantMediaSelection({
      workspace: Prisma.sql`${s.workspaceId}::uuid`,
      project: Prisma.sql`${s.projectId}::uuid`,
      id: Prisma.sql`${articleId}::uuid`,
    }),
  );
  return identities.filter(({ exclusion }) => !exclusion).map(({ id }) => id);
}

export async function resolveVariantMedia(
  tx: DbTx,
  s: TextScope,
  articleId: string,
) {
  return (await mediaForContext(tx, s, articleId)).response;
}

export function asEffectiveImages({
  items,
  excludedItems,
  ...state
}: Awaited<ReturnType<typeof resolveVariantMedia>>) {
  const images = (rows: ResolvedMedia[]) =>
    rows.flatMap(({ media, ...source }) =>
      media.kind === "image" ? [{ ...source, image: media }] : [],
    );
  return {
    ...state,
    items: images(items),
    excludedItems: images(excludedItems),
  };
}

export async function setVariantMediaExclusions(
  tx: DbTx,
  s: Scope,
  articleId: string,
  input: VariantMediaExclusionsInput,
) {
  const { existingExclusions, response } = await mediaForContext(
    tx,
    s,
    articleId,
  );
  if (response.version !== input.version) throw stale();
  const { groupId } = response;
  const replaceGallery = input.replaceGallery ?? response.replaceGallery;
  const noMain = input.noMain ?? response.noMain;
  if (!groupId) {
    if (input.excludedAssignmentIds.length || replaceGallery || noMain)
      throw invalid();
    return response;
  }
  const valid = new Map(
    existingExclusions.map(({ assignmentId, sourceKind }) => [
      assignmentId,
      sourceKind,
    ]),
  );
  for (const { source, media } of [
    ...response.items,
    ...response.excludedItems,
  ]) {
    if (source !== "child") valid.set(media.id, media.kind);
  }
  if (input.excludedAssignmentIds.some((id) => !valid.has(id))) throw invalid();

  const where = { ...tenant(s), articleId, groupId };
  await tx.inventoryVariantMediaExclusion.deleteMany({ where });
  if (input.excludedAssignmentIds.length)
    await tx.inventoryVariantMediaExclusion.createMany({
      data: input.excludedAssignmentIds.map((assignmentId) => ({
        ...where,
        assignmentId,
        sourceKind: valid.get(assignmentId)!,
      })),
    });
  await tx.inventoryVariantMediaPreference.deleteMany({ where });
  if (replaceGallery || noMain)
    await tx.inventoryVariantMediaPreference.create({
      data: { ...where, replaceGallery, noMain },
    });
  const addedExclusions = input.excludedAssignmentIds.filter(
    (id) => !response.excludedAssignmentIds.includes(id),
  );
  await audit(tx, s, "inventory.variant_media.exclusions_set", articleId, {
    addedExclusions,
    removedExclusions: response.excludedAssignmentIds.filter(
      (id) => !input.excludedAssignmentIds.includes(id),
    ),
    safetyReviewIds: addedExclusions.filter((id) =>
      [...response.items, ...response.excludedItems].some(
        ({ media }) => media.id === id && reviewRoles.has(media.role),
      ),
    ),
    replaceGallery,
    noMain,
  });
  return resolveVariantMedia(tx, s, articleId);
}

async function effectiveMediaSource(
  tx: DbTx,
  s: TextScope,
  articleId: string,
  id: string,
) {
  const state = await variantMediaContext(tx, s, articleId);
  const item = state.identities.find(
    (row) => row.id === id && row.exclusion === null,
  );
  if (!item) throw missing();
  const owner =
    item.source === "child"
      ? { kind: "articles" as const, id: articleId }
      : { kind: "variant-groups" as const, id: state.variant!.groupId };
  return owner;
}

export async function listEffectiveMediaVersions(
  tx: DbTx,
  s: TextScope,
  articleId: string,
  assignmentId: string,
) {
  return listMediaVersions(
    tx,
    s,
    await effectiveMediaSource(tx, s, articleId, assignmentId),
    assignmentId,
  );
}

export async function resolveEffectiveMediaVersion(
  tx: DbTx,
  s: TextScope,
  articleId: string,
  assignmentId: string,
  versionId: string,
) {
  return resolveMediaVersion(
    tx,
    s,
    await effectiveMediaSource(tx, s, articleId, assignmentId),
    assignmentId,
    versionId,
  );
}
