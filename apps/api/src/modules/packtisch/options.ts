import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { salesPickListPreviewView } from "../../../../../packages/schemas/src/sales-pick-list.ts";
import {
  listMedia,
  mediaImageRendition,
  isInventoryRaster,
} from "../inventory/contract.ts";
import { readFile } from "../../platform/files/files.ts";
import { DomainError } from "../../platform/shared.ts";
import { packTenant } from "../../platform/packtisch/assignments.ts";
import type { StationBinding } from "./stations.ts";

export function packPackagingOptions(tx: DbTx, s: Scope, multiParcel = false) {
  return tx.logisticsPackaging.findMany({
    where: { ...packTenant(s), active: true },
    orderBy: [{ code: "asc" }, { id: "asc" }],
    select: {
      id: true,
      code: true,
      name: true,
      outerLengthMm: true,
      outerWidthMm: true,
      outerHeightMm: true,
      tareGrams: true,
      ...(multiParcel && { version: true, maxPayloadGrams: true }),
      trackMaterial: true,
    },
    take: 100,
  });
}

export async function packArticleImage(
  tx: DbTx,
  s: Scope,
  station: StationBinding,
  taskId: string,
  articleId: string,
) {
  const task = await tx.packTask.findFirst({
    where: {
      ...packTenant(s),
      id: taskId,
      warehouseId: station.station.warehouseId,
    },
  });
  if (!task) throw new DomainError("NOT_FOUND", 404);
  const plan = salesPickListPreviewView.parse(
    (task.snapshot as { plan?: unknown }).plan,
  );
  if (
    !plan.groups.some((group) =>
      group.positions.some((position) => position.articleId === articleId),
    )
  )
    throw new DomainError("NOT_FOUND", 404);
  const claimed = await tx.packSession.findFirst({
    where: {
      ...packTenant(s),
      taskId,
      status: { in: ["active", "checked", "paused"] },
    },
    select: { stationId: true },
  });
  if (claimed && claimed.stationId !== station.station.id)
    throw new DomainError("NOT_FOUND", 404);
  const images = (
    await listMedia(tx, s, { kind: "articles", id: articleId })
  ).filter((item) => item.kind === "image" && item.currentVersion.file);
  const file = (images.find((item) => item.main) ?? images[0])?.currentVersion
    .file;
  if (!file || !isInventoryRaster(file.mime))
    throw new DomainError("NOT_FOUND", 404);
  const original = await readFile(s, file.id);
  const rendered = await mediaImageRendition(
    original.bytes,
    original.file.mime,
    { maxSide: 320, format: "jpeg" },
  );
  return { mime: "image/jpeg", data: rendered.toString("base64") };
}
