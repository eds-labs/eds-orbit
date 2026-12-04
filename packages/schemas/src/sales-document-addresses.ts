import { z } from "zod";

export const salesDocumentAddressKind = z.enum(["main", "billing", "shipping"]);

export const salesDocumentAddress = z.strictObject({
  id: z.uuid(),
  kind: salesDocumentAddressKind,
  label: z.string().nullable(),
  street: z.string(),
  houseNumber: z.string().nullable(),
  extra: z.string().nullable(),
  postalCode: z.string(),
  city: z.string(),
  region: z.string().nullable(),
  countryCode: z.string().regex(/^[A-Z]{2}$/),
  isDefault: z.boolean(),
});

export const salesDocumentAddressSnapshot = salesDocumentAddress
  .omit({ isDefault: true })
  .extend({ name: z.string() });

export const salesDocumentAddresses = z.strictObject({
  billing: salesDocumentAddressSnapshot.optional(),
  shipping: salesDocumentAddressSnapshot.optional(),
});

export const salesDocumentAddressChoices = z.strictObject({
  version: z.int().positive(),
  name: z.string(),
  items: z.array(salesDocumentAddress).max(100),
  hasMore: z.boolean(),
});

const selection = z.union([z.uuid(), z.literal("default"), z.null()]);
export const salesDocumentAddressSelection = z.strictObject({
  version: z.int().positive().optional(),
  billing: selection.optional(),
  shipping: selection.optional(),
});

export type SalesDocumentAddress = z.infer<typeof salesDocumentAddress>;
export type SalesDocumentAddressSnapshot = z.infer<
  typeof salesDocumentAddressSnapshot
>;
export type SalesDocumentAddresses = z.infer<typeof salesDocumentAddresses>;
export type SalesDocumentAddressChoices = z.infer<
  typeof salesDocumentAddressChoices
>;

export function defaultSalesDocumentAddress(
  items: SalesDocumentAddress[],
  purpose: "billing" | "shipping",
) {
  return (
    items.find(({ isDefault, kind }) => isDefault && kind === purpose) ??
    (purpose === "billing"
      ? items.find(({ isDefault, kind }) => isDefault && kind === "main")
      : undefined)
  );
}

export function formattedSalesDocumentAddress(
  address: Pick<
    SalesDocumentAddress,
    "street" | "houseNumber" | "extra" | "postalCode" | "city" | "region"
  >,
) {
  return [
    [address.street, address.houseNumber].filter(Boolean).join(" "),
    address.extra,
    [address.postalCode, address.city].filter(Boolean).join(" "),
    address.region,
  ]
    .filter(Boolean)
    .join("\n");
}
