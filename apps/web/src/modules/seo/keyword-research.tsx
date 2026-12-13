"use client";

import { useEffect, useId, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Field,
  FieldLabel,
  Input,
  Loading,
  Textarea,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { api, post, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import {
  keywordIntelligencePath,
  keywordStages,
  researchCapabilities,
  type KeywordProvider,
  type KeywordStage,
  type ResearchCapability,
  type ResearchEstimate,
  type ResearchInput,
  type ResearchResult,
  type ResearchStatus,
} from "./keyword-api";
import { keywordText, keywordViews } from "./keyword-labels";
import {
  dateLabel,
  keywordFailure,
  keywordIntentLabel,
  KeywordIntelWorkspace,
  KeywordMarketFields,
  KeywordMonthlyHistory,
  numberLabel,
  providerLabel,
  usdLabel,
  useKeywordMutation,
} from "./keyword-ui";
import { SeoRequestError, type SelectedWebsite } from "./workspace";
import styles from "./seo.module.css";
import intel from "./keyword.module.css";

type SourceType = ResearchInput["source"]["type"];
const sourceLabel = {
  keywords: "keywordsSource",
  domain: "domainSource",
  url: "urlSource",
  searchConsole: "searchConsoleSource",
} as const;
const isActive = (status: ResearchStatus) =>
  status === "queued" || status === "running";

export function SeoKeywordResearchPage() {
  const { locale } = useWorkspace();
  const t = keywordText(locale);
  return (
    <KeywordIntelWorkspace
      title={keywordViews.research[locale]}
      description={t("researchDescription")}
    >
      {(selection) => <KeywordResearch {...selection} />}
    </KeywordIntelWorkspace>
  );
}

function KeywordResearch({ website, canManage }: SelectedWebsite) {
  const { project, locale } = useWorkspace();
  const { hrefOf } = useShell();
  const t = keywordText(locale);
  const id = useId();
  const path = keywordIntelligencePath(project.id, website.id, "/research");
  const providerPath = canManage
    ? keywordIntelligencePath(project.id, website.id, "/providers")
    : null;
  const providers = useResource<{ items: KeywordProvider[] }>(providerPath);
  const provider =
    providers.path === providerPath
      ? providers.data?.items.find(({ id }) => id === "dataforseo")
      : undefined;
  const markets = provider?.markets;
  const [form, setForm] = useState({
    source: "keywords" as SourceType,
    capability: "keywordResearch" as ResearchCapability,
    keywords: "",
    domain: new URL(website.url).hostname,
    url: website.url,
    country: locale === "de" ? "DE" : "GB",
    language: locale as string,
    limit: 30,
  });
  const selectedMarket =
    markets?.find(({ country }) => country === form.country) ?? markets?.[0];
  const selectedLanguages = selectedMarket?.languages.map((language) =>
    language.toLowerCase(),
  );
  const selectedLanguage = selectedLanguages?.includes(form.language)
    ? form.language
    : (selectedLanguages?.[0] ?? form.language);
  const [quote, setQuote] = useState<{
    input: ResearchInput;
    estimate: ResearchEstimate;
    idempotencyKey: string;
  } | null>(null);
  const [run, setRun] = useState<{
    id: string | null;
    status: ResearchStatus;
  } | null>(null);
  const [result, setResult] = useState<ResearchResult | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [pollError, setPollError] = useState<Error | null>(null);
  const [pollRetry, setPollRetry] = useState(0);
  const estimateMutation = useKeywordMutation();
  const startMutation = useKeywordMutation();
  const isLocal = form.source === "searchConsole";
  const providerUnavailable =
    !isLocal && Boolean(provider && (!provider.enabled || !provider.connected));
  const runId = run?.id;
  const needsResult = Boolean(runId && !result);
  const pending =
    estimateMutation.pending || startMutation.pending || needsResult;

  useEffect(() => {
    if (!runId || !needsResult) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const updated = await api<ResearchResult>(
          `${path}/${encodeURIComponent(runId!)}`,
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        setPollError(null);
        setRun(updated);
        if (!isActive(updated.status)) setResult(updated);
        else timer = setTimeout(read, 2_000);
      } catch (error) {
        if (!controller.signal.aborted)
          setPollError(
            error instanceof Error
              ? error
              : new Error("Research status unavailable"),
          );
      }
    }
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [path, runId, needsResult, pollRetry]);

  function update<T extends keyof typeof form>(
    key: T,
    value: (typeof form)[T],
  ) {
    setForm((current) => ({ ...current, [key]: value }));
    setQuote(null);
    setInvalid(false);
  }

  function buildRequest(): ResearchInput {
    const source =
      form.source === "keywords"
        ? {
            type: form.source,
            keywords: Array.from(
              new Set(
                form.keywords
                  .split(/\r?\n/)
                  .map((seed) => seed.trim())
                  .filter(Boolean),
              ),
            ),
          }
        : form.source === "domain"
          ? { type: form.source, domain: form.domain.trim() }
          : form.source === "url"
            ? { type: form.source, url: form.url.trim() }
            : { type: form.source };
    return {
      source,
      country: isLocal
        ? form.country
        : (selectedMarket?.country ?? form.country),
      language: isLocal ? form.language : selectedLanguage,
      capability:
        form.source === "keywords" ? form.capability : "keywordResearch",
      limit: form.limit,
    };
  }

  async function begin(
    input: ResearchInput,
    approvedEstimateMicros: number,
    idempotencyKey: string,
    quoteBinding?: string | null,
  ) {
    const response = await startMutation.run(() =>
      post<ResearchResult | { id: string; status: ResearchStatus }>(path, {
        ...input,
        approvedEstimateMicros,
        idempotencyKey,
        quoteBinding,
      }),
    );
    if (!response) return;
    setPollError(null);
    setRun(response.value);
    setResult("items" in response.value ? response.value : null);
    setQuote(null);
  }

  async function estimate() {
    if (providerUnavailable) return;
    const input = buildRequest();
    setQuote(null);
    const invalidSeeds =
      input.source.type === "keywords" &&
      (input.source.keywords.length < 1 ||
        input.source.keywords.length > 20 ||
        input.source.keywords.some((seed) => seed.length > 160));
    const validPaidUrl =
      input.source.type !== "url" ||
      (() => {
        try {
          const url = new URL(input.source.url);
          return (
            url.protocol === "https:" &&
            !url.search &&
            !url.hash &&
            !url.username &&
            !url.password
          );
        } catch {
          return false;
        }
      })();
    if (invalidSeeds || !validPaidUrl) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    if (isLocal) {
      await begin(input, 0, crypto.randomUUID());
      return;
    }
    const response = await estimateMutation.run(() =>
      post<ResearchEstimate>(`${path}/estimate`, input),
    );
    if (response)
      setQuote({
        input,
        estimate: response.value,
        idempotencyKey: crypto.randomUUID(),
      });
  }

  return (
    <>
      {!canManage ? (
        <Alert>{t("ownerResearch")}</Alert>
      ) : (
        <form
          className={`card ${styles.form}`}
          onSubmit={(event) => {
            event.preventDefault();
            void estimate();
          }}
        >
          <div className={styles.fields}>
            <Field>
              <FieldLabel htmlFor={`${id}-source`}>
                {t("sourceType")}
              </FieldLabel>
              <select
                id={`${id}-source`}
                className="input"
                value={form.source}
                disabled={pending}
                onChange={(event) =>
                  update("source", event.currentTarget.value as SourceType)
                }
              >
                {Object.entries(sourceLabel).map(([source, label]) => (
                  <option key={source} value={source}>
                    {t(label)}
                  </option>
                ))}
              </select>
            </Field>
            {form.source === "keywords" && (
              <Field>
                <FieldLabel htmlFor={`${id}-capability`}>
                  {t("capability")}
                </FieldLabel>
                <select
                  id={`${id}-capability`}
                  className="input"
                  value={form.capability}
                  disabled={pending}
                  onChange={(event) =>
                    update(
                      "capability",
                      event.currentTarget.value as ResearchCapability,
                    )
                  }
                >
                  {researchCapabilities.map((capability) => (
                    <option key={capability} value={capability}>
                      {t(capability)}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {!isLocal &&
              (markets?.length ? (
                <>
                  <Field>
                    <FieldLabel htmlFor={`${id}-country`}>
                      {t("country")}
                    </FieldLabel>
                    <select
                      id={`${id}-country`}
                      className="input"
                      value={selectedMarket?.country ?? form.country}
                      disabled={pending}
                      onChange={(event) => {
                        const country = event.currentTarget.value;
                        const languages =
                          markets.find((row) => row.country === country)
                            ?.languages ?? [];
                        setForm((before) => ({
                          ...before,
                          country,
                          language:
                            languages.find(
                              (language) =>
                                language.toLowerCase() === before.language,
                            ) ??
                            languages[0]?.toLowerCase() ??
                            "",
                        }));
                        setQuote(null);
                      }}
                    >
                      {markets.map(({ country }) => (
                        <option value={country} key={country}>
                          {country}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={`${id}-language`}>
                      {t("language")}
                    </FieldLabel>
                    <select
                      id={`${id}-language`}
                      className="input"
                      value={selectedLanguage}
                      disabled={pending}
                      onChange={(event) =>
                        update("language", event.currentTarget.value)
                      }
                    >
                      {selectedLanguages?.map((language) => (
                        <option value={language} key={language}>
                          {language}
                        </option>
                      ))}
                    </select>
                  </Field>
                </>
              ) : (
                <KeywordMarketFields
                  country={form.country}
                  language={form.language}
                  disabled={pending}
                  onCountry={(value) => update("country", value)}
                  onLanguage={(value) => update("language", value)}
                />
              ))}
            <Field>
              <FieldLabel htmlFor={`${id}-limit`}>{t("limit")}</FieldLabel>
              <Input
                id={`${id}-limit`}
                type="number"
                min={1}
                max={100}
                step={1}
                required
                value={Number.isNaN(form.limit) ? "" : form.limit}
                disabled={pending}
                onChange={(event) =>
                  update("limit", event.currentTarget.valueAsNumber)
                }
              />
            </Field>
          </div>
          {form.source === "keywords" && (
            <Field>
              <FieldLabel htmlFor={`${id}-keywords`}>
                {t("seedKeywords")}
              </FieldLabel>
              <Textarea
                id={`${id}-keywords`}
                rows={4}
                maxLength={8_000}
                value={form.keywords}
                required
                disabled={pending}
                onChange={(event) =>
                  update("keywords", event.currentTarget.value)
                }
              />
              <span className={intel.help}>{t("supportedSeeds")}</span>
            </Field>
          )}
          {form.source === "domain" && (
            <Field>
              <FieldLabel htmlFor={`${id}-domain`}>{t("domain")}</FieldLabel>
              <Input
                id={`${id}-domain`}
                maxLength={253}
                value={form.domain}
                required
                disabled={pending}
                onChange={(event) =>
                  update("domain", event.currentTarget.value)
                }
              />
            </Field>
          )}
          {form.source === "url" && (
            <Field>
              <FieldLabel htmlFor={`${id}-url`}>{t("url")}</FieldLabel>
              <Input
                id={`${id}-url`}
                type="url"
                maxLength={2_048}
                value={form.url}
                required
                disabled={pending}
                onChange={(event) => update("url", event.currentTarget.value)}
              />
            </Field>
          )}
          {isLocal && <Alert>{t("searchConsoleHint")}</Alert>}
          {providerUnavailable && (
            <Alert>
              <p>{t("providerDisabled")}</p>
              <Button asChild size="sm" variant="outline">
                <AppLink
                  href={`${hrefOf("seo-keyword-providers")}?${new URLSearchParams({ website: website.id })}`}
                >
                  {keywordViews.providers[locale]}
                </AppLink>
              </Button>
            </Alert>
          )}
          <div className={styles.actions}>
            <Button type="submit" disabled={pending || providerUnavailable}>
              {t(isLocal ? "readExisting" : "estimate")}
            </Button>
          </div>
          {quote && (
            <div className={intel.quote} aria-live="polite">
              <strong>
                {t("estimatedCost")}:{" "}
                {usdLabel(locale, quote.estimate.estimatedCostMicros)}
              </strong>
              <span>{providerLabel(quote.estimate.provider)}</span>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() =>
                  void begin(
                    quote.input,
                    quote.estimate.estimatedCostMicros,
                    quote.idempotencyKey,
                    quote.estimate.quoteBinding,
                  )
                }
              >
                {t("runResearch")}
              </Button>
            </div>
          )}
          {invalid && <Alert kind="error">{t("invalid")}</Alert>}
          {(startMutation.error || estimateMutation.error) && (
            <Alert kind="error">
              {startMutation.error ?? estimateMutation.error}
            </Alert>
          )}
        </form>
      )}
      {run && (
        <section
          className={`card ${styles.form}`}
          aria-label={keywordViews.research[locale]}
        >
          <div role="status">
            <Badge>{t(run.status)}</Badge>
          </div>
          {needsResult && !pollError && <Loading label={t("loading")} />}
          {pollError && (
            <SeoRequestError
              error={pollError}
              retry={() => setPollRetry((value) => value + 1)}
            />
          )}
          {result && result.status === "succeeded" && (
            <ResearchItems
              key={result.id || result.observedAt}
              result={result}
              path={path}
              canAdopt={canManage && result.adoptable && Boolean(result.id)}
            />
          )}
          {result?.status === "succeeded" &&
            result.errorCode === "SEO_KEYWORD_PRICE_DRIFT" && (
              <Alert kind="warning">{t("providerPriceChanged")}</Alert>
            )}
          {result &&
            (result.status === "failed" || result.status === "uncertain") && (
              <Alert kind={result.status === "failed" ? "error" : "warning"}>
                {keywordFailure(result.errorCode, locale)}
              </Alert>
            )}
        </section>
      )}
    </>
  );
}

function ResearchItems({
  result,
  path,
  canAdopt,
}: {
  result: ResearchResult;
  path: string;
  canAdopt: boolean;
}) {
  const { locale } = useWorkspace();
  const t = keywordText(locale);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [stage, setStage] = useState<KeywordStage>("selected");
  const [expanded, setExpanded] = useState<string | null>(null);
  const adopt = useKeywordMutation();

  if (!result.items.length) return <Empty title={t("noResults")} />;
  const local = result.provider === "google-search-console";
  const period = /^(\d{4}-\d{2}-\d{2}):(\d{4}-\d{2}-\d{2})$/.exec(
    result.searchedPeriod ?? "",
  );

  function toggle(keyword: string) {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(keyword)) next.delete(keyword);
      else next.add(keyword);
      return next;
    });
  }

  return (
    <>
      <dl className={styles.details}>
        <div>
          <dt>{t("source")}</dt>
          <dd>{providerLabel(result.provider)}</dd>
        </div>
        {local ? (
          <div>
            <dt>{t("coverage")}</dt>
            <dd>{t("sitewide")}</dd>
          </div>
        ) : (
          <>
            <div>
              <dt>{t("country")}</dt>
              <dd>{result.country}</dd>
            </div>
            <div>
              <dt>{t("language")}</dt>
              <dd>{result.language}</dd>
            </div>
          </>
        )}
        <div>
          <dt>{t("observedAt")}</dt>
          <dd>{dateLabel(locale, result.observedAt)}</dd>
        </div>
        {period && (
          <div>
            <dt>{t("searchedPeriod")}</dt>
            <dd>
              {dateLabel(locale, period[1])} – {dateLabel(locale, period[2])}
            </dd>
          </div>
        )}
      </dl>
      <div
        className={styles.table}
        role="region"
        tabIndex={0}
        aria-label={keywordViews.research[locale]}
      >
        <table className="table-plain-head">
          <thead>
            <tr>
              {canAdopt && <th scope="col">{t("select")}</th>}
              <th scope="col">{t("keyword")}</th>
              {(local
                ? (["clicks", "impressions", "averagePosition"] as const)
                : ([
                    "searchVolume",
                    "cpcUsd",
                    "adsCompetition",
                    "organicDifficulty",
                    "intent",
                    "sourceUpdatedAt",
                  ] as const)
              ).map((key) => (
                <th scope="col" key={key}>
                  {t(key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.items.map((row) => (
              <tr key={row.keyword}>
                {canAdopt && (
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`${t("select")} ${row.keyword}`}
                      checked={selected.has(row.keyword)}
                      disabled={adopt.pending}
                      onChange={() => toggle(row.keyword)}
                    />
                  </td>
                )}
                <th scope="row">
                  {row.monthlySearchVolumes?.length ? (
                    <button
                      type="button"
                      className="row-button"
                      onClick={() =>
                        setExpanded(
                          expanded === row.keyword ? null : row.keyword,
                        )
                      }
                      aria-expanded={expanded === row.keyword}
                    >
                      {row.keyword}
                    </button>
                  ) : (
                    row.keyword
                  )}
                </th>
                {local ? (
                  (["clicks", "impressions", "averagePosition"] as const).map(
                    (key) => (
                      <td key={key}>
                        {numberLabel(locale, row.searchConsole?.[key])}
                      </td>
                    ),
                  )
                ) : (
                  <>
                    {(
                      [
                        "searchVolume",
                        "cpcUsd",
                        "adsCompetition",
                        "organicDifficulty",
                      ] as const
                    ).map((key) => (
                      <td key={key}>{numberLabel(locale, row[key])}</td>
                    ))}
                    <td>{keywordIntentLabel(locale, row.intent)}</td>
                    <td>{dateLabel(locale, row.sourceUpdatedAt)}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {expanded && (
        <KeywordMonthlyHistory
          monthly={
            result.items.find((row) => row.keyword === expanded)
              ?.monthlySearchVolumes ?? []
          }
        />
      )}
      {canAdopt && (
        <div className={styles.actions}>
          <label className={intel.inlineField}>
            <span>{t("adoptStage")}</span>
            <select
              className="input"
              value={stage}
              disabled={adopt.pending}
              onChange={(event) =>
                setStage(event.currentTarget.value as KeywordStage)
              }
            >
              {keywordStages.map((stage) => (
                <option key={stage} value={stage}>
                  {t(stage)}
                </option>
              ))}
            </select>
          </label>
          <Button
            type="button"
            disabled={!selected.size || adopt.pending}
            onClick={async () => {
              const response = await adopt.run(() =>
                post(`${path}/${encodeURIComponent(result.id ?? "")}/adopt`, {
                  keywords: [...selected],
                  stage,
                }),
              );
              if (response) setSelected(new Set());
            }}
          >
            {t("adopt")}
          </Button>
        </div>
      )}
      {adopt.error && <Alert kind="error">{adopt.error}</Alert>}
      {adopt.succeeded && <Alert kind="success">{t("adopted")}</Alert>}
    </>
  );
}
