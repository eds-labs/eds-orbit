import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import type { DbTx } from "../../../packages/db/src/index.ts";
import type { PackAction } from "../../../packages/schemas/src/packtisch.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { mutatePackSession } from "../src/modules/packtisch/sessions.ts";
import type { StationBinding } from "../src/modules/packtisch/stations.ts";

it("cancels the captured draft and returns the task to the queue only before booking", async () => {
  const scope: Scope = {
    workspaceId: randomUUID(),
    projectId: randomUUID(),
    userId: randomUUID(),
    role: "editor",
  };
  const tenant = { workspaceId: scope.workspaceId, projectId: scope.projectId };
  const station = { id: randomUUID(), warehouseId: randomUUID() };
  const deviceId = randomUUID();
  const binding = { station, deviceId, role: "operator" } as StationBinding;
  const pieceId = randomUUID();
  const task = {
    id: randomUUID(),
    status: "claimed",
    deliveryId: null as string | null,
  };
  const row = {
    id: randomUUID(),
    taskId: task.id,
    stationId: station.id,
    orderId: randomUUID(),
    deviceId,
    userId: scope.userId,
    revision: 3,
    generation: 1,
    status: "paused",
    leaseUntil: new Date(0),
    hasEvidence: true,
    deliveryId: null,
    draft: {
      activePiece: pieceId,
      checkedToken: null,
      pieces: [
        {
          id: pieceId,
          dimensionsMm: null,
          weightG: null,
          packagingId: null,
          positions: [
            { lineId: randomUUID(), itemId: randomUUID(), quantity: "1" },
          ],
        },
      ],
    },
  };
  const updateSession = vi.fn(
    async ({ data }: { data: Record<string, unknown> }) => ({
      ...row,
      ...data,
      revision: 4,
      generation: 2,
    }),
  );
  const updateTask = vi.fn();
  const audit = vi.fn();
  const createReceipt = vi.fn();
  const tx = {
    packSession: {
      findFirst: vi.fn().mockResolvedValue(row),
      update: updateSession,
    },
    packTask: {
      findFirst: vi.fn().mockResolvedValue(task),
      update: updateTask,
    },
    packReceipt: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: createReceipt,
    },
    auditEvent: { create: audit },
  } as unknown as DbTx;
  const cancel: PackAction = {
    type: "cancel",
    confirmed: true,
    requestId: randomUUID(),
    revision: 3,
    generation: 1,
  };

  task.deliveryId = randomUUID();
  await expect(
    mutatePackSession(tx, scope, binding, row.id, cancel),
  ).rejects.toMatchObject({ code: "PACKTISCH_CANCEL_UNAVAILABLE" });
  expect(updateSession).not.toHaveBeenCalled();
  expect(updateTask).not.toHaveBeenCalled();

  task.deliveryId = null;
  const result = await mutatePackSession(tx, scope, binding, row.id, cancel);
  expect(result).toMatchObject({
    status: "cancelled",
    deliveryId: null,
    revision: 4,
    generation: 2,
    observation: { requestId: cancel.requestId, outcome: "accepted" },
  });
  expect(result.draft.pieces[0]!.positions).toEqual([]);
  expect(updateTask).toHaveBeenCalledWith({
    where: { id: task.id },
    data: { status: "ready" },
  });
  expect(audit).toHaveBeenCalledWith({
    data: {
      ...tenant,
      actorId: scope.userId,
      action: "packtisch.session.cancelled",
      resourceId: row.id,
      metadata: { taskId: task.id, hadEvidence: true },
    },
  });
  expect(createReceipt).toHaveBeenCalledWith({
    data: expect.objectContaining({
      ...tenant,
      sessionId: row.id,
      requestId: cancel.requestId,
    }),
  });
});
