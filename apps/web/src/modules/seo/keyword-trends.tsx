"use client";

import { useId, useState } from "react";
import {
  Badge,
  Button,
  Empty,
  Field,
  FieldLabel,
  Input,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import {
  keywordIntelligencePath,
  keywordStages,
  type Keyword,
  type KeywordList,
} from "./keyword-api";
import { keywordText, keywordViews } from "./keyword-labels";
import {
  dateLabel,
  KeywordIntelWorkspace,
  KeywordMonthlyHistory,
  KeywordPager,
  KeywordResourceState,
  numberLabel,
  OpportunitySummary,
  providerLabel,
  SearchConsoleVisibilitySummary,
} from "./keyword-ui";
import type { SelectedWebsite } from "./workspace";
import styles from "./seo.module.css";

const pageSize = 20;

export function SeoKeywordTrendsPage() {
  const { locale } = useWorkspace();
  const t = keywordText(locale);
  return (
    <KeywordIntelWorkspace
      title={keywordViews.trends[locale]}
      description={t("trendsDescription")}
    >
      {({ website }) => <KeywordTrends website={website} />}
    </KeywordIntelWorkspace>
  );
}

function KeywordTrends({ website }: Pick<SelectedWebsite, "website">) {
  const { project, locale } = useWorkspace();
  const t = keywordText(locale);
  const id = useId();
  const [offset, setOffset] = useState(0);
  const [query, setQuery] = useState("");
  const [stage, setStage] = useState("");
  const params = new URLSearchParams({
    limit: String(pageSize),
    offset: String(offset),
  });
  if (query.trim()) params.set("query", query.trim());
  if (stage) params.set("stage", stage);
  const path = keywordIntelligencePath(
    project.id,
    website.id,
    `/trends?${params}`,
  );
  const trends = useResource<KeywordList>(path);
  const data = trends.path === path ? trends.data : null;

  return (
    <section
      className={`card ${styles.form}`}
      aria-label={keywordViews.trends[locale]}
    >
      <div className={styles.fields}>
        <Field>
          <FieldLabel htmlFor={`${id}-query`}>{t("search")}</FieldLabel>
          <Input
            id={`${id}-query`}
            type="search"
            maxLength={160}
            value={query}
            onChange={(event) => {
              setQuery(event.currentTarget.value);
              setOffset(0);
            }}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-stage`}>{t("stage")}</FieldLabel>
          <select
            id={`${id}-stage`}
            className="input"
            value={stage}
            onChange={(event) => {
              setStage(event.currentTarget.value);
              setOffset(0);
            }}
          >
            <option value="">{t("all")}</option>
            {keywordStages.map((stage) => (
              <option key={stage} value={stage}>
                {t(stage)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <KeywordResourceState state={trends} path={path} />
      {data && (
        <>
          {data.items.length ? (
            <KeywordTrendRows items={data.items} expandable />
          ) : (
            <Empty title={t("noKeywords")} />
          )}
          <KeywordPager
            offset={offset}
            limit={pageSize}
            total={data.total}
            onOffset={setOffset}
          />
        </>
      )}
    </section>
  );
}

function KeywordTrendRows({
  items,
  expandable,
}: {
  items: Keyword[];
  expandable?: boolean;
}) {
  const { locale } = useWorkspace();
  const t = keywordText(locale);
  return (
    <ul className={styles.list}>
      {items.map((item) => {
        const trend = item.opportunity?.trend?.direction;
        const summary = (
          <>
            <strong>{item.keyword}</strong>{" "}
            <span>
              {item.country} · {item.language}
            </span>{" "}
            <Badge>
              {t("opportunity")}: {numberLabel(locale, item.opportunity?.score)}
            </Badge>{" "}
            {trend && <Badge>{t(trend)}</Badge>}{" "}
            {item.opportunity?.quickWin && (
              <Badge tone="blue">{t("quickWin")}</Badge>
            )}{" "}
            {item.opportunity?.highBusinessPotential && (
              <Badge tone="blue">{t("highBusinessPotential")}</Badge>
            )}
          </>
        );
        return (
          <li className={styles.record} key={item.id}>
            {expandable ? (
              <details className={styles.notes}>
                <summary>{summary}</summary>
                <div className={styles.form}>
                  <OpportunitySummary opportunity={item.opportunity} />
                  {item.searchConsole && (
                    <SearchConsoleVisibilitySummary
                      visibility={item.searchConsole}
                    />
                  )}
                  {item.latestMeasurement && (
                    <dl className={styles.details}>
                      <div>
                        <dt>{t("source")}</dt>
                        <dd>
                          {providerLabel(item.latestMeasurement.provider)}
                        </dd>
                      </div>
                      <div>
                        <dt>{t("observedAt")}</dt>
                        <dd>
                          {dateLabel(locale, item.latestMeasurement.observedAt)}
                        </dd>
                      </div>
                      <div>
                        <dt>{t("sourceUpdatedAt")}</dt>
                        <dd>
                          {dateLabel(
                            locale,
                            item.latestMeasurement.sourceUpdatedAt,
                          )}
                        </dd>
                      </div>
                    </dl>
                  )}
                  <KeywordMonthlyHistory
                    monthly={item.latestMeasurement?.monthlySearchVolumes ?? []}
                  />
                </div>
              </details>
            ) : (
              <div>{summary}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function KeywordDashboard({
  website,
}: Pick<SelectedWebsite, "website">) {
  const { project, locale } = useWorkspace();
  const { hrefOf } = useShell();
  const t = keywordText(locale);
  const path = keywordIntelligencePath(
    project.id,
    website.id,
    "/trends?limit=3",
  );
  const trends = useResource<KeywordList>(path);
  const data = trends.path === path ? trends.data : null;
  return (
    <section
      className={`card ${styles.form}`}
      aria-label={keywordViews.trends[locale]}
    >
      <h2>{keywordViews.trends[locale]}</h2>
      <KeywordResourceState state={trends} path={path} />
      {data &&
        (data.items.length ? (
          <KeywordTrendRows items={data.items} />
        ) : (
          <p>{t("noKeywords")}</p>
        ))}
      <div className={styles.actions}>
        <Button asChild size="sm" variant="outline">
          <AppLink
            href={`${hrefOf("seo-keyword-trends")}?${new URLSearchParams({ website: website.id })}`}
          >
            {keywordViews.trends[locale]}
          </AppLink>
        </Button>
        <Button asChild size="sm" variant="outline">
          <AppLink
            href={`${hrefOf("seo-keyword-management")}?${new URLSearchParams({ website: website.id })}`}
          >
            {keywordViews.management[locale]}
          </AppLink>
        </Button>
      </div>
    </section>
  );
}
