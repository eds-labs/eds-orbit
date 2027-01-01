import { DomainError } from "../shared.ts";
import { authDb, type DbTx } from "../../../../../packages/db/src/index.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import { grantState, verifyLicenseEvidence, type GrantState } from "./evidence.ts";

/** Frozen compatibility grant: adding a future module never silently licenses it. */
export const INTERNAL_MODULE_GRANTS = [
  "knowledge", "marketing", "support", "finance", "work", "issues", "social",
  "webmail", "ads", "cms", "seo", "crm", "sales", "inventory", "logistics",
  "contracts", "customer-portal", "hr", "assets", "quality", "collaboration",
] as const;
export type EntitlementMode = "internal" | "licensed";
export const entitlementMode = (): EntitlementMode => loadConfig().ORBIT_ENTITLEMENT_MODE;


/**
 * The existing organization entitlement port (ADR 0021), extended by modular
 * architecture V2. Internal compatibility and verified licensed evidence use
 * the same resolver and enforcement points. A provider failure never selects
 * internal mode.
 */
export type AgentTriggerKind = "manual" | "schedule" | "event";

export type Entitlements = {
  /** Agents across the organization's projects; null is unlimited. */
  agentsMax: number | null;
  /** Agents may run without a person starting them (schedule, event). */
  agentsAutomation: boolean;
  agentTriggerKinds: ReadonlySet<AgentTriggerKind>;
  /** Modules agents may use; null allows every module. */
  modulesAllowed: ReadonlySet<string> | null;
  /** Models agents may use; null allows every catalogue model. */
  modelsAllowed: ReadonlySet<string> | null;
  assistantPersonal: boolean;
  assistantVoice: boolean;
  integrationsAdvanced: boolean;
  /** Active SEO websites allowed per project; null is unlimited. */
  seoWebsitesMax: number | null;
  features?: Readonly<Record<string, boolean>>;
  limits?: Readonly<Record<string, number | null>>;
  license?: {
    mode: EntitlementMode;
    state: "internal" | "verified" | "unavailable";
    revision: number | null;
    source: "saas" | "self_hosted" | "internal" | null;
    offlineUntil: string | null;
    modules: Readonly<Record<string, GrantState>>;
  };
};

/** The entitlements that are a yes or no. */
export type BooleanEntitlement = {
  [K in keyof Entitlements]-?: Entitlements[K] extends boolean ? K : never;
}[keyof Entitlements];

export const AGENT_TRIGGER_KINDS: readonly AgentTriggerKind[] = [
  "manual",
  "schedule",
  "event",
];

/** Frozen compatibility grants with explicit organization-scoped operator entitlements. */
export function defaultEntitlements(
  allowPurchasing = false,
  allowAnalytics = false,
  allowPacktisch = false,
  allowCommerce = false,
): Entitlements {
  const modulesAllowed = new Set<string>(INTERNAL_MODULE_GRANTS);
  if (allowPurchasing) modulesAllowed.add("purchasing");
  if (allowAnalytics) modulesAllowed.add("analytics");
  if (allowPacktisch) modulesAllowed.add("packtisch");
  if (allowCommerce) modulesAllowed.add("commerce");
  return {
    agentsMax: null,
    limits: { membersMax: null },
    agentsAutomation: true,
    agentTriggerKinds: new Set(AGENT_TRIGGER_KINDS),
    modulesAllowed,
    modelsAllowed: null,
    assistantPersonal: true,
    assistantVoice: true,
    integrationsAdvanced: true,
    seoWebsitesMax: null,
    license: {
      mode: "internal",
      state: "internal",
      revision: null,
      source: "internal",
      offlineUntil: null,
      modules: Object.fromEntries(Array.from(modulesAllowed, (id) => [id, "active" as const])),
    },
  };
}

export type EntitlementsResolver = (
  workspaceId: string,
  authorityTx?: DbTx,
) => Promise<Entitlements> | Entitlements;

function deniedEntitlements(): Entitlements {
  return {
    agentsMax: 0, agentsAutomation: false, agentTriggerKinds: new Set(),
    modulesAllowed: new Set(), modelsAllowed: new Set(), assistantPersonal: false,
    assistantVoice: false, integrationsAdvanced: false, seoWebsitesMax: 0,
    features: {}, limits: {},
    license: { mode: "licensed", state: "unavailable", revision: null, source: null, offlineUntil: null, modules: {} },
  };
}

const codeDefault: EntitlementsResolver = async (workspaceId, authorityTx) => {
  const config = loadConfig();
  if (config.ORBIT_ENTITLEMENT_MODE === "internal") {
    const allowPurchasing =
      config.ORBIT_INTERNAL_PURCHASING_WORKSPACE_ID === workspaceId.toLowerCase();
    const allowAnalytics =
      config.ORBIT_INTERNAL_ANALYTICS_WORKSPACE_ID === workspaceId.toLowerCase();
    const allowPacktisch = config.ORBIT_INTERNAL_PACKTISCH_WORKSPACE_ID === workspaceId.toLowerCase();
    const allowCommerce =
      config.ORBIT_INTERNAL_COMMERCE_WORKSPACE_ID === workspaceId.toLowerCase();
    return defaultEntitlements(allowPurchasing, allowAnalytics, allowPacktisch, allowCommerce);
  }
  // Read through the existing organization authority connection. No remote call
  // is made in a business transaction, and no unsigned fallback is possible.
  const row = await (authorityTx ?? authDb).organizationEntitlement.findUnique({ where: { workspaceId } });
  if (!row) return deniedEntitlements();
  let keys: Record<string, string>;
  try { keys = JSON.parse(config.ORBIT_LICENSE_PUBLIC_KEYS ?? "{}"); }
  catch { return deniedEntitlements(); }
  const now = new Date();
  const claims = verifyLicenseEvidence(row.evidence, { workspaceId, installationId: config.ORBIT_INSTALLATION_ID, revision: row.revision, revokedAt: row.revokedAt }, keys, now);
  if (!claims) return deniedEntitlements();
  const modules = Object.fromEntries(claims.grants.map((g) => [g.module, grantState(g, now)]));
  const limits = claims.limits;
  return {
    agentsMax: limits.agentsMax ?? (Object.hasOwn(limits, "agentsMax") ? null : 0),
    agentsAutomation: claims.features.agentsAutomation === true,
    agentTriggerKinds: new Set(claims.triggers),
    modulesAllowed: new Set(Object.entries(modules).filter(([, state]) => state === "active" || state === "grace").map(([id]) => id)),
    modelsAllowed: claims.models === null ? null : new Set(claims.models),
    assistantPersonal: claims.features.assistantPersonal === true,
    assistantVoice: claims.features.assistantVoice === true,
    integrationsAdvanced: claims.features.integrationsAdvanced === true,
    seoWebsitesMax: limits.seoWebsitesMax ?? (Object.hasOwn(limits, "seoWebsitesMax") ? null : 0),
    features: claims.features, limits,
    license: { mode: "licensed", state: "verified", revision: claims.revision, source: claims.source, offlineUntil: claims.offlineUntil, modules },
  };
};
let resolver: EntitlementsResolver = codeDefault;

/** Resolve current organization evidence for every enforcement decision. */
export async function entitlementsFor(
  workspaceId: string,
  authorityTx?: DbTx,
): Promise<Entitlements> {
  return await resolver(workspaceId, authorityTx);
}

/**
 * Replaces the resolver; for tests only. Pass nothing to restore the code
 * default.
 */
export function setEntitlementsResolver(next?: EntitlementsResolver) {
  resolver = next ?? codeDefault;
}

/**
 * What an enforcement point checks: a yes-or-no entitlement, a trigger kind,
 * a module or a model.
 */
export type EntitlementRequirement =
  | BooleanEntitlement
  | { triggerKind: AgentTriggerKind }
  | { module: string }
  | { model: string }
  | { feature: string };

/** Whether `entitlements` allow `requirement`. */
export function entitled(
  entitlements: Entitlements,
  requirement: EntitlementRequirement,
): boolean {
  if (typeof requirement === "string") return entitlements[requirement];
  if ("triggerKind" in requirement)
    return entitlements.agentTriggerKinds.has(requirement.triggerKind);
  if ("feature" in requirement) return entitlements.features?.[requirement.feature] === true;
  if ("module" in requirement)
    return (
      entitlements.modulesAllowed === null ||
      entitlements.modulesAllowed.has(requirement.module)
    );
  return (
    entitlements.modelsAllowed === null ||
    entitlements.modelsAllowed.has(requirement.model)
  );
}

/**
 * Throws AGENT_ENTITLEMENT (403) unless the workspace is entitled to every
 * requirement. Returns the entitlements so a caller can check more without a
 * second lookup.
 */
export async function requireEntitlement(
  workspaceId: string,
  ...requirements: EntitlementRequirement[]
): Promise<Entitlements> {
  const entitlements = await entitlementsFor(workspaceId);
  for (const requirement of requirements)
    if (!entitled(entitlements, requirement))
      throw new DomainError("AGENT_ENTITLEMENT", 403);
  return entitlements;
}

/** Product entitlement is independent of member roles and project activation. */
export async function requireModuleEntitlement(workspaceId: string, moduleId: string) {
  const value = await entitlementsFor(workspaceId);
  if (!entitled(value, { module: moduleId })) throw new DomainError("MODULE_ENTITLEMENT_REQUIRED", 403);
  return value;
}
