import { boundedRasterRendition } from "../../../../../packages/creative/src/raster.ts";
import {
  fileBytesMatchType,
  maxFileBytes,
} from "../../platform/files/files.ts";
import { DomainError } from "../../shared.ts";

const MiB = 1024 * 1024;
const MAX_IMAGE_BYTES = 16 * MiB;
const MAX_DOCUMENT_BYTES = 30 * MiB;
const MAX_TEXT_BYTES = 2 * MiB;
const MAX_IMAGE_PIXELS = 16_000_000;
const formatOf = new Map([
  ["image/png", "png"],
  ["image/jpeg", "jpeg"],
  ["image/gif", "gif"],
  ["image/webp", "webp"],
] as const);

type ImageMime = "image/png" | "image/jpeg" | "image/gif" | "image/webp";
export function isInventoryRaster(mime: string): mime is ImageMime {
  return formatOf.has(mime as ImageMime);
}

let activeRenditions = 0;
export async function mediaImageRendition(
  input: Uint8Array,
  mime: string,
  options: { maxSide: number; format: "jpeg" | "webp" },
) {
  if (
    !isInventoryRaster(mime) ||
    input.byteLength > MAX_IMAGE_BYTES ||
    !fileBytesMatchType(mime, input)
  ) {
    throw new DomainError("INVENTORY_MEDIA_IMAGE_INVALID", 415);
  }
  if (activeRenditions >= 4)
    throw new DomainError("INVENTORY_MEDIA_IMAGE_BUSY", 503);
  activeRenditions++;
  try {
    return await boundedRasterRendition(
      Buffer.from(input),
      formatOf.get(mime)!,
      {
        maxPixels: MAX_IMAGE_PIXELS,
        maxInputSide: 9000,
        maxSide: options.maxSide,
        format: options.format,
      },
    );
  } catch {
    throw new DomainError("INVENTORY_MEDIA_IMAGE_INVALID", 415);
  } finally {
    activeRenditions--;
  }
}

/** ISO base-media container structure. These originals are download-only. */
function isMp4(bytes: Buffer): boolean {
  const found = new Set<string>();
  let cursor = 0;
  let index = 0;
  while (cursor + 8 <= bytes.length && ++index <= 4096) {
    const length = bytes.readUInt32BE(cursor);
    const type = bytes.toString("ascii", cursor + 4, cursor + 8);
    if (cursor === 0 && (type !== "ftyp" || length < 16 || length > 1024))
      return false;
    let boxBytes = length || bytes.length - cursor;
    if (length === 1) {
      if (cursor + 16 > bytes.length) return false;
      const extended = bytes.readBigUInt64BE(cursor + 8);
      if (extended < 16n || extended > BigInt(bytes.length - cursor))
        return false;
      boxBytes = Number(extended);
    }
    if (boxBytes < 8 || cursor + boxBytes > bytes.length) return false;
    found.add(type);
    cursor += boxBytes;
  }
  return (
    cursor === bytes.length &&
    found.has("ftyp") &&
    found.has("moov") &&
    found.has("mdat")
  );
}

function isPlainText(bytes: Buffer): boolean {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(text);
  } catch {
    return false;
  }
}

function isPdf(bytes: Buffer): boolean {
  return (
    /^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/u.test(
      bytes.subarray(0, 10).toString("ascii"),
    ) &&
    /%%EOF[\x00\t\n\f\r ]*$/u.test(bytes.subarray(-4096).toString("latin1"))
  );
}

export async function inspectInventoryUpload(
  bytes: Buffer,
  mime: string,
  media: "image" | "video" | "document",
) {
  const limit =
    media === "image"
      ? MAX_IMAGE_BYTES
      : mime === "text/plain"
        ? MAX_TEXT_BYTES
        : media === "document"
          ? MAX_DOCUMENT_BYTES
          : maxFileBytes();
  if (!bytes.length) throw new DomainError("FILE_EMPTY", 400);
  if (bytes.length > Math.min(limit, maxFileBytes()))
    throw new DomainError("FILE_TOO_LARGE", 413);
  if (media === "image") {
    await mediaImageRendition(bytes, mime, { maxSide: 320, format: "webp" });
    return { distributionSafe: true };
  }
  if (media === "video" && mime === "video/mp4" && isMp4(bytes)) {
    return { distributionSafe: false };
  }
  if (media === "document") {
    if (mime === "text/plain" && isPlainText(bytes))
      return { distributionSafe: true };
    if (mime === "application/pdf" && isPdf(bytes))
      return { distributionSafe: false };
  }
  throw new DomainError("FILE_TYPE_NOT_ALLOWED", 415);
}
