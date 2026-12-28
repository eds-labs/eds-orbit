import { ZodError } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  compareSalesQuantities,
  salesQuantityDecimal,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { orderReviewId } from "../../../../../packages/schemas/src/sales-order-review.ts";
import type { CommerceSalesOrderImport, CommerceSalesOrderReviewInput } from "../../../../../packages/schemas/src/sales-commerce-order-import.ts";
import type {
  OrderReviewAssessment,
  OrderReviewPaymentEvidence,
  OrderReviewPolicy,
  OrderReviewReason,
} from "../../../../../packages/schemas/src/sales-order-review.ts";
import { authorize, can } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../shared.ts";
import { formatMicros, parseAmount } from "../finance/contract.ts";
import { assessProductOperation } from "../inventory/contract.ts";
import { selectOfferPaymentConditions } from "./customer-conditions.ts";
import { automaticDocumentTaxContext, resolveDocumentTaxes } from "./document-tax.ts";
import { requireModule } from "./gate.ts";
import { salesLineAmounts } from "./line-amounts.ts";
import { regulatoryItems } from "./operations-context.ts";
import { orderReviewHoldReasons } from "./order-review-access.ts";
import { PRICING_APPROVE, READ } from "./permissions.ts";
import { quoteSalePrices, type SalePriceInput } from "./price-quote.ts";
import {
  planAvailableOrderReservations,
  prepareReviewedRelease,
} from "./release-order.ts";
import { shippingHeaderPrerequisites } from "./shipping-readiness.ts";

type Release = Awaited<ReturnType<typeof prepareReviewedRelease>>;
type Assessment = OrderReviewAssessment & { stockItemIds?: string[] };
type Options = {
  commerceImport?: CommerceSalesOrderImport;
  importedTotals?: CommerceSalesOrderReviewInput["totals"];
  handoff?: CommerceSalesOrderReviewInput["handoff"];
  enforceImportedPriceApproval?: boolean;
  releasedChannelPrices?: CommerceSalesOrderReviewInput["releasedChannelPrices"];
};

function sameAmount(expected: string, actual: string, currency: string) {
  const clean = (amount: string) => amount.includes(".")
    ? amount.replace(/0+$/u, "").replace(/\.$/u, "")
    : amount;
  try {
    return parseAmount(clean(expected), currency) === parseAmount(clean(actual), currency);
  } catch (error) {
    if (error instanceof DomainError && error.status === 422) return false;
    throw error;
  }
}

function hardFailure(error: unknown, fallback: string): OrderReviewReason {
  if (error instanceof DomainError && [403, 404, 409, 422].includes(error.status))
    return { code: error.code, level: "hard" };
  if (error instanceof ZodError) return { code: fallback, level: "hard" };
  throw error;
}

async function reasonsFrom(check: () => Promise<OrderReviewReason[]>, fallback: string) {
  try {
    return await check();
  } catch (error) {
    return [hardFailure(error, fallback)];
  }
}

async function paymentReasons(
  tx: DbTx,
  s: Scope,
  release: Release,
  policy: OrderReviewPolicy,
  evidence: OrderReviewPaymentEvidence | undefined,
  imported: boolean,
): Promise<OrderReviewReason[]> {
  const { currency, paymentConditions } = release.snapshot;
  const method = paymentConditions?.method;
  // A local advance request is created by release. Fulfillment still uses the
  // native order-bound Finance balance and can only proceed once it is covered.
  if (release.processProfile?.kind === "prepayment") {
    return imported
      ? [{ code: "ORDER_REVIEW_IMPORTED_ADVANCE_PROFILE", level: "hard" }]
      : [{ code: "ORDER_REVIEW_FINANCE_ADVANCE_PENDING", level: "informational" }];
  }
  if (!method) return [{ code: "ORDER_REVIEW_PAYMENT_METHOD_REQUIRED", level: "hard" }];
  await selectOfferPaymentConditions(tx, s, { methodId: method.id });
  if (evidence?.state === "refunded" || evidence?.state === "disputed")
    return [{ code: "ORDER_REVIEW_PAYMENT_REVERSED", level: "hard" }];
  const mapped = policy.payments.find(({ methodId }) => methodId === method.id);
  if (evidence?.state === "paid") {
    if (evidence.currency !== currency || new Date(evidence.verifiedAt).getTime() > Date.now())
      return [{ code: "ORDER_REVIEW_PAYMENT_MISMATCH", level: "hard" }];
    if (!sameAmount(release.amounts.totals.gross, evidence.amount, currency))
      return [{
        code: "ORDER_REVIEW_PAYMENT_MISMATCH", level: "hard",
        amounts: {
          field: "payment", currency,
          expected: release.amounts.totals.gross, actual: evidence.amount,
        },
      }];
  }
  if (mapped?.kind === "invoice" || mapped?.kind === "cod") return [];
  if (!mapped && !imported)
    return [{ code: "ORDER_REVIEW_PAYMENT_METHOD_UNCONFIGURED", level: "review" }];
  if (evidence?.state !== "paid")
    return [{ code: "ORDER_REVIEW_PAYMENT_REQUIRED", level: "waiting" }];
  return mapped
    ? []
    : [{ code: "ORDER_REVIEW_PAYMENT_METHOD_UNCONFIGURED", level: "review" }];
}

async function importedTaxReasons(tx: DbTx, s: Scope, release: Release): Promise<OrderReviewReason[]> {
  const { snapshot, draftLines } = release;
  if (snapshot.taxContext?.automatic &&
      draftLines.every(({ taxEvidence }) => taxEvidence?.status === "resolved")) return [];

  // An uploaded tax percentage is not independent tax evidence. Classify the
  // actual warehouse route and value the same catalog lines through Sales.
  try {
    const taxContext = await automaticDocumentTaxContext(
      tx, s, snapshot.destination, snapshot.businessType,
      snapshot.deliveryDetails?.shippingMethod?.id,
    );
    const verified = await resolveDocumentTaxes(tx, s, {
      taxContext,
      partnerId: snapshot.partnerId,
      businessType: snapshot.businessType,
      destination: snapshot.destination,
    }, draftLines);
    return verified.flatMap((line, index): OrderReviewReason[] => {
      if (line.taxEvidence?.status !== "resolved")
        return [{ code: "ORDER_REVIEW_TAX_UNVERIFIED", level: "review", lineId: line.id }];
      if (line.taxBasisPoints !== draftLines[index]!.taxBasisPoints)
        return [{ code: "SALES_TAX_REVIEW_REQUIRED", level: "hard", lineId: line.id }];
      return [];
    });
  } catch (error) {
    if (error instanceof DomainError && [403, 404, 409, 422].includes(error.status))
      return [{ code: "ORDER_REVIEW_TAX_UNVERIFIED", level: "review" }];
    throw error;
  }
}

async function importedPriceReasons(
  tx: DbTx,
  s: Scope,
  release: Release,
  imported: CommerceSalesOrderImport,
  reportedTotals: Options["importedTotals"],
  enforceImportedPriceApproval = false,
): Promise<OrderReviewReason[]> {
  const { snapshot, quantityLines, amounts } = release;
  if (imported.draft.currency !== snapshot.currency)
    return [{ code: "ORDER_REVIEW_PRICE_CURRENCY_MISMATCH", level: "hard" }];
  const reasons: OrderReviewReason[] = [];
  if (!reportedTotals) {
    reasons.push({ code: "ORDER_REVIEW_IMPORT_TOTALS_REQUIRED", level: "review" });
  } else if (reportedTotals.currency !== snapshot.currency) {
    reasons.push({ code: "ORDER_REVIEW_PRICE_CURRENCY_MISMATCH", level: "hard" });
  } else {
    const expectedTotals = { ...amounts.totals, shippingGross: amounts.shipping?.gross ?? "0" };
    for (const field of ["net", "tax", "gross", "shippingGross"] as const) {
      const expected = expectedTotals[field];
      const actual = reportedTotals[field];
      if (actual === undefined) {
        if (amounts.shipping) reasons.push({ code: "ORDER_REVIEW_IMPORT_FREIGHT_REQUIRED", level: "review" });
      } else if (!sameAmount(expected, actual, snapshot.currency)) {
        reasons.push({
          code: "ORDER_REVIEW_IMPORT_TOTALS_MISMATCH",
          level: "review",
          amounts: { field, currency: snapshot.currency, expected, actual },
        });
      }
    }
  }
  const original = new Map(imported.draft.lines.map((line) => [line.id.toLowerCase(), line]));
  const on = new Date().toISOString().slice(0, 10);
  const candidates: {
    index: number;
    lineId: string;
    source: CommerceSalesOrderImport["draft"]["lines"][number];
    quote: SalePriceInput;
  }[] = [];

  for (const [index, line] of quantityLines.entries()) {
    // Native Sales appends a separately computed shipping line.
    const source = original.get(line.sourceDraftLineId.toLowerCase());
    if (!source) {
      if (line.itemId || line.articleId || line.setVersionId)
        reasons.push({ code: "ORDER_REVIEW_IMPORT_LINES_CHANGED", level: "review", lineId: line.sourceDraftLineId });
      continue;
    }
    original.delete(line.sourceDraftLineId.toLowerCase());
    const articleId = source.articleId ?? undefined;
    const itemId = source.itemId ?? undefined;
    if (!articleId && !itemId) {
      reasons.push({ code: "ARTICLE_UNMAPPED", level: "hard", lineId: source.id });
      continue;
    }
    const current = release.draftLines[index]!;
    if (compareSalesQuantities(source.quantity, line.quantity) !== 0 ||
        source.itemId?.toLowerCase() !== current.itemId?.toLowerCase() ||
        source.articleId?.toLowerCase() !== current.articleId?.toLowerCase()) {
      reasons.push({ code: "ORDER_REVIEW_IMPORT_LINES_CHANGED", level: "review", lineId: source.id });
    }
    if (source.taxBasisPoints !== line.taxBasisPoints)
      reasons.push({ code: "ORDER_REVIEW_IMPORT_TAX_MISMATCH", level: "review", lineId: source.id });
    candidates.push({
      index,
      lineId: source.id,
      source,
      quote: {
        articleId,
        itemId,
        partnerId: snapshot.partnerId,
        channelId: imported.source.channelId,
        unit: line.unitSnapshot.unitCode,
        quantity: salesQuantityDecimal(source.quantity),
        currency: snapshot.currency,
        on,
      },
    });
  }
  if (original.size) reasons.push({ code: "ORDER_REVIEW_IMPORT_LINES_CHANGED", level: "review" });

  for (let start = 0; start < candidates.length; start += 50) {
    const group = candidates.slice(start, start + 50);
    const quotes = await quoteSalePrices(tx, s, group.map(({ quote }) => quote));
    for (const [indexInBatch, { index, lineId, source }] of group.entries()) {
      const quote = quotes[indexInBatch]!;
      if (quote.status !== "resolved") {
        reasons.push({ code: "ORDER_REVIEW_PRICE_UNAVAILABLE", level: "review", lineId });
        if (enforceImportedPriceApproval && quote.managed && !can(s, PRICING_APPROVE))
          reasons.push({ code: "ORDER_PRICE_OVERRIDE_FORBIDDEN", level: "hard", lineId });
        continue;
      }
      const reported = salesLineAmounts(snapshot.currency, source);
      const current = amounts.lines[index]!.effectiveUnitNet;
      const submitted = formatMicros(reported.effectiveUnit, snapshot.currency);
      const actual = sameAmount(quote.unitNet, submitted, snapshot.currency) ? current : submitted;
      if (!sameAmount(quote.unitNet, actual, snapshot.currency)) {
        if (enforceImportedPriceApproval && quote.managed && !can(s, PRICING_APPROVE))
          reasons.push({ code: "ORDER_PRICE_OVERRIDE_FORBIDDEN", level: "hard", lineId });
        reasons.push({
          code: "ORDER_REVIEW_PRICE_MISMATCH", level: "review", lineId,
          amounts: { field: "unitNet", currency: snapshot.currency, expected: quote.unitNet, actual },
        });
      }
    }
  }
  return reasons;
}

/** Read-only even for discounts and regulated goods. The owning writer evaluates
 * again under the project lock and consumes any approvals through native release. */
export async function evaluateOrderReview(
  tx: DbTx,
  s: Scope,
  orderId: string,
  policy: OrderReviewPolicy,
  evidence?: OrderReviewPaymentEvidence,
  options?: Options,
): Promise<Assessment> {
  await requireModule(tx, s);
  authorize(s, READ);
  const result: Assessment = {
    reasons: [],
    partialDeliveryAllowed: policy.partialDelivery,
    readyAfterRelease: false,
  };
  if (options?.commerceImport?.destinationKind === "pickup") {
    result.reasons.push({ code: "ORDER_REVIEW_INELIGIBLE", level: "hard" });
    return result;
  }
  const preliminary = await reasonsFrom(async () => {
    const row = await tx.financeSaleOrder.findFirst({
      where: { workspaceId: s.workspaceId, projectId: s.projectId, id: orderId },
      select: { draftSnapshot: true, status: true, version: true, directFulfillment: true, immediateSale: true, noChargeReplacement: true },
    });
    if (!row) return [{ code: "NOT_FOUND", level: "hard" }];
    result.expectedVersion = row.version;
    if (row.status !== "draft" || row.directFulfillment || row.immediateSale || row.noChargeReplacement)
      return [{ code: "ORDER_REVIEW_INELIGIBLE", level: "hard" }];
    const customerId = orderReviewId.safeParse(
      (row.draftSnapshot as { customerId?: unknown } | null)?.customerId,
    );
    return customerId.success
      ? orderReviewHoldReasons(tx, s, { orderId, customerId: customerId.data })
      : [{ code: "SALES_ORDER_DRAFT_INVALID", level: "hard" }];
  }, "SALES_ORDER_DRAFT_INVALID");
  result.reasons.push(...preliminary);
  if (preliminary.length) return result;

  const release = await prepareReviewedRelease(tx, s, orderId, options?.handoff).catch((error: unknown) => {
    result.reasons.push(hardFailure(error, "SALES_ORDER_DRAFT_INVALID"));
    return undefined;
  });
  if (!release) return result;
  result.approvalHash = release.approvalHash;
  result.expectedVersion = release.expectedVersion;

  if (release.discountApproval && release.discountApproval.status !== "approved")
    result.reasons.push({ code: "SALES_DISCOUNT_APPROVAL_REQUIRED", level: "hard" });
  if (release.regulatoryDecision !== "allowed")
    result.reasons.push({
      code: release.regulatoryDecision === "blocked" ? "PRODUCT_OPERATION_BLOCKED" : "PRODUCT_OPERATION_INCOMPLETE",
      level: "hard",
    });

  const { snapshot, quantityLines } = release;
  const delivery = await shippingHeaderPrerequisites(
    tx, s,
    { documentAddresses: snapshot.documentAddresses, destination: snapshot.destination },
    snapshot.deliveryDetails?.shippingMethod?.id,
  );
  result.reasons.push(...delivery.reasons.map((code): OrderReviewReason => ({ code, level: "hard" })));

  const imported = options?.commerceImport;
  result.reasons.push(...await reasonsFrom(
    () => paymentReasons(tx, s, release, policy, evidence, Boolean(imported)),
    "ORDER_REVIEW_PAYMENT_MISMATCH",
  ));
  if (imported) {
    for (const price of options?.releasedChannelPrices ?? []) {
      if (price.expectedUnitNet === null) {
        result.reasons.push({ code: "COMMERCE_ORDER_CHANNEL_PRICE_UNAVAILABLE", level: "review", lineId: price.lineId });
      } else if (!sameAmount(price.expectedUnitNet, price.reportedUnitNet, price.currency)) {
        result.reasons.push({
          code: "COMMERCE_ORDER_CHANNEL_PRICE_MISMATCH", level: "review", lineId: price.lineId,
          amounts: { field: "unitNet", currency: price.currency, expected: price.expectedUnitNet, actual: price.reportedUnitNet },
        });
      }
    }
    if (delivery.method) result.reasons.push(...await importedTaxReasons(tx, s, release));
    result.reasons.push(...await reasonsFrom(
      () => importedPriceReasons(tx, s, release, imported, options?.importedTotals, options?.enforceImportedPriceApproval),
      "ORDER_REVIEW_PRICE_UNAVAILABLE",
    ));
  }

  let fullyAvailable = false;
  let partiallyAvailable = false;
  if (release.handoffProof) {
    fullyAvailable = true;
    partiallyAvailable = true;
    result.stockItemIds = [...new Set(release.handoffProof.lines.flatMap(line =>
      line.receipts.flatMap(receipt => receipt.slices.map(slice => slice.itemId))))];
    result.reasons.push(...await reasonsFrom(async () => {
      const items = await regulatoryItems(tx, s, quantityLines.filter(line => line.itemId || line.setVersionId)
        .map(line => ({ line: { ...line, id: line.sourceDraftLineId }, quantity: line.quantity })));
      if (!items.length) return [];
      const operation = await assessProductOperation(tx, s, {
        action: "reserve", items, destinationCountry: snapshot.destination.country,
        reference: { kind: "order", id: orderId },
      });
      return operation.decision === "allowed" ? [] : [{
        code: operation.decision === "blocked" ? "PRODUCT_OPERATION_BLOCKED" : "PRODUCT_OPERATION_INCOMPLETE", level: "hard",
      }];
    }, "ORDER_REVIEW_STOCK_UNAVAILABLE"));
  } else result.reasons.push(...await reasonsFrom(async () => {
    const plan = await planAvailableOrderReservations(tx, s, quantityLines.map((line) => ({
      ...line,
      id: line.sourceDraftLineId,
      outstanding: line.quantity,
      reserved: 0,
    })));
    result.stockItemIds = plan.positionIds;
    if (!plan.physical.length) return [{ code: "ORDER_REVIEW_PHYSICAL_ORDER_REQUIRED", level: "hard" }];
    fullyAvailable = plan.physical.length === plan.changes.length &&
      plan.changes.every(({ line, delta }) => compareSalesQuantities(line.outstanding, delta) === 0);
    partiallyAvailable = plan.changes.length > 0;
    const items = await regulatoryItems(tx, s, plan.changes.map(({ line, delta }) => ({ line, quantity: delta })));
    if (items.length) {
      const assessment = await assessProductOperation(tx, s, {
        action: "reserve",
        items,
        destinationCountry: snapshot.destination.country,
        reference: { kind: "order", id: orderId },
      });
      if (assessment.decision !== "allowed") return [{
        code: assessment.decision === "blocked" ? "PRODUCT_OPERATION_BLOCKED" : "PRODUCT_OPERATION_INCOMPLETE",
        level: "hard",
      }];
    }
    return fullyAvailable
      ? []
      : [{ code: "ORDER_REVIEW_STOCK_SHORT", level: policy.stock === "full" ? "review" : "informational" }];
  }, "ORDER_REVIEW_STOCK_UNAVAILABLE"));
  result.readyAfterRelease =
    (fullyAvailable || (policy.partialDelivery && partiallyAvailable)) &&
    release.processProfile?.kind !== "prepayment" &&
    result.reasons.every(({ level }) => level === "informational");
  return result;
}
