import { describe, expect, it, vi } from "vitest";
import { supplierFeedFixtureByteLimit } from "../../../packages/schemas/src/supplier-feed-profiles.ts";
import { supplierCsvByteLimit } from "../../../packages/schemas/src/supplier-import-preview.ts";
import { readSupplierFeedFixture } from "../src/modules/purchasing/supplier-feed-transports.ts";

type TransportKind = Parameters<typeof readSupplierFeedFixture>[1]["kind"];

const csvDocument = {
  format: "csv",
  base64: Buffer.from("sku,quantity\nTEST-01,2.50").toString("base64"),
};
const xmlDocument = {
  format: "xml",
  base64: Buffer.from(
    "<supplierData><row><sku>TEST-01</sku></row></supplierData>",
  ).toString("base64"),
};

function read(
  fields: Record<string, unknown>,
  kind: TransportKind,
  format: "csv" | "xml" = "csv",
) {
  return readSupplierFeedFixture(
    Buffer.from(JSON.stringify({ version: 1, transport: kind, ...fields })),
    { kind, version: 1 },
    format,
  );
}

function error(code: string, status: number) {
  return expect.objectContaining({ code, message: code, status });
}

describe("offline supplier feed fixtures", () => {
  it.each([
    ["api", { status: 200 }],
    ["sftp", { result: "downloaded" }],
    ["edi", { delivery: "delivered" }],
  ] as const)(
    "reads the exact bounded %s fixture content",
    async (kind, fields) => {
      await expect(
        read({ ...fields, document: csvDocument }, kind),
      ).resolves.toBe(csvDocument.base64);
      await expect(
        read({ ...fields, delayMs: 1, document: xmlDocument }, kind, "xml"),
      ).resolves.toBe(xmlDocument.base64);
    },
  );

  it.each([
    ["api", { status: 408 }],
    ["api", { status: 425 }],
    ["api", { status: 429 }],
    ["api", { status: 503 }],
    ["sftp", { result: "temporarily_unavailable" }],
    ["edi", { delivery: "pending" }],
  ] as const)("classifies a transient %s outcome", async (kind, fields) => {
    await expect(read(fields, kind)).rejects.toEqual(
      error("SUPPLIER_FEED_FETCH_TEMPORARY", 503),
    );
  });

  it.each([
    ["api", { status: 204 }],
    ["api", { status: 302 }],
    ["api", { status: 401 }],
    ["api", { status: 404 }],
    ["sftp", { result: "missing_file" }],
    ["sftp", { result: "access_denied" }],
    ["edi", { delivery: "rejected" }],
  ] as const)("refuses a permanent %s outcome", async (kind, fields) => {
    await expect(read(fields, kind)).rejects.toEqual(
      error("SUPPLIER_FEED_TRANSPORT_REFUSED", 422),
    );
  });

  it("aborts a slow local read at the fixture deadline", async () => {
    await expect(
      read(
        { result: "downloaded", document: csvDocument, delayMs: 1000 },
        "sftp",
      ),
    ).rejects.toEqual(error("SUPPLIER_FEED_FETCH_TIMEOUT", 504));
  });

  it.each([
    [
      "wrong adapter",
      { transport: "edi", delivery: "delivered", document: csvDocument },
    ],
    ["unsupported version", { version: 2, status: 200, document: csvDocument }],
    ["non-numeric status", { status: "200", document: csvDocument }],
    ["out-of-range status", { status: 600, document: csvDocument }],
    ["unbounded delay", { status: 200, delayMs: 1001, document: csvDocument }],
    ["missing successful document", { status: 200 }],
    ["unexpected failed document", { status: 429, document: csvDocument }],
    ["mismatched format", { status: 200, document: xmlDocument }],
    [
      "invalid base64",
      { status: 200, document: { format: "csv", base64: "X?" } },
    ],
    [
      "noncanonical base64",
      { status: 200, document: { format: "csv", base64: "/x==" } },
    ],
  ] as const)("rejects %s with a content-free error", async (_name, fields) => {
    await expect(read(fields, "api")).rejects.toEqual(
      error("SUPPLIER_FEED_FIXTURE_INVALID", 422),
    );
  });

  it("rejects invalid UTF-8 bytes and malformed JSON", async () => {
    const invalidDocuments = [new Uint8Array([0xc3, 0x28]), Buffer.from("{")];
    for (const bytes of invalidDocuments) {
      await expect(
        readSupplierFeedFixture(bytes, { kind: "api", version: 1 }, "csv"),
      ).rejects.toEqual(error("SUPPLIER_FEED_FIXTURE_INVALID", 422));
    }
  });

  it("refuses destination, credential and nested metadata fields without using fetch", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("Unexpected fetch"));
    try {
      await expect(
        read({ status: 302, url: "https://fixture.invalid" }, "api"),
      ).rejects.toEqual(error("SUPPLIER_FEED_FIXTURE_INVALID", 422));
      await expect(
        read(
          {
            result: "access_denied",
            path: "synthetic.csv",
            credentialId: "fixture",
          },
          "sftp",
        ),
      ).rejects.toEqual(error("SUPPLIER_FEED_FIXTURE_INVALID", 422));
      await expect(
        read(
          {
            delivery: "delivered",
            document: { ...csvDocument, filename: "synthetic.csv" },
          },
          "edi",
        ),
      ).rejects.toEqual(error("SUPPLIER_FEED_FIXTURE_INVALID", 422));
      await expect(
        read({ status: 200, document: csvDocument }, "api"),
      ).resolves.toBe(csvDocument.base64);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      fetch.mockRestore();
    }
  });

  it("bounds both envelope and decoded document byte counts", async () => {
    const limitError = error("SUPPLIER_FEED_FIXTURE_TOO_LARGE", 413);
    await expect(
      readSupplierFeedFixture(
        new Uint8Array(supplierFeedFixtureByteLimit + 1),
        { kind: "api", version: 1 },
        "csv",
      ),
    ).rejects.toEqual(limitError);

    const fullDocument = Buffer.alloc(supplierCsvByteLimit, "a").toString(
      "base64",
    );
    await expect(
      read(
        { status: 200, document: { format: "csv", base64: fullDocument } },
        "api",
      ),
    ).resolves.toBe(fullDocument);

    const largeDocument = Buffer.alloc(supplierCsvByteLimit + 1, "a").toString(
      "base64",
    );
    await expect(
      read(
        { status: 200, document: { format: "csv", base64: largeDocument } },
        "api",
      ),
    ).rejects.toEqual(limitError);
  });
});
