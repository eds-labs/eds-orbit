import { loadConfig } from "../../../../../packages/config/src/index.ts";

export function orderIntakeTarget() {
  return loadConfig().ORBIT_COMMERCE_ORDER_IMPORT_TARGET;
}

export function permitsOrderIntake(projectId: string, channelId: string, target: string = orderIntakeTarget()) {
  return target === "" || target === projectId + "/" + channelId;
}
