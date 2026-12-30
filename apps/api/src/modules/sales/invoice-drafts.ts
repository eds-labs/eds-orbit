import { freightGroupLineId, lockFreightInvoiceOrders } from "./freight-agreement.ts";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import { json } from "../../../../../packages/module-contracts/src/domain-values.ts";
import {
  compareSalesQuantities,
  normalizeSalesQuantity,
  subtractSalesQuantities,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesInvoiceDraftContextView,
  salesInvoiceDraftProposal,
  salesInvoiceDraftCreateInput,
  salesInvoiceDraftPatchInput,
  salesInvoiceDraftDiscardInput,
  salesInvoiceDraftGroupInput,
  salesInvoiceDraftGroupView,
  salesInvoiceDraftSnapshot,
  salesInvoiceDraftView,
  type SalesInvoiceDraftContext,
  type SalesInvoiceDraftGroups,
  type SalesInvoiceDraftPreview,
  type SalesInvoiceDraftProposal,
  type SalesInvoiceDraftSnapshot,
} from "../../../../../packages/schemas/src/sales-invoice-draft.ts";
import { salesOrderDraftAddress } from "../../../../../packages/schemas/src/sales-order-draft.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { formatMicros, parseAmount } from "../finance/contract.ts";
import {
  deliveryPositionOrderId,
  readDeliverySourceGroups,
  recordedDeliveryPositions,
} from "./delivery-sources.ts";
import { requireModule } from "./gate.ts";
import type { WorkMilestoneBillingAcceptance } from "../../../../../packages/schemas/src/work-milestone-billing.ts";
import { verifiedMilestoneInvoiceSource } from "./milestone-billing.ts";
import {
  advanceInvoiceReviewDate,
  planInvoiceAdvance,
  readIssuedInvoiceAdvance,
} from "./invoice-advances.ts";
import { salesLineNet, salesLineTax } from "./line-amounts.ts";
import { orderSource, saleDestination } from "./operations-context.ts";
import { offerSnapshot } from "./service.ts";
import {
  serviceProofReference,
  serviceProofUnitCode,
} from "./service-proofs.ts";
import {
  physicalLine,
  shipmentLineQuantity,
  storedSalesUnitSnapshot,
} from "./set-fulfilment.ts";

const draftSelect = {
  id: true,
  deliveryId: true,
  serviceProofId: true,
  immediateSaleId: true,
  requestHash: true,
  snapshot: true,
  version: true,
  status: true,
  issuedInvoiceId: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.SalesInvoiceDraftSelect;

const invoiceLineSelect = {
  id: true,
  orderId: true,
  itemId: true,
  sourceOfferLineId: true,
  sourceDraftLineId: true,
  setSnapshot: true,
  unitSnapshot: true,
  articleId: true,
  articleName: true,
  salesDescription: true,
  categoryId: true,
  description: true,
  delivered: true,
  unitNet: true,
  taxBasisPoints: true,
} satisfies Prisma.FinanceSaleLineSelect;

type DraftRow = Prisma.SalesInvoiceDraftGetPayload<{
  select: typeof draftSelect;
}>;

type DraftAnchor = {
  deliveryId?: string | null;
  serviceProofId?: string | null;
  immediateSaleId?: string | null;
};

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const unavailable = () =>
  new DomainError("SALES_INVOICE_DRAFT_SOURCE_UNAVAILABLE", 409);
const conflict = () => new DomainError("SALES_INVOICE_DRAFT_CONFLICT", 409);
const immediateSource = () =>
  new DomainError("SALES_IMMEDIATE_SALE_INVOICE_FIXED", 409);
const replacementSource = () =>
  new DomainError("SALES_REPLACEMENT_NOT_INVOICEABLE", 409);

const groupIncompatible = () =>
  new DomainError("SALES_INVOICE_DRAFT_GROUP_INCOMPATIBLE", 409);
const groupSelectionRequired = () =>
  new DomainError("SALES_INVOICE_DRAFT_GROUP_SELECTION_REQUIRED", 422);
const manualAddress = z.object({ address: salesOrderDraftAddress.optional() });

function conditionTerms<T extends { on: string }>(condition: T | undefined) {
  if (!condition) return null;
  const { on: _selectedOn, ...terms } = condition;
  return terms;
}

async function compatibility(
  tx: DbTx,
  s: Scope,
  orderId: string,
  source: Awaited<ReturnType<typeof orderSource>>,
  frozen: z.output<typeof offerSnapshot>,
  deliveryDestination: unknown,
) {
  const { recipient, documentAddresses, paymentConditions } = frozen;
  const shipping =
    documentAddresses?.shipping ??
    manualAddress.safeParse(source.snapshot).data?.address ??
    recipient.address;
  const destination = saleDestination.safeParse(
    deliveryDestination ??
      frozen.destination ?? {
        kind: "delivery",
        country: recipient.country,
      },
  );
  if (!destination.success) throw unavailable();

  const confirmation = await tx.salesOrderConfirmation.findFirst({
    where: { ...tenant(s), orderId, orderRevision: source.orderRevision },
    select: { issuerReleaseId: true },
  });
  return {
    customer: source.companyId,
    recipient: { name: recipient.name, country: recipient.country },
    address: {
      recipient: recipient.address,
      billing: documentAddresses?.billing ?? null,
      shipping,
      destination: destination.data,
    },
    issuer: confirmation?.issuerReleaseId ?? null,
    currency: frozen.currency,
    taxProfile: {
      businessType: frozen.businessType,
      taxContext: frozen.taxContext ?? null,
      rates: [
        ...new Set(frozen.lines.map(({ taxBasisPoints }) => taxBasisPoints)),
      ].sort((a, b) => a - b),
    },
    accountingProfile: [
      ...new Set(frozen.lines.map(({ categoryId }) => categoryId ?? "")),
    ].sort(),
    paymentConditions: {
      method: conditionTerms(paymentConditions?.method),
      term: conditionTerms(paymentConditions?.term),
    },
    deliveryTerms: source.deliveryDetails?.deliveryTerms ?? null,
    language: frozen.contentLanguage ?? null,
  };
}

type Criteria = Awaited<ReturnType<typeof compatibility>>;

async function resolveContext(
  tx: DbTx,
  s: Scope,
  deliveryId: string,
  includeCriteria = false,
  allowImmediateSale = false,
) {
  const scope = tenant(s);
  const delivery = await tx.financeDelivery.findFirst({
    where: { ...scope, id: deliveryId },
    select: {
      id: true,
      orderId: true,
      orderRevision: true,
      externalKey: true,
      deliveredOn: true,
      directFulfillment: true,
      destination: true,
      lines: true,
    },
  });
  if (!delivery) throw new DomainError("NOT_FOUND", 404);

  const recorded = recordedDeliveryPositions
    .min(1)
    .max(100)
    .safeParse(delivery.lines);
  if (
    !recorded.success ||
    new Set(recorded.data.map(({ lineId }) => lineId)).size !==
      recorded.data.length
  )
    throw unavailable();

  const sources = (await readDeliverySourceGroups(tx, s, [delivery])).get(
    deliveryId,
  );
  const linked = recorded.data.map((position) => {
    const orderId = deliveryPositionOrderId(position, delivery, sources);
    if (!orderId) throw unavailable();
    const association = sources?.find((source) => source.orderId === orderId);
    const orderRevision = association
      ? association.orderRevision
      : delivery.orderRevision;
    if (
      position.orderRevision != null &&
      position.orderRevision !== orderRevision
    )
      throw unavailable();
    return {
      position,
      orderId,
      orderRevision,
      orderReference: association?.orderReference,
    };
  });
  const orderIds = [...new Set(linked.map(({ orderId }) => orderId))];

  const orders = await tx.financeSaleOrder.findMany({
    where: { ...scope, id: { in: orderIds } },
    select: {
      id: true,
      externalKey: true,
      offerId: true,
      releaseSnapshot: true,
      releaseCompanyId: true,
      releaseVersion: true,
      immediateSale: true,
      noChargeReplacement: true,
    },
  });
  if (orders.length !== orderIds.length) throw unavailable();
  if (orders.some(({ noChargeReplacement }) => noChargeReplacement))
    throw replacementSource();
  if (!allowImmediateSale && orders.some(({ immediateSale }) => immediateSale))
    throw immediateSource();

  const documents = new Map(
    await Promise.all(
      orders.map(async (order) => {
        const bound = linked.find(({ orderId }) => orderId === order.id)!;
        const source = await orderSource(tx, s, order, bound.orderRevision);
        const frozen = offerSnapshot.safeParse(source.snapshot);
        if (!frozen.success) throw unavailable();
        return [order.id, { order, source, frozen: frozen.data }] as const;
      }),
    ),
  );
  const first = documents.get(linked[0]!.orderId)!;
  // A grouped delivery can contain multiple released orders, provided their
  // frozen commercial billing headers agree. Current customer data is irrelevant.
  function billing({ source, frozen }: typeof first) {
    return hash({
      companyId: source.companyId,
      recipient: frozen.recipient,
      billingAddress: frozen.documentAddresses?.billing ?? null,
      businessType: frozen.businessType,
      taxContext: frozen.taxContext ?? null,
      currency: frozen.currency,
      paymentConditions: frozen.paymentConditions ?? null,
      contentLanguage: frozen.contentLanguage ?? null,
    });
  }
  const billingIdentity = billing(first);
  if (
    [...documents.values()].some(
      (document) => billing(document) !== billingIdentity,
    )
  )
    throw unavailable();

  const saleLines = await tx.financeSaleLine.findMany({
    where: {
      ...scope,
      orderId: { in: orderIds },
      id: { in: linked.map(({ position }) => position.lineId) },
    },
    select: invoiceLineSelect,
  });
  const byLine = new Map(saleLines.map((line) => [line.id, line]));

  const billed = await tx.salesInvoiceAllocation.groupBy({
    by: ["invoiceId", "orderId", "orderLineId"],
    where: { ...scope, deliveryId },
    _sum: { quantity: true },
  });
  const legacy = await tx.financeIssuedInvoice.findFirst({
    where: { ...scope, deliveryId },
    select: { id: true },
  });
  const finding = await tx.salesInvoiceSourceFinding.findFirst({
    where: {
      ...scope,
      invoiceId: {
        in: [
          ...new Set([
            ...billed.map(({ invoiceId }) => invoiceId),
            ...(legacy ? [legacy.id] : []),
          ]),
        ],
      },
    },
    select: { invoiceId: true },
  });
  // An old issued head explicitly tied to this delivery cannot be billed
  // again when its position assignments were not established by AP08.17.
  const unverified = Boolean(
    finding ||
    (legacy &&
      linked.some(({ orderId, position }) => {
        const match = billed.find(
          (row) =>
            row.invoiceId === legacy.id &&
            row.orderId === orderId &&
            row.orderLineId === position.lineId,
        );
        return (
          !match ||
          compareSalesQuantities(
            match._sum.quantity ?? 0,
            position.quantity,
          ) !== 0
        );
      })),
  );

  const lines = linked.map(
    ({ position, orderId, orderRevision, orderReference }) => {
      const sold = byLine.get(position.lineId);
      const { order, source, frozen } = documents.get(orderId)!;
      if (
        !sold ||
        sold.orderId !== orderId ||
        compareSalesQuantities(position.quantity, sold.delivered) > 0
      )
        throw unavailable();
      const allocations = billed.filter(
        ({ orderId: sourceOrderId, orderLineId }) =>
          sourceOrderId === orderId && orderLineId === sold.id,
      );
      const invoicedQuantity = allocations.reduce(
        (sum, { _sum }) => sum.plus(_sum.quantity ?? 0),
        sold.delivered.minus(sold.delivered),
      );
      if (compareSalesQuantities(invoicedQuantity, position.quantity) > 0)
        throw unavailable();
      const frozenPosition = source.lineIds
        ? frozen.lines[source.lineIds.indexOf(sold.id)]
        : frozen.lines.find(
            ({ id }) =>
              id != null &&
              (id === sold.sourceOfferLineId || id === sold.sourceDraftLineId),
          );
      const basis = storedSalesUnitSnapshot(sold);
      if (basis && position.unit && basis.unitCode !== position.unit)
        throw unavailable();
      const unitCode =
        basis?.unitCode ??
        position.unit ??
        frozenPosition?.unitCode ??
        frozenPosition?.unit ??
        null;
      const unitSnapshot = basis && {
        ...basis,
        baseQuantity:
          basis.baseQuantity === null
            ? null
            : shipmentLineQuantity(sold, position.quantity),
      };

      const sourceId = sold.sourceDraftLineId ?? sold.sourceOfferLineId;
      const agreement = frozen.shippingAgreement?.tax;
      const group = agreement?.status === "resolved" ? agreement.groups.find(({ key }) =>
        freightGroupLineId(order.offerId ?? orderId, key) === sourceId,
      ) : undefined;
      return {
        line: {
          lineId: sold.id,
          orderId,
          orderReference: orderReference ?? order.externalKey,
          orderRevision,
          description: sold.description,
          ...(sold.articleName && { articleName: sold.articleName }),
          unitCode,
          ...(unitSnapshot && { unitSnapshot }),
          unitNet: formatMicros(
            parseAmount(sold.unitNet, first.frozen.currency),
            first.frozen.currency,
          ),
          taxBasisPoints: sold.taxBasisPoints,
          delivered: normalizeSalesQuantity(position.quantity),
          invoiced: unverified
            ? null
            : normalizeSalesQuantity(invoicedQuantity),
          available: unverified
            ? 0
            : subtractSalesQuantities(position.quantity, invoicedQuantity),
        },
        sold,
        evidence: frozenPosition?.taxEvidence,
        freightGoods: group?.sources.map(({ lineId }) => lineId),
      };
    },
  );

  // Scoped allocation constraints already reject mismatched source identities.
  // Refuse to offer a balance if retained data does not satisfy those constraints.
  if (
    billed.some(
      ({ orderId, orderLineId }) =>
        !lines.some(
          ({ line }) => line.orderId === orderId && line.lineId === orderLineId,
        ),
    )
  )
    throw unavailable();

  const treatment = first.frozen.taxContext?.treatment;
  const context = salesInvoiceDraftContextView.parse({
    deliveryId,
    deliveryReference: delivery.externalKey,
    currency: first.frozen.currency,
    customerName: first.frozen.recipient.name,
    ...(treatment && treatment !== "taxable" && { crossBorderTreatment: treatment }),
    sourceStatus: unverified ? "historical_source_uncertain" : "ready",
    lines: lines.map(({ line }) => line),
  });
  let criteria: Criteria | null = null;
  if (includeCriteria && context.sourceStatus === "ready") {
    for (const { order, source, frozen } of documents.values()) {
      const current = await compatibility(
        tx,
        s,
        order.id,
        source,
        frozen,
        delivery.destination,
      );
      if (criteria && hash(criteria) !== hash(current))
        throw groupIncompatible();
      criteria = current;
    }
  }
  const taxPartner = first.frozen.taxContext?.treatment === "intra_community"
    ? await tx.crmCompany.findFirst({
      where: { ...scope, id: first.source.companyId },
      select: { counterpartyId: true },
    })
    : null;
  if (!taxPartner && first.frozen.taxContext?.treatment === "intra_community") throw unavailable();
  return {
    context: {
      ...context,
      deliveryId,
      deliveryReference: delivery.externalKey,
    },
    saleLines: byLine,
    freightGoods: new Map(lines.flatMap(({ line, freightGoods }) => freightGoods
      ? [[sourceKey(deliveryId, line), new Set(freightGoods)] as const] : [],
    )),
    criteria,
    original: first.frozen,
    sourceDate: delivery.deliveredOn.toISOString().slice(0, 10),
    taxDeliveries: [{
      id: deliveryId,
      reference: delivery.externalKey,
      deliveredOn: delivery.deliveredOn.toISOString().slice(0, 10),
      partnerId: taxPartner?.counterpartyId ?? first.source.companyId,
      directFulfillment: delivery.directFulfillment,
      confirmedIssuerReleaseId: criteria?.issuer,
      businessType: first.frozen.businessType,
      taxContext: first.frozen.taxContext,
      destination: saleDestination.safeParse(delivery.destination).data ?? first.frozen.destination,
      shippingCountry: first.frozen.documentAddresses?.shipping?.countryCode,
      recipientCountry: first.frozen.recipient.country,
      shippingPostalCode: first.frozen.documentAddresses?.shipping?.postalCode ??
        manualAddress.safeParse(first.source.snapshot).data?.address?.postalCode,
      lineEvidence: lines.map(({ line, sold, evidence }) => ({
        lineId: line.lineId, evidence, referenced: Boolean(sold.articleId || sold.itemId),
      })),
    }],
  };
}

type DeliveryContext = Awaited<ReturnType<typeof resolveContext>>;
export type DeliveryTaxSource = DeliveryContext["taxDeliveries"][number];

export async function readDeliveryTaxSource(tx: DbTx, scope: Scope, deliveryId: string) {
  return (await resolveContext(tx, scope, deliveryId, true)).taxDeliveries[0]!;
}

function groupContext(anchor: DeliveryContext, deliveries: DeliveryContext[]) {
  if (deliveries.length < 2) return anchor;
  const deliverySources = deliveries.map(({ context, sourceDate }) => ({
    deliveryId: context.deliveryId,
    deliveryReference: context.deliveryReference,
    deliveredOn: sourceDate,
  }));
  return {
    ...anchor,
    taxDeliveries: deliveries.flatMap(({ taxDeliveries }) => taxDeliveries),
    freightGoods: new Map(deliveries.flatMap(({ freightGoods }) => [...freightGoods])),
    sourceDate: deliverySources.reduce(
      (latest, source) =>
        source.deliveredOn > latest ? source.deliveredOn : latest,
      anchor.sourceDate,
    ),
    saleLines: new Map(deliveries.flatMap(({ saleLines }) => [...saleLines])),
    context: salesInvoiceDraftContextView.parse({
      ...anchor.context,
      deliverySources,
      sourceStatus: deliveries.some(
        ({ context }) => context.sourceStatus !== "ready",
      )
        ? "historical_source_uncertain"
        : "ready",
      lines: deliveries.flatMap(({ context }) =>
        context.lines.map((line) => ({
          ...line,
          deliveryId: context.deliveryId,
          deliveryReference: context.deliveryReference,
        })),
      ),
    }),
  };
}

export async function readInvoiceDraftGroups(
  tx: DbTx,
  s: Scope,
  raw: unknown,
): Promise<SalesInvoiceDraftGroups> {
  await requireModule(tx, s);
  const { deliveryIds } = salesInvoiceDraftGroupInput.parse(raw);
  const grouped = new Map<
    string,
    { criteria: Criteria; deliveries: DeliveryContext[] }
  >();
  const unavailable: SalesInvoiceDraftGroups["unavailable"] = [];
  for (const deliveryId of [...deliveryIds].sort()) {
    let source: DeliveryContext;
    try {
      source = await resolveContext(tx, s, deliveryId, true);
    } catch (error) {
      if (
        !(error instanceof z.ZodError) &&
        !(
          error instanceof DomainError && unavailableSourceCodes.has(error.code)
        )
      )
        throw error;
      unavailable.push({ deliveryId, reason: "unavailable" });
      continue;
    }
    const { context, criteria } = source;
    if (context.sourceStatus === "historical_source_uncertain") {
      unavailable.push({ deliveryId, reason: "historical_source_uncertain" });
      continue;
    }
    if (
      !context.lines.some(
        ({ available }) => compareSalesQuantities(available, 0) > 0,
      )
    )
      unavailable.push({ deliveryId, reason: "fully_invoiced" });
    if (!criteria) throw groupIncompatible();

    const id = hash(criteria);
    const group = grouped.get(id) ?? { criteria, deliveries: [] };
    group.deliveries.push(source);
    grouped.set(id, group);
  }

  return salesInvoiceDraftGroupView.parse({
    groups: [...grouped].map(([id, { criteria, deliveries }]) => ({
      id,
      deliveryIds: deliveries.map(({ context }) => context.deliveryId),
      reasons: (Object.keys(criteria) as (keyof Criteria)[]).filter((key) =>
        [...grouped.values()].some(
          (group) => hash(group.criteria[key]) !== hash(criteria[key]),
        ),
      ),
      context: groupContext(deliveries[0]!, deliveries).context,
    })),
    unavailable,
  });
}

export async function readInvoiceDraftContext(
  tx: DbTx,
  s: Scope,
  deliveryId: string,
) {
  await requireModule(tx, s);
  return (await resolveContext(tx, s, deliveryId)).context;
}

const unavailableDraftContextCodes = new Set([
  "NOT_FOUND",
  "SALES_ORDER_DRAFT_NOT_RELEASED",
  "SALES_INVOICE_DRAFT_SOURCE_UNAVAILABLE",
  "SALES_IMMEDIATE_SALE_INVOICE_FIXED",
  "SALES_REPLACEMENT_NOT_INVOICEABLE",
  "ORDER_REVISION_NOT_FOUND",
  "ORDER_REVISION_DOCUMENT_INVALID",
  "FINANCE_AMOUNT_INVALID",
  "AMOUNT_INVALID",
  "AMOUNT_NOT_REPRESENTABLE",
  "CURRENCY_UNSUPPORTED",
]);

/** Use the exact draft eligibility contract without returning line prices or running module checks per source. */
export async function readReadyDeliveryInvoiceReferences(
  tx: DbTx,
  s: Scope,
  deliveryIds: readonly string[],
) {
  if (!deliveryIds.length) return [];
  await requireModule(tx, s);
  const ready: {
    id: string;
    reference: string;
    customerName: string | null;
  }[] = [];
  for (const id of deliveryIds) {
    try {
      const { context } = await resolveContext(tx, s, id);
      if (
        context.sourceStatus === "ready" &&
        context.lines.some(({ available }) => compareSalesQuantities(available, 0) > 0)
      ) {
        ready.push({
          id,
          reference: context.deliveryReference,
          customerName: context.customerName,
        });
      }
    } catch (error) {
      if (error instanceof z.ZodError) continue;
      if (!(error instanceof DomainError) || !unavailableDraftContextCodes.has(error.code))
        throw error;
    }
  }
  return ready;
}

function sourceKey(
  anchor: string,
  line: { deliveryId?: string; lineId: string },
) {
  return `${line.deliveryId ?? anchor}:${line.lineId}`;
}

function pinnedDeliveryIds(anchor: string, deliveryIds?: string[]) {
  if (!deliveryIds) return [anchor];
  if (
    !deliveryIds.includes(anchor) ||
    new Set(deliveryIds).size !== deliveryIds.length
  )
    throw groupSelectionRequired();
  return [anchor, ...deliveryIds.filter((id) => id !== anchor).sort()];
}

const serviceProofSelect = {
  id: true,
  orderId: true,
  orderLineId: true,
  orderRevision: true,
  performedOn: true,
  quantity: true,
  unitCode: true,
} as const satisfies Prisma.SalesServiceProofSelect;

const serviceLineSelect = {
  ...invoiceLineSelect,
  position: true,
  performed: true,
} as const satisfies Prisma.FinanceSaleLineSelect;

type InvoiceServiceProof = Prisma.SalesServiceProofGetPayload<{
  select: typeof serviceProofSelect;
}>;
type InvoiceServiceLine = Prisma.FinanceSaleLineGetPayload<{
  select: typeof serviceLineSelect;
}>;

function serviceProofLine(
  proof: InvoiceServiceProof,
  sold: InvoiceServiceLine,
  order: { id: string; externalKey: string },
  source: Awaited<ReturnType<typeof orderSource>>,
  original: z.output<typeof offerSnapshot>,
  invoiced: Parameters<typeof normalizeSalesQuantity>[0],
): SalesInvoiceDraftContext["lines"][number] {
  const frozenPosition = source.lineIds
    ? original.lines[source.lineIds.indexOf(sold.id)]
    : (original.lines.find(
        ({ id }) =>
          id != null &&
          (id === sold.sourceOfferLineId || id === sold.sourceDraftLineId),
      ) ?? original.lines[sold.position]);
  if (
    !frozenPosition ||
    proof.orderRevision !== source.orderRevision ||
    compareSalesQuantities(proof.quantity, sold.performed) > 0 ||
    compareSalesQuantities(invoiced, proof.quantity) > 0 ||
    serviceProofUnitCode(
      sold,
      frozenPosition.unitCode ?? frozenPosition.unit,
    ) !== proof.unitCode
  )
    throw unavailable();

  const unitSnapshot = storedSalesUnitSnapshot(sold);
  return {
    lineId: sold.id,
    orderId: order.id,
    orderReference: order.externalKey,
    orderRevision: proof.orderRevision,
    description: sold.description,
    ...(sold.articleName && { articleName: sold.articleName }),
    unitCode: proof.unitCode,
    ...(unitSnapshot && { unitSnapshot }),
    unitNet: formatMicros(
      parseAmount(sold.unitNet, original.currency),
      original.currency,
    ),
    taxBasisPoints: sold.taxBasisPoints,
    delivered: normalizeSalesQuantity(proof.quantity),
    invoiced: normalizeSalesQuantity(invoiced),
    available: subtractSalesQuantities(proof.quantity, invoiced),
  };
}

async function resolveServiceContext(
  tx: DbTx,
  s: Scope,
  proofId: string,
  options?: { lock?: true },
) {
  const scope = tenant(s);
  const proof = await tx.salesServiceProof.findFirst({
    where: { ...scope, id: proofId },
    select: serviceProofSelect,
  });
  if (!proof) throw new DomainError("NOT_FOUND", 404);
  const milestoneBilling = await verifiedMilestoneInvoiceSource(
    tx,
    s,
    proof,
    options,
  );

  const order = await tx.financeSaleOrder.findFirst({
    where: { ...scope, id: proof.orderId },
    select: {
      id: true,
      externalKey: true,
      offerId: true,
      releaseSnapshot: true,
      releaseCompanyId: true,
      releaseVersion: true,
      immediateSale: true,
      noChargeReplacement: true,
    },
  });
  const sold = await tx.financeSaleLine.findFirst({
    where: { ...scope, id: proof.orderLineId, orderId: proof.orderId },
    select: serviceLineSelect,
  });
  if (!order || !sold) throw unavailable();
  if (order.noChargeReplacement) throw replacementSource();
  if (order.immediateSale) throw immediateSource();

  const source = await orderSource(tx, s, order, proof.orderRevision);
  const original = offerSnapshot.parse(source.snapshot);
  const { _sum } = await tx.salesInvoiceAllocation.aggregate({
    where: {
      ...scope,
      serviceProofId: proof.id,
      orderId: proof.orderId,
      orderLineId: proof.orderLineId,
    },
    _sum: { quantity: true },
  });
  const line = serviceProofLine(
    proof,
    sold,
    order,
    source,
    original,
    _sum.quantity ?? 0,
  );
  const sourceDate = proof.performedOn.toISOString().slice(0, 10);
  const context = salesInvoiceDraftContextView.parse({
    serviceProof: {
      id: proof.id,
      reference: serviceProofReference(proof.id),
      orderId: order.id,
      orderReference: order.externalKey,
      performedOn: sourceDate,
    },
    currency: original.currency,
    customerName: original.recipient.name,
    sourceStatus: "ready",
    lines: [line],
  });
  return {
    context,
    saleLines: new Map([[sold.id, sold]]),
    criteria: null,
    original,
    sourceDate,
    milestoneBilling,
  };
}

export async function readServiceInvoiceDraftContext(
  tx: DbTx,
  s: Scope,
  serviceProofId: string,
) {
  await requireModule(tx, s);
  return (await resolveServiceContext(tx, s, serviceProofId)).context;
}

async function resolveImmediateSaleContext(tx: DbTx, s: Scope, saleId: string) {
  const scope = tenant(s);
  const sale = await tx.salesImmediateSale.findFirst({
    where: { ...scope, id: saleId },
    select: { id: true, orderId: true, soldOn: true, deliveryId: true },
  });
  if (!sale) throw new DomainError("NOT_FOUND", 404);

  const order = await tx.financeSaleOrder.findFirst({
    where: { ...scope, id: sale.orderId },
    select: {
      id: true,
      externalKey: true,
      offerId: true,
      releaseSnapshot: true,
      releaseCompanyId: true,
      releaseVersion: true,
      immediateSale: true,
      status: true,
    },
  });
  if (!order?.immediateSale || order.status !== "closed") throw unavailable();

  const sold = await tx.financeSaleLine.findMany({
    where: { ...scope, orderId: order.id },
    orderBy: [{ position: "asc" }, { id: "asc" }],
    select: {
      ...serviceLineSelect,
      quantity: true,
      canceled: true,
    },
  });
  if (!sold.length || sold.length > 100) throw unavailable();
  const orderDocument = await orderSource(tx, s, order);
  const original = offerSnapshot.parse(orderDocument.snapshot);
  const sourceDate = sale.soldOn.toISOString().slice(0, 10);
  const [proofs, billed] = await Promise.all([
    tx.salesServiceProof.findMany({
      where: { ...scope, orderId: order.id },
      select: serviceProofSelect,
    }),
    tx.salesInvoiceAllocation.groupBy({
      by: ["serviceProofId"],
      where: { ...scope, orderId: order.id, serviceProofId: { not: null } },
      _sum: { quantity: true },
    }),
  ]);
  const proofsByLine = new Map(
    proofs.map((proof) => [proof.orderLineId, proof]),
  );
  if (proofsByLine.size !== proofs.length) throw unavailable();
  const billedByProof = new Map(
    billed.map(({ serviceProofId, _sum }) => [
      serviceProofId,
      _sum.quantity ?? 0,
    ]),
  );

  const shipment = sale.deliveryId
    ? await resolveContext(tx, s, sale.deliveryId, false, true)
    : null;
  if (
    shipment &&
    (shipment.sourceDate !== sourceDate ||
      shipment.context.sourceStatus !== "ready")
  )
    throw unavailable();
  const stockLines = new Map(
    shipment?.context.lines.map((line) => [line.lineId, line]),
  );
  const stockCount = sold.filter(physicalLine).length;
  if (
    Boolean(shipment) !== Boolean(stockCount) ||
    stockLines.size !== stockCount ||
    proofsByLine.size !== sold.length - stockCount
  )
    throw unavailable();

  const lines: SalesInvoiceDraftContext["lines"] = [];
  for (const row of sold) {
    const isStock = physicalLine(row);
    const deliveryLine = stockLines.get(row.id);
    const proof = proofsByLine.get(row.id);
    if (
      compareSalesQuantities(row.canceled, 0) !== 0 ||
      isStock !== Boolean(deliveryLine) ||
      isStock === Boolean(proof) ||
      compareSalesQuantities(
        isStock ? row.delivered : row.performed,
        row.quantity,
      ) !== 0 ||
      compareSalesQuantities(isStock ? row.performed : row.delivered, 0) !== 0
    )
      throw unavailable();

    const performedOn = proof?.performedOn.toISOString().slice(0, 10);
    if (proof && performedOn !== sourceDate) throw unavailable();
    const source = proof
      ? serviceProofLine(
          proof,
          row,
          order,
          orderDocument,
          original,
          billedByProof.get(proof.id) ?? 0,
        )
      : deliveryLine;
    if (
      !source ||
      source.orderId !== order.id ||
      source.orderRevision !== orderDocument.orderRevision ||
      compareSalesQuantities(source.delivered, row.quantity) !== 0
    )
      throw unavailable();
    lines.push({
      ...source,
      ...(shipment &&
        deliveryLine && {
          deliveryId: shipment.context.deliveryId,
          deliveryReference: shipment.context.deliveryReference,
        }),
      ...(proof && {
        serviceProofId: proof.id,
        serviceProofReference: serviceProofReference(proof.id),
        performedOn,
      }),
    });
  }

  return {
    context: salesInvoiceDraftContextView.parse({
      immediateSale: {
        id: sale.id,
        orderId: order.id,
        orderReference: order.externalKey,
        soldOn: sourceDate,
      },
      currency: original.currency,
      customerName: original.recipient.name,
      sourceStatus: "ready",
      lines,
    }),
    saleLines: new Map(sold.map((line) => [line.id, line])),
    criteria: null,
    original,
    sourceDate,
  };
}

export async function readImmediateSaleInvoiceDraftContext(
  tx: DbTx,
  s: Scope,
  saleId: string,
) {
  await requireModule(tx, s);
  return (await resolveImmediateSaleContext(tx, s, saleId)).context;
}

async function resolveProposalSource(
  tx: DbTx,
  s: Scope,
  { deliveryId: anchor, serviceProofId, immediateSaleId }: DraftAnchor,
  deliveryIds?: string[],
  options?: { lock?: true },
) {
  if (immediateSaleId) {
    if (anchor || serviceProofId || deliveryIds) throw groupSelectionRequired();
    return resolveImmediateSaleContext(tx, s, immediateSaleId);
  }
  if (serviceProofId) {
    if (anchor || deliveryIds) throw groupSelectionRequired();
    return resolveServiceContext(tx, s, serviceProofId, options);
  }
  if (!anchor) throw unavailable();
  if (!deliveryIds) return resolveContext(tx, s, anchor);
  const deliveries = [];
  for (const deliveryId of pinnedDeliveryIds(anchor, deliveryIds))
    deliveries.push(await resolveContext(tx, s, deliveryId, true));
  const first = deliveries[0]!;
  if (deliveries.some(({ context }) => context.sourceStatus !== "ready"))
    throw new DomainError("SALES_INVOICE_DRAFT_SOURCE_UNVERIFIED", 409);
  if (
    deliveries.some(({ criteria }) => hash(criteria) !== hash(first.criteria))
  )
    throw groupIncompatible();
  return groupContext(first, deliveries);
}

function prepareSelection(
  {
    context,
    saleLines,
    milestoneBilling,
    freightGoods,
  }: {
    freightGoods?: ReadonlyMap<string, ReadonlySet<string>>;
    context: SalesInvoiceDraftContext;
    milestoneBilling?: WorkMilestoneBillingAcceptance;
    saleLines: ReadonlyMap<
      string,
      Prisma.FinanceSaleLineGetPayload<{ select: typeof invoiceLineSelect }>
    >;
  },
  input: SalesInvoiceDraftProposal,
): SalesInvoiceDraftPreview & {
  milestoneBilling?: WorkMilestoneBillingAcceptance;
} {
  if (context.currency !== input.currency)
    throw new DomainError("SALES_INVOICE_DRAFT_CURRENCY_MISMATCH", 409);
  if (context.sourceStatus !== "ready")
    throw new DomainError("SALES_INVOICE_DRAFT_SOURCE_UNVERIFIED", 409);
  const { deliveryId, deliverySources, serviceProof, immediateSale } = context;
  const anchor = deliveryId ?? serviceProof?.id ?? immediateSale?.id;
  if (!anchor) throw unavailable();
  if (serviceProof && input.lines.some((line) => line.deliveryId))
    throw unavailable();
  if (deliverySources) {
    const selected = new Set(input.lines.map(({ deliveryId }) => deliveryId));
    if (
      selected.has(undefined) ||
      selected.size !== deliverySources.length ||
      deliverySources.some(({ deliveryId }) => !selected.has(deliveryId))
    )
      throw groupSelectionRequired();
  }
  const availableKeys = new Set(
    context.lines.map((line) => sourceKey(anchor, line)),
  );
  const requested = new Map(
    input.lines.map((line) => [sourceKey(anchor, line), line.quantity]),
  );
  if (
    requested.size !== input.lines.length ||
    [...requested.keys()].some((key) => !availableKeys.has(key))
  )
    throw unavailable();

  if (milestoneBilling) {
    const [line] = context.lines;
    const quantity = line && requested.get(sourceKey(anchor, line));
    if (
      !line ||
      context.lines.length !== 1 ||
      requested.size !== 1 ||
      quantity === undefined ||
      compareSalesQuantities(quantity, line.delivered) !== 0 ||
      compareSalesQuantities(quantity, line.available) !== 0
    )
      throw new DomainError(
        "SALES_MILESTONE_BILLING_FULL_AMOUNT_REQUIRED",
        409,
      );
  }

  if (freightGoods?.size) {
    for (const charge of context.lines) {
      const key = sourceKey(anchor, charge);
      const goods = freightGoods.get(key);
      if (!goods) continue;
      const related = context.lines.filter((line) => {
        if (line.orderId !== charge.orderId || line.deliveryId !== charge.deliveryId) return false;
        const row = saleLines.get(line.lineId)!;
        return goods.has(row.sourceDraftLineId ?? row.sourceOfferLineId ?? "");
      });
      const includesGoods = related.some((line) => requested.has(sourceKey(anchor, line)));
      if (includesGoods && compareSalesQuantities(charge.available, 0) > 0) {
        requested.set(key, charge.available);
      } else if (requested.has(key) &&
        !related.some((line) => line.invoiced !== null && compareSalesQuantities(line.invoiced, 0) > 0)) {
        throw new DomainError("SALES_SHIPPING_INVOICE_GOODS_REQUIRED", 409);
      }
    }
    if (requested.size > 100) throw new DomainError("SALES_SHIPPING_LINE_LIMIT", 422);
  }
  let totalNet = 0n;
  let totalTax = 0n;
  const lines = context.lines.flatMap((source) => {
    const quantity = requested.get(sourceKey(anchor, source));
    if (quantity === undefined) return [];
    if (compareSalesQuantities(quantity, source.available) > 0)
      throw new DomainError("SALES_INVOICE_DRAFT_QUANTITY_UNAVAILABLE", 409);
    const {
      invoiced: _invoiced,
      delivered: _delivered,
      available,
      unitSnapshot: deliveredUnit,
      ...frozen
    } = source;
    const sold = saleLines.get(source.lineId)!;
    const physicalQuantity =
      sold.setSnapshot ||
      sold.itemId ||
      (deliveredUnit && deliveredUnit.baseQuantity !== null)
        ? shipmentLineQuantity(sold, quantity)
        : null;
    const unitSnapshot = deliveredUnit && {
      ...deliveredUnit,
      baseQuantity: physicalQuantity,
    };
    const net = salesLineNet(
      input.currency,
      parseAmount(source.unitNet, input.currency),
      quantity,
    );
    const tax = salesLineTax(net, source.taxBasisPoints, input.currency);
    totalNet += net;
    totalTax += tax;
    return [
      {
        ...frozen,
        ...(unitSnapshot && { unitSnapshot }),
        quantity: normalizeSalesQuantity(quantity),
        amount: formatMicros(net, input.currency),
        tax: formatMicros(tax, input.currency),
        remaining: subtractSalesQuantities(available, quantity),
      },
    ];
  });
  if (
    milestoneBilling &&
    totalNet !== parseAmount(milestoneBilling.netAmount, input.currency)
  )
    throw new DomainError("SALES_MILESTONE_BILLING_AMOUNT_MISMATCH", 409);
  const totals = {
    net: formatMicros(totalNet, input.currency),
    tax: formatMicros(totalTax, input.currency),
    gross: formatMicros(totalNet + totalTax, input.currency),
  };
  return {
    context,
    lines,
    totals,
    ...(milestoneBilling && { milestoneBilling }),
  };
}

async function prepare(
  tx: DbTx,
  s: Scope,
  anchor: DraftAnchor,
  input: SalesInvoiceDraftProposal,
  options?: { lock?: true },
) {
  return prepareSelection(
    await resolveProposalSource(tx, s, anchor, input.deliveryIds, options),
    input,
  );
}

const unavailableSourceCodes = new Set([
  "NOT_FOUND",
  "SALES_INVOICE_DRAFT_SOURCE_UNAVAILABLE",
  "SALES_IMMEDIATE_SALE_INVOICE_FIXED",
  "SALES_REPLACEMENT_NOT_INVOICEABLE",
  "SALES_INVOICE_DRAFT_SOURCE_UNVERIFIED",
  "SALES_INVOICE_DRAFT_CURRENCY_MISMATCH",
  "SALES_INVOICE_DRAFT_QUANTITY_UNAVAILABLE",
  "SALES_INVOICE_DRAFT_GROUP_INCOMPATIBLE",
  "SALES_INVOICE_DRAFT_GROUP_SELECTION_REQUIRED",
  "SALES_ORDER_DRAFT_NOT_RELEASED",
  "ORDER_REVISION_NOT_FOUND",
  "ORDER_REVISION_DOCUMENT_INVALID",
  "NONREPRESENTABLE_INTEGER_BASE_QUANTITY",
  "SET_STOCK_QUANTITY_EXCEEDED",
  "AMOUNT_INVALID",
  "AMOUNT_NOT_REPRESENTABLE",
]);

export async function readInvoiceDraftIssuanceSource(
  tx: DbTx,
  s: Scope,
  draft: Pick<
    DraftRow,
    "deliveryId" | "serviceProofId" | "immediateSaleId" | "snapshot"
  >,
  options?: { lock?: true },
) {
  const changed = () =>
    new DomainError("SALES_INVOICE_ISSUE_SOURCE_CHANGED", 409);
  const stored = salesInvoiceDraftSnapshot.safeParse(draft.snapshot);
  if (
    !stored.success ||
    stored.data.deliveryId !== (draft.deliveryId ?? undefined) ||
    stored.data.serviceProof?.id !== (draft.serviceProofId ?? undefined) ||
    stored.data.immediateSale?.id !== (draft.immediateSaleId ?? undefined)
  )
    throw changed();

  try {
    const deliveryIds = stored.data.deliverySources?.map(
      ({ deliveryId }) => deliveryId,
    );
    if (options?.lock && draft.deliveryId)
      await lockFreightInvoiceOrders(tx, s, deliveryIds ?? [draft.deliveryId]);
    const source = await resolveProposalSource(
      tx,
      s,
      draft,
      deliveryIds,
      options,
    );
    const snapshot = freeze(
      prepareSelection(source, {
        currency: stored.data.currency,
        deliveryIds,
        lines: stored.data.lines.map(({ lineId, deliveryId, quantity }) => ({
          lineId,
          deliveryId,
          quantity,
        })),
      }),
    );
    if (hash(snapshot) !== hash(stored.data)) throw changed();
    return { ...source, snapshot };
  } catch (error) {
    if (
      error instanceof z.ZodError ||
      (error instanceof DomainError && unavailableSourceCodes.has(error.code))
    )
      throw changed();
    throw error;
  }
}

export async function previewInvoiceDraft(
  tx: DbTx,
  s: Scope,
  deliveryId: string,
  raw: unknown,
) {
  await requireModule(tx, s);
  const { milestoneBilling: _milestoneBilling, ...selected } = await prepare(
    tx,
    s,
    { deliveryId },
    salesInvoiceDraftProposal.parse(raw),
  );
  const advance = await planInvoiceAdvance(
    tx,
    s,
    {
      currency: selected.context.currency,
      totals: selected.totals,
      lines: selected.lines,
    },
    advanceInvoiceReviewDate(),
  );
  return {
    ...selected,
    ...(advance && { advanceApplication: advance.expected }),
  };
}

export async function previewServiceInvoiceDraft(
  tx: DbTx,
  s: Scope,
  serviceProofId: string,
  raw: unknown,
) {
  await requireModule(tx, s);
  const { milestoneBilling: _milestoneBilling, ...selected } = await prepare(
    tx,
    s,
    { serviceProofId },
    salesInvoiceDraftProposal.parse(raw),
  );
  return selected;
}

function freeze({
  context,
  lines,
  totals,
  milestoneBilling,
}: Awaited<ReturnType<typeof prepare>>): SalesInvoiceDraftSnapshot {
  const {
    deliveryId,
    deliveryReference,
    deliverySources,
    serviceProof,
    immediateSale,
    currency,
    customerName,
    crossBorderTreatment,
  } = context;
  return salesInvoiceDraftSnapshot.parse({
    ...(deliveryId && { deliveryId, deliveryReference }),
    ...(deliverySources && { deliverySources }),
    ...(serviceProof && { serviceProof }),
    ...(milestoneBilling && { milestoneBilling }),
    ...(immediateSale && { immediateSale }),
    ...(crossBorderTreatment && { crossBorderTreatment }),
    currency,
    customerName,
    lines: lines.map(({ remaining: _remaining, ...line }) => line),
    totals,
  });
}

async function view(tx: DbTx, s: Scope, row: DraftRow) {
  // Work owns visibility of the accepted milestone; the dedicated projection rechecks its rights.
  const { milestoneBilling: _milestoneBilling, ...snapshot } =
    salesInvoiceDraftSnapshot.parse(row.snapshot);
  const issued = row.issuedInvoiceId
    ? await tx.financeIssuedInvoice.findFirst({
        where: { ...tenant(s), id: row.issuedInvoiceId },
        select: { snapshot: true },
      })
    : null;
  const advanceApplication = issued
    ? readIssuedInvoiceAdvance(issued.snapshot)
    : row.status === "draft"
      ? (await planInvoiceAdvance(tx, s, snapshot, advanceInvoiceReviewDate()))
          ?.expected
      : undefined;
  return salesInvoiceDraftView.parse({
    ...snapshot,
    ...(advanceApplication && { advanceApplication }),
    id: row.id,
    version: row.version,
    status: row.status,
    ...(row.issuedInvoiceId && { issuedInvoiceId: row.issuedInvoiceId }),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

async function findDraft(tx: DbTx, s: Scope, id: string) {
  const row = await tx.salesInvoiceDraft.findFirst({
    where: { ...tenant(s), id },
    select: draftSelect,
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return row;
}

export async function createImmediateSaleInvoiceDraft(
  tx: DbTx,
  s: Scope,
  immediateSaleId: string,
) {
  await requireModule(tx, s);
  const scope = tenant(s);
  const previous = await tx.salesInvoiceDraft.findFirst({
    where: { ...scope, immediateSaleId },
    select: draftSelect,
  });
  if (previous) return view(tx, s, previous);

  const source = await resolveImmediateSaleContext(tx, s, immediateSaleId);
  const snapshot = freeze(
    prepareSelection(source, {
      currency: source.context.currency,
      lines: source.context.lines.map(({ lineId, deliveryId, delivered }) => ({
        lineId,
        deliveryId,
        quantity: delivered,
      })),
    }),
  );
  const id = randomUUID();
  const created = await tx.salesInvoiceDraft.create({
    data: {
      ...scope,
      id,
      immediateSaleId,
      requestId: id,
      requestHash: hash({ immediateSaleId, snapshot }),
      snapshot: json(snapshot),
      createdBy: s.userId,
    },
    select: draftSelect,
  });
  await audit(tx, s, "sales.invoice_draft.created", id, {
    immediateSaleId,
    version: created.version,
  });
  return view(tx, s, created);
}

export async function createInvoiceDraft(tx: DbTx, s: Scope, raw: unknown) {
  await requireModule(tx, s);
  const input = salesInvoiceDraftCreateInput.parse(raw);
  const { requestId, currency, lines } = input;
  const deliveryId = "deliveryId" in input ? input.deliveryId : undefined;
  const serviceProofId =
    "serviceProofId" in input ? input.serviceProofId : undefined;
  const deliveryIds = "deliveryIds" in input ? input.deliveryIds : undefined;
  const anchor = deliveryId ?? serviceProofId;
  if (!anchor) throw unavailable();
  const proposal = { currency, deliveryIds, lines };
  const requestHash = hash({
    ...(deliveryId ? { deliveryId } : { serviceProofId }),
    currency,
    ...(deliveryIds && {
      deliveryIds: pinnedDeliveryIds(anchor, deliveryIds),
    }),
    lines: lines
      .map((line) => ({
        lineId: line.lineId,
        quantity: normalizeSalesQuantity(line.quantity),
        ...(line.deliveryId && (deliveryIds || line.deliveryId !== deliveryId)
          ? { deliveryId: line.deliveryId }
          : {}),
      }))
      .sort((a, b) => sourceKey(anchor, a).localeCompare(sourceKey(anchor, b))),
  });
  const scopedRequest = { ...tenant(s), requestId };
  async function replay(row: DraftRow) {
    if (row.requestHash !== requestHash)
      throw new DomainError("RETRY_CONFLICT", 409);
    if (
      row.status === "draft" &&
      salesInvoiceDraftSnapshot.parse(row.snapshot).milestoneBilling
    )
      await readInvoiceDraftIssuanceSource(tx, s, row, { lock: true });
    return view(tx, s, row);
  }
  const prior = await tx.salesInvoiceDraft.findFirst({
    where: scopedRequest,
    select: draftSelect,
  });
  if (prior) return replay(prior);
  const snapshot = freeze(
    await prepare(tx, s, { deliveryId, serviceProofId }, proposal, {
      lock: true,
    }),
  );
  if (snapshot.milestoneBilling && serviceProofId) {
    const current = await tx.salesInvoiceDraft.findFirst({
      where: { ...tenant(s), serviceProofId, status: "draft" },
      select: draftSelect,
    });
    if (current) {
      if (hash(current.snapshot) !== hash(snapshot))
        throw new DomainError("SALES_MILESTONE_BILLING_SOURCE_CHANGED", 409);
      return view(tx, s, current);
    }
  }

  const [created] = await tx.salesInvoiceDraft.createManyAndReturn({
    data: [
      {
        ...scopedRequest,
        id: randomUUID(),
        deliveryId: deliveryId ?? null,
        serviceProofId: serviceProofId ?? null,
        requestHash,
        snapshot: json(snapshot),
        createdBy: s.userId,
      },
    ],
    skipDuplicates: true,
    select: draftSelect,
  });
  if (!created) {
    const committed = await tx.salesInvoiceDraft.findFirst({
      where: scopedRequest,
      select: draftSelect,
    });
    if (!committed) throw new DomainError("RETRY_CONFLICT", 409);
    return replay(committed);
  }
  await audit(tx, s, "sales.invoice_draft.created", created.id, {
    ...(deliveryId ? { deliveryId } : { serviceProofId }),
    version: created.version,
  });
  return view(tx, s, created);
}

export async function readInvoiceDraft(tx: DbTx, s: Scope, id: string) {
  await requireModule(tx, s);
  return view(tx, s, await findDraft(tx, s, id));
}

function assertEditable(row: DraftRow, expectedVersion: number) {
  if (row.immediateSaleId) throw immediateSource();
  if (row.version !== expectedVersion) throw conflict();
  if (row.status === "issued")
    throw new DomainError("SALES_INVOICE_DRAFT_ALREADY_ISSUED", 409);
  if (row.status === "discarded")
    throw new DomainError("SALES_INVOICE_DRAFT_DISCARDED", 409);
  if (row.version >= 2_147_483_647) throw conflict();
}

export async function patchInvoiceDraft(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  await requireModule(tx, s);
  const { expectedVersion, ...input } = salesInvoiceDraftPatchInput.parse(raw);
  const row = await findDraft(tx, s, id);
  assertEditable(row, expectedVersion);
  const stored = salesInvoiceDraftSnapshot.parse(row.snapshot);
  const deliveryIds = stored.deliverySources?.map(
    ({ deliveryId }) => deliveryId,
  );
  if (
    input.deliveryIds &&
    (!row.deliveryId ||
      hash(pinnedDeliveryIds(row.deliveryId, input.deliveryIds)) !==
        hash(pinnedDeliveryIds(row.deliveryId, deliveryIds)))
  )
    throw groupSelectionRequired();
  const snapshot = freeze(
    await prepare(tx, s, row, { ...input, deliveryIds }, { lock: true }),
  );
  if (hash(snapshot.milestoneBilling) !== hash(stored.milestoneBilling))
    throw new DomainError("SALES_MILESTONE_BILLING_SOURCE_CHANGED", 409);
  if (hash(snapshot) === hash(row.snapshot)) return view(tx, s, row);
  const [updated] = await tx.salesInvoiceDraft.updateManyAndReturn({
    where: { ...tenant(s), id, version: expectedVersion, status: "draft" },
    data: { snapshot: json(snapshot), version: { increment: 1 } },
    select: draftSelect,
  });
  if (!updated) throw conflict();
  await audit(tx, s, "sales.invoice_draft.updated", id, {
    version: updated.version,
  });
  return view(tx, s, updated);
}

export async function discardInvoiceDraft(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  await requireModule(tx, s);
  const { expectedVersion } = salesInvoiceDraftDiscardInput.parse(raw);
  const row = await findDraft(tx, s, id);
  assertEditable(row, expectedVersion);
  const [discarded] = await tx.salesInvoiceDraft.updateManyAndReturn({
    where: { ...tenant(s), id, version: expectedVersion, status: "draft" },
    data: { status: "discarded", version: { increment: 1 } },
    select: draftSelect,
  });
  if (!discarded) throw conflict();
  await audit(tx, s, "sales.invoice_draft.discarded", id, {
    version: discarded.version,
  });
  return view(tx, s, discarded);
}
