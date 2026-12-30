import { bindingFreightLines, validateFrozenShippingAgreement } from "./freight-agreement.ts";
import type { CommerceStockHandoff } from "../../../../../packages/schemas/src/commerce-stock.ts";
import { publishErpWorkflowEvent } from "../../platform/events/erp-workflow-events.ts";
import { assertAutomaticDocumentTaxRoute, assertDocumentTaxReady, resolveDocumentTaxes } from "./document-tax.ts";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import { json } from "../../../../../packages/module-contracts/src/domain-values.ts";
import {
  compareSalesQuantities,
  salesQuantityDecimal,
  subtractSalesQuantities,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { salesDeliveryDetails } from "../../../../../packages/schemas/src/sales-delivery-details.ts";
import { SALES_PROCESS_PREPAYMENT_REQUIRED } from "../../../../../packages/schemas/src/sales-process-profiles.ts";
import { formattedSalesDocumentAddress } from "../../../../../packages/schemas/src/sales-document-addresses.ts";
import {
  salesOrderDraftAddress,
  salesOrderDraftSnapshot,
  orderPriceEvidence,
  type SalesOrderDraftSnapshot,
} from "../../../../../packages/schemas/src/sales-order-draft.ts";
import {
  salesOrderReleaseApprovalHash,
  salesOrderReleaseInput,
  salesOrderReleasePreviewQuery,
  salesOrderSaveAndReleaseInput,
  type SalesOrderReleasePreview,
} from "../../../../../packages/schemas/src/sales-order-release.ts";
import {
  commerceSalesOrderImportReceipt,
  type CommerceSalesOrderImportReceipt,
} from "../../../../../packages/schemas/src/sales-commerce-order-import.ts";
import { frozenSalesRepresentativeReference } from "../../../../../packages/schemas/src/sales-representative-reference.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  offerCompanyForPartner,
  requireCommercialPartner,
} from "../crm/contract.ts";
import {
  allocateSetComposition,
  assertOfferReferences,
  resolveSalesStockPosition,
  reservationStockPositions,
  assertProductOperation,
  assessProductOperation,
  requireProductOperationAllowed,
  offerContentLanguages,
  validateSetOfferSnapshot,
  proveChannelHandoff,
  convertChannelHandoff,
  hasChannelConsumption,
  type ChannelHandoffProof,
} from "../inventory/contract.ts";
import { selectOfferPaymentConditions } from "./customer-conditions.ts";
import { configuredDeliveryDefaults } from "./delivery-details.ts";
import { requireModule } from "./gate.ts";
import { queueSalesDeliveryFollowup } from "./delivery-followup.ts";
import type { SalesDiscountSource } from "../../../../../packages/schemas/src/sales-discount-approval.ts";
import { bindSalesDiscountSource } from "./discount-approval-sources.ts";
import {
  readSalesDiscountApproval,
  requireSalesDiscountApproval,
} from "./discount-approvals.ts";
import {
  orderShippingChargeLineId,
  resolveOrderShippingCharge,
} from "./order-shipping-charge.ts";
import { displayShippingAgreement, displaySalesShippingCharge, salesLineTotals } from "./line-amounts.ts";
import { offerScope } from "./offer-lifecycle.ts";
import { regulatoryItems, saleDestination } from "./operations-context.ts";
import {
  createOrderDraft,
  legacyDraftUnit,
  patchOrderDraft,
} from "./order-drafts.ts";
import { orderDraftDocumentAddresses } from "./order-draft-terms.ts";
import { createSalesOrderAdvanceRequest } from "./order-advances.ts";
import { assertOrderProcessContent } from "./order-process-policy.ts";
import {
  assertSalesProcessProfileAvailable,
  readSalesOrderProcess,
} from "./process-profiles.ts";
import { assertPdfLineText } from "./pdf.ts";
import { freezeOrderRepresentative } from "./order-representative-snapshot.ts";
import {
  bookOrderReservations,
  offerSnapshot,
  orderView,
  planOrderReservation,
} from "./service.ts";
import {
  enableSetSalesWrites,
  fulfilmentPositions,
  physicalLine,
  shipmentLineQuantity,
} from "./set-fulfilment.ts";
import { availableWithin, stockPositionIds } from "./stock-availability.ts";
import { assertOrderReviewReleaseAllowed } from "./order-review-access.ts";
import { updateShippingReadinessPolicy } from "./shipping-readiness-policy.ts";
import { WRITE } from "./permissions.ts";

export { salesOrderReleaseInput as releaseOrderInput };

const saveAndReleaseReceipt = z.strictObject({
  requestId: z.uuid(),
  requestHash: salesOrderReleaseApprovalHash,
});

export const releasedOrderSnapshot = offerSnapshot.extend({
  schemaVersion: z.literal(1),
  customerId: z.uuid(),
  partnerId: z.uuid(),
  address: salesOrderDraftAddress,
  deliveryDetails: salesDeliveryDetails.optional(),
  destination: saleDestination,
  approvalHash: salesOrderReleaseApprovalHash.optional(),
  saveAndRelease: saveAndReleaseReceipt.optional(),
  commerceImport: commerceSalesOrderImportReceipt.optional(),
  representative: frozenSalesRepresentativeReference.optional(),
  priceProvenance: z.array(z.strictObject({
    lineId: z.uuid(),
    evidence: orderPriceEvidence,
  })).max(100).optional(),
});

const orderReleaseSelect = {
  id: true,
  externalKey: true,
  status: true,
  version: true,
  draftSnapshot: true,
  draftCanceledAt: true,
  draftPartnerId: true,
  releaseSnapshot: true,
  releaseVersion: true,
  immediateSale: true,
  noChargeReplacement: true,
  directFulfillment: true,
} satisfies Prisma.FinanceSaleOrderSelect;
type ReleaseOrder = Prisma.FinanceSaleOrderGetPayload<{
  select: typeof orderReleaseSelect;
}>;

async function findOrder(tx: DbTx, s: Scope, id: string) {
  const order = await tx.financeSaleOrder.findFirst({
    where: { ...offerScope(s), id },
    select: orderReleaseSelect,
  });
  if (!order) throw new DomainError("NOT_FOUND", 404);
  return order;
}

/** Materialize commercial positions using the native item and Set binding rules. */
export async function bindNativeOrderLines(
  tx: DbTx,
  s: Scope,
  orderId: string,
  lines: SalesOrderDraftSnapshot["lines"],
  firstPosition = 0,
  claimed?: ReadonlyMap<string, ChannelHandoffProof["lines"][number]>,
) {
  const scope = offerScope(s);
  const references = lines.flatMap<
    { itemId: string } | { articleId: string }
  >(({ itemId, articleId }) =>
    itemId ? [{ itemId }] : articleId ? [{ articleId }] : [],
  );
  const articleTypes = await assertOfferReferences(tx, s, references, "accept");
  let nextReference = 0;
  const quantityLines = [];
  for (const [position, line] of lines.entries()) {
    const type =
      line.itemId || line.articleId ? articleTypes[nextReference++] : undefined;
    const claim = claimed?.get(line.id);
    if (claim && (claim.articleId !== line.articleId || line.itemId || (type === "bundle") !== Boolean(claim.set)))
      throw new DomainError("COMMERCE_ORDER_HANDOFF_ARTICLE_CHANGED", 409);
    let set = claim?.set ?? line.setSnapshot;
    const composition = line.setComposition;
    if (!claim && type === "bundle") {
      if (set) {
        if (
          composition ||
          line.itemId ||
          set.articleId !== line.articleId ||
          set.location !== line.setLocation
        )
          throw new DomainError("SET_OFFER_SNAPSHOT_INVALID", 409);
        await validateSetOfferSnapshot(tx, s, set, true);
      } else {
        if (
          !composition ||
          composition.articleId !== line.articleId ||
          line.setLocation
        )
          throw new DomainError("SET_OFFER_SNAPSHOT_INVALID", 409);
        set = await allocateSetComposition(tx, s, composition);
      }
    } else if (!claim && (set || composition)) {
      throw new DomainError("SET_OFFER_SNAPSHOT_INVALID", 409);
    }
    const itemId =
      claim?.itemId ?? line.itemId ??
      (line.articleId && !set
        ? await resolveSalesStockPosition(
            tx,
            s,
            line.articleId,
            line.unitSnapshot && line.unitSnapshot.baseQuantity !== null,
          )
        : null);
    const row = {
      ...scope,
      orderId,
      sourceDraftLineId: line.id,
      itemId,
      articleId: itemId ? null : (line.articleId ?? null),
      position: firstPosition + position,
      quantity: line.quantity,
      taxBasisPoints: line.taxBasisPoints,
      unitNet: line.unitNet,
      description: line.description,
      articleName: line.articleName ?? null,
      salesDescription: line.salesDescription ?? null,
      unitSnapshot: line.unitSnapshot ?? legacyDraftUnit(line),
      setVersionId: set?.versionId ?? null,
      setSnapshot: set ?? null,
    };
    const physical = { ...row, id: line.id };
    fulfilmentPositions(physical, line.quantity);
    if (claimed && physicalLine(physical) &&
        (!claim || shipmentLineQuantity(physical, line.quantity) !== claim.quantity ||
          (!claim.set && row.unitSnapshot.baseUnitCode !== claim.unitCode)))
      throw new DomainError("COMMERCE_ORDER_HANDOFF_QUANTITY_MISMATCH", 409);
    quantityLines.push(row);
  }
  return quantityLines;
}

/** Resolve exactly the source the approver sees, while leaving history and stock untouched. */
async function prepareOrderRelease(
  tx: DbTx,
  s: Scope,
  order: ReleaseOrder,
  destinationKind: z.infer<typeof saleDestination>["kind"] | undefined,
  at: Date,
  handoff?: CommerceStockHandoff,
) {
  const scope = offerScope(s);
  if (order.draftCanceledAt) throw new DomainError("COMMERCE_ORDER_CANCELLED", 409);
  if (order.version >= 2_147_483_647)
    throw new DomainError("SALES_ORDER_DRAFT_CONFLICT", 409);
  const parsed = salesOrderDraftSnapshot.safeParse(order.draftSnapshot);
  if (!parsed.success) throw new DomainError("SALES_ORDER_DRAFT_INVALID", 409);
  const draft = parsed.data;
  const processProfile = await readSalesOrderProcess(tx, s, order.id);
  if (processProfile)
    await assertSalesProcessProfileAvailable(tx, s, processProfile.kind);

  const profile = await tx.salesCustomerProfile.findFirst({
    where: { ...scope, id: draft.customerId },
    select: {
      active: true,
      partnerId: true,
      defaultBusinessType: true,
      defaultPaymentMethodId: true,
      defaultPaymentTermId: true,
      deliveryTerms: true,
      dispatchInstructions: true,
      version: true,
    },
  });
  if (!profile || profile.partnerId !== order.draftPartnerId) {
    throw new DomainError("ORDER_CUSTOMER_CHANGED", 409);
  }
  if (!profile.active) throw new DomainError("CUSTOMER_PROFILE_ARCHIVED", 409);
  await requireCommercialPartner(tx, s, profile.partnerId);

  const imported = await tx.commerceOrderImport.findFirst({
    where: { ...scope, orderId: order.id }, select: { id: true, inventoryAuthority: true, externalOrderId: true, channelId: true },
  });
  let handoffProof: ChannelHandoffProof | undefined;
  if (imported?.inventoryAuthority === "channel_claim") {
    if (!handoff || handoff.externalOrderId !== imported.externalOrderId || handoff.channelId !== imported.channelId)
      throw new DomainError("COMMERCE_ORDER_HANDOFF_REQUIRED", 409);
    handoffProof = await proveChannelHandoff(tx, s, handoff);
  } else if (handoff || (imported && await hasChannelConsumption(tx, s, imported.channelId, imported.externalOrderId))) {
    throw new DomainError("COMMERCE_ORDER_STOCK_AUTHORITY_CONFLICT", 409);
  }
  const claims = handoffProof && new Map(handoffProof.lines.map(line => [line.draftLineId, line]));
  const quantityLines = await bindNativeOrderLines(tx, s, order.id, draft.lines, 0, claims);
  if (claims && [...claims.keys()].some(id => !quantityLines.some(line => line.sourceDraftLineId === id && (line.itemId || line.setVersionId))))
    throw new DomainError("COMMERCE_ORDER_HANDOFF_ARTICLE_CHANGED", 409);
  const assignedStock = quantityLines.flatMap(({ itemId, position }) =>
    itemId && !draft.lines[position]!.itemId ? [{ position, itemId }] : [],
  );

  const physical = quantityLines.some(
    ({ itemId, setVersionId }) => itemId || setVersionId,
  );
  const destinationMode = destinationKind ??
    (physical ? (order.immediateSale ? "pickup" : "delivery") : "service");
  const addresses = orderDraftDocumentAddresses(order.id, draft);
  const shipping = destinationMode === "delivery" ? addresses?.shipping : undefined;
  const documentAddresses = addresses && {
    billing: addresses.billing,
    ...(shipping && { shipping }),
  };
  const destination = saleDestination.parse({
    kind: destinationMode,
    country: shipping?.countryCode ?? draft.address.countryCode,
  });
  if (physical && destination.kind === "service")
    throw new DomainError("ORDER_PHYSICAL_DESTINATION_REQUIRED", 409);
  if (draft.taxContext)
    await assertAutomaticDocumentTaxRoute(tx, s, draft.taxContext, destination,
      profile.defaultBusinessType ?? "B2B", draft.terms?.deliveryDetails?.shippingMethod?.id);
  const verifiedLines = draft.taxContext
    ? await resolveDocumentTaxes(tx, s, {
        taxContext: draft.taxContext,
        partnerId: profile.partnerId,
        businessType: profile.defaultBusinessType ?? "B2B",
        destination,
      }, draft.lines)
    : draft.lines;
  assertDocumentTaxReady(draft.lines, verifiedLines);
  if (draft.shippingAgreement) validateFrozenShippingAgreement(draft.shippingAgreement, verifiedLines);
  const shippingCharge = draft.shippingAgreement ? undefined : await resolveOrderShippingCharge(tx, s, {
    methodId: draft.terms?.deliveryDetails?.shippingMethod?.id,
    currency: draft.currency,
    taxContext: draft.taxContext,
    lines: verifiedLines,
  });
  if (shippingCharge?.unitNet !== draft.shippingCharge?.unitNet ||
      shippingCharge?.taxBasisPoints !== draft.shippingCharge?.taxBasisPoints)
    throw new DomainError("SALES_SHIPPING_REVIEW_REQUIRED", 409);
  if (processProfile)
    await assertOrderProcessContent(tx, s, processProfile.kind, {
      businessType: profile.defaultBusinessType ?? "B2B",
      currency: draft.currency,
      destination,
      lines: quantityLines,
    });
  const contentLanguage = draft.terms?.contentLanguage ??
    (await offerContentLanguages(tx, s)).defaultLanguage;
  const shippingLine: SalesOrderDraftSnapshot["lines"][number] | undefined = shippingCharge && (() => {
    const id = orderShippingChargeLineId(order.id);
    if (verifiedLines.some((line) => line.id === id))
      throw new DomainError("SALES_ORDER_DRAFT_INVALID", 409);
    const description = contentLanguage.split("-")[0] === "de" ? "Versandkosten" : "Shipping";
    return {
      ...shippingCharge,
      id,
      description,
      quantity: 1,
      unit: "C62",
    };
  })();
  const freightLines = draft.shippingAgreement
    ? bindingFreightLines(order.id, draft.shippingAgreement, contentLanguage)
    : shippingLine ? [shippingLine] : [];
  if (verifiedLines.length + freightLines.length > 100)
    throw new DomainError("SALES_SHIPPING_LINE_LIMIT", 422);
  if (freightLines.some(({ id }) => verifiedLines.some((line) => line.id === id)))
    throw new DomainError("SALES_ORDER_DRAFT_INVALID", 409);
  for (const shippingLine of freightLines) {
    quantityLines.push({
      ...scope,
      orderId: order.id,
      sourceDraftLineId: shippingLine.id,
      itemId: null,
      articleId: null,
      position: quantityLines.length,
      quantity: shippingLine.quantity,
      taxBasisPoints: shippingLine.taxBasisPoints,
      unitNet: shippingLine.unitNet,
      description: shippingLine.description,
      articleName: null,
      salesDescription: null,
      unitSnapshot: legacyDraftUnit(shippingLine),
      setVersionId: null,
      setSnapshot: null,
    });
  }
  const commercialLines = [...verifiedLines, ...freightLines];
  const freightTotals = draft.shippingAgreement ? displayShippingAgreement(draft.currency, draft.shippingAgreement) : undefined;
  const amounts = {
    ...salesLineTotals({ currency: draft.currency, lines: commercialLines }),
    ...(shippingCharge && { shipping: displaySalesShippingCharge(draft.currency, shippingCharge) }),
    ...(freightTotals && { shipping: freightTotals }),
  };
  const paymentConditions = draft.terms
    ? draft.terms.paymentConditions
    : profile.defaultPaymentMethodId || profile.defaultPaymentTermId
      ? await selectOfferPaymentConditions(tx, s, {
          methodId: profile.defaultPaymentMethodId ?? undefined,
          termId: profile.defaultPaymentTermId ?? undefined,
        })
      : undefined;
  const defaults = draft.terms
    ? draft.terms.deliveryDetails
    : configuredDeliveryDefaults(profile);
  const recipient = {
    name: draft.customerName,
    address: formattedSalesDocumentAddress({
      ...draft.address,
      houseNumber: draft.address.houseNumber ?? null,
      extra: draft.address.extra ?? null,
      region: draft.address.region ?? null,
    }),
    country: draft.address.countryCode,
  };
  const lines = quantityLines.map(({ unitSnapshot }, position) => {
    const line = commercialLines[position]!;
    return {
      ...line,
      articleName: line.articleName ?? undefined,
      effectiveUnitNet: amounts.lines[position]!.effectiveUnitNet,
      unitSnapshot,
    };
  });
  try {
    assertPdfLineText(recipient.name, recipient.address);
    if (shipping) assertPdfLineText(formattedSalesDocumentAddress(shipping));
    const publicTerms = [
      paymentConditions?.method?.name,
      paymentConditions?.term?.name,
      defaults?.deliveryTerms,
    ];
    for (const term of publicTerms) if (term) assertPdfLineText(term);
    for (const line of lines) {
      assertPdfLineText(
        line.articleName ?? line.description,
        line.salesDescription,
      );
      assertPdfLineText(line.unitSnapshot.unitCode);
    }
  } catch {
    throw new DomainError("ORDER_TEXT_PDF_UNSUPPORTED", 422);
  }
  const priceProvenance = draft.lines.flatMap(({ id, priceEvidence }) =>
    priceEvidence ? [{ lineId: id, evidence: priceEvidence }] : [],
  );
  const snapshot = releasedOrderSnapshot.parse({
    schemaVersion: 1,
    ...(draft.shippingAgreement && { shippingAgreement: draft.shippingAgreement }),
    ...(draft.terms?.freight && { freightTerms: draft.terms.freight }),
    ...(priceProvenance.length && { priceProvenance }),
    customerId: draft.customerId,
    ...(draft.customerReferences && { customerReferences: draft.customerReferences }),
    partnerId: profile.partnerId,
    ...(draft.taxContext && { taxContext: draft.taxContext }),
    businessType: profile.defaultBusinessType ?? "B2B",
    currency: draft.currency,
    contentLanguage,
    ...(documentAddresses && { documentAddresses }),
    address: draft.address,
    ...(draft.promisedDeliveryOn && {
      promisedDeliveryOn: draft.promisedDeliveryOn,
    }),
    recipient,
    destination,
    amounts,
    paymentConditions,
    ...(defaults && {
      deliveryDetails: {
        deliveryTerms: defaults.deliveryTerms,
        dispatchInstructions: defaults.dispatchInstructions,
        ...(defaults.shippingMethod && { shippingMethod: defaults.shippingMethod }),
      },
    }),
    representative: await freezeOrderRepresentative(
      tx,
      s,
      profile.partnerId,
      at,
    ),
    lines,
  });

  const approvalHash = hash({
    ...scope,
    userId: s.userId,
    orderId: order.id,
    expectedVersion: order.version,
    ...(processProfile && { processProfile }),
    snapshot,
    setSnapshots: quantityLines.map((line) => line.setSnapshot),
    ...(handoffProof && { handoff: handoffProof.fingerprint }),
    ...(assignedStock.length && { assignedStock }),
  });
  return {
    snapshot,
    approvalHash,
    quantityLines,
    amounts,
    processProfile,
    assignedStock,
    draftLines: draft.lines,
    handoffProof,
    importId: imported?.id,
  };
}

type DraftDiscountSource = Extract<
  SalesDiscountSource,
  { kind: "draft_release" | "immediate_sale" }
>;
type ReleaseLane =
  { immediateSale?: false } | { immediateSale: true; soldOn: string };

async function draftRegulatoryOperation(
  tx: DbTx,
  s: Scope,
  orderId: string,
  { quantityLines, snapshot }: Awaited<ReturnType<typeof prepareOrderRelease>>,
) {
  const items = await regulatoryItems(
    tx,
    s,
    quantityLines.map((line) => ({
      line: { ...line, id: line.sourceDraftLineId },
      quantity: line.quantity,
    })),
  );
  if (!items.length) return undefined;
  return {
    action: "order" as const,
    items,
    destinationCountry: snapshot.destination.country,
    reference: { kind: "order" as const, id: orderId },
  };
}

function releaseDiscountBinding(
  scope: Scope,
  order: ReleaseOrder,
  prepared: Awaited<ReturnType<typeof prepareOrderRelease>>,
  lane: ReleaseLane,
) {
  const { snapshot, quantityLines, processProfile, assignedStock, handoffProof } = prepared;
  const source: DraftDiscountSource = lane.immediateSale
    ? {
        kind: "immediate_sale",
        id: order.id,
        version: order.version,
        soldOn: lane.soldOn,
      }
    : {
        kind: "draft_release",
        id: order.id,
        version: order.version,
        destinationKind: snapshot.destination.kind,
      };
  const { canChange: _canChange, ...frozenProfile } = processProfile ?? {};
  return bindSalesDiscountSource(scope, source, {
    reference: order.externalKey,
    customerName: snapshot.recipient.name,
    material: {
      snapshot,
      setSnapshots: quantityLines.map((line) => line.setSnapshot),
      ...(handoffProof && { handoff: handoffProof.fingerprint }),
      ...(assignedStock.length && { assignedStock }),
      ...(processProfile && { processProfile: frozenProfile }),
    },
    lines: snapshot.lines,
  });
}

export async function readDraftDiscountSource(
  tx: DbTx,
  s: Scope,
  source: DraftDiscountSource,
) {
  await requireModule(tx, s);
  const order = await findOrder(tx, s, source.id);
  requireReleaseLane(order, source.kind === "immediate_sale");
  if (order.status !== "draft" || order.version !== source.version)
    throw new DomainError("SALES_ORDER_DRAFT_CONFLICT", 409);
  if (
    source.kind === "immediate_sale" &&
    source.soldOn > new Date().toISOString().slice(0, 10)
  )
    throw new DomainError("SALES_IMMEDIATE_SALE_DATE_IN_FUTURE", 422);
  const destinationKind =
    source.kind === "draft_release" ? source.destinationKind : undefined;
  const { reviewEvidenceForOrder } = await import("./order-review-processing.ts");
  const evidence = await reviewEvidenceForOrder(tx, s, order.id);
  const prepared = await prepareOrderRelease(
    tx,
    s,
    order,
    destinationKind,
    new Date(),
    evidence.source ? evidence.handoff : undefined,
  );
  const regulatoryOperation = await draftRegulatoryOperation(
    tx,
    s,
    order.id,
    prepared,
  );
  if (regulatoryOperation)
    requireProductOperationAllowed(
      await assessProductOperation(tx, s, regulatoryOperation),
    );
  return releaseDiscountBinding(
    s,
    order,
    prepared,
    source.kind === "immediate_sale"
      ? {
          immediateSale: true,
          soldOn: source.soldOn,
        }
      : {},
  );
}

function requireReleaseLane(order: ReleaseOrder, immediateSale: boolean) {
  if (order.noChargeReplacement)
    throw new DomainError("SALES_REPLACEMENT_ORDER_IMMUTABLE", 409);
  if (order.immediateSale !== immediateSale)
    throw new DomainError("SALES_IMMEDIATE_SALE_REQUIRED", 409);
}

export async function previewOrderRelease(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
  lane: ReleaseLane & { regularBatch?: true } = {},
): Promise<SalesOrderReleasePreview> {
  await requireModule(tx, s);
  const order = await findOrder(tx, s, id);
  requireReleaseLane(order, lane.immediateSale === true);
  const { destinationKind } = salesOrderReleasePreviewQuery.parse(raw);
  if (order.status !== "draft")
    throw new DomainError("ORDER_ALREADY_RELEASED", 409);
  const prepared = await prepareOrderRelease(
    tx,
    s,
    order,
    destinationKind,
    new Date(),
  );
  const { snapshot, approvalHash, amounts, processProfile } = prepared;
  const discountApproval = await readSalesDiscountApproval(
    tx,
    s,
    releaseDiscountBinding(s, order, prepared, lane),
  );
  if (lane.regularBatch) {
    await assertOrderReviewReleaseAllowed(tx, s, {
      orderId: id, customerId: snapshot.customerId,
      warehouse: snapshot.destination.kind === "delivery" && !order.directFulfillment,
      regularOnly: true,
    });
    if (discountApproval && discountApproval.status !== "approved")
      throw new DomainError("SALES_ORDER_BATCH_INDIVIDUAL_RELEASE", 409);
  }
  return {
    expectedVersion: order.version,
    approvalHash,
    ...(discountApproval && { discountApproval }),
    ...(processProfile && { processProfile }),
    businessType: snapshot.businessType,
    currency: snapshot.currency,
    ...(snapshot.documentAddresses && {
      contentLanguage: snapshot.contentLanguage,
      documentAddresses: snapshot.documentAddresses,
    }),
    ...(snapshot.promisedDeliveryOn && {
      promisedDeliveryOn: snapshot.promisedDeliveryOn,
    }),
    recipient: snapshot.recipient,
    destination: snapshot.destination,
    ...(snapshot.paymentConditions && {
      paymentConditions: snapshot.paymentConditions,
    }),
    ...(snapshot.deliveryDetails && {
      deliveryDetails: snapshot.deliveryDetails,
    }),
    amounts,
  };
}

export async function releaseOrderDraft(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
  lane: ReleaseLane = {},
) {
  await requireModule(tx, s);
  const order = await findOrder(tx, s, id);
  requireReleaseLane(order, lane.immediateSale === true);
  const input = salesOrderReleaseInput.parse(raw);
  if (order.releaseVersion !== null) {
    const released = releasedOrderSnapshot.parse(order.releaseSnapshot);
    if (
      order.releaseVersion !== input.expectedVersion + 1 ||
      input.approvalHash !== released.approvalHash ||
      (input.destinationKind &&
        input.destinationKind !== released.destination.kind)
    )
      throw new DomainError("ORDER_RELEASE_RETRY_CONFLICT", 409);
    return orderView(tx, s, order.id);
  }
  return commitOrderRelease(tx, s, order, input, lane);
}

/** Save and release under the same project transaction as native Sales writes. */
export async function saveAndReleaseOrderDraft(
  tx: DbTx,
  s: Scope,
  raw: unknown,
  commerceImport?: CommerceSalesOrderImportReceipt,
) {
  await requireModule(tx, s);
  const input = salesOrderSaveAndReleaseInput.parse(raw);
  const { requestId, destinationKind } = input;
  const scope = offerScope(s);
  const requestHash = hash({ actorId: s.userId, input });
  const prior = await tx.financeSaleOrder.findFirst({
    where: {
      ...scope,
      releaseSnapshot: { path: ["saveAndRelease", "requestId"], equals: requestId },
    },
    select: { id: true, releaseSnapshot: true },
  });
  if (prior) {
    const { saveAndRelease } = releasedOrderSnapshot.parse(prior.releaseSnapshot);
    if (saveAndRelease?.requestHash !== requestHash)
      throw new DomainError("ORDER_RELEASE_RETRY_CONFLICT", 409);
    return { id: prior.id };
  }

  let draft;
  if ("draft" in input) {
    if (input.draft.immediateSale)
      throw new DomainError("SALES_IMMEDIATE_SALE_REQUIRED", 409);
    const previous = await tx.financeSaleOrder.findFirst({
      where: { ...scope, draftRequestId: input.draft.id },
      select: { status: true },
    });
    if (previous)
      throw new DomainError(previous.status === "draft"
        ? "SALES_ORDER_DRAFT_CONFLICT"
        : "ORDER_ALREADY_RELEASED", 409);
    draft = await createOrderDraft(tx, s, input.draft, undefined, destinationKind);
  } else {
    const existing = await findOrder(tx, s, input.draftId);
    requireReleaseLane(existing, false);
    if (existing.status !== "draft")
      throw new DomainError("ORDER_ALREADY_RELEASED", 409);
    draft = await patchOrderDraft(tx, s, input.draftId, input.patch, destinationKind);
  }

  const order = await findOrder(tx, s, draft.id);
  requireReleaseLane(order, false);
  await commitOrderRelease(tx, s, order, {
    expectedVersion: draft.version,
    destinationKind,
    saveAndRelease: { requestId, requestHash },
    commerceImport,
  }, {});
  return { id: order.id };
}

/** Read the same draft, tax, document, discount and order constraints as release. */
export async function prepareReviewedRelease(tx: DbTx, s: Scope, id: string, handoff?: CommerceStockHandoff) {
  await requireModule(tx, s);
  const order = await findOrder(tx, s, id);
  requireReleaseLane(order, false);
  if (order.status !== "draft")
    throw new DomainError("ORDER_ALREADY_RELEASED", 409);
  const prepared = await prepareOrderRelease(tx, s, order, "delivery", new Date(), handoff);
  const discountApproval = await readSalesDiscountApproval(
    tx, s, releaseDiscountBinding(s, order, prepared, {}),
  );
  const regulatoryOperation = await draftRegulatoryOperation(tx, s, id, prepared);
  return {
    ...prepared,
    expectedVersion: order.version,
    discountApproval,
    regulatoryDecision: regulatoryOperation
      ? (await assessProductOperation(tx, s, regulatoryOperation)).decision
      : "allowed",
  };
}

/** Internal commit used by the reviewed lane inside the project transaction. */
export async function releaseReviewedOrder(
  tx: DbTx,
  s: Scope,
  id: string,
  input: {
    reviewId: string;
    expectedVersion: number;
    approvalHash: string;
    requestId: string;
    partialDeliveryAllowed: boolean;
    handoff?: CommerceStockHandoff;
    commerceImport?: CommerceSalesOrderImportReceipt;
  },
) {
  await requireModule(tx, s);
  authorize(s, WRITE);
  const order = await findOrder(tx, s, id);
  requireReleaseLane(order, false);
  if (order.directFulfillment) throw new DomainError("ORDER_REVIEW_INELIGIBLE", 409);
  const requestHash = hash({ actorId: s.userId, orderId: id, ...input });
  const result = await commitOrderRelease(tx, s, order, {
    expectedVersion: input.expectedVersion,
    approvalHash: input.approvalHash,
    destinationKind: "delivery",
    saveAndRelease: { requestId: input.requestId, requestHash },
    commerceImport: input.commerceImport,
    reviewId: input.reviewId,
    handoff: input.handoff,
  }, {});
  if (input.partialDeliveryAllowed) {
    await updateShippingReadinessPolicy(tx, s, id, {
      expectedPolicyVersion: 0,
      partialDeliveryAllowed: true,
    });
  }
  return result;
}

type OrderReleaseCommit = {
  expectedVersion: number;
  destinationKind?: z.infer<typeof saleDestination>["kind"];
  approvalHash?: string;
  saveAndRelease?: z.infer<typeof saveAndReleaseReceipt>;
  commerceImport?: CommerceSalesOrderImportReceipt;
  reviewId?: string;
  handoff?: CommerceStockHandoff;
};

async function commitOrderRelease(
  tx: DbTx,
  s: Scope,
  order: ReleaseOrder,
  input: OrderReleaseCommit,
  lane: ReleaseLane,
) {
  const scope = offerScope(s);
  if (order.status !== "draft")
    throw new DomainError("ORDER_ALREADY_RELEASED", 409);
  if (order.version !== input.expectedVersion)
    throw new DomainError("SALES_ORDER_DRAFT_CONFLICT", 409);
  const releasedAt = new Date();
  const prepared = await prepareOrderRelease(
    tx,
    s,
    order,
    input.destinationKind,
    releasedAt,
    input.handoff,
  );
  const { snapshot, approvalHash, quantityLines, amounts, processProfile, handoffProof, importId } =
    prepared;
  await assertOrderReviewReleaseAllowed(tx, s, {
    orderId: order.id,
    customerId: snapshot.customerId,
    reviewId: input.reviewId,
    warehouse: snapshot.destination.kind === "delivery" &&
      !order.immediateSale && !order.noChargeReplacement && !order.directFulfillment,
  });
  if (input.approvalHash !== undefined && input.approvalHash !== approvalHash)
    throw new DomainError("ORDER_RELEASE_APPROVAL_CHANGED", 409);
  await requireSalesDiscountApproval(
    tx,
    s,
    releaseDiscountBinding(s, order, prepared, lane),
  );

  const regulatoryOperation = await draftRegulatoryOperation(
    tx,
    s,
    order.id,
    prepared,
  );
  if (regulatoryOperation) {
    await assertProductOperation(tx, s, regulatoryOperation);
    if (handoffProof) await assertProductOperation(tx, s, { ...regulatoryOperation, action: "reserve" });
  }

  // Company identity is the existing Logistics and Finance bridge for this same partner.
  const company = await offerCompanyForPartner(tx, s, snapshot.partnerId);
  const releaseVersion = order.version + 1;
  const { count } = await tx.financeSaleOrder.updateMany({
    where: {
      ...scope,
      id: order.id,
      status: "draft",
      version: input.expectedVersion,
    },
    data: {
      status: "open",
      externalKey: `ORD-${order.id.toUpperCase()}`,
      version: releaseVersion,
      releaseVersion,
      releaseCompanyId: company.id,
      releasedAt,
      releasedBy: s.userId,
      releaseSnapshot: json({
        ...snapshot,
        approvalHash,
        ...(input.saveAndRelease && { saveAndRelease: input.saveAndRelease }),
        ...(input.commerceImport && { commerceImport: input.commerceImport }),
      }),
      draftPartnerId: null,
      draftSnapshot: Prisma.DbNull,
      destination: json(snapshot.destination),
    },
  });
  if (count !== 1) throw new DomainError("SALES_ORDER_DRAFT_CONFLICT", 409);
  await tx.salesOrderReview.updateMany({
    where: { ...scope, orderId: order.id, submitted: false, status: "draft" },
    data: {
      status: "released",
      orderVersion: releaseVersion,
      version: { increment: 1 },
      result: Prisma.DbNull,
    },
  });
  if (quantityLines.some(({ setSnapshot }) => setSnapshot))
    await enableSetSalesWrites(tx);
  await tx.financeSaleLine.createMany({
    data: quantityLines.map(
      ({ unitSnapshot, setSnapshot, ...line }, position) => ({
        ...line,
        id: randomUUID(),
        quantity: salesQuantityDecimal(line.quantity),
        unitNet: amounts.lines[position]!.effectiveUnitNet,
        unitSnapshot: json(unitSnapshot),
        ...(setSnapshot && { setSnapshot: json(setSnapshot) }),
      }),
    ),
  });
  if (handoffProof && importId) {
    await convertChannelHandoff(tx, s, order.id, handoffProof);
    await tx.commerceOrderImport.update({ where: { id: importId }, data: { handoffAt: releasedAt } });
  }
  if (processProfile?.kind === "prepayment")
    await createSalesOrderAdvanceRequest(tx, s, order.id, {
      expectedVersion: releaseVersion,
      required: SALES_PROCESS_PREPAYMENT_REQUIRED,
    });
  await audit(tx, s, "sales.order.released", order.id, {
    draftVersion: input.expectedVersion,
    releaseVersion,
    destination: snapshot.destination.kind,
    lineCount: quantityLines.length,
  });
  let released = await orderView(tx, s, order.id);
  if (
    !handoffProof && input.saveAndRelease &&
    (input.reviewId || !processProfile || processProfile.kind === "b2b") &&
    await reserveAvailableOrderLines(tx, s, released, {
      prefix: `release-reservation:${order.id}:`,
      requestHash: input.saveAndRelease.requestHash,
    })
  ) {
    released = await orderView(tx, s, order.id);
  }
  await queueSalesDeliveryFollowup(tx, s, released);
  await publishErpWorkflowEvent(tx, s, "order_released", "sales.order", released.id, {
    orderId: released.id, orderVersion: released.version,
  });
  return released;
}

/** Reserve only available native stock without turning a shortfall into a release failure. */
export async function reserveAvailableOrderLines(
  tx: DbTx,
  s: Scope,
  order: Awaited<ReturnType<typeof orderView>>,
  operation: Parameters<typeof bookOrderReservations>[4],
  eligibleLineIds?: ReadonlySet<string>,
) {
  const { changes } = await planAvailableOrderReservations(
    tx,
    s,
    order.lines.filter(({ id }) => !eligibleLineIds || eligibleLineIds.has(id)),
  );
  if (!changes.length) return false;
  await bookOrderReservations(tx, s, order, changes, operation);
  return true;
}

/** Assess competing positions and kits using the same balances as native booking. */
export async function planAvailableOrderReservations(
  tx: DbTx,
  s: Scope,
  lines: readonly Parameters<typeof planOrderReservation>[0][],
) {
  const physical = lines.filter((line) => physicalLine(line) &&
    compareSalesQuantities(line.outstanding, line.reserved) > 0,
  );
  const positionIds = [...new Set(physical.flatMap(stockPositionIds))];
  const changes = [];
  if (physical.length) {
    const { positions } = await reservationStockPositions(tx, s, positionIds, true);
    const remaining = new Map(positions.map(({ id, available }) => [id, available]));
    for (const line of physical) {
      const quantity = availableWithin(line, remaining, subtractSalesQuantities(line.outstanding, line.reserved));
      if (compareSalesQuantities(quantity, 0) <= 0) continue;
      const change = planOrderReservation(line, quantity);
      for (const { itemId, quantity: consumed } of change.components) {
        remaining.set(itemId, remaining.get(itemId)! - consumed);
      }
      changes.push(change);
    }
  }
  return { physical, changes, positionIds };
}
