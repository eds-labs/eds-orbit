import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { salesLineTotalsInput } from "../../../../../packages/schemas/src/sales-line.ts";
import { salesOrderDraftSnapshot } from "../../../../../packages/schemas/src/sales-order-draft.ts";
import { DomainError } from "../../shared.ts";
import { resolveSalesUnitSnapshot } from "../inventory/contract.ts";
import { resolveOrderShippingCharge } from "./order-shipping-charge.ts";
import { salesLineTotals } from "./line-amounts.ts";
import { usesShippingProfile } from "./freight-agreement.ts";
import { legacyDraftUnit } from "./order-drafts.ts";
import { offerSnapshot } from "./service.ts";

/** Calculate only from scoped native sources; the client may choose a unit but cannot supply a ratio. */
export async function previewSalesLines(tx: DbTx, scope: Scope, raw: unknown) {
  const input = salesLineTotalsInput.parse(raw);
  if (input.offerId && (input.orderId || input.orderShipping))
    throw new DomainError("SALES_LINE_PREVIEW_SOURCE_INVALID", 422);
  const where = { workspaceId: scope.workspaceId, projectId: scope.projectId };
  let saved: ReturnType<typeof salesOrderDraftSnapshot.parse> | undefined;
  let stored: Array<{
    id?: string;
    itemId?: string | null;
    articleId?: string | null;
    setLocation?: string;
    unit?: string;
    unitSnapshot?: Parameters<typeof resolveSalesUnitSnapshot>[4];
  }> = [];
  if (input.orderId) {
    const order = await tx.financeSaleOrder.findFirst({
      where: { ...where, id: input.orderId, status: "draft" },
      select: { draftSnapshot: true },
    });
    if (!order) throw new DomainError("NOT_FOUND", 404);
    saved = salesOrderDraftSnapshot.parse(order.draftSnapshot);
    stored = saved.lines.map((line) => ({
        ...line,
        unitSnapshot: line.unitSnapshot ?? legacyDraftUnit(line),
      }));
  }
  if (input.offerId) {
    const offer = await tx.financeSaleOffer.findFirst({
      where: { ...where, id: input.offerId },
      select: { snapshot: true },
    });
    if (!offer) throw new DomainError("NOT_FOUND", 404);
    stored = offerSnapshot.parse(offer.snapshot).lines;
  }
  const byId = new Map(stored.map((line) => [line.id?.toLowerCase(), line]));
  const sameAgreement = saved?.shippingAgreement?.methodId === input.orderShipping?.methodId
    && saved?.currency === input.currency ? saved?.shippingAgreement : undefined;
  const legacy = input.orderShipping && !sameAgreement &&
    !await usesShippingProfile(tx, scope, input.orderShipping.methodId);
  const shippingCharge = legacy && input.orderShipping ? await resolveOrderShippingCharge(tx, scope, {
    ...input.orderShipping,
    currency: input.currency,
    lines: input.lines,
    preview: true,
  }) : undefined;
  const totals = salesLineTotals({ ...input, shippingCharge, shippingAgreement: sameAgreement });
  const lines = await Promise.all(
    input.lines.map(async (line, index) => {
      const amount = totals.lines[index]!;
      if (!line.unit && !line.unitCode && !line.itemId && !line.articleId)
        return amount;
      const previous = line.id ? byId.get(line.id.toLowerCase()) : undefined;
      const sameSource =
        previous &&
        (line.itemId?.toLowerCase() ?? null) ===
          (previous.itemId?.toLowerCase() ?? null) &&
        (line.articleId?.toLowerCase() ?? null) ===
          (previous.articleId?.toLowerCase() ?? null) &&
        line.setLocation === previous.setLocation;
      const unitSnapshot = await resolveSalesUnitSnapshot(
        tx,
        scope,
        line,
        { ...line, previousUnit: sameSource ? previous.unit : undefined },
        sameSource ? previous.unitSnapshot : undefined,
      );
      return { ...amount, unitSnapshot };
    }),
  );
  return { ...totals, lines };
}
