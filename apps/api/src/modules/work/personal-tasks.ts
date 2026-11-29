import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import { userActor } from "./common.ts";
import { readWorkSettings, type WorkSettings } from "./settings.ts";
import { createTask, createTaskInput, loadTask, taskView } from "./tasks.ts";

const noteInput = createTaskInput.pick({
  title: true,
  description: true,
  dueDate: true,
});
const handoffInput = noteInput
  .extend({
    confirmed: z.literal(true),
    teamKey: z.string().min(1),
    assigneeUserId: z.string().min(1),
  })
  .strict();

// Only interactive reads and these two narrowly scoped writes opt in. Other
// task writers, exports, agents and project feeds cannot retrieve these rows.
export async function workAudience(
  tx: DbTx,
  scope: Scope,
  settings?: WorkSettings,
) {
  const teams = (settings ?? (await readWorkSettings(tx, scope)).settings)
    .teams;
  const keys = teams
    .filter((team) => team.memberUserIds.includes(scope.userId))
    .map((team) => team.key);
  await tx.$executeRaw`SELECT set_config('work.reader', ${scope.userId}, true),
    set_config('work.teams', ${keys.join(",")}, true)`;
}

export async function capturePersonal(tx: DbTx, scope: Scope, raw: unknown) {
  const input = noteInput.parse(raw);
  const { settings } = await readWorkSettings(tx, scope);
  await workAudience(tx, scope, settings);
  return taskView(
    await createTask(
      tx,
      scope,
      { ...input, assigneeUserId: scope.userId },
      userActor(scope),
      "manual",
      { visibility: "personal", settings },
    ),
  );
}

export async function handoffPersonal(
  tx: DbTx,
  scope: Scope,
  id: string,
  raw: unknown,
) {
  const { confirmed: _confirmed, ...release } = handoffInput.parse(raw);
  const { settings } = await readWorkSettings(tx, scope);
  await workAudience(tx, scope, settings);
  const note = await loadTask(tx, scope, id);
  if (note.createdBy !== scope.userId || note.visibility !== "personal")
    throw new DomainError("NOT_FOUND", 404);
  if (note.handedOffTaskId)
    throw new DomainError("WORK_ALREADY_HANDED_OFF", 409);
  if (
    !settings.teams.some(
      (team) =>
        team.key === release.teamKey &&
        team.memberUserIds.includes(release.assigneeUserId),
    )
  )
    throw new DomainError("WORK_TEAM_RECIPIENT_INVALID", 422);
  const task = await createTask(
    tx,
    scope,
    release,
    userActor(scope),
    "manual",
    { visibility: "team", settings },
  );
  await tx.workTask.update({
    where: { id },
    data: { handedOffTaskId: task.id, version: { increment: 1 } },
  });
  return taskView(task);
}
