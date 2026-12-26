import {
  goalSemantics,
  funnelSemantics,
} from "../../../../../packages/analytics-store/src/conversion-contract.ts";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  conversionConfigSchema,
  assertConversionConfigRevision,
  goalDefinitionSchema,
  funnelDefinitionSchema,
} from "../../../../../packages/analytics-store/src/index.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { z } from "zod";
import type { AnalyticsSite } from "../../../../../packages/analytics-store/src/index.ts";
import {
  audit,
  create,
  data,
  entity,
  list,
  update,
  DomainError,
} from "../../shared.ts";
import { enqueue } from "../../platform/jobs/enqueue.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { ANALYTICS_MANAGE, ANALYTICS_READ } from "./permissions.ts";
import { requireAnalyticsAccess } from "./gate.ts";
import {
  siteInput,
  sitePatch,
  siteTrafficSelection,
  versionInput,
  CONFIG_LEASE_MS,
} from "./contract.ts";
import {
  campaignCreateInput,
  campaignLinkInput,
  savedCampaigns,
} from "./campaign-contract.ts";
import { taggedCampaignUrl } from "../../../../../packages/module-contracts/src/analytics-campaigns.ts";
import { analyticsProvisionStore } from "./store.ts";
export const SITE_KIND = "analytics_sites";
export const SYNC_QUEUE = "analytics_config_sync";
type SiteRow = Awaited<ReturnType<typeof entity>>;
export function publicSite(row: SiteRow) {
  const d = data(row);
  return {
    id: row.id,
    ...siteInput.parse(d.config),
    trackingId: d.trackingId,
    version: row.version,
    serverCredentialConfigured: !!d.serverSecretHash,
    sync: {
      state: d.syncState,
      lastSyncedAt: d.lastSyncedAt ?? null,
      error: d.syncError ?? null,
      validUntil: d.validUntil ?? null,
    },
  };
}
export async function readSites(
  tx: DbTx,
  scope: Scope,
  trafficClass: z.infer<typeof siteTrafficSelection> = "measurement",
) {
  await requireAnalyticsAccess(tx, scope, ANALYTICS_READ);
  const sites = (await list(tx, scope, SITE_KIND)).map(publicSite);
  return trafficClass === "all"
    ? sites
    : sites.filter((site) => site.trafficClass === trafficClass);
}
async function lockSiteConfiguration(tx: DbTx, scope: Scope) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${scope.workspaceId + ":" + scope.projectId + ":analytics-sites"}, 0))`;
}
function assertIsolatedOrigins(
  config: z.output<typeof siteInput>,
  others: ReturnType<typeof publicSite>[],
  id?: string,
) {
  if (
    others.some(
      (site) =>
        site.id !== id &&
        site.trafficClass !== config.trafficClass &&
        site.allowedOrigins.some((origin) =>
          config.allowedOrigins.includes(origin),
        ),
    )
  )
    throw new DomainError("ANALYTICS_TEST_ORIGIN_OVERLAP", 409);
}
async function queue(tx: DbTx, scope: Scope, row: SiteRow) {
  await enqueue(
    tx,
    scope,
    SYNC_QUEUE,
    row.id,
    `analytics:config:${row.id}:${row.version}`,
  );
}
export async function createSite(tx: DbTx, scope: Scope, input: unknown) {
  await requireAnalyticsAccess(tx, scope, ANALYTICS_MANAGE);
  const config = siteInput.parse(input);
  // Serialize configuration edits which share origin and renewal constraints.
  await lockSiteConfiguration(tx, scope);
  const sites = (await list(tx, scope, SITE_KIND)).map(publicSite);
  if (sites.length >= 100) throw new DomainError("ANALYTICS_SITE_LIMIT", 409);
  if (
    config.measurementSiteId &&
    !sites.some(
      (site) =>
        site.id === config.measurementSiteId &&
        site.trafficClass === "measurement",
    )
  )
    throw new DomainError("ANALYTICS_MEASUREMENT_SITE_NOT_FOUND", 404);
  assertIsolatedOrigins(config, sites);
  const row = await create(tx, scope, SITE_KIND, {
    config,
    trackingId: randomBytes(24).toString("base64url"),
    configVersion: 1,
    serverSecretHash: null,
    syncState: "pending",
    requestedBy: scope.userId,
  });
  await queue(tx, scope, row);
  await audit(tx, scope, "analytics.site_created", row.id);
  return publicSite(row);
}
export async function changeSite(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: unknown,
) {
  await requireAnalyticsAccess(tx, scope, ANALYTICS_MANAGE);
  const { version, ...patch } = sitePatch.parse(input);
  await lockSiteConfiguration(tx, scope);
  const row = await entity(tx, scope, SITE_KIND, id);
  if (row.version !== version) throw new DomainError("VERSION_CONFLICT", 409);
  const d = data(row);
  const config = siteInput.parse({ ...d.config, ...patch });
  if (patch.allowedOrigins)
    assertIsolatedOrigins(
      config,
      (await list(tx, scope, SITE_KIND)).map(publicSite),
      id,
    );
  const changed = await update(tx, scope, row, {
    ...d,
    config,
    configVersion: d.configVersion + 1,
    syncState: "pending",
    syncError: null,
    requestedBy: scope.userId,
  });
  await queue(tx, scope, changed);
  await audit(tx, scope, "analytics.site_updated", id, { version });
  return publicSite(changed);
}
function campaignDestination(value: string, origins: string[]) {
  const url = z
    .url()
    .max(2048)
    .transform((url) => new URL(url))
    .parse(value);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    !origins.includes(url.origin)
  )
    throw new DomainError("ANALYTICS_CAMPAIGN_DESTINATION_NOT_APPROVED", 400);
  if (url.origin.length + url.pathname.length > 512)
    throw new DomainError("ANALYTICS_CAMPAIGN_DESTINATION_TOO_LONG", 400);
  return url;
}
export async function readAnalyticsCampaigns(
  tx: DbTx,
  scope: Scope,
  id: string,
) {
  await requireAnalyticsAccess(tx, scope, ANALYTICS_READ);
  const state = data(await entity(tx, scope, SITE_KIND, id));
  const canManage = can(moduleScope(scope, "analytics"), ANALYTICS_MANAGE);
  return {
    campaigns: savedCampaigns
      .parse(state.campaigns ?? [])
      .map(({ costBinding, ...campaign }) =>
        canManage && costBinding ? { ...campaign, costBinding } : campaign,
      ),
    canManage,
  };
}
export async function readAnalyticsCampaignCostBinding(
  tx: DbTx,
  scope: Scope,
  id: string,
  campaignId: string,
) {
  await requireAnalyticsAccess(tx, scope, ANALYTICS_READ);
  const state = data(await entity(tx, scope, SITE_KIND, id));
  return savedCampaigns
    .parse(state.campaigns ?? [])
    .find((item) => item.id === campaignId)?.costBinding;
}
export async function appendAnalyticsCampaign(
  tx: DbTx,
  scope: Scope,
  id: string,
  raw: unknown,
) {
  await requireAnalyticsAccess(tx, scope, ANALYTICS_MANAGE);
  const input = campaignCreateInput.parse(raw);
  await lockSiteConfiguration(tx, scope);
  const row = await entity(tx, scope, SITE_KIND, id);
  const state = data(row);
  const config = siteInput.parse(state.config);
  const url = campaignDestination(input.destination, config.allowedOrigins);
  if (url.search || url.hash)
    throw new DomainError("ANALYTICS_CAMPAIGN_REGISTER_CLEAN_DESTINATION", 400);
  const campaigns = savedCampaigns.parse(state.campaigns ?? []);
  if (campaigns.length >= 100)
    throw new DomainError("ANALYTICS_CAMPAIGN_LIMIT", 409);
  const legacyAliases = [...new Set(input.legacyAliases)];
  if (
    campaigns.some((campaign) =>
      campaign.legacyAliases.some((alias) => legacyAliases.includes(alias)),
    )
  )
    throw new DomainError("ANALYTICS_CAMPAIGN_ALIAS_ALREADY_ASSIGNED", 409);
  const binding = input.costBinding;
  if (binding) {
    const sites = await list(tx, scope, SITE_KIND);
    const alreadyBound = sites.some((site) =>
      savedCampaigns
        .parse(data(site).campaigns ?? [])
        .some(
          ({ costBinding }) =>
            costBinding?.source === binding.source &&
            costBinding.accountId === binding.accountId &&
            costBinding.externalCampaignId === binding.externalCampaignId,
        ),
    );
    if (alreadyBound)
      throw new DomainError("ANALYTICS_CAMPAIGN_COST_ALREADY_ASSIGNED", 409);
  }
  const campaign = {
    ...input,
    id: randomUUID(),
    legacyAliases,
    destination: url.origin + url.pathname,
  };
  const changed = await update(tx, scope, row, {
    ...state,
    campaigns: [...campaigns, campaign],
    configVersion: state.configVersion + 1,
    syncState: "pending",
    syncError: null,
    requestedBy: scope.userId,
  });
  await queue(tx, scope, changed);
  await audit(tx, scope, "analytics.campaign_created", id, {
    campaignId: campaign.id,
  });
  return campaign;
}
export async function linkAnalyticsCampaign(
  tx: DbTx,
  scope: Scope,
  id: string,
  campaignId: string,
  raw: unknown,
) {
  await requireAnalyticsAccess(tx, scope, ANALYTICS_READ);
  const input = campaignLinkInput.parse(raw);
  const state = data(await entity(tx, scope, SITE_KIND, id));
  const campaign = savedCampaigns
    .parse(state.campaigns ?? [])
    .find((item) => item.id === campaignId.toLowerCase());
  if (!campaign) throw new DomainError("ANALYTICS_CAMPAIGN_NOT_FOUND", 404);
  const url = campaignDestination(
    input.destination ?? campaign.destination,
    siteInput.parse(state.config).allowedOrigins,
  );
  if (url.origin + url.pathname !== campaign.destination)
    throw new DomainError("ANALYTICS_CAMPAIGN_DESTINATION_MISMATCH", 400);
  const result = taggedCampaignUrl(url, campaign, input.replaceExisting);
  if (!result) throw new DomainError("ANALYTICS_CAMPAIGN_TAG_CONFLICT", 409);
  return { url: result, campaignId };
}
export async function changeCredential(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: unknown,
  revoke = false,
) {
  await requireAnalyticsAccess(tx, scope, ANALYTICS_MANAGE);
  const { version } = versionInput.parse(input);
  const row = await entity(tx, scope, SITE_KIND, id);
  if (row.version !== version) throw new DomainError("VERSION_CONFLICT", 409);
  const secret = revoke ? null : randomBytes(32).toString("base64url");
  const d = data(row);
  const changed = await update(tx, scope, row, {
    ...d,
    serverSecretHash: secret
      ? createHash("sha256").update(secret).digest("hex")
      : null,
    configVersion: d.configVersion + 1,
    syncState: "pending",
    syncError: null,
    requestedBy: scope.userId,
  });
  await queue(tx, scope, changed);
  await audit(
    tx,
    scope,
    revoke ? "analytics.credential_revoked" : "analytics.credential_issued",
    id,
    { version },
  );
  return { site: publicSite(changed), ...(secret ? { secret } : {}) };
}
/** Durable intent is locked through the bounded remote transaction. Retry reconciles
 * an already-applied version after a crash between the two independent commits. */
export async function syncSite(scope: Scope, id: string, at = new Date()) {
  const store = analyticsProvisionStore();
  let attemptedVersion: number | undefined;
  try {
    await scoped(scope.workspaceId, scope.projectId, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${scope.workspaceId + ":" + scope.projectId + ":analytics-availability"}, 0))`;
      await assertModuleEnabled(tx, scope, "analytics");
      await tx.$queryRaw`SELECT id FROM "Entity" WHERE id=${id}::uuid AND "workspaceId"=${scope.workspaceId}::uuid AND "projectId"=${scope.projectId}::uuid AND kind=${SITE_KIND} FOR UPDATE`;
      const row = await entity(tx, scope, SITE_KIND, id);
      const d = data(row);
      attemptedVersion = d.configVersion;
      const {
        trafficClass: _trafficClass,
        testKind: _testKind,
        measurementSiteId: _measurementSiteId,
        ...config
      } = siteInput.parse(d.config);
      const validUntil = new Date(at.getTime() + CONFIG_LEASE_MS);
      const site: AnalyticsSite = {
        id,
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        ...config,
        ...conversionConfigSchema.parse(d.conversionConfig ?? {}),
        campaignCatalog: savedCampaigns
          .parse(d.campaigns ?? [])
          .filter(({ destination }) =>
            config.allowedOrigins.includes(new URL(destination).origin),
          )
          .map(
            ({ label: _label, costBinding: _cost, destination, ...tags }) => ({
              ...tags,
              landing: destination,
            }),
          ),
        trackingId: d.trackingId,
        configVersion: d.configVersion,
        validUntil,
      };
      const remote = await store.getSite({
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        siteId: id,
      });
      await store.provisionSite(
        site,
        remote?.configVersion,
        d.serverSecretHash ?? null,
      );
      // Heartbeat/status is operational state, not a new business revision.
      await tx.entity.updateMany({
        where: {
          id,
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
          version: row.version,
        },
        data: {
          data: {
            ...d,
            syncState: "synced",
            syncError: null,
            lastSyncedAt: at.toISOString(),
            validUntil: validUntil.toISOString(),
          },
        },
      });
    });
  } catch (error) {
    await recordSyncFailure(
      scope,
      id,
      attemptedVersion,
      at,
      error instanceof DomainError
        ? error.code
        : "ANALYTICS_CONFIG_SYNC_FAILED",
    );
    throw new DomainError("ANALYTICS_CONFIG_SYNC_FAILED", 503);
  } finally {
    await store.close();
  }
}

/** Separate transaction: lock and compare the attempted config before recording failure. */
export async function recordSyncFailure(
  scope: Scope,
  id: string,
  attemptedVersion: number | undefined,
  at: Date,
  errorCode: string,
) {
  await scoped(scope.workspaceId, scope.projectId, async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Entity" WHERE id=${id}::uuid AND "workspaceId"=${scope.workspaceId}::uuid AND "projectId"=${scope.projectId}::uuid AND kind=${SITE_KIND} FOR UPDATE`;
    const row = await entity(tx, scope, SITE_KIND, id);
    const d = data(row);
    // A newer intent or successful heartbeat must not be overwritten by
    // a delayed failure from an older remote transaction.
    if (
      attemptedVersion === undefined ||
      d.configVersion !== attemptedVersion ||
      (d.lastSyncedAt && Date.parse(d.lastSyncedAt) >= at.getTime())
    )
      return;
    await tx.entity.updateMany({
      where: {
        id,
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        version: row.version,
        data: { path: ["configVersion"], equals: attemptedVersion },
      },
      data: {
        data: {
          ...d,
          syncState: "error",
          syncError: errorCode,
        },
      },
    });
  });
}

export const conversionConfigInput = conversionConfigSchema.safeExtend({
  version: z.int().positive(),
});
export async function readAnalyticsConversionConfig(
  tx: DbTx,
  scope: Scope,
  id: string,
) {
  await requireAnalyticsAccess(tx, scope, ANALYTICS_READ);
  const row = await entity(tx, scope, SITE_KIND, id);
  return {
    site: publicSite(row),
    ...conversionConfigSchema.parse(data(row).conversionConfig ?? {}),
    canManage: can(moduleScope(scope, "analytics"), ANALYTICS_MANAGE),
  };
}
export async function changeAnalyticsConversionConfig(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: unknown,
) {
  await requireAnalyticsAccess(tx, scope, ANALYTICS_MANAGE);
  const { version, ...config } = conversionConfigInput.parse(input);
  const row = await entity(tx, scope, SITE_KIND, id);
  if (row.version !== version) throw new DomainError("VERSION_CONFLICT", 409);
  const d = data(row);
  try {
    assertConversionConfigRevision(d.conversionConfig ?? {}, config);
  } catch {
    throw new DomainError("ANALYTICS_DEFINITION_REVISION_CONFLICT", 409);
  }
  const previous = conversionConfigSchema.parse(d.conversionConfig ?? {});
  const history = {
    goals: z
      .array(goalDefinitionSchema)
      .max(500)
      .parse(d.conversionRevisionHistory?.goals ?? previous.goals),
    funnels: z
      .array(funnelDefinitionSchema)
      .max(500)
      .parse(d.conversionRevisionHistory?.funnels ?? previous.funnels),
  };
  for (const [oldRows, nextRows, semantic] of [
    [history.goals, config.goals, goalSemantics],
    [history.funnels, config.funnels, funnelSemantics],
  ] as const) {
    for (const next of nextRows) {
      const old = oldRows.find((row) => row.id === next.id);
      if (
        old &&
        (next.revision < old.revision ||
          (next.revision === old.revision &&
            semantic(next as never) !== semantic(old as never)))
      )
        throw new DomainError("ANALYTICS_DEFINITION_REVISION_CONFLICT", 409);
    }
  }
  const mergedGoals = [
    ...new Map(
      [...history.goals, ...config.goals].map((goal) => [goal.id, goal]),
    ).values(),
  ];
  const mergedFunnels = [
    ...new Map(
      [...history.funnels, ...config.funnels].map((funnel) => [
        funnel.id,
        funnel,
      ]),
    ).values(),
  ];
  if (mergedGoals.length > 500 || mergedFunnels.length > 500)
    throw new DomainError("ANALYTICS_DEFINITION_HISTORY_LIMIT", 409);
  // URL rules are site-bound, just like capture. No foreign URL may become an implicit site mapping.
  const allowed = siteInput.parse(d.config).allowedOrigins;
  if (
    config.goals.some(
      (goal) =>
        goal.kind === "url" && !allowed.includes(new URL(goal.match).origin),
    )
  )
    throw new DomainError("ANALYTICS_GOAL_ORIGIN_REJECTED", 400);
  const changed = await update(tx, scope, row, {
    ...d,
    conversionConfig: config,
    conversionRevisionHistory: { goals: mergedGoals, funnels: mergedFunnels },
    configVersion: d.configVersion + 1,
    syncState: "pending",
    syncError: null,
    requestedBy: scope.userId,
  });
  await queue(tx, scope, changed);
  await audit(tx, scope, "analytics.conversion_config_updated", id, {
    version,
    goals: config.goals.length,
    funnels: config.funnels.length,
  });
  return { site: publicSite(changed), ...config, canManage: true };
}
