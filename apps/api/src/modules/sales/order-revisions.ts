import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { z } from "zod";
import { authDb, type DbTx } from "../../../../../packages/db/src/index.ts";
import {
  ids,
  json,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import {
  addSalesQuantities,
  compareSalesQuantities,
  subtractSalesQuantities,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesOrderRevisionApproval,
  salesOrderRevisionChange,
  salesOrderRevisionInput,
  salesOrderRevisionListQuery,
  salesOrderRevisionRecordedChange,
  type SalesOrderRevision,
  type SalesOrderRevisionInput,
  type SalesOrderRevisionList,
  type SalesOrderRevisionPreview,
} from "../../../../../packages/schemas/src/sales-order-revision.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { companyReference, requireCommercialPartner } from "../crm/contract.ts";
import { formatMicros, parseAmount } from "../finance/contract.ts";
import {
  assertOfferReferences,
  assertProductOperation,
  validateSetOfferSnapshot,
} from "../inventory/contract.ts";
import {
  customerSalesProfile,
  selectOfferPaymentConditions,
} from "./customer-conditions.ts";
import { requireModule } from "./gate.ts";
import { salesLineTotals } from "./line-amounts.ts";
import { readOrderSource, regulatoryItems } from "./operations-context.ts";
import { assertPdfLineText } from "./pdf.ts";
import {
  applyOpenOrderLineAdjustment,
  cancelRemainder,
  offerSnapshot,
  orderView,
  projectOpenOrderLineAdjustment,
  type OrderLine,
} from "./service.ts";
import { shipmentLineQuantity, storedSetSnapshot } from "./set-fulfilment.ts";

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const revisionSelect = { id: true, createdAt: true, changes: true } as const;
type Change = z.output<typeof salesOrderRevisionChange>;
type Adjustment = ReturnType<typeof projectOpenOrderLineAdjustment>;
type Snapshot = z.output<typeof offerSnapshot>;

function result(row: {
  id: string;
  createdAt: Date;
  changes: unknown;
}): SalesOrderRevision {
  return {
    ...salesOrderRevisionRecordedChange.parse(row.changes),
    id: row.id,
    createdAt: row.createdAt.toISOString(),
  };
}

function normalizedPrice(price: string, currency: Snapshot["currency"]) {
  return formatMicros(parseAmount(price, currency), currency);
}

function lineState(
  line: OrderLine,
  currency: Snapshot["currency"],
  values: OrderLine | Adjustment = line,
) {
  return {
    ordered: values.quantity,
    open: values.outstanding,
    reserved: values.reserved,
    delivered: line.delivered,
    canceled: values.canceled,
    unitNet: normalizedPrice(values.unitNet, currency),
  };
}

function chooseUnitPrice(
  price: string | undefined,
  current: string,
  currency: Snapshot["currency"],
) {
  if (price === undefined) return current;
  const amount = parseAmount(price, currency);
  if (amount <= 0n) throw new DomainError("PRICE_INVALID", 422);
  return amount === parseAmount(current, currency)
    ? current
    : formatMicros(amount, currency);
}

/** Build a document of the still-effective commercial commitment. The order
 * keeps all operational positions, including any fully canceled positions. */
function documentLines(
  lines: OrderLine[],
  changes: ReadonlyMap<string, Adjustment>,
  original: Snapshot,
  previousIds: string[] | null,
) {
  const priorById = previousIds
    ? new Map(previousIds.map((id, index) => [id, original.lines[index]]))
    : null;
  return lines.flatMap((line) => {
    const next = changes.get(line.id) ?? line;
    const quantity = subtractSalesQuantities(next.quantity, next.canceled);
    if (compareSalesQuantities(quantity, 0) <= 0) return [];
    const previous = priorById
      ? priorById.get(line.id)
      : original.lines[line.position];
    const keepPrice = Boolean(previous && next.unitNet === line.unitNet);
    const commercialArticleId = previous?.itemId ? null : previous?.articleId;
    const frozenUnit = next.unitSnapshot;
    const unitSnapshot =
      frozenUnit && frozenUnit.baseQuantity !== null
        ? { ...frozenUnit, baseQuantity: shipmentLineQuantity(line, quantity) }
        : frozenUnit;
    return [
      {
        lineId: line.id,
        document: {
          ...previous,
          id: line.sourceDraftLineId ?? line.sourceOfferLineId ?? previous?.id,
          itemId: commercialArticleId ? null : line.itemId,
          articleId: commercialArticleId ?? line.articleId,
          categoryId: line.categoryId,
          description: line.description,
          articleName: line.articleName ?? previous?.articleName,
          salesDescription: line.salesDescription ?? previous?.salesDescription,
          quantity,
          unitSnapshot,
          taxBasisPoints: line.taxBasisPoints,
          unitNet: normalizedPrice(
            keepPrice ? previous!.unitNet : next.unitNet,
            original.currency,
          ),
          effectiveUnitNet: normalizedPrice(next.unitNet, original.currency),
          discountBasisPoints: keepPrice
            ? previous!.discountBasisPoints
            : undefined,
        },
      },
    ];
  });
}

async function prepare(
  tx: DbTx,
  s: Scope,
  orderId: string,
  input: SalesOrderRevisionInput,
  before?: Awaited<ReturnType<typeof orderView>>,
) {
  const order = before ?? (await orderView(tx, s, orderId));
  if (order.version !== input.expectedVersion)
    throw new DomainError("ORDER_VERSION_CONFLICT", 409);
  if (order.directFulfillment || order.noChargeReplacement)
    throw new DomainError("ORDER_REVISION_NOT_AVAILABLE", 409);
  if (
    order.status !== "open" ||
    !order.lines.some(
      ({ outstanding }) => compareSalesQuantities(outstanding, 0) > 0,
    )
  )
    throw new DomainError("ORDER_REVISION_CLOSED", 409);
  const source = await readOrderSource(tx, s, orderId);
  if (Math.max(order.version, source.orderRevision) >= 2_147_483_647)
    throw new DomainError("ORDER_VERSION_CONFLICT", 409);
  const original = offerSnapshot.parse(source.snapshot);
  const byId = new Map(order.lines.map((line) => [line.id, line]));
  const candidates = input.lines.map((request) => {
    const line = byId.get(request.lineId);
    if (!line) throw new DomainError("NOT_FOUND", 404);
    const value =
      "quantity" in request
        ? projectOpenOrderLineAdjustment(line, {
            cancelQuantity: request.quantity,
          })
        : projectOpenOrderLineAdjustment(line, {
            quantity:
              request.openQuantity === undefined
                ? undefined
                : addSalesQuantities(
                    addSalesQuantities(line.delivered, line.canceled),
                    request.openQuantity,
                  ),
            unitNet: chooseUnitPrice(
              request.unitNet,
              line.unitNet,
              original.currency,
            ),
          });
    const before = lineState(line, original.currency);
    const after = lineState(line, original.currency, value);
    return { line, value, before, after };
  });
  const changed = candidates.filter(
    ({ before, after }) => !isDeepStrictEqual(before, after),
  );
  const beforeConditions: Change["beforeConditions"] = {
    paymentConditions:
      original.paymentConditions?.method || original.paymentConditions?.term
        ? original.paymentConditions
        : undefined,
    deliveryTerms: source.deliveryDetails?.deliveryTerms ?? null,
  };
  const selection = input.kind === "amendment" ? input : undefined;
  const resolved =
    selection?.paymentMethodId || selection?.paymentTermId
      ? await selectOfferPaymentConditions(tx, s, {
          methodId: selection.paymentMethodId ?? undefined,
          termId: selection.paymentTermId ?? undefined,
        })
      : {};
  const method =
    selection?.paymentMethodId === undefined
      ? original.paymentConditions?.method
      : resolved.method;
  const term =
    selection?.paymentTermId === undefined
      ? original.paymentConditions?.term
      : resolved.term;
  const deliveryTerms =
    selection?.deliveryTerms === undefined
      ? beforeConditions.deliveryTerms
      : selection.deliveryTerms;
  const afterConditions: Change["afterConditions"] = {
    paymentConditions:
      method || term
        ? { ...(method && { method }), ...(term && { term }) }
        : undefined,
    deliveryTerms,
  };
  if (
    !changed.length &&
    isDeepStrictEqual(beforeConditions, afterConditions)
  )
    throw new DomainError("ORDER_REVISION_NO_CHANGE", 409);

  if (selection) {
    try {
      if (selection.paymentMethodId && method) assertPdfLineText(method.name);
      if (selection.paymentTermId && term) assertPdfLineText(term.name);
      if (selection.deliveryTerms && deliveryTerms)
        assertPdfLineText(deliveryTerms);
    } catch {
      throw new DomainError("ORDER_TEXT_PDF_UNSUPPORTED", 422);
    }
  }
  const increases = changed.flatMap(({ line, value }) => {
    const quantity = subtractSalesQuantities(value.quantity, line.quantity);
    return compareSalesQuantities(quantity, 0) > 0 ? [{ line, quantity }] : [];
  });
  if (input.kind === "amendment" && source.companyId) {
    const { counterpartyId } = await companyReference(tx, s, source.companyId);
    await requireCommercialPartner(tx, s, counterpartyId);
    if (increases.length) {
      const customer = await customerSalesProfile(tx, s, counterpartyId);
      if (customer?.active === false)
        throw new DomainError("CUSTOMER_PROFILE_ARCHIVED", 409);
    }
  }
  if (increases.length) {
    const references = increases.flatMap<
      { itemId: string } | { articleId: string }
    >(({ line }) =>
      line.itemId
        ? [{ itemId: line.itemId }]
        : line.articleId
          ? [{ articleId: line.articleId }]
          : [],
    );
    await assertOfferReferences(tx, s, references, "accept");
    for (const { line } of increases) {
      const set = storedSetSnapshot(line);
      if (set) await validateSetOfferSnapshot(tx, s, set, true);
    }
  }
  const projections = new Map(
    changed.map(({ line, value }) => [line.id, value]),
  );
  const beforeLines = documentLines(
    order.lines,
    new Map(),
    original,
    source.lineIds,
  );
  const afterLines = documentLines(
    order.lines,
    projections,
    original,
    source.lineIds,
  );
  const amountFor = (entries: typeof beforeLines) =>
    salesLineTotals({
      currency: original.currency,
      lines: entries.map(({ document }) => document),
    });
  const beforeAmounts = amountFor(beforeLines);
  const afterAmounts = amountFor(afterLines);
  const { net, tax, gross } = afterAmounts.totals;
  const info: Change = salesOrderRevisionChange.parse({
    expectedVersion: input.expectedVersion,
    previousRevision: source.orderRevision,
    revision: source.orderRevision + 1,
    kind: input.kind,
    reason: input.reason,
    currency: original.currency,
    lines: changed.map(({ line, value, before, after }) => ({
      lineId: line.id,
      description: line.articleName ?? line.description,
      unit: value.unitSnapshot?.unitCode,
      before,
      after,
      reservationReleased: value.released,
    })),
    beforeConditions,
    afterConditions,
    beforeTotals: {
      net: beforeAmounts.totals.net,
      tax: beforeAmounts.totals.tax,
      gross: beforeAmounts.totals.gross,
    },
    afterTotals: { net, tax, gross },
  });
  const dispatchInstructions =
    source.deliveryDetails?.dispatchInstructions ?? null;
  const updatedSnapshot = {
    ...(source.snapshot as Record<string, unknown>),
    paymentConditions: afterConditions.paymentConditions,
    deliveryDetails: undefined,
    lines: afterLines.map(({ document }) => document),
    amounts: afterAmounts,
  };
  const shippingMethod = source.deliveryDetails?.shippingMethod;
  const document = {
    snapshot: updatedSnapshot,
    deliveryDetails:
      deliveryTerms || dispatchInstructions || shippingMethod
        ? { deliveryTerms, dispatchInstructions, ...(shippingMethod && { shippingMethod }) }
        : null,
    lineIds: afterLines.map(({ lineId }) => lineId),
  };
  const approvalHash = hash({
    ...tenant(s),
    userId: s.userId,
    orderId,
    input,
    info,
    document,
    // Fulfillment and reservations need not advance the general order version.
    // Bind their exact state, including positions outside the changed selection.
    fulfillment: order.lines.map((line) => [
      line.id,
      lineState(line, original.currency),
    ]),
    destination: order.destination,
  });
  return {
    order,
    changed,
    increases,
    projections,
    info,
    document,
    approvalHash,
  };
}

export async function previewOrderRevision(
  tx: DbTx,
  s: Scope,
  orderId: string,
  raw: unknown,
): Promise<SalesOrderRevisionPreview> {
  const input = salesOrderRevisionInput.parse(raw);
  const { info, approvalHash } = await prepare(tx, s, orderId, input);
  return { ...info, approvalHash };
}

export async function approveOrderRevision(
  tx: DbTx,
  s: Scope,
  orderId: string,
  raw: unknown,
): Promise<SalesOrderRevision> {
  await requireModule(tx, s);
  const { externalKey, approvalHash, confirmed, ...input } =
    salesOrderRevisionApproval.parse(raw);
  const scope = tenant(s);
  const requestHash = hash({
    ...scope,
    userId: s.userId,
    orderId,
    ...input,
    approvalHash,
    confirmed,
  });
  const previous = await tx.salesOrderRevision.findUnique({
    where: { projectId_externalKey: { projectId: s.projectId, externalKey } },
    select: { ...revisionSelect, requestHash: true, orderId: true },
  });
  if (previous) {
    if (previous.orderId !== orderId || previous.requestHash !== requestHash)
      throw new DomainError("RETRY_CONFLICT", 409);
    return result(previous);
  }
  const approval = await prepare(tx, s, orderId, input);
  if (approval.approvalHash !== approvalHash)
    throw new DomainError("ORDER_REVISION_APPROVAL_CHANGED", 409);

  const { increases } = approval;
  if (increases.length) {
    const items = await regulatoryItems(tx, s, increases);
    if (items.length)
      await assertProductOperation(tx, s, {
        action: "order",
        items,
        destinationCountry: approval.order.destination?.country ?? null,
        reference: { kind: "order", id: orderId },
      });
  }
  const stillOpen = approval.order.lines.some(
    (line) =>
      compareSalesQuantities(
        (approval.projections.get(line.id) ?? line).outstanding,
        0,
      ) > 0,
  );
  const { count } = await tx.financeSaleOrder.updateMany({
    where: {
      ...scope,
      id: orderId,
      status: "open",
      version: input.expectedVersion,
    },
    data: {
      version: { increment: 1 },
      ...(stillOpen ? {} : { status: "closed" }),
    },
  });
  if (count !== 1) throw new DomainError("ORDER_VERSION_CONFLICT", 409);
  for (const { line, value } of approval.changed) {
    await applyOpenOrderLineAdjustment(tx, s, orderId, line, value, {
      prefix: `order-revision:${externalKey}:`,
      requestHash,
    });
  }
  return appendRevision(tx, s, orderId, approval, externalKey, requestHash);
}

async function appendRevision(
  tx: DbTx,
  s: Scope,
  orderId: string,
  {
    info,
    document,
  }: Pick<Awaited<ReturnType<typeof prepare>>, "info" | "document">,
  externalKey: string,
  requestHash: string,
) {
  const actor = await authDb.user.findUnique({
    where: { id: s.userId },
    select: { name: true },
  });
  const actorName = actor?.name.trim().slice(0, 200);
  const saved = await tx.salesOrderRevision.create({
    data: {
      ...ids(s),
      orderId,
      externalKey,
      requestHash,
      revision: info.revision,
      expectedVersion: info.expectedVersion,
      kind: info.kind,
      reason: info.reason,
      changes: json({ ...info, ...(actorName && { actorName }) }),
      document: json(document),
      createdBy: s.userId,
    },
    select: revisionSelect,
  });
  await audit(tx, s, "sales.order.revision_approved", orderId, {
    revisionId: saved.id,
    revision: info.revision,
    kind: info.kind,
    lineCount: info.lines.length,
  });
  return result(saved);
}

/** Keep the original API and Set replay semantics on the same commercial
 * history. Its operation key is already resolved by the original service. */
export async function cancelOrderWithHistory(
  tx: DbTx,
  s: Scope,
  orderId: string,
  raw: unknown,
) {
  const before = await orderView(tx, s, orderId);
  const updated = await cancelRemainder(tx, s, orderId, raw);
  const previous = new Map(
    before.lines.map((line) => [line.id, line.canceled]),
  );
  const lines = updated.lines.flatMap((line) => {
    const quantity = subtractSalesQuantities(
      line.canceled,
      previous.get(line.id) ?? line.canceled,
    );
    return compareSalesQuantities(quantity, 0) > 0
      ? [{ lineId: line.id, quantity }]
      : [];
  });
  if (!lines.length) return updated;
  const input: SalesOrderRevisionInput = {
    kind: "cancellation",
    expectedVersion: before.version,
    reason: "Open quantity canceled through the existing order operation",
    lines,
  };
  const approval = await prepare(tx, s, orderId, input, before);
  const { count } = await tx.financeSaleOrder.updateMany({
    where: { ...tenant(s), id: orderId, version: before.version },
    data: { version: { increment: 1 } },
  });
  if (count !== 1) throw new DomainError("ORDER_VERSION_CONFLICT", 409);
  await appendRevision(
    tx,
    s,
    orderId,
    approval,
    randomUUID(),
    hash({
      scope: tenant(s),
      userId: s.userId,
      orderId,
      input,
    }),
  );
  return orderView(tx, s, orderId);
}

export async function listOrderRevisions(
  tx: DbTx,
  s: Scope,
  orderId: string,
  raw: unknown,
): Promise<SalesOrderRevisionList> {
  await requireModule(tx, s);
  const scope = tenant(s);
  const order = await tx.financeSaleOrder.findFirst({
    where: { ...scope, id: orderId },
    select: { id: true },
  });
  if (!order) throw new DomainError("NOT_FOUND", 404);
  const { page, pageSize } = salesOrderRevisionListQuery.parse(raw);
  const where = { ...scope, orderId };
  const total = await tx.salesOrderRevision.count({ where });
  const rows = await tx.salesOrderRevision.findMany({
    where,
    select: revisionSelect,
    orderBy: { revision: "desc" },
    skip: (page - 1) * pageSize,
    take: pageSize,
  });
  return { items: rows.map(result), total, page, pageSize };
}
