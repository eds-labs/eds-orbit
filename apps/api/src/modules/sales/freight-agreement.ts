import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  addSalesQuantities,
  salesQuantityDecimal,
  type SalesQuantity,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import { shippingQuoteContext } from "../../../../../packages/schemas/src/logistics-shipping-profiles.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { SalesOrderDraftSnapshot } from "../../../../../packages/schemas/src/sales-order-draft.ts";
import type {
  SalesShippingAgreement,
  ShippingAgreementTerms,
} from "../../../../../packages/schemas/src/sales-shipping-agreement.ts";
import type { SalesFreightPrice } from "../../../../../packages/schemas/src/sales-shipping-tax.ts";
import type { SalesLineTaxEvidence } from "../../../../../packages/schemas/src/sales-tax.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { DomainError, hash } from "../../shared.ts";
import { formatMicros, parseAmount } from "../finance/contract.ts";
import {
  assertOfferReferences,
  shipmentArticleLogistics,
} from "../inventory/contract.ts";
import { salesLineAmounts } from "./line-amounts.ts";
import { PRICING_APPROVE } from "./permissions.ts";
import { allocateShippingTax } from "./shipping-tax.ts";

type GoodsLine = Pick<
  SalesOrderDraftSnapshot["lines"][number],
  | "id"
  | "itemId"
  | "articleId"
  | "quantity"
  | "unit"
  | "unitCode"
  | "unitSnapshot"
  | "unitNet"
  | "discountBasisPoints"
  | "taxBasisPoints"
  | "taxEvidence"
>;

export type ImportedFreight = {
  source: "external";
  channelId: string;
  price: SalesFreightPrice;
  reportedTax: string;
  reportedNet: string;
  reason: string;
};

function scoped({ workspaceId, projectId }: Scope) {
  return { workspaceId, projectId };
}

export function assertSalesFreightChangesEnabled() {
  if (loadConfig().ORBIT_SALES_FREIGHT_CHANGES_PAUSED === "true")
    throw new DomainError("SALES_SHIPPING_CHANGES_PAUSED", 409);
}

export function assertFreightOverrideAccess(
  scope: Scope,
  terms?: ShippingAgreementTerms | null,
  previous?: ShippingAgreementTerms | null,
) {
  if (
    terms?.manualPrice &&
    hash(terms.manualPrice) !== hash(previous?.manualPrice ?? null)
  )
    authorize(scope, PRICING_APPROVE, "ORDER_PRICE_OVERRIDE_FORBIDDEN");
}

export async function usesShippingProfile(
  tx: DbTx,
  scope: Scope,
  methodId?: string | null,
) {
  return (
    methodId &&
    (await tx.logisticsShippingProfileBinding.findFirst({
      where: {
        ...scoped(scope),
        methodId,
        purpose: "customer",
        channelId: null,
      },
      select: { id: true },
    }))
  );
}

export async function prepareShippingAgreement(
  tx: DbTx,
  scope: Scope,
  input: {
    methodId?: string | null | undefined;
    country?: string | null | undefined;
    postalCode?: string | null | undefined;
    currency: SalesOrderDraftSnapshot["currency"];
    customerId?: string | null | undefined;
    partnerId?: string | null | undefined;
    lines: readonly GoodsLine[];
    terms?: ShippingAgreementTerms | null | undefined;
    external?: ImportedFreight | undefined;
    at?: Date | undefined;
  },
): Promise<SalesShippingAgreement | undefined> {
  const { methodId, currency, customerId, terms, external } = input;
  if (!methodId) {
    if (terms?.manualPrice || terms?.packageCount || external)
      throw new DomainError("SHIPPING_METHOD_REQUIRED", 422);
    return;
  }
  const tenant = scoped(scope);
  const channelId = external?.channelId ?? null;
  const override = external?.price ?? terms?.manualPrice;
  // A settings-only activation must leave methods with the legacy commercial
  // calculation on that path.
  const bindings = override
    ? null
    : await usesShippingProfile(tx, scope, methodId);
  if (!override && !bindings) return;

  const method = await tx.logisticsShippingMethod.findFirst({
    where: { ...tenant, id: methodId, active: true },
    select: { type: true, version: true },
  });
  if (!method) throw new DomainError("SHIPPING_METHOD_UNAVAILABLE", 409);
  const at = input.at ?? new Date();
  const referenced = input.lines.filter(
    ({ articleId, itemId }) => articleId || itemId,
  );
  const classes = await assertOfferReferences(
    tx,
    scope,
    referenced.map(({ itemId, articleId }) =>
      itemId ? { itemId } : { articleId: articleId! },
    ),
    "accept",
  );
  const physical = referenced.filter(
    (_, position) =>
      classes[position] === "stock" || classes[position] === "bundle",
  );
  const stockIds = physical.flatMap(({ itemId }) => (itemId ? [itemId] : []));
  const stock = await tx.financeStockItem.findMany({
    where: { ...tenant, id: { in: stockIds } },
    select: { id: true, articleId: true },
  });
  const byPosition = new Map(stock.map(({ id, articleId }) => [id, articleId]));
  const articleIds = [
    ...new Set(
      physical.flatMap(({ articleId, itemId }) => {
        const id = articleId ?? (itemId && byPosition.get(itemId));
        return id ? [id] : [];
      }),
    ),
  ];
  const profiles = await shipmentArticleLogistics(tx, scope, articleIds);
  const customer =
    (customerId || input.partnerId) &&
    (await tx.salesCustomerProfile.findFirst({
      where: {
        ...tenant,
        ...(customerId ? { id: customerId } : { partnerId: input.partnerId! }),
      },
      select: { id: true, groupId: true },
    }));
  const merchandise = physical.map((line) => ({
    ...salesLineAmounts(currency, line),
    lineId: line.id,
    evidence: line.taxEvidence,
  }));
  function sum(field: "net" | "gross") {
    return formatMicros(
      merchandise.reduce((amount, row) => amount + row[field], 0n),
      currency,
    );
  }

  const units = new Map<string, SalesQuantity>();
  let totalWeight: number | null = 0;
  for (const {
    articleId,
    itemId,
    unitCode,
    unit,
    quantity,
    unitSnapshot,
  } of physical) {
    const code = unitCode ?? unit;
    units.set(code, addSalesQuantities(units.get(code) ?? 0, quantity));
    const id = articleId ?? (itemId && byPosition.get(itemId));
    const weight = id ? profiles.get(id)?.shippingWeightGrams : null;
    // The trade item's base quantity is the confirmed Inventory conversion.
    const count = unitSnapshot?.baseQuantity ?? null;
    totalWeight =
      totalWeight !== null && weight && count !== null
        ? totalWeight + weight * count
        : null;
  }
  const only =
    physical.length === 1 &&
    physical[0]!.quantity === 1 &&
    articleIds.length === 1
      ? profiles.get(articleIds[0]!)
      : undefined;
  const classIds = [
    ...new Set(
      [...profiles.values()].flatMap(({ shippingClassId }) =>
        shippingClassId ? [shippingClassId] : [],
      ),
    ),
  ];
  const hazardous =
    classIds.length > 0 &&
    Boolean(
      await tx.logisticsShippingClass.findFirst({
        where: { ...tenant, id: { in: classIds }, kind: "dangerous" },
        select: { id: true },
      }),
    );
  const packageCount = terms?.packageCount ?? null;
  const safety =
    !input.country || hazardous || !physical.length ? "incomplete" : "allowed";
  const [soleUnit] = units;
  const { quoteConfiguredShippingMethod } =
    await import("../logistics/contract.ts");
  const context = shippingQuoteContext.parse({
    currency,
    country: input.country ?? null,
    postalCode: input.postalCode ?? null,
    customerId: customer ? customer.id : null,
    customerGroupIds: customer
      ? customer.groupId
        ? [customer.groupId]
        : []
      : null,
    shippingClassIds: classIds,
    hazardous,
    articleCount: articleIds.length || null,
    weightGrams:
      totalWeight && Number.isSafeInteger(totalWeight) ? totalWeight : null,
    lengthMm: only?.lengthMm ?? null,
    widthMm: only?.widthMm ?? null,
    heightMm: only?.heightMm ?? null,
    orderValue: { net: sum("net"), gross: sum("gross"), currency },
    packages: packageCount
      ? { status: "confirmed", count: packageCount }
      : null,
    quantity:
      units.size === 1 && soleUnit && typeof soleUnit[1] === "number"
        ? { amount: soleUnit[1], unitCode: soleUnit[0] }
        : null,
    units: [...units].map(([unitCode, quantity]) => ({
      unitCode,
      quantity: salesQuantityDecimal(quantity),
    })),
  });
  const quote = await quoteConfiguredShippingMethod(
    tx,
    scope,
    {
      methodId,
      baseAmount: null,
      baseCurrency: null,
      safety,
    },
    context,
    "customer",
    channelId,
    at,
  );
  const selected: SalesFreightPrice | null = override
    ? override.currency === currency
      ? {
          amount: override.amount,
          currency: override.currency,
          basis: override.basis,
        }
      : null
    : quote?.status === "priced" && quote.total !== null
      ? {
          amount: quote.total,
          basis: quote.basis,
          currency,
        }
      : null;
  const zeroPrice = selected && parseAmount(selected.amount, currency) === 0n;
  const blocked =
    (!zeroPrice && (method.type === "pickup" || safety !== "allowed")) ||
    quote?.status === "excluded";
  const tax =
    selected && !blocked ? allocateShippingTax(selected, merchandise) : null;
  const actualTax =
    tax?.status === "resolved"
      ? tax.groups.reduce(
          (value, { tax }) => value + parseAmount(tax, currency),
          0n,
        )
      : null;
  const externalMismatch =
    external &&
    (external.price.currency !== currency ||
      actualTax !== parseAmount(external.reportedTax, currency) ||
      parseAmount(external.price.amount, currency) -
        parseAmount(external.reportedNet, currency) !==
        actualTax);
  return {
    methodId,
    methodVersion: method.version,
    ...(external && {
      external: {
        price: external.price,
        reportedNet: external.reportedNet,
        reportedTax: external.reportedTax,
      },
    }),
    profileId: quote?.profileId ?? null,
    revisionId: quote?.revisionId ?? null,
    evaluatedAt: at.toISOString(),
    source: external?.source ?? (override ? "manual" : "profile"),
    channelId,
    packageCount,
    reason: blocked
      ? "SHIPPING_METHOD_REVIEW_REQUIRED"
      : externalMismatch
        ? "COMMERCE_ORDER_SHIPPING_TAX_MISMATCH"
        : (tax?.reason ??
          (tax
            ? (external?.reason ?? terms?.manualPrice?.reason ?? null)
            : (quote?.reason ?? "RATE_UNAVAILABLE"))),
    tax: externalMismatch ? null : tax,
    ruleRevisions:
      quote?.parts.flatMap(({ revisionId }) =>
        revisionId ? [revisionId] : [],
      ) ?? [],
    calculation: { context, quote },
  };
}

export function freightGroupLineId(orderId: string, key: string) {
  const value = hash({ orderId, key, purpose: "shipping_tax_group" });
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-4${value.slice(13, 16)}-8${value.slice(17, 20)}-${value.slice(20, 32)}`;
}

export function bindingFreightLines(
  orderId: string,
  agreement: SalesShippingAgreement,
  language: string,
) {
  if (agreement.tax?.status !== "resolved")
    throw new DomainError("SALES_SHIPPING_REVIEW_REQUIRED", 409);
  return agreement.tax.groups
    .filter(({ net }) => Number(net) > 0)
    .map((group) => ({
      id: freightGroupLineId(orderId, group.key),
      unitNet: group.net,
      taxBasisPoints: group.basisPoints,
      taxEvidence: group.sources[0]!.tax,
      description:
        language.split("-")[0] === "de" ? "Versandkosten" : "Shipping",
      articleName: undefined,
      salesDescription: undefined,
      quantity: 1 as const,
      unit: "C62",
    }));
}

export function validateFrozenShippingAgreement(
  agreement: SalesShippingAgreement,
  lines: readonly {
    id: string;
    taxEvidence?: SalesLineTaxEvidence | undefined;
  }[],
) {
  if (agreement.tax?.status !== "resolved")
    throw new DomainError("SALES_SHIPPING_REVIEW_REQUIRED", 409);
  const proofs = new Map(lines.map(({ id, taxEvidence }) => [id, taxEvidence]));
  if (
    agreement.tax.groups.some(({ sources }) =>
      sources.some(
        ({ lineId, tax }) => hash(proofs.get(lineId) ?? null) !== hash(tax),
      ),
    )
  )
    throw new DomainError("SALES_SHIPPING_REVIEW_REQUIRED", 409);
}

type FreightPosition = {
  id: string;
  outstanding: string | number;
  sourceDraftLineId?: string | null;
  sourceOfferLineId?: string | null;
};
type FreightOrder = {
  id: string;
  offerId?: string | null;
  shippingAgreement?: SalesShippingAgreement | undefined;
  lines: readonly FreightPosition[];
};
type SelectedPosition = {
  lineId: string;
  quantity: import("../../../../../packages/module-contracts/src/sales-quantities.ts").SalesQuantity;
};

export function isAgreementFreight(order: FreightOrder, line: FreightPosition) {
  return (
    order.shippingAgreement?.tax?.groups.some(
      ({ key }) =>
        freightGroupLineId(order.offerId ?? order.id, key) ===
        (line.sourceDraftLineId ?? line.sourceOfferLineId),
    ) ?? false
  );
}

export function freightForDelivery(
  order: FreightOrder,
  requested: readonly SelectedPosition[],
): SelectedPosition[] {
  const agreement = order.shippingAgreement;
  if (!agreement?.tax || agreement.tax.status !== "resolved")
    return [...requested];
  const freight = order.lines.filter((line) => isAgreementFreight(order, line));
  const supplied = new Set(requested.map(({ lineId }) => lineId.toLowerCase()));
  const eligible = new Set(
    order.lines
      .filter(({ id }) => supplied.has(id))
      .flatMap(({ sourceDraftLineId, sourceOfferLineId }) => [
        sourceDraftLineId ?? sourceOfferLineId ?? "",
      ]),
  );
  const applicable = new Set(
    agreement.tax.groups
      .filter(({ sources }) =>
        sources.some(({ lineId }) => eligible.has(lineId)),
      )
      .map(({ key }) => freightGroupLineId(order.offerId ?? order.id, key)),
  );
  const due = freight.filter(
    ({ sourceDraftLineId, sourceOfferLineId, outstanding }) =>
      applicable.has(sourceDraftLineId ?? sourceOfferLineId ?? "") &&
      Number(outstanding) > 0,
  );
  for (const { id } of freight) {
    if (
      supplied.has(id) &&
      (!due.some((line) => line.id === id) ||
        requested.some(
          (line) =>
            line.lineId.toLowerCase() === id && Number(line.quantity) !== 1,
        ))
    )
      throw new DomainError("SALES_SHIPPING_DELIVERY_GROUP_INVALID", 409);
  }
  return [
    ...requested.filter(
      ({ lineId }) => !freight.some(({ id }) => id === lineId.toLowerCase()),
    ),
    ...due.map(({ id }) => ({ lineId: id, quantity: 1 as const })),
  ];
}

/** Serialize issuance for all native orders represented by a delivery, in a
 * consistent lock order for consolidated invoices and competing requests. */
export async function lockFreightInvoiceOrders(
  tx: DbTx,
  { workspaceId, projectId }: Scope,
  deliveries: readonly string[],
) {
  if (!deliveries.length) return;
  await tx.$queryRaw`
    SELECT sale.id
    FROM "FinanceSaleOrder" sale
    WHERE (sale."workspaceId", sale."projectId") = (${workspaceId}::uuid, ${projectId}::uuid)
      AND sale.id IN (
        SELECT delivery."orderId" FROM "FinanceDelivery" delivery
        WHERE (delivery."workspaceId", delivery."projectId") = (sale."workspaceId", sale."projectId")
          AND delivery.id = ANY(${[...deliveries]}::uuid[])
        UNION
        SELECT source."orderId" FROM "SalesDeliverySource" source
        WHERE (source."workspaceId", source."projectId") = (sale."workspaceId", sale."projectId")
          AND source."deliveryId" = ANY(${[...deliveries]}::uuid[])
      )
    ORDER BY sale.id
    FOR UPDATE
  `;
}
