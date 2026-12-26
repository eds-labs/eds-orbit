"use client";
import { useState, type FormEvent } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Activity } from "lucide-react";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Button, Empty, Loading } from "@/components/ui/primitives";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import { useShell } from "@/platform/shell/shell-context";
import { useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { analyticsPath, dateLabel, measurementSite, sitePath, type AnalyticsSite, type AnalyticsSites } from "./api";
import { assessmentPath, type DataQualityReport } from "./assessment-api";
import { assessmentText } from "./assessment-labels";
import {
  AssessmentFields,
  AssessmentPagination,
  AssessmentReasons,
  AssessmentStatus,
  AssessmentTable,
  NumberOrMissing,
  type AssessmentSelection,
} from "./assessment-ui";
import type { ImportRun } from "./import-api";
import { defaultPeriod, validReportRange } from "./report-api";
import { reportText } from "./report-labels";
import styles from "./reports.module.css";

export function AnalyticsDataQuality() {
  const { project } = useWorkspace();
  return <QualityWorkspace key={project.id} />;
}

function QualityWorkspace() {
  const { project, locale } = useWorkspace();
  const t = assessmentText(locale);
  const search = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { hrefOf } = useShell();
  const sites = useResource<AnalyticsSites>(analyticsPath(project.id, "/sites?trafficClass=all"));
  const [selection, setSelection] = useState<AssessmentSelection>(() => {
    const defaults = defaultPeriod(project.timezone);
    return {
      siteId: search?.get("site") ?? "",
      startDate: search?.get("startDate") ?? defaults.startDate,
      endDate: search?.get("endDate") ?? defaults.endDate,
      metricDefinition: search?.get("metricDefinition") === "orbit-native-v1" ? "orbit-native-v1" : "orbit-native-v2",
    };
  });
  const [draft, setDraft] = useState(selection);
  const [invalid, setInvalid] = useState(false);
  const available = sites.error ? undefined : sites.data?.sites;
  const site = selection.siteId
    ? available?.find((item) => item.id === selection.siteId)
    : measurementSite(available);
  const { startDate, endDate, metricDefinition } = selection;
  const valid = validReportRange(startDate, endDate);
  const path = site && valid
    ? assessmentPath(project.id, site.id, "/data-quality", { startDate, endDate }, { metricDefinition })
    : null;
  const resource = useResource<DataQualityReport>(path);
  const current = resource.path === path && !resource.error ? resource.data : null;

  function apply(event: FormEvent) {
    event.preventDefault();
    if (!validReportRange(draft.startDate, draft.endDate)) {
      setInvalid(true);
      return;
    }
    const selectedId = draft.siteId || site?.id;
    if (!selectedId || !available?.some((choice) => choice.id === selectedId)) return;
    const updated = { ...draft, siteId: selectedId };
    setSelection(updated);
    setInvalid(false);
    const params = new URLSearchParams({
      site: updated.siteId,
      startDate: updated.startDate,
      endDate: updated.endDate,
      metricDefinition: updated.metricDefinition,
    });
    router.replace(`${pathname}?${params}`, { scroll: false });
  }

  return (
    <div className={styles.workspace}>
      <PageHead title={t.quality} description={t.qualityIntro}>
        <Button
          variant="outline"
          disabled={!path || resource.loading}
          onClick={() => { sites.refresh(); resource.refresh(); }}
        >
          {t.refresh}
        </Button>
      </PageHead>
      <ResourceError error={sites.error} retry={sites.refresh} />
      {sites.loading && !sites.data && <Loading />}
      {available?.length === 0 && <Empty icon={Activity} title={reportText(locale).noSites} />}
      {!!available?.length && (
        <form className={styles.filters} aria-label={t.apply} onSubmit={apply}>
          <AssessmentFields
            sites={available}
            selection={{ ...draft, siteId: draft.siteId || site?.id || "" }}
            onChange={setDraft}
            locale={locale}
          />
          <Button type="submit">{t.apply}</Button>
        </form>
      )}
      {(invalid || !valid) && <Alert kind="error">{t.invalidRange}</Alert>}
      {available && !site && selection.siteId && <Alert kind="warning">{t.unknownSite}</Alert>}
      {!!available?.length && !selection.siteId && !site && <Alert>{t.onlyTestSites}</Alert>}
      {resource.errorPath === path && <ResourceError error={resource.error} retry={resource.refresh} />}
      {resource.loading && path && <Loading />}
      {current && site && <QualityDetails key={path} report={current} locale={locale} />}
      {site && site.trafficClass !== "test" && (
        <ImportStatus
          site={site}
          projectId={project.id}
          locale={locale}
          href={`${hrefOf("analytics-imports")}?${new URLSearchParams({ site: site.id })}`}
        />
      )}
    </div>
  );
}

function ImportStatus({
  site, projectId, href, locale,
}: {
  site: AnalyticsSite;
  projectId: string;
  href: string;
  locale: Locale;
}) {
  const t = assessmentText(locale);
  const path = sitePath(projectId, site.id, "/imports");
  const resource = useResource<{ imports: ImportRun[] }>(path);
  const latest = resource.path === path && !resource.error
    ? resource.data?.imports[0]
    : undefined;
  return (
    <section className="panel" aria-labelledby="data-quality-imports">
      <div className="panel-head"><h2 id="data-quality-imports">{t.importStatus}</h2></div>
      <div className={`panel-body ${styles.body}`}>
        {resource.loading ? <Loading /> : latest ? (
          <div className={styles.actions}>
            <span>{t.transferDataset}</span>
            <AssessmentStatus locale={locale} state={latest.status} />
            <span>{latest.spec.startDate} – {latest.spec.endDate}</span>
            <span>{dateLabel(latest.updatedAt, locale)}</span>
          </div>
        ) : <p>{t.noImportEvidence}</p>}
        <Link href={href}>{t.checkImports}</Link>
      </div>
    </section>
  );
}

const dayCounters = [
  ["acceptedEvents", "received"], ["duplicateEvents", "duplicates"],
  ["rejectedRequests", "rejected"], ["processedEvents", "processed"],
  ["quarantinedEvents", "quarantined"], ["retryAttempts", "retries"],
  ["unmappedBusinessConversions", "unmapped"],
] as const;
const heartbeatServices = ["collector", "worker"] as const;
const queueCounters = ["pending", "quarantined", "derivedPending", "oldestPendingAgeSeconds", "derivedOldestAgeSeconds"] as const;
const eventWatermarks = ["occurredAt", "receivedAt", "processedAt"] as const;
const diagnosisCounters = ["missingSessionIdentity", "missingVisitorIdentity", "unattributedBusinessConversions"] as const;

export function QualityDetails({ report, locale }: { report: DataQualityReport; locale: Locale }) {
  const t = assessmentText(locale);
  const [offset, setOffset] = useState(0);
  const limit = 31;
  return (
    <>
      <section className="panel" aria-labelledby="quality-collection">
        <div className="panel-head"><h2 id="quality-collection">{t.operational}</h2></div>
        <div className={`panel-body ${styles.body}`}>
          <div className={styles.actions}>
            <AssessmentStatus state={report.quality.status} locale={locale} />
            <span>{report.source} · {report.metricDefinition} · {report.qualityDefinition}</span>
          </div>
          <p className="field-hint">
            {report.period.startDate} – {report.period.endDate} · {report.period.timezone}
          </p>
          <dl className={styles.coverage}>
            {heartbeatServices.map((key) => (
              <div key={key}>
                <dt>{t[key]}</dt>
                <dd><AssessmentStatus state={report[key].state} locale={locale} /></dd>
                <dd className="field-hint">{t.lastCheck} {dateLabel(report[key].checkedAt, locale)}</dd>
              </div>
            ))}
            {queueCounters.map((key) => (
              <div key={key}>
                <dt>{t[key]}</dt>
                <dd>
                  <NumberOrMissing
                    locale={locale}
                    value={report.queue[key]}
                    unit={key.endsWith("AgeSeconds") ? "seconds" : undefined}
                  />
                </dd>
              </div>
            ))}
          </dl>
          <h3>{t.watermarks}</h3>
          <dl className={styles.coverage}>
            <div><dt>{t.through}</dt><dd>{dateLabel(report.dataThrough, locale)}</dd></div>
            {eventWatermarks.map((key) => (
              <div key={key}><dt>{t[key]}</dt><dd>{dateLabel(report.watermarks[key], locale)}</dd></div>
            ))}
          </dl>
          <h3>{t.diagnostics}</h3>
          <dl className={styles.coverage}>
            {diagnosisCounters.map((key) => (
              <div key={key}>
                <dt>{t[key]}</dt>
                <dd><NumberOrMissing locale={locale} value={report.diagnostics[key]} /></dd>
              </div>
            ))}
          </dl>
          <AssessmentReasons reasons={report.quality.reasons} locale={locale} />
        </div>
      </section>
      <section className="panel" aria-labelledby="quality-coverage">
        <div className="panel-head"><h2 id="quality-coverage">{t.coverage}</h2></div>
        <div className={`panel-body ${styles.body}`}>
          <p>{t.zeroHint}</p>
          <p className="field-hint">{t.statsHint}</p>
          {report.days.length ? (
            <AssessmentTable label={t.coverage}>
              <thead>
                <tr>
                  <th scope="col">{t.date}</th>
                  <th scope="col">{t.status}</th>
                  {dayCounters.map(([key, label]) => <th key={key} scope="col">{t[label]}</th>)}
                  <th scope="col">{t.coverageEvidence}</th>
                  <th scope="col">{t.outstanding}</th>
                  <th scope="col">{t.reasons}</th>
                </tr>
              </thead>
              <tbody>
                {report.days.slice(offset, offset + limit).map((day) => (
                  <tr key={day.date}>
                    <th scope="row">{day.date}</th>
                    <td><AssessmentStatus state={day.status} locale={locale} /></td>
                    {dayCounters.map(([key]) => (
                      <td key={key}>
                        <NumberOrMissing
                          locale={locale}
                          value={day[key] === 0 && ["unknown", "outside_retention", "before_enablement"].includes(day.status) ? null : day[key]}
                        />
                      </td>
                    ))}
                    <td>
                      {day.expectedMinutes === undefined ? (
                        <NumberOrMissing locale={locale} value={null} />
                      ) : (
                        <dl className={styles.coverage}>
                          <div>
                            <dt>{t.collector}</dt>
                            <dd>{day.collectorMinutesChecked ?? t.none} / {day.expectedMinutes}</dd>
                          </div>
                          <div>
                            <dt>{t.worker}</dt>
                            <dd>{day.workerMinutesChecked ?? t.none} / {day.expectedMinutes}</dd>
                          </div>
                        </dl>
                      )}
                    </td>
                    <td>
                      <span className="sr-only">{t.selectedQueue}</span>
                      {day.pendingEvents ?? t.none} / {day.periodQuarantinedEvents ?? t.none} / {day.derivedPending ?? t.none}
                    </td>
                    <td><AssessmentReasons reasons={day.reasons} locale={locale} /></td>
                  </tr>
                ))}
              </tbody>
            </AssessmentTable>
          ) : <p>{t.noRows}</p>}
          <AssessmentPagination offset={offset} limit={limit} total={report.days.length} onChange={setOffset} locale={locale} />
        </div>
      </section>
    </>
  );
}
