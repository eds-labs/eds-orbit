import { describe, expect, it } from "vitest";
import { solidRaster } from "../../../packages/creative/src/raster.ts";
import { fileBytesMatchType } from "../src/platform/files/files.ts";
import {
  inspectInventoryUpload,
  mediaImageRendition,
} from "../src/modules/inventory/media-formats.ts";

describe("Inventory media validation", () => {
  it("validates stored raster bytes before deriving a metadata-free thumbnail", async () => {
    const { bytes } = await solidRaster("#195892", 48, 32);
    const original = Buffer.from(bytes);
    expect(await inspectInventoryUpload(bytes, "image/png", "image")).toEqual({
      distributionSafe: true,
    });
    const output = await mediaImageRendition(bytes, "image/png", {
      maxSide: 32,
      format: "webp",
    });
    expect(fileBytesMatchType("image/webp", output)).toBe(true);
    expect(bytes).toEqual(original);
    await expect(
      inspectInventoryUpload(bytes, "image/jpeg", "image"),
    ).rejects.toMatchObject({ status: 415 });
    await expect(
      inspectInventoryUpload(bytes.subarray(0, 24), "image/png", "image"),
    ).rejects.toMatchObject({ status: 415 });
  });

  it("rejects raster dimensions beyond the app's bound before decoding image content", async () => {
    const { bytes } = await solidRaster("#195892", 9001, 1);
    await expect(
      inspectInventoryUpload(bytes, "image/png", "image"),
    ).rejects.toMatchObject({ status: 415 });
  });

  it("accepts bounded Unicode text and internal PDFs, refuses a mismatched declared type", async () => {
    await expect(
      inspectInventoryUpload(
        Buffer.from("Maße: 22 µm"),
        "text/plain",
        "document",
      ),
    ).resolves.toEqual({ distributionSafe: true });
    await expect(
      inspectInventoryUpload(
        Buffer.from("%PDF-1.6\n%%EOF\n"),
        "application/pdf",
        "document",
      ),
    ).resolves.toEqual({ distributionSafe: false });
    await expect(
      inspectInventoryUpload(
        Buffer.from("%PDF-1.6\nIncomplete"),
        "application/pdf",
        "document",
      ),
    ).rejects.toMatchObject({ status: 415 });
    await expect(
      inspectInventoryUpload(
        Buffer.from([0xff, 0xfd]),
        "text/plain",
        "document",
      ),
    ).rejects.toMatchObject({ status: 415 });
    await expect(
      inspectInventoryUpload(
        Buffer.alloc(2 * 1024 * 1024 + 1),
        "text/plain",
        "document",
      ),
    ).rejects.toMatchObject({ status: 413 });
    expect(fileBytesMatchType("__proto__", Buffer.from("data"))).toBe(false);
  });

  it("requires a bounded MP4 container structure and keeps original videos internal", async () => {
    const box = (type: string, content: Buffer) => {
      const header = Buffer.alloc(8);
      header.writeUInt32BE(8 + content.length);
      header.write(type, 4, "ascii");
      return Buffer.concat([header, content]);
    };
    const ftyp = box("ftyp", Buffer.from("isom0000"));
    const video = Buffer.concat([
      ftyp,
      box("moov", Buffer.alloc(0)),
      box("mdat", Buffer.from("test")),
    ]);
    await expect(
      inspectInventoryUpload(video, "video/mp4", "video"),
    ).resolves.toEqual({ distributionSafe: false });
    await expect(
      inspectInventoryUpload(ftyp, "video/mp4", "video"),
    ).rejects.toMatchObject({ status: 415 });
  });
});
