import { registerTestModules as register } from "../../src/modules/registry.ts";
import { defaultEntitlements, setEntitlementsResolver } from "../../src/platform/entitlements/entitlements.ts";

/** Test-only explicit grants for synthetic modules; production never grants unknown keys. */
export function registerTestModules(extra: Parameters<typeof register>[0]) {
  register(extra);
  if (!extra.length) { setEntitlementsResolver(); return; }
  setEntitlementsResolver(() => {
    const defaults = defaultEntitlements();
    return { ...defaults, modulesAllowed: new Set([...defaults.modulesAllowed!, ...extra.map((item) => item.module.id)]) };
  });
}
