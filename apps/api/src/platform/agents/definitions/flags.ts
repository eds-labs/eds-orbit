import { loadConfig } from "../../../../../../packages/config/src/index.ts";

export const agentPlatformEnabled = () => loadConfig().ORBIT_AGENT_PLATFORM === "true";
export const agentAutomationEnabled = () => loadConfig().ORBIT_AGENT_AUTOMATION === "true";
