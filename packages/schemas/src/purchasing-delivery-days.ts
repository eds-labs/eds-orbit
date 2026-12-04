import { z } from "zod";
import { purchaseOrderReleasePreview } from "./purchasing-order-minimum.ts";
import { purchaseOrderAgreement } from "./purchasing-supplier-agreement.ts";

export const isoWeekdays = [1, 2, 3, 4, 5, 6, 7] as const;
export type IsoWeekday = (typeof isoWeekdays)[number];

const version = z.int().positive().max(2_147_483_647);
const supplierDeliveryWeekdays = z
  .array(z.literal(isoWeekdays))
  .min(1)
  .max(7)
  .refine((weekdays) => new Set(weekdays).size === weekdays.length);

export const supplierDeliveryDaysView = z.strictObject({
  version,
  deliveryWeekdays: supplierDeliveryWeekdays.nullable(),
});

export const supplierDeliveryDaysUpdate = supplierDeliveryDaysView;

export const stockPurchaseOrderReleasePreview =
  purchaseOrderReleasePreview.extend({
    deliveryWeekdays: supplierDeliveryWeekdays.nullable(),
    agreement: purchaseOrderAgreement.optional(),
  });

export const purchaseDeliverySchedule = z.strictObject({
  supplierVersion: version,
  deliveryWeekdays: supplierDeliveryWeekdays,
  exceptionAccepted: z.boolean(),
});

export type SupplierDeliveryWeekdays = z.output<
  typeof supplierDeliveryWeekdays
>;
export type SupplierDeliveryDaysView = z.output<
  typeof supplierDeliveryDaysView
>;
export type SupplierDeliveryDaysUpdate = z.output<
  typeof supplierDeliveryDaysUpdate
>;
export type StockPurchaseOrderReleasePreview = z.output<
  typeof stockPurchaseOrderReleasePreview
>;

export function isoWeekdayForDate(date: string): IsoWeekday {
  // A date-only purchase promise has no time or offset.
  const day = new Date(`${date}T00:00:00.000Z`).getUTCDay();
  const weekday = isoWeekdays[(day + 6) % isoWeekdays.length];
  if (!weekday) throw new RangeError("Invalid purchase delivery date");
  return weekday;
}
