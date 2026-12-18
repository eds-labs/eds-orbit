import type { AgentConfig } from "../definitions/schema.ts";

export const MINUTE_MS = 60_000;
/** Maximum latency of a normal tick before a run becomes recovery work. */
export const NORMAL_TICK_MS = 15 * MINUTE_MS;
export const SLOT_GRACE_MS = 2 * 60 * MINUTE_MS;

export function effectiveScheduleRecovery(config: Pick<AgentConfig, "scheduleRecovery">) {
  const recovery = config.scheduleRecovery;
  if (!recovery) return { maxAgeMs: SLOT_GRACE_MS, maxCatchUpRuns: 1 };
  if (recovery.policy === "skip") return { maxAgeMs: NORMAL_TICK_MS, maxCatchUpRuns: 0 };
  return {
    maxAgeMs: recovery.maxAgeMinutes * MINUTE_MS,
    maxCatchUpRuns: recovery.policy === "latest_once" ? 1 : (recovery.maxCatchUpRuns ?? 1),
  };
}
