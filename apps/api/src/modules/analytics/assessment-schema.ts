const text = { type: "string" };
const nullableText = { type: "string", nullable: true };
const count = { type: "integer", minimum: 0 };
const nullableCount = { ...count, nullable: true };
const nullableNumber = { type: "number", nullable: true };
const reasons = { type: "array", items: text };
const object = (
  properties: Record<string, unknown>,
  required = Object.keys(properties),
) => ({
  type: "object",
  properties,
  required,
  additionalProperties: true,
});
const array = (items: unknown) => ({ type: "array", items });

const quality = object({ status: text, reasons, missingDays: array(text) });
const site = object({ id: text, name: text, timezone: text });
const dateRange = { startDate: text, endDate: text };

const serviceStatus = object({ state: text, checkedAt: nullableText });
const qualityDay = object({
  date: text,
  status: text,
  reasons,
  observedEvents: nullableCount,
  acceptedEvents: nullableCount,
  processedEvents: nullableCount,
  rejectedRequests: nullableCount,
  duplicateEvents: nullableCount,
  quarantinedEvents: nullableCount,
  retryAttempts: nullableCount,
  unmappedBusinessConversions: nullableCount,
  pendingEvents: count,
  periodQuarantinedEvents: count,
  derivedPending: count,
  missingSessionIdentity: count,
  missingVisitorIdentity: count,
  collectorMinutesChecked: count,
  workerMinutesChecked: count,
  expectedMinutes: count,
});

export const dataQualityResponseSchema = object(
  {
    source: text,
    metricDefinition: text,
    qualityDefinition: text,
    site,
    period: object({ ...dateRange, start: text, end: text, timezone: text }),
    dataThrough: nullableText,
    quality,
    days: array(qualityDay),
    queue: object({
      pending: count,
      quarantined: count,
      derivedPending: count,
      oldestPendingAgeSeconds: nullableNumber,
      derivedOldestAgeSeconds: nullableNumber,
    }),
    collector: serviceStatus,
    worker: serviceStatus,
    watermarks: object({
      occurredAt: nullableText,
      receivedAt: nullableText,
      processedAt: nullableText,
    }),
    diagnostics: object({
      missingSessionIdentity: count,
      missingVisitorIdentity: count,
      unattributedBusinessConversions: count,
    }),
    trafficClass: text,
    configuration: object({
      stale: { type: "boolean" },
      disabled: { type: "boolean" },
      validUntil: text,
    }),
    testKind: text,
    measurementSiteId: text,
  },
  [
    "source",
    "metricDefinition",
    "qualityDefinition",
    "site",
    "period",
    "dataThrough",
    "quality",
    "days",
    "queue",
    "collector",
    "worker",
    "watermarks",
    "diagnostics",
    "trafficClass",
    "configuration",
  ],
);

const dataset = object(
  {
    kind: { type: "string", enum: ["transfer", "marketing"] },
    id: text,
    label: text,
    timezone: text,
    externalSiteId: text,
    metricDefinition: text,
    connectionId: text,
    startDate: text,
    endDate: text,
  },
  ["kind", "id", "label", "timezone", "externalSiteId", "metricDefinition"],
);

export const matomoDatasetsResponseSchema = object({
  datasets: array(dataset),
});

const savedRow = object(
  {
    id: text,
    date: text,
    reportMethod: text,
    label: text,
    metrics: { type: "object", additionalProperties: nullableNumber },
    complete: { type: "boolean" },
    limitations: reasons,
    sourceUpdatedAt: nullableText,
    sourceReceivedAt: text,
    correctionVersion: count,
    deleted: { type: "boolean" },
    externalGoalId: text,
    currency: text,
    nativeGoal: object({ id: text, revision: count }),
  },
  [
    "id",
    "date",
    "reportMethod",
    "label",
    "metrics",
    "complete",
    "limitations",
    "sourceUpdatedAt",
    "sourceReceivedAt",
    "correctionVersion",
    "deleted",
  ],
);
export const matomoReportsResponseSchema = object({
  source: text,
  metricDefinition: text,
  dataset,
  quality,
  period: object({ ...dateRange, timezone: text }),
  segment: text,
  rows: array(savedRow),
  totalRows: count,
  limit: count,
  offset: count,
  dataThrough: nullableText,
  lastCheckedAt: nullableText,
});

const comparisonRow = object(
  {
    key: text,
    label: text,
    dimension: text,
    unit: text,
    native: nullableNumber,
    matomo: nullableNumber,
    status: text,
    reasons,
    delta: {
      ...object(
        {
          absolute: { type: "number" },
          relative: nullableNumber,
          percentagePoints: { type: "number" },
        },
        ["absolute", "relative"],
      ),
      nullable: true,
    },
  },
  [
    "key",
    "label",
    "dimension",
    "native",
    "matomo",
    "status",
    "reasons",
    "delta",
  ],
);

export const providerComparisonResponseSchema = object({
  source: text,
  metricDefinition: text,
  site,
  segment: text,
  period: object({
    ...dateRange,
    nativeTimezone: text,
    matomoTimezone: text,
    nativeStart: text,
    nativeEnd: text,
    matomoStart: text,
    matomoEnd: text,
  }),
  native: object({
    metricDefinition: text,
    dataThrough: nullableText,
    quality,
  }),
  matomo: object({
    dataset,
    dataThrough: nullableText,
    lastCheckedAt: nullableText,
    quality,
  }),
  rows: array(comparisonRow),
  timeSeries: array(
    object({ date: text, pageviews: comparisonRow, sessions: comparisonRow }),
  ),
});
