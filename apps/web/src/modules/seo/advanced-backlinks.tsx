"use client";

import { useCallback, useState } from "react";
import { Alert, Badge } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useResource } from "@/lib/api";
import {
  advancedPath,
  backlinkPath,
  backlinkModes,
  type AdvancedRequest,
  type BacklinkInput,
  type BacklinkMode,
  type BacklinkResult,
  type BacklinkState,
} from "./advanced-api";
import { advancedText } from "./advanced-labels";
import {
  AdvancedQuoteActions,
  AdvancedRunPanel,
  AdvancedSavedRuns,
  AdvancedWebsiteWorkspace,
} from "./advanced-ui";
import {
  competitivePath,
  competitiveQuery,
  type Competitor,
  type PageOf,
} from "./competitive-api";
import {
  CompetitiveTable,
  CompetitiveValues,
  ExternalUrl,
  preciseDate,
} from "./competitive-ui";
import {
  dateLabel,
  KeywordResourceState,
  numberLabel,
  providerLabel,
} from "./keyword-ui";
import { StrategyInput, StrategySelect } from "./strategy-ui";
import type { SelectedWebsite } from "./workspace";
import styles from "./seo.module.css";
import advanced from "./competitive.module.css";

export function SeoBacklinksPage() {
  return (
    <AdvancedWebsiteWorkspace view="backlinks">
      {(selected) => <BacklinkWorkspace {...selected} />}
    </AdvancedWebsiteWorkspace>
  );
}

function isWebsiteUrl(url: string, website: string) {
  try {
    const candidate = new URL(url);
    const scope = new URL(website);
    return (
      candidate.origin === scope.origin &&
      !candidate.username &&
      !candidate.password &&
      !candidate.search &&
      !candidate.hash &&
      ["http:", "https:"].includes(candidate.protocol) &&
      (candidate.pathname === scope.pathname ||
        candidate.pathname.startsWith(
          scope.pathname.endsWith("/") ? scope.pathname : scope.pathname + "/",
        ))
    );
  } catch {
    return false;
  }
}

function BacklinkWorkspace({ website, canManage }: SelectedWebsite) {
  const { project, locale } = useWorkspace();
  const c = advancedText(locale);
  const base = advancedPath(project.id, website.id);
  const competitorsPath = competitiveQuery(
    competitivePath(project.id, website.id, "/competitors"),
    { limit: 100, status: "active" },
  );
  const competitors = useResource<PageOf<Competitor>>(competitorsPath);
  const choices =
    competitors.path === competitorsPath && !competitors.error
      ? (competitors.data?.items ?? [])
      : [];
  const [mode, setMode] = useState<BacklinkMode>("links");
  const [competitorId, setCompetitorId] = useState("");
  const [page, setPage] = useState("");
  const [state, setState] = useState<BacklinkState>("all");
  const [days, setDays] = useState<30 | 90 | 180>(30);
  const [limit, setLimit] = useState(20);
  const [runId, setRunId] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const selectedCompetitor = choices.find(({ id }) => id === competitorId);
  const pageUrl =
    !competitorId && (mode === "links" || mode === "domains")
      ? page.trim()
      : "";
  const validPage = !pageUrl || isWebsiteUrl(pageUrl, website.url);
  const validLimit = Number.isSafeInteger(limit) && limit >= 1 && limit <= 100;
  const valid =
    canManage &&
    validLimit &&
    validPage &&
    (!competitorId || !!selectedCompetitor) &&
    (mode !== "gap" || !!selectedCompetitor);
  const request: AdvancedRequest<BacklinkInput> | null = valid
    ? {
        capability: "backlinkIntelligence",
        input: {
          mode,
          ...(selectedCompetitor
            ? { competitorId: selectedCompetitor.id }
            : {}),
          ...(pageUrl ? { page: pageUrl } : {}),
          ...(mode === "links" ? { state } : {}),
          ...(mode === "history" ? { days } : { limit }),
        },
      }
    : null;
  const onTerminal = useCallback(() => setRevision((value) => value + 1), []);

  return (
    <>
      {!canManage && <Alert>{c("permissionsRequired")}</Alert>}
      {canManage && (
        <section className={`card ${advanced.panel}`} aria-label={c("request")}>
          <h2>{c("request")}</h2>
          <div className={styles.fields}>
            <StrategySelect
              label={c("measurementType")}
              value={mode}
              onChange={(event) =>
                setMode(event.currentTarget.value as BacklinkMode)
              }
            >
              {backlinkModes.map((type) => (
                <option key={type} value={type}>
                  {c(type)}
                </option>
              ))}
            </StrategySelect>
            <StrategySelect
              label={c("competitor")}
              value={competitorId}
              onChange={(event) => setCompetitorId(event.currentTarget.value)}
            >
              <option value="">
                {mode === "gap" ? c("competitor") : c("ownWebsite")}
              </option>
              {choices.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name ?? item.domain} · {item.country}
                </option>
              ))}
            </StrategySelect>
            {!competitorId && (mode === "links" || mode === "domains") && (
              <StrategyInput
                type="url"
                label={c("targetPage")}
                value={page}
                maxLength={1024}
                onChange={(event) => setPage(event.currentTarget.value)}
              />
            )}
            {mode === "links" && (
              <StrategySelect
                label={c("linkState")}
                value={state}
                onChange={(event) =>
                  setState(event.currentTarget.value as BacklinkState)
                }
              >
                {(["all", "new", "lost"] as const).map((value) => (
                  <option key={value} value={value}>
                    {c(value)}
                  </option>
                ))}
              </StrategySelect>
            )}
            {mode === "history" ? (
              <StrategySelect
                label={c("days")}
                value={days}
                onChange={(event) =>
                  setDays(Number(event.currentTarget.value) as typeof days)
                }
              >
                {[30, 90, 180].map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </StrategySelect>
            ) : (
              <StrategyInput
                type="number"
                label={c("limitResults")}
                min={1}
                max={100}
                value={Number.isFinite(limit) ? limit : ""}
                onChange={(event) =>
                  setLimit(event.currentTarget.valueAsNumber)
                }
              />
            )}
          </div>
          <KeywordResourceState state={competitors} path={competitorsPath} />
          {!validPage && (
            <Alert kind="error">
              {locale === "de"
                ? "Gib eine vollständige URL dieser Website ein."
                : "Enter an absolute URL on this website."}
            </Alert>
          )}
          <AdvancedQuoteActions
            base={base}
            request={request}
            onRun={(id) => {
              setRunId(id);
              onTerminal();
            }}
          />
        </section>
      )}
      {runId && (
        <AdvancedRunPanel<BacklinkResult>
          base={base}
          id={runId}
          onTerminal={onTerminal}
        >
          {(result) =>
            result.kind === "backlinks" && <BacklinkEvidence result={result} />
          }
        </AdvancedRunPanel>
      )}
      <AdvancedSavedRuns<BacklinkResult>
        websiteId={website.id}
        capability="backlinkIntelligence"
        listPath={backlinkPath(project.id, website.id)}
        selected={runId}
        onSelect={setRunId}
        revision={revision}
        describe={(item) => (item.result?.mode ? c(item.result.mode) : null)}
      />
    </>
  );
}

function BacklinkEvidence({ result }: { result: BacklinkResult }) {
  const { locale } = useWorkspace();
  const c = advancedText(locale);

  return (
    <>
      <section className={`card ${advanced.panel}`} aria-label={c(result.mode)}>
        <div className={advanced.row}>
          <h2>{c(result.mode)}</h2>
          <Badge>{c(result.coverage)}</Badge>
        </div>
        <CompetitiveValues
          values={[
            [c("target"), result.target],
            [c("source"), providerLabel(result.source)],
            [c("observedAt"), preciseDate(locale, result.observedAt)],
            [c("returnedRows"), numberLabel(locale, result.returnedCount)],
            [c("sourceRows"), numberLabel(locale, result.totalCount)],
            ...(result.droppedCount
              ? [
                  [
                    c("droppedRows"),
                    numberLabel(locale, result.droppedCount),
                  ] as [string, string],
                ]
              : []),
            ...(result.period
              ? [
                  [
                    c("days"),
                    [
                      dateLabel(locale, result.period.from),
                      dateLabel(locale, result.period.to),
                    ].join(" – "),
                  ] as [string, string],
                ]
              : []),
          ]}
        />
        {result.links.length > 0 && (
          <CompetitiveTable
            title={c("links")}
            headers={[
              c("linkSource"),
              c("linkTarget"),
              c("anchor"),
              c("linkAttributes"),
              c("linkState"),
              c("firstSeen"),
              c("lastSeen"),
              c("statusCode"),
              c("providerRank"),
              c("providerDomainRank"),
              c("providerSpam"),
            ]}
          >
            {result.links.map((row, index) => (
              <tr key={`${row.sourceUrl}:${row.targetUrl}:${index}`}>
                <th scope="row">
                  <ExternalUrl value={row.sourceUrl} />
                  <p className={advanced.muted}>{row.sourceDomain}</p>
                </th>
                <td>
                  <ExternalUrl value={row.targetUrl} />
                </td>
                <td>{row.anchor || "—"}</td>
                <td>
                  {[
                    ...(row.doFollow == null
                      ? []
                      : [c(row.doFollow ? "follow" : "nofollow")]),
                    ...row.attributes,
                  ].join(" · ") || "—"}
                </td>
                <td>
                  {[
                    row.isNew ? c("new") : "",
                    row.isLost ? c("lost") : "",
                    row.isBroken ? c("broken") : "",
                  ]
                    .filter(Boolean)
                    .join(" · ") || "—"}
                </td>
                <td>{dateLabel(locale, row.firstSeen)}</td>
                <td>{dateLabel(locale, row.lastSeen)}</td>
                <td>{numberLabel(locale, row.targetStatus)}</td>
                <td>{numberLabel(locale, row.rank)}</td>
                <td>{numberLabel(locale, row.sourceDomainRank)}</td>
                <td>{numberLabel(locale, row.spamScore)}</td>
              </tr>
            ))}
          </CompetitiveTable>
        )}
        {result.domains.length > 0 && (
          <CompetitiveTable
            title={c("domains")}
            headers={[
              c("domain"),
              c("links"),
              c("providerRank"),
              c("providerSpam"),
            ]}
          >
            {result.domains.map((row) => (
              <tr key={row.domain}>
                <th scope="row">{row.domain}</th>
                <td>{numberLabel(locale, row.backlinks)}</td>
                <td>{numberLabel(locale, row.rank)}</td>
                <td>{numberLabel(locale, row.spamScore)}</td>
              </tr>
            ))}
          </CompetitiveTable>
        )}
        {result.history.length > 0 && (
          <CompetitiveTable
            title={c("history")}
            headers={[
              c("date"),
              c("links"),
              c("domains"),
              c("newLinks"),
              c("lostLinks"),
              c("newDomains"),
              c("lostDomains"),
            ]}
          >
            {result.history.map((row) => (
              <tr key={row.date}>
                <th scope="row">{dateLabel(locale, row.date)}</th>
                <td>{numberLabel(locale, row.backlinks)}</td>
                <td>{numberLabel(locale, row.referringDomains)}</td>
                <td>{numberLabel(locale, row.newBacklinks)}</td>
                <td>{numberLabel(locale, row.lostBacklinks)}</td>
                <td>{numberLabel(locale, row.newReferringDomains)}</td>
                <td>{numberLabel(locale, row.lostReferringDomains)}</td>
              </tr>
            ))}
          </CompetitiveTable>
        )}
      </section>
      {result.opportunities.length > 0 && (
        <section
          className={`card ${advanced.panel}`}
          aria-label={c("opportunities")}
        >
          <h2>{c("opportunities")}</h2>
          <ul className={styles.list}>
            {result.opportunities.map((item) => (
              <li className={styles.row} key={item.key}>
                <div>
                  <h3>{c(item.kind)}</h3>
                  <p>{item.domain}</p>
                  {item.sourceUrl && (
                    <p>
                      <ExternalUrl value={item.sourceUrl} />
                    </p>
                  )}
                  {item.targetUrl && (
                    <p>
                      <ExternalUrl value={item.targetUrl} />
                    </p>
                  )}
                </div>
                <Badge>{c(item.priority)}</Badge>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
