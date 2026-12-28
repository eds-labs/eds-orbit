import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { commerceStockHandoff, type CommerceStockHandoff } from "../../../../../packages/schemas/src/commerce-stock.ts";
import type { SetSnapshot } from "../../../../../packages/schemas/src/inventory-bundles.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { validateSetComposition } from "./bundles.ts";
import { requireModule } from "./gate.ts";
import { applyStockDelta } from "./service.ts";
import { readStockLocations } from "./stock-balances.ts";

const tenant = ({ workspaceId, projectId }: Scope) => ({ workspaceId, projectId });
const evidence = z.object({
  externalOrderId: z.string(), externalLineId: z.string(), quantity: z.int().positive(),
  cancelOfRef: z.string().optional(),
  slices: z.array(z.object({ id: z.uuid(), articleId: z.uuid(), quantity: z.int().positive() })),
});
const fail = (code = "COMMERCE_ORDER_HANDOFF_REQUIRED"): never => { throw new DomainError(code, 409); };
type Slice = { id: string; itemId: string; traceId: string | null; articleId: string; quantity: number };
type Receipt = { id: string; allocationId: string; quantity: number; slices: Slice[] };
type ProofLine = {
  draftLineId: string; articleId: string; unitCode: string; quantity: number;
  itemId: string | null; set: SetSnapshot | null; receipts: Receipt[];
};
export type ChannelHandoffProof = Awaited<ReturnType<typeof proveChannelHandoff>>;

export async function hasChannelConsumption(tx: DbTx, scope: Scope, channelId: string, externalOrderId: string) {
  return Boolean(await tx.inventoryChannelStockReceipt.findFirst({ where: {
    ...tenant(scope), channelId, kind: "consumption", evidence: { path: ["externalOrderId"], equals: externalOrderId },
  }, select: { id: true } }));
}

export async function proveChannelHandoff(tx: DbTx, scope: Scope, raw: CommerceStockHandoff) {
  if (loadConfig().ORBIT_COMMERCE_ORDER_HANDOFF !== "true") fail();
  await requireModule(tx, scope);
  const input = commerceStockHandoff.parse(raw);
  if (!input.lines.length) fail();
  const where = tenant(scope);
  const allReceipts = await tx.inventoryChannelStockReceipt.findMany({ where: {
    ...where, channelId: input.channelId, kind: "consumption", evidence: { path: ["externalOrderId"], equals: input.externalOrderId },
  } });
  const parsedReceipts = allReceipts.map(row => ({ row, evidence: evidence.parse(row.evidence) }));
  const byId = new Map(parsedReceipts.map(value => [value.row.id, value]));
  const reversals = new Map<string, { quantity: number; slices: Map<string, number> }>();
  for (const { row, evidence: cancellation } of parsedReceipts) {
    if (!cancellation.cancelOfRef) continue;
    const key = `${row.allocationId}:${cancellation.cancelOfRef}`;
    const group = reversals.get(key) ?? { quantity: 0, slices: new Map<string, number>() };
    group.quantity += cancellation.quantity;
    for (const slice of cancellation.slices)
      group.slices.set(slice.id, (group.slices.get(slice.id) ?? 0) + slice.quantity);
    reversals.set(key, group);
  }
  const reversalFor = (row: typeof allReceipts[number]) => reversals.get(`${row.allocationId}:${row.requestRef}`);
  const seen = new Set<string>();
  const result: ProofLine[] = [];
  for (const line of input.lines) {
    if (!line.receipts.length) fail();
    const slicesByArticle = new Map<string, string>();
    const receipts: Receipt[] = [];
    let item: { articleId: string; unitCode: string; warehouseId: string; bundleVersionId: string | null } | undefined;
    for (const reference of line.receipts) {
      if (seen.has(reference.receiptId)) fail("COMMERCE_ORDER_RECEIPT_REUSED");
      seen.add(reference.receiptId);
      const allocation = await tx.inventoryChannelAllocation.findFirst({ where: {
        ...where, channelId: input.channelId, id: reference.allocationId, listingId: line.listingId,
      } });
      if (!allocation) return fail();
      if (allocation.pendingReconciliation) fail("COMMERCE_STOCK_RECONCILIATION_REQUIRED");
      if (item && (item.articleId !== allocation.articleId || item.unitCode !== allocation.unitCode ||
          item.warehouseId !== allocation.warehouseId || item.bundleVersionId !== allocation.bundleVersionId))
        fail("COMMERCE_ORDER_HANDOFF_POSITION_CONFLICT");
      item = allocation;
      const match = byId.get(reference.receiptId);
      const receipt = match?.row;
      const parsed = match?.evidence;
      const signed = z.object({ revision: z.int() }).safeParse(receipt?.result).data;
      if (!receipt || receipt.allocationId !== allocation.id || !parsed || !signed || parsed.cancelOfRef ||
          signed.revision !== reference.receiptRevision || parsed.externalLineId !== line.externalLineId)
        return fail();
      const bound = await tx.inventoryChannelHandoff.findFirst({ where: { ...where, receiptId: receipt.id } });
      if (bound) fail("COMMERCE_ORDER_RECEIPT_REUSED");
      const reversed = reversalFor(receipt);
      const deducted = reversed?.quantity ?? 0;
      if (deducted >= parsed.quantity) fail("COMMERCE_ORDER_RECEIPT_CANCELLED");
      const slices: Slice[] = [];
      for (const source of parsed.slices) {
        const quantity = source.quantity - (reversed?.slices.get(source.id) ?? 0);
        if (!quantity) continue;
        const row = await tx.inventoryChannelAllocationLine.findFirst({
          where: { ...where, allocationId: allocation.id, id: source.id },
        });
        if (!row || quantity < 0 || quantity > row.consumedQuantity - row.transferredQuantity) return fail();
        const stock = await tx.financeStockItem.findFirst({
          where: { ...where, id: row.itemId, articleId: source.articleId },
          select: { id: true, stockLocationId: true },
        });
        const locations = stock && await readStockLocations(tx, scope, [stock]);
        const location = stock?.stockLocationId && locations ? locations.get(stock.stockLocationId) : undefined;
        if (!location?.reservationEligible || location.warehouseId !== allocation.warehouseId)
          fail("COMMERCE_ORDER_HANDOFF_POSITION_CONFLICT");
        const position = slicesByArticle.get(source.articleId);
        if (position && position !== row.itemId) fail("COMMERCE_ORDER_HANDOFF_POSITION_CONFLICT");
        slicesByArticle.set(source.articleId, row.itemId);
        slices.push({ id: row.id, itemId: row.itemId, articleId: source.articleId, traceId: row.traceId, quantity });
      }
      if (!slices.length) fail();
      receipts.push({ id: receipt.id, allocationId: allocation.id, quantity: parsed.quantity - deducted, slices });
    }
    if (!item) return fail();
    const quantity = receipts.reduce((sum, receipt) => sum + receipt.quantity, 0);
    const quantities = new Map<string, number>();
    for (const receipt of receipts) for (const slice of receipt.slices)
      quantities.set(slice.articleId, (quantities.get(slice.articleId) ?? 0) + slice.quantity);
    let set: SetSnapshot | null = null;
    if (item.bundleVersionId) {
      const version = await tx.inventorySetVersion.findFirst({ where: {
        ...where, articleId: item.articleId, id: item.bundleVersionId,
      } });
      const warehouse = await tx.inventoryWarehouse.findFirst({ where: { ...where, id: item.warehouseId, active: true } });
      const components = await tx.inventorySetComponent.findMany({ where: { ...where, versionId: item.bundleVersionId }, orderBy: { articleId: "asc" } });
      if (!version || !warehouse || components.length !== slicesByArticle.size) return fail();
      const articles = await tx.inventoryArticle.findMany({ where: { ...where, id: { in: components.map(row => row.articleId) } },
        select: { id: true, sku: true, name: true },
      });
      const byArticle = new Map(articles.map(article => [article.id, article]));
      set = {
        articleId: item.articleId, versionId: version.id, version: version.version, location: warehouse.code,
        components: components.map(component => {
          const itemId = slicesByArticle.get(component.articleId);
          const article = byArticle.get(component.articleId);
          if (!itemId || !article || quantities.get(component.articleId) !== component.quantityPerSet * quantity) return fail();
          return { articleId: component.articleId, baseUnitCode: component.baseUnitCode, quantityPerSet: component.quantityPerSet, sku: article.sku, name: article.name, itemId };
        }),
      };
      await validateSetComposition(tx, scope, set, true);
    } else if (slicesByArticle.size !== 1 || quantities.get(item.articleId) !== quantity) fail();
    result.push({ draftLineId: line.draftLineId, articleId: item.articleId, unitCode: item.unitCode,
      quantity, itemId: set ? null : slicesByArticle.get(item.articleId)!, set, receipts });
  }
  if (parsedReceipts.some(({ row, evidence: receipt }) => !receipt.cancelOfRef &&
      receipt.quantity > (reversalFor(row)?.quantity ?? 0) && !seen.has(row.id)))
    fail("COMMERCE_ORDER_HANDOFF_INCOMPLETE");
  return { lines: result, fingerprint: hash(result) };
}

export async function convertChannelHandoff(tx: DbTx, scope: Scope, orderId: string, proof: ChannelHandoffProof) {
  const where = tenant(scope);
  for (const line of proof.lines) {
    const native = await tx.financeSaleLine.findFirst({
      where: { ...where, orderId, sourceDraftLineId: line.draftLineId },
    });
    if (!native) return fail();
    const positions = new Map<string, { quantity: number; traces: Map<string, number> }>();
    for (const receipt of line.receipts) {
      await tx.inventoryChannelHandoff.create({
        data: { ...where, receiptId: receipt.id, orderId, orderLineId: native.id, requestHash: proof.fingerprint },
      });
      await tx.inventoryChannelAllocation.update({
        where: { id: receipt.allocationId },
        data: { transferredQuantity: { increment: receipt.quantity }, revision: { increment: 1 } },
      });
      for (const slice of receipt.slices) {
        await tx.inventoryChannelAllocationLine.update({
          where: { id: slice.id }, data: { transferredQuantity: { increment: slice.quantity } },
        });
        const position = positions.get(slice.itemId) ?? { quantity: 0, traces: new Map<string, number>() };
        position.quantity += slice.quantity;
        if (slice.traceId) position.traces.set(slice.traceId, (position.traces.get(slice.traceId) ?? 0) + slice.quantity);
        positions.set(slice.itemId, position);
      }
    }
    for (const [itemId, position] of positions) {
      await applyStockDelta(tx, scope, {
        itemId, ownerLineId: native.id, kind: "reservation", delta: 0, reservedDelta: position.quantity,
        externalKey: `commerce-handoff:${orderId}:${native.id}:${itemId}`, requestHash: proof.fingerprint, reason: orderId,
        exactTraces: [...position.traces].map(([id, quantity]) => ({ id, quantity })),
      });
    }
    await tx.financeSaleLine.update({ where: { id: native.id }, data: { reserved: native.quantity } });
  }
  await audit(tx, scope, "inventory.commerce_order.handed_off", orderId, { lines: proof.lines.length });
}
