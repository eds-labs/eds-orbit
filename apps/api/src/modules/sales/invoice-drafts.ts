import { randomUUID } from "node:crypto";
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
  salesInvoiceDraftSnapshot,
  salesInvoiceDraftView,
  type SalesInvoiceDraftPreview,
  type SalesInvoiceDraftProposal,
  type SalesInvoiceDraftSnapshot,
} from "../../../../../packages/schemas/src/sales-invoice-draft.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { formatMicros, parseAmount } from "../finance/contract.ts";
import {
  deliveryPositionOrderId,
  readDeliverySourceGroups,
  recordedDeliveryPositions,
} from "./delivery-sources.ts";
import { requireModule } from "./gate.ts";
import { salesLineNet, salesLineTax } from "./line-amounts.ts";
import { orderSource } from "./operations-context.ts";
import { offerSnapshot } from "./service.ts";
import {
  shipmentLineQuantity,
  storedSalesUnitSnapshot,
} from "./set-fulfilment.ts";

const draftSelect = {
  id: true,
  deliveryId: true,
  requestHash: true,
  snapshot: true,
  version: true,
  status: true,
  issuedInvoiceId: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.SalesInvoiceDraftSelect;

type DraftRow = Prisma.SalesInvoiceDraftGetPayload<{
  select: typeof draftSelect;
}>;

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const unavailable = () =>
  new DomainError("SALES_INVOICE_DRAFT_SOURCE_UNAVAILABLE", 409);
const conflict = () => new DomainError("SALES_INVOICE_DRAFT_CONFLICT", 409);

async function resolveContext(tx: DbTx, s: Scope, deliveryId: string) {
  const scope = tenant(s);
  const delivery = await tx.financeDelivery.findFirst({
    where: { ...scope, id: deliveryId },
    select: {
      id: true,
      orderId: true,
      orderRevision: true,
      externalKey: true,
      deliveredOn: true,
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
    select: {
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
    },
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
  return {
    context,
    saleLines: byLine,
    original: first.frozen,
    deliveredOn: delivery.deliveredOn.toISOString().slice(0, 10),
  };
}

export async function readInvoiceDraftContext(
  tx: DbTx,
  s: Scope,
  deliveryId: string,
) {
  await requireModule(tx, s);
  return (await resolveContext(tx, s, deliveryId)).context;
}

function prepareSelection(
  { context, saleLines }: Awaited<ReturnType<typeof resolveContext>>,
  input: SalesInvoiceDraftProposal,
): SalesInvoiceDraftPreview {
  if (context.currency !== input.currency)
    throw new DomainError("SALES_INVOICE_DRAFT_CURRENCY_MISMATCH", 409);
  if (context.sourceStatus !== "ready")
    throw new DomainError("SALES_INVOICE_DRAFT_SOURCE_UNVERIFIED", 409);
  const requested = new Map(
    input.lines.map(({ lineId, quantity }) => [lineId, quantity]),
  );
  if (
    requested.size !== input.lines.length ||
    input.lines.some(({ lineId }) => !saleLines.has(lineId))
  )
    throw unavailable();

  let totalNet = 0n;
  let totalTax = 0n;
  const lines = context.lines.flatMap((source) => {
    const quantity = requested.get(source.lineId);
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
  deliveryId: string,
  input: SalesInvoiceDraftProposal,
) {
  return prepareSelection(await resolveContext(tx, s, deliveryId), input);
}

export async function readInvoiceDraftIssuanceSource(
  tx: DbTx,
  s: Scope,
  draft: Pick<DraftRow, "deliveryId" | "snapshot">,
) {
  const changed = () =>
    new DomainError("SALES_INVOICE_ISSUE_SOURCE_CHANGED", 409);
  const stored = salesInvoiceDraftSnapshot.safeParse(draft.snapshot);
  if (!stored.success || stored.data.deliveryId !== draft.deliveryId)
    throw changed();

  try {
    const source = await resolveContext(tx, s, draft.deliveryId);
    const snapshot = freeze(
      prepareSelection(source, {
        currency: stored.data.currency,
        lines: stored.data.lines.map(({ lineId, quantity }) => ({
          lineId,
          quantity,
        })),
      }),
    );
    if (hash(snapshot) !== hash(stored.data)) throw changed();
    return { ...source, snapshot };
  } catch (error) {
    if (
      error instanceof DomainError &&
      [
        "NOT_FOUND",
        "SALES_INVOICE_DRAFT_SOURCE_UNAVAILABLE",
        "SALES_INVOICE_DRAFT_SOURCE_UNVERIFIED",
        "SALES_INVOICE_DRAFT_CURRENCY_MISMATCH",
        "SALES_INVOICE_DRAFT_QUANTITY_UNAVAILABLE",
        "ORDER_REVISION_NOT_FOUND",
        "ORDER_REVISION_DOCUMENT_INVALID",
        "NONREPRESENTABLE_INTEGER_BASE_QUANTITY",
        "SET_STOCK_QUANTITY_EXCEEDED",
      ].includes(error.code)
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
  return prepare(tx, s, deliveryId, salesInvoiceDraftProposal.parse(raw));
}

function freeze({
  context,
  lines,
  totals,
}: Awaited<ReturnType<typeof prepare>>): SalesInvoiceDraftSnapshot {
  const { deliveryId, deliveryReference, currency, customerName } = context;
  return salesInvoiceDraftSnapshot.parse({
    deliveryId,
    deliveryReference,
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
  const { requestId, deliveryId, currency, lines } =
    salesInvoiceDraftCreateInput.parse(raw);
  const requestHash = hash({
    deliveryId,
    currency,
    lines: lines
      .map(({ lineId, quantity }) => ({
        lineId,
        quantity: normalizeSalesQuantity(quantity),
      }))
      .sort((a, b) => a.lineId.localeCompare(b.lineId)),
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
    await prepare(tx, s, deliveryId, { currency, lines }),
  );

  const [created] = await tx.salesInvoiceDraft.createManyAndReturn({
    data: [
      {
        ...scopedRequest,
        id: randomUUID(),
        deliveryId,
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
    deliveryId,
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
  const snapshot = freeze(await prepare(tx, s, row.deliveryId, input));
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
