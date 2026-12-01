import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import { companyReference } from "../crm/contract.ts";
import { reconcileSubscriptionPayment } from "../finance/contract.ts";
import { subscriptionFor, contractFor } from "./service.ts";
export async function reconcilePaymentNotice(
  tx: DbTx,
  s: Scope,
  subscriptionId: string,
  raw: unknown,
) {
  const sub = await subscriptionFor(tx, s, subscriptionId),
    contract = await contractFor(tx, s, sub.contractId);
  if (sub.direction !== "sale")
    throw new DomainError("SALES_SUBSCRIPTION_REQUIRED", 409);
  const company = await companyReference(tx, s, contract.companyId);
  return reconcileSubscriptionPayment(
    tx,
    s,
    {
      subscriptionId,
      counterpartyId: company.counterpartyId,
      currency: sub.currency,
    },
    raw,
  );
}
