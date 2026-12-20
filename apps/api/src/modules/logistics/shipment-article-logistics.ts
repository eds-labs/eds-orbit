import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { ProductOperationAssessment } from "../../../../../packages/schemas/src/inventory-regulatory.ts";
import type { ShipmentOperationAssessment } from "../../../../../packages/schemas/src/shipment-article-logistics.ts";
import { shipmentArticleLogistics } from "../inventory/contract.ts";
import type { shipmentRegulatoryItems } from "../sales/contract.ts";
import { parcelIsolationIssue } from "./parcel-lines.ts";
import { readShippingClassesForShipment } from "./shipping-classes.ts";

type ShipmentItems = Awaited<ReturnType<typeof shipmentRegulatoryItems>>;
type Profiles = Awaited<ReturnType<typeof shipmentArticleLogistics>>;

function totalWeight(
  physicalItems: ShipmentItems["physicalItems"],
  profiles: Profiles,
  field: "netWeightGrams" | "shippingWeightGrams",
) {
  let total = 0n;
  for (const { articleId, quantity } of physicalItems) {
    const weight = profiles.get(articleId)?.[field];
    if (weight == null || !quantity || !/^[1-9]\d*$/.test(quantity))
      return null;
    total += BigInt(weight) * BigInt(quantity);
  }
  return total > 0n && total <= BigInt(Number.MAX_SAFE_INTEGER)
    ? Number(total)
    : null;
}

export async function assessShipmentArticleLogistics(
  tx: DbTx,
  scope: Scope,
  assessment: ProductOperationAssessment,
  { items, physicalItems, hasUnidentifiedItems, lineArticles }: ShipmentItems,
): Promise<ShipmentOperationAssessment> {
  const articleIds = [...new Set(items.map(({ articleId }) => articleId))];
  const profiles = await shipmentArticleLogistics(tx, scope, articleIds);
  const classIds = [
    ...new Set(
      [...profiles.values()].flatMap(({ shippingClassId }) =>
        shippingClassId ? [shippingClassId] : [],
      ),
    ),
  ];
  const classes = await readShippingClassesForShipment(tx, scope, classIds);
  const issues: ProductOperationAssessment["issues"] = [];
  const articles = articleIds.map((articleId) => {
    const profile = profiles.get(articleId);
    const shippingClassId = profile?.shippingClassId ?? null;
    const shippingClass = shippingClassId
      ? classes.get(shippingClassId)
      : undefined;
    if (shippingClassId && !shippingClass?.active) {
      issues.push({
        code: "SHIPMENT_CLASS_UNAVAILABLE",
        articleId,
        sourceId: shippingClassId,
      });
    } else if (shippingClass && shippingClass.kind !== "standard") {
      // Only a trusted carrier capability can permit a special class. The
      // Standardlager carrier registry does not provide that capability yet.
      issues.push({
        code: "SHIPMENT_CLASS_CAPABILITY_REQUIRED",
        articleId,
        sourceId: shippingClass.id,
      });
    }
    return {
      articleId,
      shippingClassId,
      classKind: shippingClass?.kind ?? null,
      separatelyShipped: profile?.separatelyShipped ?? false,
      lengthMm: profile?.lengthMm ?? null,
      widthMm: profile?.widthMm ?? null,
      heightMm: profile?.heightMm ?? null,
      volumeMm3: profile?.volumeMm3 ?? null,
    };
  });

  const explicitlySeparate = new Set(
    articles.flatMap(({ articleId, separatelyShipped }) => separatelyShipped ? [articleId] : []),
  );
  const isolation = parcelIsolationIssue(lineArticles, explicitlySeparate);
  if (isolation) issues.push(isolation);

  return {
    ...assessment,
    configured: assessment.configured || classIds.length > 0 || explicitlySeparate.size > 0,
    decision: issues.length ? "blocked" : assessment.decision,
    issues: [...assessment.issues, ...issues],
    articleLogistics: {
      measurementBasis: "article_base_unit",
      netWeightGrams: hasUnidentifiedItems
        ? null
        : totalWeight(physicalItems, profiles, "netWeightGrams"),
      shippingWeightGrams: hasUnidentifiedItems
        ? null
        : totalWeight(physicalItems, profiles, "shippingWeightGrams"),
      articles,
    },
  };
}
