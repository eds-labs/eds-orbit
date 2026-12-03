import { z } from "zod";
import { setSnapshot } from "./inventory-bundles.ts";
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
  quantity: number,
  storedSet: unknown,
  position?: number,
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
  const result = setSnapshot.safeParse(storedSet);
  if (result.success) {
    for (const component of result.data.components) {
      if (articleIds.has(component.articleId))
        match.push({
          articleId: component.articleId,
          lineId,
          position,
          source: "set_component",
          quantity: String(BigInt(component.quantityPerSet) * BigInt(quantity)),
        });
    }
  }
  return match;
}
