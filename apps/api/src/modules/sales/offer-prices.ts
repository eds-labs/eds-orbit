import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  orderAppliedPrice,
  orderDraftPricePreviewInput,
  orderPriceEvidence,
  type OrderPriceEvidence,
} from "../../../../../packages/schemas/src/sales-order-draft.ts";
import { offerCustomerPartnerId } from "./offer-customer.ts";
import { previewSalesLinePrices } from "./order-draft-prices.ts";

const previewFields = orderDraftPricePreviewInput.omit({ customerId: true });
export const offerPricePreviewInput = z.union([
  previewFields.extend({ customerId: z.uuid() }),
  previewFields.extend({ companyId: z.uuid() }),
]);

export async function previewOfferPrices(tx: DbTx, scope: Scope, raw: unknown) {
  const input = offerPricePreviewInput.parse(raw);
  const partnerId = await offerCustomerPartnerId(tx, scope, input);
  return previewSalesLinePrices(tx, scope, partnerId, input.currency, input.lines);
}

export const offerAppliedPrice = orderAppliedPrice.extend({ id: z.uuid() });
const offerEvidence = z.record(z.uuid(), orderPriceEvidence);

export async function readOfferPriceEvidence(tx: DbTx, scope: Scope, offerId: string) {
  const row = await tx.salesOfferPriceEvidence.findFirst({
    where: { workspaceId: scope.workspaceId, projectId: scope.projectId, offerId },
    select: { evidence: true },
  });
  return row ? offerEvidence.parse(row.evidence) : {};
}

export async function saveOfferPriceEvidence(
  tx: DbTx,
  scope: Scope,
  offerId: string,
  lines: readonly { id: string; priceEvidence?: OrderPriceEvidence }[],
) {
  const evidence = Object.fromEntries(lines.flatMap(({ id, priceEvidence }) => priceEvidence ? [[id, priceEvidence]] : []));
  if (!Object.keys(evidence).length) return;
  await tx.salesOfferPriceEvidence.create({ data: {
    workspaceId: scope.workspaceId,
    projectId: scope.projectId,
    offerId,
    evidence: evidence as Prisma.InputJsonObject,
  } });
}
