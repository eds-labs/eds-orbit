"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Loading,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { post, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import {
  advancedPath,
  geoPath,
  seoEntitlementsPath,
  type GeoPrompt,
  type AdvancedCapability,
  type AdvancedPage,
  type AdvancedQuote,
  type AdvancedRequest,
  type AdvancedRun,
  type SeoEntitlements,
} from "./advanced-api";
import { advancedText, advancedViews } from "./advanced-labels";
import { competitiveQuery } from "./competitive-api";
import {
  CompetitiveNotice,
  CompetitiveTable,
  CompetitiveValues,
  preciseDate,
  QuoteSummary,
  useCompetitiveRun,
} from "./competitive-ui";
import {
  dateLabel,
  keywordFailure,
  KeywordIntelWorkspace,
  KeywordPager,
  KeywordResourceState,
  numberLabel,
  providerLabel,
  usdLabel,
  useKeywordMutation,
} from "./keyword-ui";
import { StrategySelect } from "./strategy-ui";
import { SeoRequestError, type SelectedWebsite } from "./workspace";
import styles from "./seo.module.css";
import advanced from "./competitive.module.css";

export function useSeoEntitlements() {
  const { project } = useWorkspace();
  const path = seoEntitlementsPath(project.id);
  const state = useResource<SeoEntitlements>(path);
  return {
    path,
    state,
    license: state.path === path && !state.error ? state.data : null,
  };
}

export function AdvancedWebsiteWorkspace({
  view,
  children,
}: {
  view: "backlinks" | "geo" | "insights";
  children: (
    selected: SelectedWebsite & { license: SeoEntitlements },
  ) => ReactNode;
}) {
  const { locale } = useWorkspace();
  const { hrefOf } = useShell();
  const c = advancedText(locale);
  const { state, path, license } = useSeoEntitlements();

  return (
    <KeywordIntelWorkspace
      title={advancedViews[view][locale]}
      description={c(`${view}Description`)}
    >
      {(selection) => (
        <>
          <KeywordResourceState state={state} path={path} />
          {license && !license.advanced && (
            <Alert>
              <p>{c("planRequired")}</p>
              <AppLink className="text-link" href={hrefOf("seo-licensing")}>
                {c("openPlan")}
              </AppLink>
            </Alert>
          )}
          {license?.advanced && children({ ...selection, license })}
        </>
      )}
    </KeywordIntelWorkspace>
  );
}

export function AdvancedQuoteActions<I extends object>({
  base,
  request,
  onRun,
  disabled = false,
}: {
  base: string;
  request: AdvancedRequest<I> | null;
  onRun: (id: string) => void;
  disabled?: boolean;
}) {
  const { locale } = useWorkspace();
  const c = advancedText(locale);
  const estimate = useKeywordMutation();
  const execute = useKeywordMutation();
  const key = JSON.stringify(request);
  const [quoted, setQuoted] = useState<{
    key: string;
    request: AdvancedRequest<I>;
    quote: AdvancedQuote;
    idempotencyKey: string;
  } | null>(null);
  const selected = quoted?.key === key ? quoted : null;
  const busy = estimate.pending || execute.pending;

  async function checkPrice() {
    if (!request) return;
    setQuoted(null);
    const response = await estimate.run(() =>
      post<AdvancedQuote>(`${base}/estimate`, request),
    );
    if (response)
      setQuoted({
        key,
        request,
        quote: response.value,
        idempotencyKey: crypto.randomUUID(),
      });
  }

  async function start() {
    if (!selected) return;
    const response = await execute.run(() =>
      post<Pick<AdvancedRun, "id" | "status">>(`${base}/research`, {
        ...selected.request,
        approvedEstimateMicros: selected.quote.estimatedCostMicros,
        quoteBinding: selected.quote.quoteBinding,
        idempotencyKey: selected.idempotencyKey,
      }),
    );
    if (response) {
      setQuoted(null);
      onRun(response.value.id);
    }
  }

  return (
    <div className={advanced.stack}>
      <div className={styles.actions}>
        <Button
          type="button"
          variant="outline"
          disabled={!request || disabled || busy}
          onClick={() => void checkPrice()}
        >
          {estimate.pending ? c("loading") : c("checkPrice")}
        </Button>
      </div>
      {selected && (
        <>
          <QuoteSummary quote={selected.quote} notice={c("approvalNote")} />
          <QuoteScope quote={selected.quote} />
          <div className={styles.actions}>
            <Button
              type="button"
              disabled={disabled || busy}
              onClick={() => void start()}
            >
              {execute.pending ? c("loading") : c("approveRun")}
            </Button>
          </div>
        </>
      )}
      <CompetitiveNotice error={execute.error ?? estimate.error} />
    </div>
  );
}

function QuoteScope({ quote }: { quote: AdvancedQuote }) {
  const { locale } = useWorkspace();
  const c = advancedText(locale);
  const review = quote.review;
  const period = review?.period as
    { from?: string; to?: string } | null | undefined;
  const fields: [string, string][] = [];
  if (typeof review?.target === "string")
    fields.push([c("target"), review.target]);
  if (typeof review?.question === "string")
    fields.push([c("question"), review.question]);
  if (
    typeof review?.country === "string" &&
    typeof review?.language === "string"
  )
    fields.push([
      `${c("country")} / ${c("language")}`,
      `${review.country} · ${review.language}`,
    ]);
  if (period?.from && period.to)
    fields.push([
      c("days"),
      `${dateLabel(locale, period.from)} – ${dateLabel(locale, period.to)}`,
    ]);
  if (typeof review?.limit === "number")
    fields.push([c("limitResults"), numberLabel(locale, review.limit)]);
  if (quote.pricingVersion)
    fields.push([c("providerVersion"), quote.pricingVersion]);
  return fields.length ? <CompetitiveValues values={fields} /> : null;
}

export function AdvancedRunBadge({
  status,
}: {
  status: AdvancedRun["status"];
}) {
  const { locale } = useWorkspace();
  return (
    <Badge
      tone={
        status === "succeeded"
          ? "success"
          : status === "failed"
            ? "danger"
            : "neutral"
      }
    >
      {advancedText(locale)(status)}
    </Badge>
  );
}

export function AdvancedRunPanel<T>({
  base,
  id,
  onTerminal,
  children,
}: {
  base: string;
  id: string;
  onTerminal: () => void;
  children: (result: T, run: AdvancedRun<T>) => ReactNode;
}) {
  const { locale } = useWorkspace();
  const c = advancedText(locale);
  const path = `${base}/research/${encodeURIComponent(id)}`;
  const state = useCompetitiveRun<AdvancedRun<T>>(path, onTerminal);
  const run = state.run;
  if (state.error)
    return <SeoRequestError error={state.error} retry={state.refresh} />;
  if (!run) return <Loading label={c("loading")} />;
  return (
    <>
      <section className={`card ${advanced.panel}`} aria-label={c("request")}>
        <div className={advanced.row}>
          <h2>{c("request")}</h2>
          <AdvancedRunBadge status={run.status} />
        </div>
        <CompetitiveValues
          values={[
            [c("source"), run.provider && providerLabel(run.provider)],
            [c("observedAt"), preciseDate(locale, run.observedAt)],
            ...(run.actualCostMicros != null
              ? [
                  [c("cost"), usdLabel(locale, run.actualCostMicros)] as [
                    string,
                    string,
                  ],
                ]
              : []),
          ]}
        />
        {run.errorCode && (
          <Alert kind="error">{keywordFailure(run.errorCode, locale)}</Alert>
        )}
        {run.status === "succeeded" && !run.result && (
          <p>{c("resultMissing")}</p>
        )}
      </section>
      {run.status === "succeeded" && run.result && children(run.result, run)}
    </>
  );
}

export function AdvancedSavedRuns<T>({
  websiteId,
  capability,
  selected,
  onSelect,
  revision,
  describe,
  listPath,
}: {
  websiteId: string;
  capability: AdvancedCapability;
  selected: string | null;
  onSelect: (id: string) => void;
  revision: number;
  describe?: (item: AdvancedRun<T>) => string | null;
  listPath?: string;
}) {
  const { project, locale } = useWorkspace();
  const c = advancedText(locale);
  const [offset, setOffset] = useState(0);
  const limit = 10;
  const path = competitiveQuery(
    listPath ?? advancedPath(project.id, websiteId, "/research"),
    {
      ...(listPath ? {} : { capability }),
      limit,
      offset,
    },
  );
  const state = useResource<AdvancedPage<AdvancedRun<T>>>(path);
  const data = state.path === path && !state.error ? state.data : null;
  const refresh = state.refresh;
  const initialRevision = useRef(revision);
  useEffect(() => {
    if (initialRevision.current === revision) return;
    initialRevision.current = revision;
    refresh();
  }, [refresh, revision]);
  return (
    <section
      className={`card ${advanced.panel}`}
      aria-label={c("savedMeasurements")}
    >
      <div className={advanced.row}>
        <h2>{c("savedMeasurements")}</h2>
        <Button type="button" variant="outline" size="sm" onClick={refresh}>
          {c("refresh")}
        </Button>
      </div>
      <KeywordResourceState state={state} path={path} />
      {data && !data.items.length && <Empty title={c("noMeasurements")} />}
      {!!data?.items.length && (
        <>
          <CompetitiveTable
            title={c("savedMeasurements")}
            headers={[c("request"), c("observedAt"), c("source")]}
          >
            {data.items.map((row) => (
              <tr key={row.id}>
                <th scope="row">
                  <Button
                    type="button"
                    variant={selected === row.id ? "default" : "outline"}
                    size="sm"
                    onClick={() => onSelect(row.id)}
                  >
                    {describe?.(row) ?? c("request")} ·{" "}
                    {preciseDate(locale, row.createdAt ?? row.observedAt)}
                  </Button>
                </th>
                <td>{preciseDate(locale, row.observedAt)}</td>
                <td>
                  <AdvancedRunBadge status={row.status} />
                  {row.provider && (
                    <p className={advanced.muted}>
                      {providerLabel(row.provider)}
                    </p>
                  )}
                </td>
              </tr>
            ))}
          </CompetitiveTable>
          <KeywordPager
            offset={offset}
            limit={limit}
            total={data.total}
            onOffset={setOffset}
          />
        </>
      )}
    </section>
  );
}

export function AdvancedPromptChoice({ websiteId }: { websiteId: string }) {
  const { project, locale } = useWorkspace();
  const c = advancedText(locale);
  const path = competitiveQuery(geoPath(project.id, websiteId, "/prompts"), {
    limit: 50,
  });
  const resource = useResource<AdvancedPage<GeoPrompt>>(path);
  const items =
    resource.path === path && !resource.error
      ? (resource.data?.items ?? [])
      : [];
  return (
    <>
      <StrategySelect label={c("question")} name="geoPromptId" required>
        <option value="">{c("chooseQuestion")}</option>
        {items.map(({ id, question, groupName }) => (
          <option key={id} value={id}>
            {groupName} · {question}
          </option>
        ))}
      </StrategySelect>
      <KeywordResourceState state={resource} path={path} />
    </>
  );
}
