import { z } from "zod";

export const storedParcelPositions = z.array(
  z.object({
    lineId: z.uuid().toLowerCase(),
    quantity: z.int().positive(),
  }),
);

export const shipmentParcelLines = z.strictObject({
  items: z.array(
    z.strictObject({
      lineId: z.uuid(),
      description: z.string(),
      unitCode: z.string().nullable(),
      deliveredQuantity: z.int().nonnegative(),
      assignedQuantity: z.int().nonnegative(),
      remainingQuantity: z.int().nonnegative(),
      separatelyShipped: z.boolean(),
      separateSetConflict: z.boolean(),
    }),
  ),
});
export type ShipmentParcelLines = z.infer<typeof shipmentParcelLines>;
