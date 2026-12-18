import { loadConfig } from "../../../../../../packages/config/src/index.ts";

export const agentPlatformEnabled = () => loadConfig().ORBIT_AGENT_PLATFORM === "true";
export const agentAutomationEnabled = () => loadConfig().ORBIT_AGENT_AUTOMATION === "true";

/** Allows scheduled work without granting event-triggered automation. */
export function agentScheduleAutomationEnabled() {
  const config = loadConfig();
  return config.ORBIT_AGENT_AUTOMATION === "true" || config.ORBIT_AGENT_SCHEDULE_AUTOMATION === "true";
}
