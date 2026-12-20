import { z } from "zod";

export const packagingType = z.enum(["carton", "pallet", "envelope"]);
const dimension = z.int().positive().max(100_000);
const positiveGrams = z.int().positive().max(2_147_483_647);
const costAmount = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/)
  .nullable();
const costCurrency = z
  .string()
  .regex(/^[A-Z]{3}$/)
  .nullable();
const version = z.int().positive().max(2_147_483_646);
const unitCode = z.string().trim().min(1).max(64);

const packagingFields = z.strictObject({
  name: z.string().trim().min(1).max(120),
  type: packagingType,
  innerLengthMm: dimension,
  innerWidthMm: dimension,
  innerHeightMm: dimension,
  outerLengthMm: dimension,
  outerWidthMm: dimension,
  outerHeightMm: dimension,
  tareGrams: z.int().nonnegative().max(2_147_483_647),
  maxPayloadGrams: positiveGrams,
  costAmount,
  costCurrency,
  materialArticleId: z.uuid().toLowerCase().nullable(),
  trackMaterial: z.boolean(),
  compatibleServices: z.array(z.string().trim().min(1).max(250)).max(25),
});

const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{0,39}$/u);

function validatePackaging(
  input: z.infer<typeof packagingFields>,
  ctx: z.RefinementCtx,
) {
  for (const axis of ["Length", "Width", "Height"] as const) {
    if (input[`inner${axis}Mm`] > input[`outer${axis}Mm`]) {
      ctx.addIssue({
        code: "custom",
        path: [`inner${axis}Mm`],
        message: "Inner dimensions cannot exceed outer dimensions",
      });
    }
  }
  if ((input.costAmount === null) !== (input.costCurrency === null)) {
    ctx.addIssue({
      code: "custom",
      path: ["costCurrency"],
      message: "Price and currency must be supplied together",
    });
  }
  if (input.trackMaterial && input.materialArticleId === null) {
    ctx.addIssue({
      code: "custom",
      path: ["materialArticleId"],
      message: "Tracked material requires an article",
    });
  }
  if (
    new Set(input.compatibleServices).size !== input.compatibleServices.length
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["compatibleServices"],
      message: "Shipping services must be unique",
    });
  }
}

export const createPackagingInput = packagingFields
  .extend({ code })
  .superRefine(validatePackaging);
export const patchPackagingInput = packagingFields
  .extend({ active: z.boolean(), version })
  .superRefine(validatePackaging);
export const packagingView = packagingFields.extend({
  id: z.uuid(),
  code,
  active: z.boolean(),
  version,
});
export const packagingList = z.strictObject({
  items: z.array(packagingView),
  canManage: z.boolean(),
});
export const packagingPreferenceInput = z.strictObject({
  unitCode,
  packagingId: z.uuid().toLowerCase().nullable(),
});
export const packagingPreferenceList = z.strictObject({
  items: z.array(packagingPreferenceInput.extend({ packagingId: z.uuid() })),
});

const requestKey = z.string().trim().min(1).max(120);

export const selectShipmentPackagingInput = z.strictObject({
  requestKey,
  packagingId: z.uuid().toLowerCase(),
  version,
  manualReviewConfirmed: z.boolean(),
});

export const confirmShipmentPackagingInput = z.strictObject({
  requestKey,
  confirmed: z.literal(true),
  materialItemId: z.uuid().toLowerCase().optional(),
  traceId: z.uuid().toLowerCase().optional(),
});

export const undoShipmentPackagingInput = z.strictObject({
  requestKey,
  physicallyReturned: z.literal(true),
  reason: z.string().trim().min(1).max(250),
});

export const shipmentPackagingSnapshot = z.strictObject({
  packaging: packagingView,
  parcel: z.strictObject({
    lengthMm: dimension,
    widthMm: dimension,
    heightMm: dimension,
    weightGrams: positiveGrams,
  }),
  service: z.string(),
  manualReview: z.boolean(),
});
export const shipmentPackagingView = z.strictObject({
  id: z.uuid(),
  packagingId: z.uuid(),
  snapshot: shipmentPackagingSnapshot,
  confirmedAt: z.iso.datetime().nullable(),
  returnedAt: z.iso.datetime().nullable(),
  materialItemId: z.uuid().nullable(),
  consumptionMovementId: z.uuid().nullable(),
  returnMovementId: z.uuid().nullable(),
});
export const shipmentPackagingDetails = z.strictObject({
  selection: shipmentPackagingView.nullable(),
  recommendation: z.strictObject({
    status: z.enum(["recommended", "manual_review"]),
    reason: z.string().nullable(),
    packagingId: z.uuid().nullable(),
  }),
  canChange: z.boolean(),
  canUndo: z.boolean(),
  materialPositions: z.array(
    z.strictObject({
      itemId: z.uuid(),
      available: z.int().nonnegative(),
      traceRequired: z.boolean(),
      locationCode: z.string().nullable(),
      warehouseCode: z.string().nullable(),
    }),
  ),
});
export type Packaging = z.infer<typeof packagingView>;
export type CreatePackagingInput = z.infer<typeof createPackagingInput>;
export type PatchPackagingInput = z.infer<typeof patchPackagingInput>;
export type PackagingPreferenceInput = z.infer<typeof packagingPreferenceInput>;
export type ShipmentPackagingSnapshot = z.infer<
  typeof shipmentPackagingSnapshot
>;
export type ShipmentPackagingDetails = z.infer<typeof shipmentPackagingDetails>;
export type SelectShipmentPackagingInput = z.infer<
  typeof selectShipmentPackagingInput
>;
export type ConfirmShipmentPackagingInput = z.infer<
  typeof confirmShipmentPackagingInput
>;
export type UndoShipmentPackagingInput = z.infer<
  typeof undoShipmentPackagingInput
>;
