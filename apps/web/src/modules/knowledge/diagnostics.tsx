"use client";
import { useEffect, useRef, useState } from "react";
import { Badge, Button, Loading, Modal } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { collectionPath, useResource, when } from "@/lib/api";
import { ResourceError } from "@/platform/ui/collection";

const labels = {
  en: {
    history: "Evaluation history",
    health: "Source health",
    noRuns: "No evaluations recorded.",
    noCases: "No cases match this filter.",
    sources: "Sources",
    duplicates: "Possible duplicates",
    noSources: "No sources found.",
    noGroups: "No candidates in this view.",
    dataset: "Dataset version",
    model: "Embedding model",
    mode: "Search configuration",
    cosine: "Exact vector cosine search",
    lexical: "Full-text search",
    hybrid: "Hybrid search (RRF)",
    benchmark: "Retrieval comparison on the same cases",
    status: "Status",
    completed: "Completed",
    recall5: "Recall@5",
    recall10: "Recall@10",
    mrr: "Mean reciprocal rank",
    ndcg: "nDCG@10",
    positives: "Positive cases",
    negatives: "Negative controls",
    forbidden: "Forbidden hits",
    providerCost: "Recorded provider cost",
    embeddingCost: "Embedding cost",
    evaluationCost: "Evaluation cost",
    searchLatency: "Ranking latency p50 / p95",
    vectorSize: "Stored vectors",
    forbiddenReferences: "Protected test references",
    runtime: "Run duration",
    fingerprint: "Dataset fingerprint",
    previous: "Previous",
    next: "Next",
    filter: "Case outcome",
    outcome: {
      all: "All cases",
      passed: "Passed",
      failed: "Failed",
      missed: "Expected passage missing",
      forbidden_hit: "Forbidden hit",
      not_recorded: "Pending",
      unknown: "Unknown",
    },
    kind: { positive: "Positive case", negative: "Negative control" },
    rank: (n: number) => `Rank ${n}`,
    score: "Ranking score",
    noTrace: "This run did not record the ranked passages.",
    unavailable: "Some references are no longer available for diagnostics.",
    expected: "Expected passages",
    retrieved: "Retrieved passages",
    emptyExpected: "This control has no expected passage.",
    emptyRetrieved: "No accessible passages.",
    filterNow:
      "Currently excluded by the question’s language or purpose filters.",
    docs: "Documents",
    passages: "Passages",
    embedded: "Embedded passages",
    sourceType: "Duplicate criterion",
    language: "Content language",
    duplicatesKind: {
      identical_document: "Identical documents",
      identical_chunk: "Identical passages",
      normalized_document: "Text matches after normalization",
      canonical_document: "Same canonical URL",
    },
    occurrences: (count: number, documents: number) =>
      `${count} matches · ${documents} documents`,
    provenance: "Source and version IDs",
    issues: {
      empty: "No documents. Check the import or add an approved document.",
      stale: "Out of date. Review the source and refresh it if needed.",
      embeddings: "Passages are missing embeddings. Check the index build.",
      conflict: "Conflicting facts. Resolve them in Verified statements.",
      failure: "Import failures. Review the affected import runs.",
      model: "Model use is not approved.",
      search:
        "This source is not searchable. Review its status and permissions.",
      revoked: "This source has been revoked.",
    },
  },
  de: {
    history: "Prüfverlauf",
    health: "Quellenzustand",
    noRuns: "Es sind keine Prüfungen erfasst.",
    noCases: "Keine Fälle für diese Auswahl.",
    sources: "Quellen",
    duplicates: "Mögliche Duplikate",
    noSources: "Keine Quellen gefunden.",
    noGroups: "Keine Kandidaten in dieser Ansicht.",
    dataset: "Datensatzversion",
    model: "Embedding-Modell",
    mode: "Suchkonfiguration",
    cosine: "Exakte Kosinus-Vektorsuche",
    lexical: "Volltextsuche",
    hybrid: "Hybride Suche (RRF)",
    benchmark: "Suchverfahren im Vergleich für dieselben Fälle",
    status: "Status",
    completed: "Abgeschlossen",
    recall5: "Recall@5",
    recall10: "Recall@10",
    mrr: "Mittlerer inverser Rang",
    ndcg: "nDCG@10",
    positives: "Positive Fälle",
    negatives: "Negativkontrollen",
    forbidden: "Unzulässige Treffer",
    providerCost: "Erfasste Providerkosten",
    embeddingCost: "Kosten für Embeddings",
    evaluationCost: "Prüfkosten",
    searchLatency: "Ranking-Latenz p50 / p95",
    vectorSize: "Gespeicherte Vektoren",
    forbiddenReferences: "Geschützte Testreferenzen",
    runtime: "Laufzeit",
    fingerprint: "Datensatz-Fingerabdruck",
    previous: "Zurück",
    next: "Weiter",
    filter: "Fallergebnis",
    outcome: {
      all: "Alle Fälle",
      passed: "Bestanden",
      failed: "Fehlgeschlagen",
      missed: "Erwarteter Abschnitt fehlt",
      forbidden_hit: "Unzulässiger Treffer",
      not_recorded: "Ausstehend",
      unknown: "Unbekannt",
    },
    kind: { positive: "Positiver Fall", negative: "Negativkontrolle" },
    rank: (n: number) => `Rang ${n}`,
    score: "Ranking-Score",
    noTrace: "Für diesen Lauf wurden keine Ranglisten gespeichert.",
    unavailable:
      "Einige Referenzen sind für die Diagnose nicht mehr verfügbar.",
    expected: "Erwartete Abschnitte",
    retrieved: "Gefundene Abschnitte",
    emptyExpected: "Diese Kontrolle erwartet keinen Abschnitt.",
    emptyRetrieved: "Keine zugänglichen Abschnitte.",
    filterNow:
      "Durch Sprache oder Verwendungszweck der Frage derzeit ausgeschlossen.",
    docs: "Dokumente",
    passages: "Abschnitte",
    embedded: "Eingebettete Abschnitte",
    sourceType: "Duplikatkriterium",
    language: "Inhaltssprache",
    duplicatesKind: {
      identical_document: "Identische Dokumente",
      identical_chunk: "Identische Abschnitte",
      normalized_document: "Übereinstimmung nach Textnormalisierung",
      canonical_document: "Gleiche kanonische URL",
    },
    occurrences: (count: number, documents: number) =>
      `${count} Übereinstimmungen · ${documents} Dokumente`,
    provenance: "Quellen- und Versions-IDs",
    issues: {
      empty:
        "Keine Dokumente. Prüfe den Import oder ergänze ein freigegebenes Dokument.",
      stale: "Nicht aktuell. Prüfe die Quelle und aktualisiere sie bei Bedarf.",
      embeddings:
        "Einigen Abschnitten fehlen Embeddings. Prüfe den Indexaufbau.",
      conflict:
        "Widersprüchliche Fakten. Prüfe sie unter „Bestätigte Aussagen“.",
      failure: "Importfehler. Prüfe die betroffenen Importläufe.",
      model: "Die Modellnutzung ist nicht freigegeben.",
      search: "Die Quelle ist nicht durchsuchbar. Prüfe Status und Freigaben.",
      revoked: "Diese Quelle wurde widerrufen.",
    },
  },
};
type Text = (typeof labels)["en"];
type Page<T> = { items: T[]; nextCursor: string | null };
type Outcome =
  "passed" | "missed" | "forbidden_hit" | "unknown" | "not_recorded";
type Metrics = {
  passed: boolean;
  model?: string;
  recallAt5?: number;
  recallAt10?: number;
  mrr?: number;
  ndcgAt10?: number;
  answered?: number;
  negativeCases?: number;
  negativePassed?: number;
  forbiddenHits?: number;
  providerCostMicros?: string;
  embeddingCostMicros?: string;
  evaluationCostMicros?: string;
  latencyMs?: { p50: number; p95: number };
  storedVectorBytes?: string;
  datasetFingerprint?: string;
  rankingMode?: string;
  benchmark?: Record<
    "cosine" | "lexical" | "hybrid",
    {
      recallAt5: number;
      recallAt10: number;
      mrr: number;
      negativeCases: number;
      negativePassed: number;
      forbiddenHits: number;
    }
  >;
};
type Run = {
  id: string;
  createdAt: string;
  completedAt?: string;
  status: string;
  datasetVersion: string;
  evaluation: Metrics | null;
};
type CaseRow = {
  id: string;
  kind: "positive" | "negative";
  language: string;
  outcome: Outcome;
  rank: number | null;
};
type Reference = {
  id: string;
  title: string;
  heading: string;
  snippet: string;
  sourceId: string;
  sourceName?: string;
  eligibleForCaseNow: boolean;
  rank?: number;
  vectorScore?: number;
  rankingScore?: number;
};
type CaseDetail = {
  query: string | null;
  expectedCount: number;
  unavailableReferences: number;
  nextReferenceOffset?: number | null;
  rankingRecorded: boolean;
  expected: Reference[];
  forbidden?: Reference[];
  retrieved: Reference[];
};
type Filter = "all" | "passed" | "failed";

function Navigation({
  prev,
  next,
  text,
}: {
  prev?: () => void;
  next?: () => void;
  text: Text;
}) {
  return prev || next ? (
    <div className="form-actions">
      <Button variant="outline" onClick={prev} disabled={!prev}>
        {text.previous}
      </Button>
      <Button variant="outline" onClick={next} disabled={!next}>
        {text.next}
      </Button>
    </div>
  ) : null;
}

function useCursor() {
  const [values, setValues] = useState<string[]>([]);
  return {
    query: values.length ? `&cursor=${encodeURIComponent(values.at(-1)!)}` : "",
    prev: values.length ? () => setValues(values.slice(0, -1)) : undefined,
    advance: (cursor: string) => setValues([...values, cursor]),
    reset: () => setValues([]),
  };
}

function DiagnosticsMetrics({ run, text }: { run: Run; text: Text }) {
  const { locale, project } = useWorkspace();
  const e = run.evaluation;
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 4 });
  const percent = new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 2,
  });
  const score = (value: number | undefined) =>
    typeof value === "number" ? number.format(value) : "—";
  const ratio = (value: number | undefined) =>
    typeof value === "number" ? percent.format(value) : "—";
  const duration = run.completedAt
    ? Math.max(0, Date.parse(run.completedAt) - Date.parse(run.createdAt)) /
      1000
    : null;
  const money = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 6,
  });
  const usd = (micros: string | undefined) =>
    micros ? money.format(Number(micros) / 1e6) : "—";
  const fields = [
    [text.dataset, run.datasetVersion],
    [text.model, e?.model ?? "—"],
    [text.mode, e?.rankingMode === "hybrid_rrf_v2" ? text.hybrid : text.cosine],
    [
      text.status,
      e
        ? text.outcome[e.passed ? "passed" : "failed"]
        : text.outcome.not_recorded,
    ],
    [
      text.completed,
      run.completedAt ? when(run.completedAt, locale, project.timezone) : "—",
    ],
    [text.recall5, ratio(e?.recallAt5)],
    [text.recall10, ratio(e?.recallAt10)],
    [text.mrr, score(e?.mrr)],
    [text.ndcg, score(e?.ndcgAt10)],
    [text.positives, score(e?.answered)],
    [
      text.negatives,
      typeof e?.negativePassed === "number"
        ? `${e.negativePassed} / ${e.negativeCases}`
        : "—",
    ],
    [text.forbidden, score(e?.forbiddenHits)],
    [text.providerCost, usd(e?.providerCostMicros)],
    ...(e?.embeddingCostMicros
      ? [[text.embeddingCost, usd(e.embeddingCostMicros)]]
      : []),
    ...(e?.evaluationCostMicros
      ? [[text.evaluationCost, usd(e.evaluationCostMicros)]]
      : []),
    ...(e?.latencyMs
      ? [
          [
            text.searchLatency,
            `${score(e.latencyMs.p50)} / ${score(e.latencyMs.p95)} ms`,
          ],
        ]
      : []),
    ...(e?.storedVectorBytes
      ? [[text.vectorSize, `${score(Number(e.storedVectorBytes))} B`]]
      : []),
    [text.runtime, duration !== null ? `${number.format(duration)} s` : "—"],
    ...(e?.datasetFingerprint
      ? [[text.fingerprint, e.datasetFingerprint]]
      : []),
  ];
  return (
    <dl className="diagnostic-metrics">
      {fields.map(([title, value]) => (
        <div key={title}>
          <dt>{title}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function RetrievalBenchmark({
  metrics,
  text,
  locale,
}: {
  metrics: NonNullable<Metrics["benchmark"]>;
  text: Text;
  locale: string;
}) {
  const ratio = new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 2,
  });
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 4 });
  return (
    <section>
      <h3>{text.benchmark}</h3>
      <ul className="diagnostic-list">
        {(["cosine", "lexical", "hybrid"] as const).map((mode) => {
          const values = metrics[mode];
          return (
            <li key={mode}>
              <strong>{text[mode]}</strong>
              <p>
                {text.recall5} {ratio.format(values.recallAt5)} ·{" "}
                {text.recall10} {ratio.format(values.recallAt10)} · MRR{" "}
                {number.format(values.mrr)}
              </p>
              <small>
                {text.negatives} {values.negativePassed} /{" "}
                {values.negativeCases} · {text.forbidden} {values.forbiddenHits}
              </small>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function EvaluationDiagnostics({
  indexId,
  generation,
  onClose,
}: {
  indexId: string;
  generation: number;
  onClose: () => void;
}) {
  const { locale, project, revision } = useWorkspace();
  const text = labels[locale];
  const base = collectionPath(project.id, "knowledge/evaluation-runs");
  const [runId, setRunId] = useState<string | null>(null);
  const [caseId, setCaseId] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [referenceOffset, setReferenceOffset] = useState(0);
  const [outcome, setOutcome] = useState<Filter>("all");
  const cursor = useCursor();
  const runs = useResource<Page<Run>>(
    `${base}?indexId=${encodeURIComponent(indexId)}${cursor.query}`,
  );
  const chosen = runId ?? runs.data?.items?.[0]?.id;
  const run = useResource<
    Run & { items: CaseRow[]; nextOffset: number | null }
  >(chosen ? `${base}/${chosen}?offset=${offset}&outcome=${outcome}` : null);
  const tracePath =
    chosen && caseId
      ? `${base}/${chosen}/cases/${encodeURIComponent(caseId)}?revision=${revision}&referenceOffset=${referenceOffset}`
      : null;
  const trace = useResource<CaseDetail>(tracePath);
  const comparison = useRef<HTMLElement>(null);
  const showTrace = Boolean(
    tracePath && trace.path === tracePath && trace.data,
  );
  useEffect(() => {
    if (showTrace) comparison.current?.focus();
  }, [showTrace]);
  const changePage = (newOffset: number) => {
    setOffset(newOffset);
    setCaseId(null);
  };
  return (
    <Modal title={`${text.history} · ${generation}`} onClose={onClose} wide>
      <div className="knowledge-diagnostics">
        <ResourceError error={runs.error} retry={runs.refresh} />
        {runs.loading && <Loading />}
        {runs.data &&
          (runs.data.items.length ? (
            <label className="field">
              {text.history}
              <select
                value={chosen ?? ""}
                onChange={(event) => {
                  setRunId(event.target.value);
                  setOutcome("all");
                  changePage(0);
                }}
              >
                {runs.data.items.map((item) => (
                  <option key={item.id} value={item.id}>
                    {when(item.createdAt, locale, project.timezone)} ·{" "}
                    {item.datasetVersion}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p>{text.noRuns}</p>
          ))}
        <Navigation
          text={text}
          prev={
            cursor.prev &&
            (() => {
              cursor.prev?.();
              setRunId(null);
              changePage(0);
            })
          }
          next={
            runs.data?.nextCursor
              ? () => {
                  cursor.advance(runs.data!.nextCursor!);
                  setRunId(null);
                  changePage(0);
                }
              : undefined
          }
        />
        <ResourceError error={run.error} retry={run.refresh} />
        {chosen && run.loading && <Loading />}
        {run.data?.id === chosen && run.data && (
          <>
            <DiagnosticsMetrics run={run.data} text={text} />
            {run.data.evaluation?.benchmark && (
              <RetrievalBenchmark
                metrics={run.data.evaluation.benchmark}
                text={text}
                locale={locale}
              />
            )}
            <label className="field">
              {text.filter}
              <select
                value={outcome}
                onChange={(event) => {
                  setOutcome(event.target.value as Filter);
                  changePage(0);
                }}
              >
                {(["all", "passed", "failed"] as const).map((filter) => (
                  <option key={filter} value={filter}>
                    {text.outcome[filter]}
                  </option>
                ))}
              </select>
            </label>
            {run.data.items.length ? (
              <ul className="diagnostic-list">
                {run.data.items.map((item) => (
                  <li key={item.id}>
                    <Button
                      variant="outline"
                      aria-pressed={caseId === item.id}
                      onClick={() => {
                        setReferenceOffset(0);
                        setCaseId(item.id);
                      }}
                    >
                      {item.id} · {text.kind[item.kind]} · {item.language}
                    </Button>
                    <Badge
                      tone={
                        item.outcome === "passed"
                          ? "success"
                          : item.outcome === "missed" ||
                              item.outcome === "forbidden_hit"
                            ? "danger"
                            : "neutral"
                      }
                    >
                      {text.outcome[item.outcome]}
                      {item.rank ? ` · ${text.rank(item.rank)}` : ""}
                    </Badge>
                  </li>
                ))}
              </ul>
            ) : (
              <p>{text.noCases}</p>
            )}
            <Navigation
              text={text}
              prev={
                offset ? () => changePage(Math.max(0, offset - 20)) : undefined
              }
              next={
                run.data.nextOffset === null
                  ? undefined
                  : () => changePage(run.data!.nextOffset!)
              }
            />
          </>
        )}
        {tracePath && trace.loading && <Loading />}
        {tracePath && trace.errorPath === tracePath && (
          <ResourceError error={trace.error} retry={trace.refresh} />
        )}
        {tracePath && trace.path === tracePath && trace.data && (
          <section
            tabIndex={-1}
            ref={comparison}
            aria-label={caseId ?? undefined}
          >
            {trace.data.query && (
              <p>
                <strong>{trace.data.query}</strong>
              </p>
            )}
            {trace.data.unavailableReferences > 0 && <p>{text.unavailable}</p>}
            {Boolean(trace.data.forbidden?.length) && (
              <ReferenceList
                title={text.forbiddenReferences}
                items={trace.data.forbidden!}
                empty=""
                text={text}
              />
            )}
            <div className="diagnostic-references">
              <ReferenceList
                title={text.expected}
                items={trace.data.expected}
                empty={
                  trace.data.expectedCount
                    ? text.emptyRetrieved
                    : text.emptyExpected
                }
                text={text}
              />
              <ReferenceList
                title={text.retrieved}
                items={trace.data.retrieved}
                empty={
                  trace.data.rankingRecorded
                    ? text.emptyRetrieved
                    : text.noTrace
                }
                text={text}
              />
            </div>
            <Navigation
              text={text}
              prev={
                referenceOffset
                  ? () => setReferenceOffset(Math.max(0, referenceOffset - 10))
                  : undefined
              }
              next={
                trace.data.nextReferenceOffset != null
                  ? () => setReferenceOffset(trace.data!.nextReferenceOffset!)
                  : undefined
              }
            />
          </section>
        )}
      </div>
    </Modal>
  );
}

function ReferenceList({
  title,
  items,
  empty,
  text,
}: {
  title: string;
  items: Reference[];
  empty: string;
  text: Text;
}) {
  const { locale } = useWorkspace();
  return (
    <section>
      <h3>{title}</h3>
      {items.length ? (
        <ul className="diagnostic-list">
          {items.map((item) => (
            <li key={item.id}>
              <strong>
                {item.title}
                {item.heading ? ` · ${item.heading}` : ""}
              </strong>
              {item.snippet && <p>{item.snippet}</p>}
              <small>{item.sourceName || item.sourceId}</small>
              {item.rank && (
                <small>
                  {text.rank(item.rank)} · {text.score}{" "}
                  {(item.rankingScore ?? item.vectorScore)?.toLocaleString(
                    locale,
                    {
                      maximumFractionDigits: 4,
                    },
                  )}
                </small>
              )}
              {!item.eligibleForCaseNow && <small>{text.filterNow}</small>}
            </li>
          ))}
        </ul>
      ) : (
        <p>{empty}</p>
      )}
    </section>
  );
}

type Source = {
  sourceId: string;
  name: string;
  status: string;
  freshness: string;
  modelUse: boolean;
  documents: number;
  chunks: number;
  embeddedChunks: number;
  missingEmbeddings: number;
  conflicts: number;
  failedImports: number;
  searchMode: string;
};
type DuplicateKind = keyof Text["duplicatesKind"];
type Duplicate = {
  id: string;
  occurrences: number;
  distinctDocuments: number;
  samples: { sourceId: string; documentVersionId: string }[];
};

export function SourceDiagnostics({ onClose }: { onClose: () => void }) {
  const { locale, project } = useWorkspace();
  const text = labels[locale];
  const [view, setView] = useState<"sources" | "duplicates">("sources");
  const [kind, setKind] = useState<DuplicateKind>("identical_document");
  const [language, setLanguage] = useState(project.language);
  const languages = project.contentLanguages ?? [project.language];
  const cursor = useCursor();
  const sources = useResource<Page<Source>>(
    view === "sources"
      ? collectionPath(
          project.id,
          `knowledge/source-health?limit=10${cursor.query}`,
        )
      : null,
  );
  const duplicates = useResource<Page<Duplicate>>(
    view === "duplicates"
      ? collectionPath(
          project.id,
          `knowledge/duplicate-candidates?kind=${kind}&language=${encodeURIComponent(language)}${cursor.query}`,
        )
      : null,
  );
  const resource = view === "sources" ? sources : duplicates;
  const next = resource.data?.nextCursor;
  return (
    <Modal title={text.health} onClose={onClose} wide>
      <div className="knowledge-diagnostics">
        <div className="form-actions">
          {(["sources", "duplicates"] as const).map((key) => (
            <Button
              key={key}
              variant="outline"
              aria-pressed={view === key}
              onClick={() => {
                setView(key);
                cursor.reset();
              }}
            >
              {text[key]}
            </Button>
          ))}
        </div>
        {view === "duplicates" && (
          <div className="diagnostic-references">
            <label className="field">
              {text.sourceType}
              <select
                value={kind}
                onChange={(event) => {
                  setKind(event.target.value as DuplicateKind);
                  cursor.reset();
                }}
              >
                {(Object.keys(text.duplicatesKind) as DuplicateKind[]).map(
                  (key) => (
                    <option key={key} value={key}>
                      {text.duplicatesKind[key]}
                    </option>
                  ),
                )}
              </select>
            </label>
            <label className="field">
              {text.language}
              <select
                value={language}
                onChange={(event) => {
                  setLanguage(event.target.value);
                  cursor.reset();
                }}
              >
                {languages.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        <ResourceError error={resource.error} retry={resource.refresh} />
        {resource.loading && <Loading />}
        {view === "sources" &&
          sources.data &&
          (sources.data.items.length ? (
            <ul className="diagnostic-list">
              {sources.data.items.map((source) => (
                <li key={source.sourceId}>
                  <strong>{source.name || source.sourceId}</strong>
                  <small>
                    {source.documents} {text.docs} · {source.chunks}{" "}
                    {text.passages} · {source.embeddedChunks} {text.embedded}
                  </small>
                  <SourceIssues source={source} text={text} />
                </li>
              ))}
            </ul>
          ) : (
            <p>{text.noSources}</p>
          ))}
        {view === "duplicates" &&
          duplicates.data &&
          (duplicates.data.items.length ? (
            <ul className="diagnostic-list">
              {duplicates.data.items.map((group) => (
                <li key={group.id}>
                  <strong>
                    {text.occurrences(
                      group.occurrences,
                      group.distinctDocuments,
                    )}
                  </strong>
                  <details>
                    <summary>{text.provenance}</summary>
                    <ul>
                      {group.samples.map((item, index) => (
                        <li key={index}>
                          {item.sourceId} · {item.documentVersionId}
                        </li>
                      ))}
                    </ul>
                  </details>
                </li>
              ))}
            </ul>
          ) : (
            <p>{text.noGroups}</p>
          ))}
        <Navigation
          text={text}
          prev={cursor.prev}
          next={next ? () => cursor.advance(next) : undefined}
        />
      </div>
    </Modal>
  );
}

function SourceIssues({ source, text }: { source: Source; text: Text }) {
  const issues =
    source.status === "revoked"
      ? [text.issues.revoked]
      : [
          !source.documents && text.issues.empty,
          source.freshness === "stale" && text.issues.stale,
          source.missingEmbeddings > 0 &&
            `${source.missingEmbeddings} · ${text.issues.embeddings}`,
          source.conflicts > 0 &&
            `${source.conflicts} · ${text.issues.conflict}`,
          source.failedImports > 0 &&
            `${source.failedImports} · ${text.issues.failure}`,
          !source.modelUse && text.issues.model,
          source.searchMode === "none" && text.issues.search,
        ].filter(Boolean);
  return issues.length ? (
    <ul>
      {issues.map((issue) => (
        <li key={String(issue)}>{issue}</li>
      ))}
    </ul>
  ) : null;
}
