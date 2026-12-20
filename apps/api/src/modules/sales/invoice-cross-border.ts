import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { SalesLineTaxEvidence } from "../../../../../packages/schemas/src/sales-tax.ts";
import {
  crossBorderEvidenceInput,
  type CrossBorderInvoiceStatus,
} from "../../../../../packages/schemas/src/sales-cross-border-evidence.ts";
import { parcelInput } from "../../../../../packages/schemas/src/customer-shipping.ts";
import { salesOrderConfirmationIssuer } from "../../../../../packages/schemas/src/sales-order-confirmation.ts";
import { storeGeneratedPdf } from "../../platform/files/files.ts";
import { audit, DomainError } from "../../shared.ts";
import { canPostIssuedDocument } from "../finance/contract.ts";
import { resolveTaxClassRate } from "../inventory/contract.ts";
import {
  readIntraCommunityVat,
  requireCrossBorderEnabled,
  supportedCrossBorderTreatment,
  type CrossBorderTaxTreatment,
} from "./cross-border-tax.ts";
import {
  readDeliveryTaxSource,
  type DeliveryTaxSource,
} from "./invoice-drafts.ts";
import type { ViesResult } from "./vies.ts";

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const required = () =>
  new DomainError("SALES_CROSS_BORDER_EVIDENCE_REQUIRED", 409);
const day = (value: string) => new Date(value + "T00:00:00Z");
const asDay = (value: Date) => value.toISOString().slice(0, 10);

function territoryNeedsReview(country: string, postalCode: string | undefined) {
  const postal =
    postalCode
      ?.toUpperCase()
      .replace(/^([A-Z]{2}-)/u, "")
      .trim() ?? "";
  switch (country) {
    case "GB":
      return !postal || /^BT/u.test(postal);
    case "ES":
      return !postal || /^(35|38|51|52)/u.test(postal);
    case "FI":
      return !postal || /^22/u.test(postal);
    case "FR":
      return !postal || /^(97|98)/u.test(postal);
    case "IT":
      return !postal || /^(22061|23041)$/u.test(postal);
    case "MC":
      return true;
    default:
      return false;
  }
}

async function lockEvidence(tx: DbTx, scope: Scope, deliveryId: string) {
  const key = [
    "sales-cross-border",
    scope.workspaceId,
    scope.projectId,
    deliveryId,
  ].join(":");
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

function requiredTreatment(source: DeliveryTaxSource) {
  if (!source.taxContext || !source.destination)
    throw new DomainError("SALES_CROSS_BORDER_DESTINATION_UNVERIFIED", 422);
  const treatment = supportedCrossBorderTreatment({
    ...source,
    taxContext: source.taxContext,
  });
  if (!treatment)
    throw new DomainError("SALES_CROSS_BORDER_TAX_CONTEXT_INVALID", 422);
  return treatment;
}

async function checkShipmentTerritory(
  tx: DbTx,
  scope: Scope,
  delivery: DeliveryTaxSource,
) {
  const shipments = await tx.financeShipment.findMany({
    where: {
      ...tenant(scope),
      deliveryId: delivery.id,
      bookingState: "booked",
      originShipmentId: null,
    },
    select: { parcel: true },
  });
  const country = delivery.destination?.country;
  if (!country)
    throw new DomainError("SALES_CROSS_BORDER_DESTINATION_UNVERIFIED", 422);
  if (
    !shipments.length &&
    territoryNeedsReview(country, delivery.shippingPostalCode)
  )
    throw new DomainError("SALES_CROSS_BORDER_DESTINATION_UNVERIFIED", 422);
  for (const { parcel } of shipments) {
    const actual = parcelInput.safeParse(parcel);
    if (
      !actual.success ||
      actual.data.sender.country !== "DE" ||
      /^(27498|78266)$/u.test(actual.data.sender.postalCode) ||
      actual.data.recipient.country !== country ||
      territoryNeedsReview(country, actual.data.recipient.postalCode)
    )
      throw new DomainError("SALES_CROSS_BORDER_DESTINATION_UNVERIFIED", 422);
  }
}

export function viesEnabled(scope: Scope) {
  return loadConfig().ORBIT_SALES_VIES_PROJECT_ID === scope.projectId;
}

async function ensureFinance(tx: DbTx, scope: Scope) {
  if (!(await canPostIssuedDocument(tx, scope)))
    throw new DomainError("FORBIDDEN", 403);
}

async function readEvidence(
  tx: DbTx,
  scope: Scope,
  delivery: DeliveryTaxSource,
) {
  const treatment = requiredTreatment(delivery);
  await checkShipmentTerritory(tx, scope, delivery);
  const vat =
    treatment === "intra_community"
      ? await readIntraCommunityVat(tx, scope, delivery.partnerId)
      : null;
  const rows = await tx.salesCrossBorderEvidence.findMany({
    where: { ...tenant(scope), deliveryId: delivery.id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  const fileIds = rows.flatMap(({ fileId }) => (fileId ? [fileId] : []));
  const files = fileIds.length
    ? await tx.file.findMany({
        where: {
          ...tenant(scope),
          id: { in: fileIds },
          moduleId: "sales",
          deletedAt: null,
        },
        select: { id: true },
      })
    : [];
  const liveFiles = new Set(files.map(({ id }) => id));
  const transport = rows.find(
    (row) =>
      row.kind === (treatment === "export" ? "export" : "transport") &&
      row.fileId &&
      liveFiles.has(row.fileId),
  );
  const vatRows = vat
    ? rows.filter(
        (row) =>
          row.partnerId === delivery.partnerId &&
          row.vatVersion === vat.version,
      )
    : [];
  const decision = vatRows.find(
    (row) =>
      asDay(row.observedOn) === delivery.deliveredOn &&
      (row.kind === "vies_valid" ||
        row.kind === "vies_invalid" ||
        (row.kind === "vat_official" &&
          row.fileId &&
          liveFiles.has(row.fileId))),
  );
  const vatStatus =
    treatment === "export"
      ? "not_required"
      : decision?.kind === "vies_invalid"
        ? "invalid"
        : decision
          ? "valid"
          : vatRows[0]?.kind === "vies_unavailable"
            ? "unavailable"
            : "missing";
  return { transport, vat, decision, vatStatus } as const;
}

export async function readCrossBorderInvoiceStatus(
  tx: DbTx,
  scope: Scope,
  deliveries: DeliveryTaxSource[],
  treatment: CrossBorderTaxTreatment,
): Promise<CrossBorderInvoiceStatus> {
  requireCrossBorderEnabled(scope);
  const options = await Promise.all(
    deliveries.map(async (delivery) => {
      const { transport, decision, vatStatus } = await readEvidence(
        tx,
        scope,
        delivery,
      );
      const deliveredOn = day(delivery.deliveredOn);
      deliveredOn.setUTCMonth(deliveredOn.getUTCMonth() + 1, 15);
      return {
        id: delivery.id,
        reference: delivery.reference,
        deliveredOn: delivery.deliveredOn,
        ...(treatment === "intra_community" && {
          invoiceBy: asDay(deliveredOn),
        }),
        vatStatus,
        transportConfirmed: Boolean(transport),
        ...(transport && { transportEvidenceId: transport.id }),
        ...(decision?.fileId && { vatEvidenceId: decision.id }),
      };
    }),
  );
  return {
    treatment,
    mayRecordEvidence: await canPostIssuedDocument(tx, scope),
    onlineVatCheck: viesEnabled(scope),
    deliveries: options,
  };
}

export async function requireCrossBorderInvoiceEvidence(
  tx: DbTx,
  scope: Scope,
  deliveries: DeliveryTaxSource[],
  treatment: CrossBorderTaxTreatment,
  rawIssuer: unknown,
  lock = false,
) {
  requireCrossBorderEnabled(scope);
  const issuer = salesOrderConfirmationIssuer.parse(rawIssuer);
  if (
    issuer.address.country !== "DE" ||
    (treatment === "intra_community" &&
      !/^DE[0-9]{9}$/u.test(issuer.vatId?.replaceAll(" ", "") ?? ""))
  )
    throw new DomainError("SALES_CROSS_BORDER_ISSUER_INVALID", 422);
  if (!deliveries.length) throw required();
  if (lock) {
    for (const id of [
      ...new Set(deliveries.map((delivery) => delivery.id)),
    ].sort())
      await lockEvidence(tx, scope, id);
  }
  const evidence = await Promise.all(
    deliveries.map(async (delivery) => {
      if (requiredTreatment(delivery) !== treatment) throw required();
      const found = await readEvidence(tx, scope, delivery);
      if (
        !found.transport ||
        (treatment === "intra_community" && found.vatStatus !== "valid")
      )
        throw required();
      return {
        deliveryId: delivery.id,
        deliveredOn: delivery.deliveredOn,
        proofId: found.transport.id,
        ...(found.decision && { vatEvidenceId: found.decision.id }),
        ...(found.vat && { buyerVatId: found.vat.number }),
      };
    }),
  );
  const buyerVatId = evidence[0]?.buyerVatId;
  if (evidence.some((record) => record.buyerVatId !== buyerVatId))
    throw required();
  return {
    treatment,
    dispatchCountry: "DE",
    destinationCountry: deliveries[0]!.taxContext!.countryCode,
    ...(buyerVatId && { buyerVatId }),
    deliveries: evidence.map(({ buyerVatId: _, ...record }) => record),
  };
}

export async function verifyManagedInvoiceRates(
  tx: DbTx,
  scope: Scope,
  deliveries: DeliveryTaxSource[],
  lines: readonly { deliveryId?: string; lineId: string }[],
  anchor?: string,
) {
  const sources = new Map(
    deliveries.map((delivery) => [delivery.id, delivery] as const),
  );
  for (const line of lines) {
    const delivery = sources.get(line.deliveryId ?? anchor ?? "");
    const position = delivery?.lineEvidence.find(
      ({ lineId }) => lineId === line.lineId,
    );
    if (!delivery?.taxContext || !position?.referenced) continue;
    const evidence = position.evidence;
    if (
      !evidence?.classId ||
      evidence.treatment !== "taxable" ||
      evidence.status !== "resolved"
    )
      throw new DomainError("SALES_INVOICE_TAX_RATE_UNVERIFIED", 409);
    const rate = await resolveTaxClassRate(tx, scope, {
      taxClassId: evidence.classId,
      countryCode: evidence.countryCode,
      on: delivery.deliveredOn,
      includeArchived: true,
    });
    if (!rate || rate.basisPoints !== evidence.basisPoints)
      throw new DomainError("SALES_INVOICE_TAX_RATE_CHANGED", 409);
  }
}

export async function verifyNonDeliveryInvoiceRates(
  tx: DbTx,
  scope: Scope,
  lines: readonly { taxEvidence?: SalesLineTaxEvidence | undefined }[],
  on: string,
) {
  for (const { taxEvidence } of lines) {
    if (!taxEvidence?.classId || taxEvidence.treatment !== "taxable") continue;
    const rate = await resolveTaxClassRate(tx, scope, {
      taxClassId: taxEvidence.classId,
      countryCode: taxEvidence.countryCode,
      on,
      includeArchived: true,
    });
    if (!rate || rate.basisPoints !== taxEvidence.basisPoints)
      throw new DomainError("SALES_INVOICE_TAX_RATE_CHANGED", 409);
  }
}

async function record(
  tx: DbTx,
  scope: Scope,
  deliveryId: string,
  input: {
    kind: string;
    observedOn: string;
    reference?: string | undefined;
    fileId?: string;
    partnerId?: string;
    vatVersion?: number;
  },
) {
  const { observedOn, ...evidence } = input;
  const id = randomUUID();
  await tx.salesCrossBorderEvidence.create({
    data: {
      ...tenant(scope),
      ...evidence,
      id,
      deliveryId,
      observedOn: day(observedOn),
      createdBy: scope.userId,
    },
  });
  await audit(tx, scope, "sales.cross_border_evidence.recorded", id, {
    deliveryId,
    kind: evidence.kind,
  });
  return id;
}

export async function recordOfficialEvidence(
  tx: DbTx,
  scope: Scope,
  deliveryId: string,
  value: unknown,
) {
  await ensureFinance(tx, scope);
  requireCrossBorderEnabled(scope);
  const input = crossBorderEvidenceInput.parse(value);
  await lockEvidence(tx, scope, deliveryId);
  const delivery = await readDeliveryTaxSource(tx, scope, deliveryId);
  const treatment = requiredTreatment(delivery);
  await checkShipmentTerritory(tx, scope, delivery);
  const vat =
    input.kind === "vat_official" && treatment === "intra_community"
      ? await readIntraCommunityVat(tx, scope, delivery.partnerId)
      : null;
  if (input.kind === "vat_official" && !vat) throw required();
  const file = await storeGeneratedPdf(tx, scope, {
    moduleId: "sales",
    name: input.filename,
    bytes: Buffer.from(input.pdfBase64, "base64"),
  });
  const id = await record(tx, scope, deliveryId, {
    kind: vat
      ? "vat_official"
      : treatment === "export"
        ? "export"
        : "transport",
    observedOn: delivery.deliveredOn,
    reference: input.reference,
    fileId: file.id,
    ...(vat && { partnerId: delivery.partnerId, vatVersion: vat.version }),
  });
  return { id, status: "recorded" as const };
}

export async function planViesCheck(
  tx: DbTx,
  scope: Scope,
  deliveryId: string,
  issuerReleaseId: string,
) {
  await ensureFinance(tx, scope);
  requireCrossBorderEnabled(scope);
  if (!viesEnabled(scope)) throw new DomainError("SALES_VIES_NOT_ENABLED", 409);
  const delivery = await readDeliveryTaxSource(tx, scope, deliveryId);
  if (requiredTreatment(delivery) !== "intra_community") throw required();
  await checkShipmentTerritory(tx, scope, delivery);
  const vat = await readIntraCommunityVat(tx, scope, delivery.partnerId);
  if (!vat) throw required();
  const release = await tx.financeIssuerRelease.findFirst({
    where: { ...tenant(scope), id: issuerReleaseId },
    select: { snapshot: true, approvedBy: true },
  });
  const issuer = salesOrderConfirmationIssuer.safeParse(release?.snapshot);
  const issuerVat = issuer.data?.vatId?.replaceAll(" ", "");
  if (
    !release?.approvedBy ||
    !issuer.success ||
    issuer.data.address.country !== "DE" ||
    !issuerVat ||
    !/^DE[0-9]{9}$/u.test(issuerVat)
  )
    throw new DomainError("SALES_CROSS_BORDER_ISSUER_INVALID", 422);
  return {
    vat: vat.number,
    version: vat.version,
    partnerId: delivery.partnerId,
    issuerVat,
  };
}

export async function recordViesCheck(
  tx: DbTx,
  scope: Scope,
  deliveryId: string,
  issuerReleaseId: string,
  expected: Awaited<ReturnType<typeof planViesCheck>>,
  result: ViesResult,
) {
  await lockEvidence(tx, scope, deliveryId);
  const actual = await planViesCheck(tx, scope, deliveryId, issuerReleaseId);
  if (
    actual.vat !== expected.vat ||
    actual.version !== expected.version ||
    actual.issuerVat !== expected.issuerVat ||
    actual.partnerId !== expected.partnerId
  )
    throw new DomainError("SALES_CROSS_BORDER_VAT_CHANGED", 409);
  const id = await record(tx, scope, deliveryId, {
    kind:
      result.status === "valid"
        ? "vies_valid"
        : result.status === "invalid"
          ? "vies_invalid"
          : "vies_unavailable",
    observedOn: result.status === "unavailable" ? asDay(new Date()) : result.on,
    ...(result.status !== "unavailable" && { reference: result.reference }),
    partnerId: actual.partnerId,
    vatVersion: actual.version,
  });
  return { id, status: result.status };
}

export async function evidenceFileId(tx: DbTx, scope: Scope, raw: unknown) {
  await ensureFinance(tx, scope);
  const id = z.uuid().parse(raw);
  const row = await tx.salesCrossBorderEvidence.findFirst({
    where: { ...tenant(scope), id },
    select: { fileId: true },
  });
  if (!row?.fileId) throw new DomainError("NOT_FOUND", 404);
  return { id: row.fileId, scope };
}
