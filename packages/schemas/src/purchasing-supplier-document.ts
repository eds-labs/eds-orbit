import { z } from "zod";

export const supplierContactKind = z.enum([
  "sales",
  "inside_sales",
  "accounting",
  "support",
]);

export const supplierOrderingAddressKind = z.enum([
  "ordering",
  "main",
  "business",
]);

const partnerVersion = z.int().positive().max(2_147_483_647);

const supplierContact = z.strictObject({
  id: z.uuid(),
  kind: supplierContactKind,
  name: z.string().nullable(),
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  department: z.string().nullable(),
  jobTitle: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  mobile: z.string().nullable(),
  preferred: z.boolean(),
  preferredChannel: z.string().nullable(),
});

const supplierAddressFields = {
  label: z.string().nullable(),
  street: z.string(),
  houseNumber: z.string().nullable(),
  extra: z.string().nullable(),
  postalCode: z.string(),
  city: z.string(),
  region: z.string().nullable(),
  countryCode: z.string(),
  isDefault: z.boolean(),
};

const supplierOrderingAddress = z.strictObject({
  id: z.uuid(),
  kind: supplierOrderingAddressKind,
  ...supplierAddressFields,
});

const supplierReturnAddress = z.strictObject({
  id: z.uuid(),
  kind: z.literal("returns"),
  ...supplierAddressFields,
});

export const supplierReturnAddressOptions = z.strictObject({
  partnerVersion,
  addresses: z.array(supplierReturnAddress).max(25),
  hasMore: z.boolean(),
});

export const supplierReturnAddressSelection = z.strictObject({
  expectedPartnerVersion: partnerVersion,
  addressId: z.uuid().toLowerCase(),
});

export const supplierReturnAddressSnapshot = z.strictObject({
  partnerVersion,
  address: supplierReturnAddress.omit({ isDefault: true }),
});

export type SupplierReturnAddressOptions = z.output<
  typeof supplierReturnAddressOptions
>;
export type SupplierReturnAddressSelection = z.output<
  typeof supplierReturnAddressSelection
>;

export const supplierDocumentQuery = z.strictObject({
  q: z.string().trim().max(120).default(""),
});

export const supplierDocumentOptions = z.strictObject({
  partnerVersion,
  addresses: z.array(supplierOrderingAddress).max(25),
  contacts: z.array(supplierContact).max(25),
  hasMore: z.boolean(),
});

export const supplierDocumentSelection = z
  .strictObject({
    expectedPartnerVersion: partnerVersion,
    addressId: z.uuid().optional(),
    contactId: z.uuid().optional(),
  })
  .refine(({ addressId, contactId }) => !!addressId || !!contactId);

export const supplierDocumentSnapshotSchema = z.strictObject({
  partnerVersion,
  address: supplierOrderingAddress.optional(),
  contact: supplierContact.optional(),
});

export type SupplierDocumentQuery = z.output<typeof supplierDocumentQuery>;
export type SupplierDocumentOptions = z.output<typeof supplierDocumentOptions>;
export type SupplierDocumentSelection = z.output<
  typeof supplierDocumentSelection
>;
export type SupplierDocumentSnapshot = z.output<
  typeof supplierDocumentSnapshotSchema
>;
export type SupplierOrderingAddress = z.output<typeof supplierOrderingAddress>;
export type SupplierContact = z.output<typeof supplierContact>;
