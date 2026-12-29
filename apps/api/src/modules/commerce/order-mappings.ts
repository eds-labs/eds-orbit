import { resolveLifecycleMethod, usesLifecycleMethods } from "./lifecycle-methods.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { CommerceOrderImport } from "../../../../../packages/schemas/src/commerce-orders.ts";
import type { CommerceSalesOrderImport } from "../../../../../packages/schemas/src/sales-commerce-order-import.ts";
import { changePartnerMaster, createPartnerIdentity, normalizeCounterpartyName } from "../crm/contract.ts";
import { readSalesShipmentMethodReadiness } from "../logistics/contract.ts";
import { createCustomer, salesLineAmounts } from "../sales/contract.ts";
import { formatMicros, parseAmount } from "../finance/contract.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { DomainError } from "../../platform/shared.ts";
import { resolveListing } from "./catalog.ts";
import { commerceTenant } from "./contract.ts";
import { orderPolicy, orderReceipt } from "./order-inbox.ts";
import { orderChannelPrice } from "./pricing.ts";
import { stockListingPolicy } from "./stock-rules.ts";

type Order = Awaited<ReturnType<typeof orderReceipt>>["order"];
type Draft = CommerceSalesOrderImport["draft"];
type Issue = { code: string; externalLineId?: string };

export async function financeOrderPaymentMethodAvailable(tx: DbTx, scope: Scope, id: string) {
  const day = new Date();
  day.setUTCHours(0, 0, 0, 0);
  return Boolean(await tx.financePaymentCondition.findFirst({ where: {
    ...commerceTenant(scope), id, kind: "method", archivedAt: null,
    AND: [{ OR: [{ validFrom: null }, { validFrom: { lte: day } }] }, { OR: [{ validUntil: null }, { validUntil: { gte: day } }] }],
  }, select: { id: true } }));
}

export async function shippingOrderMethodAvailable(tx: DbTx, scope: Scope, id: string) {
  return Boolean(await readSalesShipmentMethodReadiness(tx, scope, id));
}

export async function customerCandidates(tx: DbTx, scope: Scope, customer: CommerceOrderImport["customer"]) {
  const tenant = commerceTenant(scope);
  const name = customer.kind === "business" ? customer.companyName ?? customer.name : customer.name;
  const normalizedName = normalizeCounterpartyName(name);
  const vatId = customer.vatId?.replace(/\s+/gu, "").toUpperCase();
  const [partners, contacts] = await Promise.all([
    tx.financeCounterparty.findMany({ where: { ...tenant, OR: [
      { normalizedName },
      ...(vatId ? [{ taxId: { equals: vatId, mode: "insensitive" as const } }] : []),
    ] }, select: { id: true }, take: 11 }),
    customer.email ? tx.businessPartnerContact.findMany({ where: {
      ...tenant, email: { equals: customer.email, mode: "insensitive" },
    }, select: { partnerId: true }, distinct: ["partnerId"], take: 11 }) : [],
  ]);
  const partnerIds = [...new Set([...partners.map(row => row.id), ...contacts.map(row => row.partnerId)])];
  const profiles = partnerIds.length === 0 ? [] : await tx.salesCustomerProfile.findMany({ where: {
    ...tenant, active: true, partnerId: { in: partnerIds },
    ...(customer.kind === "business" ? { OR: [{ defaultBusinessType: "B2B" }, { defaultBusinessType: null }] }
      : { defaultBusinessType: "B2C" }),
  }, select: { id: true, number: true, partnerId: true }, orderBy: { number: "asc" }, take: 10 });
  const identities = await tx.financeCounterparty.findMany({ where: {
    ...tenant, id: { in: profiles.map(row => row.partnerId) }, blockedAt: null,
  }, select: { id: true, name: true } });
  const names = new Map(identities.map(({ id, name }) => [id, name]));
  return {
    matches: partnerIds.length > 0,
    candidates: profiles.flatMap(row => {
      const name = names.get(row.partnerId);
      return name ? [{ id: row.id, number: row.number, name }] : [];
    }),
  };
}

async function resolveCustomer(tx: DbTx, scope: Scope, order: Order, input: CommerceOrderImport) {
  const tenant = commerceTenant(scope);
  const externalRef = input.customer.externalCustomerId;
  const { kind, name, companyName, email, vatId } = input.customer;
  if (!externalRef && order.customerId && kind === "guest") return order.customerId;
  if (!externalRef && kind !== "guest") throw new DomainError("COMMERCE_CUSTOMER_REFERENCE_REQUIRED", 409);
  const identity = externalRef && await tx.commerceCustomerIdentity.findFirst({ where: { ...tenant, accountId: order.accountId, externalRef } });
  if (identity) {
    const customer = await tx.salesCustomerProfile.findFirst({ where: { ...tenant, id: identity.customerId, active: true } });
    if (!customer || (customer.defaultBusinessType ?? "B2B") !== (kind === "business" ? "B2B" : "B2C"))
      throw new DomainError("COMMERCE_CUSTOMER_MAPPING_INVALID", 409);
    return customer.id;
  }
  const customerName = (kind === "business" ? companyName ?? name : name).trim();
  const candidates = await customerCandidates(tx, scope, input.customer);
  if (candidates.matches) throw new DomainError("COMMERCE_CUSTOMER_MATCH_REVIEW_REQUIRED", 409);
  const { policy } = await orderPolicy(tx, scope, order.channelId);
  const allow = kind === "business" ? policy.createBusiness : kind === "guest" ? policy.createGuest : policy.createConsumer;
  if (!allow) throw new DomainError("COMMERCE_CUSTOMER_UNMAPPED", 409);
  await assertModuleEnabled(tx, scope, "crm");
  await assertModuleEnabled(tx, scope, "sales");
  const created = await createPartnerIdentity(tx, scope, customerName, false,
    kind === "business" ? "business" : "person", kind === "business" ? vatId?.replace(/\s+/gu, "").toUpperCase() : undefined);
  if (kind !== "guest") {
    const addresses = [
      { ...input.billingAddress, kind: "billing" },
      { ...(input.shippingAddress === "billing" ? input.billingAddress : input.shippingAddress), kind: "shipping" },
    ];
    let version = 1;
    for (const address of addresses)
      await changePartnerMaster(tx, scope, created.id, { version: version++, operation: "save_address", address: { ...address, isDefault: true } });
    if (email) await changePartnerMaster(tx, scope, created.id, { version, operation: "save_contact",
      contact: { kind: "contact", email, preferred: true, preferredChannel: "email" },
    });
  }
  const result = await createCustomer(tx, scope, { partnerId: created.id,
    defaultCurrency: input.currency, defaultBusinessType: kind === "business" ? "B2B" : "B2C",
  });
  if (externalRef) await tx.commerceCustomerIdentity.create({ data: {
    ...ids(scope), ...tenant, accountId: order.accountId, externalRef, customerId: result.id,
  } });
  return result.id;
}

function sourceLinePrice(input: CommerceOrderImport, line: CommerceOrderImport["lines"][number]) {
  const net = parseAmount(line.amounts.net, input.currency);
  const tax = parseAmount(line.amounts.tax, input.currency);
  if (net + tax !== parseAmount(line.amounts.gross, input.currency))
    throw new DomainError("COMMERCE_ORDER_LINE_TOTAL_MISMATCH", 409);
  const unitNet = formatMicros(parseAmount(line.unitNet, input.currency), input.currency);
  if (!line.discounts.length) return { unitNet, effectiveUnitNet: unitNet };
  const draft = { unitNet, quantity: line.quantity, taxBasisPoints: line.taxBasisPoints };
  const original = salesLineAmounts(input.currency, draft);
  const discount = line.discounts.reduce((sum, item) => sum + parseAmount(item.net, input.currency), 0n);
  if (original.net !== net + discount || net <= 0n)
    throw new DomainError("COMMERCE_ORDER_DISCOUNT_REVIEW_REQUIRED", 409);
  const discountBasisPoints = Number((discount * 10_000n + original.net / 2n) / original.net);
  const applied = salesLineAmounts(input.currency, { ...draft, discountBasisPoints });
  if (applied.net !== net)
    throw new DomainError("COMMERCE_ORDER_DISCOUNT_REVIEW_REQUIRED", 409);
  return { unitNet, discountBasisPoints, effectiveUnitNet: formatMicros(applied.effectiveUnit, input.currency) };
}

async function candidateListing(tx: DbTx, scope: Scope, channelId: string, article: CommerceOrderImport["lines"][number]["article"]) {
  const { listingId, articleNumber, ...reference } = article;
  const tenant = commerceTenant(scope);
  const native = articleNumber ? await tx.inventoryArticle.findFirst({
    where: { ...tenant, sku: { equals: articleNumber, mode: "insensitive" } }, select: { id: true },
  }) : null;
  if (articleNumber && !native) throw new DomainError("COMMERCE_ORDER_ARTICLE_UNMAPPED", 409);
  const rows = await tx.commerceListing.findMany({
    where: { ...tenant, channelId, status: "active", desiredState: "published", id: listingId, articleId: native?.id, ...reference },
    take: 2,
  });
  const result = resolveListing(rows, reference);
  if (!result) throw new DomainError("COMMERCE_ORDER_ARTICLE_UNMAPPED", 409);
  return stockListingPolicy(tx, scope, channelId, result.id, "authorized-connector");
}

export async function resolveOrderDraft(tx: DbTx, scope: Scope, order: Order, input: CommerceOrderImport) {
  const where = { ...commerceTenant(scope), channelId: order.channelId };
  const links = await tx.commerceOrderLineLink.findMany({
    where: { ...commerceTenant(scope), importId: order.id },
  });
  const issues: Issue[] = [];
  if (input.discounts.some(discount => {
    const seen = input.lines.flatMap(line => line.discounts).filter(line =>
      discount.reference && line.reference === discount.reference && line.kind === discount.kind);
    return seen.reduce((sum, line) => sum + parseAmount(line.net, input.currency), 0n) !== parseAmount(discount.net, input.currency);
  })) issues.push({ code: "COMMERCE_ORDER_DISCOUNT_ALLOCATION_REQUIRED" });
  if (input.destination === "pickup") issues.push({ code: "ORDER_REVIEW_INELIGIBLE" });
  if (order.inventoryAuthority === "orbit" && input.lines.some(line => line.stock.length))
    issues.push({ code: "COMMERCE_ORDER_STOCK_AUTHORITY_CONFLICT" });
  const versionedMethods = await usesLifecycleMethods(tx, scope, order.channelId);
  const [shipping, payment] = await Promise.all([
    versionedMethods
      ? resolveLifecycleMethod(tx, scope, order.channelId, "shipping", input.shippingMethodRef, input.orderedAt.slice(0, 10))
      : input.shippingMethodRef ? tx.commerceOrderMapping.findFirst({ where: { ...where, kind: "shipping", externalRef: input.shippingMethodRef } }) : null,
    versionedMethods
      ? resolveLifecycleMethod(tx, scope, order.channelId, "payment", input.paymentMethodRef, input.orderedAt.slice(0, 10))
      : input.paymentMethodRef ? tx.commerceOrderMapping.findFirst({ where: { ...where, kind: "payment", externalRef: input.paymentMethodRef } }) : null,
  ]);
  if (!shipping || !await shippingOrderMethodAvailable(tx, scope, shipping.targetId))
    issues.push({ code: "COMMERCE_ORDER_SHIPPING_UNMAPPED" });
  if (!payment || !await financeOrderPaymentMethodAvailable(tx, scope, payment.targetId))
    issues.push({ code: "COMMERCE_ORDER_PAYMENT_UNMAPPED" });
  const lines: Draft["lines"] = [];
  const handoffLines = [];
  const releasedChannelPrices = [];
  for (const line of input.lines) {
    try {
      const match = await candidateListing(tx, scope, order.channelId, line.article);
      const { articleId } = match.listing;
      const link = links.find(({ externalLineId }) => externalLineId === line.externalLineId)
        ?? await tx.commerceOrderLineLink.create({ data: {
          ...commerceTenant(scope), importId: order.id, draftLineId: ids(scope).id, externalLineId: line.externalLineId,
        } });
      handoffLines.push({ draftLineId: link.draftLineId, externalLineId: line.externalLineId, listingId: match.listing.id, receipts: line.stock });
      const { unitNet, discountBasisPoints, effectiveUnitNet } = sourceLinePrice(input, line);
      const currentPrice = await orderChannelPrice(tx, scope, match.listing, input.orderedAt, {
        audience: input.customer.kind === "business" ? "B2B" : "B2C", currency: input.currency,
        quantity: line.quantity, unit: line.unitCode,
      });
      releasedChannelPrices.push({ lineId: link.draftLineId, releaseId: currentPrice?.releaseId ?? null,
        revision: currentPrice?.revision ?? null, expectedUnitNet: currentPrice?.unitNet ?? null, reportedUnitNet: effectiveUnitNet, currency: input.currency });
      lines.push({ id: link.draftLineId, articleId, quantity: line.quantity, unit: line.unitCode, unitCode: line.unitCode,
        unitNet, discountBasisPoints, taxBasisPoints: line.taxBasisPoints, description: line.article.externalSku ?? match.listing.externalSku ?? match.listing.externalListingId ?? line.externalLineId });
    } catch (error) {
      if (!(error instanceof DomainError) || error.status >= 500) throw error;
      issues.push({ code: error.code === "NOT_FOUND" ? "COMMERCE_ORDER_ARTICLE_UNMAPPED" : error.code, externalLineId: line.externalLineId });
    }
  }
  if (issues.length) return { issues };
  try {
    const customerId = await resolveCustomer(tx, scope, order, input);
    const draft: Draft = {
      customerId, address: input.billingAddress, currency: input.currency, lines,
      terms: { shippingAddress: input.shippingAddress, shippingMethodId: shipping!.targetId, paymentMethodId: payment!.targetId,
        ...(payment && "paymentTermId" in payment && payment.paymentTermId && { paymentTermId: payment.paymentTermId }) },
    };
    const methodRevisions = { shipping: shipping!.version, payment: payment!.version };
    return { issues, draft, customerId, releasedChannelPrices, methodRevisions, handoff: order.inventoryAuthority === "channel_claim"
      ? { channelId: order.channelId, externalOrderId: order.externalOrderId, lines: handoffLines }
      : undefined };
  } catch (error) {
    if (!(error instanceof DomainError) || error.status >= 500) throw error;
    return { issues: [{ code: error.code }] };
  }
}
