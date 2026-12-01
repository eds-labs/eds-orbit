import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  notificationsEnabled,
  notifyMembers,
} from "../../platform/notifications/members.ts";
import type { PeriodicTask } from "../../platform/jobs/types.ts";
import { active as financeActive } from "./gate.ts";
import { contractReviewers as financeReviewers } from "./reviewers.ts";
export async function remindContracts(tx: DbTx, s: Scope, now: Date) {
  if (!notificationsEnabled() || !(await financeActive(tx, s))) return;
  const readers = new Set(await financeReviewers(s));
  const due = await tx.financeContractRevision.findMany({
    where: {
      projectId: s.projectId,
      reminderState: "pending",
      deadlineAt: { lte: now },
    },
    take: 100,
  });
  for (const revision of due) {
    const contract = await tx.financeContract.findFirst({
      where: {
        projectId: s.projectId,
        id: revision.contractId,
        activeRevisionId: revision.id,
      },
    });
    if (!contract) {
      await tx.financeContractRevision.update({
        where: { id: revision.id },
        data: { reminderState: "superseded" },
      });
      continue;
    }
    if (
      !readers.has(contract.responsibleId) ||
      !contract.readerIds.includes(contract.responsibleId)
    )
      continue;
    await notifyMembers(tx, s, {
      kind: "finance_contract_due",
      userIds: [contract.responsibleId],
      title: "Contract deadline",
      link: `/p/${s.projectId}/contracts?contract=${contract.id}`,
    });
    await tx.financeContractRevision.update({
      where: { id: revision.id },
      data: { reminderState: "sent", remindedAt: now },
    });
  }
}
export const contractReminders: PeriodicTask = {
  name: "contracts-reminders",
  async nextDueAt(tx, s) {
    if (!notificationsEnabled() || !(await financeActive(tx, s))) return null;
    const due =
      (
        await tx.financeContractRevision.findFirst({
          where: { projectId: s.projectId, reminderState: "pending" },
          orderBy: { deadlineAt: "asc" },
        })
      )?.deadlineAt ?? null;
    // A removed recipient must not leave the project in a hot polling loop.
    return due ? new Date(Math.max(due.getTime(), Date.now() + 60000)) : null;
  },
  async run(s) {
    await scoped(s.workspaceId, s.projectId, (tx) =>
      remindContracts(tx, s, new Date()),
    );
  },
};
