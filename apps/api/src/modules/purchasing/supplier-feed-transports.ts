import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import {
  supplierFeedFixtureByteLimit,
  supplierFeedFormat,
  supplierFeedTransport,
  type SupplierFeedFormat,
  type SupplierFeedTransport,
} from "../../../../../packages/schemas/src/supplier-feed-profiles.ts";
import { supplierCsvByteLimit } from "../../../../../packages/schemas/src/supplier-import-preview.ts";
import { DomainError } from "../../shared.ts";

const DOCUMENT_BASE64_LIMIT = 4 * Math.ceil(supplierCsvByteLimit / 3);
const RETRIEVAL_DEADLINE_MS = 250;

const fixtureDocument = z.strictObject({
  format: supplierFeedFormat,
  base64: z.string().min(1),
});
const fixtureFields = {
  version: supplierFeedTransport.shape.version,
  delayMs: z.int().min(0).max(1000).optional(),
  document: fixtureDocument.optional(),
};
const transportFixture = z.discriminatedUnion("transport", [
  z.strictObject({
    ...fixtureFields,
    transport: z.literal("api"),
    status: z.int().min(100).max(599),
  }),
  z.strictObject({
    ...fixtureFields,
    transport: z.literal("sftp"),
    result: z.enum([
      "downloaded",
      "temporarily_unavailable",
      "missing_file",
      "access_denied",
    ]),
  }),
  z.strictObject({
    ...fixtureFields,
    transport: z.literal("edi"),
    delivery: z.enum(["delivered", "pending", "rejected"]),
  }),
]);

type TransportFixture = z.output<typeof transportFixture>;

function invalidFixture(): never {
  throw new DomainError("SUPPLIER_FEED_FIXTURE_INVALID", 422);
}

function fixtureTooLarge(): never {
  throw new DomainError("SUPPLIER_FEED_FIXTURE_TOO_LARGE", 413);
}

function readFixture(bytes: Uint8Array): TransportFixture {
  if (bytes.byteLength > supplierFeedFixtureByteLimit) fixtureTooLarge();
  let envelope: unknown;
  try {
    const json = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    envelope = JSON.parse(json);
  } catch {
    invalidFixture();
  }
  const parsed = transportFixture.safeParse(envelope);
  if (!parsed.success) invalidFixture();
  return parsed.data;
}

function readDocument(document: z.output<typeof fixtureDocument>) {
  const { base64 } = document;
  if (base64.length > DOCUMENT_BASE64_LIMIT) fixtureTooLarge();
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length > supplierCsvByteLimit) fixtureTooLarge();
  if (bytes.toString("base64") !== base64) invalidFixture();
  return base64;
}

function fixtureOutcome(fixture: TransportFixture) {
  switch (fixture.transport) {
    case "api":
      if (fixture.status === 200) return "success";
      if ([408, 425, 429].includes(fixture.status) || fixture.status >= 500)
        return "temporary";
      break;
    case "sftp":
      if (fixture.result === "downloaded") return "success";
      if (fixture.result === "temporarily_unavailable") return "temporary";
      break;
    case "edi":
      if (fixture.delivery === "delivered") return "success";
      if (fixture.delivery === "pending") return "temporary";
      break;
  }
  return "refused";
}

async function waitForFixture(delayMs: number | undefined) {
  if (!delayMs) return;
  const signal = AbortSignal.timeout(RETRIEVAL_DEADLINE_MS);
  try {
    await wait(delayMs, undefined, { signal });
  } catch (error) {
    if (signal.aborted)
      throw new DomainError("SUPPLIER_FEED_FETCH_TIMEOUT", 504);
    throw error;
  }
}

/** Interpret a scoped local fixture. No branch resolves a remote destination. */
export async function readSupplierFeedFixture(
  bytes: Uint8Array,
  transport: SupplierFeedTransport,
  format: SupplierFeedFormat,
): Promise<string> {
  const fixture = readFixture(bytes);
  if (
    fixture.transport !== transport.kind ||
    fixture.version !== transport.version
  )
    invalidFixture();

  const outcome = fixtureOutcome(fixture);
  if (outcome === "success") {
    if (fixture.document?.format !== format) invalidFixture();
    const base64 = readDocument(fixture.document);
    await waitForFixture(fixture.delayMs);
    return base64;
  }

  if (fixture.document) invalidFixture();
  await waitForFixture(fixture.delayMs);
  if (outcome === "temporary")
    throw new DomainError("SUPPLIER_FEED_FETCH_TEMPORARY", 503);
  throw new DomainError("SUPPLIER_FEED_TRANSPORT_REFUSED", 422);
}
