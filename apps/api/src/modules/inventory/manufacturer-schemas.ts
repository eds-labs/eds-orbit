import { z } from "zod";

const uuid = z.uuid();
const inputUuid = uuid.transform((value) => value.toLowerCase());
export const directoryText = (limit: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(limit)
    .refine((value) => !value.includes("\0"));
const optionalText = (limit: number) => directoryText(limit).nullable();
const website = directoryText(500)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        (url.protocol === "https:" || url.protocol === "http:") &&
        !url.username &&
        !url.password
      );
    } catch {
      return false;
    }
  }, "An HTTP or HTTPS website is required")
  .nullable();
const version = z.int().positive().max(2_147_483_647);
const direction = z.enum(["asc", "desc"]);
const natural = (max: number, fallback: number) =>
  z
    .string()
    .regex(/^[1-9][0-9]*$/)
    .transform(Number)
    .pipe(z.int().max(max))
    .default(fallback);
const q = z
  .string()
  .trim()
  .max(500)
  .refine((value) => !value.includes("\0"))
  .default("");
const ids = z
  .array(inputUuid)
  .max(250)
  .refine((values) => new Set(values).size === values.length);
const memberId = directoryText(160);

export const addressKind = z.enum([
  "business",
  "registered",
  "postal",
  "shipping",
]);
export const contactKind = z.enum(["general", "contact", "support"]);
const addressFields = {
  kind: addressKind,
  street: directoryText(160),
  houseNumber: optionalText(24),
  extra: optionalText(160),
  postalCode: directoryText(24),
  city: directoryText(100),
  region: optionalText(100),
  countryCode: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{2}$/)
    .transform((value) => value.toUpperCase()),
};
const addressInput = z.strictObject({
  id: inputUuid.optional(),
  ...addressFields,
  houseNumber: addressFields.houseNumber.optional(),
  extra: addressFields.extra.optional(),
  region: addressFields.region.optional(),
});
const addressView = z.strictObject({
  id: uuid,
  ...addressFields,
  countryCode: z.string().regex(/^[A-Z]{2}$/),
});
const contactFields = {
  kind: contactKind,
  name: optionalText(160),
  department: optionalText(100),
  jobTitle: optionalText(100),
  email: directoryText(254).pipe(z.email()).nullable(),
  phone: optionalText(64),
  preferred: z.boolean(),
};
const contactInput = z
  .strictObject({
    id: inputUuid.optional(),
    ...contactFields,
    name: contactFields.name.optional(),
    department: contactFields.department.optional(),
    jobTitle: contactFields.jobTitle.optional(),
    email: contactFields.email.optional(),
    phone: contactFields.phone.optional(),
    preferred: contactFields.preferred.default(false),
  })
  .refine(
    ({ name, email, phone }) => Boolean(name || email || phone),
    "A contact needs a name, email or phone",
  );
const contactView = z.strictObject({ id: uuid, ...contactFields });
const distinctExplicitIds = (rows: { id?: string }[]) => {
  const values = rows.flatMap(({ id }) => (id === undefined ? [] : [id]));
  return new Set(values).size === values.length;
};
const manufacturerFields = {
  displayName: optionalText(160).optional(),
  website: website.optional(),
  description: optionalText(4000).optional(),
  active: z.boolean().optional(),
  responsibleUserId: memberId.nullable().optional(),
  addresses: z
    .array(addressInput)
    .max(30)
    .refine(distinctExplicitIds)
    .optional(),
  contacts: z
    .array(contactInput)
    .max(50)
    .refine(distinctExplicitIds)
    .refine(
      (rows) => rows.filter(({ preferred }) => preferred).length <= 1,
      "A partner may have one preferred contact",
    )
    .optional(),
  brandIds: ids.optional(),
};
export const createManufacturer = z
  .strictObject({
    ...manufacturerFields,
    partnerId: inputUuid.optional(),
    partnerName: directoryText(160).optional(),
    confirmDistinctPartner: z.boolean().optional(),
  })
  .refine(
    (value) => Boolean(value.partnerId) !== Boolean(value.partnerName),
    "Select or create the shared partner",
  )
  .refine(
    (value) => !value.confirmDistinctPartner || value.partnerName !== undefined,
    "Confirmation applies to a new partner only",
  );
export const patchManufacturer = z
  .strictObject({ ...manufacturerFields, version })
  .refine(
    ({ version: _version, ...changes }) => Object.keys(changes).length > 0,
  );
const brandFields = {
  name: directoryText(160),
  ownerPartnerId: inputUuid.nullable().optional(),
  website: website.optional(),
  description: optionalText(4000).optional(),
  active: z.boolean().optional(),
  manufacturerIds: ids.optional(),
};
export const createBrand = z.strictObject(brandFields);
export const patchBrand = z
  .strictObject({ ...brandFields, name: brandFields.name.optional(), version })
  .refine(
    ({ version: _version, ...changes }) => Object.keys(changes).length > 0,
  );

export const manufacturerSort = z.enum([
  "name",
  "partnerName",
  "countryCode",
  "email",
  "phone",
  "articleCount",
  "brandCount",
  "active",
]);
export const brandSort = z.enum([
  "name",
  "ownerName",
  "articleCount",
  "manufacturerCount",
  "active",
]);
const queryFields = {
  q: q,
  active: z.enum(["true", "false"]).optional(),
  page: natural(1_000_000, 1),
  pageSize: natural(100, 25),
  direction: direction.default("asc"),
};
export const manufacturerQuery = z.strictObject({
  ...queryFields,
  sort: manufacturerSort.default("name"),
  brandId: inputUuid.optional(),
});
export const brandQuery = z.strictObject({
  ...queryFields,
  sort: brandSort.default("name"),
  manufacturerId: inputUuid.optional(),
});
export const manufacturerPartnerQuery = z.strictObject({ q });

const commonView = {
  id: uuid,
  name: z.string(),
  website: z.string().nullable(),
  description: z.string().nullable(),
  active: z.boolean(),
  logoFileId: uuid.nullable(),
  version,
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
  articleCount: z.int().nonnegative(),
};
export const manufacturerRow = z.strictObject({
  ...commonView,
  partnerId: uuid,
  partnerName: z.string(),
  displayName: z.string().nullable(),
  responsibleUserId: memberId.nullable(),
  countryCode: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  brandCount: z.int().nonnegative(),
});
export const manufacturerView = manufacturerRow.extend({
  addresses: z.array(addressView),
  contacts: z.array(contactView),
  brandIds: z.array(uuid),
});
export const brandRow = z.strictObject({
  ...commonView,
  ownerPartnerId: uuid.nullable(),
  ownerName: z.string().nullable(),
  manufacturerCount: z.int().nonnegative(),
});
export const brandView = brandRow.extend({ manufacturerIds: z.array(uuid) });
function page<Row extends z.ZodType>(row: Row) {
  return z.strictObject({
    items: z.array(row),
    total: z.int().nonnegative(),
    page: z.int().positive(),
    pageSize: z.int().positive(),
  });
}
export const manufacturerPage = page(manufacturerRow);
export const brandPage = page(brandRow);
export const manufacturerPartnerView = z.strictObject({
  items: z.array(z.strictObject({ id: uuid, name: z.string() })),
});
export const manufacturerMemberView = z.strictObject({
  items: z.array(z.strictObject({ userId: memberId, name: z.string() })),
});

export type ManufacturerCreate = z.infer<typeof createManufacturer>;
export type ManufacturerPatch = z.infer<typeof patchManufacturer>;
export type BrandCreate = z.infer<typeof createBrand>;
export type BrandPatch = z.infer<typeof patchBrand>;
export type ManufacturerQuery = z.infer<typeof manufacturerQuery>;
export type BrandQuery = z.infer<typeof brandQuery>;
export type ManufacturerRow = z.infer<typeof manufacturerRow>;
export type BrandRow = z.infer<typeof brandRow>;
export type AddressInput = z.infer<typeof addressInput>;
export type ContactInput = z.infer<typeof contactInput>;

function directoryPreference(sort: typeof manufacturerSort | typeof brandSort) {
  const shape = z.strictObject({
    columns: z
      .array(
        z.strictObject({
          id: sort,
          visible: z.boolean(),
          width: z.int().min(80).max(600),
        }),
      )
      .max(sort.options.length)
      .refine(
        (columns) =>
          columns.some((column) => column.visible) &&
          new Set(columns.map((column) => column.id)).size === columns.length,
      ),
    sort: z.strictObject({ id: sort, direction }),
  });
  return z.strictObject({ preference: shape.nullable() });
}
export const manufacturerPreference = directoryPreference(manufacturerSort);
export const brandPreference = directoryPreference(brandSort);
