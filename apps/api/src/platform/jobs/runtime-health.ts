import Redis from "ioredis";
import { authDb } from "../../../../../packages/db/src/index.ts";
import { agentScheduleAutomationEnabled, agentPlatformEnabled } from "../agents/definitions/flags.ts";
import { agentSchedulerFaultsKey, SCHEDULER_LAG_MS } from "./scheduler-health.ts";
import { registeredPeriodicTask } from "../modules/contributions.ts";
let redis: Redis | undefined;
function client() {
  if (!redis) {
    const created = new Redis(process.env.REDIS_URL!, {
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
      commandTimeout: 2000,
      retryStrategy: () => null,
      lazyConnect: true,
    });
    created.on("error", () => {});
    // Without retries an ended connection stays closed: drop it, so the next
    // read connects afresh instead of reporting the worker down until restart.
    created.on("end", () => {
      if (redis === created) redis = undefined;
    });
    redis = created;
  }
  return redis;
}
/**
 * The health a periodic worker task published (WP2.1), folded over all
 * projects; "unknown" when no fresh result exists.
 */
export async function periodicTaskHealth(name: string) {
  const summarize = registeredPeriodicTask(name)?.health?.summarize;
  if (!summarize) return "unknown";
  try {
    return summarize(
      await client().hgetall(
        `orbit:${name}:` + process.env.PUBLISHER_INSTANCE_ID,
      ),
      new Date(),
    );
  } catch {
    return "unknown";
  }
}
/** Aggregated worker queue check results; "unknown" when no fresh check exists. */
export const postizQueueState = () => periodicTaskHealth("postiz-queue");
export async function runtimeHealth() {
  try {
    const raw = await client().get(
      "orbit:worker:health:" + process.env.PUBLISHER_INSTANCE_ID,
    );
    const heartbeat = raw ? JSON.parse(raw) : null;
    return {
      redis: "ok" as "ok" | "unreachable",
      worker:
        heartbeat && Date.now() - heartbeat.checkedAt < 30000
          ? "ready"
          : "unavailable",
      lastHeartbeat: heartbeat
        ? new Date(heartbeat.checkedAt).toISOString()
        : null,
      queues: heartbeat?.queues ?? [],
      observedAt: new Date().toISOString(),
    };
  } catch {
    return {
      redis: "unreachable" as "ok" | "unreachable",
      worker: "unavailable",
      lastHeartbeat: null,
      queues: [],
      observedAt: new Date().toISOString(),
    };
  }
}
/** Read from the API, even when the worker or a particular sweep has stopped. */
export async function agentSchedulerHealth() {
  if (!agentPlatformEnabled() || !agentScheduleAutomationEnabled()) return "disabled";
  try {
    const redis = client();
    const instance = process.env.PUBLISHER_INSTANCE_ID;
    const now = Date.now();
    const [pulse, faults] = await Promise.all([
      redis.get("orbit:worker:health:" + instance),
      redis.zcount(agentSchedulerFaultsKey(instance), now, "+inf"),
    ]);
    if (!pulse) return "degraded";
    const heartbeat = JSON.parse(pulse);
    if (!Number.isFinite(heartbeat.checkedAt) ||
        now - heartbeat.checkedAt >= 30_000 ||
        heartbeat.schedulerEnabled !== true || faults > 0) return "degraded";
    const workspaces: string[] | undefined = Array.isArray(heartbeat.workspaces) ? heartbeat.workspaces : undefined;
    const overdue = await authDb.project.findFirst({
      where: {
        paused: false,
        workDueAt: { lte: new Date(now - SCHEDULER_LAG_MS) },
        ...(workspaces ? { workspaceId: { in: workspaces } } : {}),
      },
      select: { id: true },
    });
    return overdue ? "degraded" : "ready";
  } catch {
    return "unknown";
  }
}

export function closeRuntime() {
  redis?.disconnect();
  redis = undefined;
}
