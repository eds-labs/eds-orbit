import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  CommerceWorkspaceList, CommerceWorkspaceQuery, CommerceWorkspaceRow,
} from "../../../../../packages/schemas/src/commerce-workspace.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import { z } from "zod";
import { page, pageParams } from "../../platform/http/v1.ts";
import { registeredPermission } from "../../platform/modules/contributions.ts";
import { enabledModules } from "../../platform/modules/enforcement.ts";
import { DomainError, hash } from "../../platform/shared.ts";
import { effectiveRole } from "../../platform/tenancy/module-roles.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { channelStockEnabled } from "../inventory/contract.ts";
import { lifecycleEnabled } from "./lifecycle-methods.ts";
import { orderImportEnabled } from "./order-inbox.ts";
import { commerceNotFound } from "./records.ts";

const sql = Prisma.sql;
type ListRow = Omit<CommerceWorkspaceRow, "date" | "nextRetryAt"> & {
  date: Date | null;
  nextRetryAt: Date | null;
  sortKey: string;
};

export const lifecycleOwners = {
  method: "commerce", cancellation: "sales", return: "logistics",
  payment: "finance", fee: "finance", refund: "finance",
} as const;

export async function workspaceAccess(tx: DbTx, scope: Scope) {
  const modules = await enabledModules(tx, scope);
  return (key: string) => {
    const module = key.split(".")[0]!;
    const role = effectiveRole(scope, module);
    const permission = registeredPermission(key);
    return Boolean(modules.has(module) && role !== "none" && permission && can({ role }, permission));
  };
}

export function workspaceSyncStreams(allowed: Awaited<ReturnType<typeof workspaceAccess>>) {
  const config = loadConfig();
  const streams = ["channel-profile"];
  if (allowed("inventory.read")) {
    streams.push("article-listing");
    if (config.ORBIT_COMMERCE_CHANNEL_CONTENT === "true") streams.push("content");
    if (channelStockEnabled()) streams.push("stock");
  }
  if (config.ORBIT_COMMERCE_CHANNEL_PRICING === "true" && allowed("inventory.read") && allowed("sales.pricing.read")) streams.push("price");
  if (lifecycleEnabled() && orderImportEnabled()) {
    if (allowed("logistics.read")) streams.push("lifecycle-shipping_methods", "lifecycle-shipments", "lifecycle-returns");
    if (allowed("finance.read")) streams.push("lifecycle-payment_methods", "lifecycle-payments", "lifecycle-fees", "lifecycle-refunds");
    if (allowed("sales.read")) streams.push("lifecycle-cancellations");
  }
  return streams;
}

const noArticle = sql`NULL::uuid AS "articleId", NULL::uuid AS "listingId"`;
const noReceipt = sql`NULL::uuid AS "receiptId", NULL::text AS source`;
const noAmount = sql`NULL::int AS quantity, NULL::int AS revision`;
const noRetry = sql`NULL::timestamptz AS "nextRetryAt"`;

function stockRows(list: CommerceWorkspaceList, scope: Scope) {
  const tenant = sql`(${scope.workspaceId}::uuid, ${scope.projectId}::uuid)`;
  const article = sql`LEFT JOIN "InventoryArticle" item
    ON (item."workspaceId", item."projectId", item.id) = (base."workspaceId", base."projectId", base."articleId")`;
  const channel = sql`JOIN "CommerceChannel" channel
    ON (channel."workspaceId", channel."projectId", channel.id) = (base."workspaceId", base."projectId", base."channelId")`;
  if (list === "stock-rules") return sql`
    SELECT base.id::text, base."channelId", channel.name AS "channelName",
      coalesce(item.sku, channel.name) AS reference,
      CASE WHEN base."articleId" IS NULL THEN 'channel_default' ELSE 'article_override' END AS status,
      base."updatedAt" AS date, base."articleId", NULL::uuid AS "listingId",
      ${noReceipt}, NULL::text AS kind, NULL::text AS reason,
      NULL::int AS quantity, base.revision, ${noRetry}
    FROM "CommerceStockRule" base ${channel} ${article}
    WHERE (base."workspaceId", base."projectId") = ${tenant}`;
  if (list === "stock-allocations") return sql`
    SELECT base.id::text, base."channelId", channel.name AS "channelName", coalesce(item.sku, base.id::text) AS reference,
      CASE WHEN base."pendingReconciliation" THEN 'pending_reconciliation'
        WHEN base.quantity <= base."releasedQuantity" + base."transferredQuantity" THEN 'settled'
        ELSE 'allocated' END AS status,
      base."createdAt" AS date, base."articleId", base."listingId",
      ${noReceipt}, NULL::text AS kind, NULL::text AS reason,
      base.quantity, base.revision, ${noRetry}
    FROM "InventoryChannelAllocation" base ${channel} ${article}
    WHERE (base."workspaceId", base."projectId") = ${tenant}`;
  if (list === "reservations") return sql`
    SELECT receipt.id::text, base."channelId", channel.name AS "channelName",
      coalesce(receipt.evidence->>'externalOrderId', receipt.id::text) AS reference,
      CASE WHEN receipt.evidence->>'cancelOfRef' IS NOT NULL THEN 'reversed'
        WHEN handoff."receiptId" IS NOT NULL THEN 'native_bound' ELSE 'awaiting_native_handoff' END AS status,
      receipt."createdAt" AS date, base."articleId", base."listingId",
      receipt.id AS "receiptId", NULL::text AS source, NULL::text AS kind,
      receipt.evidence->>'externalLineId' AS reason,
      (receipt.evidence->>'quantity')::int AS quantity, NULL::int AS revision, ${noRetry}
    FROM "InventoryChannelAllocation" base ${channel}
    JOIN "InventoryChannelStockReceipt" receipt
      ON (receipt."workspaceId", receipt."projectId", receipt."channelId", receipt."allocationId")
       = (base."workspaceId", base."projectId", base."channelId", base.id)
    LEFT JOIN "InventoryChannelHandoff" handoff
      ON (handoff."workspaceId", handoff."projectId", handoff."receiptId")
       = (receipt."workspaceId", receipt."projectId", receipt.id)
    WHERE (base."workspaceId", base."projectId") = ${tenant} AND receipt.kind = 'consumption'`;
  return sql`
    SELECT base.id::text, base."channelId", channel.name AS "channelName",
      coalesce(item.sku, base.id::text) AS reference, 'pending_reconciliation' AS status,
      base."createdAt" AS date, base."articleId", base."listingId",
      ${noReceipt}, 'publication' AS kind, NULL::text AS reason, base.quantity, base.revision, ${noRetry}
    FROM "InventoryChannelAllocation" base ${channel} ${article}
    WHERE (base."workspaceId", base."projectId") = ${tenant} AND base."pendingReconciliation"
    UNION ALL
    SELECT DISTINCT ON (finding.id, base."channelId", base."listingId")
      finding.id::text || ':' || base."listingId"::text, base."channelId", channel.name AS "channelName",
      coalesce(item.sku, base."articleId"::text) AS reference, 'count_conflict' AS status,
      finding."createdAt" AS date, base."articleId", base."listingId",
      ${noReceipt}, 'count' AS kind, NULL::text AS reason,
      finding."observedQuantity" AS quantity, NULL::int AS revision, ${noRetry}
    FROM "InventoryChannelAllocation" base ${channel} ${article}
    JOIN "InventoryChannelAllocationLine" line
      ON (line."workspaceId", line."projectId", line."allocationId") = (base."workspaceId", base."projectId", base.id)
    JOIN "InventoryCountConflict" finding
      ON (finding."workspaceId", finding."projectId", finding."itemId") = (line."workspaceId", line."projectId", line."itemId")
      AND (finding."traceId" IS NULL OR finding."traceId" = line."traceId")
    WHERE (base."workspaceId", base."projectId") = ${tenant} AND finding."resolvedAt" IS NULL
      AND line.quantity > line."releasedQuantity" + line."transferredQuantity"`;
}

export function workspaceLifecycleRows(scope: Scope, allowed: Awaited<ReturnType<typeof workspaceAccess>>) {
  const kinds = Object.entries(lifecycleOwners).flatMap(([kind, module]) => allowed(`${module}.read`) ? [kind] : []);
  if (!lifecycleEnabled() || !orderImportEnabled() || !kinds.length) return null;
  return sql`
    SELECT DISTINCT ON (event."channelId", event.kind, event."objectRef")
      event."receiptId"::text AS id, event."channelId", channel.name AS "channelName",
      event."externalRef" AS reference, receipt.state AS status, receipt."acceptedAt" AS date,
      ${noArticle}, receipt.id AS "receiptId", 'lifecycle'::text AS source,
      event.kind, receipt."errorCode" AS reason, ${noAmount}, ${noRetry}
    FROM "CommerceLifecycleEvent" event
    JOIN "CommerceChannel" channel ON (channel."workspaceId", channel."projectId", channel.id)
      = (event."workspaceId", event."projectId", event."channelId")
    JOIN "CommerceOrderPolicy" policy ON (policy."workspaceId", policy."projectId", policy."channelId")
      = (event."workspaceId", event."projectId", event."channelId") AND policy.policy->>'enabled' = 'true'
    JOIN "CommerceInboxReceipt" receipt ON (receipt."workspaceId", receipt."projectId", receipt."channelId", receipt.id)
      = (event."workspaceId", event."projectId", event."channelId", event."receiptId")
    WHERE (event."workspaceId", event."projectId") = (${scope.workspaceId}::uuid, ${scope.projectId}::uuid)
      AND event.kind IN (${Prisma.join(kinds)})
    ORDER BY event."channelId", event.kind, event."objectRef", event.sequence DESC`;
}

export function workspaceImportRows(scope: Scope) {
  return sql`
    SELECT receipt.id::text AS id, head."channelId", channel.name AS "channelName",
      head."externalOrderNumber" AS reference, receipt.state AS status, receipt."acceptedAt" AS date,
      ${noArticle}, receipt.id AS "receiptId", 'import'::text AS source, 'order'::text AS kind,
      coalesce(receipt."errorCode", receipt.result->0->>'code') AS reason, ${noAmount}, ${noRetry}
    FROM "CommerceOrderImport" head
    JOIN "CommerceChannel" channel ON (channel."workspaceId", channel."projectId", channel.id)
      = (head."workspaceId", head."projectId", head."channelId")
    JOIN "CommerceInboxReceipt" receipt ON (receipt."workspaceId", receipt."projectId", receipt."channelId", receipt.id)
      = (head."workspaceId", head."projectId", head."channelId", head."currentReceiptId")
    WHERE (head."workspaceId", head."projectId") = (${scope.workspaceId}::uuid, ${scope.projectId}::uuid)`;
}

function workspaceRows(list: CommerceWorkspaceList, scope: Scope, allowed: Awaited<ReturnType<typeof workspaceAccess>>) {
  if (list === "clarifications") {
    const imports = orderImportEnabled() && allowed("sales.read") ? workspaceImportRows(scope) : null;
    const lifecycle = workspaceLifecycleRows(scope, allowed);
    const sources = [imports, lifecycle].flatMap(source => source
      ? [sql`SELECT * FROM (${source}) current WHERE status = 'needs_review'`] : []);
    if (!sources.length) throw commerceNotFound();
    return Prisma.join(sources, " UNION ALL ");
  }
  if (list === "open-follow-up") {
    const source = workspaceLifecycleRows(scope, allowed);
    if (!source) throw commerceNotFound();
    return sql`SELECT * FROM (${source}) current WHERE status IN ('accepted', 'needs_review')`;
  }
  if (list === "sync-errors") return sql`
    SELECT state."channelId"::text || ':' || state.stream AS id, state."channelId", channel.name AS "channelName",
      state.stream AS reference, CASE WHEN state."errorCode" IS NULL THEN 'synchronized' ELSE 'error' END AS status,
      coalesce(state."lastAttemptAt", state."lastSuccessAt") AS date, ${noArticle}, ${noReceipt},
      state.stream AS kind, state."errorCode" AS reason, ${noAmount}, state."nextRetryAt"
    FROM "CommerceSyncState" state
    JOIN "CommerceChannel" channel ON (channel."workspaceId", channel."projectId", channel.id)
      = (state."workspaceId", state."projectId", state."channelId")
    WHERE (state."workspaceId", state."projectId") = (${scope.workspaceId}::uuid, ${scope.projectId}::uuid)
      AND state.stream IN (${Prisma.join(workspaceSyncStreams(allowed))})`;
  if (!channelStockEnabled() || !allowed("inventory.read")) throw commerceNotFound();
  return stockRows(list, scope);
}

export async function countWorkspaceRows(
  tx: DbTx, scope: Scope, list: CommerceWorkspaceList, allowed: Awaited<ReturnType<typeof workspaceAccess>>,
) {
  const [result] = await tx.$queryRaw<{ count: number }[]>`
    SELECT count(*)::int AS count FROM (${workspaceRows(list, scope, allowed)}) items
  `;
  return result!.count;
}

const sortColumns = {
  date: sql`coalesce(date::text, '')`, channelName: sql`lower("channelName")`,
  reference: sql`lower(reference)`, status: sql`status`,
};

export async function readWorkspaceList(tx: DbTx, scope: Scope, list: CommerceWorkspaceList, query: CommerceWorkspaceQuery) {
  const allowed = await workspaceAccess(tx, scope);
  const { after, limit } = pageParams(query, 100, 25);
  const { cursor, ...filters } = query;
  const context = hash({ ...filters, list, projectId: scope.projectId });
  const result = after && z.strictObject({ key: z.string().max(220), id: z.string().min(1).max(160), context: z.literal(context) }).safeParse(after);
  if (result && !result.success) throw new DomainError("CURSOR_INVALID", 400);
  const last = result?.data;
  const order = query.direction === "asc" ? sql`ASC` : sql`DESC`;
  const operator = query.direction === "asc" ? sql`>` : sql`<`;
  const rows = await tx.$queryRaw<ListRow[]>`
    WITH authorized AS (${workspaceRows(list, scope, allowed)}),
    filtered AS (
      SELECT *, ${sortColumns[query.sort]} AS "sortKey" FROM authorized
      WHERE true
        ${query.channelId ? sql`AND "channelId" = ${query.channelId}::uuid` : Prisma.empty}
        ${query.articleId ? sql`AND "articleId" = ${query.articleId}::uuid` : Prisma.empty}
        ${query.source ? sql`AND source = ${query.source}` : Prisma.empty}
        ${query.status ? sql`AND status = ${query.status}` : Prisma.empty}
        ${query.q ? sql`AND strpos(lower(concat_ws(' ', "channelName", reference, reason, id)), lower(${query.q})) > 0` : Prisma.empty}
    )
    SELECT * FROM filtered
    ${last ? sql`WHERE ("sortKey", id) ${operator} (${last.key}, ${last.id})` : Prisma.empty}
    ORDER BY "sortKey" ${order}, id ${order} LIMIT ${limit + 1}
  `;
  return page(rows, limit, ({ sortKey, date, nextRetryAt, ...row }) => ({
    ...row, date: date?.toISOString() ?? null, nextRetryAt: nextRetryAt?.toISOString() ?? null,
  }), row => ({ id: row.id, key: row.sortKey, context }));
}
