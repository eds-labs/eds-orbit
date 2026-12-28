import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { channelGallery, contentMedia } from "../../../../../packages/schemas/src/commerce-content.ts";
import { resolveCommerceMedia, resolveReleasedMedia, type commerceNativeContent } from "../inventory/contract.ts";
import { audit, DomainError } from "../../platform/shared.ts";
import { commerceTenant } from "./contract.ts";
import { commerceNotFound } from "./records.ts";
import type { z } from "zod";

type Native = Awaited<ReturnType<typeof commerceNativeContent>>;
type Entry = z.infer<typeof contentMedia>;
const notFound = (error: unknown) => error instanceof DomainError && error.status === 404;

export async function resolveChannelMediaRelease(tx: DbTx, scope: Scope, channelId: string, releaseId: string) {
  const special = await tx.commerceChannelMediaRelease.findFirst({
    where: { ...commerceTenant(scope), channelId, id: releaseId },
    select: { assignmentId: true, versionId: true, revokedAt: true },
  });
  if (special) {
    if (special.revokedAt) throw commerceNotFound();
    return resolveCommerceMedia(tx, scope, special.assignmentId, special.versionId);
  }
  return resolveReleasedMedia(tx, scope, releaseId);
}

export async function createChannelMediaRelease(tx: DbTx, scope: Scope, channelId: string, assignmentId: string, versionId: string) {
  if ((scope.projectRole ?? scope.role) !== "owner") throw new DomainError("FORBIDDEN", 403);
  await resolveCommerceMedia(tx, scope, assignmentId, versionId);
  const where = { ...commerceTenant(scope), channelId, assignmentId, versionId, revokedAt: null };
  const existing = await tx.commerceChannelMediaRelease.findFirst({ where });
  if (existing) return existing;
  const row = await tx.commerceChannelMediaRelease.create({ data: { ...where, releasedBy: scope.userId } });
  await audit(tx, scope, "commerce.media.released", row.id, { channelId, assignmentId, versionId });
  return row;
}

export async function revokeChannelMediaRelease(tx: DbTx, scope: Scope, channelId: string, releaseId: string) {
  if ((scope.projectRole ?? scope.role) !== "owner") throw new DomainError("FORBIDDEN", 403);
  const result = await tx.commerceChannelMediaRelease.updateMany({
    where: { ...commerceTenant(scope), channelId, id: releaseId, revokedAt: null }, data: { revokedAt: new Date() },
  });
  if (!result.count) throw commerceNotFound();
  await audit(tx, scope, "commerce.media.revoked", releaseId, { channelId });
}

export async function composeGallery(tx: DbTx, scope: Scope, channelId: string, native: Native,
  selection: z.infer<typeof channelGallery> | undefined, locale: string) {
  const eligible = new Map(native.gallery.items.map((row) => [row.media.id, row]));
  const channelReleases = await tx.commerceChannelMediaRelease.findMany({
    where: { ...commerceTenant(scope), channelId, assignmentId: { in: [...eligible.keys()] }, revokedAt: null },
    select: { id: true, assignmentId: true, versionId: true },
  });
  const available = new Map([
    ...native.releases.map((row) => ({ ...row, channelOnly: false })),
    ...channelReleases.map((row) => ({ ...row, channelOnly: true })),
  ].map((row) => [row.id, row]));
  const fallback = new Map(native.releases.map((row) => [row.assignmentId, row.id]));
  const picked = selection?.items ?? native.gallery.items.flatMap(({ media }) => {
    const releaseId = fallback.get(media.id);
    return releaseId ? [{ releaseId, captions: {} as Record<string, { altText?: string; description?: string }> }] : [];
  });
  const missing: string[] = [];
  const items = (await Promise.all(picked.map(async ({ releaseId, captions }): Promise<Entry | null> => {
    const release = available.get(releaseId);
    const media = release && eligible.get(release.assignmentId)?.media;
    if (!media || !release) {
      missing.push(releaseId);
      return null;
    }
    try {
      await resolveChannelMediaRelease(tx, scope, channelId, releaseId);
    } catch (error) {
      if (!notFound(error)) throw error;
      if (selection) missing.push(releaseId);
      return null;
    }
    const main = selection ? selection.mainId === releaseId : media.main;
    if (main && media.kind !== "image") missing.push(releaseId);
    const meta = media.metadata.find((row) => row.locale === locale)
      ?? media.metadata.find((row) => row.locale === native.text.contentLanguages.defaultLanguage);
    return {
      releaseId, assignmentId: release.assignmentId, versionId: release.versionId, role: media.role,
      main: main && media.kind === "image",
      description: captions[locale]?.description ?? meta?.description ?? null,
      altText: captions[locale]?.altText ?? meta?.alt ?? null,
    };
  }))).filter((entry) => entry !== null);
  return { items, missing, available: [...available.values()] };
}
