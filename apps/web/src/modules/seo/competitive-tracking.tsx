"use client";

import { useCallback, useId, useState } from "react";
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
import { api, patch, post, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import {
  keywordIntelligencePath,
  type Keyword,
  type KeywordList,
} from "./keyword-api";
import {
  dateLabel,
  keywordFailure,
  KeywordIntelWorkspace,
  KeywordMarketFields,
  KeywordPager,
  KeywordResourceState,
  numberLabel,
  providerLabel,
  usdLabel,
  useKeywordMutation,
} from "./keyword-ui";
import {
  competitivePath,
  competitiveQuery,
  type CompetitiveMarkets,
  type CompetitiveQuote,
  type CompetitiveRun,
  type Competitor,
  type EngineContext,
  type PageOf,
  type RankObservation,
  type RankSummary,
  type Tracking,
  type TrackingInput,
} from "./competitive-api";
import { competitiveText, competitiveViews } from "./competitive-labels";
import {
  CompetitiveNotice,
  CompetitiveRunPanel,
  CompetitiveTable,
  CompetitiveValues,
  ExternalUrl,
  preciseDate,
  QuoteSummary,
  SourceFeatures,
} from "./competitive-ui";
import type { SelectedWebsite } from "./workspace";
import seo from "./seo.module.css";
import styles from "./competitive.module.css";

export function SeoRankTrackingPage() {
  const { locale } = useWorkspace();
  const t = competitiveText(locale);
  return (
    <KeywordIntelWorkspace
      title={competitiveViews.tracking[locale]}
      description={t("trackingDescription")}
    >
      {(selection) => <TrackingWorkspace {...selection} />}
    </KeywordIntelWorkspace>
  );
}

function TrackingWorkspace({ website, canManage }: SelectedWebsite) {
  const { project, locale } = useWorkspace();
  const t = competitiveText(locale);
  const base = competitivePath(project.id, website.id);
  const [offset, setOffset] = useState(0);
  const [edit, setEdit] = useState<Tracking | "new" | null>(null);
  const [measure, setMeasure] = useState<Tracking | null>(null);
  const [active, setActive] = useState<Tracking | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const limit = 20;
  const path = competitiveQuery(`${base}/tracking`, { offset, limit });
  const result = useResource<PageOf<Tracking>>(path);
  const changes = useKeywordMutation();
  const rows = result.path === path ? result.data : null;
  const summary = useResource<RankSummary>(`${base}/rank-summary`);
  const activeTracking =
    (active && rows?.items.find(({ id }) => id === active.id)) ?? active;

  async function toggle(row: Tracking) {
    await changes.run(async () => {
      const updated = await patch<Tracking>(`${base}/tracking/${row.id}`, {
        enabled: !row.enabled,
      });
      setActive((current) => (current?.id === row.id ? updated : current));
      result.refresh();
    });
  }

  return (
    <>
      {!canManage && <Alert>{t("readOnly")}</Alert>}
      <div className={seo.actions}>
        {canManage && (
          <Button onClick={() => setEdit("new")}>{t("addTracking")}</Button>
        )}
        <Button type="button" variant="outline" onClick={result.refresh}>
          {t("refreshed")}
        </Button>
      </div>
      <CompetitiveNotice error={changes.error} complete={changes.succeeded} />
      <KeywordResourceState state={result} path={path} />
      {summary.data?.buckets && summary.data.measured > 0 && (
        <section className={`card ${styles.panel}`} aria-label={t("coverage")}>
          <div className={styles.row}>
            <h2>{t("coverage")}</h2>
            <Badge>
              {t("measured")} {numberLabel(locale, summary.data.measured)} ·{" "}
              {t("found")} {numberLabel(locale, summary.data.found)}
            </Badge>
          </div>
          <CompetitiveValues
            values={summary.data.buckets.map(
              ({ threshold, count, unknown }) => [
                "Top " + threshold,
                <span key={threshold}>
                  {numberLabel(locale, count)}
                  {unknown > 0 && (
                    <small className={styles.muted}>
                      {" "}
                      · {t("unknown")} {numberLabel(locale, unknown)}
                    </small>
                  )}
                </span>,
              ],
            )}
          />
        </section>
      )}
      {rows && !rows.items.length && <Empty title={t("noTracking")} />}
      {!!rows?.items.length && (
        <section className={`card ${styles.panel}`}>
          <CompetitiveTable
            title={competitiveViews.tracking[locale]}
            headers={[
              t("searchKeyword"),
              t("market"),
              t("device"),
              t("status"),
              t("nextRun"),
            ]}
          >
            {rows.items.map((row) => (
              <tr key={row.id}>
                <th scope="row">
                  <Button
                    variant={
                      row.id === activeTracking?.id ? "default" : "outline"
                    }
                    size="sm"
                    type="button"
                    onClick={() => {
                      setActive(row);
                      setRunId(null);
                    }}
                  >
                    {row.keyword}
                  </Button>
                </th>
                <td>
                  {row.country} · {row.language}
                </td>
                <td>{t(row.device)}</td>
                <td>
                  <Badge tone={row.enabled ? "success" : "neutral"}>
                    {t(row.enabled ? "active" : "paused")}
                  </Badge>
                </td>
                <td>{preciseDate(locale, row.nextRunAt)}</td>
              </tr>
            ))}
          </CompetitiveTable>
          <KeywordPager
            offset={offset}
            limit={limit}
            total={rows.total}
            onOffset={setOffset}
          />
        </section>
      )}
      {activeTracking && (
        <section
          className={`card ${styles.panel}`}
          aria-label={activeTracking.keyword}
        >
          <div className={styles.row}>
            <h2>{activeTracking.keyword}</h2>
            {canManage && (
              <div className={seo.actions}>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setEdit(activeTracking)}
                >
                  {t("edit")}
                </Button>
                {activeTracking.maxCostMicros != null && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={changes.pending}
                    onClick={() => void toggle(activeTracking)}
                  >
                    {t(activeTracking.enabled ? "pause" : "resume")}
                  </Button>
                )}
                <Button size="sm" onClick={() => setMeasure(activeTracking)}>
                  {t("measureNow")}
                </Button>
              </div>
            )}
          </div>
          <CompetitiveValues
            values={[
              [
                t("market"),
                `${activeTracking.country} · ${activeTracking.language}`,
              ],
              [t("engine"), "Google"],
              [t("device"), t(activeTracking.device)],
              [t("locationCode"), numberLabel(locale, activeTracking.location)],
              [t("depth"), numberLabel(locale, activeTracking.depth)],
              [
                t("intervalHours"),
                numberLabel(locale, activeTracking.intervalHours),
              ],
              [t("nextRun"), preciseDate(locale, activeTracking.nextRunAt)],
              [t("costPerRun"), usdLabel(locale, activeTracking.maxCostMicros)],
            ]}
          />
          {activeTracking.lastErrorCode && (
            <Alert kind="error">
              {keywordFailure(activeTracking.lastErrorCode, locale)}
            </Alert>
          )}
          <RankHistory
            key={activeTracking.id}
            base={base}
            trackingId={activeTracking.id}
            runId={runId}
            onMeasured={summary.refresh}
          />
        </section>
      )}
      {edit && (
        <TrackingEditor
          base={base}
          websiteId={website.id}
          initial={edit === "new" ? null : edit}
          onClose={() => setEdit(null)}
          onSaved={(row) => {
            setEdit(null);
            setActive(row);
            setRunId(null);
            setOffset(0);
            result.refresh();
          }}
        />
      )}
      {measure && (
        <TrackingMeasurement
          base={base}
          tracking={measure}
          onClose={() => setMeasure(null)}
          onRun={(id) => {
            setMeasure(null);
            setRunId(id);
          }}
        />
      )}
    </>
  );
}

export function SearchContextFields({
  base,
  context,
  update,
  disabled,
}: {
  base: string;
  context: EngineContext;
  update: (next: EngineContext) => void;
  disabled?: boolean;
}) {
  const { locale } = useWorkspace();
  const t = competitiveText(locale);
  const id = useId();
  const lookup = useResource<CompetitiveMarkets>(`${base}/markets`);
  const locations = lookup.data?.locations.filter(
    (row) => row.country === context.country,
  );
  return (
    <>
      <KeywordMarketFields
        country={context.country}
        language={context.language}
        onCountry={(country) => update({ ...context, country })}
        onLanguage={(language) => update({ ...context, language })}
        disabled={disabled}
      />
      <Field>
        <FieldLabel htmlFor={`${id}-device`}>{t("device")}</FieldLabel>
        <select
          id={`${id}-device`}
          className="input"
          value={context.device}
          disabled={disabled}
          onChange={(event) =>
            update({
              ...context,
              device:
                event.currentTarget.value === "mobile" ? "mobile" : "desktop",
            })
          }
        >
          <option value="desktop">{t("desktop")}</option>
          <option value="mobile">{t("mobile")}</option>
        </select>
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-engine`}>{t("engine")}</FieldLabel>
        <select
          id={`${id}-engine`}
          className="input"
          value={context.engine}
          disabled={disabled}
          onChange={() => {}}
        >
          <option value="google">Google</option>
        </select>
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-location`}>
          {t(locations ? "location" : "locationCode")}
        </FieldLabel>
        {locations ? (
          <select
            id={`${id}-location`}
            className="input"
            value={context.location ?? ""}
            disabled={disabled}
            onChange={(event) =>
              update({
                ...context,
                location: event.currentTarget.value
                  ? Number(event.currentTarget.value)
                  : undefined,
              })
            }
          >
            <option value="">{t("national")}</option>
            {context.location &&
              !locations.some(({ code }) => code === context.location) && (
                <option value={context.location}>{context.location}</option>
              )}
            {locations.map(({ code, name }) => (
              <option value={code} key={code}>
                {name}
              </option>
            ))}
          </select>
        ) : (
          <Input
            id={`${id}-location`}
            type="number"
            min={1}
            max={999999999}
            step={1}
            value={context.location ?? ""}
            disabled={disabled}
            onChange={(event) =>
              update({
                ...context,
                location: event.currentTarget.value
                  ? event.currentTarget.valueAsNumber
                  : undefined,
              })
            }
          />
        )}
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-depth`}>{t("depth")}</FieldLabel>
        <Input
          id={`${id}-depth`}
          type="number"
          min={10}
          max={100}
          step={1}
          value={context.depth || ""}
          disabled={disabled}
          required
          onChange={(event) =>
            update({
              ...context,
              depth: event.currentTarget.valueAsNumber || 0,
            })
          }
        />
      </Field>
    </>
  );
}

function TrackingEditor({
  base,
  websiteId,
  initial,
  onClose,
  onSaved,
}: {
  base: string;
  websiteId: string;
  initial: Tracking | null;
  onClose: () => void;
  onSaved: (row: Tracking) => void;
}) {
  const { locale, project } = useWorkspace();
  const { hrefOf } = useShell();
  const t = competitiveText(locale);
  const id = useId();
  const [term, setTerm] = useState("");
  const [chosen, setChosen] = useState<Pick<Keyword, "id" | "keyword"> | null>(
    initial && { id: initial.keywordId, keyword: initial.keyword },
  );
  const [context, setContext] = useState<EngineContext>({
    country: initial?.country ?? (locale === "de" ? "DE" : "GB"),
    language: initial?.language ?? locale,
    engine: "google",
    location: initial?.location ?? undefined,
    device: initial?.device ?? "desktop",
    depth: initial?.depth ?? 20,
  });
  const [competitors, setCompetitors] = useState(initial?.competitorIds ?? []);
  const [interval, setInterval] = useState(initial?.intervalHours ?? 24);
  const [intervalMode, setIntervalMode] = useState(
    initial?.intervalHours === undefined
      ? "24"
      : [24, 168].includes(initial.intervalHours)
        ? String(initial.intervalHours)
        : "custom",
  );
  const [maxCost, setMaxCost] = useState(
    initial?.maxCostMicros == null
      ? ""
      : String(initial.maxCostMicros / 1_000_000),
  );
  const [enabled, setEnabled] = useState(initial?.enabled === true);
  const [approval, setApproval] = useState<{
    key: string;
    estimate: CompetitiveQuote;
  } | null>(null);
  const estimateMutation = useKeywordMutation();
  const save = useKeywordMutation();
  const pending = estimateMutation.pending || save.pending;

  const keywordPath = competitiveQuery(
    keywordIntelligencePath(project.id, websiteId, "/keywords"),
    {
      query: term.trim(),
      status: "active",
      stage: "tracked",
      limit: 50,
    },
  );
  const keywordData = useResource<KeywordList>(keywordPath);
  const keywords =
    keywordData.path === keywordPath ? (keywordData.data?.items ?? []) : [];
  const competitorPath =
    /^[A-Z]{2}$/.test(context.country) &&
    /^[a-z]{2,3}(?:-[a-z]{2})?$/.test(context.language)
      ? competitiveQuery(`${base}/competitors`, {
          country: context.country,
          language: context.language,
          status: "active",
          limit: 100,
        })
      : null;
  const competitorData = useResource<PageOf<Competitor>>(competitorPath);
  const available =
    competitorData.path === competitorPath
      ? (competitorData.data?.items ?? [])
      : [];
  const terms: TrackingInput = {
    ...context,
    keywordId: chosen?.id ?? "",
    intervalHours: interval,
    competitorIds: competitors,
    ...(maxCost.trim()
      ? { maxCostMicros: Math.round(Number(maxCost) * 1_000_000) }
      : {}),
  };
  const key = JSON.stringify(terms);
  const quote = approval?.key === key ? approval.estimate : null;

  async function submit() {
    if (!terms.keywordId) return;
    if (enabled && !quote) {
      const response = await estimateMutation.run(() =>
        post<CompetitiveQuote>(`${base}/tracking/estimate`, terms),
      );
      if (response) setApproval({ key, estimate: response.value });
      return;
    }
    const response = await save.run(() =>
      post<Tracking>(`${base}/tracking`, {
        ...terms,
        ...(initial ? { id: initial.id } : {}),
        enabled,
        ...(enabled && quote
          ? {
              approvedEstimateMicros: quote.estimatedCostMicros,
              quoteBinding: quote.quoteBinding,
            }
          : {}),
      }),
    );
    if (response) onSaved(response.value);
  }

  return (
    <Modal
      title={t(initial ? "edit" : "addTracking")}
      onClose={() => {
        if (!pending) onClose();
      }}
      wide
    >
      <form
        className={styles.stack}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className={seo.fields}>
          <Field>
            <FieldLabel htmlFor={`${id}-query`}>
              {t("keywordSearch")}
            </FieldLabel>
            <Input
              id={`${id}-query`}
              type="search"
              value={term}
              disabled={pending}
              onChange={(event) => setTerm(event.currentTarget.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-keyword`}>
              {t("trackedKeyword")}
            </FieldLabel>
            <select
              id={`${id}-keyword`}
              className="input"
              required
              value={chosen?.id ?? ""}
              disabled={pending}
              onChange={(event) => {
                const row = keywords.find(
                  ({ id }) => id === event.currentTarget.value,
                );
                setChosen(row ?? null);
                if (
                  row &&
                  (row.country !== context.country ||
                    row.language !== context.language)
                ) {
                  setContext({
                    ...context,
                    country: row.country,
                    language: row.language,
                    location: undefined,
                  });
                  setCompetitors([]);
                }
              }}
            >
              <option value="">{t("selectKeyword")}</option>
              {chosen && !keywords.some(({ id }) => id === chosen.id) && (
                <option value={chosen.id}>{chosen.keyword}</option>
              )}
              {keywords.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.keyword} · {row.country} · {row.language}
                </option>
              ))}
            </select>
          </Field>
          <SearchContextFields
            base={base}
            context={context}
            disabled={pending}
            update={(next) => {
              if (
                next.country !== context.country ||
                next.language !== context.language
              ) {
                setCompetitors([]);
                if (next.country !== context.country)
                  next = { ...next, location: undefined };
              }
              setContext(next);
            }}
          />
          <Field>
            <FieldLabel htmlFor={`${id}-interval`}>{t("interval")}</FieldLabel>
            <select
              id={`${id}-interval`}
              className="input"
              value={intervalMode}
              disabled={pending}
              onChange={(event) => {
                const value = event.currentTarget.value;
                setIntervalMode(value);
                if (value !== "custom") setInterval(Number(value));
              }}
            >
              <option value="24">{t("daily")}</option>
              <option value="168">{t("weekly")}</option>
              <option value="custom">{t("custom")}</option>
            </select>
          </Field>
          {intervalMode === "custom" && (
            <Field>
              <FieldLabel htmlFor={`${id}-hours`}>
                {t("intervalHours")}
              </FieldLabel>
              <Input
                id={`${id}-hours`}
                type="number"
                value={interval || ""}
                min={1}
                max={720}
                step={1}
                required
                disabled={pending}
                onChange={(event) =>
                  setInterval(event.currentTarget.valueAsNumber || 0)
                }
              />
            </Field>
          )}
          <Field>
            <FieldLabel htmlFor={`${id}-cost`}>{t("costPerRun")}</FieldLabel>
            <Input
              id={`${id}-cost`}
              type="number"
              value={maxCost}
              min={0.000001}
              max={1}
              step={0.000001}
              disabled={pending}
              onChange={(event) => setMaxCost(event.currentTarget.value)}
            />
          </Field>
        </div>
        {keywordData.data && !chosen && !keywords.length && (
          <div className={styles.wrap}>
            {t("noKeywords")} ·{" "}
            <AppLink
              className="text-link"
              href={competitiveQuery(hrefOf("seo-keyword-management"), {
                website: websiteId,
              })}
            >
              {t("trackedKeyword")}
            </AppLink>
          </div>
        )}
        <KeywordResourceState state={keywordData} path={keywordPath} />
        <KeywordResourceState state={competitorData} path={competitorPath} />
        {!!available.length && (
          <fieldset className={styles.checks} disabled={pending}>
            <legend>{t("competitorDomains")}</legend>
            {available.map((row) => (
              <label key={row.id}>
                <input
                  type="checkbox"
                  checked={competitors.includes(row.id)}
                  disabled={
                    competitors.length >= 10 && !competitors.includes(row.id)
                  }
                  onChange={(event) => {
                    const checked = event.currentTarget.checked;
                    setCompetitors((current) =>
                      checked
                        ? [...current, row.id]
                        : current.filter((value) => value !== row.id),
                    );
                  }}
                />
                {row.name ?? row.domain}
              </label>
            ))}
          </fieldset>
        )}
        <label className={seo.actions}>
          <input
            type="checkbox"
            checked={enabled}
            disabled={pending}
            onChange={(event) => setEnabled(event.currentTarget.checked)}
          />
          {t("enabled")}
        </label>
        {enabled && quote && (
          <QuoteSummary quote={quote} notice={t("scheduleProvider")} />
        )}
        <CompetitiveNotice error={save.error ?? estimateMutation.error} />
        <div className={seo.actions}>
          <Button type="submit" disabled={!chosen || pending}>
            {t(
              pending
                ? "loading"
                : enabled
                  ? quote
                    ? "confirmSchedule"
                    : "quote"
                  : "save",
            )}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={onClose}
          >
            {t("cancel")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function TrackingMeasurement({
  base,
  tracking,
  onClose,
  onRun,
}: {
  base: string;
  tracking: Tracking;
  onClose: () => void;
  onRun: (id: string) => void;
}) {
  const { locale } = useWorkspace();
  const t = competitiveText(locale);
  const [active, setActive] = useState<{
    quote: CompetitiveQuote;
    idempotencyKey: string;
  } | null>(null);
  const request = useKeywordMutation();
  return (
    <Modal
      title={t("measureNow")}
      onClose={() => {
        if (!request.pending) onClose();
      }}
    >
      <p className={styles.wrap}>
        {tracking.keyword} · {tracking.country} · {tracking.language} ·{" "}
        {t(tracking.device)}
      </p>
      {active && (
        <QuoteSummary quote={active.quote} notice={t("externalProvider")} />
      )}
      <CompetitiveNotice error={request.error} />
      <div className={seo.actions}>
        <Button
          type="button"
          disabled={request.pending}
          onClick={async () => {
            const path = `${base}/tracking/${tracking.id}`;
            if (!active) {
              const response = await request.run(() =>
                api<CompetitiveQuote>(`${path}/estimate`),
              );
              if (response)
                setActive({
                  quote: response.value,
                  idempotencyKey: crypto.randomUUID(),
                });
              return;
            }
            const response = await request.run(() =>
              post<CompetitiveRun>(`${path}/run`, {
                approvedEstimateMicros: active.quote.estimatedCostMicros,
                quoteBinding: active.quote.quoteBinding,
                idempotencyKey: active.idempotencyKey,
              }),
            );
            if (response) onRun(response.value.id);
          }}
        >
          {t(request.pending ? "loading" : active ? "confirmRun" : "quote")}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={request.pending}
          onClick={onClose}
        >
          {t("cancel")}
        </Button>
      </div>
    </Modal>
  );
}

function RankHistory({
  base,
  trackingId,
  runId,
  onMeasured,
}: {
  base: string;
  trackingId: string;
  runId: string | null;
  onMeasured: () => void;
}) {
  const { locale } = useWorkspace();
  const t = competitiveText(locale);
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<RankObservation | null>(null);
  const limit = 15;
  const path = competitiveQuery(`${base}/rank-history`, {
    trackingId,
    limit,
    offset,
  });
  const state = useResource<PageOf<RankObservation>>(path);
  const data = state.path === path ? state.data : null;
  const observation = selected ?? data?.items[0];
  const handleTerminal = useCallback(() => {
    state.refresh();
    onMeasured();
  }, [state.refresh, onMeasured]);
  return (
    <section className={styles.stack} aria-label={t("rankHistory")}>
      <div className={styles.row}>
        <h3>{t("rankHistory")}</h3>
        <Button size="sm" variant="outline" onClick={state.refresh}>
          {t("refreshed")}
        </Button>
      </div>
      {runId && (
        <CompetitiveRunPanel
          base={base}
          id={runId}
          onTerminal={handleTerminal}
        />
      )}
      <KeywordResourceState state={state} path={path} />
      {data && !data.items.length && <Empty title={t("noHistory")} />}
      {!!data?.items.length && (
        <>
          <RankPlot observations={data.items} />
          <CompetitiveTable
            title={t("rankHistory")}
            headers={[
              t("time"),
              t("position"),
              t("rankChange"),
              t("url"),
              t("market"),
            ]}
          >
            {data.items.map((row) => {
              const delta =
                row.position != null && row.previousPosition != null
                  ? row.previousPosition - row.position
                  : null;
              return (
                <tr key={row.id}>
                  <th scope="row">
                    <Button
                      variant={
                        observation?.id === row.id ? "default" : "outline"
                      }
                      size="sm"
                      type="button"
                      onClick={() => setSelected(row)}
                    >
                      {preciseDate(locale, row.observedAt)}
                    </Button>
                  </th>
                  <td>
                    {row.position ??
                      t(
                        row.verifiedDepth
                          ? "notFoundInDepth"
                          : "unconfirmedRank",
                      )}
                  </td>
                  <td>
                    {delta == null
                      ? "—"
                      : `${delta > 0 ? "+" : ""}${numberLabel(locale, delta)}`}
                  </td>
                  <td>
                    <ExternalUrl value={row.url} />
                  </td>
                  <td>
                    {row.context.country} · {row.context.language} ·{" "}
                    {t(row.context.device)} · {row.context.depth}
                  </td>
                </tr>
              );
            })}
          </CompetitiveTable>
          <KeywordPager
            offset={offset}
            limit={limit}
            total={data.total}
            onOffset={(value) => {
              setSelected(null);
              setOffset(value);
            }}
          />
          {observation && <RankEvidence row={observation} />}
        </>
      )}
    </section>
  );
}

export function RankPlot({
  observations,
}: {
  observations: RankObservation[];
}) {
  const { locale } = useWorkspace();
  const t = competitiveText(locale);
  const latest = observations[0];
  if (!latest) return null;
  const sameContext = observations
    .filter(
      (row) =>
        row.context.country === latest.context.country &&
        row.context.language === latest.context.language &&
        row.context.device === latest.context.device &&
        row.context.engine === latest.context.engine &&
        row.context.depth === latest.context.depth &&
        row.context.location === latest.context.location &&
        row.provider === latest.provider &&
        row.keyword === latest.keyword,
    )
    .slice(0, 8)
    .reverse();
  if (sameContext.length < 2) return null;
  const depth = latest.context.depth;
  return (
    <figure className={styles.plot} aria-label={t("rankHistory")}>
      <figcaption>
        {t("rankHistory")} · {latest.context.country} ·{" "}
        {latest.context.language} · {t(latest.context.device)}
      </figcaption>
      <ol className={styles.bars}>
        {sameContext.map((row) => (
          <li key={row.id}>
            <time dateTime={row.observedAt}>
              {dateLabel(locale, row.observedAt)}
            </time>
            {row.position === null ? (
              <span className={styles.muted}>
                {t(row.verifiedDepth ? "notFoundInDepth" : "unconfirmedRank")}
              </span>
            ) : (
              <meter
                min={0}
                max={depth}
                value={Math.max(0, depth - row.position + 1)}
                aria-label={t("position") + " " + row.position}
              />
            )}
            <strong>{row.position ?? "—"}</strong>
          </li>
        ))}
      </ol>
    </figure>
  );
}

export function RankEvidence({ row }: { row: RankObservation }) {
  const { locale } = useWorkspace();
  const t = competitiveText(locale);
  const top = Object.entries(row.top ?? {}).filter(
    ([, value]) => value === true,
  );
  const rankings = row.rankings ?? [];
  return (
    <div className={styles.stack}>
      <CompetitiveValues
        values={[
          [t("observedAt"), preciseDate(locale, row.observedAt)],
          [t("provider"), row.provider ? providerLabel(row.provider) : "—"],
          [
            t("position"),
            row.position ??
              t(row.verifiedDepth ? "notFoundInDepth" : "unconfirmedRank"),
          ],
          [t("previousPosition"), row.previousPosition],
          [t("features"), <SourceFeatures items={row.features ?? []} />],
          [t("depth"), row.observedDepth ?? "—"],
          [t("verifiedDepth"), row.verifiedDepth ?? "—"],
        ]}
      />
      {!!top.length && (
        <ul className={styles.features}>
          {top.map(([name]) => (
            <li key={name}>
              <Badge tone="success">{name.replace("top", "Top ")}</Badge>
            </li>
          ))}
        </ul>
      )}
      {!!rankings.length && (
        <CompetitiveTable
          title={t("rankings")}
          headers={[t("domain"), t("position"), t("url")]}
        >
          {rankings.map(({ domain, position, url }) => (
            <tr key={domain}>
              <th scope="row">{domain}</th>
              <td>
                {position ??
                  t(row.verifiedDepth ? "notFoundInDepth" : "unconfirmedRank")}
              </td>
              <td>
                <ExternalUrl value={url} />
              </td>
            </tr>
          ))}
        </CompetitiveTable>
      )}
    </div>
  );
}
