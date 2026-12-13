"use client";

import { useId, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Field,
  FieldLabel,
  Input,
  Modal,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { post, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import {
  dateLabel,
  keywordIntentLabel,
  KeywordIntelWorkspace,
  KeywordMarketFields,
  KeywordPager,
  KeywordResourceState,
  numberLabel,
  useKeywordMutation,
} from "./keyword-ui";
import {
  competitivePath,
  competitiveQuery,
  type CompetitiveRun,
  type Competitor,
  type CompetitorData,
  type CompetitorInput,
  type CompetitorMode,
  type EngineContext,
  type PageOf,
  type RankObservation,
  type ResearchInput,
  type SerpData,
} from "./competitive-api";
import { competitiveText, competitiveViews } from "./competitive-labels";
import {
  CompetitiveNotice,
  CompetitiveRunPanel,
  CompetitiveSavedRuns,
  CompetitiveTable,
  CompetitiveValues,
  ExternalUrl,
  PaidResearch,
  preciseDate,
  SourceFeatures,
  useCompetitiveRun,
} from "./competitive-ui";
import { SearchContextFields } from "./competitive-tracking";
import type { SelectedWebsite } from "./workspace";
import seo from "./seo.module.css";
import styles from "./competitive.module.css";

const marketIsValid = (country: string, language: string) =>
  /^[A-Z]{2}$/.test(country) && /^[a-z]{2,3}(?:-[a-z]{2})?$/.test(language);
const sameSerp = (a: SerpData, b: SerpData) =>
  a.keyword === b.keyword &&
  a.country === b.country &&
  a.language === b.language &&
  a.engine === b.engine &&
  a.device === b.device &&
  a.location === b.location &&
  a.depth === b.depth;

export function SeoSerpAnalysisPage() {
  const { locale } = useWorkspace();
  const t = competitiveText(locale);
  return (
    <KeywordIntelWorkspace
      title={competitiveViews.serp[locale]}
      description={t("serpDescription")}
    >
      {(selection) => <SerpResearch {...selection} />}
    </KeywordIntelWorkspace>
  );
}

function SerpResearch({ website, canManage }: SelectedWebsite) {
  const { project, locale } = useWorkspace();
  const t = competitiveText(locale);
  const base = competitivePath(project.id, website.id);
  const id = useId();
  const [context, setContext] = useState<EngineContext>({
    country: locale === "de" ? "DE" : "GB",
    language: locale,
    engine: "google",
    device: "desktop",
    depth: 20,
  });
  const [term, setTerm] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [comparison, setComparison] = useState<string | null>(null);
  const valid =
    term.trim().length > 0 &&
    marketIsValid(context.country, context.language) &&
    Number.isInteger(context.depth) &&
    context.depth >= 10 &&
    context.depth <= 100 &&
    (context.location == null ||
      (Number.isInteger(context.location) &&
        context.location > 0 &&
        context.location <= 999999999));
  const input: ResearchInput | null = valid
    ? {
        capability: "serpAnalysis",
        input: { ...context, keyword: term.trim() },
      }
    : null;
  const previous = useCompetitiveRun(
    comparison ? `${base}/research/${encodeURIComponent(comparison)}` : null,
  );
  const other = previous.run?.result as SerpData | undefined;
  function choose(id: string) {
    if (selected === id) return;
    if (selected) setComparison(selected);
    setSelected(id);
  }

  return (
    <>
      {canManage ? (
        <section className={`card ${styles.panel}`}>
          <div className={seo.fields}>
            <Field>
              <FieldLabel htmlFor={`${id}-term`}>
                {t("searchKeyword")}
              </FieldLabel>
              <Input
                id={`${id}-term`}
                value={term}
                maxLength={160}
                onChange={(event) => setTerm(event.currentTarget.value)}
              />
            </Field>
            <SearchContextFields
              base={base}
              context={context}
              update={(next) =>
                setContext({
                  ...next,
                  location:
                    next.country === context.country
                      ? next.location
                      : undefined,
                })
              }
            />
          </div>
          <PaidResearch base={base} input={input} onRun={choose} />
        </section>
      ) : (
        <Alert>{t("readOnly")}</Alert>
      )}
      <CompetitiveSavedRuns
        base={base}
        capability="serpAnalysis"
        selected={selected}
        onSelect={choose}
      />
      {selected && (
        <CompetitiveRunPanel base={base} id={selected}>
          {(run) => (
            <SerpResults
              run={run}
              prior={other}
              priorTime={previous.run?.observedAt}
            />
          )}
        </CompetitiveRunPanel>
      )}
    </>
  );
}

function SerpResults({
  run,
  prior,
  priorTime,
}: {
  run: CompetitiveRun;
  prior?: SerpData;
  priorTime?: string | null;
}) {
  const { locale } = useWorkspace();
  const t = competitiveText(locale);
  const data = run.result as SerpData | undefined;
  if (!data || data.kind !== "serp") return <Empty title={t("noData")} />;
  const organic = data.results.filter((row) => row.type === "organic");
  const domains = new Set(
    organic.flatMap((row) => (row.domain ? [row.domain] : [])),
  );
  const compare =
    prior?.kind === "serp" &&
    sameSerp(data, prior) &&
    data.observedDepth === prior.observedDepth;
  const previous = new Map(
    (compare ? prior.results : [])
      .filter((row) => row.type === "organic" && row.url)
      .map((row) => [row.url, row.organicPosition]),
  );
  return (
    <>
      <CompetitiveValues
        values={[
          [t("searchKeyword"), data.keyword],
          [t("market"), `${data.country} · ${data.language}`],
          [t("device"), t(data.device)],
          [t("engine"), "Google"],
          [t("locationCode"), numberLabel(locale, data.location)],
          [t("depth"), numberLabel(locale, data.observedDepth)],
          [t("intent"), keywordIntentLabel(locale, data.intent)],
          ...(data.intentEvidence
            ? [
                [
                  t("intentEvidence"),
                  `${data.intentEvidence.source.replace(/_/g, " ")} · ${dateLabel(locale, data.intentEvidence.observedAt)}`,
                ] as [string, string],
              ]
            : []),
          [
            t("competitiveness"),
            numberLabel(
              locale,
              data.competitionDensity?.distinctDomains ?? domains.size,
            ),
          ],
          [t("verifiedDepth"), numberLabel(locale, data.verifiedDepth)],
          [t("features"), <SourceFeatures items={data.features} />],
          ...(compare
            ? [
                [t("previousPosition"), preciseDate(locale, priorTime)] as [
                  string,
                  string,
                ],
              ]
            : []),
        ]}
      />
      {run.comparison?.kind === "serp" && (
        <details className={seo.notes}>
          <summary>
            {t("comparison")} · {preciseDate(locale, run.comparison.comparedAt)}
          </summary>
          <CompetitiveValues
            values={[
              [
                t("entered"),
                run.comparison.entered.length ? (
                  <UrlList urls={run.comparison.entered} />
                ) : null,
              ],
              [
                t("exited"),
                run.comparison.exited.length ? (
                  <UrlList urls={run.comparison.exited} />
                ) : null,
              ],
              [
                t("featuresAdded"),
                <SourceFeatures items={run.comparison.featuresAdded} />,
              ],
              [
                t("featuresRemoved"),
                <SourceFeatures items={run.comparison.featuresRemoved} />,
              ],
            ]}
          />
          {!!run.comparison.moved.length && (
            <CompetitiveTable
              title={t("rankChange")}
              headers={[t("url"), t("previousPosition"), t("position")]}
            >
              {run.comparison.moved.map(
                ({ url, previousPosition, position }) => (
                  <tr key={url}>
                    <th scope="row">
                      <ExternalUrl value={url} />
                    </th>
                    <td>{previousPosition}</td>
                    <td>{position}</td>
                  </tr>
                ),
              )}
            </CompetitiveTable>
          )}
        </details>
      )}
      {!data.results.length ? (
        <Empty title={t("noData")} />
      ) : (
        <CompetitiveTable
          title={t("results")}
          headers={[
            t("organicPosition"),
            t("serpPosition"),
            t("resultType"),
            t("title"),
            t("domain"),
            t("url"),
            ...(compare ? [t("rankChange")] : []),
          ]}
        >
          {data.results.map((row, index) => {
            const previousPosition = previous.get(row.url);
            const delta =
              previousPosition != null && row.organicPosition != null
                ? previousPosition - row.organicPosition
                : null;
            return (
              <tr
                key={`${row.type}-${row.absolutePosition}-${row.url ?? index}`}
              >
                <th scope="row">{row.organicPosition ?? "—"}</th>
                <td>{row.absolutePosition ?? "—"}</td>
                <td>{row.type.replace(/_/g, " ")}</td>
                <td>
                  {row.title ?? "—"}
                  {row.description && (
                    <small className={styles.muted}>
                      <br />
                      {row.description}
                    </small>
                  )}
                </td>
                <td>{row.domain ?? "—"}</td>
                <td>
                  <ExternalUrl value={row.url} />
                </td>
                {compare && (
                  <td>
                    {delta == null
                      ? "—"
                      : `${delta > 0 ? "+" : ""}${numberLabel(locale, delta)}`}
                  </td>
                )}
              </tr>
            );
          })}
        </CompetitiveTable>
      )}
    </>
  );
}

function UrlList({ urls }: { urls: string[] }) {
  return (
    <ul className={styles.evidence}>
      {urls.map((url) => (
        <li key={url}>
          <ExternalUrl value={url} />
        </li>
      ))}
    </ul>
  );
}

export function SeoCompetitorsPage() {
  const { locale } = useWorkspace();
  const t = competitiveText(locale);
  return (
    <KeywordIntelWorkspace
      title={competitiveViews.competitors[locale]}
      description={t("competitorsDescription")}
    >
      {(selection) => <CompetitorWorkspace {...selection} />}
    </KeywordIntelWorkspace>
  );
}

function CompetitorWorkspace({ website, canManage }: SelectedWebsite) {
  const { project, locale } = useWorkspace();
  const t = competitiveText(locale);
  const id = useId();
  const base = competitivePath(project.id, website.id);
  const [offset, setOffset] = useState(0);
  const [country, setCountry] = useState(locale === "de" ? "DE" : "GB");
  const [language, setLanguage] = useState<string>(locale);
  const [status, setStatus] = useState<Competitor["status"] | "">("");
  const [editing, setEditing] = useState<Competitor | "new" | null>(null);
  const [active, setActive] = useState<Competitor | null>(null);
  const [researchTab, setResearchTab] = useState<CompetitorMode>("discover");
  const [runId, setRunId] = useState<string | null>(null);
  const changes = useKeywordMutation();
  const limit = 20;
  const path = marketIsValid(country, language)
    ? competitiveQuery(`${base}/competitors`, {
        country,
        language,
        status,
        limit,
        offset,
      })
    : null;
  const resource = useResource<PageOf<Competitor>>(path);
  const data = resource.path === path ? resource.data : null;
  const selected =
    (active && data?.items.find(({ id }) => id === active.id)) ?? active;

  async function changeStatus(row: Competitor, status: Competitor["status"]) {
    const response = await changes.run(() =>
      post<Competitor>(`${base}/competitors`, {
        id: row.id,
        domain: row.domain,
        name: row.name ?? null,
        country: row.country,
        language: row.language,
        status,
      }),
    );
    if (response) {
      setActive(response.value);
      resource.refresh();
    }
  }

  return (
    <>
      <section className={`card ${styles.panel}`}>
        <div className={styles.row}>
          <h2>{competitiveViews.competitors[locale]}</h2>
          {canManage && (
            <Button onClick={() => setEditing("new")}>
              {t("addCompetitor")}
            </Button>
          )}
        </div>
        <div className={seo.fields}>
          <KeywordMarketFields
            country={country}
            language={language}
            onCountry={(value) => {
              setCountry(value);
              setActive(null);
              setOffset(0);
            }}
            onLanguage={(value) => {
              setLanguage(value);
              setActive(null);
              setOffset(0);
            }}
          />
          <Field>
            <FieldLabel htmlFor={`${id}-status`}>{t("status")}</FieldLabel>
            <select
              id={`${id}-status`}
              className="input"
              value={status}
              onChange={(event) => {
                setStatus(
                  event.currentTarget.value as Competitor["status"] | "",
                );
                setOffset(0);
              }}
            >
              <option value="">—</option>
              {(["active", "suggested", "dismissed"] as const).map((value) => (
                <option value={value} key={value}>
                  {t(value)}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <KeywordResourceState state={resource} path={path} />
        {data && !data.items.length && <Empty title={t("noCompetitors")} />}
        {!!data?.items.length && (
          <>
            <ul className={seo.list}>
              {data.items.map((row) => (
                <li key={row.id} className={seo.row}>
                  <div className={styles.stack}>
                    <Button
                      type="button"
                      size="sm"
                      variant={selected?.id === row.id ? "default" : "outline"}
                      onClick={() => {
                        setActive(row);
                        if (row.status === "active") setResearchTab("keywords");
                      }}
                    >
                      {row.name ?? row.domain}
                    </Button>
                    {row.name && (
                      <span className={styles.muted}>{row.domain}</span>
                    )}
                  </div>
                  <Badge
                    tone={
                      row.status === "active"
                        ? "success"
                        : row.status === "suggested"
                          ? "warning"
                          : "neutral"
                    }
                  >
                    {t(row.status)}
                  </Badge>
                  {canManage && (
                    <div className={seo.actions}>
                      {row.status !== "active" && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={changes.pending}
                          onClick={() => void changeStatus(row, "active")}
                        >
                          {t("includeCompetitor")}
                        </Button>
                      )}
                      {row.status !== "dismissed" && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={changes.pending}
                          onClick={() => void changeStatus(row, "dismissed")}
                        >
                          {t("dismissCompetitor")}
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setEditing(row)}
                      >
                        {t("edit")}
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            <KeywordPager
              offset={offset}
              limit={limit}
              total={data.total}
              onOffset={setOffset}
            />
          </>
        )}
        <CompetitiveNotice error={changes.error} complete={changes.succeeded} />
      </section>
      {selected && (
        <CompetitorVisibility
          key={selected.id}
          base={base}
          competitor={selected}
        />
      )}
      {canManage ? (
        <CompetitorResearchForm
          base={base}
          country={country}
          language={language}
          competitor={selected?.status === "active" ? selected : null}
          mode={researchTab}
          modes={["discover", "keywords", "pages"]}
          onMode={setResearchTab}
          onRun={setRunId}
        />
      ) : (
        <Alert>{t("readOnly")}</Alert>
      )}
      <CompetitiveSavedRuns
        base={base}
        capability="competitorIntelligence"
        selected={runId}
        onSelect={setRunId}
      />
      {runId && (
        <CompetitiveRunPanel
          base={base}
          id={runId}
          onTerminal={resource.refresh}
        >
          {(run) => <CompetitorResults run={run} />}
        </CompetitiveRunPanel>
      )}
      {editing && (
        <CompetitorEditor
          base={base}
          country={country}
          language={language}
          initial={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(row) => {
            resource.refresh();
            setEditing(null);
            setActive(row);
            setCountry(row.country);
            setLanguage(row.language);
            setStatus("");
            setOffset(0);
          }}
        />
      )}
    </>
  );
}

function CompetitorEditor({
  base,
  country,
  language,
  initial,
  onClose,
  onSaved,
}: {
  base: string;
  country: string;
  language: string;
  initial: Competitor | null;
  onClose: () => void;
  onSaved: (row: Competitor) => void;
}) {
  const { locale } = useWorkspace();
  const t = competitiveText(locale);
  const id = useId();
  const [draft, setDraft] = useState<CompetitorInput>(
    initial
      ? {
          id: initial.id,
          domain: initial.domain,
          name: initial.name,
          country: initial.country,
          language: initial.language,
          status: initial.status,
        }
      : { domain: "", name: "", country, language, status: "active" },
  );
  const save = useKeywordMutation();
  return (
    <Modal
      title={t(initial ? "editCompetitor" : "addCompetitor")}
      onClose={() => {
        if (!save.pending) onClose();
      }}
    >
      <form
        className={styles.stack}
        onSubmit={async (event) => {
          event.preventDefault();
          const response = await save.run(() =>
            post<Competitor>(`${base}/competitors`, {
              ...draft,
              domain: draft.domain.trim().toLowerCase(),
              name: draft.name?.trim() || null,
            }),
          );
          if (response) onSaved(response.value);
        }}
      >
        <div className={seo.fields}>
          <Field>
            <FieldLabel htmlFor={`${id}-domain`}>{t("domain")}</FieldLabel>
            <Input
              required
              id={`${id}-domain`}
              value={draft.domain}
              placeholder="example.org"
              maxLength={253}
              onChange={(event) =>
                setDraft({ ...draft, domain: event.currentTarget.value })
              }
              disabled={save.pending}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-name`}>
              {t("competitorName")}
            </FieldLabel>
            <Input
              id={`${id}-name`}
              value={draft.name ?? ""}
              maxLength={100}
              onChange={(event) =>
                setDraft({ ...draft, name: event.currentTarget.value })
              }
              disabled={save.pending}
            />
          </Field>
          <KeywordMarketFields
            country={draft.country}
            language={draft.language}
            disabled={save.pending}
            onCountry={(country) => setDraft({ ...draft, country })}
            onLanguage={(language) => setDraft({ ...draft, language })}
          />
        </div>
        <CompetitiveNotice error={save.error} />
        <div className={seo.actions}>
          <Button type="submit" disabled={save.pending}>
            {t("save")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={save.pending}
            onClick={onClose}
          >
            {t("cancel")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function CompetitorVisibility({
  base,
  competitor,
}: {
  base: string;
  competitor: Competitor;
}) {
  const { locale } = useWorkspace();
  const t = competitiveText(locale);
  const [offset, setOffset] = useState(0);
  const limit = 25;
  const path = competitiveQuery(`${base}/rank-history`, {
    competitorId: competitor.id,
    limit,
    offset,
  });
  const resource = useResource<PageOf<RankObservation>>(path);
  const data = resource.path === path ? resource.data : null;
  const observed = data?.items ?? [];
  return (
    <section className={`card ${styles.panel}`}>
      <h2>
        {t("visibility")} · {competitor.name ?? competitor.domain}
      </h2>
      <KeywordResourceState state={resource} path={path} />
      {data && !observed.length && <Empty title={t("noHistory")} />}
      {!!observed.length && (
        <CompetitiveTable
          title={t("rankings")}
          headers={[
            t("searchKeyword"),
            t("time"),
            t("ownPosition"),
            t("competitorPosition"),
            t("device"),
            t("url"),
          ]}
        >
          {observed.map((row) => {
            const rank = row.rankings.find(
              ({ domain }) => domain === competitor.domain,
            );
            return (
              <tr key={row.id}>
                <th scope="row">{row.keyword}</th>
                <td>{preciseDate(locale, row.observedAt)}</td>
                <td>
                  {row.position ??
                    t(
                      row.verifiedDepth ? "notFoundInDepth" : "unconfirmedRank",
                    )}
                </td>
                <td>
                  {rank?.position ??
                    t(
                      row.verifiedDepth ? "notFoundInDepth" : "unconfirmedRank",
                    )}
                </td>
                <td>
                  {t(row.context.device)} · {row.context.depth}
                </td>
                <td>
                  <ExternalUrl value={rank?.url} />
                </td>
              </tr>
            );
          })}
        </CompetitiveTable>
      )}
      {data && (
        <KeywordPager
          offset={offset}
          limit={limit}
          total={data.total}
          onOffset={setOffset}
        />
      )}
    </section>
  );
}

export function SeoCompetitiveGapsPage() {
  const { locale } = useWorkspace();
  const t = competitiveText(locale);
  return (
    <KeywordIntelWorkspace
      title={competitiveViews.gaps[locale]}
      description={t("gapsDescription")}
    >
      {(selection) => <GapWorkspace {...selection} />}
    </KeywordIntelWorkspace>
  );
}

function GapWorkspace({ website, canManage }: SelectedWebsite) {
  const { project, locale } = useWorkspace();
  const { hrefOf } = useShell();
  const t = competitiveText(locale);
  const id = useId();
  const base = competitivePath(project.id, website.id);
  const [country, setCountry] = useState(locale === "de" ? "DE" : "GB");
  const [language, setLanguage] = useState<string>(locale);
  const [selected, setSelected] = useState("");
  const [mode, setMode] = useState<CompetitorMode>("exclusive");
  const [runId, setRunId] = useState<string | null>(null);
  const path = marketIsValid(country, language)
    ? competitiveQuery(`${base}/competitors`, {
        country,
        language,
        status: "active",
        limit: 100,
      })
    : null;
  const resource = useResource<PageOf<Competitor>>(path);
  const items = resource.path === path ? (resource.data?.items ?? []) : [];
  const competitor = items.find(({ id }) => id === selected) ?? null;
  return (
    <>
      <div className={seo.actions}>
        <AppLink
          className="text-link"
          href={competitiveQuery(hrefOf("seo-landing-pages"), {
            website: website.id,
          })}
        >
          {competitiveViews.inventory[locale]}
        </AppLink>
        <AppLink
          className="text-link"
          href={competitiveQuery(hrefOf("seo-page-recommendations"), {
            website: website.id,
          })}
        >
          {competitiveViews.recommendations[locale]}
        </AppLink>
      </div>
      {canManage && (
        <section className={`card ${styles.panel}`}>
          <div className={seo.fields}>
            <KeywordMarketFields
              country={country}
              language={language}
              onCountry={(value) => {
                setCountry(value);
                setSelected("");
              }}
              onLanguage={(value) => {
                setLanguage(value);
                setSelected("");
              }}
            />
            <Field>
              <FieldLabel htmlFor={`${id}-competitor`}>
                {t("competitor")}
              </FieldLabel>
              <select
                id={`${id}-competitor`}
                className="input"
                value={competitor?.id ?? ""}
                onChange={(event) => setSelected(event.currentTarget.value)}
              >
                <option value="">{t("selectCompetitor")}</option>
                {items.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name ?? row.domain}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <KeywordResourceState state={resource} path={path} />
          <CompetitorResearchForm
            base={base}
            country={country}
            language={language}
            competitor={competitor}
            mode={mode}
            modes={["shared", "exclusive"]}
            onMode={setMode}
            onRun={setRunId}
            embedded
          />
        </section>
      )}
      <CompetitiveSavedRuns
        base={base}
        capability="competitorIntelligence"
        selected={runId}
        onSelect={setRunId}
      />
      {runId && (
        <CompetitiveRunPanel base={base} id={runId}>
          {(run) => <CompetitorResults run={run} />}
        </CompetitiveRunPanel>
      )}
    </>
  );
}

function CompetitorResearchForm({
  base,
  country,
  language,
  competitor,
  mode,
  modes,
  onMode,
  onRun,
  embedded,
}: {
  base: string;
  country: string;
  language: string;
  competitor: Competitor | null;
  mode: CompetitorMode;
  modes: CompetitorMode[];
  onMode: (value: CompetitorMode) => void;
  onRun: (id: string) => void;
  embedded?: boolean;
}) {
  const { locale } = useWorkspace();
  const t = competitiveText(locale);
  const id = useId();
  const [limit, setLimit] = useState(30);
  const input: ResearchInput | null =
    marketIsValid(country, language) &&
    (mode === "discover" || competitor) &&
    limit >= 1 &&
    limit <= 100 &&
    Number.isInteger(limit)
      ? {
          capability: "competitorIntelligence",
          input: {
            country,
            language,
            mode,
            limit,
            ...(mode !== "discover" && competitor
              ? { competitorId: competitor.id }
              : {}),
          },
        }
      : null;
  return (
    <div className={embedded ? styles.stack : `card ${styles.panel}`}>
      <div className={seo.fields}>
        <Field>
          <FieldLabel htmlFor={`${id}-type`}>{t("type")}</FieldLabel>
          <select
            id={`${id}-type`}
            className="input"
            value={mode}
            onChange={(event) =>
              onMode(event.currentTarget.value as CompetitorMode)
            }
          >
            {modes.map((value) => (
              <option value={value} key={value}>
                {t(value)}
              </option>
            ))}
          </select>
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-limit`}>{t("resultLimit")}</FieldLabel>
          <Input
            id={`${id}-limit`}
            type="number"
            min={1}
            max={100}
            value={limit || ""}
            onChange={(event) =>
              setLimit(event.currentTarget.valueAsNumber || 0)
            }
          />
        </Field>
      </div>
      {mode !== "discover" && !competitor && (
        <p className={styles.muted}>{t("selectCompetitor")}</p>
      )}
      <PaidResearch base={base} input={input} onRun={onRun} />
    </div>
  );
}

function CompetitorResults({ run }: { run: CompetitiveRun }) {
  const { locale } = useWorkspace();
  const t = competitiveText(locale);
  const data = run.result as CompetitorData | undefined;
  if (!data?.items?.length) return <Empty title={t("noData")} />;
  const source = (
    <CompetitiveValues
      values={[
        [t("market"), `${data.country} · ${data.language}`],
        [t("domain"), data.domain],
        [t("competitor"), data.competitor],
        ...(run.insights && data.mode === "exclusive"
          ? ([
              [
                t("evaluatedTerms"),
                numberLabel(locale, run.insights.evaluatedTerms),
              ],
              [
                t("unmappedContentGaps"),
                numberLabel(locale, run.insights.unmappedContentGapCount),
              ],
            ] as [string, string][])
          : []),
      ]}
    />
  );
  if (data.kind === "competitors")
    return (
      <>
        {source}
        <CompetitiveTable
          title={t("discover")}
          headers={[
            t("domain"),
            t("shared"),
            t("rankings"),
            "Top 3",
            "Top 10",
            "Top 20",
            "Top 100",
          ]}
        >
          {data.items.map((row) => (
            <tr key={row.domain}>
              <th scope="row">{row.domain}</th>
              <td>{numberLabel(locale, row.sharedKeywords)}</td>
              <td>{numberLabel(locale, row.rankingKeywords)}</td>
              <td>{numberLabel(locale, row.top3)}</td>
              <td>{numberLabel(locale, row.top10)}</td>
              <td>{numberLabel(locale, row.top20)}</td>
              <td>{numberLabel(locale, row.top100)}</td>
            </tr>
          ))}
        </CompetitiveTable>
      </>
    );
  if (data.kind === "pages")
    return (
      <>
        {source}
        <CompetitiveTable
          title={t("pages")}
          headers={[
            t("url"),
            t("rankings"),
            "Top 3",
            "Top 10",
            "Top 20",
            "Top 100",
          ]}
        >
          {data.items.map((row) => (
            <tr key={row.url}>
              <th scope="row">
                <ExternalUrl value={row.url} />
              </th>
              <td>{numberLabel(locale, row.rankingKeywords)}</td>
              <td>{numberLabel(locale, row.top3)}</td>
              <td>{numberLabel(locale, row.top10)}</td>
              <td>{numberLabel(locale, row.top20)}</td>
              <td>{numberLabel(locale, row.top100)}</td>
            </tr>
          ))}
        </CompetitiveTable>
      </>
    );
  return (
    <>
      {source}
      <CompetitiveTable
        title={t(data.mode)}
        headers={[
          t("searchKeyword"),
          t("intent"),
          t("marketVolume"),
          t("ownPosition"),
          t("ownUrl"),
          t("competitorPosition"),
          t("url"),
          t("observedAt"),
        ]}
      >
        {data.items.map((row, index) => (
          <tr key={row.keyword + index}>
            <th scope="row">{row.keyword}</th>
            <td>{keywordIntentLabel(locale, row.intent)}</td>
            <td>{numberLabel(locale, row.searchVolume)}</td>
            <td>{numberLabel(locale, row.ownPosition)}</td>
            <td>
              {row.ownUrl ? (
                <ExternalUrl value={row.ownUrl} />
              ) : (
                <span className={styles.muted}>
                  {data.mode === "exclusive" ? t("considerGap") : "—"}
                </span>
              )}
            </td>
            <td>{numberLabel(locale, row.competitorPosition)}</td>
            <td>
              <ExternalUrl value={row.competitorUrl} />
            </td>
            <td>{dateLabel(locale, row.sourceUpdatedAt)}</td>
          </tr>
        ))}
      </CompetitiveTable>
    </>
  );
}
