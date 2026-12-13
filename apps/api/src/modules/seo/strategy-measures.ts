import { rankRetentionDays } from "./competitive-store.ts";
import { isAdvancedSeoMetric } from "./advanced-contract.ts";
import { activeAdvancedPrompt } from "./advanced-evidence.ts";
import { researchEvidenceDays, seoLicense } from "./seo-licensing.ts";
import { z } from "zod";
import {
  scoped,
  type DbTx,
  type Prisma,
} from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { createLink, linksOf } from "../../platform/links/links.ts";
import { requireSeoAccess } from "./gate.ts";
import {
  DAY_MS,
  DEFAULT_SEO_PROVIDER,
  seoSite,
  seoTenant,
} from "./intelligence-store.ts";
import {
  prepareSeoPropertyProof,
  verifiedSeoProperty,
  type KeywordVisibilityProof,
} from "./keyword-visibility.ts";
import { readSeoOutcomeAccess } from "./strategy-analytics.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";
import { seoPageUrl } from "./recommendation-rules.ts";
import {
  assertStrategyResponsible,
  validateStrategyMapping,
} from "./strategy-goals.ts";
import {
  assessmentPeriods,
  compareStrategyReadings,
  isConversionMetric,
  isSearchMetric,
  searchCalendar,
  unavailableReading,
  readStrategyMetric,
} from "./strategy-evidence.ts";
import {
  measureStatus,
  strategyMetric,
  strategyMetricTier,
  isRankStrategyMetric,
  type AssessmentInput,
  type MeasureCreate,
  type MeasurePatch,
} from "./strategy-contract.ts";
import { audit, DomainError, hash } from "../../shared.ts";

type Measure = NonNullable<
  Awaited<ReturnType<DbTx["seoStrategyMeasure"]["findFirst"]>>
>;
export async function strategyMeasure(tx: DbTx, scope: Scope, id: string) {
  const measure = await tx.seoStrategyMeasure.findFirst({
    where: { ...seoTenant(scope), id, website: { archivedAt: null } },
  });
  if (!measure) throw new DomainError("SEO_MEASURE_NOT_FOUND", 404);
  return measure;
}

export async function recordMeasureEvent(
  tx: DbTx,
  scope: Scope,
  measure: Measure,
  kind: string,
  eventKey: string,
  evidence: Prisma.InputJsonValue,
) {
  return tx.seoStrategyMeasureEvent.create({
    data: {
      ...seoTenant(scope),
      websiteId: measure.websiteId,
      measureId: measure.id,
      eventKey,
      kind,
      evidence,
      actorId: scope.userId,
    },
  });
}

export async function validateMeasureCreate(
  tx: DbTx,
  scope: Scope,
  input: MeasureCreate,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE);
  const website = await seoSite(tx, scope, input.websiteId);
  const where = { ...seoTenant(scope), websiteId: input.websiteId };
  if (
    input.keywordId &&
    !(await tx.seoKeyword.findFirst({
      where: { ...where, id: input.keywordId },
      select: { id: true },
    }))
  )
    throw new DomainError("SEO_KEYWORD_NOT_FOUND", 404);
  const canonicalUrl = input.landingUrl
    ? seoPageUrl(input.landingUrl, website.url)
    : undefined;
  if (input.landingUrl && !canonicalUrl)
    throw new DomainError("SEO_CONTENT_URL_OUTSIDE_WEBSITE", 422);
  if (input.recommendationId) {
    const binding = website.properties.find(
      ({ provider }) => provider === DEFAULT_SEO_PROVIDER,
    );
    const recommendation =
      binding &&
      (await tx.seoRecommendation.findFirst({
        where: {
          ...where,
          id: input.recommendationId,
          bindingId: binding.bindingId,
        },
        select: { id: true },
      }));
    if (!recommendation)
      throw new DomainError("SEO_RECOMMENDATION_NOT_FOUND", 404);
  }
  const ownerUserId = input.ownerUserId ?? scope.userId;
  await assertStrategyResponsible(scope, ownerUserId);
  return { ...input, landingUrl: canonicalUrl, ownerUserId };
}

export async function createStrategyMeasure(
  tx: DbTx,
  scope: Scope,
  input: MeasureCreate,
  advanced?: { key: string; researchId: string; kind: string },
) {
  const fields = await validateMeasureCreate(tx, scope, input);
  if (fields.recommendationId || advanced) {
    const prior = await tx.seoStrategyMeasure.findFirst({
      where: {
        ...seoTenant(scope),
        websiteId: fields.websiteId,
        ...(advanced
          ? { advancedSourceKey: advanced.key }
          : { recommendationId: fields.recommendationId }),
      },
    });
    if (prior) return readStrategyMeasure(tx, scope, prior.id);
  }
  const measure = await tx.seoStrategyMeasure.create({
    data: {
      ...seoTenant(scope),
      ...fields,
      advancedSourceKey: advanced?.key,
      createdBy: scope.userId,
    },
  });
  await recordMeasureEvent(tx, scope, measure, "created", "created", {
    recommendationId: measure.recommendationId,
    ...(advanced
      ? { advanced: { researchId: advanced.researchId, kind: advanced.kind } }
      : {}),
    expectedEffect: measure.expectedEffect,
    landingUrl: measure.landingUrl,
    keywordId: measure.keywordId,
    ownerUserId: measure.ownerUserId,
  });
  await audit(tx, scope, "seo.strategy_measure_created", measure.id, {
    websiteId: measure.websiteId,
    kind: measure.kind,
  });
  return readStrategyMeasure(tx, scope, measure.id);
}

async function visibleTask(tx: DbTx, scope: Scope, measure: Measure) {
  if (!measure.taskId) return null;
  const links = await linksOf(tx, scope, {
    type: "seo.strategy_measure",
    id: measure.id,
  });
  const task = links.find(
    ({ object }) => object.type === "work.task" && object.id === measure.taskId,
  )?.object;
  return task?.state === "ok"
    ? { taskId: task.id, taskComplete: task.statusCategory === "done" }
    : null;
}

const storedReading = z.object({
  value: z.number().nullable(),
  accessKey: z.string().nullable().optional(),
  sampleCount: z.number().int().positive().optional(),
  sourceCapturedAt: z.iso.datetime().optional(),
  source: z.string(),
  asOf: z.string().nullable(),
  quality: z.enum(["ready", "limited", "unavailable"]),
});
const storedAssessment = z
  .object({
    metric: z.string(),
    before: storedReading,
    after: storedReading,
  })
  .passthrough();

export async function prepareMeasureRead(scope: Scope, id: string) {
  const request = await scoped(
    scope.workspaceId,
    scope.projectId,
    async (tx) => {
      await requireSeoAccess(tx, scope, SEO_READ);
      const measure = await strategyMeasure(tx, scope, id);
      const rows = await tx.seoStrategyMeasureEvent.findMany({
        where: {
          ...seoTenant(scope),
          websiteId: measure.websiteId,
          measureId: id,
          kind: "assessment",
        },
        select: { evidence: true },
        take: 50,
      });
      return {
        websiteId: measure.websiteId,
        hasSearch: rows.some(({ evidence }) => {
          const current = storedAssessment.safeParse(evidence);
          return current.success && isSearchMetric(current.data.metric);
        }),
      };
    },
  );
  return request.hasSearch
    ? prepareSeoPropertyProof(scope, request.websiteId)
    : null;
}

function viewReading(
  reading: z.output<typeof storedReading>,
  currentKey: string | null,
  retained: boolean,
) {
  const { accessKey, ...visible } = reading;
  const allowed =
    reading.value === null ||
    (retained && currentKey !== null && accessKey === currentKey);
  return allowed ? visible : unavailableReading(visible.source);
}

export async function readStrategyMeasure(
  tx: DbTx,
  scope: Scope,
  id: string,
  proof?: KeywordVisibilityProof | null,
) {
  const entitlement = await requireSeoAccess(tx, scope, SEO_READ);
  const measure = await strategyMeasure(tx, scope, id);
  const [task, events, search] = await Promise.all([
    visibleTask(tx, scope, measure),
    tx.seoStrategyMeasureEvent.findMany({
      where: {
        ...seoTenant(scope),
        websiteId: measure.websiteId,
        measureId: id,
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 100,
    }),
    verifiedSeoProperty(tx, scope, measure.websiteId, proof),
  ]);
  let conversion: Awaited<ReturnType<typeof readSeoOutcomeAccess>> | undefined;
  const history = [];
  for (const event of events) {
    if (event.kind === "task_linked" && !task) {
      history.push({ ...event, evidence: {} });
      continue;
    }
    if (event.kind !== "assessment") {
      history.push(event);
      continue;
    }
    const saved = storedAssessment.safeParse(event.evidence);
    if (!saved.success) {
      history.push({
        ...event,
        evidence: { restricted: true, comparable: false },
      });
      continue;
    }
    const { metric, before, after, ...evidence } = saved.data;
    if (isAdvancedSeoMetric(metric)) {
      const days = researchEvidenceDays(entitlement);
      const cutoff = Date.now() - days * DAY_MS;
      const available = [before, after].every(
        (reading) =>
          reading.value === null ||
          (reading.sourceCapturedAt !== undefined &&
            Date.parse(reading.sourceCapturedAt) >= cutoff),
      );
      if (seoLicense(entitlement).advanced && days > 0 && available)
        history.push(event);
      else
        history.push({
          ...event,
          evidence: { metric, restricted: true, comparable: false },
        });
      continue;
    }
    if (isRankStrategyMetric(metric)) {
      const days = researchEvidenceDays(entitlement, rankRetentionDays);
      const cutoff = Date.now() - days * DAY_MS;
      const available = [before, after].every(
        (reading) =>
          reading.value === null ||
          (reading.asOf !== null && Date.parse(reading.asOf) >= cutoff),
      );
      if (seoLicense(entitlement).professional && days > 0 && available)
        history.push(event);
      else
        history.push({
          ...event,
          evidence: { metric, restricted: true, comparable: false },
        });
      continue;
    }
    const searchMetric = isSearchMetric(metric);
    const conversionMetric = isConversionMetric(metric);
    if (!searchMetric && !conversionMetric) {
      history.push(event);
      continue;
    }
    if (conversionMetric && conversion === undefined)
      conversion = await readSeoOutcomeAccess(tx, scope, measure.websiteId);
    const currentKey = searchMetric
      ? (search?.identity.bindingId ?? null)
      : (conversion?.accessKey ?? null);
    const retained = (reading: z.output<typeof storedReading>) => {
      if (!searchMetric || !measure.keywordId || measure.landingUrl)
        return true;
      const days = search?.settings.keywordRetentionDays ?? 0;
      return (
        days > 0 &&
        reading.asOf !== null &&
        Date.parse(reading.asOf) >= Date.now() - days * DAY_MS
      );
    };
    const safeBefore = viewReading(before, currentKey, retained(before));
    const safeAfter = viewReading(after, currentKey, retained(after));
    const restricted =
      safeBefore.value !== before.value || safeAfter.value !== after.value;
    history.push({
      ...event,
      evidence: {
        ...evidence,
        metric,
        before: safeBefore,
        after: safeAfter,
        ...(restricted
          ? { restricted: true, delta: null, comparable: false }
          : {}),
      },
    });
  }
  return {
    measure: {
      ...measure,
      taskId: task?.taskId ?? null,
      taskComplete: task?.taskComplete ?? null,
      events: history,
    },
  };
}

export async function loadStrategyMeasure(scope: Scope, id: string) {
  const proof = await prepareMeasureRead(scope, id);
  return scoped(scope.workspaceId, scope.projectId, (tx) =>
    readStrategyMeasure(tx, scope, id, proof),
  );
}

export async function listStrategyMeasures(
  tx: DbTx,
  scope: Scope,
  websiteId?: string,
) {
  await requireSeoAccess(tx, scope, SEO_READ);
  if (websiteId) await seoSite(tx, scope, websiteId);
  const rows = await tx.seoStrategyMeasure.findMany({
    where: { ...seoTenant(scope), websiteId, website: { archivedAt: null } },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    take: 100,
  });
  return { items: rows.map(({ taskId: _taskId, ...row }) => row) };
}

const allowedNext = {
  proposed: ["planned"],
  planned: ["in_progress", "implemented"],
  in_progress: ["implemented"],
  implemented: [],
  evaluated: [],
} satisfies Record<ReturnType<typeof measureStatus.parse>, string[]>;

export async function patchStrategyMeasure(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: MeasurePatch,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE);
  const previous = await strategyMeasure(tx, scope, id);
  const from = measureStatus.parse(previous.status);
  const statusChanged = input.status && input.status !== from;
  if (
    statusChanged &&
    !(allowedNext[from] as readonly string[]).includes(input.status!)
  )
    throw new DomainError("SEO_MEASURE_TRANSITION_INVALID", 409);
  if (input.ownerUserId)
    await assertStrategyResponsible(scope, input.ownerUserId);
  if (input.taskId && input.taskId !== previous.taskId) {
    if (previous.taskId)
      throw new DomainError("SEO_MEASURE_TASK_ALREADY_LINKED", 409);
    await createLink(
      tx,
      scope,
      {
        source: { type: "work.task", id: input.taskId },
        target: { type: "seo.strategy_measure", id },
        relation: "implements",
      },
      { kind: "user", id: scope.userId },
    );
  }
  const implementation =
    statusChanged && input.status === "implemented"
      ? new Date(input.implementedAt ?? Date.now())
      : previous.implementedAt;
  if (
    (input.implementedAt &&
      (!statusChanged || input.status !== "implemented")) ||
    (implementation && +implementation > Date.now())
  )
    throw new DomainError("SEO_MEASURE_IMPLEMENTATION_DATE_INVALID", 422);
  if (
    !statusChanged &&
    (!input.taskId || previous.taskId === input.taskId) &&
    (!input.ownerUserId || previous.ownerUserId === input.ownerUserId)
  )
    return readStrategyMeasure(tx, scope, id);
  const measure = await tx.seoStrategyMeasure.update({
    where: { id },
    data: {
      status: input.status,
      taskId: input.taskId,
      ownerUserId: input.ownerUserId,
      implementedAt: implementation,
    },
  });
  if (statusChanged)
    await recordMeasureEvent(
      tx,
      scope,
      measure,
      "status_changed",
      "status:" + measure.status,
      {
        from,
        to: measure.status,
        implementedAt: implementation?.toISOString() ?? null,
      },
    );
  if (input.taskId && input.taskId !== previous.taskId)
    await recordMeasureEvent(tx, scope, measure, "task_linked", "task", {
      taskId: input.taskId,
    });
  if (input.ownerUserId && input.ownerUserId !== previous.ownerUserId)
    await recordMeasureEvent(
      tx,
      scope,
      measure,
      "responsible_changed",
      crypto.randomUUID(),
      { from: previous.ownerUserId, to: input.ownerUserId },
    );
  await audit(tx, scope, "seo.strategy_measure_updated", id, {
    fields: Object.keys(input),
  });
  return readStrategyMeasure(tx, scope, id);
}

const assessmentKey = (
  input: AssessmentInput,
  timezone: string,
  accessKey: string | null,
) => "assessment:" + hash([input, timezone, accessKey]);
export async function assessmentContext(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: AssessmentInput,
) {
  await requireSeoAccess(
    tx,
    scope,
    SEO_MANAGE,
    strategyMetricTier(input.metric),
  );
  const measure = await strategyMeasure(tx, scope, id);
  if (!measure.implementedAt)
    throw new DomainError("SEO_MEASURE_IMPLEMENTATION_REQUIRED", 409);
  if (Boolean(input.geoPromptId) !== (input.metric === "ai_citation_share"))
    throw new DomainError("SEO_GOAL_METRIC_SCOPE_UNSUPPORTED", 422);
  const prompt = input.geoPromptId
    ? await activeAdvancedPrompt(
        tx,
        scope,
        measure.websiteId,
        input.geoPromptId,
      )
    : null;
  const search = isSearchMetric(input.metric);
  const conversion = isConversionMetric(input.metric);
  const analytics = conversion
    ? await readSeoOutcomeAccess(tx, scope, measure.websiteId)
    : null;
  if (conversion && !analytics)
    throw new DomainError("SEO_MEASURE_SOURCE_CALENDAR_UNAVAILABLE", 409);
  const timezone = search ? searchCalendar : (analytics?.timezone ?? "UTC");
  const bindingId = search
    ? ((await seoSite(tx, scope, measure.websiteId)).properties.find(
        ({ provider }) => provider === DEFAULT_SEO_PROVIDER,
      )?.bindingId ?? null)
    : null;
  const accessKey = bindingId ?? analytics?.accessKey ?? null;
  const key = assessmentKey(
    input,
    timezone,
    prompt ? hash([prompt.id, prompt.updatedAt]) : accessKey,
  );
  const periods = assessmentPeriods(input, measure.implementedAt, timezone);
  if (input.conversionMappingId) {
    if (!isConversionMetric(input.metric))
      throw new DomainError("SEO_GOAL_METRIC_SCOPE_UNSUPPORTED", 422);
    await validateStrategyMapping(
      tx,
      scope,
      measure.websiteId,
      input.conversionMappingId,
      input.metric,
    );
  } else if (
    isConversionMetric(input.metric) &&
    input.metric !== "conversion_rate"
  ) {
    throw new DomainError("SEO_CONVERSION_MAPPING_REQUIRED", 422);
  }
  const where = {
    ...seoTenant(scope),
    websiteId: measure.websiteId,
    measureId: measure.id,
  };
  const existing = await tx.seoStrategyMeasureEvent.findFirst({
    where: { ...where, eventKey: key },
    select: { evidence: true },
  });
  const comparable =
    existing?.evidence &&
    typeof existing.evidence === "object" &&
    "comparable" in existing.evidence &&
    existing.evidence.comparable === true;
  const count = await tx.seoStrategyMeasureEvent.count({
    where: { ...where, kind: "assessment" },
  });
  if (count >= 50 && !comparable)
    throw new DomainError("SEO_MEASURE_ASSESSMENT_LIMIT", 409);
  return {
    measure,
    periods,
    timezone,
    accessKey,
    key,
    alreadyCompared: Boolean(comparable),
  };
}

export async function assessStrategyMeasure(
  scope: Scope,
  id: string,
  input: AssessmentInput,
  options: {
    confirm?: (tx: DbTx) => Promise<boolean>;
    approvedKey?: string;
  } = {},
) {
  const run = <T>(fn: (tx: DbTx) => Promise<T>) =>
    scoped(scope.workspaceId, scope.projectId, fn);
  const initial = await run((tx) => assessmentContext(tx, scope, id, input));
  if (options.approvedKey && options.approvedKey !== initial.key)
    throw new DomainError("SEO_MEASURE_SOURCE_CHANGED", 409);
  if (initial.alreadyCompared) return loadStrategyMeasure(scope, id);
  const { measure, periods } = initial;
  const target = {
    websiteId: measure.websiteId,
    keywordId:
      isConversionMetric(input.metric) || isAdvancedSeoMetric(input.metric)
        ? null
        : measure.keywordId,
    landingUrl:
      isConversionMetric(input.metric) || isAdvancedSeoMetric(input.metric)
        ? null
        : measure.landingUrl,
    metric: input.metric,
    conversionMappingId: input.conversionMappingId,
    geoPromptId: input.geoPromptId,
  };
  const [baseline, followUp] = await Promise.all([
    readStrategyMetric(scope, target, periods.before),
    readStrategyMetric(scope, target, periods.after),
  ]);
  const assessment = compareStrategyReadings(baseline, followUp);
  await run(async (tx) => {
    const current = await assessmentContext(tx, scope, id, input);
    const { measure: latest, alreadyCompared } = current;
    if (alreadyCompared || (options.confirm && !(await options.confirm(tx))))
      return;
    if (latest.implementedAt?.getTime() !== measure.implementedAt?.getTime())
      throw new DomainError("SEO_MEASURE_CHANGED", 409);
    if (
      current.key !== initial.key ||
      [baseline, followUp].some(
        ({ accessKey }) =>
          accessKey !== null && accessKey !== current.accessKey,
      )
    )
      throw new DomainError("SEO_MEASURE_SOURCE_CHANGED", 409);
    const eventKey = assessment.comparable
      ? current.key
      : current.key + ":partial:" + hash(assessment);
    if (
      await tx.seoStrategyMeasureEvent.findFirst({
        where: {
          ...seoTenant(scope),
          websiteId: latest.websiteId,
          measureId: id,
          eventKey,
        },
        select: { id: true },
      })
    )
      return;
    await recordMeasureEvent(tx, scope, latest, "assessment", eventKey, {
      metric: input.metric,
      periods,
      timezone: current.timezone,
      measurementScope:
        isConversionMetric(input.metric) || isAdvancedSeoMetric(input.metric)
          ? "website"
          : latest.landingUrl
            ? "landing_page"
            : latest.keywordId
              ? "keyword"
              : "website",
      conversionMappingId: input.conversionMappingId ?? null,
      geoPromptId: input.geoPromptId ?? null,
      ...assessment,
    });
    if (assessment.comparable && latest.status !== "evaluated") {
      const updated = await tx.seoStrategyMeasure.update({
        where: { id },
        data: { status: "evaluated" },
      });
      await recordMeasureEvent(
        tx,
        scope,
        updated,
        "status_changed",
        "status:evaluated",
        { from: latest.status, to: "evaluated" },
      );
    }
    await audit(tx, scope, "seo.strategy_measure_assessed", id, {
      comparable: assessment.comparable,
      metric: input.metric,
    });
  });
  return loadStrategyMeasure(scope, id);
}
