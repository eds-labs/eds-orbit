import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  ManagedShipmentDraftInput,
  CreateManagedShipmentInput,
} from "../../../../../packages/schemas/src/logistics-managed-shipment.ts";
import type { ShippingMethodSnapshot } from "../../../../../packages/schemas/src/logistics-shipping-master.ts";
import {
  shippingTariffSnapshot,
  type ShippingTariffPreview,
  type ShippingTariffSnapshot,
  type ShipmentTariffOption,
} from "../../../../../packages/schemas/src/logistics-tariff-shipment.ts";
import {
  tariffContext,
  type TariffCandidate,
  type TariffContext,
} from "../../../../../packages/schemas/src/logistics-tariffs.ts";
import { moduleActive } from "../../platform/modules/enforcement.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { DomainError, hash } from "../../shared.ts";
import {
  assessProductOperation,
  shipmentTariffHazard,
} from "../inventory/contract.ts";
import {
  SALES_READ,
  saleDestination,
  shipmentTariffSource,
} from "../sales/contract.ts";
import { SETTINGS } from "./permissions.ts";
import { assessShipmentArticleLogistics } from "./shipment-article-logistics.ts";
import {
  executableShippingMethods,
  scopedSnapshot,
} from "./shipping-method-options.ts";
import { shipment, validateOutboundShipment } from "./service.ts";
import { evaluateConfiguredShippingTariffs } from "./tariff-catalog.ts";

type Source = Awaited<ReturnType<typeof shipmentTariffSource>>;

function physicalQuantity({ physicalItems, hasUnidentifiedItems }: Source) {
  if (hasUnidentifiedItems || !physicalItems.length) return null;
  const unitCode = physicalItems[0]!.unit;
  if (!unitCode) return null;
  let amount = 0n;
  for (const { unit, quantity } of physicalItems) {
    if (unit !== unitCode || !quantity || !/^[1-9]\d*$/u.test(quantity))
      return null;
    amount += BigInt(quantity);
  }
  return amount <= BigInt(Number.MAX_SAFE_INTEGER)
    ? { amount: Number(amount), unitCode }
    : null;
}

function methodMatches(
  source: Source,
  input: ManagedShipmentDraftInput,
  method: ShippingMethodSnapshot,
) {
  const destination = saleDestination.nullish().parse(source.destination);
  if (method.type === "pickup") {
    return (
      destination?.kind === "pickup" &&
      destination.country === method.sender.country &&
      !input.parcel.transport
    );
  }
  return !destination || destination.kind === "delivery";
}

async function tariffInput(
  tx: DbTx,
  scope: Scope,
  draft: ManagedShipmentDraftInput,
  method: ShippingMethodSnapshot,
  source: Source,
  declaredHazard: boolean | null,
) {
  const pickup = method.type === "pickup";
  const { recipient, transport, weightGrams, lengthMm, widthMm, heightMm } =
    draft.parcel;
  const address = pickup ? method.sender : recipient;
  const country = address.country;
  const regulatory = await assessProductOperation(tx, scope, {
    action: "dispatch",
    items: source.items,
    destinationCountry: country,
    shipment:
      !pickup && transport
        ? {
            ...transport,
            carrier: method.carrierCode?.toLowerCase() ?? "",
            service: method.productCode ?? method.type,
            weightGrams,
            lengthMm,
            widthMm,
            heightMm,
          }
        : null,
    reference: { kind: "shipment_tariff", id: draft.deliveryId },
  });
  const assessment = await assessShipmentArticleLogistics(
    tx,
    scope,
    regulatory,
    source,
  );
  const articles = assessment.articleLogistics.articles;
  const shippingClassIds = [
    ...new Set(
      articles.flatMap(({ shippingClassId }) =>
        shippingClassId ? [shippingClassId] : [],
      ),
    ),
  ].sort();
  const hazardous = articles.some(({ classKind }) => classKind === "dangerous")
    ? true
    : declaredHazard;
  const orderValue = tariffContext.shape.orderValue.safeParse(
    source.orderValue,
  );
  const context = tariffContext.parse({
    country,
    postalCode: address.postalCode,
    weightGrams,
    lengthMm,
    widthMm,
    heightMm,
    orderValue: orderValue.success ? orderValue.data : null,
    customerGroupIds: source.customerGroupIds,
    shippingClassIds: source.hasUnidentifiedItems ? null : shippingClassIds,
    hazardous,
    quantity: physicalQuantity(source),
  });
  const candidate: TariffCandidate = {
    methodId: method.methodId,
    baseAmount: method.baseAmount,
    baseCurrency: method.baseCurrency,
    safety:
      assessment.decision === "allowed" && source.hasUnidentifiedItems
        ? "incomplete"
        : assessment.decision,
  };
  return { method, context, candidate, assessment };
}

type TariffInput = Awaited<ReturnType<typeof tariffInput>>;
type Evaluated = {
  method: ShippingMethodSnapshot;
  snapshot: ShippingTariffSnapshot;
  option: ShipmentTariffOption;
};

export async function evaluateShipmentTariffs(
  tx: DbTx,
  scope: Scope,
  draft: ManagedShipmentDraftInput,
  methods: ShippingMethodSnapshot[],
  excludedShipmentId?: string,
): Promise<Evaluated[]> {
  const lines = draft.lines.map((line) => ({
    ...line,
    lineId: line.lineId.toLowerCase(),
  }));
  const input = { deliveryId: draft.deliveryId, lines, parcel: draft.parcel };
  const evaluatedAt = new Date();
  const source = await shipmentTariffSource(tx, scope, input.deliveryId, lines);
  const candidates = methods.filter((method) =>
    methodMatches(source, input, method),
  );
  if (!candidates.length) return [];
  const articles = [...new Set(source.items.map(({ articleId }) => articleId))];
  const hazardous = await shipmentTariffHazard(tx, scope, articles);
  const groups = new Map<string, TariffInput[]>();
  const verifiedDestinations = new Set<string>();
  for (const method of candidates) {
    const pickupCountry =
      method.type === "pickup" ? method.sender.country : undefined;
    const destinationKey = pickupCountry ?? "delivery";
    if (!verifiedDestinations.has(destinationKey)) {
      await validateOutboundShipment(
        tx,
        scope,
        {
          ...input,
          parcel: { ...input.parcel, sender: method.sender },
        },
        pickupCountry,
        excludedShipmentId,
      );
      verifiedDestinations.add(destinationKey);
    }
    const candidate = await tariffInput(
      tx,
      scope,
      input,
      method,
      source,
      hazardous,
    );
    const key = hash(candidate.context);
    const members = groups.get(key);
    if (members) members.push(candidate);
    else groups.set(key, [candidate]);
  }

  const results: Evaluated[] = [];
  for (const group of groups.values()) {
    const decisions = await evaluateConfiguredShippingTariffs(
      tx,
      scope,
      group[0]!.context,
      group.map(({ candidate }) => candidate),
      evaluatedAt,
    );
    for (const [index, { method, context, assessment }] of group.entries()) {
      const decision = decisions[index]!;
      const evidence = {
        orderId: source.orderId,
        orderRevision: source.orderRevision,
        country: context.country,
        parcelBasis: "actual_parcel" as const,
        safetyRevisions: assessment.revisions.toSorted(
          (left, right) =>
            left.domain.localeCompare(right.domain) ||
            left.id.localeCompare(right.id),
        ),
      };
      const stable = {
        methodId: method.methodId,
        methodVersion: method.methodVersion,
        context,
        decision,
        evidence,
      };
      results.push({
        method,
        snapshot: { ...stable, evaluatedAt: evaluatedAt.toISOString() },
        option: {
          method: scopedSnapshot(scope, method),
          decision,
          decisionKey:
            decision.eligibility === "eligible"
              ? hash({ input, method, ...stable })
              : null,
          safetyIssues: assessment.issues,
        },
      });
    }
  }
  return results;
}

function decimalMicros(amount: string) {
  const [whole, fraction = ""] = amount.split(".");
  return BigInt(whole!) * 1_000_000n + BigInt(fraction.padEnd(6, "0"));
}

function recommend(
  options: ShipmentTariffOption[],
): Pick<ShippingTariffPreview, "recommendedMethodId" | "recommendationReason"> {
  const priced = options.flatMap(({ decision }) =>
    decision.eligibility === "eligible" && decision.price
      ? [
          {
            methodId: decision.methodId,
            currency: decision.price.currency,
            amount: decimalMicros(decision.price.amount),
          },
        ]
      : [],
  );
  if (!priced.length)
    return {
      recommendedMethodId: null,
      recommendationReason: "NO_ELIGIBLE_RATE",
    };
  if (new Set(priced.map(({ currency }) => currency)).size !== 1)
    return {
      recommendedMethodId: null,
      recommendationReason: "RATE_CURRENCY_CONFLICT",
    };
  const lowest = priced.reduce(
    (best, row) => (row.amount < best ? row.amount : best),
    priced[0]!.amount,
  );
  const best = priced.filter(({ amount }) => amount === lowest);
  return best.length === 1
    ? { recommendedMethodId: best[0]!.methodId, recommendationReason: null }
    : { recommendedMethodId: null, recommendationReason: "RATE_TIE" };
}

export async function previewShipmentTariffs(
  tx: DbTx,
  scope: Scope,
  draft: ManagedShipmentDraftInput,
): Promise<ShippingTariffPreview> {
  const results = await evaluateShipmentTariffs(
    tx,
    scope,
    draft,
    await executableShippingMethods(tx, scope),
  );
  const options = results.map(({ option }) => option);
  return {
    evaluatedAt: results[0]?.snapshot.evaluatedAt ?? new Date().toISOString(),
    options,
    ...recommend(options),
  };
}

export async function acceptShipmentTariff(
  tx: DbTx,
  scope: Scope,
  input: CreateManagedShipmentInput,
  method: ShippingMethodSnapshot,
  excludedShipmentId?: string,
) {
  const [result] = await evaluateShipmentTariffs(
    tx,
    scope,
    input,
    [method],
    excludedShipmentId,
  );
  if (!result)
    throw new DomainError("SHIPPING_METHOD_DESTINATION_INCOMPATIBLE", 409);
  if (result.snapshot.decision.eligibility !== "eligible") {
    throw Object.assign(new DomainError("SHIPPING_TARIFF_NOT_ELIGIBLE", 409), {
      detail: {
        decision: result.snapshot.decision,
        safetyIssues: result.option.safetyIssues,
      },
    });
  }
  if (
    input.tariffDecisionKey &&
    input.tariffDecisionKey !== result.option.decisionKey
  )
    throw new DomainError("SHIPPING_TARIFF_PREVIEW_CHANGED", 409);
  return result.snapshot;
}

async function canReadCommercialContext(tx: DbTx, scope: Scope) {
  try {
    return (
      can(scope, SETTINGS) &&
      can(moduleScope(scope, "sales"), SALES_READ) &&
      (await moduleActive(tx, scope, "sales"))
    );
  } catch (error) {
    if (error instanceof DomainError && [403, 404].includes(error.status))
      return false;
    throw error;
  }
}

export async function readShipmentTariff(
  tx: DbTx,
  scope: Scope,
  id: string,
): Promise<ShippingTariffSnapshot> {
  await shipment(tx, scope, id);
  const row = await tx.logisticsShipmentTariff.findFirst({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      shipmentId: id,
    },
    select: { snapshot: true },
  });
  if (!row) throw new DomainError("SHIPPING_TARIFF_NOT_RECORDED", 404);
  const snapshot = shippingTariffSnapshot.parse(row.snapshot);
  return (await canReadCommercialContext(tx, scope))
    ? snapshot
    : {
        ...snapshot,
        context: {
          ...snapshot.context,
          orderValue: null,
          customerGroupIds: null,
        },
        evidence: { ...snapshot.evidence, orderId: null, orderRevision: null },
      };
}
