import { goalDefinitionSchema } from "../../../../../packages/analytics-store/src/conversion-contract.ts";
import { randomUUID } from "node:crypto";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import {
  audit,
  create,
  data,
  DomainError,
  entity,
  hash,
  update,
} from "../../shared.ts";
import { siteInput } from "./contract.ts";
import {
  readAnalyticsConversions,
  readAnalyticsGoals,
  readAnalyticsDataQuality,
  listSavedMatomoDatasets,
  readPilotComparisons,
} from "./production-acceptance-sources.ts";
import { requireAnalyticsAccess } from "./gate.ts";
import { ANALYTICS_MANAGE, ANALYTICS_READ } from "./permissions.ts";
import { siteToday } from "./report-contract.ts";
import { SITE_KIND } from "./service.ts";
import { evaluateProductionAcceptance } from "./production-acceptance-evaluation.ts";
import {
  acceptanceDefinition,
  configureProductionAcceptanceInput,
  matchesPilotDataset,
  pilotMetricDefinition,
  pilotOutcomes,
  pilotTimezone,
  productionPilotSchema,
  productionReconciliationInput,
  replayWindowMs,
  shiftPilotDate,
  type ProductionPilot,
} from "./production-acceptance-contract.ts";

export const acceptanceRunKind = "analytics_production_acceptance_runs";

async function liveActor(scope: Scope, manage: boolean) {
  const permission = manage ? ANALYTICS_MANAGE : ANALYTICS_READ;
  await scoped(scope.workspaceId, scope.projectId, (tx) =>
    requireAnalyticsAccess(tx, scope, permission),
  );
  const live = await actorScope(
    scope.workspaceId,
    scope.projectId,
    scope.userId,
  );
  if (!live || (manage && live.role !== "owner"))
    throw new DomainError("ANALYTICS_AP05_ACCESS_DENIED", 403);
  return live;
}

function pilotFrom(row: Awaited<ReturnType<typeof entity>>) {
  const value = data(row).productionAcceptance;
  return value == null ? null : productionPilotSchema.parse(value);
}

function requireActivePilot(pilot: ProductionPilot | null) {
  if (!pilot?.active)
    throw new DomainError("ANALYTICS_AP05_PILOT_INACTIVE", 409);
  return pilot;
}

function runByFingerprintWhere(
  scope: Scope,
  siteId: string,
  fingerprint: string,
) {
  return {
    workspaceId: scope.workspaceId,
    projectId: scope.projectId,
    kind: acceptanceRunKind,
    AND: [
      { data: { path: ["siteId"], equals: siteId } },
      { data: { path: ["fingerprint"], equals: fingerprint } },
    ],
  };
}

async function latestRun(
  tx: DbTx,
  scope: Scope,
  siteId: string,
  pilotId: string,
) {
  const [row] = await tx.$queryRaw<Array<{ data: unknown }>>`
    SELECT "data" FROM "Entity"
    WHERE "workspaceId" = ${scope.workspaceId}::uuid AND "projectId" = ${scope.projectId}::uuid
      AND "kind" = ${acceptanceRunKind} AND "data"->>'siteId' = ${siteId}
      AND "data"->>'pilotId' = ${pilotId}
    ORDER BY ("data"->>'revision')::int DESC, "id" DESC
    LIMIT 1`;
  return row ?? null;
}

async function currentSite(scope: Scope, siteId: string, manage = false) {
  const live = await liveActor(scope, manage);
  const row = await scoped(live.workspaceId, live.projectId, async (tx) => {
    await requireAnalyticsAccess(
      tx,
      live,
      manage ? ANALYTICS_MANAGE : ANALYTICS_READ,
    );
    return entity(tx, live, SITE_KIND, siteId);
  });
  return { live, row, pilot: pilotFrom(row) };
}

export async function readProductionAcceptance(
  scope: Scope,
  siteId: string,
  fingerprint?: string,
) {
  const live = await liveActor(scope, false);
  return scoped(live.workspaceId, live.projectId, async (tx) => {
    await requireAnalyticsAccess(tx, live, ANALYTICS_READ);
    const row = await entity(tx, live, SITE_KIND, siteId);
    const pilot = pilotFrom(row);
    const latest = pilot ? await latestRun(tx, live, row.id, pilot.id) : null;
    const requested = fingerprint
      ? await tx.entity.findFirst({
          where: runByFingerprintWhere(live, row.id, fingerprint),
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        })
      : null;
    if (fingerprint && !requested) throw new DomainError("NOT_FOUND", 404);
    const savedSnapshot = latest ? data(latest) : null;
    const latestIsCurrent =
      pilot?.active &&
      savedSnapshot?.pilotFingerprint === hash(pilot) &&
      pilot.siteConfigVersion === data(row).configVersion;
    return {
      configured: pilot !== null,
      version: row.version,
      pilot,
      latest:
        savedSnapshot &&
        (latestIsCurrent
          ? savedSnapshot
          : {
              ...savedSnapshot,
              ready: false,
              blockers: [
                ...new Set([
                  ...(Array.isArray(savedSnapshot.blockers)
                    ? savedSnapshot.blockers
                    : []),
                  "AP05_EVIDENCE_CHANGED",
                ]),
              ],
            }),
      ...(requested && { archived: data(requested) }),
    };
  });
}

export async function configureProductionAcceptance(
  scope: Scope,
  siteId: string,
  raw: unknown,
) {
  const input = configureProductionAcceptanceInput.parse(raw);
  const { live, row, pilot } = await currentSite(scope, siteId, true);
  if (row.version !== input.version)
    throw new DomainError("VERSION_CONFLICT", 409);
  let next: ProductionPilot;
  if (input.action === "pause") {
    next = { ...requireActivePilot(pilot), active: false };
  } else {
    const config = siteInput.parse(data(row).config);
    if (
      config.timezone !== pilotTimezone ||
      config.trafficClass !== "measurement" ||
      !config.consentRequired
    )
      throw new DomainError("ANALYTICS_AP05_SITE_INELIGIBLE", 409);
    const { datasets } = await listSavedMatomoDatasets(live, row.id);
    const binding = input.dataset;
    const exists = datasets.some((candidate) =>
      matchesPilotDataset(binding, candidate),
    );
    if (!exists)
      throw new DomainError("ANALYTICS_AP05_DATASET_INELIGIBLE", 409);
    const quality = await readAnalyticsDataQuality(live, row.id, {
      metricDefinition: pilotMetricDefinition,
    });
    if (
      quality.collector.state !== "healthy" ||
      quality.worker.state !== "healthy" ||
      quality.configuration.disabled ||
      quality.configuration.stale
    )
      throw new DomainError("ANALYTICS_AP05_MONITORING_NOT_READY", 409);
    next = productionPilotSchema.parse({
      id: randomUUID(),
      active: true,
      startedBy: live.userId,
      startDate: shiftPilotDate(siteToday(pilotTimezone), 1),
      siteConfigVersion: data(row).configVersion,
      dataset: binding,
      release: input.release,
      pilotReadinessSha256: input.pilotReadinessSha256,
      siteLinkEvidenceSha256: input.siteLinkEvidenceSha256,
      sessionScope: input.sessionScope,
    });
  }
  await writePilot(
    live,
    row,
    next,
    input.action === "start" ? "started" : "paused",
  );
  return readProductionAcceptance(live, row.id);
}

async function writePilot(
  live: Scope,
  row: Awaited<ReturnType<typeof entity>>,
  pilot: ProductionPilot,
  action: string,
) {
  const latestActor = await liveActor(live, true);
  await scoped(latestActor.workspaceId, latestActor.projectId, async (tx) => {
    await requireAnalyticsAccess(tx, latestActor, ANALYTICS_MANAGE);
    await lockAcceptance(tx, latestActor, row.id);
    await update(tx, latestActor, row, {
      ...data(row),
      productionAcceptance: pilot,
    });
    await audit(
      tx,
      latestActor,
      `analytics.production_acceptance_${action}`,
      row.id,
      {
        pilotId: pilot.id,
        startDate: pilot.startDate,
        pilotFingerprint: hash(pilot),
      },
    );
  });
}

export async function reconcileProductionAcceptance(
  scope: Scope,
  siteId: string,
  raw: unknown,
) {
  const { version, ...reconciliation } =
    productionReconciliationInput.parse(raw);
  const { live, row, pilot } = await currentSite(scope, siteId, true);
  const active = requireActivePilot(pilot);
  if (row.version !== version) throw new DomainError("VERSION_CONFLICT", 409);
  const days =
    (Date.parse(reconciliation.endDate) -
      Date.parse(reconciliation.startDate)) /
      86_400_000 +
    1;
  if (
    reconciliation.startDate !== active.startDate ||
    days < 14 ||
    days > 366 ||
    reconciliation.endDate >= siteToday(pilotTimezone)
  )
    throw new DomainError("ANALYTICS_AP05_RECONCILIATION_PERIOD_INVALID", 409);
  await writePilot(live, row, { ...active, reconciliation }, "reconciled");
  return readProductionAcceptance(live, row.id);
}

async function readReconciliation(
  scope: Scope,
  siteId: string,
  pilot: ProductionPilot,
  endDate: string,
) {
  const proof = pilot.reconciliation;
  if (!proof || proof.endDate !== endDate) return null;
  const catalog = await readAnalyticsGoals(scope, siteId);
  const goals = goalDefinitionSchema.array().parse(catalog.goals);
  const results = await Promise.all(
    pilotOutcomes.map(async (kind) => {
      const expected = proof.outcomes[kind];
      const goal = goals.find(
        (item) =>
          item.id === expected.goalId &&
          item.revision === expected.goalRevision &&
          item.enabled &&
          item.requireServer &&
          item.kind === "business" &&
          item.match === kind,
      );
      const report = await readAnalyticsConversions(scope, siteId, {
        startDate: proof.startDate,
        endDate,
        metricDefinition: pilotMetricDefinition,
        dimension: "date",
        limit: 1,
        conversionDefinition: "orbit-conversions-v2",
        conversionClass: "macro",
        conversionSource: "server_confirmed",
        outcomeKind: kind,
      });
      const measured = report.conversionBreakdown;
      const goalResult = report.goals.find(
        (item) =>
          item.goalId === expected.goalId &&
          item.goalRevision === expected.goalRevision,
      );
      const grossPaidByCurrency = measured?.grossPaidByCurrency ?? [];
      const byCurrency = (values: typeof grossPaidByCurrency) =>
        [...values].sort((a, b) => a.currency.localeCompare(b.currency));
      const count = measured?.bySource.server_confirmed ?? null;
      const goalMatches = goalResult?.measurement?.goalMatches ?? null;
      const verified =
        !!goal &&
        count === expected.eligibleCount &&
        goalMatches === expected.eligibleCount &&
        !report.quality.reasons.some((reason) =>
          /PENDING|MISMATCH|RETENTION_LIMIT|TRACKING_DISABLED|CONFIGURATION_STALE/.test(
            reason,
          ),
        ) &&
        (kind !== "payment_completed" ||
          hash(byCurrency(grossPaidByCurrency)) ===
            hash(byCurrency(proof.grossPaidByCurrency)));
      return {
        kind,
        count,
        goalMatches,
        expected,
        verified,
        grossPaidByCurrency,
        dataThrough: report.dataThrough,
      };
    }),
  );
  return {
    sourceEvidenceSha256: proof.sourceEvidenceSha256,
    results,
    verified: results.every((result) => result.verified),
  };
}

async function capture(
  scope: Scope,
  siteId: string,
  pilot: ProductionPilot,
  endDate: string,
  now: Date,
) {
  if (shiftPilotDate(pilot.startDate, 365) < endDate)
    throw new DomainError("ANALYTICS_AP05_REPORT_RANGE_EXCEEDED", 409);
  const input = {
    startDate: pilot.startDate,
    endDate,
    metricDefinition: pilotMetricDefinition,
  };
  const [comparisons, quality, reconciliation] = await Promise.all([
    readPilotComparisons(scope, siteId, pilot, endDate),
    readAnalyticsDataQuality(scope, siteId, input),
    readReconciliation(scope, siteId, pilot, endDate),
  ]);
  if (
    !comparisons.every(
      ({ site, matomo }) =>
        site.id === siteId &&
        matchesPilotDataset(pilot.dataset, matomo.dataset),
    )
  )
    throw new DomainError("ANALYTICS_AP05_DATASET_INELIGIBLE", 409);
  const replayWindowClosed =
    +now >= Date.parse(quality.period.end) + replayWindowMs;
  const evaluated = evaluateProductionAcceptance({
    comparisons,
    quality,
    sessionScopeVerified: !!pilot.sessionScope,
    siteLinkVerified: !!pilot.siteLinkEvidenceSha256,
    replayWindowClosed,
    confirmedOutcomesVerified:
      reconciliation?.verified === true &&
      quality.days.every((day) => day.unmappedBusinessConversions === 0),
  });
  const evidence = {
    acceptanceDefinition,
    siteId,
    pilotId: pilot.id,
    pilotFingerprint: hash(pilot),
    ...input,
    release: pilot.release,
    operatorEvidence: {
      pilotReadinessSha256: pilot.pilotReadinessSha256,
      siteLinkEvidenceSha256: pilot.siteLinkEvidenceSha256 ?? null,
      sessionScopeEvidenceSha256: pilot.sessionScope?.evidenceSha256 ?? null,
    },
    ...evaluated,
    reconciliation,
    replayWindowClosed,
    coverage: {
      period: quality.period,
      quality: quality.quality,
      days: quality.days,
      watermarks: quality.watermarks,
      qualityDefinition: quality.qualityDefinition,
      collector: quality.collector.state,
      worker: quality.worker.state,
    },
    sources: comparisons.map(
      ({ period, segment, native, matomo, timeSeries }) => ({
        period,
        segment,
        native,
        matomo: {
          ...matomo,
          dataset: {
            id: matomo.dataset.id,
            kind: matomo.dataset.kind,
            timezone: matomo.dataset.timezone,
            externalSiteId: matomo.dataset.externalSiteId,
            metricDefinition: matomo.dataset.metricDefinition,
          },
        },
        timeSeries,
      }),
    ),
  };
  return { ...evidence, fingerprint: hash(evidence) };
}

async function lockAcceptance(tx: DbTx, scope: Scope, siteId: string) {
  const lock = `${scope.workspaceId}:${scope.projectId}:${siteId}:analytics-ap05`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;
}

/** Called in the same project transaction that writes a native selection. */
export async function assertCurrentProductionAcceptance(
  tx: DbTx,
  scope: Scope,
  siteId: string,
  fingerprint: string,
) {
  await lockAcceptance(tx, scope, siteId);
  const row = await entity(tx, scope, SITE_KIND, siteId);
  const active = requireActivePilot(pilotFrom(row));
  expectPilotUnchanged(row, active);
  const latest = await latestRun(tx, scope, siteId, active.id);
  const proof = latest && data(latest);
  if (
    !proof ||
    proof.fingerprint !== fingerprint ||
    proof.ready !== true ||
    proof.pilotFingerprint !== hash(active)
  )
    throw new DomainError("ANALYTICS_AP05_EVIDENCE_CHANGED", 409);
}

async function persist(
  scope: Scope,
  siteId: string,
  pilot: ProductionPilot,
  runDay: string,
  captured: Awaited<ReturnType<typeof capture>>,
) {
  const { live } = await currentSite(scope, siteId);
  return scoped(live.workspaceId, live.projectId, async (tx) => {
    await requireAnalyticsAccess(tx, live, ANALYTICS_READ);
    await lockAcceptance(tx, live, siteId);
    const row = await entity(tx, live, SITE_KIND, siteId);
    expectPilotUnchanged(row, pilot);
    const latest = await latestRun(tx, live, siteId, pilot.id);
    const previous = latest && data(latest);
    if (
      previous?.runDay === runDay &&
      previous.fingerprint === captured.fingerprint
    )
      return previous;
    const revision =
      (typeof previous?.revision === "number" ? previous.revision : 0) + 1;
    return data(
      await create(tx, live, acceptanceRunKind, {
        ...captured,
        revision,
        runDay,
        recordedAt: new Date().toISOString(),
      }),
    );
  });
}

function expectPilotUnchanged(
  row: Awaited<ReturnType<typeof entity>>,
  pilot: ProductionPilot,
) {
  if (
    hash(pilotFrom(row)) !== hash(pilot) ||
    data(row).configVersion !== pilot.siteConfigVersion
  )
    throw new DomainError("ANALYTICS_AP05_PILOT_CHANGED", 409);
}

/** The worker calls this as the configured, currently authorized project member. */
export async function runProductionAcceptance(
  scope: Scope,
  siteId: string,
  now = new Date(),
  scheduled = false,
) {
  const { live, row, pilot } = await currentSite(scope, siteId, !scheduled);
  const active = requireActivePilot(pilot);
  expectPilotUnchanged(row, active);
  const runDay = siteToday(pilotTimezone, now);
  const endDate = active.reconciliation?.endDate ?? shiftPilotDate(runDay, -1);
  if (endDate < active.startDate) return null;
  if (scheduled) {
    const latest = await scoped(live.workspaceId, live.projectId, (tx) =>
      latestRun(tx, live, row.id, active.id),
    );
    if (
      latest &&
      data(latest).runDay === runDay &&
      data(latest).pilotFingerprint === hash(active)
    )
      return data(latest);
  }
  const captured = await capture(live, row.id, active, endDate, now);
  return persist(live, row.id, active, runDay, captured);
}

/** Promotion requires the current saved Go and a fresh evaluation of the same evidence. */
export async function verifyProductionAcceptance(
  scope: Scope,
  siteId: string,
  fingerprint: string,
) {
  const { live, row, pilot } = await currentSite(scope, siteId, true);
  const active = requireActivePilot(pilot);
  expectPilotUnchanged(row, active);
  const latest = await scoped(live.workspaceId, live.projectId, (tx) =>
    latestRun(tx, live, row.id, active.id),
  );
  const proof = latest && data(latest);
  if (
    !proof ||
    proof.fingerprint !== fingerprint ||
    proof.ready !== true ||
    typeof proof.endDate !== "string" ||
    active.reconciliation?.endDate !== proof.endDate
  )
    throw new DomainError("ANALYTICS_AP05_GO_REQUIRED", 409);
  const fresh = await capture(live, row.id, active, proof.endDate, new Date());
  if (!fresh.ready || fresh.fingerprint !== fingerprint)
    throw new DomainError("ANALYTICS_AP05_EVIDENCE_CHANGED", 409);
  const after = await currentSite(live, row.id, true);
  expectPilotUnchanged(after.row, active);
  if (after.row.version !== row.version)
    throw new DomainError("VERSION_CONFLICT", 409);
  return {
    siteVersion: row.version,
    fingerprint,
    startDate: fresh.startDate,
    endDate: fresh.endDate,
  };
}
