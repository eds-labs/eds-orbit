import { salesShippingMethod } from "../../../../../packages/schemas/src/sales-delivery-details.ts";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { languageCode } from "../../../../../packages/schemas/src/project-settings.ts";
import { salesDeliveryDestination } from "../../../../../packages/schemas/src/sales-delivery-assistant.ts";
import type { SalesOutputKind } from "../../../../../packages/schemas/src/sales-document-output.ts";
import { DomainError } from "../../shared.ts";
import { offerDeliveryDetails } from "./delivery-details.ts";
import {
  deliveryPositionOrderId,
  readDeliverySourceGroups,
  recordedDeliveryPositions,
} from "./delivery-sources.ts";
import { requireModule } from "./gate.ts";
import { bindingFreightLines } from "./freight-agreement.ts";
import { salesLineTotals } from "./line-amounts.ts";
import { orderSource } from "./operations-context.ts";
import {
  readOrderConfirmation,
  readOrderConfirmationPdf,
} from "./order-confirmations.ts";
import { salesDeliveryPdf, salesOfferPdf } from "./pdf.ts";
import { offerSnapshot } from "./service.ts";

const archivedOutputMetadata = z.object({
  recipient: z.object({ name: z.string().trim().min(1) }),
  contentLanguage: languageCode.optional(),
  issueDate: z.unknown().optional(),
});
const deliveryPositions = recordedDeliveryPositions.min(1).max(100);

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

function retained<T>(row: T | null): T {
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return row;
}

function sourceUnavailable(): never {
  throw new DomainError("SALES_DOCUMENT_OUTPUT_UNAVAILABLE", 409);
}

function retainedSnapshot(raw: unknown) {
  const snapshot = offerSnapshot.safeParse(raw);
  return snapshot.success ? snapshot.data : sourceUnavailable();
}

function render(makePdf: () => Buffer) {
  try {
    return makePdf();
  } catch (error) {
    if (error instanceof Error && error.message === "PDF_CHARACTER_UNSUPPORTED")
      throw new DomainError("SALES_DOCUMENT_OUTPUT_CHARACTER_UNSUPPORTED", 422);
    throw error;
  }
}

function output(
  reference: string,
  revision: number | null,
  recipient: string,
  language: string,
  bytes: Buffer,
  {
    archivedSha,
    filenameReference = reference,
    documentDate,
  }: { archivedSha?: string; filenameReference?: string; documentDate?: string },
) {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (
    bytes.subarray(0, 5).toString("ascii") !== "%PDF-" ||
    (archivedSha !== undefined && archivedSha !== sha256)
  )
    throw new DomainError("SALES_DOCUMENT_OUTPUT_INTEGRITY_FAILED", 409);

  const filename = filenameReference
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "")
    .slice(0, 170);
  return {
    reference,
    revision,
    ...(documentDate && { documentDate }),
    language,
    recipient,
    filename: (filename || "sales-document") + ".pdf",
    sha256,
    bytes,
  };
}

async function offerOutput(tx: DbTx, scope: Scope, id: string) {
  const row = retained(
    await tx.financeSaleOffer.findFirst({
      where: { ...tenant(scope), id },
      select: {
        snapshot: true,
        externalKey: true,
        revision: true,
        createdAt: true,
        releasedAt: true,
        validThrough: true,
        managedLifecycle: true,
      },
    }),
  );
  if (row.managedLifecycle && !row.releasedAt)
    throw new DomainError("OFFER_NOT_RELEASED", 409);

  const snapshot = retainedSnapshot(row.snapshot);
  const language = snapshot.contentLanguage ?? "en";
  const lines = snapshot.shippingAgreement?.tax?.status === "resolved"
    ? [...snapshot.lines, ...bindingFreightLines(id, snapshot.shippingAgreement, language)]
    : snapshot.lines;
  const amounts = snapshot.shippingAgreement?.tax?.status === "resolved"
    ? salesLineTotals({ currency: snapshot.currency, lines }) : snapshot.amounts ?? salesLineTotals(snapshot);
  if (amounts.lines.length !== lines.length)
    return sourceUnavailable();
  const details = await offerDeliveryDetails(tx, scope, id);
  const releasedOn = (row.releasedAt ?? row.createdAt).toISOString().slice(0, 10);
  const bytes = render(() =>
    salesOfferPdf({
      reference: row.externalKey,
      revision: row.revision,
      releasedOn,
      validThrough: row.validThrough?.toISOString().slice(0, 10),
      language,
      recipient: snapshot.recipient,
      documentAddresses: snapshot.documentAddresses,
      paymentConditions: snapshot.paymentConditions,
      deliveryTerms: details?.deliveryTerms,
      shippingMethod: details?.shippingMethod?.name,
      currency: snapshot.currency,
      amounts,
      lines,
    }),
  );
  return output(
    row.externalKey,
    row.revision,
    snapshot.recipient.name,
    language,
    bytes,
    {
      filenameReference: `${row.externalKey}-v${row.revision}`,
      documentDate: releasedOn,
    },
  );
}

async function deliveryOutput(tx: DbTx, scope: Scope, id: string) {
  const row = retained(
    await tx.financeDelivery.findFirst({
      where: { ...tenant(scope), id },
      select: {
        id: true,
        orderId: true,
        orderRevision: true,
        externalKey: true,
        deliveredOn: true,
        destination: true,
        shippingMethod: true,
        lines: true,
      },
    }),
  );
  const recorded = deliveryPositions.safeParse(row.lines);
  if (!recorded.success) return sourceUnavailable();

  const recordedSources = (
    await readDeliverySourceGroups(tx, scope, [row])
  ).get(id);
  const sources = recordedSources ?? [
    {
      orderId: row.orderId,
      orderRevision: row.orderRevision,
      orderReference: undefined,
    },
  ];
  const orderIds = sources.map(({ orderId }) => orderId);
  const orders = await tx.financeSaleOrder.findMany({
    where: { ...tenant(scope), id: { in: orderIds } },
    select: {
      id: true,
      externalKey: true,
      offerId: true,
      releaseVersion: true,
      releaseSnapshot: true,
      releaseCompanyId: true,
    },
  });
  if (orders.length !== sources.length) return sourceUnavailable();

  const positions = await tx.financeSaleLine.findMany({
    where: {
      ...tenant(scope),
      orderId: { in: orderIds },
      id: { in: recorded.data.map(({ lineId }) => lineId) },
    },
    select: {
      id: true,
      orderId: true,
      position: true,
      sourceOfferLineId: true,
      sourceDraftLineId: true,
    },
  });
  const ordersById = new Map(orders.map((order) => [order.id, order]));
  const contexts: Array<{
    orderId: string;
    reference: string;
    revision: number;
    companyId: string;
    snapshot: ReturnType<typeof retainedSnapshot>;
    lineIds: string[] | null;
    deliveryTerms?: string | null;
  }> = [];
  for (const source of sources) {
    const order = ordersById.get(source.orderId);
    if (!order) return sourceUnavailable();
    const resolved = await orderSource(tx, scope, order, source.orderRevision);
    contexts.push({
      orderId: order.id,
      reference: source.orderReference ?? order.externalKey,
      revision: resolved.orderRevision,
      companyId: resolved.companyId,
      snapshot: retainedSnapshot(resolved.snapshot),
      lineIds: resolved.lineIds,
      deliveryTerms: resolved.deliveryDetails?.deliveryTerms,
    });
  }
  const byOrder = new Map(
    contexts.map((context) => [context.orderId, context]),
  );
  const anchor = byOrder.get(row.orderId);
  if (
    !anchor ||
    contexts.some(({ companyId }) => companyId !== anchor.companyId) ||
    new Set(recorded.data.map(({ lineId }) => lineId)).size !==
      recorded.data.length
  )
    return sourceUnavailable();

  const positionsById = new Map(
    positions.map((position) => [position.id, position]),
  );
  const lines = recorded.data.map((position) => {
    const orderId = deliveryPositionOrderId(position, row, recordedSources);
    const context = orderId ? byOrder.get(orderId) : undefined;
    const binding = positionsById.get(position.lineId);
    if (!context || !binding || binding.orderId !== orderId)
      return sourceUnavailable();

    // Newer revisions have an explicit line mapping. On baseline releases use
    // the retained source line identity, then the original position for legacy rows.
    const sourceLineId = binding.sourceOfferLineId ?? binding.sourceDraftLineId;
    const index = context.lineIds
      ? context.lineIds.indexOf(position.lineId)
      : sourceLineId
        ? context.snapshot.lines.findIndex(({ id }) => id === sourceLineId)
        : binding.position;
    const frozen = context.snapshot.lines[index];
    if (!frozen) return sourceUnavailable();
    return {
      description: frozen.description,
      articleName: frozen.articleName,
      salesDescription: frozen.salesDescription,
      orderReference: context.reference,
      orderRevision: context.revision,
      quantity: position.quantity,
      unit:
        position.unit ??
        frozen.unitSnapshot?.unitCode ??
        frozen.unitCode ??
        frozen.unit,
    };
  });

  const destination =
    row.destination == null
      ? anchor.snapshot.destination
      : (salesDeliveryDestination.safeParse(row.destination).data ??
        sourceUnavailable());
  const language = anchor.snapshot.contentLanguage ?? "en";
  const deliveredOn = row.deliveredOn.toISOString().slice(0, 10);
  const bytes = render(() =>
    salesDeliveryPdf({
      reference: row.externalKey,
      deliveredOn,
      destination,
      language,
      recipient: anchor.snapshot.recipient,
      shippingAddress: anchor.snapshot.documentAddresses?.shipping,
      deliveryTerms: anchor.deliveryTerms,
      shippingMethod: salesShippingMethod.nullable().parse(row.shippingMethod)?.name,
      lines,
    }),
  );
  return output(
    row.externalKey,
    contexts.length === 1 ? anchor.revision : null,
    anchor.snapshot.recipient.name,
    language,
    bytes,
    { documentDate: deliveredOn },
  );
}

/** Keeps archived bytes unchanged and reads all other output from its recorded Sales source. */
export async function readSalesDocumentOutput(
  tx: DbTx,
  scope: Scope,
  kind: SalesOutputKind,
  id: string,
) {
  await requireModule(tx, scope);
  switch (kind) {
    case "offer":
      return offerOutput(tx, scope, id);
    case "delivery":
      return deliveryOutput(tx, scope, id);
    case "confirmation": {
      const row = await readOrderConfirmation(tx, scope, id);
      const archived = await readOrderConfirmationPdf(tx, scope, id);
      return output(
        row.number,
        row.orderRevision,
        row.snapshot.recipient.name,
        row.snapshot.contentLanguage ?? "en",
        archived.pdf,
        {
          archivedSha: archived.sha256,
          documentDate: row.issuedAt.slice(0, 10),
        },
      );
    }
    case "invoice": {
      const row = retained(
        await tx.financeIssuedInvoice.findFirst({
          where: { ...tenant(scope), id },
          select: { number: true, snapshot: true, pdf: true, sha256: true },
        }),
      );
      const metadata = archivedOutputMetadata.safeParse(row.snapshot);
      if (!metadata.success) return sourceUnavailable();
      return output(
        row.number,
        null,
        metadata.data.recipient.name,
        metadata.data.contentLanguage ?? "en",
        Buffer.from(row.pdf),
        {
          archivedSha: row.sha256,
          documentDate: z.iso.date().safeParse(metadata.data.issueDate).data,
        },
      );
    }
  }
}
