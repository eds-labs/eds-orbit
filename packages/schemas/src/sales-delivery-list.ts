import { z } from "zod";

export const salesDeliveryKinds = ["delivery", "service", "direct"] as const;
export const salesDeliverySorts = [
  "reference",
  "orderReference",
  "deliveredOn",
  "kind",
] as const;

export const salesDeliveryListQuery = z.strictObject({
  q: z
    .string()
    .trim()
    .max(100)
    .regex(/^[^\x00]*$/u)
    .optional(),
  kind: z.enum(salesDeliveryKinds).optional(),
  sort: z.enum(salesDeliverySorts).default("deliveredOn"),
  direction: z.enum(["asc", "desc"]).default("desc"),
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const salesDeliveryListItem = z.strictObject({
  id: z.uuid(),
  reference: z.string(),
  orderId: z.uuid(),
  orderReference: z.string(),
  customerName: z.string().nullable().optional(),
  deliveredOn: z.iso.date(),
  orderRevision: z.int().positive().optional(),
  kind: z.enum(salesDeliveryKinds),
  sources: z
    .array(
      z.strictObject({
        orderId: z.uuid(),
        orderReference: z.string(),
        orderRevision: z.int().positive().optional(),
      }),
    )
    .min(2)
    .max(25)
    .optional(),
});

export const salesDeliveryListView = z.strictObject({
  items: z.array(salesDeliveryListItem),
  total: z.int().nonnegative(),
  page: z.int().positive(),
  pageSize: z.int().positive(),
});

export type SalesDeliveryKind = (typeof salesDeliveryKinds)[number];
export type SalesDeliverySort = (typeof salesDeliverySorts)[number];
export type SalesDeliveryList = z.output<typeof salesDeliveryListView>;
export type SalesDeliveryListItem = z.output<typeof salesDeliveryListItem>;
