import type { DbTx } from "../../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";
import { hash } from "../../../shared.ts";
import type { SocialPlatform } from "../accounts/store.ts";
import { renditionFor, type MediaFacts } from "../media/rules.ts";

export const SINGLE_APPROVAL_ORIGIN = "single_approval";

type Asset = MediaFacts & {
  id: string;
  fileId: string;
  jpegFileId: string;
  sha256: string;
  altText: string | null;
  archivedAt: Date | null;
};

export type ApprovedMedia = {
  mediaId: string;
  fileId: string;
  sha256: string;
  originalSha256: string;
  rendition: "original" | "jpeg";
  mime: string;
  width: number;
  height: number;
  altText: string | null;
};

/** Bind the original and the file the existing sender will actually use. */
export async function publicationMedia(
  tx: DbTx,
  scope: Scope,
  variants: ReadonlyArray<{
    platform: SocialPlatform;
    images: ReadonlyArray<Asset>;
  }>,
) {
  const fileIds = [
    ...new Set(
      variants.flatMap(({ platform, images }) =>
        images.flatMap((asset) =>
          renditionFor(asset, platform) === "jpeg"
            ? [asset.fileId, asset.jpegFileId]
            : [asset.fileId],
        ),
      ),
    ),
  ];
  const files = fileIds.length
    ? await tx.file.findMany({
        where: {
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
          moduleId: "social",
          deletedAt: null,
          id: { in: fileIds },
        },
        select: { id: true, mime: true, sha256: true },
      })
    : [];
  const byId = new Map(files.map((file) => [file.id, file]));
  return variants.map(({ platform, images }) =>
    images.map((asset): ApprovedMedia | null => {
      const rendition = renditionFor(asset, platform);
      const file = byId.get(
        rendition === "jpeg" ? asset.jpegFileId : asset.fileId,
      );
      if (
        asset.archivedAt ||
        !file ||
        byId.get(asset.fileId)?.sha256 !== asset.sha256
      )
        return null;
      return {
        mediaId: asset.id,
        fileId: file.id,
        sha256: file.sha256,
        originalSha256: asset.sha256,
        rendition,
        mime: file.mime,
        width: rendition === "jpeg" ? asset.jpegWidth : asset.width,
        height: rendition === "jpeg" ? asset.jpegHeight : asset.height,
        altText: asset.altText,
      };
    }),
  );
}

/** The digest persisted with an exact post binds the original and selected rendition. */
export function publicationMediaHash({
  fileId,
  sha256,
  originalSha256,
  rendition,
  mime,
  width,
  height,
}: ApprovedMedia) {
  return hash({
    fileId,
    sha256,
    originalSha256,
    rendition,
    mime,
    width,
    height,
  });
}

/** Rebuild the worker's media inputs in order and prove they still match the approved rows. */
export async function boundPublicationMedia(
  tx: DbTx,
  scope: Scope,
  platform: SocialPlatform,
  rows: ReadonlyArray<{ fileId: string; sha256: string }>,
  assets: ReadonlyArray<Asset>,
): Promise<ApprovedMedia[] | null> {
  const byFile = new Map(assets.map((asset) => [asset.fileId, asset]));
  const images = rows.flatMap((row) => {
    const asset = byFile.get(row.fileId);
    return asset ? [asset] : [];
  });
  if (images.length !== rows.length) return null;
  const [snapshots] = await publicationMedia(tx, scope, [{ platform, images }]);
  const intact = snapshots.filter(
    (item, index): item is ApprovedMedia =>
      item !== null && publicationMediaHash(item) === rows[index].sha256,
  );
  return intact.length === rows.length ? intact : null;
}
