import { z } from "zod";

export const articleLogisticsId = z.uuid().toLowerCase();
const unitCode = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);
const dimension = z.int().positive().max(100_000).nullable();
const weight = z.int().positive().max(2_147_483_647).nullable();
const volume = z.int().positive().max(1_000_000_000_000_000).nullable();
const baseQuantity = z.int().positive().max(2_147_483_647);
const dimensions = {
  lengthMm: dimension,
  widthMm: dimension,
  heightMm: dimension,
};
const fields = {
  ...dimensions,
  netWeightGrams: weight,
  shippingWeightGrams: weight,
  shippingClassId: articleLogisticsId.nullable(),
  separatelyShipped: z.boolean(),
};
const version = z.int().nonnegative().max(2_147_483_647);
const inputVersion = version.max(2_147_483_646);
const logisticsProfileFields = z.strictObject(fields);
const validWeight = ({
  netWeightGrams,
  shippingWeightGrams,
}: z.infer<typeof logisticsProfileFields>) =>
  netWeightGrams === null ||
  shippingWeightGrams === null ||
  shippingWeightGrams >= netWeightGrams;

export const logisticsPackageInput = z.strictObject({
  unitCode,
  level: z.enum(["carton", "pallet"]),
  containsUnitCode: unitCode.nullable(),
  ...dimensions,
  shippingWeightGrams: weight,
});
const logisticsPackage = logisticsPackageInput.extend({
  volumeMm3: volume,
  baseQuantity,
});
export const articleLogisticsSummary = z.strictObject({
  ...fields,
  volumeMm3: volume,
});
export const variantGroupLogistics = articleLogisticsSummary.extend({
  groupId: articleLogisticsId,
  version,
});
export const variantGroupLogisticsInput = z
  .strictObject({ ...fields, version: inputVersion })
  .refine(validWeight, { path: ["shippingWeightGrams"] });
export const articleLogistics = articleLogisticsSummary.extend({
  articleId: articleLogisticsId,
  version,
  groupId: articleLogisticsId.nullable(),
  inheritedFromGroupId: articleLogisticsId.nullable(),
  packages: z.array(logisticsPackage),
  unitOptions: z.array(
    z.strictObject({ unitCode, baseQuantity, gtins: z.array(z.string()) }),
  ),
});
export const articleLogisticsInput = z.union([
  z
    .strictObject({
      ...fields,
      version: inputVersion,
      packages: z.array(logisticsPackageInput).max(50),
    })
    .refine(validWeight, { path: ["shippingWeightGrams"] }),
  z.strictObject({ version: inputVersion, inherit: z.literal(true) }),
]);

export type ArticleLogistics = z.infer<typeof articleLogistics>;
export type ArticleLogisticsSummary = z.infer<typeof articleLogisticsSummary>;
export type ArticleLogisticsInput = z.infer<typeof articleLogisticsInput>;
export type VariantGroupLogisticsInput = z.infer<
  typeof variantGroupLogisticsInput
>;
export type LogisticsPackageInput = z.infer<typeof logisticsPackageInput>;
