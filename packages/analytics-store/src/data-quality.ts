import type { PoolClient } from "pg";
import { z } from "zod";
import type { AnalyticsScope } from "./index.ts";
import { analyticsMetricDefinitions } from "./reporting.ts";

export const dataQualityInput = z
  .strictObject({
    startDate: z.iso.date(),
    endDate: z.iso.date(),
    timezone: z.string().max(100),
    metricDefinition: z
      .enum(analyticsMetricDefinitions)
      .default("orbit-native-v1"),
  })
  .refine(({ startDate, endDate }) => {
    const days = (Date.parse(endDate) - Date.parse(startDate)) / 86_400_000;
    return days >= 0 && days < 366;
  }, "QUALITY_RANGE_MAX_366_DAYS");

type MetricDefinition = z.output<typeof dataQualityInput>["metricDefinition"];
type Scoped = <T>(
  scope: AnalyticsScope,
  operation: (client: PoolClient) => Promise<T>,
) => Promise<T>;
type ServiceStatus = {
  state: "healthy" | "unavailable" | "unknown";
  checkedAt: string | null;
};

const counters = {
  accepted: "acceptedEvents",
  duplicate: "duplicateEvents",
  rejected: "rejectedRequests",
  processed: "processedEvents",
  quarantined: "quarantinedEvents",
  retry: "retryAttempts",
  unmapped_business: "unmappedBusinessConversions",
} as const;
type CounterKind = keyof typeof counters;
type DayCounts = Record<(typeof counters)[CounterKind], number | null>;
type DayStatus =
  | "observed"
  | "observed_zero"
  | "partial"
  | "unknown"
  | "open"
  | "outside_retention";
type DayQuality = DayCounts & {
  date: string;
  status: DayStatus;
  reasons: string[];
  observedEvents: number | null;
  pendingEvents: number;
  periodQuarantinedEvents: number;
  derivedPending: number;
  missingSessionIdentity: number;
  missingVisitorIdentity: number;
  collectorMinutesChecked: number;
  workerMinutesChecked: number;
  expectedMinutes: number;
};

export type AnalyticsDataQuality = {
  source: "orbit-native";
  metricDefinition: MetricDefinition;
  qualityDefinition: "orbit-data-quality-v1";
  period: {
    startDate: string;
    endDate: string;
    start: string;
    end: string;
    timezone: string;
  };
  dataThrough: string | null;
  quality: {
    status: "observed" | "partial" | "unknown";
    reasons: string[];
    missingDays: string[];
  };
  days: DayQuality[];
  queue: {
    pending: number;
    quarantined: number;
    derivedPending: number;
    oldestPendingAgeSeconds: number | null;
    derivedOldestAgeSeconds: number | null;
  };
  collector: ServiceStatus;
  worker: ServiceStatus;
  watermarks: {
    occurredAt: string | null;
    receivedAt: string | null;
    processedAt: string | null;
  };
  diagnostics: {
    missingSessionIdentity: number;
    missingVisitorIdentity: number;
    unattributedBusinessConversions: number;
  };
};

export async function recordQualityCount(
  client: PoolClient,
  scope: AnalyticsScope,
  kind: CounterKind,
  count = 1,
) {
  if (!count) return;
  await client.query(
    `INSERT INTO analytics.quality_counts AS q
      (workspace_id,project_id,site_id,bucket,kind,count,last_at)
      VALUES($1,$2,$3,date_trunc('minute',statement_timestamp(),'UTC'),$4,$5,statement_timestamp())
      ON CONFLICT(workspace_id,project_id,site_id,bucket,kind) DO UPDATE
      SET count=q.count+excluded.count,last_at=greatest(q.last_at,excluded.last_at)`,
    [scope.workspaceId, scope.projectId, scope.siteId, kind, count],
  );
}

type ServiceCheck = {
  service: string;
  checked_at: Date;
  last_healthy: boolean;
};
const serviceStatus = (
  row: ServiceCheck | undefined,
  now: Date,
): ServiceStatus => {
  if (!row) return { state: "unknown", checkedAt: null };
  return {
    state:
      !row.last_healthy || +now - +row.checked_at > 120_000
        ? "unavailable"
        : "healthy",
    checkedAt: row.checked_at.toISOString(),
  };
};
export async function readQualityServiceStatus(
  client: Pick<PoolClient, "query">,
) {
  const result = await client.query<ServiceCheck>(
    "SELECT * FROM analytics.quality_service_status()",
  );
  const now = new Date();
  return {
    collector: serviceStatus(
      result.rows.find((row) => row.service === "collector"),
      now,
    ),
    worker: serviceStatus(
      result.rows.find((row) => row.service === "worker"),
      now,
    ),
  };
}

type Calendar = {
  day: string;
  start: Date;
  end: Date;
  now: Date;
  before_retention: boolean;
  crosses_retention: boolean;
  policy_known: boolean;
  continuously_active: boolean;
};
type Observations = {
  day: string;
  events: string;
  occurrence: Date;
  receipt: Date;
  missing_sessions: string;
  missing_visitors: string;
  conflicted_events: string;
};
type DailyCounter = {
  day: string;
  kind: CounterKind;
  count: string;
  last_at: Date;
};

function indexByDay<T extends { day: string }>(rows: T[]) {
  return new Map(rows.map((row) => [row.day, row]));
}

function newest(dates: Date[]) {
  return dates.length
    ? new Date(Math.max(...dates.map(Number))).toISOString()
    : null;
}

function dailyStatus(input: {
  calendar: Calendar;
  observed: number;
  operationalEvidence: boolean;
  fullyMonitored: boolean;
  hasFailures: boolean;
  noAcceptedRequests: boolean;
}) {
  const {
    calendar,
    observed,
    operationalEvidence,
    fullyMonitored,
    hasFailures,
  } = input;
  if (calendar.before_retention) return "outside_retention";
  if (+calendar.end > +calendar.now) return "open";
  if (!calendar.crosses_retention && fullyMonitored && !hasFailures) {
    if (observed) return "observed";
    if (input.noAcceptedRequests) return "observed_zero";
  }
  return observed || operationalEvidence ? "partial" : "unknown";
}

export function analyticsDataQuality(reportScoped: Scoped) {
  return {
    async readDataQuality(
      scope: AnalyticsScope,
      raw: z.input<typeof dataQualityInput>,
    ): Promise<AnalyticsDataQuality> {
      const input = dataQualityInput.parse(raw);
      new Intl.DateTimeFormat("en", { timeZone: input.timezone });
      return reportScoped(scope, async (client) => {
        const site = (
          await client.query<{
            retention_days: number;
            enabled: boolean;
            suspended: boolean;
            configuration_stale: boolean;
          }>(`SELECT retention_days,enabled,suspended,valid_until<=now() AS configuration_stale
             FROM analytics.sites`)
        ).rows[0];
        if (!site) throw new Error("ANALYTICS_SITE_NOT_FOUND");
        const calendar = (
          await client.query<Calendar>(
            `WITH days AS (
             SELECT $1::date+i AS day FROM generate_series(0,$2::date-$1::date) i
           ), windows AS (
             SELECT day, day::timestamp AT TIME ZONE $3 AS start,
               (day+1)::timestamp AT TIME ZONE $3 AS end FROM days
           )
           SELECT to_char(day,'YYYY-MM-DD') AS day,start,"end",now(),
             "end"<=now()-make_interval(days=>$4) AS before_retention,
             start<now()-make_interval(days=>$4) AS crosses_retention,
             EXISTS(SELECT 1 FROM analytics.quality_site_policy p WHERE p.effective_at<=w.start) AS policy_known,
             coalesce((SELECT p.active FROM analytics.quality_site_policy p
               WHERE p.effective_at<=w.start ORDER BY p.effective_at DESC LIMIT 1),false)
               AND NOT EXISTS(SELECT 1 FROM analytics.quality_site_policy p
               WHERE NOT p.active AND p.effective_at>w.start AND p.effective_at<w."end") AS continuously_active
           FROM windows w ORDER BY start`,
            [
              input.startDate,
              input.endDate,
              input.timezone,
              site.retention_days,
            ],
          )
        ).rows;
        const start = calendar[0].start;
        const end = calendar[calendar.length - 1].end;
        const periodArgs = [start, end, input.timezone];
        const operations = (
          await client.query<DailyCounter>(
            `SELECT to_char(bucket AT TIME ZONE $3,'YYYY-MM-DD') AS day,kind,sum(count) AS count,max(last_at) AS last_at
           FROM analytics.quality_counts WHERE bucket >= $1 AND bucket < $2 GROUP BY 1,2`,
            periodArgs,
          )
        ).rows;
        const operationsByDay = new Map<string, Partial<DayCounts>>();
        for (const row of operations) {
          const values = operationsByDay.get(row.day) ?? {};
          values[counters[row.kind]] = Number(row.count);
          operationsByDay.set(row.day, values);
        }
        const observations = (
          await client.query<Observations>(
            `WITH observations AS MATERIALIZED (
             SELECT occurred_at,received_at,payload, payload->>'sessionId' AS session_id
             FROM analytics.events WHERE occurred_at>=$1 AND occurred_at<$2
               AND NOT (payload @> '{"businessVersion":2}'::jsonb)
               AND (NOT $4 OR payload @> '{"source":"browser","observationVersion":2}'::jsonb)
           ), selected_sessions AS (
             SELECT DISTINCT session_id FROM observations WHERE $4 AND session_id IS NOT NULL
           ), conflicts AS (
             SELECT s.session_id FROM selected_sessions s
             JOIN analytics.events e ON e.payload->>'sessionId'=s.session_id
             WHERE e.payload @> '{"source":"browser","observationVersion":2}'::jsonb
             GROUP BY s.session_id
             HAVING count(DISTINCT e.payload->>'visitorId')<>1
               OR count(*) FILTER(WHERE e.payload ? 'visitorId')<>count(*)
           )
           SELECT to_char(occurred_at AT TIME ZONE $3,'YYYY-MM-DD') AS day,
             count(*) events,max(occurred_at) occurrence,max(received_at) receipt,
             count(*) FILTER(WHERE o.session_id IS NULL OR c.session_id IS NOT NULL) missing_sessions,
             count(*) FILTER(WHERE NOT (payload ? 'visitorId') OR c.session_id IS NOT NULL) missing_visitors,
             count(*) FILTER(WHERE c.session_id IS NOT NULL) conflicted_events
           FROM observations o LEFT JOIN conflicts c USING(session_id) GROUP BY 1`,
            [...periodArgs, input.metricDefinition === "orbit-native-v2"],
          )
        ).rows;
        const observedByDay = indexByDay(observations);
        const queue = (
          await client.query<
            Omit<
              AnalyticsDataQuality["queue"],
              "pending" | "quarantined" | "derivedPending"
            > & {
              pending: string;
              quarantined: string;
              derivedPending: string;
              unplacedRows: string;
            }
          >("SELECT * FROM analytics.quality_queue()")
        ).rows[0];
        const queuedByDay = indexByDay(
          (
            await client.query<{
              day: string;
              pending: string;
              quarantined: string;
              derived: string;
            }>(
              "SELECT * FROM analytics.quality_period_queue($1,$2,$3)",
              periodArgs,
            )
          ).rows,
        );
        const monitoring = (
          await client.query<{
            day: string;
            service: string;
            checked: number;
            failures: number;
          }>(
            "SELECT * FROM analytics.quality_service_coverage($1,$2,$3)",
            periodArgs,
          )
        ).rows;
        const collectors = indexByDay(
          monitoring.filter((row) => row.service === "collector"),
        );
        const workers = indexByDay(
          monitoring.filter((row) => row.service === "worker"),
        );
        const probes = await readQualityServiceStatus(client);
        const unassigned = (
          await client.query<{ count: string }>(
            `SELECT count(DISTINCT event_id) FROM analytics.conversion_facts
           WHERE occurred_at>=$1 AND occurred_at<$2 AND business_version=2 AND session_id IS NULL`,
            [start, end],
          )
        ).rows[0];
        const missingIdentity = {
          missingSessionIdentity: 0,
          missingVisitorIdentity: 0,
        };
        const days = calendar.map((entry): DayQuality => {
          const observed = observedByDay.get(entry.day);
          const ops = operationsByDay.get(entry.day);
          const queued = queuedByDay.get(entry.day);
          const collector = collectors.get(entry.day);
          const worker = workers.get(entry.day);
          const expectedMinutes = (+entry.end - +entry.start) / 60_000;
          const monitoringComplete =
            expectedMinutes > 0 &&
            (collector?.checked ?? 0) >= expectedMinutes &&
            (worker?.checked ?? 0) >= expectedMinutes;
          const scopedIssues =
            Number(queued?.pending ?? 0) +
            Number(queued?.quarantined ?? 0) +
            Number(queued?.derived ?? 0);
          const hasFailures =
            (collector?.failures ?? 0) > 0 || (worker?.failures ?? 0) > 0;
          const issues =
            hasFailures || scopedIssues > 0 || Number(queue.unplacedRows) > 0;
          const fullyMonitored =
            monitoringComplete && entry.continuously_active;
          const receivedZero = !ops?.acceptedEvents && !ops?.duplicateEvents;
          const status = dailyStatus({
            calendar: entry,
            observed: Number(observed?.events ?? 0),
            operationalEvidence: Boolean(ops || scopedIssues || hasFailures),
            fullyMonitored,
            hasFailures: issues,
            noAcceptedRequests: receivedZero,
          });
          const sessionGaps = Number(observed?.missing_sessions ?? 0);
          const visitorGaps = Number(observed?.missing_visitors ?? 0);
          missingIdentity.missingSessionIdentity += sessionGaps;
          missingIdentity.missingVisitorIdentity += visitorGaps;
          const reasons = [
            ...(!entry.policy_known
              ? ["NO_SITE_POLICY_EVIDENCE"]
              : !entry.continuously_active
                ? ["SITE_NOT_CONTINUOUSLY_ACTIVE"]
                : []),
            ...(!monitoringComplete ? ["INCOMPLETE_SERVICE_MONITORING"] : []),
            ...(hasFailures ? ["COLLECTOR_PROBE_FAILED"] : []),
            ...(Number(queued?.pending) ? ["PENDING_EVENTS"] : []),
            ...(Number(queued?.quarantined) ? ["QUARANTINED_EVENTS"] : []),
            ...(Number(queued?.derived) ? ["DERIVED_PROCESSING_PENDING"] : []),
            ...(Number(queue.unplacedRows)
              ? ["LEGACY_INBOX_TIMESTAMPS_INCOMPLETE"]
              : []),
            ...(entry.crosses_retention ? ["RETENTION_LIMIT"] : []),
            ...(Number(observed?.conflicted_events)
              ? ["SESSION_IDENTITY_CONFLICT"]
              : []),
            ...(sessionGaps ? ["SESSION_IDENTIFIERS_INCOMPLETE"] : []),
            ...(visitorGaps ? ["VISITOR_IDENTIFIERS_INCOMPLETE"] : []),
            ...(status === "open" ? ["OPEN_PERIOD"] : []),
            ...(status === "observed_zero"
              ? ["ZERO_ACCEPTED_EVENTS_DURING_MONITORED_WINDOW"]
              : []),
          ];
          const completeCounters =
            fullyMonitored &&
            !hasFailures &&
            !entry.crosses_retention &&
            +entry.end <= +entry.now;
          const values = Object.fromEntries(
            Object.values(counters).map((field) => [
              field,
              ops?.[field] ?? (completeCounters ? 0 : null),
            ]),
          ) as DayCounts;
          return {
            ...values,
            date: entry.day,
            status,
            reasons,
            observedEvents: observed
              ? Number(observed.events)
              : status === "observed_zero"
                ? 0
                : null,
            pendingEvents: Number(queued?.pending ?? 0),
            periodQuarantinedEvents: Number(queued?.quarantined ?? 0),
            derivedPending: Number(queued?.derived ?? 0),
            missingSessionIdentity: sessionGaps,
            missingVisitorIdentity: visitorGaps,
            collectorMinutesChecked: collector?.checked ?? 0,
            workerMinutesChecked: worker?.checked ?? 0,
            expectedMinutes,
          };
        });
        const lastReceived = newest(
          observations.map((observation) => observation.receipt),
        );
        return {
          source: "orbit-native",
          metricDefinition: input.metricDefinition,
          qualityDefinition: "orbit-data-quality-v1",
          period: {
            startDate: input.startDate,
            endDate: input.endDate,
            timezone: input.timezone,
            start: start.toISOString(),
            end: end.toISOString(),
          },
          dataThrough: lastReceived,
          quality: {
            status: days.every(
              ({ status }) =>
                status === "observed" || status === "observed_zero",
            )
              ? "observed"
              : days.some(
                    ({ status, observedEvents }) =>
                      observedEvents !== null || status === "partial",
                  )
                ? "partial"
                : "unknown",
            reasons: [
              ...new Set([
                "OBSERVATION_COVERAGE_UNKNOWN",
                ...(!site.enabled || site.suspended
                  ? ["TRACKING_DISABLED"]
                  : site.configuration_stale
                    ? ["CONFIGURATION_STALE"]
                    : []),
                ...days.flatMap(({ reasons }) => reasons),
              ]),
            ],
            missingDays: days
              .filter((day) => day.observedEvents === null)
              .map((day) => day.date),
          },
          days,
          queue: {
            pending: Number(queue.pending),
            quarantined: Number(queue.quarantined),
            derivedPending: Number(queue.derivedPending),
            oldestPendingAgeSeconds: queue.oldestPendingAgeSeconds,
            derivedOldestAgeSeconds: queue.derivedOldestAgeSeconds,
          },
          ...probes,
          watermarks: {
            occurredAt: newest(
              observations.map((observation) => observation.occurrence),
            ),
            receivedAt: lastReceived,
            processedAt: newest(
              operations
                .filter(({ kind }) => kind === "processed")
                .map(({ last_at }) => last_at),
            ),
          },
          diagnostics: {
            ...missingIdentity,
            unattributedBusinessConversions: Number(unassigned.count),
          },
        };
      });
    },
  };
}
