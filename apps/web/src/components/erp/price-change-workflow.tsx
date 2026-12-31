"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { Alert, Button, Input, Checkbox } from "@/components/ui/primitives";
import { api, ApiError, post, useResource } from "@/lib/api";
import type {
  PriceChangeDetail, PriceChangePreview, PriceChangeSummary,
} from "../../../../../packages/schemas/src/price-changes";
import type { Locale } from "@/lib/i18n";

type Labels = (de: string, en: string) => string;
type Prepared = { input: unknown; key: string; requestId: string; view: PriceChangePreview };
type Run = { version: number; requestId: string; acceptWarnings: boolean };
type Props = {
  projectId: string;
  base: string;
  input: unknown | null;
  locale: Locale;
  canPrepare: boolean;
  canApprove: boolean;
  canPublish: boolean;
  onPublished?: () => void;
};

function labelStatus(value: string, L: Labels) {
  const values: Record<string, string> = {
    ready: L("Bereit", "Ready"), warning: L("Warnung", "Warning"), blocked: L("Gesperrt", "Blocked"),
    unchanged: L("Unverändert", "Unchanged"), pending: L("Freigabe ausstehend", "Awaiting approval"),
    approved: L("Freigegeben", "Approved"), rejected: L("Abgelehnt", "Rejected"),
    expired: L("Abgelaufen", "Expired"), paused: L("Pausiert", "Paused"),
    partial: L("Teilweise veröffentlicht", "Partially published"), completed: L("Abgeschlossen", "Completed"),
  };
  return values[value] ?? value;
}

function businessError(code: string, L: Labels) {
  if (code === "PRICE_CHANGE_STALE" || code === "VERSION_CONFLICT" || code.endsWith("_VERSION_CONFLICT")) {
    return L("Die Preise haben sich geändert. Erstelle eine neue Vorschau.", "The prices changed. Create a fresh preview.");
  }
  if (code === "PRICE_CHANGE_WARNING_CONFIRMATION_REQUIRED")
    return L("Bestätige die Warnungen vor der Veröffentlichung.", "Acknowledge the warnings before publishing.");
  if (code === "FORBIDDEN" || code === "NOT_FOUND" || code === "MODULE_NOT_AVAILABLE")
    return L("Diese Preisänderung ist für deine Rolle nicht verfügbar.", "This price change is unavailable for your role.");
  const messages: Record<string, string> = {
    PRICE_CSV_FORMULA_TEXT: L("Formeltext ist in dieser Spalte unzulässig.", "Formula text is invalid in this column."),
    PRICE_CSV_INVALID_ROW: L("Prüfe IDs, Menge, Betrag und Gültigkeit. Nutze den Dezimalpunkt.", "Check IDs, quantity, amounts and validity. Use a decimal point."),
    PRICE_CSV_ROW_INVALID: L("Die Zeile enthält einen ungültigen Preis oder Bezug.", "The row contains an invalid price or reference."),
    PRICE_CSV_COLUMNS: L("Die Spalten entsprechen nicht der Vorlage.", "The columns do not match the template."),
    PRICE_CSV_UNKNOWN_ARTICLE: L("Die Artikel-ID und SKU sind unbekannt oder passen nicht zusammen.", "The article ID and SKU are unknown or do not match."),
    PRICE_CSV_UNKNOWN_LIST: L("Die Listen-ID und der Listencode sind unbekannt oder passen nicht zusammen.", "The list ID and code are unknown or do not match."),
    PRICE_CHANGE_OVERLAP: L("Eine gleichrangige Regel überschneidet sich mit der Gültigkeit.", "An equal-priority rule overlaps this validity window."),
    PRICE_CHANGE_LIMIT: L("Die Auswahl überschreitet die zulässige Größe.", "The selection exceeds the supported size."),
  };
  return messages[code] ?? code;
}

function ReviewRows({ rows, L, results = [] }: {
  rows: PriceChangePreview["rows"];
  L: Labels;
  results?: PriceChangeDetail["results"];
}) {
  const [offset, setOffset] = useState(0);
  const start = Math.min(offset, Math.max(0, Math.ceil(rows.length / 20) - 1) * 20);
  const published = new Map(results.map((result) => [result.key, result]));
  return (
    <div className="space-y-[var(--ods-space-8)]">
      <ul className="space-y-[var(--ods-space-4)]">
        {rows.slice(start, start + 20).map((row, index) => {
          const values = row.lines?.length ? row.lines : [row];
          const revision = published.get(row.key);
          return (
            <li className="min-w-0 rounded-lg border p-[var(--ods-space-12)]" key={row.key + index}>
              <div className="flex flex-wrap justify-between gap-ods-4">
                <strong className="min-w-0 break-all">{row.label}</strong>
                <span>{revision ? `${L("Veröffentlicht · Revision", "Published · Revision")} ${revision.version}` : labelStatus(row.status, L)}</span>
              </div>
              {values.filter(({ before, after }) => before !== null || after !== null).map((line, position) => (
                <div className="mt-[var(--ods-space-4)] flex flex-wrap gap-x-ods-12 text-ods-label" key={position}>
                  {row.lines?.length ? <span>{line.label}</span> : null}
                  <span>{L("Bisher", "Before")} {line.before ?? "–"}</span>
                  <span aria-hidden="true">→</span>
                  <span>{L("Neu", "After")} {line.after ?? "–"}</span>
                  <span>{[line.currency, line.unit].filter(Boolean).join(" / ")}</span>
                </div>
              ))}
              {row.reason ? <p className="mt-[var(--ods-space-4)] break-words text-ods-label">{businessError(row.reason, L)}</p> : null}
              {row.evidence !== null && row.evidence !== undefined ? (
                <details className="mt-[var(--ods-space-8)] text-ods-label"><summary>{L("Revision und Herkunft", "Revision and source")}</summary>
                  <pre className="max-h-48 whitespace-pre-wrap break-all overflow-auto">{JSON.stringify(row.evidence, null, 2)}</pre>
                </details>
              ) : null}
            </li>
          );
        })}
      </ul>
      {rows.length > 20 ? <div className="flex flex-wrap items-center gap-ods-8">
        <Button type="button" variant="outline" disabled={!start} onClick={() => setOffset(start - 20)}>{L("Zurück", "Previous")}</Button>
        <span>{start + 1}–{Math.min(start + 20, rows.length)} / {rows.length}</span>
        <Button type="button" variant="outline" disabled={start + 20 >= rows.length} onClick={() => setOffset(start + 20)}>{L("Weiter", "Next")}</Button>
      </div> : null}
    </div>
  );
}

export function PriceChangeWorkflow({ projectId, base, input, locale, canPrepare, canApprove, canPublish, onPublished }: Props) {
  const L: Labels = (de, en) => locale === "de" ? de : en;
  const path = `/projects/${encodeURIComponent(projectId)}${base}`;
  const heading = useId();
  const focus = useRef<HTMLHeadingElement>(null);
  const inFlight = useRef(false);
  const run = useRef<Run | null>(null);
  const [page, setPage] = useState(1);
  const batches = useResource<{ items: PriceChangeSummary[]; total: number }>(`${path}?page=${page}`);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [detail, setDetail] = useState<PriceChangeDetail | null>(null);
  const [reason, setReason] = useState("");
  const [decisionReason, setDecisionReason] = useState("");
  const [acceptWarnings, setAcceptWarnings] = useState(false);
  const key = input === null ? "" : JSON.stringify(input);
  const active = prepared?.key === key ? prepared : null;
  const writablePhase = detail && ["approved", "partial", "paused"].includes(detail.phase);
  const warnings = detail?.rows.slice(detail.cursor).some(({ status }) => status === "warning");

  async function perform(task: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      await task();
      requestAnimationFrame(() => focus.current?.focus());
    } catch (error) {
      setError(error instanceof ApiError ? businessError(error.code, L) : L("Preisänderung fehlgeschlagen.", "Price change failed."));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  const act = (task: () => Promise<void>) => () => { void perform(task); };
  function show(next: PriceChangeDetail) {
    setDetail(next);
    setPrepared(null);
    setDecisionReason("");
    setAcceptWarnings(false);
    run.current = null;
  }

  const preview = act(async () => {
    if (input === null) return;
    const view = await post<PriceChangePreview>(`${path}/preview`, { input });
    setPrepared({ view, input, key, requestId: crypto.randomUUID() });
    setDetail(null);
  });
  const stage = act(async () => {
    if (!active) return;
    show(await post<PriceChangeDetail>(`${path}/stage`, {
      input: active.input, fingerprint: active.view.fingerprint, requestId: active.requestId, reason,
    }));
    setReason("");
    batches.refresh();
  });
  const decide = (decision: "approve" | "reject") => act(async () => {
    if (!detail) return;
    show(await post<PriceChangeDetail>(`${path}/${detail.id}/decision`, {
      fingerprint: detail.fingerprint, reason: decisionReason, decision,
    }));
    batches.refresh();
  });
  const publish = act(async () => {
    if (!detail) return;
    if (run.current?.version !== detail.version || run.current.acceptWarnings !== acceptWarnings) {
      run.current = { version: detail.version, requestId: crypto.randomUUID(), acceptWarnings };
    }
    const result = await post<PriceChangeSummary>(`${path}/${detail.id}/run`, {
      fingerprint: detail.fingerprint, expectedVersion: run.current.version,
      requestId: run.current.requestId, acceptWarnings: run.current.acceptWarnings,
    });
    if (result.cursor > detail.cursor) onPublished?.();
    setDetail({ ...detail, ...result });
    if (result.phase !== "blocked") setDetail(await api<PriceChangeDetail>(`${path}/${detail.id}`));
    run.current = null;
    batches.refresh();
  });
  const pause = act(async () => {
    if (!detail) return;
    show(await post<PriceChangeDetail>(`${path}/${detail.id}/pause`, { expectedVersion: detail.version, reason: decisionReason }));
    batches.refresh();
  });
  const button = (text: string, action: () => void, disabled = false, secondary = false): ReactNode => (
    <Button type="button" variant={secondary ? "outline" : "default"} onClick={action} disabled={pending || disabled}>{text}</Button>
  );

  return (
    <section className="min-w-0 space-y-[var(--ods-space-12)] rounded-ods-panel border p-[var(--ods-space-12)] sm:p-[var(--ods-space-16)]" aria-labelledby={heading} aria-busy={pending}>
      <h3 id={heading} tabIndex={-1} ref={focus} className="[font-weight:var(--ods-weight-semibold)]">{L("Preisänderungen", "Price changes")}</h3>
      {canPrepare && button(L("Änderungen prüfen", "Preview changes"), preview, input === null)}
      {pending ? <p role="status">{L("Preisänderung wird geladen …", "Loading price change…")}</p> : null}
      {error ? <Alert kind="error">{error}</Alert> : null}
      {active ? <div className="space-y-[var(--ods-space-12)]">
        <h4 className="[font-weight:var(--ods-weight-medium)]">{L("Preisvorschau", "Price change preview")} · {active.view.rows.length}</h4>
        <ReviewRows rows={active.view.rows} L={L} />
        {active.view.errors.length ? <ul role="alert" className="space-y-[var(--ods-space-4)]">
          {active.view.errors.map(({ row, code }, index) => <li className="break-words" key={row + code + index}>{L("Zeile", "Row")} {row} · {businessError(code, L)}</li>)}
        </ul> : null}
        {active.view.stageable && canPrepare ? <div className="flex flex-wrap items-end gap-ods-8">
          <label className="grid grow gap-ods-4 text-ods-label">{L("Änderungsgrund", "Reason for change")}
            <Input required maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
          {button(L("Änderung zur Freigabe vorlegen", "Stage change"), stage, !reason.trim())}
        </div> : null}
      </div> : null}
      {detail ? <div className="space-y-[var(--ods-space-12)]">
        <h4 className="[font-weight:var(--ods-weight-medium)]">{labelStatus(detail.phase, L)} · {detail.cursor} / {detail.total}</h4>
        <p className="break-words">{detail.reason}</p>
        {detail.decision ? <p className="break-words text-ods-label">{detail.decision.reason} · {new Date(detail.decision.at).toLocaleString(locale)}</p> : null}
        {detail.error ? <Alert kind="error">{businessError(detail.error, L)}</Alert> : null}
        <ReviewRows key={detail.id} rows={detail.rows} results={detail.results} L={L} />
        {((canApprove && detail.phase === "pending") || (canPublish && detail.phase === "partial")) ?
          <label className="grid gap-ods-4 text-ods-label">{L("Entscheidungsgrund", "Decision reason")}
            <Input maxLength={300} value={decisionReason} onChange={(event) => setDecisionReason(event.target.value)} />
          </label> : null}
        {canApprove && detail.phase === "pending" ? <div className="flex flex-wrap gap-ods-8">
          {button(L("Änderung freigeben", "Approve change"), decide("approve"), !decisionReason.trim())}
          {button(L("Änderung ablehnen", "Reject change"), decide("reject"), !decisionReason.trim(), true)}
        </div> : null}
        {canPublish && writablePhase ? <div className="space-y-[var(--ods-space-8)]">
          {warnings ? <label className="flex items-start gap-ods-8"><Checkbox className="mt-[var(--ods-space-4)]" density="compact" checked={acceptWarnings} onChange={(event) => setAcceptWarnings(event.target.checked)} />
            {L("Ich bestätige die angezeigten Warnungen.", "I acknowledge the displayed warnings.")}
          </label> : null}
          <div className="flex flex-wrap gap-ods-8">
            {button(detail.phase === "paused" ? L("Veröffentlichung fortsetzen", "Resume publication") : L("Nächsten Stapel veröffentlichen", "Publish next batch"), publish, Boolean(warnings && !acceptWarnings))}
            {detail.phase === "partial" ? button(L("Veröffentlichung pausieren", "Pause publication"), pause, !decisionReason.trim(), true) : null}
          </div>
        </div> : null}
      </div> : null}
      {batches.error ? <Alert kind="error">{businessError(batches.error.code, L)}</Alert> : null}
      {batches.data?.items.length ? <div className="space-y-[var(--ods-space-8)]">
        <h4 className="[font-weight:var(--ods-weight-medium)]">{L("Freigabe- und Änderungshistorie", "Approval and change history")}</h4>
        <ul className="space-y-[var(--ods-space-4)]">
          {batches.data.items.map((row) => <li key={row.id} className="min-w-0">
            <Button
              className="max-w-full text-left"
              type="button"
              variant="outline"
              disabled={pending}
              onClick={act(async () => show(await api<PriceChangeDetail>(`${path}/${row.id}`)))}
            >
              <span style={{ minWidth: 0, whiteSpace: "normal", overflowWrap: "anywhere" }}>
                {row.reason} · {labelStatus(row.phase, L)} · {row.cursor} / {row.total}
              </span>
            </Button>
          </li>)}
        </ul>
        <div className="flex flex-wrap items-center gap-ods-8">
          {page > 1 ? button(L("Vorherige Seite", "Previous page"), () => setPage(page - 1), false, true) : null}
          {batches.data.total > page * 10 ? button(L("Nächste Seite", "Next page"), () => setPage(page + 1), false, true) : null}
        </div>
      </div> : null}
    </section>
  );
}
