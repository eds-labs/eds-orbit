import { queueReleasedStock, type ReservationMovement } from "./released-stock.ts";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { authDb, Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import {
  ids,
  json,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import {
  addSalesQuantities,
  compareSalesQuantities,
  salesQuantityDecimal,
  subtractSalesQuantities,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesOrderRevisionApproval,
  type SalesOrderFreightRevisionPreview,
  salesOrderRevisionChange,
  salesOrderRevisionInput,
  salesOrderRevisionListQuery,
  salesOrderRevisionRecordedChange,
  salesOrderRevisionSaveInput,
  type SalesOrderRevisionSaveInput,
  type SalesOrderRevision,
  type SalesOrderRevisionInput,
  type SalesOrderRevisionList,
  type SalesOrderRevisionPreview,
} from "../../../../../packages/schemas/src/sales-order-revision.ts";
import type { SalesDeliveryDetails } from "../../../../../packages/schemas/src/sales-delivery-details.ts";
import { formattedSalesDocumentAddress, type SalesDocumentAddressSnapshot } from "../../../../../packages/schemas/src/sales-document-addresses.ts";
import { orderPriceEvidence } from "../../../../../packages/schemas/src/sales-order-draft.ts";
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
import { displayShippingAgreement, displaySalesShippingCharge, salesLineTotals } from "./line-amounts.ts";
import { assertFreightOverrideAccess, assertSalesFreightChangesEnabled, bindingFreightLines, freightGroupLineId, isAgreementFreight, prepareShippingAgreement } from "./freight-agreement.ts";
import { resolveOrderDraftTerms } from "./order-draft-terms.ts";
import { pinOrderDraftPrices, refreshOrderRevisionBookPrice } from "./order-draft-prices.ts";
import { readSalesDiscountRule } from "./discount-approvals.ts";
import { automaticDocumentTaxContext, resolveDocumentTaxes, assertDocumentTaxReady } from "./document-tax.ts";
import { orderShippingChargeLineId, resolveOrderShippingCharge } from "./order-shipping-charge.ts";
import { bindNativeOrderLines, reserveAvailableOrderLines } from "./release-order.ts";
import { legacyDraftUnit, resolveNativeOrderDraftLines } from "./order-drafts.ts";
import { assertOrderProcessContent } from "./order-process-policy.ts";
import { activeOrderPickLock } from "./pick-lock.ts";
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
import { enableSetSalesWrites, shipmentLineQuantity, storedSetSnapshot } from "./set-fulfilment.ts";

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
  const freightSourceId = lines[0] && orderShippingChargeLineId(lines[0].orderId);
  const freight = freightSourceId && lines.find(({ sourceDraftLineId }) => sourceDraftLineId === freightSourceId);
  const ordered = freight ? [...lines.filter(({ id }) => id !== freight.id), freight] : lines;
  return ordered.flatMap((line) => {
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
    if (input.kind !== "cancellation" && isAgreementFreight(order, line))
      throw new DomainError("ORDER_REVISION_SHIPPING_CHARGE_MANAGED", 409);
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
                    addSalesQuantities(
                      addSalesQuantities(line.delivered, line.performed),
                      line.canceled,
                    ),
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
  const amendmentPartnerId = input.kind === "amendment" && source.companyId
    ? (await companyReference(tx, s, source.companyId)).counterpartyId
    : undefined;
  if (amendmentPartnerId) {
    await requireCommercialPartner(tx, s, amendmentPartnerId);
    if (increases.length) {
      const customer = await customerSalesProfile(tx, s, amendmentPartnerId);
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
  if (original.shippingAgreement?.tax?.status === "resolved") {
    const groups = original.shippingAgreement.tax.groups;
    const available = new Set(afterLines.flatMap(({ document }) => document.id ? [document.id] : []));
    for (const { line, value } of changed) {
      if (isAgreementFreight(order, line) && positive(value.outstanding))
        throw new DomainError("ORDER_REVISION_SHIPPING_CHARGE_MANAGED", 409);
    }
    if (groups.some(({ key, sources }) => available.has(freightGroupLineId(order.offerId ?? orderId, key)) &&
      !sources.some(({ lineId }) => available.has(lineId)))) throw new DomainError("SALES_SHIPPING_REVIEW_REQUIRED", 409);
  }
  if (input.kind === "amendment") {
    await requireRevisionDiscountEligibility(tx, s, [], afterLines, byId);
    if (amendmentPartnerId) {
      const priceEvidence = readRevisionPriceEvidence(source.snapshot);
      const oldAmounts = new Map(
        beforeLines.map(({ lineId, document }) => [lineId, document]),
      );
      const changedPrices = afterLines.flatMap(({ lineId, document }) => {
        const previous = oldAmounts.get(lineId);
        if (!previous) return [];
        const id = document.id ?? lineId;
        const evidence = priceEvidence.get(id);
        const operational = byId.get(lineId)!;
        const changedBookQuantity = evidence?.applied.source === "price_book" &&
          !positive(addSalesQuantities(operational.delivered, operational.performed)) &&
          compareSalesQuantities(previous.quantity, document.quantity) !== 0;
        if (!changedBookQuantity && previous.effectiveUnitNet === document.effectiveUnitNet)
          return [];
        const unit = (document.unitSnapshot?.unitCode ?? document.unit ?? "c62").toLowerCase();
        return [{
          selection: undefined,
          line: { ...document, id, unit, unitCode: unit, priceEvidence: evidence },
          prior: { ...previous, id, unit, priceEvidence: evidence },
        }];
      });
      // Legacy requests have no price review or override input. Honor their
      // unmanaged prices, and use the direct editor for a governed change.
      await pinOrderDraftPrices(tx, s, {
        partnerId: amendmentPartnerId, currency: original.currency, keepPrior: false,
      }, changedPrices);
    }
  }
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
  const freightDocument = beforeLines.length && original.amounts?.shipping
    ? afterLines.find(({ document }) => document.id === orderShippingChargeLineId(orderId))?.document
    : undefined;
  const updatedSnapshot = {
    ...(source.snapshot as Record<string, unknown>),
    paymentConditions: afterConditions.paymentConditions,
    deliveryDetails: undefined,
    lines: afterLines.map(({ document }) => document),
    amounts: {
      ...afterAmounts,
      ...(original.shippingAgreement && afterLines.some(({ lineId }) => isAgreementFreight(order, byId.get(lineId)!)) &&
        { shipping: displayShippingAgreement(original.currency, original.shippingAgreement) }),
      ...(freightDocument && { shipping: displaySalesShippingCharge(original.currency, freightDocument) }),
    },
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
  const movements: ReservationMovement[] = [];
  for (const { line, value } of approval.changed) {
    movements.push(...await applyOpenOrderLineAdjustment(tx, s, orderId, line, value, {
      prefix: `order-revision:${externalKey}:`,
      requestHash,
    }));
  }
  await queueReleasedStock(tx, s, orderId, input.kind === "cancellation" ? "cancellation" : "revision", movements);
  return appendRevision(tx, s, orderId, approval, externalKey, requestHash);
}

async function appendRevision(
  tx: DbTx,
  s: Scope,
  orderId: string,
  {
    info,
    document,
  }: {
    info: Change;
    document: {
      snapshot: Record<string, unknown>;
      deliveryDetails: SalesDeliveryDetails | null;
      lineIds: string[];
    };
  },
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

const positive = (quantity: Parameters<typeof compareSalesQuantities>[0]) =>
  compareSalesQuantities(quantity, 0) > 0;

type CurrentOrder = Awaited<ReturnType<typeof orderView>>;
type DirectLineChange = SalesOrderRevisionSaveInput["lines"][number];
type CommercialEntry = ReturnType<typeof documentLines>[number];

function pickDocumentTotals({ net, tax, gross }: Change["afterTotals"]) {
  return { net, tax, gross };
}

function revisionConditions(
  order: Pick<CurrentOrder, "paymentConditions" | "documentAddresses"> &
    { deliveryDetails?: SalesDeliveryDetails | null },
): Change["beforeConditions"] {
  return {
    paymentConditions: order.paymentConditions,
    deliveryTerms: order.deliveryDetails?.deliveryTerms ?? null,
    shippingAddress: order.documentAddresses?.shipping,
    shippingMethod: order.deliveryDetails?.shippingMethod ?? undefined,
  };
}

function assertRevisionText(conditions: Change["afterConditions"]) {
  try {
    const values = [
      conditions.paymentConditions?.method?.name,
      conditions.paymentConditions?.term?.name,
      conditions.deliveryTerms,
      conditions.shippingMethod?.name,
      conditions.shippingAddress && formattedSalesDocumentAddress(conditions.shippingAddress),
    ];
    for (const value of values) if (value) assertPdfLineText(value);
  } catch {
    throw new DomainError("ORDER_TEXT_PDF_UNSUPPORTED", 422);
  }
}

function revisedShippingAddress(
  order: CurrentOrder,
  input: SalesOrderRevisionSaveInput["shippingAddress"],
): SalesDocumentAddressSnapshot | undefined {
  if (!input) return order.documentAddresses?.shipping;
  if (order.destination?.kind !== "delivery")
    throw new DomainError("ORDER_REVISION_SHIPPING_ADDRESS_NOT_AVAILABLE", 409);
  const billing = order.documentAddresses?.billing;
  if (input === "billing") {
    if (!billing) throw new DomainError("ORDER_REVISION_BILLING_ADDRESS_REQUIRED", 409);
    return { ...billing, kind: "shipping" };
  }
  return {
    id: order.documentAddresses?.shipping?.id ?? order.id,
    kind: "shipping",
    label: order.documentAddresses?.shipping?.label ?? null,
    name: order.documentAddresses?.shipping?.name ?? billing?.name ?? order.recipient?.name ?? "",
    ...input,
    houseNumber: input.houseNumber ?? null,
    extra: input.extra ?? null,
    region: input.region ?? null,
  };
}

function directLineAdjustment(line: OrderLine, change: DirectLineChange, currency: Snapshot["currency"]) {
  if (change.remove)
    return projectOpenOrderLineAdjustment(line, { cancelQuantity: line.outstanding });
  const requested = change.openQuantity;
  const quantity = requested === undefined
    ? undefined
    : addSalesQuantities(
        addSalesQuantities(addSalesQuantities(line.delivered, line.performed), line.canceled),
        requested,
      );
  return projectOpenOrderLineAdjustment(line, {
    quantity,
    unitNet: chooseUnitPrice(change.unitNet, line.unitNet, currency),
  });
}

async function revisionTaxContext(
  tx: DbTx, s: Scope, original: Snapshot, previous: CurrentOrder["destination"],
  destination: CurrentOrder["destination"], routingChanged: boolean, methodId?: string,
) {
  const saved = original.taxContext;
  if (!routingChanged) return saved;
  if (!saved?.automatic) {
    if (previous?.country !== destination?.country)
      throw new DomainError("SALES_TAX_REVIEW_REQUIRED", 409);
    return saved;
  }
  const route = await automaticDocumentTaxContext(tx, s, destination ?? undefined, original.businessType, methodId);
  return route.countryCode === saved.countryCode &&
    route.dispatchCountry === saved.dispatchCountry &&
    route.treatment === saved.treatment
    ? saved : route;
}

type RevisionPriceEvidence = { lineId: string; evidence: z.infer<typeof orderPriceEvidence> };

function readRevisionPriceEvidence(snapshot: unknown) {
  const { priceProvenance } = z.object({
    priceProvenance: z.array(z.object({
      lineId: z.uuid(),
      evidence: orderPriceEvidence,
    })).optional(),
  }).parse(snapshot);
  return new Map(priceProvenance?.map(({ lineId, evidence }) => [lineId, evidence]));
}

async function priceRevisionLines(tx: DbTx, s: Scope, input: {
  currency: Snapshot["currency"];
  partnerId: string;
  existing: CommercialEntry[];
  priorById: ReadonlyMap<string, CommercialEntry["document"]>;
  selectionById: ReadonlyMap<string, DirectLineChange>;
  linesById: ReadonlyMap<string, OrderLine>;
  knownPriceEvidence: ReadonlyMap<string, RevisionPriceEvidence["evidence"]>;
}) {
  const known = new Map(input.knownPriceEvidence);
  const lines = input.existing.map(({ document }) => document);
  const checks = input.existing.flatMap(({ lineId, document }, index) => {
    const selection = input.selectionById.get(lineId);
    const operational = input.linesById.get(lineId)!;
    const old = input.priorById.get(lineId);
    const priceChanged = selection?.unitNet !== undefined &&
      parseAmount(selection.unitNet, input.currency) !== parseAmount(operational.unitNet, input.currency);
    const id = document.id ?? lineId;
    const evidence = known.get(operational.sourceDraftLineId ?? operational.sourceOfferLineId ?? old?.id ?? lineId);
    const changedQuantity = old && compareSalesQuantities(old.quantity, document.quantity) !== 0;
    const refreshBook = !priceChanged && !selection?.pricing && changedQuantity &&
      evidence?.applied.source === "price_book" &&
      !positive(addSalesQuantities(operational.delivered, operational.performed));
    if (!priceChanged && !selection?.pricing && !refreshBook) return [];
    const unit = (document.unitSnapshot?.unitCode ?? document.unit ?? "c62").toLowerCase();
    return [{
      index,
      selection: selection?.pricing,
      refreshBook,
      line: { ...document, id, unit, priceEvidence: evidence },
      prior: old && {
        ...old, id: old.id ?? lineId, unit: old.unit ?? unit,
        priceEvidence: evidence,
      },
    }];
  });
  const explicit = checks.filter(({ refreshBook }) => !refreshBook);
  const verified = await pinOrderDraftPrices(tx, s, {
    partnerId: input.partnerId, currency: input.currency, keepPrior: false,
  }, explicit);
  function accept(index: number, { priceEvidence, ...line }: typeof verified[number]) {
    if (priceEvidence) known.set(line.id, priceEvidence);
    else known.delete(line.id);
    lines[index] = line;
  }
  for (const [index, check] of explicit.entries()) accept(check.index, verified[index]!);
  for (const check of checks.filter(({ refreshBook }) => refreshBook)) {
    accept(check.index, await refreshOrderRevisionBookPrice(
      tx, s, input.partnerId, input.currency, check.line,
    ));
  }
  const positions = new Set(lines.flatMap(({ id }) => id ? [id] : []));
  return {
    lines,
    evidence: [...known].filter(([lineId]) => positions.has(lineId))
      .map(([lineId, evidence]) => ({ lineId, evidence })),
  };
}

async function requireRevisionDiscountEligibility(
  tx: DbTx, s: Scope, additions: readonly { discountBasisPoints?: number }[],
  existing: CommercialEntry[], linesById: ReadonlyMap<string, OrderLine>,
) {
  const increased = existing.filter(({ lineId, document }) => {
    const line = linesById.get(lineId)!;
    const effective = subtractSalesQuantities(line.quantity, line.canceled);
    return compareSalesQuantities(document.quantity, effective) > 0;
  });
  const discounts = [...additions, ...increased.map(({ document }) => document)]
    .map(({ discountBasisPoints }) => discountBasisPoints ?? 0)
    .filter((discount) => discount > 0);
  if (!discounts.length) return;
  const { thresholdBasisPoints } = await readSalesDiscountRule(tx, s);
  if (thresholdBasisPoints !== null && discounts.some((discount) => discount >= thresholdBasisPoints))
    throw new DomainError("SALES_DISCOUNT_APPROVAL_REQUIRED", 409);
}

/**
 * Save the native released order and its revision as one project-locked
 * transaction. The original release snapshot and every previously issued
 * document remain the source of their historical versions.
 */
export function saveOrderRevision(tx: DbTx, s: Scope, orderId: string, raw: unknown) {
  return reviseOrder(tx, s, orderId, raw, "save");
}

export function previewOrderFreight(tx: DbTx, s: Scope, orderId: string, raw: unknown) {
  return reviseOrder(tx, s, orderId, raw, "preview");
}

function reviseOrder(tx: DbTx, s: Scope, orderId: string, raw: unknown, mode: "save"): Promise<SalesOrderRevision>;
function reviseOrder(tx: DbTx, s: Scope, orderId: string, raw: unknown, mode: "preview"): Promise<SalesOrderFreightRevisionPreview>;
async function reviseOrder(
  tx: DbTx, s: Scope, orderId: string, raw: unknown, mode: "save" | "preview",
): Promise<SalesOrderRevision | SalesOrderFreightRevisionPreview> {
  await requireModule(tx, s);
  const input = salesOrderRevisionSaveInput.parse(raw);
  if ((mode === "preview" || input.freightApprovalHash) && !input.freightTerms)
    throw new DomainError("SALES_SHIPPING_REVIEW_REQUIRED", 422);
  const scope = tenant(s);
  const requestHash = hash({ ...scope, actorId: s.userId, orderId, input });
  const previous = await tx.salesOrderRevision.findUnique({
    where: { projectId_externalKey: { projectId: s.projectId, externalKey: input.externalKey } },
    select: { ...revisionSelect, requestHash: true, orderId: true },
  });
  if (previous) {
    if (mode === "preview") throw new DomainError("ORDER_VERSION_CONFLICT", 409);
    if (previous.orderId !== orderId || previous.requestHash !== requestHash)
      throw new DomainError("RETRY_CONFLICT", 409);
    return result(previous);
  }
  if (mode === "preview" || input.freightTerms) assertSalesFreightChangesEnabled();
  const order = await orderView(tx, s, orderId);
  if (order.version !== input.expectedVersion)
    throw new DomainError("ORDER_VERSION_CONFLICT", 409);
  if (order.immediateSale || order.directFulfillment || order.noChargeReplacement)
    throw new DomainError("ORDER_REVISION_NOT_AVAILABLE", 409);
  if (order.status !== "open" || !order.lines.some(({ outstanding }) => positive(outstanding)))
    throw new DomainError("ORDER_REVISION_CLOSED", 409);
  const source = await readOrderSource(tx, s, orderId);
  if (Math.max(order.version, source.orderRevision) >= 2_147_483_647)
    throw new DomainError("ORDER_VERSION_CONFLICT", 409);
  const original = offerSnapshot.parse(source.snapshot);
  const { counterpartyId } = await companyReference(tx, s, source.companyId);
  await requireCommercialPartner(tx, s, counterpartyId);

  const locked = await activeOrderPickLock(tx, s, orderId);
  const beforeConditions = revisionConditions(order);
  const terms = await resolveOrderDraftTerms(tx, s, {
    paymentMethodId: input.paymentMethodId,
    paymentTermId: input.paymentTermId,
    shippingMethodId: input.shippingMethodId,
    ...(input.deliveryTerms !== undefined && { deliveryDetails: { deliveryTerms: input.deliveryTerms } }),
  }, {
    paymentConditions: original.paymentConditions,
    deliveryDetails: source.deliveryDetails ?? undefined,
  });
  const shipping = revisedShippingAddress(order, input.shippingAddress);
  const destination = shipping && order.destination?.kind === "delivery"
    ? { ...order.destination, country: shipping.countryCode }
    : order.destination;
  const shippingChanged = !isDeepStrictEqual(shipping, order.documentAddresses?.shipping);
  const methodChanged = terms?.deliveryDetails?.shippingMethod?.id !== source.deliveryDetails?.shippingMethod?.id;
  if (locked && (shippingChanged || methodChanged))
    throw new DomainError("ORDER_PICK_HEADER_LOCKED", 409);
  const afterConditions = revisionConditions({
    paymentConditions: terms?.paymentConditions,
    deliveryDetails: terms?.deliveryDetails,
    documentAddresses: { shipping },
  });
  assertRevisionText(afterConditions);

  const historical = await tx.salesInvoiceAllocation.findMany({
    where: { ...scope, orderId },
    distinct: ["orderLineId"],
    select: { orderLineId: true },
  });
  const invoiced = new Set(historical.map(({ orderLineId }) => orderLineId));
  const beforeEntries = documentLines(order.lines, new Map(), original, source.lineIds);
  const priorById = new Map(beforeEntries.map(({ lineId, document }) => [lineId, document]));
  const linesById = new Map(order.lines.map((line) => [line.id, line]));
  const selectionById = new Map(input.lines.map((line) => [line.lineId, line]));
  const freightSourceId = orderShippingChargeLineId(orderId);
  const freight = order.lines.find(({ sourceDraftLineId }) => sourceDraftLineId === freightSourceId);
  const changes = new Map<string, Adjustment>();
  for (const change of input.lines) {
    const line = linesById.get(change.lineId);
    if (!line) throw new DomainError("NOT_FOUND", 404);
    if (line.id === freight?.id || isAgreementFreight(order, line))
      throw new DomainError("ORDER_REVISION_SHIPPING_CHARGE_MANAGED", 409);
    if (invoiced.has(line.id) && !positive(addSalesQuantities(line.delivered, line.performed)))
      throw new DomainError("ORDER_REVISION_HISTORICAL_LINE", 409);
    const value = directLineAdjustment(line, change, original.currency);
    const minimum = locked?.lines.find(({ lineId }) => lineId === line.id)?.quantity;
    if (minimum !== undefined && compareSalesQuantities(value.outstanding, minimum) < 0)
      throw new DomainError("ORDER_PICK_LINE_LOCKED", 409);
    if (!isDeepStrictEqual(lineState(line, original.currency), lineState(line, original.currency, value)))
      changes.set(line.id, value);
  }

  const nextTax = await revisionTaxContext(tx, s, original, order.destination,
    destination, shippingChanged || methodChanged, terms?.deliveryDetails?.shippingMethod?.id);
  const taxChanged = !isDeepStrictEqual(nextTax, original.taxContext);
  const taxInput = {
    taxContext: nextTax,
    partnerId: counterpartyId,
    businessType: original.businessType,
    destination: destination ?? undefined,
  };
  const groupedRows = new Map(order.lines.filter((line) => isAgreementFreight(order, line))
    .map((line) => [line.sourceDraftLineId ?? line.sourceOfferLineId!, line]));
  const groupedIds = new Set([...groupedRows.values()].map(({ id }) => id));
  const existing = documentLines(order.lines, changes, original, source.lineIds)
    .filter(({ lineId }) => lineId !== freight?.id && !groupedIds.has(lineId));
  const hasOpenQuantity = (lineId: string) =>
    positive((changes.get(lineId) ?? linesById.get(lineId)!).outstanding);
  if (taxChanged) {
    const open = existing.filter(({ lineId }) => hasOpenQuantity(lineId));
    if (open.length) {
      const taxed = await resolveDocumentTaxes(tx, s, taxInput, open.map(({ document }) => document));
      assertDocumentTaxReady(taxed);
      for (const [index, document] of taxed.entries()) open[index]!.document = document;
    }
  }
  const priced = await priceRevisionLines(tx, s, {
    knownPriceEvidence: readRevisionPriceEvidence(source.snapshot),
    currency: original.currency,
    partnerId: counterpartyId,
    existing,
    priorById,
    selectionById,
    linesById,
  });
  const commercialLines = priced.lines;
  const additionsRequested = input.addedLines ?? [];
  const increased = order.lines.filter((line) => {
    const next = changes.get(line.id);
    return next && compareSalesQuantities(next.outstanding, line.outstanding) > 0;
  });
  if (additionsRequested.length || increased.length) {
    const profile = await customerSalesProfile(tx, s, counterpartyId);
    if (profile?.active === false) throw new DomainError("CUSTOMER_PROFILE_ARCHIVED", 409);
  }
  if (increased.length) {
    const references = increased.flatMap<{ itemId: string } | { articleId: string }>(
      ({ itemId, articleId }) => itemId ? [{ itemId }] : articleId ? [{ articleId }] : [],
    );
    await assertOfferReferences(tx, s, references, "accept");
    for (const line of increased) {
      const set = storedSetSnapshot(line);
      if (set) await validateSetOfferSnapshot(tx, s, set, true);
    }
  }
  const previousSourceIds = new Set([
    freightSourceId,
    ...order.lines.flatMap(({ id, sourceDraftLineId, sourceOfferLineId }) =>
      [id, sourceDraftLineId, sourceOfferLineId].filter((value): value is string => value !== null),
    ),
  ]);
  if (additionsRequested.some(({ id }) => previousSourceIds.has(id.toLowerCase())))
    throw new DomainError("ORDER_REVISION_LINE_ID_CONFLICT", 409);

  const additions = additionsRequested.length ? await resolveNativeOrderDraftLines(
    tx, s,
    { currency: original.currency, lines: additionsRequested },
    [], undefined, original.contentLanguage,
    { partnerId: counterpartyId, keepPrior: false },
    taxInput,
  ) : [];
  assertDocumentTaxReady(additions);
  await requireRevisionDiscountEligibility(tx, s, additions, existing, linesById);

  const nextPosition = order.lines.reduce((max, line) => Math.max(max, line.position + 1), 0);
  for (const line of additions) {
    try {
      assertPdfLineText(line.articleName ?? line.description, line.salesDescription);
      assertPdfLineText(line.unitSnapshot?.unitCode ?? line.unit);
    } catch {
      throw new DomainError("ORDER_TEXT_PDF_UNSUPPORTED", 422);
    }
  }
  const nativeRows = await bindNativeOrderLines(tx, s, orderId, additions, nextPosition);
  if (destination?.kind === "service" && nativeRows.some(({ itemId, setSnapshot }) => itemId || setSnapshot))
    throw new DomainError("ORDER_PHYSICAL_DESTINATION_REQUIRED", 409);

  const byLine = new Map(existing.map(({ lineId }, index) => [lineId, commercialLines[index]!]));
  const freightBound = freight && (positive(freight.delivered) || positive(freight.performed) || invoiced.has(freight.id));
  const shipmentChange = shippingChanged || methodChanged || taxChanged || additions.length > 0 || changes.size > 0;
  const goods = [...commercialLines, ...additions];
  const openGoods = [
    ...commercialLines.filter((_, index) => hasOpenQuantity(existing[index]!.lineId)),
    ...additions,
  ];
  const shippingGoods = openGoods.length ? openGoods : goods;
  const oldFreight = freight && priorById.get(freight.id);
  const requestedMethod = terms?.deliveryDetails?.shippingMethod?.id;
  let shippingCharge = original.shippingAgreement || input.freightTerms ? undefined : freightBound || !shipmentChange
    ? oldFreight && { unitNet: oldFreight.unitNet, taxBasisPoints: oldFreight.taxBasisPoints, taxEvidence: oldFreight.taxEvidence }
    : shippingGoods.length > 0 ? await resolveOrderShippingCharge(tx, s, {
        methodId: terms?.deliveryDetails?.shippingMethod?.id, currency: original.currency,
        taxContext: nextTax, lines: shippingGoods,
      }) : undefined;
  let agreement = original.shippingAgreement;
  if (input.freightTerms) {
    if (!input.reason) throw new DomainError("ORDER_REVISION_FREIGHT_REASON_REQUIRED", 422);
    assertFreightOverrideAccess(s, input.freightTerms, original.freightTerms);
    if (locked || freightBound || [...groupedRows.values()].some((row) =>
      positive(row.delivered) || positive(row.performed) || invoiced.has(row.id)))
      throw new DomainError("SALES_SHIPPING_CHANGE_REQUIRES_CORRECTION", 409);
    const address = shipping ?? order.documentAddresses?.billing;
    agreement = await prepareShippingAgreement(tx, s, {
      methodId: requestedMethod, currency: original.currency, partnerId: counterpartyId,
      country: address?.countryCode ?? destination?.country,
      postalCode: address?.postalCode,
      lines: openGoods.map((line) => ({ ...line, id: line.id!, unit: line.unit ?? line.unitCode ?? "C62" })),
      terms: input.freightTerms,
    });
    if (agreement ? agreement.tax?.status !== "resolved" : original.shippingAgreement)
      throw new DomainError("SALES_SHIPPING_REVIEW_REQUIRED", 409);
    if (!agreement) shippingCharge = await resolveOrderShippingCharge(tx, s, {
      methodId: requestedMethod, currency: original.currency, taxContext: nextTax, lines: openGoods,
    });
  } else if (agreement) {
    if (shippingChanged || methodChanged || taxChanged)
      throw new DomainError("SALES_SHIPPING_REVIEW_REQUIRED", 409);
    const openSources = new Set(openGoods.map(({ id }) => id));
    if (agreement.tax?.groups?.some(({ key, sources }) => {
      const row = groupedRows.get(freightGroupLineId(order.offerId ?? orderId, key));
      return row && positive(row.outstanding) && !sources.some(({ lineId }) => openSources.has(lineId));
    })) throw new DomainError("SALES_SHIPPING_REVIEW_REQUIRED", 409);
  }
  const freightDocument = shippingCharge && (freightBound || (!shipmentChange && !input.freightTerms)) && oldFreight
    ? oldFreight
    : shippingCharge && {
        ...shippingCharge, id: freightSourceId, quantity: 1 as const, unit: "C62",
        description: original.contentLanguage?.startsWith("de") ? "Versandkosten" : "Shipping",
      };
  const groupedDocuments = agreement && input.freightTerms
    ? bindingFreightLines(order.offerId ?? orderId, agreement, original.contentLanguage ?? "en")
    : beforeEntries.filter(({ lineId }) => groupedIds.has(lineId)).map(({ document }) => document);
  const addedFreightCount = groupedDocuments.filter(({ id }) => !id || !groupedRows.has(id)).length;
  const needsFreightRow = Boolean(freightDocument && !freight);
  if (order.lines.length + nativeRows.length + addedFreightCount + Number(needsFreightRow) > 100)
    throw new DomainError("ORDER_REVISION_LINE_LIMIT", 422);

  const totalsBefore = original.amounts ?? salesLineTotals({
    currency: original.currency, lines: beforeEntries.map(({ document }) => document),
  });
  const newDocuments = [...goods, ...groupedDocuments, ...(freightDocument ? [freightDocument] : [])];
  const amounts = salesLineTotals({ currency: original.currency, lines: newDocuments });
  const amountChanged = !isDeepStrictEqual(amounts.totals, totalsBefore.totals);
  if (!changes.size && !nativeRows.length && !input.freightTerms && !amountChanged && !taxChanged &&
      isDeepStrictEqual(beforeConditions, afterConditions))
    throw new DomainError("ORDER_REVISION_NO_CHANGE", 409);

  if (input.freightTerms) {
    const freight = {
      currency: original.currency,
      amounts: (agreement ? displayShippingAgreement(original.currency, agreement)
        : shippingCharge ? displaySalesShippingCharge(original.currency, shippingCharge) : undefined) ?? null,
      agreement: agreement ?? null,
    };
    const result = {
      freight,
      beforeFreight: totalsBefore.shipping ?? (oldFreight
        ? displaySalesShippingCharge(original.currency, oldFreight) : null),
      beforeTotals: pickDocumentTotals(totalsBefore.totals),
      afterTotals: pickDocumentTotals(amounts.totals),
      openFreight: [...groupedDocuments, ...(freightDocument ? [freightDocument] : [])].map(({ unitNet, taxBasisPoints }) => ({ amount: unitNet, taxBasisPoints })),
    };
    const { freightApprovalHash, externalKey: _externalKey, ...intent } = input;
    const facts = agreement && { ...agreement, evaluatedAt: undefined };
    const approvalHash = hash({
      scope, actorId: s.userId, orderId, intent,
      result: { ...result, freight: { ...freight, agreement: facts } },
    });
    if (mode === "preview") return { ...result, approvalHash };
    if (freightApprovalHash && freightApprovalHash !== approvalHash)
      throw new DomainError("SALES_SHIPPING_REVIEW_REQUIRED", 409);
  }

  const movements: ReservationMovement[] = [];
  const reservable = new Set<string>();
  const postedChanges = new Set<string>();
  const regulatory = [];
  const destinationChanged = destination?.country !== order.destination?.country;
  for (const line of order.lines) {
    if (line.id === freight?.id || groupedIds.has(line.id)) continue;
    const commercial = byLine.get(line.id);
    let adjustment = changes.get(line.id);
    if (commercial) {
      const proposed = salesLineTotals({ currency: original.currency, lines: [commercial] }).lines[0]!;
      const newPrice = proposed.effectiveUnitNet;
      const priceChanged = parseAmount(newPrice, original.currency) !== parseAmount(line.unitNet, original.currency);
      const taxChangedOnLine = commercial.taxBasisPoints !== line.taxBasisPoints;
      if ((priceChanged || taxChangedOnLine) && (positive(line.delivered) || positive(line.performed) || invoiced.has(line.id)))
        throw new DomainError("ORDER_REVISION_HISTORICAL_LINE", 409);
      if (priceChanged) adjustment = { ...(adjustment ?? projectOpenOrderLineAdjustment(line, {})), unitNet: newPrice };
      if (taxChangedOnLine) {
        await tx.financeSaleLine.update({ where: { id: line.id }, data: { taxBasisPoints: commercial.taxBasisPoints } });
        postedChanges.add(line.id);
      }
    }
    const remaining = adjustment?.outstanding ?? line.outstanding;
    const increase = subtractSalesQuantities(remaining, line.outstanding);
    if (destinationChanged && positive(remaining)) regulatory.push({ line, quantity: remaining });
    if (positive(increase)) {
      reservable.add(line.id);
      if (!destinationChanged) regulatory.push({ line, quantity: increase });
    }
    if (!adjustment) continue;
    movements.push(...await applyOpenOrderLineAdjustment(tx, s, orderId, line, adjustment, {
      prefix: `order-revision:${input.externalKey}:`, requestHash,
    }));
    postedChanges.add(line.id);
  }

  const addedIds = [];
  if (nativeRows.some(({ setSnapshot }) => setSnapshot)) await enableSetSalesWrites(tx);
  for (const [index, row] of nativeRows.entries()) {
    const id = randomUUID();
    await tx.financeSaleLine.create({
      data: {
        ...row,
        id,
        quantity: salesQuantityDecimal(row.quantity),
        unitNet: amounts.lines[existing.length + index]!.effectiveUnitNet,
        unitSnapshot: json(row.unitSnapshot),
        ...(row.setSnapshot ? { setSnapshot: json(row.setSnapshot) } : { setSnapshot: Prisma.DbNull }),
      },
    });
    addedIds.push(id);
    postedChanges.add(id);
    reservable.add(id);
    regulatory.push({ line: { ...row, id }, quantity: row.quantity });
  }

  const newGroupedIds: string[] = [];
  if (input.freightTerms) {
    const retained = new Set(groupedDocuments.map(({ id }) => id));
    for (const [id, row] of groupedRows) {
      if (retained.has(id) || !positive(row.outstanding)) continue;
      await tx.financeSaleLine.update({ where: { id: row.id }, data: { canceled: 1 } });
      postedChanges.add(row.id);
    }
  }
  for (const line of groupedDocuments) {
    const row = groupedRows.get(line.id!);
    if (!input.freightTerms) {
      newGroupedIds.push(row!.id);
      continue;
    }
    if (row) {
      await tx.financeSaleLine.update({ where: { id: row.id }, data: { canceled: 0, unitNet: line.unitNet,
        taxBasisPoints: line.taxBasisPoints } });
      newGroupedIds.push(row.id);
      postedChanges.add(row.id);
    } else {
      const id = randomUUID();
      await tx.financeSaleLine.create({ data: {
        ...scope, id, orderId, ...(order.offerId ? { sourceOfferLineId: line.id! } : { sourceDraftLineId: line.id! }),
        position: nextPosition + nativeRows.length + newGroupedIds.length, quantity: 1, description: line.description,
        taxBasisPoints: line.taxBasisPoints, unitNet: line.unitNet,
        unitSnapshot: json(legacyDraftUnit({ ...line, unit: "C62", id: line.id! })),
      } });
      newGroupedIds.push(id);
      postedChanges.add(id);
    }
  }
  const excludedProcessLines = new Set([...groupedIds, ...newGroupedIds]);
  let freightId = freight?.id;
  if (!freightBound && (shipmentChange || input.freightTerms) && (freight || freightDocument)) {
    if (freight && freightDocument) {
      if (!oldFreight || freight.unitNet !== freightDocument.unitNet || freight.taxBasisPoints !== freightDocument.taxBasisPoints) {
        await tx.financeSaleLine.update({ where: { id: freight.id }, data: {
          canceled: 0, unitNet: freightDocument.unitNet, taxBasisPoints: freightDocument.taxBasisPoints,
        } });
        postedChanges.add(freight.id);
      }
    } else if (freight && !freightDocument && oldFreight) {
      await tx.financeSaleLine.update({ where: { id: freight.id }, data: { canceled: 1 } });
      postedChanges.add(freight.id);
    } else if (freightDocument) {
      freightId = randomUUID();
      await tx.financeSaleLine.create({ data: {
        ...scope, id: freightId, orderId, sourceDraftLineId: freightSourceId,
        position: nextPosition + nativeRows.length, quantity: 1, description: freightDocument.description,
        taxBasisPoints: freightDocument.taxBasisPoints, unitNet: freightDocument.unitNet,
        unitSnapshot: json(legacyDraftUnit({ ...freightDocument, unit: "C62", id: freightSourceId })),
      } });
      postedChanges.add(freightId);
    }
  }

  const operation = { destinationCountry: destination?.country ?? null, reference: { kind: "order" as const, id: orderId } };
  const regulatoryItemsForChange = await regulatoryItems(tx, s, regulatory);
  if (regulatoryItemsForChange.length)
    await assertProductOperation(tx, s, {
      ...operation, action: "order", items: regulatoryItemsForChange,
    });
  if (destinationChanged) {
    const reserved = order.lines.flatMap((line) => {
      const quantity = changes.get(line.id)?.reserved ?? line.reserved;
      return positive(quantity) ? [{ line, quantity }] : [];
    });
    const stillReserved = await regulatoryItems(tx, s, reserved);
    if (stillReserved.length)
      await assertProductOperation(tx, s, {
        ...operation, action: "reserve", items: stillReserved,
      });
  }
  const { count } = await tx.financeSaleOrder.updateMany({
    where: { ...scope, id: orderId, version: input.expectedVersion, status: "open" },
    data: { version: { increment: 1 }, ...(destination && { destination: json(destination) }) },
  });
  if (count !== 1) throw new DomainError("ORDER_VERSION_CONFLICT", 409);

  let current = await orderView(tx, s, orderId);
  if (order.processProfile) {
    await assertOrderProcessContent(tx, s, order.processProfile.kind, {
      currency: original.currency, businessType: original.businessType, destination,
      lines: current.lines.flatMap((line) => {
        const quantity = subtractSalesQuantities(line.quantity, line.canceled);
        return line.id !== freightId && !excludedProcessLines.has(line.id) && positive(quantity) ? [{ ...line, quantity }] : [];
      }),
    });
  }
  if (await reserveAvailableOrderLines(tx, s, current, {
    prefix: `order-revision-reserve:${input.externalKey}:`, requestHash, movements,
  }, reservable)) current = await orderView(tx, s, orderId);
  if (!current.lines.some(({ outstanding }) => positive(outstanding))) {
    await tx.financeSaleOrder.updateMany({ where: { ...scope, id: orderId }, data: { status: "closed" } });
  }

  await queueReleasedStock(tx, s, orderId, "revision", movements);
  const info: Change = salesOrderRevisionChange.parse({
    expectedVersion: input.expectedVersion,
    previousRevision: source.orderRevision,
    revision: source.orderRevision + 1,
    kind: "amendment",
    reason: input.reason ?? "Order edited",
    currency: original.currency,
    lines: current.lines.filter(({ id }) => postedChanges.has(id)).map((line) => {
      const previousLine = linesById.get(line.id);
      return {
        lineId: line.id,
        description: line.articleName ?? line.description,
        unit: line.unitSnapshot?.unitCode,
        before: previousLine ? lineState(previousLine, original.currency)
          : { ordered: 0, open: 0, reserved: 0, delivered: 0, canceled: 0, unitNet: "0" },
        after: lineState(line, original.currency),
        reservationReleased: changes.get(line.id)?.released ?? 0,
      };
    }),
    beforeConditions, afterConditions,
    beforeTotals: pickDocumentTotals(totalsBefore.totals),
    afterTotals: pickDocumentTotals(amounts.totals),
  });
  const priceProvenance = [
    ...priced.evidence,
    ...additions.flatMap(({ id, priceEvidence }) => priceEvidence ? [{ lineId: id, evidence: priceEvidence }] : []),
  ];
  return appendRevision(tx, s, orderId, {
    info,
    document: {
      snapshot: {
        ...(source.snapshot as Record<string, unknown>),
        deliveryDetails: undefined,
        paymentConditions: terms?.paymentConditions,
        documentAddresses: shipping ? { ...original.documentAddresses, shipping } : original.documentAddresses,
        destination: destination ?? undefined,
        taxContext: nextTax,
        priceProvenance,
        ...(agreement && { shippingAgreement: agreement }),
        ...(input.freightTerms && { freightTerms: input.freightTerms }),
        lines: newDocuments.map((line, index) => ({
          ...line, effectiveUnitNet: amounts.lines[index]!.effectiveUnitNet,
        })),
        amounts: {
          ...amounts,
          ...(agreement && { shipping: displayShippingAgreement(original.currency, agreement) }),
          ...(shippingCharge && { shipping: displaySalesShippingCharge(original.currency, shippingCharge) }),
        },
      },
      deliveryDetails: terms?.deliveryDetails ?? null,
      lineIds: [...existing.map(({ lineId }) => lineId), ...addedIds, ...newGroupedIds, ...(freightDocument && freightId ? [freightId] : [])],
    },
  }, input.externalKey, requestHash);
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
