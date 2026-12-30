import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { ShippingMethodSnapshot } from "../../../../../packages/schemas/src/logistics-shipping-master.ts";
import type {
  ShippingProfilePurpose,
  ShippingProfileQuote,
  ShippingQuoteContext,
  ShippingSimulatorInput,
} from "../../../../../packages/schemas/src/logistics-shipping-profiles.ts";
import type { TariffCandidate } from "../../../../../packages/schemas/src/logistics-tariffs.ts";
import { canSetShippingRuleChannel } from "../commerce/contract.ts";
import { parseAmount, readFinanceSettings } from "../finance/contract.ts";
import { previewDraftShippingTax } from "../sales/contract.ts";
import { salesCurrencies } from "../../../../../packages/schemas/src/sales-line.ts";
import { DomainError } from "../../shared.ts";
import { executableShippingMethods } from "./shipping-method-options.ts";
import {
  emptyProfileQuote,
  evaluateProfileTariff,
} from "./profile-tariff-evaluation.ts";
import { resolveShippingProfile } from "./shipping-profiles.ts";
import { evaluateConfiguredShippingTariffs } from "./tariff-catalog.ts";

export async function quoteConfiguredShippingMethod(
  tx: DbTx,
  scope: Scope,
  candidate: TariffCandidate,
  context: ShippingQuoteContext,
  purpose: ShippingProfilePurpose,
  channelId: string | null,
  at: Date,
): Promise<ShippingProfileQuote | null> {
  const publication = await resolveShippingProfile(
    tx,
    scope,
    candidate.methodId,
    purpose,
    channelId,
    at,
  );
  if (!publication) return null;
  const { revision, binding } = publication;
  if (!revision)
    return {
      ...emptyProfileQuote(context.currency),
      profileId: binding.profileId,
    };
  return evaluateProfileTariff(
    context,
    {
      profileId: revision.profileId,
      revisionId: revision.id,
      version: revision.version,
      basis: revision.basis,
    },
    publication.rules,
    revision.zones,
    candidate.safety,
  );
}

function simulatorSafety(
  method: ShippingMethodSnapshot,
  context: ShippingQuoteContext,
  dangerous: boolean,
): TariffCandidate["safety"] {
  if (!context.country || dangerous || context.hazardous !== false)
    return "incomplete";
  if (method.type === "pickup" && method.sender.country !== context.country)
    return "blocked";
  return "allowed";
}

function cheapest<T extends { methodId: string }>(
  rows: T[],
  quoteOf: (row: T) => ShippingProfileQuote | null,
) {
  const comparable = rows.flatMap((row) => {
    const quote = quoteOf(row);
    return quote?.status === "priced" &&
      quote.total !== null &&
      !quote.requiresPackageConfirmation
      ? [
          {
            id: row.methodId,
            amount: parseAmount(quote.total, quote.currency),
            basis: quote.basis,
          },
        ]
      : [];
  });
  if (new Set(comparable.map(({ basis }) => basis)).size !== 1) return null;
  const ordered = comparable.toSorted((a, b) =>
    a.amount < b.amount ? -1 : a.amount > b.amount ? 1 : 0,
  );
  return ordered[0]?.amount !== ordered[1]?.amount
    ? (ordered[0]?.id ?? null)
    : null;
}

export async function simulateShipping(
  tx: DbTx,
  scope: Scope,
  input: ShippingSimulatorInput,
) {
  const where = { workspaceId: scope.workspaceId, projectId: scope.projectId };
  const { settings } = await readFinanceSettings(tx, scope);
  let context = input.context;
  if (!settings.currencies.some((currency) => currency === context.currency))
    throw new DomainError("SHIPPING_TARIFF_CURRENCY_UNAVAILABLE", 409);
  if (
    input.channelId &&
    !(await canSetShippingRuleChannel(tx, scope, input.channelId, false))
  )
    throw new DomainError("SHIPPING_TARIFF_CHANNEL_UNAVAILABLE", 404);

  if (context.customerId) {
    const customer = await tx.salesCustomerProfile.findFirst({
      where: { ...where, id: context.customerId, active: true },
      select: { groupId: true },
    });
    if (!customer)
      throw new DomainError("SHIPPING_TARIFF_REFERENCE_INVALID", 409);
    if (
      context.customerGroupIds &&
      context.customerGroupIds.some((group) => group !== customer.groupId)
    )
      throw new DomainError("SHIPPING_TARIFF_REFERENCE_INVALID", 409);
    context = {
      ...context,
      customerGroupIds: customer.groupId ? [customer.groupId] : [],
    };
  } else if (context.customerGroupIds?.length) {
    const groups = await tx.salesCustomerGroup.count({
      where: { ...where, id: { in: context.customerGroupIds }, active: true },
    });
    if (groups !== new Set(context.customerGroupIds).size)
      throw new DomainError("SHIPPING_TARIFF_REFERENCE_INVALID", 409);
  }
  const classIds = context.shippingClassIds ?? [];
  const classes = classIds.length
    ? await tx.logisticsShippingClass.findMany({
        where: { ...where, id: { in: classIds }, active: true },
        select: { kind: true },
      })
    : [];
  if (classes.length !== new Set(classIds).size)
    throw new DomainError("SHIPPING_TARIFF_REFERENCE_INVALID", 409);
  const dangerous = classes.some(({ kind }) => kind === "dangerous");
  const methods = (await executableShippingMethods(tx, scope)).filter(
    ({ methodId }) => !input.methodId || input.methodId === methodId,
  );
  const at = new Date(input.at);
  const options = [];
  for (const method of methods) {
    const candidate = {
      methodId: method.methodId,
      baseAmount: method.baseAmount,
      baseCurrency: method.baseCurrency,
      safety: simulatorSafety(method, context, dangerous),
    };
    const [legacy] = await evaluateConfiguredShippingTariffs(
      tx,
      scope,
      context,
      [candidate],
      at,
      input.channelId ?? undefined,
    );
    if (!legacy) continue;
    const fallback = emptyProfileQuote(context.currency);
    if (legacy.eligibility === "excluded") candidate.safety = "blocked";
    const customer =
      (await quoteConfiguredShippingMethod(
        tx,
        scope,
        candidate,
        context,
        "customer",
        input.channelId,
        at,
      )) ??
      (legacy.eligibility === "eligible" &&
      legacy.price?.currency === context.currency
        ? {
            ...fallback,
            status: "priced" as const,
            reason: null,
            total: legacy.price.amount,
            parts: [
              {
                id: legacy.ruleId,
                revisionId: legacy.ruleRevisionId,
                name: null,
                kind: "base",
                amount: legacy.price.amount,
              },
            ],
          }
        : {
            ...fallback,
            status:
              legacy.eligibility === "eligible"
                ? ("unavailable" as const)
                : legacy.eligibility,
            reason: legacy.reason,
          });
    const internal = await quoteConfiguredShippingMethod(
      tx,
      scope,
      candidate,
      context,
      "internal",
      input.channelId,
      at,
    );
    const freightTax = input.taxDraftId && customer.status === "priced" && customer.total !== null &&
      method.type !== "pickup"
      ? await previewDraftShippingTax(tx, scope, {
          orderId: input.taxDraftId,
          methodId: method.methodId,
          country: context.country,
          price: { amount: customer.total, currency: salesCurrencies.parse(customer.currency), basis: customer.basis },
        }) : undefined;
    options.push({
      methodId: method.methodId,
      name: method.methodName,
      transitDays: method.transitDays,
      customer,
      internal,
      ...(freightTax && { freightTax }),
    });
  }
  const available = options.filter(
    ({ customer }) =>
      customer.status === "priced" || customer.status === "unavailable",
  );
  const knownTimes = available
    .filter(({ transitDays }) => transitDays !== null)
    .toSorted((a, b) => a.transitDays! - b.transitDays!);
  return {
    at: at.toISOString(),
    options,
    recommended: {
      cheapest: cheapest(available, ({ customer }) => customer),
      lowestInternalCost: cheapest(available, ({ internal }) => internal),
      fastest:
        knownTimes[0]?.transitDays !== knownTimes[1]?.transitDays
          ? (knownTimes[0]?.methodId ?? null)
          : null,
      preferred:
        available.find(({ methodId }) => methodId === input.preferredMethodId)
          ?.methodId ?? null,
    },
  };
}
