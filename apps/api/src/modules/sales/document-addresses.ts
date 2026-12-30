import type { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  defaultSalesDocumentAddress,
  formattedSalesDocumentAddress,
  salesDocumentAddressSnapshot,
  type SalesDocumentAddresses,
  type salesDocumentAddressSelection,
} from "../../../../../packages/schemas/src/sales-document-addresses.ts";
import { DomainError } from "../../shared.ts";
import { salesPartnerDocumentAddressProjection } from "../crm/contract.ts";
import { saleDestination, type SaleDestination } from "./operations-context.ts";

export type Recipient = { name: string; address: string; country: string };

export function assertDocumentShippingDestination(
  shipping: SalesDocumentAddresses["shipping"],
  destination: SaleDestination | null | undefined,
) {
  if (
    shipping &&
    destination &&
    (destination.kind !== "delivery" ||
      destination.country !== shipping.countryCode)
  )
    throw new DomainError("CUSTOMER_SHIPPING_DESTINATION_MISMATCH", 409);
}

export async function resolveSalesDocumentAddresses(
  tx: DbTx,
  s: Scope,
  partnerId: string,
  selection: z.infer<typeof salesDocumentAddressSelection> | undefined,
  suppliedRecipient: Recipient | undefined,
  suppliedDestination: SaleDestination | undefined,
  previous?: {
    recipient: Recipient;
    destination?: SaleDestination;
    documentAddresses?: SalesDocumentAddresses;
  } | null,
) {
  const selectedIds = [selection?.billing, selection?.shipping].filter(
    (value): value is string => typeof value === "string",
  );
  const directory = selectedIds.length
    ? await salesPartnerDocumentAddressProjection(
        tx,
        s,
        partnerId,
        selectedIds.filter((value) => value !== "default"),
      )
    : null;
  if (directory && selection?.version !== directory.version)
    throw new DomainError("CUSTOMER_ADDRESSES_CHANGED", 409);

  function choose(purpose: "billing" | "shipping") {
    const value = selection?.[purpose];
    if (value === undefined) return previous?.documentAddresses?.[purpose];
    if (value === null || !directory) return undefined;
    const row =
      value === "default"
        ? defaultSalesDocumentAddress(directory.items, purpose)
        : directory.items.find(
            ({ id, kind }) =>
              id === value.toLowerCase() &&
              (kind === purpose || (purpose === "billing" && kind === "main")),
          );
    if (!row) throw new DomainError("CUSTOMER_ADDRESS_NOT_AVAILABLE", 422);
    const { isDefault: _default, ...address } = row;
    return salesDocumentAddressSnapshot.parse({
      ...address,
      name: directory.name,
    });
  }

  const manualRecipient = suppliedRecipient ?? previous?.recipient;
  const previousRecipient = previous?.recipient;
  const manualBillingOverride =
    selection?.billing === undefined &&
    suppliedRecipient &&
    previousRecipient &&
    (suppliedRecipient.name !== previousRecipient.name ||
      suppliedRecipient.address !== previousRecipient.address ||
      suppliedRecipient.country !== previousRecipient.country);
  const billing = manualBillingOverride ? undefined : choose("billing");
  const shipping = choose("shipping");
  const recipient = billing
    ? {
        name: billing.name,
        address: formattedSalesDocumentAddress(billing),
        country: billing.countryCode,
      }
    : manualRecipient;
  if (!recipient) throw new DomainError("OFFER_RECIPIENT_REQUIRED", 422);
  const destination = shipping
    ? (suppliedDestination ??
      saleDestination.parse({
        kind: "delivery",
        country: shipping.countryCode,
      }))
    : suppliedDestination;
  assertDocumentShippingDestination(shipping, destination);
  return {
    recipient,
    destination,
    documentAddresses: billing || shipping ? { billing, shipping } : undefined,
  };
}
