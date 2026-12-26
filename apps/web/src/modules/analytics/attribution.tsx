"use client";

import { useId, useState, type FormEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Target } from "lucide-react";
import {
  Alert,
  Button,
  Empty,
  Field,
  FieldLabel,
  Loading,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useResource } from "@/lib/api";
import {
  attributionText,
  channelLabel,
} from "@/platform/analytics/attribution-labels";
import {
  AttributionDates,
  AttributionFacts,
  AttributionFields,
  AttributionReportForm,
  attributionDimensions,
  attributionModels,
  defaultAttributionFilters,
  type AttributionDimension,
  type AttributionFilters,
  type AttributionModel,
  type AttributionReport,
} from "@/platform/analytics/attribution-report";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import {
  analyticsPath,
  analyticsSiteLabel,
  measurementSite,
  sitePath,
  type AnalyticsSites,
} from "./api";
import { defaultPeriod, validReportRange } from "./report-api";
import { reportText } from "./report-labels";
import {
  attributionChannels,
  type AttributionChannel,
} from "../../../../../packages/module-contracts/src/analytics-attribution";
import styles from "./reports.module.css";

type Selection = AttributionFilters & {
  siteId: string;
  startDate: string;
  endDate: string;
  source: AttributionChannel | "";
  offset: number;
};
const pageSize = 50;

export function AnalyticsAttribution() {
  const { project } = useWorkspace();
  return <AttributionWorkspace key={project.id} />;
}

function AttributionWorkspace() {
  const { project, locale } = useWorkspace();
  const t = attributionText(locale);
  const rt = reportText(locale);
  const query = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const id = useId();
  const sites = useResource<AnalyticsSites>(
    analyticsPath(project.id, "/sites?trafficClass=all"),
  );
  const [submitted, setSubmitted] = useState<Selection>(() => {
    const defaults = defaultPeriod(project.timezone);
    const model = query?.get("model") as AttributionModel | null;
    const dimension = query?.get("dimension") as AttributionDimension | null;
    const source = query?.get("source") as AttributionChannel | null;
    const offset = Number(query?.get("offset") ?? 0);
    return {
      siteId: query?.get("site") ?? "",
      startDate: query?.get("startDate") ?? defaults.startDate,
      endDate: query?.get("endDate") ?? defaults.endDate,
      model:
        model && attributionModels.includes(model)
          ? model
          : defaultAttributionFilters.model,
      dimension:
        dimension && attributionDimensions.includes(dimension)
          ? dimension
          : defaultAttributionFilters.dimension,
      campaignId: query?.get("campaignId") ?? "",
      macroGoalId: query?.get("macroGoalId") ?? "",
      source: source && attributionChannels.includes(source) ? source : "",
      offset:
        Number.isInteger(offset) && offset >= 0 && offset <= 10000 ? offset : 0,
    };
  });
  const [draft, setDraft] = useState(submitted);
  const [invalid, setInvalid] = useState(false);
  const available = !sites.error ? sites.data?.sites : undefined;
  const primary = measurementSite(available);
  const draftSite = draft.siteId
    ? available?.find((site) => site.id === draft.siteId)
    : primary;
  const activeSite = submitted.siteId
    ? available?.find((site) => site.id === submitted.siteId)
    : primary;
  const params = attributionParams(submitted);
  params.set("limit", String(pageSize));
  const path =
    activeSite && validReportRange(submitted.startDate, submitted.endDate)
      ? sitePath(project.id, activeSite.id, `/attribution?${params}`)
      : null;
  const resource = useResource<AttributionReport>(path);
  const report =
    resource.path === path && !resource.error ? resource.data : null;

  function commit(selection: Selection) {
    setDraft(selection);
    setSubmitted(selection);
    setInvalid(false);
    const params = attributionParams(selection);
    params.set("site", selection.siteId);
    router.replace(`${pathname}?${params}`, { scroll: false });
  }

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draftSite || !validReportRange(draft.startDate, draft.endDate)) {
      setInvalid(true);
      return;
    }
    commit({ ...draft, siteId: draftSite.id, offset: 0 });
  }

  return (
    <div className={styles.workspace}>
      <PageHead title={t("title")} description={t("attributionIntro")} />
      <ResourceError error={sites.error} retry={sites.refresh} />
      {sites.loading && <Loading />}
      {available?.length === 0 && <Empty icon={Target} title={rt.noSites} />}
      {!!available?.length && (
        <section className="panel">
          <div className={`panel-body ${styles.workspace}`}>
            <AttributionReportForm
              locale={locale}
              onSubmit={apply}
              disabled={!draftSite}
            >
              <Field>
                <FieldLabel htmlFor={id}>{rt.site}</FieldLabel>
                <select
                  id={id}
                  value={draftSite?.id ?? ""}
                  onChange={(event) => {
                    setDraft({
                      ...draft,
                      siteId: event.target.value,
                      campaignId: "",
                      macroGoalId: "",
                      source: "",
                    });
                  }}
                >
                  {!draftSite && <option value="">{t("chooseSite")}</option>}
                  {available.map((site) => (
                    <option key={site.id} value={site.id}>
                      {analyticsSiteLabel(site, locale)}
                    </option>
                  ))}
                </select>
              </Field>
              <AttributionDates
                {...draft}
                locale={locale}
                onChange={(dates) => setDraft({ ...draft, ...dates })}
              />
              <AttributionFields
                projectId={project.id}
                siteId={draftSite?.id}
                selection={draft}
                locale={locale}
                onChange={(filters) => setDraft({ ...draft, ...filters })}
                includeMacroGoal
              />
              <Field>
                <FieldLabel htmlFor={`${id}-source`}>{t("source")}</FieldLabel>
                <select
                  id={`${id}-source`}
                  value={draft.source}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      source: event.target.value as Selection["source"],
                    })
                  }
                >
                  <option value="">{t("allSources")}</option>
                  {attributionChannels.map((channel) => (
                    <option value={channel} key={channel}>
                      {channelLabel(channel, locale)}
                    </option>
                  ))}
                </select>
              </Field>
            </AttributionReportForm>
            {invalid && <Alert kind="error">{rt.invalidDates}</Alert>}
            <ResourceError
              error={
                path && resource.errorPath === path ? resource.error : null
              }
              retry={resource.refresh}
            />
            {path && resource.loading && <Loading />}
            {report && activeSite && (
              <>
                <AttributionFacts
                  report={report}
                  locale={locale}
                  activeCampaign={submitted.campaignId}
                  onCampaignChange={(campaignId) =>
                    commit({
                      ...submitted,
                      siteId: activeSite.id,
                      campaignId,
                      offset: 0,
                    })
                  }
                />
                {(report.totalRows > pageSize || submitted.offset > 0) && (
                  <div className={styles.actions}>
                    <Button
                      variant="outline"
                      disabled={submitted.offset === 0}
                      onClick={() =>
                        commit({
                          ...submitted,
                          siteId: activeSite.id,
                          offset: Math.max(0, submitted.offset - pageSize),
                        })
                      }
                    >
                      {t("previous")}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={
                        submitted.offset + pageSize >= report.totalRows ||
                        submitted.offset + pageSize > 10000
                      }
                      onClick={() =>
                        commit({
                          ...submitted,
                          siteId: activeSite.id,
                          offset: submitted.offset + pageSize,
                        })
                      }
                    >
                      {t("next")}
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

function attributionParams({
  startDate,
  endDate,
  model,
  dimension,
  campaignId,
  macroGoalId,
  source,
  offset,
}: Selection) {
  return new URLSearchParams({
    startDate,
    endDate,
    model,
    dimension,
    ...(campaignId && { campaignId }),
    ...(macroGoalId && { macroGoalId }),
    ...(source && { source }),
    ...(offset > 0 && { offset: String(offset) }),
  });
}
