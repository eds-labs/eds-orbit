import { z } from "zod";
import { articleLogisticsSummary } from "./inventory-article-logistics.ts";
import { productOperationAssessment } from "./inventory-regulatory.ts";
import { shippingClassKind } from "./logistics-shipping-classes.ts";

export const shipmentArticleLogisticsSummary = z.strictObject({
  measurementBasis: z.literal("article_base_unit"),
  netWeightGrams: z.int().positive().nullable(),
  shippingWeightGrams: z.int().positive().nullable(),
  articles: z.array(
    articleLogisticsSummary
      .omit({ netWeightGrams: true, shippingWeightGrams: true })
      .extend({
        articleId: z.uuid(),
        classKind: shippingClassKind.nullable(),
      }),
  ),
});

export const shipmentOperationAssessment = productOperationAssessment.extend({
  articleLogistics: shipmentArticleLogisticsSummary,
});

export type ShipmentArticleLogisticsSummary = z.infer<
  typeof shipmentArticleLogisticsSummary
>;
export type ShipmentOperationAssessment = z.infer<
  typeof shipmentOperationAssessment
>;
