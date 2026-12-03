import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { registeredPurchaseReplacementReceiptOrigin } from "../../platform/modules/contributions.ts";
import { DomainError } from "../../shared.ts";
import {
  appendCommittedPurchaseInbound,
  assertPurchaseReceiptAuthority,
} from "./purchase-receipts.ts";
import { purchaseReplacementKeyPrefix } from "./service.ts";

const receiptId = z.uuid().toLowerCase();

/** Receive against the persisted Purchasing authorization inside the project transaction. */
export async function postCommittedReplacementReceipt(
  tx: DbTx,
  scope: Scope,
  id: string,
) {
  await assertPurchaseReceiptAuthority(tx, scope);
  const parsed = receiptId.parse(id);
  const resolve = registeredPurchaseReplacementReceiptOrigin();
  if (!resolve)
    throw new DomainError("PURCHASE_REPLACEMENT_ORIGIN_UNAVAILABLE", 409);
  return appendCommittedPurchaseInbound(
    tx,
    scope,
    parsed,
    await resolve(tx, scope, parsed),
    {
      keyPrefix: purchaseReplacementKeyPrefix,
      referenceKind: "purchase_replacement_receipt",
      auditAction: "inventory.purchase.replacement.received",
    },
  );
}
