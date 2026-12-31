import { z } from "zod";
import { shippingAddress } from "./customer-shipping.ts";

const id = z.uuid().toLowerCase();
const nullableId = id.nullable();
const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{0,39}$/u);
const name = z.string().trim().min(1).max(120);
const nullableText = z.string().trim().min(1).max(250).nullable();
const fields = { code, name };
const version = z.int().positive().max(2_147_483_646);
const record = { id, version, active: z.boolean() };

export const shippingEnvironment = z.enum(["manual", "test", "live"]);
export const shippingConnectionEnvironment = z.enum(["test", "live"]);
export const shippingMethodType = z.enum([
  "standard",
  "express",
  "freight",
  "pickup",
]);
export const shippingDispatchMode = z.enum([
  "manual",
  "external",
  "api",
  "pickup",
]);
export const shippingCapabilities = z.strictObject({
  tracking: z.boolean(),
  pdfLabel: z.boolean(),
  insurance: z.boolean(),
});
const product = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:/ -]{0,119}$/u);
const template = z.string().trim().min(1).max(1000).nullable();
const amount = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/u)
  .nullable();
const currency = z
  .string()
  .regex(/^[A-Z]{3}$/u)
  .nullable();
const labelFormat = z.literal("pdf").nullable();

const carrierFields = { logoFileId: nullableId, trackingUrlTemplate: template };
const accountFields = {
  carrierId: id,
  customerNumber: nullableText,
  contractReference: nullableText,
  connectionId: nullableId,
  environment: shippingEnvironment,
  productCodes: z
    .array(product)
    .max(100)
    .refine((codes) => new Set(codes).size === codes.length),
  capabilities: shippingCapabilities,
};
const senderFields = { address: shippingAddress };
const methodFields = {
  type: shippingMethodType,
  dispatchMode: shippingDispatchMode.nullish(),
  carrierId: nullableId.optional(),
  warehouseId: nullableId.optional(),
  customerInformation: template.optional(),
  accountId: nullableId,
  senderProfileId: id,
  productCode: product.nullable(),
  baseAmount: amount,
  baseCurrency: currency,
  taxClassId: nullableId,
  transitDays: z.int().nonnegative().max(365).nullable(),
  insuranceText: nullableText,
  trackingRequired: z.boolean(),
  weightRequired: z.boolean().optional(),
  mailEnabled: z.boolean(),
  labelFormat,
  defaultPackagingId: nullableId,
};

export const createShippingCarrier = z.strictObject({
  ...fields,
  ...carrierFields,
});
export const patchShippingCarrier = z.strictObject({
  name,
  ...carrierFields,
  version,
  active: z.boolean(),
});
export const shippingCarrierView = createShippingCarrier.extend(record);
const shippingAccount = z.strictObject({
  ...fields,
  ...accountFields,
});
function validAccountEnvironment({
  environment,
  connectionId,
  productCodes,
}: Pick<
  z.infer<typeof shippingAccount>,
  "environment" | "connectionId" | "productCodes"
>) {
  return environment === "manual"
    ? connectionId === null
    : productCodes.length > 0;
}
export const createShippingAccount = shippingAccount.refine(
  validAccountEnvironment,
);
export const patchShippingAccount = z
  .strictObject({
    name,
    ...accountFields,
    version,
    active: z.boolean(),
  })
  .refine(validAccountEnvironment);
export const shippingAccountView = shippingAccount.extend(record);
export const shippingAccountConnectionQuery = z.strictObject({
  carrierId: id,
  environment: shippingConnectionEnvironment,
});
export const shippingAccountConnectionOptions = z.strictObject({
  items: z.array(z.strictObject({ id, label: z.string() })),
});
export const createShippingSender = z.strictObject({
  ...fields,
  ...senderFields,
});
export const patchShippingSender = z.strictObject({
  name,
  ...senderFields,
  version,
  active: z.boolean(),
});
export const shippingSenderView = createShippingSender.extend(record);
export const createShippingMethod = z.strictObject({
  ...fields,
  ...methodFields,
});
export const patchShippingMethod = z.strictObject({
  name,
  ...methodFields,
  version,
  active: z.boolean(),
});
export const shippingMethodView = createShippingMethod.extend(record);

export const shippingMethodSnapshot = z.strictObject({
  methodId: id,
  methodVersion: version,
  methodCode: code,
  methodName: name,
  type: shippingMethodType,
  dispatchMode: shippingDispatchMode.optional(),
  warehouseId: nullableId.optional(),
  customerInformation: template.optional(),
  carrierId: nullableId,
  carrierCode: code.nullable(),
  carrierName: name.nullable(),
  accountId: nullableId,
  accountVersion: version.nullable(),
  environment: shippingEnvironment.nullable(),
  productCode: product.nullable(),
  senderProfileId: id,
  senderProfileVersion: version,
  sender: shippingAddress,
  baseAmount: amount,
  baseCurrency: currency,
  taxClassId: nullableId,
  transitDays: methodFields.transitDays,
  insuranceText: nullableText,
  trackingRequired: z.boolean(),
  trackingUrlTemplate: template,
  weightRequired: z.boolean().default(true),
  mailEnabled: z.boolean(),
  labelFormat,
  defaultPackagingId: nullableId,
  capabilities: shippingCapabilities,
});

export type ShippingMethodSnapshot = z.infer<typeof shippingMethodSnapshot>;
