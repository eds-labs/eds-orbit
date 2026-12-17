import { z } from "zod";
import { offerSetSnapshot, setSnapshot } from "./inventory-bundles.ts";
import {
  wholeSalesQuantity,
  type SalesQuantity,
} from "../../module-contracts/src/sales-quantities.ts";
import type { recallImpactItem } from "./inventory-regulatory.ts";

export type RecallImpactItem = z.infer<typeof recallImpactItem>;
export type Affected = RecallImpactItem["affected"][number];

export const recordedPositions = z.array(
  z.object({ lineId: z.uuid(), quantity: z.int().positive() }),
);
export function matchRecordedLine(
  articleIds: Set<string>,
  articleId: string | null,
  lineId: string,
  quantity: SalesQuantity,
  storedSet: unknown,
  position?: number,
  source: "offer" | "warehouse" = "warehouse",
): Affected[] {
  const match: Affected[] = [];
  if (articleId && articleIds.has(articleId))
    match.push({
      articleId,
      lineId,
      position,
      source: "article",
      quantity: String(quantity),
    });
  if (storedSet == null) return match;
  const result = (
    source === "offer" ? offerSetSnapshot : setSnapshot
  ).safeParse(storedSet);
  const whole = wholeSalesQuantity(quantity);
  if (result.success && whole !== null) {
    for (const component of result.data.components) {
      if (articleIds.has(component.articleId))
        match.push({
          articleId: component.articleId,
          lineId,
          position,
          source: "set_component",
          quantity: String(BigInt(component.quantityPerSet) * BigInt(whole)),
        });
    }
  }
  return match;
}
