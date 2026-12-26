import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { isErpCountryCode } from "../../../../../packages/module-contracts/src/countries.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { parcelInput } from "../../../../../packages/schemas/src/customer-shipping.ts";
import { salesOrderConfirmationIssuer } from "../../../../../packages/schemas/src/sales-order-confirmation.ts";
import type { SalesTaxContext } from "../../../../../packages/schemas/src/sales-tax.ts";
import { DomainError } from "../../shared.ts";
import {
  assertManagedTaxJurisdiction,
  euVatRegistration,
  isEuVatCountry,
} from "./cross-border-tax.ts";

type Destination = { country: string; kind: string };
type TaxDelivery = {
  id: string;
  destination?: Destination;
  shippingCountry?: string;
  shippingPostalCode?: string;
  recipientCountry?: string;
  taxContext?: SalesTaxContext;
  businessType: string;
  directFulfillment: boolean;
};

export function territoryNeedsReview(
  country: string,
  postalCode: string | undefined,
) {
  const postal =
    postalCode
      ?.toUpperCase()
      .replace(/^([A-Z]{2}-)/u, "")
      .replace(/\s/gu, "") ?? "";
  switch (country) {
    case "AT":
      return /^(6691|699[1-3])$/u.test(postal);
    case "DE":
      return /^(27498|78266)$/u.test(postal);
    case "GR":
      return !postal || /^63086$/u.test(postal);
    case "GB":
      return !postal || /^BT/u.test(postal);
    case "ES":
      return !postal || /^(35|38|51|52)/u.test(postal);
    case "FI":
      return !postal || /^22/u.test(postal);
    case "FR":
      return !postal || /^(97|98)/u.test(postal);
    case "IT":
      return !postal || /^(22061|23041)$/u.test(postal);
    case "AX":
    case "MC":
      return true;
    default:
      return false;
  }
}

export const unverifiableRoute = () =>
  new DomainError("SALES_CROSS_BORDER_DESTINATION_UNVERIFIED", 422);

/** The booked parcel records take precedence over a provisional sales address. */
export async function readShipmentTaxRoute(
  tx: DbTx,
  scope: Scope,
  delivery: TaxDelivery,
) {
  const shipments = await tx.financeShipment.findMany({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      deliveryId: delivery.id,
      bookingState: "booked",
      cancellationState: { not: "cancelled" },
      originShipmentId: null,
    },
    select: { parcel: true },
  });
  let route:
    { dispatchCountry: string; destinationCountry: string } | undefined;
  for (const { parcel } of shipments) {
    const actual = parcelInput.safeParse(parcel);
    if (!actual.success) throw unverifiableRoute();
    const { sender, recipient } = actual.data;
    const planned = delivery.destination;
    if (
      (planned &&
        (planned.kind !== "delivery" ||
          recipient.country !== planned.country)) ||
      (route &&
        (sender.country !== route.dispatchCountry ||
          recipient.country !== route.destinationCountry)) ||
      territoryNeedsReview(sender.country, sender.postalCode) ||
      territoryNeedsReview(recipient.country, recipient.postalCode)
    )
      throw unverifiableRoute();
    route = {
      dispatchCountry: sender.country,
      destinationCountry: recipient.country,
    };
  }
  return route;
}

/**
 * A selected country supports provisional pricing. At issuance, an automatic
 * taxable invoice requires an ordinary domestic supply. The old manual lane
 * can retain local decisions, but cannot bypass a known international case.
 */
export async function verifyInvoiceTaxJurisdiction(
  tx: DbTx,
  scope: Scope,
  deliveries: TaxDelivery[],
  input: {
    taxContext?: SalesTaxContext;
    businessType: string;
    recipientCountry: string;
    immediateSale: boolean;
    rawIssuer: unknown;
  },
) {
  const { taxContext, businessType, recipientCountry, immediateSale } = input;
  const issuer = salesOrderConfirmationIssuer.safeParse(input.rawIssuer);
  if (!issuer.success || !isErpCountryCode(issuer.data.address.country)) {
    if (taxContext) throw unverifiableRoute();
    return;
  }
  const legalCountry = issuer.data.address.country;
  const vat = euVatRegistration(issuer.data.vatId);
  const issuerCountry = vat?.country ?? legalCountry;
  function verifyRegistration(dispatchCountry: string) {
    if (
      dispatchCountry !== issuerCountry ||
      (issuer.data?.vatId && isEuVatCountry(dispatchCountry) && !vat)
    )
      throw new DomainError("SALES_CROSS_BORDER_ISSUER_INVALID", 422);
  }
  if (!deliveries.length) {
    const origin = immediateSale ? issuerCountry : legalCountry;
    const destination = immediateSale ? origin : recipientCountry;
    if (isErpCountryCode(destination) || taxContext)
      assertManagedTaxJurisdiction({
        origin,
        destination,
        taxCountry: taxContext?.countryCode ?? origin,
        businessType,
        kind: immediateSale ? "pickup" : "service",
      });
    if (taxContext?.dispatchCountry && taxContext.dispatchCountry !== origin)
      throw unverifiableRoute();
    if (taxContext) verifyRegistration(origin);
    return;
  }
  for (const delivery of deliveries) {
    const route = await readShipmentTaxRoute(tx, scope, delivery);
    const frozenCountry = [
      delivery.shippingCountry,
      delivery.recipientCountry,
    ].find((country) => country && isErpCountryCode(country));
    const destination =
      route?.destinationCountry ??
      delivery.destination?.country ??
      frozenCountry;
    const context = delivery.taxContext;
    if (!destination || !isErpCountryCode(destination)) {
      if (context) throw unverifiableRoute();
      continue;
    }
    const recordedDispatch = route?.dispatchCountry;
    if (
      context?.dispatchCountry &&
      recordedDispatch &&
      context.dispatchCountry !== recordedDispatch
    )
      throw unverifiableRoute();
    if (
      !route &&
      territoryNeedsReview(destination, delivery.shippingPostalCode)
    )
      throw unverifiableRoute();
    const origin =
      recordedDispatch ?? context?.dispatchCountry ?? issuerCountry;
    if (delivery.directFulfillment && (context || origin !== destination))
      throw new DomainError(
        "SALES_TAX_DIRECT_FULFILLMENT_REVIEW_REQUIRED",
        422,
      );
    assertManagedTaxJurisdiction({
      origin,
      destination,
      taxCountry: context?.countryCode ?? origin,
      businessType: delivery.businessType,
      kind: delivery.destination?.kind ?? "delivery",
    });
    if (context) verifyRegistration(origin);
  }
}
