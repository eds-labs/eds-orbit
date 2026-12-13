"use client";

import { useState } from "react";
import { Alert, Badge, Button, Empty } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useResource } from "@/lib/api";
import {
  advancedPath,
  geoPath,
  type AdvancedPage,
  type GeoHistory,
  type GeoPlatform,
  type GeoPrompt,
  type GeoSample,
  type GeoSeries,
} from "./advanced-api";
import { GeoPromptEditor } from "./advanced-geo-editor";
import { advancedText } from "./advanced-labels";
import {
  AdvancedQuoteActions,
  AdvancedRunPanel,
  AdvancedWebsiteWorkspace,
} from "./advanced-ui";
import { competitiveQuery } from "./competitive-api";
import {
  CompetitiveTable,
  CompetitiveValues,
  ExternalUrl,
  preciseDate,
} from "./competitive-ui";
import { keywordIntelligencePath, type KeywordCluster } from "./keyword-api";
import {
  dateLabel,
  KeywordPager,
  KeywordResourceState,
  numberLabel,
  providerLabel,
} from "./keyword-ui";
import { formValue, StrategyInput, StrategySelect } from "./strategy-ui";
import type { SelectedWebsite } from "./workspace";
import styles from "./seo.module.css";
import advanced from "./competitive.module.css";

const evidenceNotes = {
  sample_only: ["Bounded sample", "Begrenzte Stichprobe"],
  generated_answer_missing: [
    "No generated answer captured",
    "Keine generierte Antwort erfasst",
  ],
  model_not_disclosed: [
    "Model version undisclosed",
    "Modellversion nicht offengelegt",
  ],
  answer_coverage_incomplete: [
    "Incomplete answer coverage",
    "Antwort teilweise erfasst",
  ],
  citation_coverage_incomplete: [
    "Incomplete citation coverage",
    "Quellen teilweise erfasst",
  ],
  capture_unavailable: ["Capture unavailable", "Erfassung nicht verfügbar"],
  developer_api: ["Developer API only", "Nur Entwickler-API"],
  publisher_aggregates: [
    "Publisher aggregates only",
    "Nur aggregierte Publisher-Daten",
  ],
  adapter_unavailable: ["No verified adapter", "Kein verifizierter Adapter"],
  observed_search_surface: [
    "Observed search surface",
    "Beobachtete Suchoberfläche",
  ],
  generic_model_api: ["Model API sample", "Modell-API-Stichprobe"],
  answer: ["Generated answer captured", "Generierte Antwort erfasst"],
  no_answer: ["No generated answer", "Keine generierte Antwort"],
  partial: ["Partial coverage", "Teilabdeckung"],
  unavailable: ["Unavailable", "Nicht verfügbar"],
} as const;

function geoLabel(locale: "en" | "de", value?: string | null) {
  if (!value) return "—";
  return (
    evidenceNotes[value as keyof typeof evidenceNotes]?.[
      locale === "de" ? 1 : 0
    ] ?? value
  );
}

export function SeoGeoPage() {
  return (
    <AdvancedWebsiteWorkspace view="geo">
      {(selected) => <GeoWorkspace {...selected} />}
    </AdvancedWebsiteWorkspace>
  );
}

function GeoWorkspace({ website, canManage }: SelectedWebsite) {
  const { project, locale } = useWorkspace();
  const c = advancedText(locale);
  const base = geoPath(project.id, website.id);
  const platformsPath = `${base}/platforms`;
  const platformsResource = useResource<{ platforms: GeoPlatform[] }>(
    platformsPath,
  );
  const platforms =
    platformsResource.path === platformsPath && !platformsResource.error
      ? (platformsResource.data?.platforms ?? [])
      : [];
  const clusterPath = keywordIntelligencePath(
    project.id,
    website.id,
    "/clusters",
  );
  const clusterResource = useResource<{ items: KeywordCluster[] }>(clusterPath);
  const clusters =
    clusterResource.path === clusterPath
      ? (clusterResource.data?.items ?? [])
      : [];
  const [offset, setOffset] = useState(0);
  const limit = 20;
  const [search, setSearch] = useState<{
    query?: string;
    keywordClusterId?: string;
  }>({});
  const path = competitiveQuery(`${base}/prompts`, {
    offset,
    limit,
    ...search,
  });
  const result = useResource<AdvancedPage<GeoPrompt>>(path);
  const rows = result.path === path && !result.error ? result.data : null;
  const [selection, setSelection] = useState<GeoPrompt | null>(null);
  const current =
    rows?.items.find(({ id }) => id === selection?.id) ?? selection;
  const [edit, setEdit] = useState<GeoPrompt | "new" | null>(null);
  const canCreate = canManage && platforms.some(({ supported }) => supported);

  return (
    <>
      <KeywordResourceState state={platformsResource} path={platformsPath} />
      {platforms.length > 0 && (
        <details className={`card ${styles.notes}`}>
          <summary>{c("platformCoverage")}</summary>
          <div className={advanced.stack}>
            <p>{c("coverageNotice")}</p>
            <ul className={styles.list}>
              {platforms.map((platform) => (
                <li key={platform.id} className={styles.row}>
                  <div>
                    <strong>{platform.label}</strong>
                    <p className={advanced.muted}>
                      {geoLabel(
                        locale,
                        platform.supported ? platform.method : platform.reason,
                      )}
                    </p>
                    {platform.documentation && (
                      <ExternalUrl
                        value={platform.documentation}
                        label={c("sourceDocumentation")}
                      />
                    )}
                  </div>
                  <Badge tone={platform.supported ? "success" : "neutral"}>
                    {c(platform.supported ? "supported" : "unsupported")}
                  </Badge>
                </li>
              ))}
            </ul>
          </div>
        </details>
      )}
      {!canManage && <Alert>{c("permissionsRequired")}</Alert>}
      <section className={`card ${advanced.panel}`} aria-label={c("prompts")}>
        <div className={advanced.row}>
          <h2>{c("prompts")}</h2>
          {canCreate && (
            <Button onClick={() => setEdit("new")}>{c("addPrompt")}</Button>
          )}
        </div>
        <form
          className={styles.form}
          onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            setSearch({
              query: formValue(fields, "query") || undefined,
              keywordClusterId:
                formValue(fields, "keywordClusterId") || undefined,
            });
            setOffset(0);
            setSelection(null);
          }}
        >
          <div className={styles.fields}>
            <StrategyInput
              type="search"
              name="query"
              maxLength={100}
              label={c("questionSearch")}
            />
            <StrategySelect label={c("keywordCluster")} name="keywordClusterId">
              <option value="">{c("all")}</option>
              {clusters.map((cluster) => (
                <option key={cluster.id} value={cluster.id}>
                  {cluster.name}
                </option>
              ))}
            </StrategySelect>
          </div>
          <Button type="submit" variant="outline">
            {c("filterQuestions")}
          </Button>
        </form>
        <KeywordResourceState state={result} path={path} />
        {rows && !rows.items.length && <Empty title={c("noPrompts")} />}
        {!!rows?.items.length && (
          <>
            <CompetitiveTable
              title={c("prompts")}
              headers={[
                c("question"),
                c("groupName"),
                c("platform"),
                c("country"),
                c("active"),
              ]}
            >
              {rows.items.map((row) => (
                <tr key={row.id}>
                  <th scope="row">
                    <Button
                      type="button"
                      size="sm"
                      variant={current?.id === row.id ? "default" : "outline"}
                      onClick={() => setSelection(row)}
                    >
                      {row.question}
                    </Button>
                  </th>
                  <td>{row.groupName || "—"}</td>
                  <td>
                    {platforms.find(({ id }) => id === row.platform)?.label ??
                      row.platform}
                  </td>
                  <td>
                    {row.country} · {row.language}
                  </td>
                  <td>
                    <Badge tone={row.active ? "success" : "neutral"}>
                      {c(row.active ? "active" : "inactive")}
                    </Badge>
                  </td>
                </tr>
              ))}
            </CompetitiveTable>
            <KeywordPager
              offset={offset}
              limit={limit}
              total={rows.total}
              onOffset={setOffset}
            />
          </>
        )}
      </section>
      {current && (
        <GeoPromptDetail
          key={current.id}
          selected={current}
          platform={platforms.find(({ id }) => id === current.platform)}
          cluster={
            clusters.find(({ id }) => id === current.keywordClusterId)?.name
          }
          base={base}
          websiteId={website.id}
          canManage={canManage}
          onEdit={() => setEdit(current)}
        />
      )}
      {edit && (
        <GeoPromptEditor
          key={edit === "new" ? "new" : edit.id}
          prompt={edit === "new" ? null : edit}
          base={base}
          platforms={platforms}
          clusters={clusters}
          onClose={() => setEdit(null)}
          onSaved={(saved) => {
            result.refresh();
            setSelection(saved);
            setEdit(null);
          }}
        />
      )}
    </>
  );
}

function GeoPromptDetail({
  selected,
  platform,
  cluster,
  websiteId,
  base,
  canManage,
  onEdit,
}: {
  selected: GeoPrompt;
  platform?: GeoPlatform;
  cluster?: string;
  websiteId: string;
  base: string;
  canManage: boolean;
  onEdit: () => void;
}) {
  const { project, locale } = useWorkspace();
  const c = advancedText(locale);
  const paidPath = advancedPath(project.id, websiteId);
  const [runId, setRunId] = useState<string | null>(null);
  const [sampleId, setSampleId] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [seriesKey, setSeriesKey] = useState<string | null>(null);
  const limit = 20;
  const historyPath = competitiveQuery(
    `${base}/prompts/${encodeURIComponent(selected.id)}/history`,
    { offset, limit },
  );
  const resource = useResource<GeoHistory>(historyPath);
  const history =
    resource.path === historyPath && !resource.error ? resource.data : null;
  const sample = history?.items.find(({ id }) => id === sampleId);
  const selectedSeries = history?.series.find(
    ({ comparisonKey }) => comparisonKey === seriesKey,
  );
  return (
    <>
      <section
        className={`card ${advanced.panel}`}
        aria-label={selected.question}
      >
        <div className={advanced.row}>
          <h2>{selected.question}</h2>
          {canManage && (
            <Button size="sm" variant="outline" type="button" onClick={onEdit}>
              {c("editPrompt")}
            </Button>
          )}
        </div>
        <CompetitiveValues
          values={[
            [c("groupName"), selected.groupName],
            [c("keywordCluster"), cluster],
            [c("platform"), platform?.label ?? selected.platform],
            [c("country"), selected.country],
            [c("language"), selected.language],
            [c("method"), geoLabel(locale, platform?.method)],
            [
              c("entity"),
              selected.entities
                .map(
                  ({ kind, name }) =>
                    `${c(kind === "competitor" ? "competitorEntity" : kind)} · ${name}`,
                )
                .join(", "),
            ],
          ]}
        />
        {canManage && platform?.supported && selected.active && (
          <AdvancedQuoteActions
            key={selected.updatedAt}
            base={paidPath}
            request={{
              capability: "aiSearchVisibility",
              input: { promptId: selected.id },
            }}
            onRun={(id) => {
              setRunId(id);
              setSampleId(null);
              setOffset(0);
            }}
          />
        )}
      </section>
      {runId && (
        <AdvancedRunPanel<unknown>
          base={paidPath}
          id={runId}
          onTerminal={resource.refresh}
        >
          {() => null}
        </AdvancedRunPanel>
      )}
      <section className={`card ${advanced.panel}`} aria-label={c("history")}>
        <div className={advanced.row}>
          <h2>{c("history")}</h2>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={resource.refresh}
          >
            {c("refresh")}
          </Button>
        </div>
        <KeywordResourceState state={resource} path={historyPath} />
        {history && !history.items.length && (
          <Empty title={c("noMeasurements")} />
        )}
        {history?.retentionDays != null && (
          <p className={advanced.muted}>
            {c("retentionDays")} {numberLabel(locale, history.retentionDays)}
          </p>
        )}
        {history?.truncated && <Alert>{c("bounded")}</Alert>}
        {!!history?.series.length && (
          <>
            <p>{c("coverageNotice")}</p>
            <CompetitiveTable
              title={c("matchedConditions")}
              headers={[
                c("from"),
                c("to"),
                c("platform"),
                c("question"),
                c("model"),
                c("samples"),
                c("generatedAnswers"),
                c("brandSamples"),
                c("productSamples"),
                c("competitorSamples"),
                c("ownedCitationSamples"),
                c("history"),
              ]}
            >
              {history.series.map((series) => (
                <tr key={series.comparisonKey}>
                  <th scope="row">{preciseDate(locale, series.periodStart)}</th>
                  <td>{preciseDate(locale, series.periodEnd)}</td>
                  <td>
                    {series.platform?.replaceAll("_", " ")} · {series.country} ·{" "}
                    {series.language}
                  </td>
                  <td>{series.question}</td>
                  <td>{series.model ?? "—"}</td>
                  <td>{numberLabel(locale, series.sampleCount)}</td>
                  <td>{numberLabel(locale, series.withGeneratedAnswer)}</td>
                  <td>{numberLabel(locale, series.brandMentionedSamples)}</td>
                  <td>{numberLabel(locale, series.productMentionedSamples)}</td>
                  <td>
                    {numberLabel(locale, series.competitorMentionedSamples)}
                  </td>
                  <td>{numberLabel(locale, series.ownCitedSamples)}</td>
                  <td>
                    {series.daily?.length > 1 ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-expanded={seriesKey === series.comparisonKey}
                        onClick={() =>
                          setSeriesKey((current) =>
                            current === series.comparisonKey
                              ? null
                              : series.comparisonKey,
                          )
                        }
                      >
                        {c("dailyHistory")}
                      </Button>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
            </CompetitiveTable>
            {selectedSeries && <GeoDailyHistory series={selectedSeries} />}
          </>
        )}
        {!!history?.items.length && (
          <>
            <CompetitiveTable
              title={c("savedMeasurements")}
              headers={[
                c("observedAt"),
                c("question"),
                c("model"),
                c("quality"),
                c("samples"),
              ]}
            >
              {history.items.map((row) => (
                <tr key={row.id}>
                  <th scope="row">
                    <Button
                      type="button"
                      size="sm"
                      variant={sample?.id === row.id ? "default" : "outline"}
                      onClick={() => setSampleId(row.id)}
                    >
                      {preciseDate(locale, row.observedAt)}
                    </Button>
                  </th>
                  <td>{row.question}</td>
                  <td>{row.model ?? "—"}</td>
                  <td>{geoLabel(locale, row.quality)}</td>
                  <td>{numberLabel(locale, row.sampleCount)}</td>
                </tr>
              ))}
            </CompetitiveTable>
            <KeywordPager
              offset={offset}
              limit={limit}
              total={history.total ?? history.items.length}
              onOffset={(next) => {
                setOffset(next);
                setSampleId(null);
              }}
            />
          </>
        )}
      </section>
      {sample && (
        <GeoSampleEvidence sample={sample} platform={platform?.label} />
      )}
    </>
  );
}

function GeoDailyHistory({ series }: { series: GeoSeries }) {
  const { locale } = useWorkspace();
  const c = advancedText(locale);
  const title = c("dailyHistory");
  return (
    <section className={advanced.stack}>
      <h3>{title}</h3>
      <p>
        {series.question} · {series.country} · {series.language}
      </p>
      <CompetitiveTable
        title={title}
        headers={[
          c("date"),
          c("samples"),
          c("generatedAnswers"),
          c("brandSamples"),
          c("productSamples"),
          c("competitorSamples"),
          c("ownedCitationSamples"),
        ]}
      >
        {series.daily.map((day) => (
          <tr key={day.day}>
            <th scope="row">{dateLabel(locale, day.day)}</th>
            <td>{numberLabel(locale, day.sampleCount)}</td>
            <td>{numberLabel(locale, day.withGeneratedAnswer)}</td>
            <td>{numberLabel(locale, day.brandMentionedSamples)}</td>
            <td>{numberLabel(locale, day.productMentionedSamples)}</td>
            <td>{numberLabel(locale, day.competitorMentionedSamples)}</td>
            <td>{numberLabel(locale, day.ownCitedSamples)}</td>
          </tr>
        ))}
      </CompetitiveTable>
    </section>
  );
}

function GeoSampleEvidence({
  sample,
  platform,
}: {
  sample: GeoSample;
  platform?: string;
}) {
  const { locale } = useWorkspace();
  const c = advancedText(locale);
  const observation = (state: boolean | null) =>
    state == null ? "—" : c(state ? "observed" : "notObserved");
  return (
    <section className={`card ${advanced.panel}`} aria-label={c("quality")}>
      <div className={advanced.row}>
        <h2>{c("quality")}</h2>
        <Badge>{geoLabel(locale, sample.quality)}</Badge>
      </div>
      <CompetitiveValues
        values={[
          [c("question"), sample.question],
          [c("platform"), platform ?? sample.platform],
          [c("model"), sample.model],
          [c("method"), geoLabel(locale, sample.method)],
          [c("source"), providerLabel(sample.provider)],
          [c("observedAt"), preciseDate(locale, sample.observedAt)],
          [c("country"), sample.country],
          [c("language"), sample.language],
          [c("samples"), numberLabel(locale, sample.sampleCount)],
        ]}
      />
      {!!sample.limitations?.length && (
        <div className={advanced.features}>
          {sample.limitations.map((limitation) => (
            <Badge key={limitation}>{geoLabel(locale, limitation)}</Badge>
          ))}
        </div>
      )}
      <h3>{c("mentions")}</h3>
      {sample.mentions.length ? (
        <CompetitiveTable
          title={c("mentions")}
          headers={[c("entity"), c("mentioned"), c("cited")]}
        >
          {sample.mentions.map((entity) => (
            <tr key={`${entity.kind}:${entity.name}:${entity.domain ?? ""}`}>
              <th scope="row">
                {entity.name} ·{" "}
                {c(
                  entity.kind === "competitor"
                    ? "competitorEntity"
                    : entity.kind,
                )}
              </th>
              <td>{observation(entity.mentioned)}</td>
              <td>{observation(entity.cited)}</td>
            </tr>
          ))}
        </CompetitiveTable>
      ) : (
        <p>{c("noEntitiesObserved")}</p>
      )}
      <h3>{c("citations")}</h3>
      {sample.citations.length ? (
        <ul className={styles.list}>
          {sample.citations.map((citation) => (
            <li
              className={styles.row}
              key={`${citation.role ?? ""}:${citation.url}`}
            >
              <div>
                <ExternalUrl
                  value={citation.url}
                  label={citation.title ?? citation.url}
                />
                <p className={advanced.muted}>
                  {citation.domain} ·{" "}
                  {c(citation.role === "answer_link" ? "answerLink" : "source")}
                </p>
              </div>
              {citation.landingPage && <Badge>{c("linkedLandingPage")}</Badge>}
            </li>
          ))}
        </ul>
      ) : (
        <p>{c("noCitationsObserved")}</p>
      )}
    </section>
  );
}
