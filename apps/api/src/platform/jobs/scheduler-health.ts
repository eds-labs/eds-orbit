/** How long the independent health probe tolerates overdue project work. */
export const SCHEDULER_LAG_MS = 15 * 60_000;

/** Per-project fault marks live outside the worker. They expire after 15 min. */
export const agentSchedulerFaultsKey = (instanceId: string | undefined) =>
  `orbit:agent-scheduler:faults:${instanceId}`;
