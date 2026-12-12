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
import { salesLineNet, salesLineTax } from "./line-amounts.ts";
import { orderSource, saleDestination } from "./operations-context.ts";
import { offerSnapshot } from "./service.ts";
import {
  serviceProofReference,
  serviceProofUnitCode,
} from "./service-proofs.ts";
import {
  shipmentLineQuantity,
  storedSalesUnitSnapshot,
} from "./set-fulfilment.ts";

const draftSelect = {
  id: true,
  deliveryId: true,
  serviceProofId: true,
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
};

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const unavailable = () =>
  new DomainError("SALES_INVOICE_DRAFT_SOURCE_UNAVAILABLE", 409);
const conflict = () => new DomainError("SALES_INVOICE_DRAFT_CONFLICT", 409);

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
    },
  });
  if (orders.length !== orderIds.length) throw unavailable();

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

  const context = salesInvoiceDraftContextView.parse({
    deliveryId,
    deliveryReference: delivery.externalKey,
    currency: first.frozen.currency,
    customerName: first.frozen.recipient.name,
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
  return {
    context: {
      ...context,
      deliveryId,
      deliveryReference: delivery.externalKey,
    },
    saleLines: byLine,
    criteria,
    original: first.frozen,
    sourceDate: delivery.deliveredOn.toISOString().slice(0, 10),
  };
}

type DeliveryContext = Awaited<ReturnType<typeof resolveContext>>;

function groupContext(anchor: DeliveryContext, deliveries: DeliveryContext[]) {
  if (deliveries.length < 2) return anchor;
  const deliverySources = deliveries.map(({ context, sourceDate }) => ({
    deliveryId: context.deliveryId,
    deliveryReference: context.deliveryReference,
    deliveredOn: sourceDate,
  }));
  return {
    ...anchor,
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

async function resolveServiceContext(tx: DbTx, s: Scope, proofId: string) {
  const scope = tenant(s);
  const proof = await tx.salesServiceProof.findFirst({
    where: { ...scope, id: proofId },
  });
  if (!proof) throw new DomainError("NOT_FOUND", 404);

  const order = await tx.financeSaleOrder.findFirst({
    where: { ...scope, id: proof.orderId },
    select: {
      id: true,
      externalKey: true,
      offerId: true,
      releaseSnapshot: true,
      releaseCompanyId: true,
      releaseVersion: true,
    },
  });
  const sold = await tx.financeSaleLine.findFirst({
    where: { ...scope, id: proof.orderLineId, orderId: proof.orderId },
    select: { ...invoiceLineSelect, position: true, performed: true },
  });
  if (
    !order ||
    !sold ||
    compareSalesQuantities(proof.quantity, sold.performed) > 0
  )
    throw unavailable();

  const source = await orderSource(tx, s, order, proof.orderRevision);
  const original = offerSnapshot.parse(source.snapshot);
  const frozenPosition = source.lineIds
    ? original.lines[source.lineIds.indexOf(sold.id)]
    : (original.lines.find(
        ({ id }) =>
          id != null &&
          (id === sold.sourceOfferLineId || id === sold.sourceDraftLineId),
      ) ?? original.lines[sold.position]);
  if (
    !frozenPosition ||
    serviceProofUnitCode(
      sold,
      frozenPosition.unitCode ?? frozenPosition.unit,
    ) !== proof.unitCode
  )
    throw unavailable();

  const { _sum } = await tx.salesInvoiceAllocation.aggregate({
    where: {
      ...scope,
      serviceProofId: proof.id,
      orderId: proof.orderId,
      orderLineId: proof.orderLineId,
    },
    _sum: { quantity: true },
  });
  const invoiced = _sum.quantity ?? 0;
  if (compareSalesQuantities(invoiced, proof.quantity) > 0) throw unavailable();

  const sourceDate = proof.performedOn.toISOString().slice(0, 10);
  const serviceProof = {
    id: proof.id,
    reference: serviceProofReference(proof.id),
    orderId: order.id,
    orderReference: order.externalKey,
    performedOn: sourceDate,
  };
  const unitSnapshot = storedSalesUnitSnapshot(sold);
  const context = salesInvoiceDraftContextView.parse({
    serviceProof,
    currency: original.currency,
    customerName: original.recipient.name,
    sourceStatus: "ready",
    lines: [
      {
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
      },
    ],
  });
  return {
    context,
    saleLines: new Map([[sold.id, sold]]),
    criteria: null,
    original,
    sourceDate,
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

async function resolveProposalSource(
  tx: DbTx,
  s: Scope,
  { deliveryId: anchor, serviceProofId }: DraftAnchor,
  deliveryIds?: string[],
) {
  if (serviceProofId) {
    if (anchor || deliveryIds) throw groupSelectionRequired();
    return resolveServiceContext(tx, s, serviceProofId);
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
  }: {
    context: SalesInvoiceDraftContext;
    saleLines: ReadonlyMap<
      string,
      Prisma.FinanceSaleLineGetPayload<{ select: typeof invoiceLineSelect }>
    >;
  },
  input: SalesInvoiceDraftProposal,
): SalesInvoiceDraftPreview {
  if (context.currency !== input.currency)
    throw new DomainError("SALES_INVOICE_DRAFT_CURRENCY_MISMATCH", 409);
  if (context.sourceStatus !== "ready")
    throw new DomainError("SALES_INVOICE_DRAFT_SOURCE_UNVERIFIED", 409);
  const { deliveryId, deliverySources, serviceProof } = context;
  const anchor = deliveryId ?? serviceProof?.id;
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
  const totals = {
    net: formatMicros(totalNet, input.currency),
    tax: formatMicros(totalTax, input.currency),
    gross: formatMicros(totalNet + totalTax, input.currency),
  };
  return { context, lines, totals };
}

async function prepare(
  tx: DbTx,
  s: Scope,
  anchor: DraftAnchor,
  input: SalesInvoiceDraftProposal,
) {
  return prepareSelection(
    await resolveProposalSource(tx, s, anchor, input.deliveryIds),
    input,
  );
}

const unavailableSourceCodes = new Set([
  "NOT_FOUND",
  "SALES_INVOICE_DRAFT_SOURCE_UNAVAILABLE",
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
  draft: Pick<DraftRow, "deliveryId" | "serviceProofId" | "snapshot">,
) {
  const changed = () =>
    new DomainError("SALES_INVOICE_ISSUE_SOURCE_CHANGED", 409);
  const stored = salesInvoiceDraftSnapshot.safeParse(draft.snapshot);
  if (
    !stored.success ||
    stored.data.deliveryId !== (draft.deliveryId ?? undefined) ||
    stored.data.serviceProof?.id !== (draft.serviceProofId ?? undefined)
  )
    throw changed();

  try {
    const deliveryIds = stored.data.deliverySources?.map(
      ({ deliveryId }) => deliveryId,
    );
    const source = await resolveProposalSource(tx, s, draft, deliveryIds);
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
  return prepare(tx, s, { deliveryId }, salesInvoiceDraftProposal.parse(raw));
}

export async function previewServiceInvoiceDraft(
  tx: DbTx,
  s: Scope,
  serviceProofId: string,
  raw: unknown,
) {
  await requireModule(tx, s);
  return prepare(
    tx,
    s,
    { serviceProofId },
    salesInvoiceDraftProposal.parse(raw),
  );
}

function freeze({
  context,
  lines,
  totals,
}: Awaited<ReturnType<typeof prepare>>): SalesInvoiceDraftSnapshot {
  const {
    deliveryId,
    deliveryReference,
    deliverySources,
    serviceProof,
    currency,
    customerName,
  } = context;
  return salesInvoiceDraftSnapshot.parse({
    ...(deliveryId && { deliveryId, deliveryReference }),
    ...(deliverySources && { deliverySources }),
    ...(serviceProof && { serviceProof }),
    currency,
    customerName,
    lines: lines.map(({ remaining: _remaining, ...line }) => line),
    totals,
  });
}

function view(row: DraftRow) {
  return salesInvoiceDraftView.parse({
    ...salesInvoiceDraftSnapshot.parse(row.snapshot),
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
  function replay(row: DraftRow) {
    if (row.requestHash !== requestHash)
      throw new DomainError("RETRY_CONFLICT", 409);
    return view(row);
  }
  const prior = await tx.salesInvoiceDraft.findFirst({
    where: scopedRequest,
    select: draftSelect,
  });
  if (prior) return replay(prior);
  const snapshot = freeze(
    await prepare(tx, s, { deliveryId, serviceProofId }, proposal),
  );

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
  return view(created);
}

export async function readInvoiceDraft(tx: DbTx, s: Scope, id: string) {
  await requireModule(tx, s);
  return view(await findDraft(tx, s, id));
}

function assertEditable(row: DraftRow, expectedVersion: number) {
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
  const snapshot = freeze(await prepare(tx, s, row, { ...input, deliveryIds }));
  if (hash(snapshot) === hash(row.snapshot)) return view(row);
  const [updated] = await tx.salesInvoiceDraft.updateManyAndReturn({
    where: { ...tenant(s), id, version: expectedVersion, status: "draft" },
    data: { snapshot: json(snapshot), version: { increment: 1 } },
    select: draftSelect,
  });
  if (!updated) throw conflict();
  await audit(tx, s, "sales.invoice_draft.updated", id, {
    version: updated.version,
  });
  return view(updated);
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
  return view(discarded);
}
