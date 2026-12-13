"use client";

import { useState } from "react";
import { Badge, Button, Empty } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { api, post, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import { advancedPath, type AdvancedInsight } from "./advanced-api";
import { advancedText, advancedViews } from "./advanced-labels";
import { AdvancedWebsiteWorkspace } from "./advanced-ui";
import {
  CompetitiveNotice,
  CompetitiveValues,
  ExternalUrl,
  preciseDate,
} from "./competitive-ui";
import {
  KeywordResourceState,
  numberLabel,
  useKeywordMutation,
} from "./keyword-ui";
import { siteStrategyPath, type Measure } from "./strategy-api";
import { BriefEditor } from "./strategy-content-editor";
import type { BriefDocument } from "./strategy-content-data";
import { strategyText } from "./strategy-labels";
import type { SelectedWebsite } from "./workspace";
import styles from "./seo.module.css";
import advanced from "./competitive.module.css";

export function SeoAdvancedInsightsPage() {
  return (
    <AdvancedWebsiteWorkspace view="insights">
      {(selection) => <InsightWorkspace {...selection} />}
    </AdvancedWebsiteWorkspace>
  );
}

function InsightWorkspace({ website, canManage }: SelectedWebsite) {
  const { project, locale } = useWorkspace();
  const c = advancedText(locale);
  const t = strategyText(locale);
  const { hrefOf } = useShell();
  const path = advancedPath(project.id, website.id, "/insights");
  const resource = useResource<{ items: AdvancedInsight[] }>(path);
  const stored =
    resource.path === path && !resource.error ? resource.data : null;
  const change = useKeywordMutation();
  const [template, setTemplate] = useState<BriefDocument | null>(null);
  const [measurements, setMeasurements] = useState<Record<string, string>>({});
  const [savedBrief, setSavedBrief] = useState<string | null>(null);
  const measurePath = (id: string) =>
    `${hrefOf("seo-measures")}?${new URLSearchParams({ website: website.id, measure: id })}`;
  const briefPath = (id: string) =>
    `${hrefOf("seo-content-briefings")}?${new URLSearchParams({ website: website.id, brief: id })}`;

  return (
    <>
      <KeywordResourceState state={resource} path={path} />
      <CompetitiveNotice error={change.error} />
      {savedBrief && (
        <AppLink className="text-link" href={briefPath(savedBrief)}>
          {advancedViews.briefs[locale]}
        </AppLink>
      )}
      {stored && !stored.items.length && <Empty title={c("noInsights")} />}
      {!!stored?.items.length && (
        <ul className={styles.list}>
          {stored.items.map((row) => {
            const measureId = measurements[row.id] ?? row.measureId;
            const source =
              row.source === "geo"
                ? advancedViews.geo[locale]
                : advancedViews.backlinks[locale];
            return (
              <li key={row.id} className={`card ${advanced.panel}`}>
                <div className={advanced.row}>
                  <h2>{c(row.kind)}</h2>
                  <Badge>{c(row.priority)}</Badge>
                </div>
                <CompetitiveValues
                  values={[
                    [c("source"), source],
                    [c("observedAt"), preciseDate(locale, row.observedAt)],
                    [
                      c("opportunityPriority"),
                      numberLabel(locale, row.opportunityScore),
                    ],
                    ...(row.evidence.sampleCount != null
                      ? [
                          [
                            c("samples"),
                            numberLabel(locale, row.evidence.sampleCount),
                          ] as [string, string],
                        ]
                      : []),
                    ...(row.evidence.domain
                      ? [[c("domain"), row.evidence.domain] as [string, string]]
                      : []),
                    ...(row.evidence.question
                      ? [
                          [c("question"), row.evidence.question] as [
                            string,
                            string,
                          ],
                        ]
                      : []),
                    ...(row.landingUrl
                      ? [
                          [
                            c("target"),
                            <ExternalUrl value={row.landingUrl} />,
                          ] as [string, React.ReactNode],
                        ]
                      : []),
                  ]}
                />
                <div className={styles.actions}>
                  {measureId ? (
                    <Button type="button" asChild variant="outline">
                      <AppLink href={measurePath(measureId)}>
                        {c("openMeasure")}
                      </AppLink>
                    </Button>
                  ) : (
                    canManage && (
                      <Button
                        disabled={change.pending}
                        type="button"
                        onClick={() => {
                          void change
                            .run(() =>
                              post<{ measure: Measure }>(
                                `${path}/${encodeURIComponent(row.id)}/measure`,
                                {},
                              ),
                            )
                            .then((result) => {
                              if (result) {
                                setMeasurements((current) => ({
                                  ...current,
                                  [row.id]: result.value.measure.id,
                                }));
                                resource.refresh();
                              }
                            });
                        }}
                      >
                        {t("recordMeasure")}
                      </Button>
                    )
                  )}
                  {canManage && (
                    <Button
                      disabled={change.pending}
                      type="button"
                      variant="outline"
                      onClick={() => {
                        void change
                          .run(() =>
                            api<{ document: BriefDocument }>(
                              `${path}/${encodeURIComponent(row.id)}/brief-template`,
                            ),
                          )
                          .then((result) => {
                            if (result) setTemplate(result.value.document);
                          });
                      }}
                    >
                      {c("startBrief")}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {template && (
        <BriefEditor
          base={siteStrategyPath(project.id, website.id, "/content/briefs")}
          websiteId={website.id}
          template={template}
          onClose={() => setTemplate(null)}
          onSaved={(brief) => {
            setTemplate(null);
            setSavedBrief(brief.id);
          }}
        />
      )}
    </>
  );
}
