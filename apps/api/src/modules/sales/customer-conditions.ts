import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { selectedPaymentConditions } from "../../../../../packages/schemas/src/payment-conditions.ts";
import {
  CURRENCY_DECIMALS,
  resolvePaymentCondition,
  type Currency,
} from "../finance/contract.ts";
import { DomainError } from "../../shared.ts";

export const currency = z.enum(
  Object.keys(CURRENCY_DECIMALS) as [Currency, ...Currency[]],
);

export const paymentConditionSelection = z
  .strictObject({
    methodId: z.uuid().optional(),
    termId: z.uuid().optional(),
  })
  .refine((choice) => Boolean(choice.methodId || choice.termId));

export async function customerSalesProfile(
  tx: DbTx,
  scope: Scope,
  partnerId: string | null,
) {
  if (!partnerId) return null;
  return tx.salesCustomerProfile.findFirst({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      partnerId,
    },
    select: {
      active: true,
      version: true,
      deliveryTerms: true,
      dispatchInstructions: true,
      defaultBusinessType: true,
      defaultCurrency: true,
      defaultPaymentMethodId: true,
      defaultPaymentTermId: true,
    },
  });
}

export async function selectOfferPaymentConditions(
  tx: DbTx,
  scope: Scope,
  choice: z.infer<typeof paymentConditionSelection>,
) {
  const on = new Date().toISOString().slice(0, 10);
  const selected: z.infer<typeof selectedPaymentConditions> = {};
  if (choice.methodId) {
    const { dueOn, discountUntil, ...method } = await resolvePaymentCondition(
      tx,
      scope,
      { id: choice.methodId, kind: "method", on },
    );
    if (method.kind !== "method")
      throw new DomainError("PAYMENT_CONDITION_KIND_MISMATCH", 422);
    selected.method = method;
  }
  if (choice.termId) {
    const { dueOn, discountUntil, ...term } = await resolvePaymentCondition(
      tx,
      scope,
      { id: choice.termId, kind: "term", on },
    );
    if (term.kind !== "term")
      throw new DomainError("PAYMENT_CONDITION_KIND_MISMATCH", 422);
    selected.term = term;
  }
  return selected;
}
