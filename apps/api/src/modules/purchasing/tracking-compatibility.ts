import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";

/** Only reveals whether the same project still has a native inbound commitment. */
export async function hasOpenStockPurchaseCommitment(
  tx: DbTx,
  { workspaceId, projectId }: Scope,
  articleId: string,
) {
  const [result] = await tx.$queryRaw<{ pending: boolean }[]>`
    WITH article_lines AS (
      SELECT line.id, line."workspaceId", line."projectId", line."orderId", line."orderedBaseQuantity"
      FROM "PurchasingOrderLine" line
      WHERE (line."workspaceId", line."projectId", line."articleId")
        = (${workspaceId}::uuid, ${projectId}::uuid, ${articleId}::uuid)
    )
    SELECT EXISTS (
      SELECT 1 FROM article_lines line
      WHERE line."orderedBaseQuantity" >
        COALESCE((
          SELECT sum(receipt."stockQuantity") FROM "PurchasingReceiptLine" receipt
          WHERE (receipt."workspaceId", receipt."projectId", receipt."orderId", receipt."orderLineId")
            = (line."workspaceId", line."projectId", line."orderId", line.id)
        ), 0) + COALESCE((
          SELECT sum(cancel."stockQuantity") FROM "PurchasingOrderCancellationLine" cancel
          WHERE (cancel."workspaceId", cancel."projectId", cancel."orderId", cancel."orderLineId")
            = (line."workspaceId", line."projectId", line."orderId", line.id)
        ), 0)
    ) OR EXISTS (
      SELECT 1 FROM article_lines line
      JOIN "PurchasingReceiptLine" receipt
        ON (receipt."workspaceId", receipt."projectId", receipt."orderId", receipt."orderLineId")
          = (line."workspaceId", line."projectId", line."orderId", line.id)
      JOIN "PurchasingSupplierReturnLine" returned
        ON (returned."workspaceId", returned."projectId", returned."orderId", returned."sourceReceiptLineId")
          = (receipt."workspaceId", receipt."projectId", receipt."orderId", receipt.id)
      JOIN "PurchasingReplacement" replacement
        ON (replacement."workspaceId", replacement."projectId", replacement."orderId", replacement."returnLineId")
          = (returned."workspaceId", returned."projectId", returned."orderId", returned.id)
      WHERE replacement."stockQuantity" > COALESCE((
        SELECT sum(posting."stockQuantity") FROM "PurchasingReplacementReceipt" posting
        WHERE (posting."workspaceId", posting."projectId", posting."orderId", posting."replacementId")
          = (replacement."workspaceId", replacement."projectId", replacement."orderId", replacement.id)
      ), 0)
    ) AS pending
  `;
  return result?.pending === true;
}
