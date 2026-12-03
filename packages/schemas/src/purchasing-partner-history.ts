import { z } from "zod";
import { purchaseOrderSummary } from "./purchasing-orders.ts";
import { sourcePrice } from "./purchasing.ts";

const day = z.iso.date().refine((value) => !value.startsWith("0000-"));
const timestamp = z.iso
  .datetime()
  .refine((value) => !value.startsWith("0000-"));
const id = z.uuid();
const limit = z.coerce.number().int().min(1).max(100).default(25);
const period = z.strictObject({
  from: day.optional(),
  through: day.optional(),
});
const validPeriod = ({ from, through }: z.output<typeof period>) =>
  !from || !through || from <= through;

export const purchasingPartnerOrdersQuery = z
  .strictObject({
    limit,
    afterIssuedAt: timestamp.optional(),
    afterId: id.optional(),
  })
  .refine(
    ({ afterIssuedAt, afterId }) => Boolean(afterIssuedAt) === Boolean(afterId),
  );

export const purchasingPartnerOrdersView = z.strictObject({
  items: z
    .array(
      purchaseOrderSummary.pick({
        id: true,
        supplierId: true,
        number: true,
        issuedAt: true,
        promisedDeliveryOn: true,
        status: true,
      }),
    )
    .max(100),
  next: z.strictObject({ issuedAt: timestamp, id }).nullable(),
});

export const purchasingPartnerPriceHistoryQuery = period
  .extend({ limit, afterDay: day.optional(), afterId: id.optional() })
  .refine(validPeriod)
  .refine(({ afterDay, afterId }) => Boolean(afterDay) === Boolean(afterId));

export const purchasingPriceRevisionView = sourcePrice.extend({
  supplierId: id,
  sourceId: id,
  articleId: id,
  supplierSku: z.string(),
});

export const purchasingPartnerPriceHistoryView = z.strictObject({
  items: z.array(purchasingPriceRevisionView).max(100),
  next: z.strictObject({ day, id }).nullable(),
});

export type PurchasingPriceRevision = z.output<
  typeof purchasingPriceRevisionView
>;

export const purchasingPartnerReliabilityQuery = period.refine(validPeriod);

export const purchasingPartnerReliabilityView = z.strictObject({
  asOf: timestamp,
  from: day.nullable(),
  through: day.nullable(),
  eligibleOrders: z.int().nonnegative(),
  onTimeOrders: z.int().nonnegative(),
  lateOrders: z.int().nonnegative(),
  overduePartialOrders: z.int().nonnegative(),
  overdueUnreceivedOrders: z.int().nonnegative(),
  excludedCancelledOrders: z.int().nonnegative(),
  excludedUndatedOrders: z.int().nonnegative(),
  onTimeRateBps: z.int().min(0).max(10_000).nullable(),
});

export type PurchasingPartnerOrders = z.output<
  typeof purchasingPartnerOrdersView
>;
export type PurchasingPartnerPriceHistory = z.output<
  typeof purchasingPartnerPriceHistoryView
>;
export type PurchasingPartnerReliability = z.output<
  typeof purchasingPartnerReliabilityView
>;
