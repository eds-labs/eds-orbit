import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  salesQuantityToBaseUnits,
  type SalesQuantity,
  type SalesQuantitySnapshot,
  type SalesUnitFactor,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import { canTrackStock } from "./article-policy.ts";
import { offerUnitSource } from "./service.ts";
import { articleUnits, salesUnitOptions } from "./units.ts";

type Reference = { itemId?: string | null; articleId?: string | null };
type Selection = {
  quantity: SalesQuantity;
  unit?: string;
  unitCode?: string;
  previousUnit?: string;
};

function snapshot(
  quantity: SalesQuantity,
  factor: SalesUnitFactor,
  tracked: boolean,
): SalesQuantitySnapshot {
  const baseQuantity = tracked
    ? salesQuantityToBaseUnits(quantity, factor.numerator, factor.denominator)
    : null;
  if (tracked && baseQuantity === null)
    throw new DomainError("NONREPRESENTABLE_INTEGER_BASE_QUANTITY", 422);
  return { ...factor, baseQuantity };
}

function identity(unitCode: string): SalesUnitFactor {
  return { unitCode, baseUnitCode: unitCode, numerator: "1", denominator: "1" };
}

function unitMismatch(): never {
  throw new DomainError("SALES_LINE_UNIT_MISMATCH", 422);
}

/** Snapshot a scoped Inventory sale conversion, or reuse the committed factor of an unchanged line. */
export async function resolveSalesUnitSnapshot(
  tx: DbTx,
  s: Scope,
  reference: Reference,
  { quantity, unit, unitCode, previousUnit }: Selection,
  previous?: SalesQuantitySnapshot,
): Promise<SalesQuantitySnapshot> {
  const { itemId, articleId } = reference;
  const catalog = Boolean(itemId || articleId);
  if (
    previous &&
    (unitCode
      ? unitCode === previous.unitCode
      : catalog || !unit || unit === previous.unitCode)
  ) {
    const { baseQuantity, ...factor } = previous;
    if (
      unit &&
      unit !== previousUnit &&
      unit !== factor.unitCode &&
      unit !== factor.baseUnitCode
    )
      return unitMismatch();
    return snapshot(quantity, factor, baseQuantity !== null);
  }

  if (!catalog) {
    if (unit && unitCode && unit !== unitCode) return unitMismatch();
    return snapshot(quantity, identity(unitCode ?? unit ?? "piece"), false);
  }
  if (itemId && articleId) return unitMismatch();
  const { article, legacyUnit } = await offerUnitSource(
    tx,
    s,
    itemId ? { itemId } : { articleId: articleId! },
  );
  const isSet = article.articleType === "bundle";
  const options = salesUnitOptions(
    article,
    isSet ? [] : await articleUnits(tx, s, article.id),
    legacyUnit,
  );
  const selected = options.units.find(
    (option) => option.unitCode === (unitCode ?? options.baseUnitCode),
  );
  if (
    !selected ||
    (unit &&
      unit !== legacyUnit &&
      unit !== options.baseUnitCode &&
      unit !== selected.unitCode)
  )
    return unitMismatch();

  return snapshot(quantity, selected, canTrackStock(article) || isSet);
}
