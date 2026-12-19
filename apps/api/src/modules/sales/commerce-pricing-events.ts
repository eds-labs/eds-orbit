import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { publishEvent } from "../../platform/events/events.ts";

export const SALES_COMMERCE_PRICE_CHANGED = "sales.commerce_price.changed";

type PriceChange = {
  kind: "list" | "rule" | "derivation" | "variant_policy";
  id: string;
  revisionId: string;
  version: number;
  articleId?: string;
  variantGroupId?: string;
  listId?: string;
  channelId?: string;
};

export async function recordCommercePriceChange(
  tx: DbTx,
  scope: Scope,
  change: PriceChange,
) {
  // Native revision writes are idempotent and all replays return before this
  // point. The platform records the event in the same project transaction.
  const { id, ...data } = change;
  await publishEvent(tx, scope, {
    type: SALES_COMMERCE_PRICE_CHANGED,
    origin: "sales",
    subject: { type: `sales.price_${change.kind}`, id },
    actor: { kind: "user", id: scope.userId },
    data,
  });
}
