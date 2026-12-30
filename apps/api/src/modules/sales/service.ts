import { assertFreightOverrideAccess, assertSalesFreightChangesEnabled, bindingFreightLines, freightForDelivery, isAgreementFreight, lockFreightInvoiceOrders, prepareShippingAgreement, usesShippingProfile, validateFrozenShippingAgreement } from "./freight-agreement.ts";
import { salesShippingAgreement, shippingAgreementTerms } from "../../../../../packages/schemas/src/sales-shipping-agreement.ts";
import { recordReservationBooking } from "./reservation-bindings.ts";
import { assertPackDelivery } from "../../platform/packtisch/assignments.ts";
import { queueReleasedStock, type ReservationMovement } from "./released-stock.ts";
import { publishErpWorkflowEvent } from "../../platform/events/erp-workflow-events.ts";
import { salesOrderCustomerReferences, type SalesOrderCustomerReferences } from "../../../../../packages/schemas/src/sales-order-customer-references.ts";
import { assertAutomaticDocumentTaxRoute, assertDocumentTaxReady, automaticDocumentTaxContext, issuerDispatchCountry, resolveDocumentTaxes, shippingMethodDispatchCountry } from "./document-tax.ts";
import { salesLineTaxEvidence, salesTaxContext } from "../../../../../packages/schemas/src/sales-tax.ts";
import { orderPriceSelection, type OrderPriceEvidence } from "../../../../../packages/schemas/src/sales-order-draft.ts";
import { readOfferPriceEvidence, saveOfferPriceEvidence } from "./offer-prices.ts";
import { pinOrderDraftPrices } from "./order-draft-prices.ts";
import { readOrderDraft } from "./order-drafts.ts";
import { queueSalesDeliveryFollowup } from "./delivery-followup.ts";
import { verifyInvoiceTaxJurisdiction } from "./invoice-tax-jurisdiction.ts";
import { assertNoLegacyInvoiceAdvance } from "./invoice-advances.ts";
import { assertOrderAdvanceDelivery, createSalesOrderAdvanceRequest } from "./order-advances.ts";
import { assertOrderProcessContent, baselineDraftProcess } from "./order-process-policy.ts";
import { persistSalesOrderProcess, readSalesOrderProcess, resolveSalesProcessProfile } from "./process-profiles.ts";
import { SALES_PROCESS_PREPAYMENT_REQUIRED, type SalesProcessKind } from "../../../../../packages/schemas/src/sales-process-profiles.ts";
import { publishRepresentativeInvoiceEvent } from "./representative-events.ts";
import { freezeOrderRepresentative } from "./order-representative-snapshot.ts";
import { canRecordServiceLine, requiresServiceProof } from "./service-proofs.ts";
import { requireModule } from "./gate.ts";
import {
  assertCurrentOffer,
  offerIsExpired,
  offerLifecycleStatus,
  offerPhaseConfirmation,
  offerScope,
  privateOfferFields,
} from "./offer-lifecycle.ts";
import {
  companyReference,
  findOfferCompanyForPartner,
  offerCompanyForPartner,
  requireCommercialPartner,
} from "../crm/contract.ts";
import {
  legacyOfferCustomer,
  nativeOfferCustomer,
  nativeOfferPartnerId,
} from "./offer-customer.ts";
import {
  salesOfferCatalog,
  allocateSetComposition,
  resolveSalesStockPosition,
  resolveSetComposition,
  validateSetComposition,
  offerArticleTextDefaults,
  offerContentLanguages,
  offerRelationSuggestions,
  assertOfferReferences,
  reservationReplay,
  applyStockDelta,
  resolveSetForOffer,
  resolveSalesUnitSnapshot,
  validateSetOfferSnapshot,
  assertProductOperation,
  assessProductOperation,
  requireProductOperationAllowed,
} from "../inventory/contract.ts";
import {
  ids,
  json,
  day,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import {
  addSalesQuantities,
  compareSalesQuantities,
  normalizeSalesQuantity,
  salesQuantityDecimal,
  subtractSalesQuantities,
  type SalesQuantity,
  type SalesQuantitySnapshot,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import { randomUUID, createHash } from "node:crypto";
import { z } from "zod";
import {
  deliveriesLinkedToOrders,
  recordedDeliveryPositions,
} from "./delivery-sources.ts";
import {
  activeOrderPickLock,
  assertDeliveryMatchesPick,
  assertPickStockRetained,
  assertPickedQuantityRetained,
} from "./pick-lock.ts";
import { resolveSalesShippingMethod } from "./delivery-details.ts";
import { salesDeliverySelection } from "../../../../../packages/schemas/src/sales-delivery-details.ts";
import { salesReservationTarget } from "../../../../../packages/schemas/src/sales-order-reservation.ts";
import {
  offerDeliveryDetails,
  pinOfferDeliveryDetails,
} from "./delivery-details.ts";
import type { SalesDiscountSource } from "../../../../../packages/schemas/src/sales-discount-approval.ts";
import { bindSalesDiscountSource } from "./discount-approval-sources.ts";
import { requireSalesDiscountApproval } from "./discount-approvals.ts";
import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { contentLimits } from "../../../../../packages/schemas/src/inventory-content.ts";
import {
  bomQuery,
  offerSetSnapshot,
  type SetComposition,
  type SetSnapshot,
} from "../../../../../packages/schemas/src/inventory-bundles.ts";
import { languageCode } from "../../../../../packages/schemas/src/project-settings.ts";
import { offerRelationSuggestionsView } from "../../../../../packages/schemas/src/inventory-relations.ts";
import { selectedPaymentConditions } from "../../../../../packages/schemas/src/payment-conditions.ts";
import {
  salesDocumentAddresses,
  salesDocumentAddressSelection,
} from "../../../../../packages/schemas/src/sales-document-addresses.ts";
import {
  assertDocumentShippingDestination,
  resolveSalesDocumentAddresses,
} from "./document-addresses.ts";
import { saleTransportContext } from "../../../../../packages/schemas/src/customer-shipping.ts";
import {
  orderDocumentContext,
  readOrderSource,
  regulatoryItems,
  saleDestination,
  type SaleDestination,
} from "./operations-context.ts";
import { readCompanyData } from "../../platform/management/company-data.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  postIssuedDocument,
  canPostIssuedDocument,
  invoiceDetail,
  assertIncomeCategory,
  paymentCalendarDeadline,
  paymentInstallmentSchedule,
} from "../finance/contract.ts";

import {
  CURRENCY_DECIMALS,
  formatMicros,
  parseAmount,
} from "../finance/contract.ts";
import {
  salesLineDiscount,
  salesLineLocalizedTexts,
  salesLinePriceSource,
  salesLineQuantity,
  salesLineUnitCode,
  salesQuantitySnapshot,
  salesLineTotalsView,
  salesLineUnit,
} from "../../../../../packages/schemas/src/sales-line.ts";
import {
  salesLineAmounts,
  salesLineNet,
  salesLineTax,
  salesLineTotals,
} from "./line-amounts.ts";
import { mergeSalesLineTexts } from "./line-texts.ts";
import { salesBusinessType } from "../../../../../packages/schemas/src/sales-customer-conditions.ts";
import { assertPdfLineText, invoicePdf } from "./pdf.ts";
import {
  customerSalesProfile,
  currency,
  paymentConditionSelection,
  selectOfferPaymentConditions,
} from "./customer-conditions.ts";
import {
  enableSetSalesWrites,
  fulfilmentPositions,
  physicalLine,
  shipmentLineQuantity,
  setComponentQuantities,
  storedSalesUnitSnapshot,
} from "./set-fulfilment.ts";

const text = z.string().trim().min(1).max(500);
const key = z.string().trim().min(1).max(160);
const wholeQty = z.int().positive().max(1_000_000);
type OfferSet = SetSnapshot | SetComposition;
const offerSetSnapshots = z.array(offerSetSnapshot.nullable()).min(1).max(100);
const omittedOfferFields = privateOfferFields;

function readOfferSets(setSnapshots: unknown, lineCount: number) {
  if (setSnapshots == null) return null;
  const sets = offerSetSnapshots.parse(setSnapshots);
  if (sets.length !== lineCount) fail("SET_OFFER_SNAPSHOT_INVALID");
  return sets;
}
export { currency, ids, json, day };
const fail = (code: string): never => {
  throw new DomainError(code, 409);
};
const found = <T>(v: T | null): T => {
  if (!v) throw new DomainError("NOT_FOUND", 404);
  return v;
};
const offerLineFields = z.object({
  id: z.uuid().optional(),
  unit: salesLineUnit.optional(),
  unitCode: salesLineUnitCode.optional(),
  discountBasisPoints: salesLineDiscount.optional(),
  priceSource: salesLinePriceSource.optional(),
  localizedTexts: salesLineLocalizedTexts.optional(),
  itemId: z.uuid().nullable().optional(),
  articleId: z.uuid().nullable().optional(),
  setLocation: bomQuery.shape.location,
  quantity: salesLineQuantity,
  unitNet: text,
  taxBasisPoints: z.number().int().min(0).max(10000),
  categoryId: z.uuid().nullable().optional(),
});
const offerHeader = z.object({
  businessType: salesBusinessType,
  currency,
  contentLanguage: languageCode.optional(),
  destination: saleDestination.optional(),
  taxContext: salesTaxContext.optional(),
  recipient: z.object({
    name: text,
    address: z.string().trim().min(1).max(700),
    country: z.string().length(2),
  }),
});
const articleName = text.regex(/^[^\x00-\x1f\x7f]*$/u);
const salesDescription = z
  .string()
  .max(contentLimits.salesDescription)
  .regex(/^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f]*$/u);
const oneSource = {
  message: "Choose an inventory position or an article",
};
const offerDraft = offerHeader.extend({
  taxContext: salesTaxContext.nullable().optional(),
  businessType: salesBusinessType.optional(),
  currency: currency.optional(),
  recipient: offerHeader.shape.recipient.extend({ address: text }).optional(),
  lines: z
    .array(
      offerLineFields
        .extend({
          description: text.optional(),
          pricing: orderPriceSelection.optional(),
          articleName: articleName.nullable().optional(),
          salesDescription: salesDescription.nullable().optional(),
        })
        .refine((line) => !(line.itemId && line.articleId), oneSource)
        .refine(
          (line) =>
            line.itemId ||
            line.articleId ||
            (line.description &&
              line.articleName == null &&
              line.salesDescription == null),
          {
            path: ["description"],
            message: "Enter a description for manual lines",
          },
        ),
    )
    .min(1)
    .max(100),
});
export const offerSnapshot = offerHeader.extend({
  shippingAgreement: salesShippingAgreement.optional(),
  freightTerms: shippingAgreementTerms.optional(),
  customerReferences: salesOrderCustomerReferences.optional(),
  promisedDeliveryOn: z.iso.date().optional(),
  amounts: salesLineTotalsView.optional(),
  paymentConditions: selectedPaymentConditions.optional(),
  documentAddresses: salesDocumentAddresses.optional(),
  lines: z
    .array(
      offerLineFields
        .extend({
          description: text,
          effectiveUnitNet: text.optional(),
          taxEvidence: salesLineTaxEvidence.optional(),
          unitSnapshot: salesQuantitySnapshot.optional(),
          articleName: articleName.optional(),
          salesDescription: salesDescription.nullable().optional(),
        })
        .refine((line) => !(line.itemId && line.articleId), oneSource),
    )
    .min(1)
    .max(100),
});

export const offerTextQuery = z
  .object({
    itemId: z.uuid().optional(),
    articleId: z.uuid().optional(),
    contentLanguage: languageCode.optional(),
  })
  .strict()
  .refine(
    (value) => Boolean(value.itemId) !== Boolean(value.articleId),
    oneSource,
  );

const relationPage = (max: number) =>
  z
    .string()
    .regex(/^[1-9][0-9]*$/)
    .transform(Number)
    .pipe(z.int().max(max))
    .optional();
export const offerRelationsQuery = offerTextQuery.safeExtend({
  page: relationPage(1_000_000),
  pageSize: relationPage(25),
});

export const offerTextView = z.object({
  contentLanguage: languageCode,
  articleName,
  description: salesDescription.nullable(),
});

type LineReference = { itemId: string } | { articleId: string };
function lineReference(line: {
  itemId?: string | null;
  articleId?: string | null;
}): LineReference | null {
  if (line.itemId) return { itemId: line.itemId.toLowerCase() };
  if (line.articleId) return { articleId: line.articleId.toLowerCase() };
  return null;
}
function offerReferences(lines: Parameters<typeof lineReference>[0][]) {
  return lines.flatMap((line) => {
    const reference = lineReference(line);
    return reference ? [reference] : [];
  });
}

export async function previewOfferText(tx: DbTx, s: Scope, raw: unknown) {
  await requireModule(tx, s);
  const query = offerTextQuery.parse(raw);
  const refs = offerReferences([query]);
  await assertOfferReferences(tx, s, refs, "new");
  const defaults = await offerArticleTextDefaults(
    tx,
    s,
    refs,
    query.contentLanguage,
  );
  const { articleName, description } = defaults.lines[0]!;
  return { contentLanguage: defaults.language, articleName, description };
}

export async function previewOfferRelations(tx: DbTx, s: Scope, raw: unknown) {
  await requireModule(tx, s);
  const query = offerRelationsQuery.parse(raw);
  const result = await offerRelationSuggestions(
    tx,
    s,
    lineReference(query)!,
    query.contentLanguage,
    { page: query.page, pageSize: query.pageSize },
  );
  // The Sales projection applies the normal selection contract and contains only commercial fields.
  return offerRelationSuggestionsView.parse(result);
}

export async function releaseIssuer(tx: DbTx, s: Scope, raw: unknown) {
  await requireModule(tx, s);
  if (s.role !== "owner") throw new DomainError("FORBIDDEN", 403);
  const input = z
    .object({
      profileVersion: z.number().int().positive(),
      confirmed: z.literal(true),
      fields: z
        .array(
          z.enum([
            "legalName",
            "legalForm",
            "address",
            "taxNumber",
            "vatId",
            "registerName",
            "registerNumber",
          ]),
        )
        .min(2),
      bankAccountIds: z.array(z.uuid()).max(10).default([]),
      contact: z.string().trim().max(500).default(""),
    })
    .strict()
    .parse(raw);
  const source = await readCompanyData(tx, s, true);
  if (source.version !== input.profileVersion || !source.profile)
    fail("ISSUER_PROFILE_CHANGED");
  const profile = source.profile!;
  if (
    !input.fields.includes("legalName") ||
    !input.fields.includes("address") ||
    !profile.legalName ||
    !profile.address.street ||
    !profile.address.country
  )
    fail("ISSUER_INCOMPLETE");
  const accounts = profile.bankAccounts.filter((a) =>
    input.bankAccountIds.includes(a.id),
  );
  if (accounts.length !== new Set(input.bankAccountIds).size)
    fail("ISSUER_BANK_UNKNOWN");
  const snapshot = {
    ...Object.fromEntries(
      [...new Set(input.fields)].map((f) => [f, profile[f]]),
    ),
    bankAccounts: accounts,
    contact: input.contact,
  };
  const row = await tx.financeIssuerRelease.create({
    data: {
      ...ids(s),
      profileVersion: source.version,
      snapshot: json(snapshot),
      approvedBy: s.userId,
    },
  });
  await audit(tx, s, "sales.issuer.released", row.id, {
    profileVersion: source.version,
    fields: input.fields,
    bankAccountCount: accounts.length,
  });
  return row;
}
const offerRequestFields = {
  lifecycle: z.literal("draft").optional(),
  previousOfferId: z.uuid().toLowerCase().optional(),
  validThrough: day
    .refine(
      (value) => !value.startsWith("0000-"),
      "Expected a calendar year from 0001",
    )
    .nullable()
    .optional(),
  externalKey: key,
  revision: z.number().int().positive(),
  paymentConditions: paymentConditionSelection.nullable().optional(),
  expectedDefaultBusinessType: salesBusinessType.optional(),
  addressSelection: salesDocumentAddressSelection.optional(),
  deliverySelection: salesDeliverySelection.optional(),
  freightTerms: shippingAgreementTerms.nullable().optional(),
  snapshot: offerDraft,
};
export const offerRequest = z.union([
  legacyOfferCustomer.extend(offerRequestFields),
  nativeOfferCustomer.extend(offerRequestFields),
]);

async function prepareOffer(tx: DbTx, s: Scope, raw: unknown) {
  await requireModule(tx, s);
  const parsed = offerRequest.parse(raw);
  const i = {
    ...parsed,
    snapshot: {
      ...parsed.snapshot,
      lines: parsed.snapshot.lines.map((line) => ({
        ...line,
        quantity: normalizeSalesQuantity(line.quantity),
      })),
    },
  };
  const managed = i.lifecycle === "draft";
  if (
    !managed &&
    (i.previousOfferId !== undefined || i.validThrough !== undefined)
  )
    throw new DomainError("OFFER_WORKFLOW_REQUIRED", 422);
  const scope = offerScope(s);
  const nativePartner = "customerId" in i
    ? await nativeOfferPartnerId(tx, s, i.customerId)
    : undefined;
  const company = "companyId" in i
    ? await companyReference(tx, s, i.companyId)
    : await findOfferCompanyForPartner(tx, s, nativePartner!);
  const partnerId = nativePartner ?? company!.counterpartyId;
  const revisionScope = {
    ...scope,
    externalKey: i.externalKey,
  };
  const previous = await tx.financeSaleOffer.findFirst({
    where: { ...revisionScope, revision: i.revision },
  });
  const legacyHashPayload =
    i.paymentConditions === undefined &&
    i.expectedDefaultBusinessType === undefined &&
    i.addressSelection === undefined &&
    i.deliverySelection === undefined
      ? i.snapshot
      : {
          snapshot: i.snapshot,
          paymentConditions: i.paymentConditions,
          expectedDefaultBusinessType: i.expectedDefaultBusinessType,
          ...(i.addressSelection === undefined
            ? {}
            : { addressSelection: i.addressSelection }),
          ...(i.deliverySelection === undefined
            ? {}
            : { deliverySelection: i.deliverySelection }),
        };
  const legacyRequestHash = hash(
    managed
      ? {
          content: legacyHashPayload,
          lifecycle: i.lifecycle,
          previousOfferId: i.previousOfferId,
          validThrough: i.validThrough,
        }
      : legacyHashPayload,
  );
  const requestHash = i.freightTerms === undefined
    ? legacyRequestHash
    : hash({ legacyRequestHash, freightTerms: i.freightTerms });
  if (previous) {
    if (
      previous.companyId !== company?.id ||
      previous.managedLifecycle !== managed
    )
      fail("RETRY_CONFLICT");
    const matchingLegacyFreight = i.freightTerms !== undefined &&
      previous.requestHash === legacyRequestHash &&
      JSON.stringify(offerSnapshot.parse(previous.snapshot).freightTerms ?? null) === JSON.stringify(i.freightTerms);
    if (previous.requestHash !== requestHash && !matchingLegacyFreight) {
      const previousInput = offerDraft.safeParse(previous.snapshot);
      if (
        managed ||
        !previousInput.success ||
        hash(previousInput.data) !== requestHash
      )
        fail("RETRY_CONFLICT");
    }
    const {
      requestHash: _requestHash,
      setSnapshots: _setSnapshots,
      ...view
    } = previous;
    return { previous: view } as const;
  }
  const latest = await tx.financeSaleOffer.findFirst({
    where: revisionScope,
    orderBy: { revision: "desc" },
    select: {
      id: true,
      companyId: true,
      revision: true,
      managedLifecycle: true,
      setSnapshots: true,
      snapshot: true,
      validThrough: true,
    },
  });
  if (
    await tx.financeSaleOffer.findFirst({
      where: { ...revisionScope, acceptedAt: { not: null } },
      select: { id: true },
    })
  )
    fail("OFFER_ALREADY_ACCEPTED");
  if (managed) {
    if (
      i.revision !== (latest?.revision ?? 0) + 1 ||
      i.previousOfferId !== latest?.id ||
      (latest && latest.companyId !== company?.id)
    )
      fail("OFFER_REVISION_CONFLICT");
  } else if (latest?.managedLifecycle) {
    fail("OFFER_WORKFLOW_REQUIRED");
  }
  await requireCommercialPartner(tx, s, partnerId);
  const profile = await customerSalesProfile(tx, s, partnerId);
  if (profile?.active === false) fail("CUSTOMER_PROFILE_ARCHIVED");
  const previousRevision = managed
    ? latest
    : i.revision > 1
      ? await tx.financeSaleOffer.findFirst({
          where: {
            ...revisionScope,
            companyId: company?.id,
            revision: { lt: i.revision },
          },
          orderBy: { revision: "desc" },
          select: { id: true, setSnapshots: true, snapshot: true },
        })
      : null;
  const previousSnapshot = previousRevision
    ? offerSnapshot.parse(previousRevision.snapshot)
    : null;
  const freightTerms = i.freightTerms === undefined ? previousSnapshot?.freightTerms : i.freightTerms;
  assertFreightOverrideAccess(s, i.freightTerms, previousSnapshot?.freightTerms);
  const references = offerReferences(i.snapshot.lines);
  const articleTypes = await assertOfferReferences(tx, s, references, "new");
  const customer = previousRevision ? null : profile;
  const inheritedBusinessType =
    previousSnapshot?.businessType ?? customer?.defaultBusinessType;
  if (
    i.snapshot.businessType === undefined &&
    i.expectedDefaultBusinessType !== undefined &&
    i.expectedDefaultBusinessType !== inheritedBusinessType
  )
    fail("CUSTOMER_BUSINESS_TYPE_CHANGED");
  const businessType = i.snapshot.businessType ?? inheritedBusinessType;
  if (!businessType) throw new DomainError("OFFER_BUSINESS_TYPE_REQUIRED", 422);
  const selectedCurrency =
    i.snapshot.currency ??
    previousSnapshot?.currency ??
    customer?.defaultCurrency;
  if (!selectedCurrency) throw new DomainError("OFFER_CURRENCY_REQUIRED", 422);
  const offerCurrency = currency.parse(selectedCurrency);
  const previousSets =
    articleTypes.includes("bundle") && previousRevision?.setSnapshots
      ? readOfferSets(
          previousRevision.setSnapshots,
          previousSnapshot!.lines.length,
        )
      : null;
  const pinnedSets = new Map<string, OfferSet>();
  for (const set of previousSets ?? []) {
    if (!set) continue;
    const source = `${set.articleId}:${"location" in set ? set.location : ""}`;
    const pinned = pinnedSets.get(source);
    if (pinned && pinned.versionId !== set.versionId) {
      fail("SET_OFFER_SNAPSHOT_INVALID");
    }
    pinnedSets.set(source, set);
  }
  const sets: Array<OfferSet | null> = [];
  const previousLines = new Map(
    previousSnapshot?.lines.flatMap((line) =>
      line.id ? [[line.id.toLowerCase(), line] as const] : [],
    ),
  );
  const priorLine = (line: z.infer<typeof offerLineFields>, position: number) => {
    const legacy = previousSnapshot?.lines[position];
    const identified = line.id ? previousLines.get(line.id.toLowerCase()) : undefined;
    const prior = identified ?? (legacy && !legacy.id ? legacy : undefined);
    return prior &&
      (prior.itemId ?? null) === (line.itemId ?? null) &&
      (prior.articleId ?? null) === (line.articleId ?? null) &&
      prior.setLocation === line.setLocation
      ? prior
      : undefined;
  };
  const effectiveTerms: Array<{
    discountBasisPoints?: number;
    effectiveUnitNet?: string;
  }> = [];
  const unitSnapshots: Array<SalesQuantitySnapshot | undefined> = [];
  if (
    new Set(
      i.snapshot.lines.flatMap(({ id }) => (id ? [id.toLowerCase()] : [])),
    ).size !== i.snapshot.lines.filter(({ id }) => id).length
  )
    throw new DomainError("SALES_LINE_IDS_DUPLICATE", 422);
  let setReferenceIndex = 0;
  for (const [position, line] of i.snapshot.lines.entries()) {
    const articleType = lineReference(line)
      ? articleTypes[setReferenceIndex++]
      : null;
    const prior = priorLine(line, position);
    if (articleType === "bundle") {
      const location = line.setLocation;
      const articleId = line.articleId!.toLowerCase();
      const unallocated = pinnedSets.get(`${articleId}:`);
      const composition =
        unallocated && !("location" in unallocated) ? unallocated : undefined;
      if (location) {
        const pinned = pinnedSets.get(`${articleId}:${location}`);
        let set: SetSnapshot;
        if (pinned && "location" in pinned) {
          await validateSetOfferSnapshot(tx, s, pinned, true);
          set = pinned;
        } else {
          set = composition
            ? await allocateSetComposition(tx, s, composition, location)
            : await resolveSetForOffer(tx, s, articleId, location);
        }
        fulfilmentPositions(
          { id: articleId, itemId: null, setSnapshot: set },
          line.quantity,
        );
        sets.push(set);
      } else {
        const selected =
          composition ?? (await resolveSetComposition(tx, s, articleId));
        if (composition) await validateSetComposition(tx, s, composition, true);
        setComponentQuantities(selected.components, line.quantity);
        sets.push(selected);
      }
    } else {
      if (line.setLocation) fail("SET_LOCATION_UNEXPECTED");
      sets.push(null);
    }
    // Older offer clients could omit unit selection entirely. Preserve their
    // established base-unit semantics and the frozen ratio of revised lines.
    const unitSnapshot =
      lineReference(line) ||
      line.unitCode ||
      line.unit ||
      prior?.unitSnapshot ||
      typeof line.quantity === "string"
        ? await resolveSalesUnitSnapshot(
            tx,
            s,
            line,
            { ...line, previousUnit: prior?.unit },
            line.pricing ? undefined : prior?.unitSnapshot,
          )
        : undefined;
    if (line.itemId)
      shipmentLineQuantity(
        {
          id: line.id ?? line.itemId,
          itemId: line.itemId,
          setSnapshot: null,
          unitSnapshot,
        },
        line.quantity,
      );
    unitSnapshots.push(unitSnapshot);
    if (line.categoryId) await assertIncomeCategory(tx, s, line.categoryId);
    const discountBasisPoints =
      line.discountBasisPoints ??
      (line.pricing?.source === "price_book" ? undefined : prior?.discountBasisPoints);
    const amounts = salesLineAmounts(
      offerCurrency,
      { ...line, discountBasisPoints },
      409,
    );
    effectiveTerms.push({
      discountBasisPoints,
      effectiveUnitNet: discountBasisPoints
        ? formatMicros(amounts.effectiveUnit, offerCurrency)
        : undefined,
    });
  }
  const addresses = await resolveSalesDocumentAddresses(
    tx,
    s,
    partnerId,
    i.addressSelection,
    i.snapshot.recipient,
    i.snapshot.destination,
    previousSnapshot,
  );
  const requestedShippingMethod = i.deliverySelection?.shippingMethodId;
  const offeredMethod = requestedShippingMethod === undefined && previousRevision
    ? (await offerDeliveryDetails(tx, s, previousRevision.id))?.shippingMethod?.id
    : requestedShippingMethod;
  const requestedTax = i.snapshot.taxContext === undefined
    ? previousSnapshot?.taxContext
    : i.snapshot.taxContext ?? undefined;
  const profileBound = !freightTerms?.manualPrice && offeredMethod && await usesShippingProfile(tx, s, offeredMethod);
  if (i.freightTerms !== undefined || profileBound || previousSnapshot?.shippingAgreement)
    assertSalesFreightChangesEnabled();
  const autoTax = requestedTax?.automatic || (!requestedTax && offeredMethod &&
    (freightTerms?.manualPrice || profileBound));
  const taxDestination = addresses.destination ?? (autoTax
    ? {
        country: addresses.documentAddresses?.shipping?.countryCode ?? addresses.recipient.country,
        kind: articleTypes.some((type) => type === "stock" || type === "bundle")
          ? "delivery" as const : "service" as const,
      }
    : undefined);
  const taxContext = autoTax
    ? await automaticDocumentTaxContext(tx, s, taxDestination, businessType, offeredMethod)
    : requestedTax;
  const taxedLines = await resolveDocumentTaxes(tx, s, {
    taxContext,
    partnerId,
    businessType,
    destination: taxDestination,
  }, i.snapshot.lines);
  if (!managed) assertDocumentTaxReady(taxedLines);
  const priorEvidence: Record<string, OrderPriceEvidence> = previousRevision
    ? await readOfferPriceEvidence(tx, s, previousRevision.id)
    : {};
  // Legacy clients retain unpriced and unchanged lines. New commercial changes
  // use the same review gate as order drafts regardless of the offer lifecycle.
  const pricedLines = await pinOrderDraftPrices(tx, s, {
        partnerId,
        currency: offerCurrency,
        keepPrior: previousSnapshot?.currency === offerCurrency,
      }, taxedLines.map((line, position) => {
        const prior = priorLine(line, position);
        const unit = unitSnapshots[position];
        if (line.pricing && !line.id) fail("ORDER_PRICE_REVIEW_INVALID");
        return {
          line: {
            ...line,
            id: line.id?.toLowerCase() ?? randomUUID(),
            unit: line.unit ?? unit?.unitCode ?? "piece",
            unitSnapshot: unit,
            discountBasisPoints: effectiveTerms[position]!.discountBasisPoints,
            priceEvidence: undefined as OrderPriceEvidence | undefined,
          },
          selection: line.pricing,
          prior: prior ? {
            ...prior,
            id: prior.id?.toLowerCase() ?? line.id?.toLowerCase() ?? "",
            unit: prior.unit ?? prior.unitSnapshot?.unitCode ?? "piece",
            priceEvidence: prior.id ? priorEvidence[prior.id.toLowerCase()] : undefined,
          } : undefined,
        };
      }));
  const defaults =
    references.length || i.snapshot.contentLanguage
      ? await offerArticleTextDefaults(
          tx,
          s,
          references,
          i.snapshot.contentLanguage,
        )
      : null;
  const selection =
    i.paymentConditions === undefined &&
    (customer?.defaultPaymentMethodId || customer?.defaultPaymentTermId)
      ? {
          methodId: customer.defaultPaymentMethodId ?? undefined,
          termId: customer.defaultPaymentTermId ?? undefined,
        }
      : i.paymentConditions;
  const conditions = selection
    ? await selectOfferPaymentConditions(tx, s, selection)
    : i.paymentConditions === undefined
      ? previousSnapshot?.paymentConditions
      : undefined;
  let referenceIndex = 0;
  const snapshot = offerSnapshot.parse({
    ...i.snapshot,
    taxContext,
    ...addresses,
    ...(taxContext?.automatic && { destination: taxDestination }),
    businessType,
    currency: offerCurrency,
    ...(conditions ? { paymentConditions: conditions } : {}),
    ...(defaults ? { contentLanguage: defaults.language } : {}),
    lines: taxedLines.map((line, position) => {
      const {
        articleName: nameOverride,
        salesDescription: textOverride,
        pricing: _pricing,
        priceSource: requestedPriceSource,
        ...fields
      } = line;
      const prior = priorLine(line, position);
      const { effectiveUnitNet, discountBasisPoints } = effectiveTerms[position]!;
      const unitSnapshot = unitSnapshots[position];
      const priced = pricedLines[position];
      const priceSource = priced?.priceEvidence
        ? (priced.priceEvidence.applied.source === "manual" ? "manual" : undefined)
        : (requestedPriceSource ?? prior?.priceSource);
      const localizedTexts = mergeSalesLineTexts(
        prior?.localizedTexts,
        line.localizedTexts,
      );
      const unit = line.unitCode ?? line.unit ?? prior?.unit;
      const metadata = {
        ...((line.id || managed || taxContext || priced?.priceEvidence) && {
          id: priced?.id ?? line.id?.toLowerCase(),
        }),
        ...(unit && { unit }),
        ...(discountBasisPoints !== undefined && { discountBasisPoints }),
        ...(priceSource && { priceSource }),
        ...(localizedTexts && { localizedTexts }),
        ...(effectiveUnitNet && { effectiveUnitNet }),
        ...(unitSnapshot && { unitSnapshot }),
      };
      if (!lineReference(line)) return { ...fields, ...metadata };
      const resolved = defaults!.lines[referenceIndex++]!;
      const nativeUnit = prior?.unit ?? resolved.unit;
      if (
        line.unit &&
        !line.unitCode &&
        line.unit !== nativeUnit &&
        line.unit !== unitSnapshot?.unitCode
      )
        throw new DomainError("SALES_LINE_UNIT_MISMATCH", 422);
      const currentTexts = defaults?.language
        ? localizedTexts?.[defaults.language]
        : undefined;
      const preservePriorLanguage =
        previousSnapshot?.contentLanguage === defaults?.language;
      const name =
        nameOverride ??
        currentTexts?.articleName ??
        (preservePriorLanguage ? prior?.articleName : undefined) ??
        resolved.articleName;
      const priorText =
        currentTexts?.salesDescription !== undefined
          ? currentTexts.salesDescription
          : preservePriorLanguage
            ? prior?.salesDescription
            : undefined;
      const description =
        textOverride === undefined
          ? (line.description ??
            (priorText !== undefined ? priorText : resolved.description))
          : textOverride;
      const trimmed = description?.trim();
      return {
        ...fields,
        ...metadata,
        // Maintain the bounded description consumed by accounting and old clients.
        description: trimmed && trimmed.length <= 500 ? trimmed : name,
        articleName: name,
        salesDescription: description,
      };
    }),
  });
  if (freightTerms) snapshot.freightTerms = freightTerms;
  if (offeredMethod) {
    for (const [position, line] of snapshot.lines.entries()) {
      line.id ??= pricedLines[position]?.id ?? randomUUID();
    }
    const shippingAgreement = await prepareShippingAgreement(tx, s, {
      methodId: offeredMethod,
      country: snapshot.documentAddresses?.shipping?.countryCode ?? snapshot.recipient.country,
      postalCode: snapshot.documentAddresses?.shipping?.postalCode ?? null,
      currency: snapshot.currency,
      partnerId,
      terms: freightTerms,
      lines: snapshot.lines.map((line) => ({
        ...line, id: line.id!, unit: line.unit ?? line.unitCode ?? "C62",
      })),
    });
    if (shippingAgreement) snapshot.shippingAgreement = shippingAgreement;
  }
  if (managed || snapshot.shippingAgreement) snapshot.amounts = salesLineTotals(snapshot);
  const validThrough =
    i.validThrough === undefined
      ? latest?.validThrough
      : i.validThrough
        ? new Date(`${i.validThrough}T00:00:00.000Z`)
        : null;
  return { company, partnerId, i, managed, requestHash, validThrough, snapshot, sets, pricedLines, previousRevision, customer } as const;
}

export async function previewOfferFreight(tx: DbTx, s: Scope, raw: unknown) {
  assertSalesFreightChangesEnabled();
  const offer = await prepareOffer(tx, s, raw);
  const snapshot = offer.previous ? offerSnapshot.parse(offer.previous.snapshot) : offer.snapshot;
  return {
    currency: snapshot.currency,
    amounts: snapshot.amounts?.shipping ?? null,
    agreement: snapshot.shippingAgreement ?? null,
  };
}

export async function createOffer(tx: DbTx, s: Scope, raw: unknown) {
  const prepared = await prepareOffer(tx, s, raw);
  if (prepared.previous) return prepared.previous;
  const { company, partnerId, i, managed, requestHash, validThrough, snapshot, sets, pricedLines, previousRevision, customer } = prepared;
  const linkedCompany = company ?? await offerCompanyForPartner(tx, s, partnerId);
  const row = await tx.financeSaleOffer.create({
    data: {
      ...ids(s),
      companyId: linkedCompany.id,
      externalKey: i.externalKey,
      revision: i.revision,
      requestHash,
      ...(managed && { managedLifecycle: true, validThrough }),
      snapshot: json(snapshot),
      ...(sets.some(Boolean) ? { setSnapshots: json(sets) } : {}),
    },
    omit: omittedOfferFields,
  });
  await saveOfferPriceEvidence(tx, s, row.id, pricedLines);
  await pinOfferDeliveryDetails(
    tx,
    s,
    row.id,
    previousRevision?.id,
    customer,
    i.deliverySelection,
  );
  await audit(tx, s, "sales.offer.created", row.id, { revision: i.revision });
  return row;
}
async function assertOfferSourceEligibility(
  tx: DbTx,
  s: Scope,
  offer: { id: string; companyId: string; snapshot: unknown; setSnapshots: unknown },
  reviewTax = false,
) {
  const { counterpartyId } = await companyReference(tx, s, offer.companyId);
  await requireCommercialPartner(tx, s, counterpartyId);
  const profile = await customerSalesProfile(tx, s, counterpartyId);
  if (profile?.active === false) fail("CUSTOMER_PROFILE_ARCHIVED");
  // Recheck the current customer and Sales eligibility without replacing any frozen terms.
  const { lines, destination, recipient, taxContext, businessType, shippingAgreement } = offerSnapshot.parse(offer.snapshot);
  if (shippingAgreement) validateFrozenShippingAgreement(shippingAgreement, lines.flatMap(({ id, taxEvidence }) =>
    id ? [{ id, taxEvidence }] : [],
  ));
  const articleTypes = await assertOfferReferences(
    tx,
    s,
    offerReferences(lines),
    "accept",
  );
  if (taxContext && reviewTax) {
    const taxDestination = destination ?? (taxContext.automatic ? {
      country: recipient.country,
      kind: articleTypes.some((type) => type === "stock" || type === "bundle")
        ? "delivery" as const : "service" as const,
    } : undefined);
    if (taxContext.automatic)
      await assertAutomaticDocumentTaxRoute(tx, s, taxContext, taxDestination,
        businessType, (await offerDeliveryDetails(tx, s, offer.id))?.shippingMethod?.id);
    const current = await resolveDocumentTaxes(tx, s, {
      taxContext,
      partnerId: counterpartyId,
      businessType,
      destination: taxDestination,
    }, lines);
    assertDocumentTaxReady(lines, current);
  }
  const sets = readOfferSets(offer.setSnapshots, lines.length);
  let referenceIndex = 0;
  for (const [position, line] of lines.entries()) {
    const articleType = lineReference(line)
      ? articleTypes[referenceIndex++]
      : null;
    const set = sets?.[position];
    if (articleType === "bundle") {
      if (!set || set.articleId !== line.articleId?.toLowerCase())
        throw new DomainError("SET_OFFER_SNAPSHOT_INVALID", 409);
      if ("location" in set) {
        if (set.location !== line.setLocation)
          fail("SET_OFFER_SNAPSHOT_INVALID");
        await validateSetOfferSnapshot(tx, s, set);
      } else {
        if (line.setLocation) fail("SET_OFFER_SNAPSHOT_INVALID");
        await validateSetComposition(tx, s, set);
      }
    } else if (set) {
      fail("SET_OFFER_SNAPSHOT_INVALID");
    }
  }
  try {
    for (const line of lines) {
      if (line.articleName)
        assertPdfLineText(line.articleName, line.salesDescription);
      if (line.unitCode) assertPdfLineText(line.unitCode);
    }
  } catch {
    throw new DomainError("OFFER_TEXT_PDF_UNSUPPORTED", 422);
  }
  return { lines, sets, destination };
}

export async function advanceOffer(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
  action: "release" | "reject",
) {
  await requireModule(tx, s);
  const offer = await tx.financeSaleOffer.findFirst({
    where: { ...offerScope(s), id },
    omit: { requestHash: true },
  });
  if (!offer) throw new DomainError("NOT_FOUND", 404);
  const { setSnapshots: _setSnapshots, ...view } = offer;
  offerPhaseConfirmation.parse(raw);
  if (action === "reject" && offer.rejectedAt) return view;
  await assertCurrentOffer(tx, s, offer);
  if (offer.acceptedAt) throw new DomainError("OFFER_ALREADY_ACCEPTED", 409);
  if (offer.rejectedAt) throw new DomainError("OFFER_REJECTED", 409);

  const recordedRelease = !offer.managedLifecycle || offer.releasedAt !== null;
  if (action === "release" && recordedRelease) return view;
  if (action === "reject" && !recordedRelease)
    throw new DomainError("OFFER_NOT_RELEASED", 409);
  const now = new Date();
  if (offerIsExpired(offer, now)) throw new DomainError("OFFER_EXPIRED", 409);
  if (action === "release") await assertOfferSourceEligibility(tx, s, offer, true);

  const updated = await tx.financeSaleOffer.update({
    where: { id, ...offerScope(s) },
    data:
      action === "release"
        ? { releasedAt: now, releasedBy: s.userId }
        : { rejectedAt: now, rejectedBy: s.userId },
    omit: privateOfferFields,
  });
  await audit(
    tx,
    s,
    `sales.offer.${action === "release" ? "released" : "rejected"}`,
    id,
    {
      revision: offer.revision,
    },
  );
  return updated;
}

export async function acceptOffer(
  tx: DbTx,
  s: Scope,
  id: string,
  raw?: unknown,
) {
  await requireModule(tx, s);
  const offer = found(
    await tx.financeSaleOffer.findFirst({
      where: { ...offerScope(s), id },
      omit: { requestHash: true },
    }),
  );
  if (offer.managedLifecycle) offerPhaseConfirmation.parse(raw);
  if (offer.acceptedAt) {
    const { setSnapshots: _setSnapshots, ...view } = offer;
    return view;
  }
  await assertCurrentOffer(tx, s, offer);
  if (offer.rejectedAt) fail("OFFER_REJECTED");
  if (offer.managedLifecycle && !offer.releasedAt) fail("OFFER_NOT_RELEASED");
  const now = new Date();
  if (offerIsExpired(offer, now)) fail("OFFER_EXPIRED");
  const { lines, sets, destination } = await assertOfferSourceEligibility(
    tx,
    s,
    offer,
  );
  const regulatoryOperation = await offeredRegulatoryOperation(
    tx, s, "accept", id, lines, sets, destination,
  );
  if (regulatoryOperation) await assertProductOperation(tx, s, regulatoryOperation);
  if (sets?.some(Boolean)) await enableSetSalesWrites(tx);
  const accepted = await tx.financeSaleOffer.update({
    where: { id, ...offerScope(s) },
    data: { acceptedAt: now, acceptedBy: s.userId },
    omit: omittedOfferFields,
  });
  await audit(tx, s, "sales.offer.accepted", id, { revision: offer.revision });
  return accepted;
}
async function offeredRegulatoryOperation(
  tx: DbTx,
  s: Scope,
  action: "accept" | "order",
  offerId: string,
  lines: z.infer<typeof offerSnapshot>["lines"],
  sets: Array<OfferSet | null> | null,
  destination?: z.infer<typeof saleDestination>,
) {
  const items = await regulatoryItems(
    tx,
    s,
    lines.map((line, position) => {
      const set = sets?.[position];
      return {
        quantity: line.quantity,
        line: {
          ...line,
          id: offerId,
          setSnapshot: set && "location" in set ? set : null,
          setComposition: set && !("location" in set) ? set : undefined,
        },
      };
    }),
  );
  if (!items.length) return;
  return {
    action,
    items,
    destinationCountry: destination?.country ?? null,
    reference: { kind: "offer" as const, id: offerId },
  };
}

async function orderableOffer(tx: DbTx, s: Scope, offerId: string) {
  const offer = found(
    await tx.financeSaleOffer.findFirst({
      where: { ...offerScope(s), id: offerId },
    }),
  );
  if (!offer.acceptedAt) fail("OFFER_NOT_ACCEPTED");
  return offer;
}

async function existingOfferOrder(tx: DbTx, s: Scope, offerId: string) {
  return tx.financeSaleOrder.findFirst({
    where: { ...offerScope(s), offerId },
    select: { id: true, customerReferences: true },
  });
}

async function prepareAcceptedOfferOrder(
  tx: DbTx,
  s: Scope,
  offer: Awaited<ReturnType<typeof orderableOffer>>,
  processProfileKind?: SalesProcessKind,
) {
  await assertCurrentOffer(tx, s, offer);
  const snapshot = offerSnapshot.parse(offer.snapshot);
  const originalSets = readOfferSets(offer.setSnapshots, snapshot.lines.length);
  const processLines = [];
  for (const [position, line] of snapshot.lines.entries()) {
    const originalSet = originalSets?.[position];
    const set =
      originalSet && !("location" in originalSet)
        ? await allocateSetComposition(tx, s, originalSet)
        : (originalSet ?? null);
    const itemId =
      line.itemId ??
      (line.articleId && !set
        ? await resolveSalesStockPosition(
            tx,
            s,
            line.articleId,
            line.unitSnapshot && line.unitSnapshot.baseQuantity !== null,
          )
        : null);
    processLines.push({
      ...line,
      itemId,
      articleId: itemId ? null : line.articleId,
      setSnapshot: set,
    });
  }
  const sets = processLines.map(({ setSnapshot }) => setSnapshot);
  const assignedStock = processLines.flatMap(({ itemId }, position) =>
    itemId && !snapshot.lines[position]!.itemId ? [{ position, itemId }] : [],
  );
  const process = await resolveSalesProcessProfile(tx, s, {
    explicitKind: processProfileKind,
    ...(snapshot.destination?.kind === "service" && {
      baselineKind: baselineDraftProcess(processLines),
    }),
  });
  if (process.kind === "direct_sale")
    throw new DomainError("SALES_IMMEDIATE_SALE_REQUIRED", 409);
  const newlyAllocated =
    assignedStock.length > 0 ||
    originalSets?.some((set) => set && !("location" in set));
  const destination =
    snapshot.destination ??
    (process.kind === "service"
      ? { kind: "service" as const, country: snapshot.recipient.country }
      : newlyAllocated
        ? { kind: "delivery" as const, country: snapshot.recipient.country }
        : undefined);
  if (newlyAllocated && destination?.kind === "service")
    fail("ORDER_PHYSICAL_DESTINATION_REQUIRED");
  await assertOrderProcessContent(tx, s, process.kind, {
    ...snapshot,
    destination,
    lines: processLines,
  });
  if (process.kind === "service")
    assertDocumentShippingDestination(
      snapshot.documentAddresses?.shipping,
      destination,
    );
  const regulatoryOperation = await offeredRegulatoryOperation(
    tx,
    s,
    "order",
    offer.id,
    processLines,
    sets,
    destination,
  );
  const { counterpartyId } = await companyReference(tx, s, offer.companyId);
  const createdAt = new Date();
  const offerRepresentativeSnapshot = await freezeOrderRepresentative(
    tx,
    s,
    counterpartyId,
    createdAt,
  );
  const discount = bindSalesDiscountSource(
    s,
    {
      kind: "offer_order",
      id: offer.id,
      version: offer.revision,
      ...(processProfileKind && { processProfileKind }),
    },
    {
      reference: offer.externalKey,
      customerName: snapshot.recipient.name,
      lines: snapshot.lines,
      material: {
        snapshot,
        sets: sets.some(Boolean) ? sets : originalSets,
        ...(assignedStock.length && { assignedStock }),
        destination,
        process,
        counterpartyId,
        offerRepresentativeSnapshot,
        companyId: offer.companyId,
        acceptedAt: offer.acceptedAt?.toISOString(),
        ...(snapshot.lines.some(
          ({ discountBasisPoints }) => discountBasisPoints,
        ) && {
          deliveryDetails: await offerDeliveryDetails(tx, s, offer.id),
        }),
      },
    },
  );
  return {
    processLines,
    sets,
    process,
    destination,
    createdAt,
    offerRepresentativeSnapshot,
    discount,
    regulatoryOperation,
  };
}

export async function readOfferDiscountSource(
  tx: DbTx,
  s: Scope,
  source: Extract<SalesDiscountSource, { kind: "offer_order" }>,
) {
  await requireModule(tx, s);
  const offer = await orderableOffer(tx, s, source.id);
  if (
    offer.revision !== source.version ||
    (await existingOfferOrder(tx, s, source.id))
  )
    throw new DomainError("SALES_DISCOUNT_SOURCE_CHANGED", 409);
  const { discount, regulatoryOperation } = await prepareAcceptedOfferOrder(
    tx,
    s,
    offer,
    source.processProfileKind,
  );
  if (regulatoryOperation)
    requireProductOperationAllowed(
      await assessProductOperation(tx, s, regulatoryOperation),
    );
  return discount;
}

export async function createOrder(
  tx: DbTx,
  s: Scope,
  offerId: string,
  processProfileKind?: SalesProcessKind,
  customerReferences?: SalesOrderCustomerReferences,
) {
  await requireModule(tx, s);
  const offer = await orderableOffer(tx, s, offerId);
  const existing = await existingOfferOrder(tx, s, offerId);
  if (existing) {
    if (customerReferences &&
      (!existing.customerReferences ||
        hash(existing.customerReferences) !== hash(customerReferences)))
      throw new DomainError("RETRY_CONFLICT", 409);
    const order = await orderView(tx, s, existing.id);
    if (processProfileKind && order.processProfile?.kind !== processProfileKind)
      throw new DomainError("SALES_ORDER_PROCESS_FROZEN", 409);
    return { ...order, offerId: offer.id };
  }
  const {
    processLines,
    sets,
    process,
    destination,
    createdAt,
    offerRepresentativeSnapshot,
    discount,
    regulatoryOperation,
  } = await prepareAcceptedOfferOrder(tx, s, offer, processProfileKind);
  await requireSalesDiscountApproval(tx, s, discount);
  if (regulatoryOperation)
    await assertProductOperation(tx, s, regulatoryOperation);
  if (sets?.some(Boolean)) await enableSetSalesWrites(tx);
  const order = await tx.financeSaleOrder.create({
    data: {
      ...ids(s),
      offerId,
      createdAt,
      offerRepresentativeSnapshot: json(offerRepresentativeSnapshot),
      ...(customerReferences && { customerReferences: json(customerReferences) }),
      externalKey: offer.externalKey,
      ...(destination && { destination: json(destination) }),
    },
  });
  await tx.financeSaleLine.createMany({
    data: processLines.map(
      (
        {
          id: sourceOfferLineId,
          unit: _sourceUnit,
          unitCode: _sourceUnitCode,
          unitSnapshot,
          setLocation: _setLocation,
          setSnapshot: set,
          priceSource: _priceSource,
          localizedTexts: _localizedTexts,
          taxEvidence: _taxEvidence,
          discountBasisPoints: _discount,
          effectiveUnitNet,
          ...line
        },
        position,
      ) => {
        return {
          ...ids(s),
          ...line,
          quantity: salesQuantityDecimal(line.quantity),
          unitNet: effectiveUnitNet ?? line.unitNet,
          ...(unitSnapshot && { unitSnapshot: json(unitSnapshot) }),
          ...(set
            ? { setVersionId: set.versionId, setSnapshot: json(set) }
            : {}),
          orderId: order.id,
          ...(sourceOfferLineId && { sourceOfferLineId }),
          position,
        };
      },
    ),
  });
  const acceptedSnapshot = offerSnapshot.parse(offer.snapshot);
  const agreement = acceptedSnapshot.shippingAgreement;
  if (agreement) {
    const freight = bindingFreightLines(offer.id, agreement, acceptedSnapshot.contentLanguage ?? "en");
    if (processLines.length + freight.length > 100)
      throw new DomainError("SALES_SHIPPING_LINE_LIMIT", 422);
    if (freight.length) await tx.financeSaleLine.createMany({
      data: freight.map((line, index) => ({
        ...ids(s), orderId: order.id, sourceOfferLineId: line.id,
        position: processLines.length + index, quantity: line.quantity,
        unitNet: line.unitNet, description: line.description, taxBasisPoints: line.taxBasisPoints,
        unitSnapshot: json({ unitCode: "C62", baseUnitCode: "C62", baseQuantity: null, numerator: "1", denominator: "1" }),
      })),
    });
  }
  await persistSalesOrderProcess(tx, s, order.id, process);
  if (process.kind === "prepayment")
    await createSalesOrderAdvanceRequest(tx, s, order.id, {
      expectedVersion: order.version,
      required: SALES_PROCESS_PREPAYMENT_REQUIRED,
    });
  await audit(tx, s, "sales.order.created", order.id, { offerId });
  const released = await orderView(tx, s, order.id);
  await queueSalesDeliveryFollowup(tx, s, released);
  const eventEvidence = { orderId: released.id, orderVersion: released.version };
  await publishErpWorkflowEvent(tx, s, "order_created", "sales.order", released.id, eventEvidence);
  await publishErpWorkflowEvent(tx, s, "order_released", "sales.order", released.id, eventEvidence);
  return { ...released, offerId: offer.id };
}
type Quantity = SalesQuantity | { toString(): string };

export function orderOutstanding(line: {
  quantity: Quantity;
  delivered: Quantity;
  performed?: Quantity;
  canceled: Quantity;
}) {
  return subtractSalesQuantities(
    subtractSalesQuantities(
      line.quantity,
      addSalesQuantities(line.delivered, line.performed ?? 0),
    ),
    line.canceled,
  );
}

async function salesOrderRow(tx: DbTx, s: Scope, id: string) {
  await requireModule(tx, s);
  return found(
    await tx.financeSaleOrder.findFirst({
      where: { id, workspaceId: s.workspaceId, projectId: s.projectId },
      omit: {
        draftPartnerId: true,
        draftRequestId: true,
        draftRequestHash: true,
        draftSnapshot: true,
      },
    }),
  );
}

function assertReleasedOrder(order: Awaited<ReturnType<typeof salesOrderRow>>) {
  if (order.status === "draft" || (!order.offerId && !order.releaseVersion))
    throw new DomainError("SALES_ORDER_DRAFT_NOT_RELEASED", 409);
}

function orderLineQuantities(line: {
  quantity: Quantity;
  reserved: Quantity;
  delivered: Quantity;
  performed: Quantity;
  canceled: Quantity;
}) {
  return {
    quantity: normalizeSalesQuantity(line.quantity),
    reserved: normalizeSalesQuantity(line.reserved),
    delivered: normalizeSalesQuantity(line.delivered),
    performed: normalizeSalesQuantity(line.performed),
    canceled: normalizeSalesQuantity(line.canceled),
    outstanding: orderOutstanding(line),
  };
}

/** Read the order and one page of positions without including archived document bodies. */
export async function readOrderPositionPage(
  tx: DbTx,
  s: Scope,
  id: string,
  page: number,
  pageSize: number,
) {
  const row = await salesOrderRow(tx, s, id);
  const skip = (page - 1) * pageSize;
  const header = {
    id: row.id,
    orderNumber: row.externalKey,
    orderStatus: row.status,
    createdAt: row.createdAt.toISOString(),
    page,
    pageSize,
  };
  if (row.status === "draft") {
    const draft = await readOrderDraft(tx, s, id);
    return {
      ...header,
      customerName: draft.customerName,
      total: draft.lines.length,
      lines: draft.lines.slice(skip, skip + pageSize).map((line, index) => ({
        id: line.id,
        position: skip + index + 1,
        description: line.description,
        unitCode: line.unitSnapshot?.unitCode ?? line.unitCode ?? line.unit,
        quantity: normalizeSalesQuantity(line.quantity),
        reserved: 0,
        delivered: 0,
        performed: 0,
        canceled: 0,
        outstanding: normalizeSalesQuantity(line.quantity),
      })),
    };
  }
  assertReleasedOrder(row);
  const where = {
    orderId: id,
    projectId: s.projectId,
    workspaceId: s.workspaceId,
  };
  const [lines, total, context] = await Promise.all([
    tx.financeSaleLine.findMany({
      where,
      select: {
        id: true,
        position: true,
        description: true,
        unitSnapshot: true,
        quantity: true,
        reserved: true,
        delivered: true,
        performed: true,
        canceled: true,
      },
      orderBy: { position: "asc" },
      skip,
      take: pageSize,
    }),
    tx.financeSaleLine.count({ where }),
    orderDocumentContext(tx, s, row),
  ]);
  return {
    ...header,
    orderRevision: context.orderRevision,
    customerName: context.recipient?.name ?? null,
    total,
    lines: lines.map((line) => ({
      id: line.id,
      ...(line.position >= 0 && { position: line.position + 1 }),
      description: line.description,
      unitCode: storedSalesUnitSnapshot(line)?.unitCode,
      ...orderLineQuantities(line),
    })),
  };
}

export async function orderView(
  tx: DbTx,
  s: Scope,
  id: string,
  { includeFollowupDocuments = true } = {},
) {
  const row = await salesOrderRow(tx, s, id);
  assertReleasedOrder(row);
  const {
    releaseSnapshot: _releaseSnapshot,
    customerReferences: _customerReferences,
    offerRepresentativeSnapshot: _offerRepresentativeSnapshot,
    releaseCompanyId: _releaseCompanyId,
    releasedBy: _releasedBy,
    ...order
  } = row;
  const lines = await tx.financeSaleLine.findMany({
    where: { orderId: id, projectId: s.projectId },
    orderBy: { position: "asc" },
  });
  const deliveries = includeFollowupDocuments
    ? await tx.financeDelivery.findMany({
        where: await deliveriesLinkedToOrders(tx, s, [id]),
      })
    : [];
  const invoiceLinks = includeFollowupDocuments
    ? await tx.salesInvoiceAllocation.findMany({
        where: { workspaceId: s.workspaceId, projectId: s.projectId, orderId: id },
        select: { invoiceId: true, deliveryId: true },
        distinct: ["invoiceId", "deliveryId"],
      })
    : [];
  const deliveryIdsByInvoice = new Map<string, string[]>();
  for (const link of invoiceLinks) {
    const linked = deliveryIdsByInvoice.get(link.invoiceId) ?? [];
    if (link.deliveryId) linked.push(link.deliveryId);
    deliveryIdsByInvoice.set(link.invoiceId, linked);
  }
  const invoices = deliveries.length || invoiceLinks.length
    ? await tx.financeIssuedInvoice.findMany({
        where: {
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          OR: [
            { deliveryId: { in: deliveries.map((d) => d.id) } },
            { id: { in: [...deliveryIdsByInvoice.keys()] } },
          ],
        },
        select: { id: true, deliveryId: true, invoiceId: true, number: true },
      })
    : [];
  const linesForOrder = new Set(lines.map(({ id }) => id));
  const documentContext = await orderDocumentContext(tx, s, row);
  const processProfile = await readSalesOrderProcess(tx, s, id);
  return {
    ...order,
    ...documentContext,
    ...(processProfile && { processProfile }),
    lines: lines.map((line) => {
      const { unitSnapshot: _unitSnapshot, ...stored } = line;
      const unitSnapshot = storedSalesUnitSnapshot(line);
      const serviceUnit = canRecordServiceLine(line);
      return {
        ...stored,
        ...orderLineQuantities(line),
        serviceEligible: Boolean(serviceUnit),
        requiresServiceProof: requiresServiceProof(
          line.performed,
          serviceUnit,
          documentContext.destination?.kind === "service",
        ),
        ...(unitSnapshot && {
          unitSnapshot: {
            ...unitSnapshot,
            baseQuantity:
              unitSnapshot.baseQuantity === null
                ? null
                : shipmentLineQuantity(line, line.quantity),
          },
        }),
      };
    }),
    deliveries: deliveries.map((delivery) => {
      const positions = recordedDeliveryPositions.safeParse(delivery.lines);
      if (!positions.success || positions.data.every(({ orderId }) => !orderId))
        return delivery;
      const linkedLines = positions.data.filter(
        ({ orderId, lineId }) => orderId === id && linesForOrder.has(lineId),
      );
      return { ...delivery, lines: json(linkedLines) };
    }),
    invoices: invoices.map((invoice) =>
      invoice.deliveryId
        ? invoice
        : {
            ...invoice,
            deliveryIds: deliveryIdsByInvoice.get(invoice.id) ?? [],
          },
    ),
  };
}
function requireWarehouseOrder(order: { directFulfillment: boolean }) {
  if (order.directFulfillment) fail("ORDER_DIRECT_FULFILLMENT");
}

export async function changeOrderDestination(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  const order = await orderView(tx, s, id);
  const input = z
    .strictObject({
      expectedVersion: z.number().int().positive(),
      destination: saleDestination,
    })
    .parse(raw);
  requireWarehouseOrder(order);
  assertDocumentShippingDestination(
    order.documentAddresses?.shipping,
    input.destination,
  );
  if (order.version !== input.expectedVersion) fail("ORDER_VERSION_CONFLICT");
  if (order.processProfile?.kind === "service" && input.destination.kind !== "service")
    fail("SALES_PROCESS_SERVICE_ORDER_INELIGIBLE");
  if (order.processProfile?.kind === "prepayment" &&
    (input.destination.kind === "service" || input.destination.country !== "DE"))
    fail("SALES_PROCESS_PREPAYMENT_ORDER_INELIGIBLE");
  if (
    order.status === "closed" ||
    !order.lines.some((line) => compareSalesQuantities(line.outstanding, 0) > 0)
  )
    fail("ORDER_DESTINATION_CLOSED");
  if (
    order.destination?.country === input.destination.country &&
    order.destination.kind === input.destination.kind
  )
    return order;
  if (await activeOrderPickLock(tx, s, id))
    throw new DomainError("ORDER_PICK_HEADER_LOCKED", 409);
  await tx.financeSaleOrder.update({
    where: { id },
    data: { version: { increment: 1 }, destination: json(input.destination) },
  });
  await audit(tx, s, "sales.order.destination_updated", id, {
    country: input.destination.country,
    fulfilment: input.destination.kind,
    previousCountry: order.destination?.country ?? null,
  });
  return orderView(tx, s, id);
}

export async function previewOrderOperations(tx: DbTx, s: Scope, id: string) {
  const order = await orderView(tx, s, id);
  const open = order.lines.filter(
    (line) => compareSalesQuantities(line.outstanding, 0) > 0,
  );
  const items = await regulatoryItems(
    tx,
    s,
    open.map((line) => ({
      line,
      quantity: line.outstanding,
    })),
  );
  if (!items.length) return { assessments: [] };
  const shared = {
    items,
    destinationCountry: order.destination?.country ?? null,
    reference: { kind: "order", id },
  };
  return {
    assessments: await Promise.all([
      assessProductOperation(tx, s, { ...shared, action: "reserve" }),
      assessProductOperation(tx, s, { ...shared, action: "dispatch" }),
    ]),
  };
}

function uniqueLines(lines: Array<{ lineId: string }>) {
  return (
    new Set(lines.map(({ lineId }) => lineId.toLowerCase())).size ===
    lines.length
  );
}
const positions = z
  .array(z.object({ lineId: z.uuid(), quantity: salesLineQuantity }).strict())
  .min(1)
  .max(100)
  .refine(uniqueLines)
  .transform((lines) =>
    lines.map((line) => ({
      ...line,
      quantity: normalizeSalesQuantity(line.quantity),
    })),
  );

export const reserveInput = z.union([
  z.strictObject({ externalKey: key, lines: positions }),
  z.strictObject({
    externalKey: key,
    mode: z.literal("target"),
    lines: z
      .array(
        z.strictObject({
          lineId: z.uuid(),
          quantity: salesReservationTarget.transform(normalizeSalesQuantity),
          expectedReserved: salesReservationTarget.transform(normalizeSalesQuantity),
        }),
      )
      .min(1)
      .max(100)
      .refine(uniqueLines),
  }),
]);

type ReservableOrderLine = Pick<
  OrderLine,
  | "id"
  | "itemId"
  | "articleId"
  | "setVersionId"
  | "reserved"
  | "outstanding"
> & { setSnapshot: unknown; unitSnapshot?: unknown };

export function planOrderReservation(
  line: ReservableOrderLine,
  delta: SalesQuantity,
) {
  if (!physicalLine(line)) fail("SERVICE_RESERVATION_NOT_REQUIRED");
  const target = addSalesQuantities(line.reserved, delta);
  if (
    compareSalesQuantities(target, 0) < 0 ||
    compareSalesQuantities(target, line.outstanding) > 0
  )
    fail("STOCK_UNAVAILABLE");
  return { line, delta, components: fulfilmentPositions(line, delta) };
}

export async function bookOrderReservations(
  tx: DbTx,
  s: Scope,
  order: Pick<Awaited<ReturnType<typeof orderView>>, "id" | "destination">,
  changes: ReturnType<typeof planOrderReservation>[],
  operation: {
    prefix: string;
    requestHash: string;
    movements?: ReservationMovement[];
    receipt?: { key: string; value: Prisma.InputJsonValue };
    expiryBindingId?: string;
    automaticAllocation?: boolean;
  },
) {
  await assertPickedQuantityRetained(tx, s, order.id, changes
    .filter(({ delta }) => compareSalesQuantities(delta, 0) < 0)
    .map(({ line, delta }) => ({
      lineId: line.id,
      quantity: addSalesQuantities(line.reserved, delta),
    })));
  const items = await regulatoryItems(
    tx,
    s,
    changes
      .filter(({ delta }) => compareSalesQuantities(delta, 0) > 0)
      .map(({ line, delta }) => ({ line, quantity: delta })),
  );
  if (items.length)
    await assertProductOperation(tx, s, {
      action: "reserve",
      items,
      destinationCountry: order.destination?.country ?? null,
      reference: { kind: "order", id: order.id },
    });
  if (changes.some(({ line }) => line.setSnapshot))
    await enableSetSalesWrites(tx);

  // The project transaction serializes the whole booking. Apply decreases
  // first so existing batch callers can reallocate stock between their lines.
  changes.sort(
    (a, b) =>
      compareSalesQuantities(a.delta, b.delta) ||
      a.line.id.localeCompare(b.line.id),
  );
  let receipt = operation.receipt;
  const movements = operation.movements ?? [];
  for (const { line, delta, components } of changes) {
    const booked: string[] = [];
    // Even a no-op consumes the request key in the Inventory journal.
    for (const component of delta ? components : components.slice(0, 1)) {
      const movement = await applyStockDelta(tx, s, {
        itemId: component.itemId,
        ownerLineId: line.id,
        externalKey: receipt?.key ?? operation.prefix + component.key,
        requestHash: operation.requestHash,
        kind:
          compareSalesQuantities(delta, 0) > 0 ? "reservation" : "cancellation",
        delta: 0,
        reservedDelta: component.quantity,
        reason: order.id,
        ...(receipt && { reservationReceipt: receipt.value }),
      });
      if (movement.reservedDelta) {
        movements.push({ id: movement.id, itemId: movement.itemId, reservedDelta: movement.reservedDelta, lineId: line.id });
        booked.push(movement.id);
      }
      receipt = undefined;
    }
    if (delta) {
      await tx.financeSaleLine.update({
        where: { id: line.id },
        data: { reserved: { increment: salesQuantityDecimal(delta) } },
      });
      if (!operation.expiryBindingId)
        await recordReservationBooking(tx, s, { orderId: order.id, lineId: line.id,
          previous: line.reserved, delta, movements: booked, automaticAllocation: operation.automaticAllocation });
    }
  }
  await assertPickStockRetained(tx, s, order.id, changes
    .filter(({ delta }) => compareSalesQuantities(delta, 0) !== 0)
    .map(({ line }) => line.id));
  if (!operation.movements) await queueReleasedStock(tx, s, order.id, "reservation", movements);
}

export async function reserve(
  tx: DbTx,
  s: Scope,
  orderId: string,
  raw: unknown,
) {
  await requireModule(tx, s);
  const i = reserveInput.parse(raw);
  const order = await orderView(tx, s, orderId);
  const requestHash = hash({ orderId, ...i });
  const prefix = `reserve:${hash(i.externalKey)}:`;
  if (await reservationReplay(tx, s, prefix, requestHash)) return order;
  requireWarehouseOrder(order);

  const changes = i.lines.map((p) => {
    const line = found(
      order.lines.find(({ id }) => id === p.lineId.toLowerCase()) ?? null,
    );
    if (!physicalLine(line)) fail("SERVICE_RESERVATION_NOT_REQUIRED");
    if (!("expectedReserved" in p)) return planOrderReservation(line, p.quantity);
    if (compareSalesQuantities(line.reserved, p.expectedReserved) !== 0)
      fail(line.setSnapshot ? "SET_RESERVATION_CHANGED" : "RESERVATION_CHANGED");
    return planOrderReservation(line, subtractSalesQuantities(p.quantity, line.reserved));
  });
  await bookOrderReservations(tx, s, order, changes, { prefix, requestHash });
  return orderView(tx, s, orderId);
}

export const deliveryInput = z.strictObject({
  externalKey: key,
  deliveredOn: day,
  lines: positions,
  destination: saleDestination.optional(),
  transport: saleTransportContext.optional(),
  shippingMethodId: z.uuid().toLowerCase().nullable().optional(),
});

type DeliveryInput = z.output<typeof deliveryInput>;

export async function planReservedDeliveryPositions(
  tx: DbTx,
  s: Scope,
  orderId: string,
  i: Pick<DeliveryInput, "lines" | "destination">,
) {
  return planReservedDeliveryOrder(await orderView(tx, s, orderId), i);
}

export function planReservedDeliveryOrder(
  order: Awaited<ReturnType<typeof orderView>>,
  i: Pick<DeliveryInput, "lines" | "destination">,
) {
  requireWarehouseOrder(order);
  const destination = i.destination ?? order.destination;
  assertDocumentShippingDestination(
    order.documentAddresses?.shipping,
    destination,
  );
  const allPositions = freightForDelivery(order, i.lines);
  if (allPositions.length > 100) throw new DomainError("SALES_SHIPPING_LINE_LIMIT", 422);
  const selected = allPositions.map((p) => {
    const line = found(
      order.lines.find(({ id }) => id === p.lineId.toLowerCase()) ?? null,
    );
    const isPhysical = physicalLine(line);
    if (
      compareSalesQuantities(line.performed, 0) > 0 ||
      (line.serviceEligible &&
        (order.destination?.kind === "service" || destination?.kind === "service"))
    )
      fail("SALES_SERVICE_PROOF_REQUIRED");
    if (
      compareSalesQuantities(
        p.quantity,
        isPhysical ? line.reserved : line.outstanding,
      ) > 0
    )
      fail("QUANTITY_NOT_RESERVED");
    return {
      p,
      line,
      isPhysical,
      quantity: p.quantity,
      components: fulfilmentPositions(line, p.quantity),
    };
  });
  return { order, destination, selected };
}

export async function assertDeliveryShippingMethodTax(
  tx: DbTx,
  s: Scope,
  order: Pick<Awaited<ReturnType<typeof orderView>>, "id" | "orderRevision">,
  shippingMethodId: string | null | undefined,
  destination: SaleDestination | undefined,
) {
  if (shippingMethodId === undefined && !destination) return;
  const source = await readOrderSource(tx, s, order.id, order.orderRevision);
  const original = offerSnapshot.parse(source.snapshot);
  if (!original.taxContext?.automatic) return;
  const dispatch = shippingMethodId
    ? await shippingMethodDispatchCountry(tx, s, shippingMethodId)
    : await issuerDispatchCountry(tx, s);
  if (
    dispatch !== original.taxContext.dispatchCountry ||
    (destination && original.destination && destination.kind !== original.destination.kind) ||
    (destination?.kind === "delivery" && destination.country !== original.taxContext.countryCode)
  )
    throw new DomainError("SALES_CROSS_BORDER_DESTINATION_UNVERIFIED", 422);
}

type ReservedDeliveryPlan = Awaited<
  ReturnType<typeof planReservedDeliveryPositions>
>;
type ReservedDeliveryPositions = ReservedDeliveryPlan["selected"];

export async function assertDeliveryDispatch(
  tx: DbTx,
  s: Scope,
  selected: ReservedDeliveryPositions,
  deliveryId: string,
  destination: ReservedDeliveryPlan["destination"],
  transport: DeliveryInput["transport"],
) {
  const items = await regulatoryItems(tx, s, selected);
  if (items.length)
    await assertProductOperation(tx, s, {
      action: "dispatch",
      items,
      destinationCountry: destination?.country ?? null,
      shipment: transport ?? null,
      reference: { kind: "delivery", id: deliveryId },
    });
}

export async function applyDeliveredPositions(
  tx: DbTx,
  s: Scope,
  orderId: string,
  selected: ReservedDeliveryPositions,
  { externalKey, requestHash }: { externalKey: string; requestHash: string },
) {
  await assertPackDelivery(tx, s, orderId);
  for (const { p, line, isPhysical, components } of selected) {
    const movements: string[] = [];
    for (const component of components) {
      const booked = await applyStockDelta(tx, s, {
        itemId: component.itemId,
        ownerLineId: line.id,
        externalKey: `delivery:${externalKey}:${component.key}`,
        requestHash,
        kind: "delivery",
        delta: -component.quantity,
        reservedDelta: -component.quantity,
        reason: orderId,
      });
      movements.push(booked.id);
    }
    if (line.setSnapshot) await enableSetSalesWrites(tx);
    await tx.financeSaleLine.update({
      where: { id: line.id },
      data: {
        reserved: {
          decrement: isPhysical ? salesQuantityDecimal(p.quantity) : 0,
        },
        delivered: { increment: salesQuantityDecimal(p.quantity) },
      },
    });
    if (isPhysical)
      await recordReservationBooking(tx, s, { orderId, lineId: line.id, previous: line.reserved,
        delta: subtractSalesQuantities(0, p.quantity), movements, consumed: true });
  }
}

export async function deliver(
  tx: DbTx,
  s: Scope,
  orderId: string,
  raw: unknown,
  prepared?: { requestHash: string },
) {
  await requireModule(tx, s);
  const i = deliveryInput.parse(raw);
  const requestHash = prepared?.requestHash ?? hash({ orderId, ...i });
  const old = await tx.financeDelivery.findFirst({
    where: { projectId: s.projectId, externalKey: i.externalKey },
  });
  if (old) {
    if (old.requestHash !== requestHash) fail("RETRY_CONFLICT");
    return old;
  }
  const deliveryId = randomUUID();
  const { order, destination, selected } = await planReservedDeliveryPositions(
    tx,
    s,
    orderId,
    i,
  );
  const shippingMethod = await resolveSalesShippingMethod(
    tx, s, i.shippingMethodId, order.deliveryDetails?.shippingMethod,
  );
  await assertDeliveryMatchesPick(tx, s, order, {
    destination,
    shippingMethodId: shippingMethod?.id,
    lines: i.lines,
  });
  await assertDeliveryShippingMethodTax(tx, s, order, shippingMethod?.id ?? i.shippingMethodId, destination ?? undefined);
  await assertOrderAdvanceDelivery(
    tx,
    s,
    order,
    destination,
    selected.every(({ isPhysical, line }) => isPhysical || isAgreementFreight(order, line)),
  );
  await assertDeliveryDispatch(
    tx,
    s,
    selected,
    deliveryId,
    destination,
    i.transport,
  );
  // The assistant completes the order itself. A direct booking must also
  // invalidate stale editors before they reinterpret the remaining quantity.
  if (!prepared) {
    const { count } = await tx.financeSaleOrder.updateMany({
      where: {
        ...offerScope(s),
        id: orderId,
        version: { equals: order.version, lt: 2_147_483_647 },
        status: "open",
      },
      data: { version: { increment: 1 } },
    });
    if (count !== 1) throw new DomainError("ORDER_VERSION_CONFLICT", 409);
  }
  await applyDeliveredPositions(tx, s, orderId, selected, {
    externalKey: i.externalKey,
    requestHash,
  });
  const row = await tx.financeDelivery.create({
    data: {
      ...ids(s),
      ...(shippingMethod && { shippingMethod }),
      id: deliveryId,
      orderId,
      orderRevision: order.orderRevision,
      externalKey: i.externalKey,
      requestHash,
      deliveredOn: new Date(i.deliveredOn),
      ...(destination ? { destination: json(destination) } : {}),
      lines: json(
        selected.map(({ p: { lineId, quantity } }) => ({
          lineId: lineId.toLowerCase(),
          quantity,
        })),
      ),
    },
  });
  await audit(tx, s, "sales.delivered", row.id, { orderId });
  await publishErpWorkflowEvent(tx, s, "delivery_booked", "sales.delivery", row.id, {
    orderId, deliveryId: row.id,
  });
  return row;
}
export type OrderLine = Awaited<ReturnType<typeof orderView>>["lines"][number];

/** Evaluate an open position against its committed unit factor and bundle components. */
export function projectOpenOrderLineAdjustment(
  line: OrderLine,
  adjustment: {
    quantity?: SalesQuantity;
    cancelQuantity?: SalesQuantity;
    unitNet?: string;
  },
) {
  const quantity = adjustment.quantity ?? line.quantity;
  const cancelQuantity = adjustment.cancelQuantity ?? 0;
  const unitNet = adjustment.unitNet ?? line.unitNet;
  const quantityChanged = compareSalesQuantities(quantity, line.quantity) !== 0;
  if (quantityChanged) {
    if (
      compareSalesQuantities(quantity, 0) <= 0 ||
      compareSalesQuantities(quantity, 1_000_000) > 0
    )
      fail("ORDER_CHANGE_QUANTITY_INVALID");
    if (compareSalesQuantities(line.outstanding, 0) <= 0)
      fail("ORDER_CHANGE_LINE_CLOSED");
    fulfilmentPositions(line, quantity);
  }
  if (unitNet !== line.unitNet) {
    if (
      compareSalesQuantities(line.delivered, 0) > 0 ||
      compareSalesQuantities(line.performed, 0) > 0
    )
      fail("ORDER_CHANGE_PRICE_DELIVERED");
    if (compareSalesQuantities(line.outstanding, 0) <= 0)
      fail("ORDER_CHANGE_LINE_CLOSED");
  }
  const remaining = orderOutstanding({
    quantity,
    delivered: line.delivered,
    performed: line.performed,
    canceled: line.canceled,
  });
  if (compareSalesQuantities(remaining, 0) < 0)
    fail("ORDER_CHANGE_QUANTITY_COMMITTED");
  if (
    compareSalesQuantities(cancelQuantity, 0) < 0 ||
    compareSalesQuantities(cancelQuantity, remaining) > 0
  )
    fail("ORDER_CANCELLATION_EXCEEDS_OUTSTANDING");
  if (compareSalesQuantities(cancelQuantity, 0) > 0)
    fulfilmentPositions(line, cancelQuantity);

  const canceled = addSalesQuantities(line.canceled, cancelQuantity);
  const outstanding = subtractSalesQuantities(remaining, cancelQuantity);
  const reduction = subtractSalesQuantities(line.reserved, outstanding);
  const released = compareSalesQuantities(reduction, 0) > 0 ? reduction : 0;
  const reserved = subtractSalesQuantities(line.reserved, released);
  const unitSnapshot =
    quantityChanged &&
    line.unitSnapshot &&
    line.unitSnapshot.baseQuantity !== null
      ? {
          ...line.unitSnapshot,
          baseQuantity: shipmentLineQuantity(line, quantity),
        }
      : line.unitSnapshot;
  return {
    quantity,
    canceled,
    reserved,
    outstanding,
    released,
    unitSnapshot,
    unitNet,
  };
}

export async function applyOpenOrderLineAdjustment(
  tx: DbTx,
  s: Scope,
  orderId: string,
  line: OrderLine,
  projection: ReturnType<typeof projectOpenOrderLineAdjustment>,
  {
    prefix,
    requestHash,
    persistNoop,
  }: {
    prefix: string;
    requestHash: string;
    persistNoop?: "first" | "all";
  },
) {
  if (
    compareSalesQuantities(projection.outstanding, line.outstanding) < 0 ||
    compareSalesQuantities(projection.reserved, line.reserved) < 0
  ) {
    await assertPickedQuantityRetained(tx, s, orderId, [{
      lineId: line.id,
      quantity: projection.reserved,
    }]);
  }
  if (line.setSnapshot) await enableSetSalesWrites(tx);
  const components = fulfilmentPositions(line, projection.released);
  const stockWrites =
    projection.released || persistNoop === "all"
      ? components
      : persistNoop === "first"
        ? components.slice(0, 1)
        : [];
  const movements: ReservationMovement[] = [];
  for (const component of stockWrites) {
    const movement = await applyStockDelta(tx, s, {
      itemId: component.itemId,
      ownerLineId: line.id,
      externalKey: prefix + component.key,
      requestHash,
      kind: "cancellation",
      delta: 0,
      reservedDelta: -component.quantity,
      reason: orderId,
    });
    if (movement.reservedDelta)
      movements.push({ id: movement.id, itemId: movement.itemId, reservedDelta: movement.reservedDelta, lineId: line.id });
  }
  await tx.financeSaleLine.update({
    where: { id: line.id },
    data: {
      ...(compareSalesQuantities(projection.quantity, line.quantity) !== 0 && {
        quantity: salesQuantityDecimal(projection.quantity),
      }),
      ...(projection.unitNet !== line.unitNet && {
        unitNet: projection.unitNet,
      }),
      reserved: salesQuantityDecimal(projection.reserved),
      canceled: salesQuantityDecimal(projection.canceled),
    },
  });
  if (compareSalesQuantities(projection.released, 0) > 0) {
    await assertPickStockRetained(tx, s, orderId, [line.id]);
    await recordReservationBooking(tx, s, { orderId, lineId: line.id, previous: line.reserved,
      delta: subtractSalesQuantities(0, projection.released), movements: movements.map(({ id }) => id) });
  }
  return movements;
}

const cancellationInput = z
  .union([
    z.strictObject({ lineId: z.uuid().optional() }),
    z.strictObject({
      lineId: z.uuid(),
      quantity: wholeQty,
      expectedCanceled: z.int().min(0).max(1_000_000),
      externalKey: key,
    }),
  ])
  .optional();

export async function cancelRemainder(
  tx: DbTx,
  s: Scope,
  orderId: string,
  raw?: unknown,
) {
  await requireModule(tx, s);
  const i = cancellationInput.parse(raw);
  const partial = i && "quantity" in i ? i : null;
  const lineId = i?.lineId?.toLowerCase();
  const order = await orderView(tx, s, orderId);
  if (order.noChargeReplacement) fail("SALES_REPLACEMENT_ORDER_IMMUTABLE");
  const requestHash = hash(partial ? { orderId, ...partial } : { orderId });
  const prefix = partial
    ? `cancel-partial:${hash(partial.externalKey)}:`
    : "cancel:";
  if (partial && (await reservationReplay(tx, s, prefix, requestHash)))
    return order;
  requireWarehouseOrder(order);

  const selected = lineId
    ? [found(order.lines.find(({ id }) => id === lineId) ?? null)]
    : order.lines;
  let pendingLines = order.lines.filter(
    ({ outstanding }) => compareSalesQuantities(outstanding, 0) > 0,
  ).length;
  const movements: ReservationMovement[] = [];
  for (const line of selected) {
    if (partial) {
      if (!line.setSnapshot) fail("SET_CANCELLATION_REQUIRED");
      if (compareSalesQuantities(line.canceled, partial.expectedCanceled) !== 0)
        fail("SET_CANCELLATION_CHANGED");
      if (compareSalesQuantities(partial.quantity, line.outstanding) > 0)
        fail("SET_CANCELLATION_EXCEEDS_OUTSTANDING");
    }
    const canceled = partial?.quantity ?? line.outstanding;
    if (!canceled) continue;
    const projected = projectOpenOrderLineAdjustment(line, {
      cancelQuantity: canceled,
    });
    movements.push(...await applyOpenOrderLineAdjustment(tx, s, orderId, line, projected, {
      prefix,
      requestHash,
      // Preserve the legacy stock-ledger replay marker for an unreserved set.
      persistNoop: partial ? "first" : "all",
    }));
    if (compareSalesQuantities(projected.outstanding, 0) === 0)
      pendingLines -= 1;
    if (partial)
      await audit(tx, s, "sales.bundle.quantity_cancelled", line.id, {
        orderId,
        canceled,
        released: projected.released,
      });
  }
  if (!pendingLines) {
    await tx.financeSaleOrder.update({
      where: { id: orderId },
      data: { status: "closed" },
    });
  }
  await queueReleasedStock(tx, s, orderId, "cancellation", movements);
  return orderView(tx, s, orderId);
}
/** Finance posts monetary rows. The frozen Sales document retains every line. */
function hasBillableAmount(
  line: { amount: string; tax: string },
  currency: string,
) {
  return (
    parseAmount(line.amount, currency) + parseAmount(line.tax, currency) > 0n
  );
}

export async function nextSalesInvoiceNumber(
  tx: DbTx,
  s: Scope,
  issueDate: string,
) {
  const prefix = `INV-${issueDate.slice(0, 4)}-`;
  const count = await tx.financeIssuedInvoice.count({
    where: {
      workspaceId: s.workspaceId,
      projectId: s.projectId,
      number: { startsWith: prefix },
    },
  });
  return prefix + String(count + 1).padStart(6, "0");
}

export async function issueDelivery(
  tx: DbTx,
  s: Scope,
  deliveryId: string,
  raw: unknown,
) {
  await requireModule(tx, s);
  const i = z
    .object({
      issuerReleaseId: z.uuid(),
      issueDate: day,
      dueDate: day.optional(),
      confirmed: z.literal(true),
    })
    .strict()
    .parse(raw);
  if (i.dueDate && i.dueDate < i.issueDate) fail("DUE_DATE_INVALID");
  const tenant = { workspaceId: s.workspaceId, projectId: s.projectId };
  await lockFreightInvoiceOrders(tx, s, [deliveryId]);
  const previous = await tx.financeIssuedInvoice.findFirst({
    where: { ...tenant, deliveryId },
  });
  if (previous) {
    const snap = previous.snapshot as {
      issueDate: string;
      dueDate: string;
      dueDateSource?: "term" | "explicit";
    };
    if (
      previous.issuerReleaseId !== i.issuerReleaseId ||
      snap.issueDate !== i.issueDate ||
      (snap.dueDateSource === "term"
        ? i.dueDate !== undefined
        : snap.dueDate !== i.dueDate)
    )
      fail("RETRY_CONFLICT");
    await publishRepresentativeInvoiceEvent(tx, s, "invoice_issued", previous.id);
    return issuedView(tx, s, previous.id);
  }
  const delivery = found(
    await tx.financeDelivery.findFirst({
      where: { ...tenant, id: deliveryId },
    }),
  );
  if (
    await tx.salesInvoiceAllocation.findFirst({
      where: { ...tenant, deliveryId },
      select: { id: true },
    })
  )
    throw new DomainError("DELIVERY_INVOICE_ALLOCATION_CONFLICT", 409);
  // The legacy issuer has one commercial source. Combined deliveries need
  // explicit invoice allocations before this path can number or post them.
  if (
    await tx.salesDeliverySource.findFirst({
      where: { workspaceId: s.workspaceId, projectId: s.projectId, deliveryId },
      select: { orderId: true },
    })
  )
    fail("CONSOLIDATED_DELIVERY_REQUIRES_INVOICE_ALLOCATION");
  await assertNoLegacyInvoiceAdvance(tx, s, [delivery.orderId]);
  const order = await orderView(tx, s, delivery.orderId);
  if (order.noChargeReplacement) fail("SALES_REPLACEMENT_NOT_INVOICEABLE");
  if (order.immediateSale)
    throw new DomainError("SALES_IMMEDIATE_SALE_INVOICE_REQUIRED", 409);
  const source = await readOrderSource(
    tx,
    s,
    order.id,
    delivery.orderRevision ?? null,
  );
  const company = await companyReference(tx, s, source.companyId);
  const issuer = found(
    await tx.financeIssuerRelease.findFirst({
      where: { projectId: s.projectId, id: i.issuerReleaseId },
    }),
  );
  const original = offerSnapshot.parse(source.snapshot);
  if (original.taxContext)
    throw new DomainError("SALES_MANAGED_TAX_INVOICE_DRAFT_REQUIRED", 409);
  await verifyInvoiceTaxJurisdiction(tx, s, [{
    id: delivery.id,
    destination: saleDestination.safeParse(delivery.destination).data ?? original.destination,
    shippingCountry: original.documentAddresses?.shipping?.countryCode,
    recipientCountry: original.recipient.country,
    shippingPostalCode: original.documentAddresses?.shipping?.postalCode,
    businessType: original.businessType,
    directFulfillment: delivery.directFulfillment,
  }], {
    businessType: original.businessType,
    recipientCountry: original.recipient.country,
    immediateSale: false,
    rawIssuer: issuer.snapshot,
  });
  const term = original.paymentConditions?.term;
  const dueDate =
    i.dueDate ??
    (term
      ? paymentCalendarDeadline(i.issueDate, term.dueDays)
      : fail("DUE_DATE_REQUIRED"));
  if (
    term?.installments &&
    dueDate !== paymentCalendarDeadline(i.issueDate, term.dueDays)
  )
    fail("PAYMENT_INSTALLMENT_DEADLINE_MISMATCH");
  const discountUntil = term?.discount
    ? paymentCalendarDeadline(i.issueDate, term.discount.days)
    : null;
  if (discountUntil && discountUntil > dueDate)
    fail("PAYMENT_DISCOUNT_AFTER_DUE");
  const lines = positions.parse(delivery.lines).map((p) => {
    const l = order.lines.find((l) => l.id === p.lineId.toLowerCase())!;
    const net = salesLineNet(
      original.currency,
      parseAmount(l.unitNet, original.currency),
      p.quantity,
    );
    const unit = storedSalesUnitSnapshot(l);
    const unitSnapshot = unit
      ? {
          ...unit,
          baseQuantity:
            unit.baseQuantity === null
              ? null
              : shipmentLineQuantity(l, p.quantity),
        }
      : undefined;
    const tax = salesLineTax(net, l.taxBasisPoints, original.currency);
    // A prior binary may have converted an offer after a code rollback. Its
    // immutable offer still carries the original document text at this position.
    const originalLine =
      original.lines[source.lineIds?.indexOf(l.id) ?? l.position];
    const articleName = l.articleName ?? originalLine?.articleName;
    const salesDescription = l.articleName
      ? l.salesDescription
      : originalLine?.salesDescription;
    return {
      lineId: l.id,
      description: l.description,
      ...(articleName ? { articleName, salesDescription } : {}),
      quantity: p.quantity,
      ...(unitSnapshot && { unitSnapshot, unitCode: unitSnapshot.unitCode }),
      unitNet: l.unitNet,
      taxBasisPoints: l.taxBasisPoints,
      amount: formatMicros(net, original.currency),
      tax: formatMicros(tax, original.currency),
      categoryId: l.categoryId,
      allocation: [],
    };
  });
  const number = await nextSalesInvoiceNumber(tx, s, i.issueDate);
  const issuedId = randomUUID();
  const bookingInput = {
    kind: "invoice" as const,
    direction: "receivable" as const,
    counterpartyId: company.counterpartyId,
    number,
    currency: original.currency,
    issueDate: i.issueDate,
    dueDate,
    lines: lines
      .filter((line) => hasBillableAmount(line, original.currency))
      .map(
        ({
          lineId,
          quantity,
          unitCode,
          unitSnapshot,
          unitNet,
          taxBasisPoints,
          articleName,
          salesDescription,
          ...l
        }) => l,
      ),
  };
  const total = lines.reduce(
    (a, l) =>
      a +
      parseAmount(l.amount, original.currency) +
      parseAmount(l.tax, original.currency),
    0n,
  );
  const booking =
    bookingInput.lines.length &&
    bookingInput.lines.every((line) => line.categoryId) &&
    (await canPostIssuedDocument(tx, s))
      ? await postIssuedDocument(tx, s, {
          sourceModule: "sales",
          sourceDocumentId: issuedId,
          document: bookingInput,
        })
      : null;
  const installments =
    term?.installments && total > 0n
      ? paymentInstallmentSchedule(
          i.issueDate,
          total,
          CURRENCY_DECIMALS[original.currency],
          term.installments,
        ).map(({ dueOn, amountMicros }) => ({
          dueOn,
          amount: formatMicros(amountMicros, original.currency),
        }))
      : undefined;
  const snapshot = {
    number,
    issuer: issuer.snapshot,
    recipient: original.recipient,
    ...(original.documentAddresses?.billing
      ? { documentAddresses: { billing: original.documentAddresses.billing } }
      : {}),
    businessType: original.businessType,
    currency: original.currency,
    ...(original.contentLanguage
      ? { contentLanguage: original.contentLanguage }
      : {}),
    issueDate: i.issueDate,
    dueDate,
    ...(original.paymentConditions
      ? {
          paymentConditions: original.paymentConditions,
          dueDateSource: i.dueDate ? "explicit" : "term",
          discountUntil,
        }
      : {}),
    deliveredOn: delivery.deliveredOn.toISOString().slice(0, 10),
    ...(source.offer && {
      offerId: source.offer.id,
      offerRevision: source.offer.revision,
    }),
    ...((!source.offer || delivery.orderRevision !== null) && {
      orderId: order.id,
      orderRevision: source.orderRevision,
    }),
    deliveryId,
    lines: lines.map((line) => {
      const articleId = order.lines.find(
        ({ id }) => id === line.lineId,
      )?.articleId;
      return articleId ? { ...line, articleId } : line;
    }),
    total: formatMicros(total, original.currency),
    ...(installments ? { installments } : {}),
  };
  let pdf: Buffer;
  try {
    pdf = invoicePdf(snapshot);
  } catch {
    throw new DomainError("INVOICE_PDF_CHARACTER_UNSUPPORTED", 422);
  }
  const row = await tx.financeIssuedInvoice.create({
    data: {
      ...ids(s),
      id: issuedId,
      deliveryId,
      issuerReleaseId: issuer.id,
      invoiceId: booking?.invoiceId ?? null,
      number,
      snapshot: json(snapshot),
      pdf: Uint8Array.from(pdf),
      sha256: createHash("sha256").update(pdf).digest("hex"),
    },
  });
  await tx.salesInvoiceAllocation.createMany({
    data: snapshot.lines.map((line) => ({
      ...tenant,
      invoiceId: row.id,
      invoiceLineId: line.lineId,
      orderId: order.id,
      orderLineId: line.lineId,
      deliveryId,
      quantity: salesQuantityDecimal(line.quantity),
      unitCode: line.unitCode ?? null,
      orderRevision: delivery.orderRevision,
      amount: line.amount,
      tax: line.tax,
    })),
  });
  await audit(tx, s, "sales.invoice.issued", row.id, {
    deliveryId,
    invoiceId: booking?.invoiceId ?? null,
    issuerReleaseId: issuer.id,
  });
  await publishRepresentativeInvoiceEvent(tx, s, "invoice_issued", row.id);
  return issuedView(tx, s, row.id);
}
export async function issuedView(tx: DbTx, s: Scope, id: string) {
  await requireModule(tx, s);
  const row = found(
    await tx.financeIssuedInvoice.findFirst({
      where: { projectId: s.projectId, id },
    }),
  );
  const { pdf, ...view } = row;
  const snapshot = row.snapshot as { total?: string; currency?: string };
  const noReceivable =
    typeof snapshot?.total === "string" &&
    typeof snapshot.currency === "string" &&
    parseAmount(snapshot.total, snapshot.currency) === 0n;
  return {
    ...view,
    finance:
      row.invoiceId && (await canPostIssuedDocument(tx, s))
        ? await invoiceDetail(tx, s, row.invoiceId)
        : null,
    accountingStatus: row.invoiceId
      ? "posted"
      : noReceivable
        ? "not_required"
        : "pending",
  };
}
export async function readSalesInventory<T>(
  tx: DbTx,
  s: Scope,
  read: () => Promise<T>,
  empty: T,
) {
  await requireModule(tx, s);
  try {
    return { ...(await read()), availability: "ready" as const };
  } catch (error) {
    if (
      !(error instanceof DomainError) ||
      (![403, 404].includes(error.status) &&
        error.code !== "MODULE_DEPENDENCY_DISABLED")
    )
      throw error;
    return {
      ...empty,
      availability:
        error.status === 403 || error.code === "MODULE_NOT_AVAILABLE"
          ? ("forbidden" as const)
          : ("unavailable" as const),
    };
  }
}

export function offerLineCatalog(tx: DbTx, s: Scope) {
  return readSalesInventory(tx, s, () => salesOfferCatalog(tx, s), {
    items: [],
    stockArticles: [],
    nonstockArticles: [],
    setArticles: [],
  });
}

export async function salesOverview(tx: DbTx, s: Scope) {
  const catalog = await offerLineCatalog(tx, s);
  return { ...catalog, ...(await salesOverviewDocuments(tx, s)) };
}

export async function salesOverviewDocuments(tx: DbTx, s: Scope) {
  const where = offerScope(s);
  const offers = await tx.financeSaleOffer.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: 100,
    omit: omittedOfferFields,
  });
  const latest = await tx.financeSaleOffer.groupBy({
    by: ["externalKey"],
    where: {
      ...where,
      externalKey: {
        in: [...new Set(offers.map(({ externalKey }) => externalKey))],
      },
    },
    _max: { revision: true },
  });
  const revisions = new Map(
    latest.map(({ externalKey, _max }) => [externalKey, _max.revision]),
  );
  const asOf = new Date();
  return {
    contentLanguages: await offerContentLanguages(tx, s),
    offers: offers.map((offer) => {
      const current = revisions.get(offer.externalKey) === offer.revision;
      return {
        ...offer,
        status: offerLifecycleStatus(offer, !current, asOf),
        isCurrentRevision: current,
      };
    }),
    orders: await Promise.all(
      (
        await tx.financeSaleOrder.findMany({
          where: { ...where, status: { not: "draft" } },
          select: { id: true },
          take: 100,
        })
      ).map(({ id }) => orderView(tx, s, id)),
    ),
    drafts: [],
    issuers: await tx.financeIssuerRelease.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
  };
}

/** Resolve only authorized, immutable source identities for a new handoff.
 * A posted historical document is replayed earlier without resolving it again. */
async function invoiceCounterparty(tx: DbTx, s: Scope, invoiceId: string) {
  const tenant = { workspaceId: s.workspaceId, projectId: s.projectId };
  const [finding, sources] = await Promise.all([
    tx.salesInvoiceSourceFinding.findFirst({
      where: { ...tenant, invoiceId },
      select: { invoiceId: true },
    }),
    tx.salesInvoiceAllocation.findMany({
      where: { ...tenant, invoiceId },
      select: { orderId: true, orderRevision: true },
      distinct: ["orderId", "orderRevision"],
    }),
  ]);
  if (finding || !sources.length)
    throw new DomainError("INVOICE_SOURCE_UNVERIFIED", 409);
  await assertNoLegacyInvoiceAdvance(tx, s, sources.map(({ orderId }) => orderId));

  const companies = new Set(
    await Promise.all(
      sources.map(
        async ({ orderId, orderRevision }) =>
          (await readOrderSource(tx, s, orderId, orderRevision)).companyId,
      ),
    ),
  );
  const counterparties = new Set(
    await Promise.all(
      [...companies].map(
        async (companyId) =>
          (await companyReference(tx, s, companyId)).counterpartyId,
      ),
    ),
  );
  if (counterparties.size !== 1)
    throw new DomainError("INVOICE_SOURCE_COUNTERPARTY_CONFLICT", 409);
  return [...counterparties][0]!;
}

export async function handoffIssuedInvoice(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  await requireModule(tx, s);
  const input = z
    .object({ categories: z.record(z.string(), z.uuid()).default({}) })
    .strict()
    .parse(raw);
  const tenant = { workspaceId: s.workspaceId, projectId: s.projectId };
  const row = found(
    await tx.financeIssuedInvoice.findFirst({ where: { ...tenant, id } }),
  );
  if (row.invoiceId) return issuedView(tx, s, id);
  const counterpartyId = await invoiceCounterparty(tx, s, id);
  const snapshot = row.snapshot as {
    currency: string;
    issueDate: string;
    dueDate: string;
    lines: Array<{
      positionId?: string;
      lineId?: string;
      description: string;
      amount: string;
      tax: string;
      categoryId: string | null;
    }>;
  };
  const document = {
    kind: "invoice",
    direction: "receivable",
    counterpartyId,
    number: row.number,
    currency: snapshot.currency,
    issueDate: snapshot.issueDate,
    dueDate: snapshot.dueDate,
    lines: snapshot.lines
      .filter((line) => hasBillableAmount(line, snapshot.currency))
      .map((l) => ({
        description: l.description,
        amount: l.amount,
        tax: l.tax,
        categoryId:
          l.categoryId ?? input.categories[l.positionId ?? l.lineId ?? ""],
        allocation: [],
      })),
  };
  if (!document.lines.length)
    throw new DomainError("FINANCE_AMOUNT_INVALID", 422);
  const result = await postIssuedDocument(tx, s, {
    sourceModule: "sales",
    sourceDocumentId: row.id,
    document,
  });
  await tx.financeIssuedInvoice.update({
    where: { id: row.id },
    data: { invoiceId: result.invoiceId },
  });
  return issuedView(tx, s, id);
}
