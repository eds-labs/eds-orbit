import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  SalesDeliveryDefaults,
  SalesDeliveryDetails,
  SalesDeliverySelection,
} from "../../../../../packages/schemas/src/sales-delivery-details.ts";
import { salesShippingMethod } from "../../../../../packages/schemas/src/sales-delivery-details.ts";
import { DomainError } from "../../shared.ts";

const textFields = { deliveryTerms: true, dispatchInstructions: true } as const;

const scoped = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

export async function customerDeliveryDefaults(
  tx: DbTx,
  scope: Scope,
  customerId: string,
) {
  const row = await tx.salesCustomerProfile.findFirst({
    where: { ...scoped(scope), id: customerId },
    select: { ...textFields, version: true },
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return row;
}

export function configuredDeliveryDefaults(
  customer: SalesDeliveryDefaults | null,
): SalesDeliveryDefaults | undefined {
  if (customer?.deliveryTerms || customer?.dispatchInstructions) {
    const { version, deliveryTerms, dispatchInstructions } = customer;
    return { version, deliveryTerms, dispatchInstructions };
  }
}

export function salesShippingMethodOptions(tx: DbTx, scope: Scope) {
  return tx.logisticsShippingMethod.findMany({
    where: { ...scoped(scope), active: true },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
}

export async function resolveSalesShippingMethod(
  tx: DbTx,
  scope: Scope,
  requested: string | null | undefined,
  inherited?: SalesDeliveryDetails["shippingMethod"],
) {
  if (requested === undefined || requested === inherited?.id)
    return inherited;
  if (requested === null) return null;
  const method = await tx.logisticsShippingMethod.findFirst({
    where: { ...scoped(scope), active: true, id: requested },
    select: { id: true, name: true },
  });
  if (!method) throw new DomainError("SHIPPING_METHOD_UNAVAILABLE", 409);
  return method;
}

export async function offerDeliveryDetails(tx: DbTx, scope: Scope, offerId: string) {
  const row = await tx.salesOfferDeliveryDetails.findFirst({
    where: { ...scoped(scope), offerId },
    select: { ...textFields, shippingMethod: true },
  });
  if (!row) return null;
  const { shippingMethod: stored, ...text } = row;
  const shippingMethod = salesShippingMethod.nullable().parse(stored);
  return { ...text, ...(shippingMethod && { shippingMethod }) };
}

export async function pinOfferDeliveryDetails(
  tx: DbTx,
  scope: Scope,
  offerId: string,
  previousOfferId: string | undefined,
  customer: SalesDeliveryDefaults | null,
  requested: SalesDeliverySelection | undefined,
) {
  const defaults = configuredDeliveryDefaults(customer);
  if (
    !previousOfferId &&
    requested?.expectedProfileVersion !== undefined &&
    requested.expectedProfileVersion !== (defaults?.version ?? null) &&
    (requested.deliveryTerms === undefined ||
      requested.dispatchInstructions === undefined)
  ) {
    throw new DomainError("CUSTOMER_DELIVERY_DEFAULTS_CHANGED", 409);
  }
  const inherited = previousOfferId
    ? await offerDeliveryDetails(tx, scope, previousOfferId)
    : defaults;
  const choose = (key: keyof typeof textFields) =>
    requested?.[key] === undefined
      ? (inherited?.[key] ?? null)
      : requested[key];
  const deliveryTerms = choose("deliveryTerms");
  const dispatchInstructions = choose("dispatchInstructions");
  const shippingMethod = await resolveSalesShippingMethod(
    tx, scope, requested?.shippingMethodId, inherited?.shippingMethod,
  );
  if (deliveryTerms !== null || dispatchInstructions !== null || shippingMethod) {
    await tx.salesOfferDeliveryDetails.create({
      data: { ...scoped(scope), offerId, deliveryTerms, dispatchInstructions, ...(shippingMethod && { shippingMethod }) },
    });
  }
}
