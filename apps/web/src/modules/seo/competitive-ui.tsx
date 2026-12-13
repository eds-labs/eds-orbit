"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Loading,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { api, post, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import {
  competitiveQuery,
  type CompetitiveQuote,
  type CompetitiveRun,
  type PageOf,
  type ResearchInput,
} from "./competitive-api";
import { competitiveText } from "./competitive-labels";
import {
  keywordFailure,
  KeywordPager,
  KeywordResourceState,
  providerLabel,
  uiLocale,
  usdLabel,
  useKeywordMutation,
} from "./keyword-ui";
import { SeoRequestError } from "./workspace";
import styles from "./competitive.module.css";
import seo from "./seo.module.css";

export function CompetitiveValues({
  values,
}: {
  values: [string, ReactNode][];
}) {
  return (
    <dl className={styles.values}>
      {values.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

export function CompetitiveTable({
  title,
  headers,
  children,
}: {
  title: string;
  headers: string[];
  children: ReactNode;
}) {
  return (
    <div role="region" aria-label={title} tabIndex={0} className={styles.table}>
      <table>
        <thead>
          <tr>
            {headers.map((header) => (
              <th key={header} scope="col">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function ExternalUrl({
  value,
  label,
}: {
  value?: string | null;
  label?: string;
}) {
  if (!value) return "—";
  try {
    const target = new URL(value);
    if (
      !["http:", "https:"].includes(target.protocol) ||
      target.username ||
      target.password
    )
      return value;
    return (
      <a
        className="text-link"
        href={target.href}
        target="_blank"
        rel="noopener noreferrer"
      >
        {label ?? value}
      </a>
    );
  } catch {
    return value;
  }
}

export function SourceFeatures({
  items,
}: {
  items: (string | { type: string })[];
}) {
  if (!items.length) return "—";
  const types = [
    ...new Set(
      items.map((item) => (typeof item === "string" ? item : item.type)),
    ),
  ];
  return (
    <ul className={styles.features}>
      {types.map((type) => (
        <li key={type}>
          <Badge>{type.replace(/_/g, " ")}</Badge>
        </li>
      ))}
    </ul>
  );
}

export function preciseDate(locale: "de" | "en", value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : new Intl.DateTimeFormat(uiLocale(locale), {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "UTC",
      }).format(date) + " UTC";
}

export function CompetitiveNotice({
  error,
  complete,
  success,
}: {
  error?: string | null;
  complete?: boolean;
  success?: string;
}) {
  const { locale } = useWorkspace();
  return error ? (
    <Alert kind="error">{error}</Alert>
  ) : complete ? (
    <p role="status">{success ?? competitiveText(locale)("saved")}</p>
  ) : null;
}

type ApprovedResearch = {
  queryId: string;
  input: ResearchInput;
  quote: CompetitiveQuote;
  idempotencyKey: string;
};

export function PaidResearch({
  base,
  input,
  onRun,
  disabled,
}: {
  base: string;
  input: ResearchInput | null;
  onRun: (id: string) => void;
  disabled?: boolean;
}) {
  const { locale } = useWorkspace();
  const t = competitiveText(locale);
  const [approval, setApproval] = useState<ApprovedResearch | null>(null);
  const estimate = useKeywordMutation();
  const execute = useKeywordMutation();
  const queryId = JSON.stringify(input);
  const active = approval?.queryId === queryId ? approval : null;
  return (
    <div className={styles.stack}>
      <div className={seo.actions}>
        <Button
          type="button"
          variant="outline"
          disabled={!input || disabled || estimate.pending || execute.pending}
          onClick={async () => {
            if (!input) return;
            setApproval(null);
            const response = await estimate.run(() =>
              post<CompetitiveQuote>(`${base}/research/estimate`, input),
            );
            if (response)
              setApproval({
                input,
                queryId,
                quote: response.value,
                idempotencyKey: crypto.randomUUID(),
              });
          }}
        >
          {estimate.pending ? t("loading") : t("quote")}
        </Button>
        {active && (
          <Button
            type="button"
            disabled={disabled || estimate.pending || execute.pending}
            onClick={async () => {
              const response = await execute.run(() =>
                post<CompetitiveRun>(`${base}/research`, {
                  ...active.input,
                  approvedEstimateMicros: active.quote.estimatedCostMicros,
                  quoteBinding: active.quote.quoteBinding,
                  idempotencyKey: active.idempotencyKey,
                }),
              );
              if (response) {
                setApproval(null);
                onRun(response.value.id);
              }
            }}
          >
            {execute.pending ? t("loading") : t("confirmRun")}
          </Button>
        )}
      </div>
      {active && (
        <QuoteSummary quote={active.quote} notice={t("externalProvider")} />
      )}
      <CompetitiveNotice error={execute.error ?? estimate.error} />
    </div>
  );
}

export function QuoteSummary({
  quote,
  notice,
}: {
  quote: CompetitiveQuote;
  notice: string;
}) {
  const { locale } = useWorkspace();
  const { hrefOf } = useShell();
  const t = competitiveText(locale);
  return (
    <Alert>
      <p>
        <strong>
          {t("estimate")} {usdLabel(locale, quote.estimatedCostMicros)}
        </strong>{" "}
        · {providerLabel(quote.provider)}
      </p>
      <p>{notice}</p>
      <AppLink className="text-link" href={hrefOf("seo-keyword-costs")}>
        {t("budgetSettings")}
      </AppLink>
    </Alert>
  );
}

export function useCompetitiveRun<
  T extends { status: string } = CompetitiveRun,
>(path: string | null, onTerminal?: () => void) {
  const [receipt, setReceipt] = useState<{
    path: string;
    run: T;
  } | null>(null);
  const [fault, setFault] = useState<{ path: string; error: Error } | null>(
    null,
  );
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (!path) return;
    const endpoint = path;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const run = await api<T>(endpoint, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setReceipt({ path: endpoint, run });
        setFault(null);
        if (run.status === "queued" || run.status === "running")
          timer = setTimeout(read, 2_000);
        else onTerminal?.();
      } catch (caught) {
        if (!controller.signal.aborted)
          setFault({
            path: endpoint,
            error:
              caught instanceof Error
                ? caught
                : new Error("Status unavailable"),
          });
      }
    }
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [path, reload, onTerminal]);
  return {
    run: receipt?.path === path ? receipt.run : null,
    error: fault?.path === path ? fault.error : null,
    refresh: () => setReload((count) => count + 1),
  };
}

export function CompetitiveRunPanel({
  base,
  id,
  onTerminal,
  children,
}: {
  base: string;
  id: string;
  onTerminal?: () => void;
  children?: (run: CompetitiveRun) => ReactNode;
}) {
  const { locale } = useWorkspace();
  const t = competitiveText(locale);
  const state = useCompetitiveRun(
    `${base}/research/${encodeURIComponent(id)}`,
    onTerminal,
  );
  const run = state.run;
  if (state.error)
    return <SeoRequestError error={state.error} retry={state.refresh} />;
  if (!run) return <Loading label={t("loading")} />;
  return (
    <section className={`card ${styles.panel}`} aria-label={t("runStatus")}>
      <div className={styles.row}>
        <h2>{t("runStatus")}</h2>
        <Badge
          tone={
            run.status === "succeeded"
              ? "success"
              : run.status === "failed"
                ? "danger"
                : "neutral"
          }
        >
          {t(run.status)}
        </Badge>
      </div>
      {run.provider && (
        <CompetitiveValues
          values={[
            [t("provider"), providerLabel(run.provider)],
            [t("observedAt"), preciseDate(locale, run.observedAt)],
            [t("settled"), usdLabel(locale, run.actualCostMicros)],
          ]}
        />
      )}
      {run.errorCode && (
        <Alert kind="error">{keywordFailure(run.errorCode, locale)}</Alert>
      )}
      {run.status === "succeeded" && children?.(run)}
    </section>
  );
}

export function CompetitiveSavedRuns({
  base,
  capability,
  selected,
  onSelect,
}: {
  base: string;
  capability: ResearchInput["capability"];
  selected?: string | null;
  onSelect: (id: string) => void;
}) {
  const { locale } = useWorkspace();
  const t = competitiveText(locale);
  const [offset, setOffset] = useState(0);
  const limit = 10;
  const path = competitiveQuery(`${base}/research`, {
    capability,
    offset,
    limit,
  });
  const resource = useResource<PageOf<CompetitiveRun>>(path);
  const data = resource.path === path ? resource.data : null;
  return (
    <details className={`card ${seo.notes}`}>
      <summary>{t("savedRuns")}</summary>
      <div className={styles.stack}>
        <div className={seo.actions}>
          <Button
            size="sm"
            variant="outline"
            type="button"
            onClick={resource.refresh}
          >
            {t("refreshed")}
          </Button>
        </div>
        <KeywordResourceState state={resource} path={path} />
        {data && !data.items.length && <Empty title={t("noRuns")} />}
        {!!data?.items.length && (
          <ul className={seo.list}>
            {data.items.map((row) => (
              <li key={row.id} className={seo.row}>
                <span>
                  {preciseDate(locale, row.createdAt)} ·{" "}
                  {row.provider ? providerLabel(row.provider) : "—"}
                </span>
                <Badge>{t(row.status)}</Badge>
                <Button
                  type="button"
                  size="sm"
                  variant={row.id === selected ? "default" : "outline"}
                  onClick={() => onSelect(row.id)}
                >
                  {t("details")}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {data && (
          <KeywordPager
            offset={offset}
            limit={limit}
            total={data.total}
            onOffset={setOffset}
          />
        )}
      </div>
    </details>
  );
}
