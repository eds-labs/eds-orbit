import { createHash } from "node:crypto";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesXRechnungArtifact,
  salesXRechnungProfile,
  type SalesXRechnungArtifact,
  type SalesXRechnungDocumentParams,
  type SalesXRechnungView,
} from "../../../../../packages/schemas/src/sales-xrechnung.ts";
import { audit, create, DomainError, hash } from "../../shared.ts";
import { assertSalesInvoiceCorrectionRead } from "../finance/contract.ts";
import { SALES_XRECHNUNG_KIND } from "./manifest.ts";
import {
  frozenXRechnungSource,
  xrechnungCorrectionLines,
  xrechnungDocument,
  xrechnungPilotEnabled,
} from "./xrechnung-source.ts";
import {
  renderXRechnung,
  XRechnungXmlError,
  type XRechnungDocument,
} from "./xrechnung-xml.ts";
import {
  XRECHNUNG_RULES_RELEASE,
  XRECHNUNG_VALIDATOR_VERSION,
  XRechnungValidatorUnavailable,
  validateXRechnung,
} from "./xrechnung-validator.ts";

type DocumentKey = Pick<
  SalesXRechnungDocumentParams,
  "id" | "kind" | "documentId"
>;
type Validation = Awaited<ReturnType<typeof validateXRechnung>>;
type ScopedDocument = {
  sourceHash: string;
  number: string;
  document: XRechnungDocument;
};

const artifactData = z.object({
  originalInvoiceId: z.uuid(),
  profile: z.literal(salesXRechnungProfile),
  validator: z.literal(XRECHNUNG_VALIDATOR_VERSION),
  rules: z.literal(XRECHNUNG_RULES_RELEASE),
  sourceHash: z.string().regex(/^[a-f0-9]{64}$/u),
  artifact: salesXRechnungArtifact.extend({
    status: z.enum(["valid", "invalid"]),
    sha256: z.string().regex(/^[a-f0-9]{64}$/u),
  }),
  xml: z.string().max(512 * 1024),
});

type StoredArtifact = z.output<typeof artifactData>;

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const correctionSelect = {
  id: true,
  number: true,
  issueDate: true,
  reason: true,
  currency: true,
  kind: true,
  taxTreatment: true,
  lines: true,
  netMicros: true,
  taxMicros: true,
  appliedAmountMicros: true,
  customerCreditAmountMicros: true,
} as const;
type CorrectionRow = {
  id: string;
  number: string;
  issueDate: Date;
  reason: string;
  currency: string;
  kind: string;
  taxTreatment: string;
  lines: unknown;
  netMicros: bigint;
  taxMicros: bigint;
  appliedAmountMicros: bigint;
  customerCreditAmountMicros: bigint;
};

function correctionSource(row: CorrectionRow) {
  if (
    row.kind !== "quantity" ||
    row.currency !== "EUR" ||
    row.taxTreatment !== "original_tax" ||
    row.netMicros <= 0n ||
    row.taxMicros < 0n ||
    row.appliedAmountMicros !== row.netMicros + row.taxMicros ||
    row.customerCreditAmountMicros !== 0n ||
    row.netMicros % 10_000n !== 0n ||
    row.taxMicros % 10_000n !== 0n
  )
    return null;
  const lines = xrechnungCorrectionLines.safeParse(row.lines);
  return lines.success ? { ...row, lines: lines.data } : null;
}

async function readInvoice(tx: DbTx, scope: Scope, id: string) {
  const invoice = await tx.financeIssuedInvoice.findFirst({
    where: { ...tenant(scope), id },
    select: { id: true, number: true, snapshot: true, sha256: true },
  });
  if (!invoice) throw new DomainError("NOT_FOUND", 404);
  return invoice;
}

function requirePilot(scope: Scope) {
  if (!xrechnungPilotEnabled(scope))
    throw new DomainError("SALES_XRECHNUNG_PILOT_UNAVAILABLE", 404);
}

async function source(
  tx: DbTx,
  scope: Scope,
  key: DocumentKey,
): Promise<ScopedDocument> {
  requirePilot(scope);
  if (key.kind === "invoice" && key.id !== key.documentId)
    throw new DomainError("NOT_FOUND", 404);
  if (key.kind === "correction")
    await assertSalesInvoiceCorrectionRead(tx, scope);

  const invoice = await readInvoice(tx, scope, key.id);
  const parsed = frozenXRechnungSource.safeParse(invoice.snapshot);
  if (!parsed.success)
    throw new DomainError("SALES_XRECHNUNG_SOURCE_INELIGIBLE", 409);
  const commonHash = {
    number: invoice.number,
    snapshot: parsed.data,
    pdfSha256: invoice.sha256,
  };
  if (key.kind === "invoice")
    return {
      sourceHash: hash(commonHash),
      number: invoice.number,
      document: xrechnungDocument(parsed.data, invoice.number),
    };

  const row = await tx.salesInvoiceCorrection.findFirst({
    where: { ...tenant(scope), id: key.documentId, originalInvoiceId: key.id },
    select: correctionSelect,
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  const correction = correctionSource(row);
  if (!correction)
    throw new DomainError("SALES_XRECHNUNG_SOURCE_INELIGIBLE", 409);
  const document = xrechnungDocument(parsed.data, invoice.number, correction);
  return {
    sourceHash: hash({ invoice: commonHash, document }),
    number: correction.number,
    document,
  };
}

function xmlHash(xml: string) {
  return createHash("sha256").update(xml, "utf8").digest("hex");
}

function artifactWhere(scope: Scope, id: string) {
  return {
    ...tenant(scope),
    kind: SALES_XRECHNUNG_KIND,
    AND: [
      { data: { path: ["originalInvoiceId"], equals: id } },
      { data: { path: ["profile"], equals: salesXRechnungProfile } },
      { data: { path: ["validator"], equals: XRECHNUNG_VALIDATOR_VERSION } },
      { data: { path: ["rules"], equals: XRECHNUNG_RULES_RELEASE } },
    ],
  };
}

async function storedArtifact(
  tx: DbTx,
  scope: Scope,
  key: DocumentKey,
  sourceHash: string,
): Promise<StoredArtifact | null> {
  const row = await tx.entity.findFirst({
    where: {
      ...artifactWhere(scope, key.id),
      AND: [
        ...artifactWhere(scope, key.id).AND,
        { data: { path: ["artifact", "kind"], equals: key.kind } },
        { data: { path: ["artifact", "documentId"], equals: key.documentId } },
      ],
    },
    select: { data: true },
  });
  if (!row) return null;
  const parsed = artifactData.safeParse(row.data);
  if (
    !parsed.success ||
    parsed.data.sourceHash !== sourceHash ||
    xmlHash(parsed.data.xml) !== parsed.data.artifact.sha256
  )
    throw new DomainError("SALES_XRECHNUNG_ARCHIVE_CONFLICT", 409);
  return parsed.data;
}

async function correctionReadAllowed(tx: DbTx, scope: Scope) {
  try {
    await assertSalesInvoiceCorrectionRead(tx, scope);
    return true;
  } catch (error) {
    if (error instanceof DomainError && [403, 404].includes(error.status))
      return false;
    throw error;
  }
}

export async function readXRechnungStatus(
  tx: DbTx,
  scope: Scope,
  id: string,
): Promise<SalesXRechnungView> {
  const invoice = await readInvoice(tx, scope, id);
  const active = xrechnungPilotEnabled(scope);
  const eligible =
    active && frozenXRechnungSource.safeParse(invoice.snapshot).success;
  const fallback: SalesXRechnungArtifact = {
    kind: "invoice",
    documentId: id,
    status: eligible ? "not_exported" : "not_eligible",
    issues: [],
  };
  if (!eligible)
    return {
      active,
      invoice: fallback,
      corrections: [],
      profile: salesXRechnungProfile,
    };

  const showCorrections = await correctionReadAllowed(tx, scope);
  const rows = showCorrections
    ? await tx.salesInvoiceCorrection.findMany({
        where: { ...tenant(scope), originalInvoiceId: id },
        select: correctionSelect,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      })
    : [];
  const archived = await tx.entity.findMany({
    where: {
      ...artifactWhere(scope, id),
      ...(showCorrections
        ? {}
        : {
            AND: [
              ...artifactWhere(scope, id).AND,
              { data: { path: ["artifact", "kind"], equals: "invoice" } },
            ],
          }),
    },
    select: { data: true },
  });
  const statuses = new Map(
    archived.map(({ data }) => {
      const { artifact, xml } = artifactData.parse(data);
      return [
        `${artifact.kind}:${artifact.documentId}`,
        xmlHash(xml) === artifact.sha256
          ? artifact
          : {
              ...artifact,
              status: "invalid" as const,
              issues: [
                {
                  code: "SALES_XRECHNUNG_ARCHIVE_CONFLICT",
                  severity: "error" as const,
                  message: "The archived XML checksum does not match.",
                },
              ],
            },
      ];
    }),
  );
  return {
    active,
    profile: salesXRechnungProfile,
    invoice: statuses.get(`invoice:${id}`) ?? fallback,
    corrections: rows.map(
      (row) =>
        statuses.get(`correction:${row.id}`) ?? {
          kind: "correction",
          documentId: row.id,
          status: correctionSource(row) ? "not_exported" : "not_eligible",
          issues: [],
        },
    ),
  };
}

export async function prepareXRechnungExport(
  tx: DbTx,
  scope: Scope,
  key: DocumentKey,
) {
  const current = await source(tx, scope, key);
  const stored = await storedArtifact(tx, scope, key, current.sourceHash);
  if (stored) return { kind: "existing" as const, artifact: stored.artifact };
  try {
    return {
      kind: "prepared" as const,
      sourceHash: current.sourceHash,
      xml: renderXRechnung(current.document),
    };
  } catch (error) {
    if (error instanceof XRechnungXmlError)
      throw new DomainError("SALES_XRECHNUNG_SOURCE_INELIGIBLE", 409);
    throw error;
  }
}

export async function checkXRechnung(xml: string) {
  try {
    return await validateXRechnung(xml);
  } catch (error) {
    if (error instanceof XRechnungValidatorUnavailable)
      throw new DomainError("SALES_XRECHNUNG_VALIDATOR_UNAVAILABLE", 503);
    throw error;
  }
}

export async function archiveXRechnung(
  tx: DbTx,
  scope: Scope,
  key: DocumentKey,
  prepared: { sourceHash: string; xml: string },
  result: Validation,
) {
  const lock = `sales:xrechnung:${scope.projectId}:${key.kind}:${key.documentId}:${salesXRechnungProfile}:${XRECHNUNG_VALIDATOR_VERSION}:${XRECHNUNG_RULES_RELEASE}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;
  const current = await source(tx, scope, key);
  if (current.sourceHash !== prepared.sourceHash)
    throw new DomainError("SALES_XRECHNUNG_ARCHIVE_CONFLICT", 409);
  const existing = await storedArtifact(tx, scope, key, current.sourceHash);
  if (existing) return existing.artifact;

  const artifact = artifactData.shape.artifact.parse({
    kind: key.kind,
    documentId: key.documentId,
    status: result.accepted ? "valid" : "invalid",
    sha256: xmlHash(prepared.xml),
    issues: result.issues,
  });
  await create(
    tx,
    scope,
    SALES_XRECHNUNG_KIND,
    artifactData.parse({
      originalInvoiceId: key.id,
      profile: salesXRechnungProfile,
      validator: XRECHNUNG_VALIDATOR_VERSION,
      rules: XRECHNUNG_RULES_RELEASE,
      sourceHash: current.sourceHash,
      artifact,
      xml: prepared.xml,
    }),
  );
  await audit(tx, scope, "sales.xrechnung.checked", key.documentId, {
    originalInvoiceId: key.id,
    kind: key.kind,
    profile: salesXRechnungProfile,
    sha256: artifact.sha256,
    status: artifact.status,
  });
  return artifact;
}

export async function downloadXRechnung(
  tx: DbTx,
  scope: Scope,
  key: DocumentKey,
) {
  const current = await source(tx, scope, key);
  const stored = await storedArtifact(tx, scope, key, current.sourceHash);
  if (stored?.artifact.status !== "valid")
    throw new DomainError("SALES_XRECHNUNG_EXPORT_NOT_AVAILABLE", 404);
  return {
    filename: `${current.number.replace(/[^A-Za-z0-9._-]/gu, "-")}.xrechnung.xml`,
    xml: stored.xml,
    sha256: stored.artifact.sha256,
  };
}
