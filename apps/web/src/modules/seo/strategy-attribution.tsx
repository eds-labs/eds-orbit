"use client";

import { useState } from "react";
import { Loading } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useResource } from "@/lib/api";
import { attributionText } from "@/platform/analytics/attribution-labels";
import {
  AttributionFacts,
  AttributionFields,
  AttributionReportForm,
  defaultAttributionFilters,
  type AttributionFilters,
  type AttributionReport,
} from "@/platform/analytics/attribution-report";
import { ResourceError } from "@/platform/ui/collection";
import type { SeoPeriod } from "./api";
import { seoAnalyticsPath } from "./strategy-api";
import styles from "./seo.module.css";

export function SeoAttribution({
  websiteId,
  period,
  page,
}: {
  websiteId: string;
  period: SeoPeriod;
  page?: string;
}) {
  const { project, locale } = useWorkspace();
  const t = attributionText(locale);
  const [draft, setDraft] = useState<AttributionFilters>({
    ...defaultAttributionFilters,
    model: "session_source",
  });
  const [submitted, setSubmitted] = useState<AttributionFilters | null>(null);
  const [boundSiteId, setBoundSiteId] = useState<string>();
  const path = submitted
    ? `${seoAnalyticsPath(project.id, websiteId)}/attribution?${new URLSearchParams(
        {
          ...period,
          ...(page && { page }),
          attributionDimension: submitted.dimension,
          ...(submitted.campaignId && { campaignId: submitted.campaignId }),
          ...(submitted.macroGoalId && { macroGoalId: submitted.macroGoalId }),
        },
      )}`
    : null;
  const result = useResource<{ attribution: AttributionReport }>(path);
  const report =
    result.path === path && !result.error ? result.data?.attribution : null;
  return (
    <section className={`card ${styles.form}`} aria-label={t("title")}>
      <h2>{t("title")}</h2>
      <p className="field-hint">{t("session_source_hint")}</p>
      <AttributionReportForm
        locale={locale}
        onSubmit={(event) => {
          event.preventDefault();
          setBoundSiteId(report?.site.id ?? boundSiteId);
          setSubmitted(draft);
        }}
      >
        <AttributionFields
          projectId={project.id}
          siteId={report?.site.id ?? boundSiteId}
          locale={locale}
          selection={draft}
          onChange={setDraft}
          fixedModel
          includeMacroGoal
        />
      </AttributionReportForm>
      <ResourceError
        error={path && result.errorPath === path ? result.error : null}
        retry={result.refresh}
      />
      {path && result.loading && <Loading />}
      {report && submitted && (
        <AttributionFacts
          report={report}
          locale={locale}
          activeCampaign={submitted.campaignId}
          onCampaignChange={(campaignId) => {
            const filters = { ...submitted, campaignId };
            setBoundSiteId(report.site.id);
            setDraft(filters);
            setSubmitted(filters);
          }}
        />
      )}
    </section>
  );
}
