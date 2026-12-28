import { loadConfig } from "../../../../../packages/config/src/index.ts";

export function channelContentEnabled() {
  return loadConfig().ORBIT_COMMERCE_CHANNEL_CONTENT === "true";
}
