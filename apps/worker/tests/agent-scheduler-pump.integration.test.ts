import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import Redis from "ioredis";
import { describe, expect, it, vi } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import { userScoped } from "../../api/src/platform/tenancy/scope.ts";
import { create } from "../../api/src/platform/shared.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { AGENT_DEFINITIONS, AgentConfig, configHash } from "../../api/src/platform/agents/definitions/schema.ts";
import { agentScheduleScheduler } from "../../api/src/platform/agents/triggers/schedule.ts";
import { agentSchedulerHealth } from "../../api/src/platform/jobs/runtime-health.ts";
import { agentSchedulerFaultsKey } from "../../api/src/platform/jobs/scheduler-health.ts";
import { workerProcess } from "./support/worker-process.ts";

const enabled = Boolean(process.env.TEST_DATABASE_URL && process.env.REDIS_URL);

describe.skipIf(!enabled)("Agent schedule through the durable worker pump", () => {
  it("recovers one recent slot, records one expired slot, dispatches and survives restart", async () => {
    const first = workerProcess("agent-scheduler-first");
    const second = workerProcess("agent-scheduler-second");
    vi.stubEnv("ORBIT_AGENT_PLATFORM", "true");
    vi.stubEnv("ORBIT_AGENT_AUTOMATION", "false");
    vi.stubEnv("ORBIT_AGENT_SCHEDULE_AUTOMATION", "true");
    vi.stubEnv("ORBIT_NOTIFICATIONS", "true");
    vi.stubEnv("ORBIT_PROACTIVE", "false");
    vi.stubEnv("ORBIT_SPEND_POLICY_SOURCE", "fallback");
    const user = await authDb.user.create({
      data: { id: randomUUID(), name: "Synthetic owner", email: `${randomUUID()}@example.invalid` },
    });
    try {
      const workspace = await authDb.workspace.create({
        data: { name: "Synthetic scheduled agent", members: { create: { userId: user.id, role: "owner" } } },
      });
      try {
        const project = await authDb.project.create({
          data: { workspaceId: workspace.id, name: "Synthetic scheduled agent", timezone: "UTC" },
        });
        const scope: Scope = { workspaceId: workspace.id, projectId: project.id, userId: user.id, role: "owner" };
        const run = <T>(fn: Parameters<typeof scoped<T>>[2]) => scoped(workspace.id, project.id, fn);
        const recent = new Date(Math.floor(Date.now() / 60_000) * 60_000 - 30 * 60_000);
        const expired = new Date(recent.valueOf() - 86_400_000);
        const config = AgentConfig.parse({
          name: "Synthetic worker test",
          description: "",
          templateKey: null,
          instructions: "Return a summary.",
          modules: ["knowledge"],
          tools: ["knowledge_sources"],
          knowledge: null,
          mode: "read",
          model: { override: null },
          limits: { maxModelCalls: 1, maxToolCalls: 0, wallSeconds: 30, maxRunsPerDay: 1, maxConcurrent: 1 },
          budget: { monthlyCeilingMicros: 10_000, runCeilingMicros: 1_000 },
          triggers: [{ kind: "schedule", rhythm: "daily", times: [recent.toISOString().slice(11, 16)] }],
          delegateTo: [],
          outputs: { notify: ["sponsor"], onFailure: "notify" },
        });
        const agent = await run(async (tx) => {
          // A local spending mandate and no provider connection. The
          // test-mode worker child also clears the installation key.
          await tx.entity.create({ data: {
            workspaceId: workspace.id, projectId: project.id, kind: "policies",
            data: {
              mode: "autopilot", channels: [], contentTypes: ["social"], allowedOrigins: [],
              startAt: new Date(expired.valueOf() - 60_000).toISOString(),
              endAt: new Date(Date.now() + 86_400_000).toISOString(),
              maxPerDay: 1, minIntervalMinutes: 1, dailyBudgetMicros: 10_000,
              monthlyBudgetMicros: 10_000, perRunBudgetMicros: 1_000,
              approvedPaidTests: true, active: true,
            },
          } });
          const row = await create(tx, scope, AGENT_DEFINITIONS, {
            status: "active", active: config, draft: null,
            activation: {
              activatedAt: new Date(expired.valueOf() - 60_000).toISOString(),
              sponsorUserId: user.id,
              version: 1,
              configHash: configHash(config),
            },
          });
          await tx.agentScheduleCursor.create({
            data: {
              workspaceId: workspace.id, projectId: project.id, agentId: row.id, activationVersion: 1,
              bootstrapAt: new Date(expired.valueOf() - 60_000),
              lastSuccessfulSweepAt: new Date(expired.valueOf() - 60_000),
              evaluatedThrough: new Date(expired.valueOf() - 60_000),
            },
          });
          return row;
        });
        const snapshot = () => run(async (tx) => ({
          orders: await tx.agentWorkOrder.findMany({ where: { agentId: agent.id } }),
          slots: await tx.agentScheduleSlot.findMany({ where: { agentId: agent.id }, orderBy: { plannedAt: "asc" } }),
          events: await tx.outbox.findMany({ where: { topic: "agent_work" } }),
        }));
        expect((await snapshot()).orders).toHaveLength(0);
        first.start(workspace.id);
        second.start(workspace.id);
        const recovered = await first.waitFor(async () => {
          const value = await snapshot();
          return value.orders.some((row) => row.startedAt || row.finishedAt)
            && value.events.some((event) => event.dispatchedAt)
            && value.slots.every((slot) => slot.noticeSentAt) ? value : false;
        });
        expect(recovered.slots.map(({ plannedAt, state }) => [plannedAt, state])).toEqual([
          [expired, "missed"], [recent, "recovered"],
        ]);
        expect(recovered.orders).toHaveLength(1);
        expect(recovered.orders[0]).toMatchObject({ origin: "schedule", originRef: recent.toISOString(), spentMicros: 0n });
        expect(recovered.slots[1]?.workOrderId).toBe(recovered.orders[0]?.id);
        expect(recovered.events[0]?.entityId).toBe(recovered.orders[0]?.jobId);

        await Promise.all([first.stop(true), second.stop()]);
        await authDb.project.update({
          where: { id: project.id }, data: { workDueAt: new Date(Date.now() - 1000) },
        });
        first.start(workspace.id);
        await first.waitFor(async () => {
          const marker = await authDb.project.findUniqueOrThrow({ where: { id: project.id } });
          return marker.workDueAt > new Date(Date.now() + 120_000);
        });
        expect((await snapshot()).orders).toHaveLength(1);
        const notices = await userScoped(scope, (tx) =>
          tx.notification.count({ where: { kind: "agent_schedule_status", projectId: project.id } }),
        );
        expect(notices).toBe(2);

        // The job's committed outbox was marked delivered, then Redis lost
        // it. Model that gap in the isolated DB and start a fresh real pump.
        await first.stop(true);
        const lost = await run(async (tx) => {
          const activatedAt = new Date(recent.valueOf() - 60_000);
          const row = await create(tx, scope, AGENT_DEFINITIONS, {
            status: "active", active: config, draft: null,
            activation: {
              activatedAt: activatedAt.toISOString(), sponsorUserId: user.id,
              version: 1, configHash: configHash(config),
            },
          });
          await tx.agentScheduleCursor.create({
            data: {
              workspaceId: workspace.id, projectId: project.id, agentId: row.id, activationVersion: 1,
              bootstrapAt: activatedAt, evaluatedThrough: activatedAt,
            },
          });
          await agentScheduleScheduler.sweep(tx, { ...scope, userId: "worker" }, new Date());
          const order = await tx.agentWorkOrder.findFirstOrThrow({ where: { agentId: row.id } });
          await tx.outbox.updateMany({
            where: { entityId: order.jobId!, topic: "agent_work" },
            data: { dispatchedAt: new Date(Date.now() - 11 * 60_000) },
          });
          return { agentId: row.id, workOrderId: order.id, jobId: order.jobId! };
        });
        first.start(workspace.id);
        const redispatched = await first.waitFor(async () => {
          const outcome = await run(async (tx) => ({
            orders: await tx.agentWorkOrder.findMany({ where: { agentId: lost.agentId } }),
            events: await tx.outbox.findMany({ where: { entityId: lost.jobId, topic: "agent_work" } }),
          }));
          return outcome.events.length === 2 && outcome.events.every((event) => event.dispatchedAt) ? outcome : false;
        });
        expect(redispatched.orders.map(({ id }) => id)).toEqual([lost.workOrderId]);
      } finally {
        await Promise.all([first.cleanup(), second.cleanup()]);
        await authDb.workspace.delete({ where: { id: workspace.id } });
      }
    } finally {
      vi.unstubAllEnvs();
      await authDb.user.delete({ where: { id: user.id } });
    }
  }, 65_000);

  it("sees a failed or absent scheduler with an independent Redis and DB probe", async () => {
    const redis = new Redis(process.env.REDIS_URL!);
    const worker = workerProcess("agent-scheduler-health");
    const workspace = await authDb.workspace.create({ data: { name: "Scheduler health test" } });
    try {
      const project = await authDb.project.create({ data: { workspaceId: workspace.id, name: "Scheduler health test" } });
      vi.stubEnv("ORBIT_AGENT_PLATFORM", "true");
      vi.stubEnv("ORBIT_AGENT_AUTOMATION", "false");
      vi.stubEnv("ORBIT_AGENT_SCHEDULE_AUTOMATION", "true");
      worker.start(workspace.id);
      const instance = await worker.waitFor(async () => {
        const heartbeat = await readFile(worker.healthFile, "utf8").catch(() => undefined);
        return heartbeat && JSON.parse(heartbeat).instanceId;
      });
      vi.stubEnv("PUBLISHER_INSTANCE_ID", instance);
      expect(await agentSchedulerHealth()).toBe("ready");
      const faults = agentSchedulerFaultsKey(instance);
      await scoped(workspace.id, project.id, (tx) => tx.entity.create({
        data: {
          workspaceId: workspace.id, projectId: project.id, kind: AGENT_DEFINITIONS,
          data: { status: "active", active: {}, activation: null },
        },
      }));
      await worker.waitFor(async () => (await redis.zscore(faults, project.id)) !== null);
      expect(await redis.get(`orbit:worker:health:${instance}`)).not.toBeNull();
      expect(await agentSchedulerHealth()).toBe("degraded");
      await worker.stop(true);
      await redis.del(faults);
      await authDb.project.update({
        where: { id: project.id },
        data: { workDueAt: new Date(Date.now() - 16 * 60_000) },
      });
      expect(await agentSchedulerHealth()).toBe("degraded");
      await redis.del(`orbit:worker:health:${instance}`);
      expect(await agentSchedulerHealth()).toBe("degraded");
      vi.stubEnv("ORBIT_AGENT_SCHEDULE_AUTOMATION", "false");
      expect(await agentSchedulerHealth()).toBe("disabled");
    } finally {
      vi.unstubAllEnvs();
      redis.disconnect();
      await worker.cleanup();
      await authDb.workspace.delete({ where: { id: workspace.id } });
    }
  }, 35_000);
});
