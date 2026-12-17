import type { DbTx } from "../../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";
import { budgetMonthStart } from "../../ai/budget.ts";

/** This month's settled and outstanding spend of a configured agent. */
export async function agentMonthSpend(tx: DbTx, scope: Pick<Scope, "projectId">, agentId: string, now = new Date()) {
  const rows = await tx.budgetReservation.findMany({
    where: { projectId: scope.projectId, agentId, createdAt: { gte: budgetMonthStart(now) }, state: { not: "released" } },
    select: { state: true, amountMicros: true, settledMicros: true },
  });
  return rows.reduce(
    (sum, r) => sum + Number(r.state === "settled" ? r.settledMicros : r.amountMicros),
    0,
  );
}
