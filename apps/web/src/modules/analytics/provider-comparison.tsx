"use client";
import { useState, type FormEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { FileBarChart } from "lucide-react";
import { Alert, Button, Empty, Field, FieldLabel, Loading } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useResource } from "@/lib/api";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import { analyticsPath, measurementSite, sitePath, type AnalyticsSites } from "./api";
import {
  assessmentPath,
  datasetFilters,
  matomoDatasetKey,
  type MatomoDataset,
  type MatomoDatasets,
  type ProviderComparisonV2,
  type TrafficSegment,
} from "./assessment-api";
import { assessmentText } from "./assessment-labels";
import { AssessmentFields, type AssessmentSelection } from "./assessment-ui";
import { defaultPeriod, validReportRange } from "./report-api";
import { reportText } from "./report-labels";
import { ComparisonResults } from "./provider-comparison-results";
import { MatomoArchive } from "./matomo-archive";
import styles from "./reports.module.css";

type ComparisonSelection = AssessmentSelection & { datasetKey: string; segment: TrafficSegment };

export function AnalyticsProviderComparison() {
  const { project } = useWorkspace();
  return <ComparisonWorkspace key={project.id} />;
}

function ComparisonWorkspace() {
  const { project, locale } = useWorkspace();
  const t = assessmentText(locale);
  const search = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const sites = useResource<AnalyticsSites>(analyticsPath(project.id, "/sites?trafficClass=all"));
  const [submitted, setSubmitted] = useState<ComparisonSelection>(() => {
    const defaults = defaultPeriod(project.timezone);
    return {
      siteId: search?.get("site") ?? "",
      startDate: search?.get("startDate") ?? defaults.startDate,
      endDate: search?.get("endDate") ?? defaults.endDate,
      metricDefinition: search?.get("metricDefinition") === "orbit-native-v1" ? "orbit-native-v1" : "orbit-native-v2",
      datasetKey: search?.get("dataset") ?? "",
      segment: search?.get("segment") === "organic_search" ? "organic_search" : "all",
    };
  });
  const [draft, setDraft] = useState(submitted);
  const [invalid, setInvalid] = useState(false);
  const [mode, setMode] = useState<"comparison" | "archive">("comparison");
  const [chosenDataset, setChosenDataset] = useState<MatomoDataset>();

  const available = sites.error ? undefined : sites.data?.sites;
  const primary = measurementSite(available);
  const draftSite = draft.siteId ? available?.find((site) => site.id === draft.siteId) : primary;
  const submittedSite = submitted.siteId ? available?.find((site) => site.id === submitted.siteId) : primary;
  const catalogPath = draftSite && draftSite.trafficClass !== "test"
    ? sitePath(project.id, draftSite.id, "/matomo-reports/datasets")
    : null;
  const catalog = useResource<MatomoDatasets>(catalogPath);
  const datasets = catalog.path === catalogPath && !catalog.error ? catalog.data?.datasets : undefined;
  const draftDataset = datasets?.find((dataset) => matomoDatasetKey(dataset) === draft.datasetKey);
  const dataset = submittedSite?.id === draftSite?.id
    ? datasets?.find((entry) => matomoDatasetKey(entry) === submitted.datasetKey)
    : chosenDataset;
  const { startDate, endDate, metricDefinition, segment } = submitted;
  const period = { startDate, endDate };
  const path = dataset && submittedSite && submittedSite.trafficClass !== "test" && validReportRange(startDate, endDate)
    ? assessmentPath(project.id, submittedSite.id, "/provider-comparison", period, {
        ...datasetFilters(dataset, segment), metricDefinition,
      })
    : null;
  const report = useResource<ProviderComparisonV2>(mode === "comparison" ? path : null);
  const current = report.path === path && !report.error ? report.data : null;

  function apply(event: FormEvent) {
    event.preventDefault();
    if (!validReportRange(draft.startDate, draft.endDate)) {
      setInvalid(true);
      return;
    }
    if (!draftSite || !draftDataset) return;
    setInvalid(false);
    const selection = { ...draft, siteId: draftSite.id };
    setSubmitted(selection);
    setChosenDataset(draftDataset);
    const query = new URLSearchParams({
      site: selection.siteId, startDate: selection.startDate, endDate: selection.endDate,
      metricDefinition: selection.metricDefinition, segment: selection.segment, dataset: selection.datasetKey,
    });
    router.replace(`${pathname}?${query}`, { scroll: false });
  }

  return (
    <div className={styles.workspace}>
      <PageHead title={t.comparison} description={t.comparisonIntro}>
        <Button
          variant="outline"
          disabled={!catalogPath || catalog.loading}
          onClick={() => { catalog.refresh(); report.refresh(); }}
        >
          {t.refresh}
        </Button>
      </PageHead>
      <ResourceError error={sites.error} retry={sites.refresh} />
      {sites.loading && !sites.data && <Loading />}
      {available?.length === 0 && <Empty icon={FileBarChart} title={reportText(locale).noSites} />}
      {!!available?.length && (
        <form className={styles.filters} aria-label={t.apply} onSubmit={apply}>
          <AssessmentFields
            sites={available}
            selection={{ ...draft, siteId: draft.siteId || draftSite?.id || "" }}
            onChange={(next) => setDraft((current) => ({
              ...current, ...next,
              ...(next.siteId !== (current.siteId || draftSite?.id) && { datasetKey: "" }),
            }))}
            locale={locale}
          />
          <Field>
            <FieldLabel htmlFor="assessment-segment">{t.segment}</FieldLabel>
            <select
              id="assessment-segment"
              value={draft.segment}
              onChange={(event) => setDraft({ ...draft, segment: event.target.value === "organic_search" ? "organic_search" : "all" })}
            >
              <option value="all">{t.all}</option>
              <option value="organic_search">{t.organic_search}</option>
            </select>
          </Field>
          <Field>
            <FieldLabel htmlFor="assessment-dataset">{t.dataset}</FieldLabel>
            <select
              id="assessment-dataset"
              required
              disabled={!datasets?.length}
              value={draftDataset ? draft.datasetKey : ""}
              onChange={(event) => setDraft({ ...draft, datasetKey: event.target.value })}
            >
              <option value="">{t.chooseDataset}</option>
              {datasets?.map((entry) => (
                <option key={matomoDatasetKey(entry)} value={matomoDatasetKey(entry)}>
                  {entry.label} · {entry.kind === "marketing" ? t.marketingDataset : t.transferDataset} · {entry.timezone}
                </option>
              ))}
            </select>
          </Field>
          <Button type="submit" disabled={!draftDataset || !draftSite}>{t.apply}</Button>
        </form>
      )}
      {invalid && <Alert kind="error">{t.invalidRange}</Alert>}
      {available && draft.siteId && !draftSite && <Alert kind="warning">{t.unknownSite}</Alert>}
      {draftSite?.trafficClass === "test" && <Alert>{t.testComparison}</Alert>}
      {catalog.errorPath === catalogPath && <ResourceError error={catalog.error} retry={catalog.refresh} />}
      {catalog.loading && catalogPath && <Loading />}
      {datasets?.length === 0 && <Empty icon={FileBarChart} title={t.noDatasets} />}
      {path && dataset && submittedSite && (
        <>
          <div className={styles.actions} role="group" aria-label={t.dimension}>
            <Button
              variant={mode === "comparison" ? undefined : "outline"}
              aria-pressed={mode === "comparison"}
              onClick={() => setMode("comparison")}
            >{t.comparison}</Button>
            <Button
              variant={mode === "archive" ? undefined : "outline"}
              aria-pressed={mode === "archive"}
              onClick={() => setMode("archive")}
            >{t.savedReports}</Button>
          </div>
          {mode === "comparison" ? (
            <>
              {report.errorPath === path && <ResourceError error={report.error} retry={report.refresh} />}
              {report.loading && <Loading />}
              {current && <ComparisonResults key={path} report={current} locale={locale} />}
            </>
          ) : (
            <MatomoArchive key={path} projectId={project.id} siteId={submittedSite.id} dataset={dataset} period={period} segment={segment} locale={locale} />
          )}
        </>
      )}
    </div>
  );
}
