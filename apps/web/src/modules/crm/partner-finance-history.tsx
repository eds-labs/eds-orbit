"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Field,
  FieldLabel,
  Input,
  Loading,
} from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import { AppLink } from "@/platform/ui/app-link";
import { ResourceError } from "@/platform/ui/collection";
import { formatMoney } from "@/platform/ui/money";
import { accessReaches, moduleUsable } from "@/platform/shell/routes";
import { useShell } from "@/platform/shell/shell-context";
import { PartnerAccountingNumbers } from "./partner-accounting-numbers";
import type {
  FinancePartnerHistory,
  FinancePartnerHistoryKind,
} from "../../../../../packages/schemas/src/finance-partner-history";
import type { FinancePartnerTurnover } from "../../../../../packages/schemas/src/finance-partner-turnover";

const kinds = ["open_item", "document", "payment", "turnover"] as const;
type FinanceView = (typeof kinds)[number];
type Cursor = NonNullable<FinancePartnerHistory["next"]>;

const text = {
  de: {
    title: "Finanzhistorie",
    unavailable:
      "Die Finanzhistorie ist für dich in diesem Projekt nicht verfügbar.",
    kind: "Ansicht",
    kinds: {
      open_item: "Offene Posten",
      document: "Finanzbelege",
      payment: "Zahlungszuordnungen",
      turnover: "Umsatzübersicht",
    },
    documentKinds: {
      invoice: "Rechnung",
      credit_note: "Gutschrift",
      receipt: "Quittung",
    },
    direction: {
      receivable: "Forderung",
      payable: "Verbindlichkeit",
      incoming: "Zahlungseingang",
      outgoing: "Zahlungsausgang",
    },
    status: {
      open: "Offen",
      partially_paid: "Teilbezahlt",
      paid: "Bezahlt",
      void: "Storniert",
      posted: "Gebucht",
    },
    from: "Von",
    through: "Bis",
    filter: "Zeitraum anwenden",
    refresh: "Finanzhistorie aktualisieren",
    observed: "Abgerufen am",
    due: "Fällig am",
    total: "Belegbetrag",
    outstanding: "Offener Betrag",
    allocated: "Zugeordneter Betrag",
    unnumbered: "Beleg ohne Nummer",
    openDocument: "Finanzbeleg öffnen",
    openCredited: "Zugehörige Rechnung öffnen",
    empty: {
      open_item: "Keine offenen Posten im gewählten Zeitraum.",
      document: "Keine Finanzbelege im gewählten Zeitraum.",
      payment: "Keine Zahlungszuordnungen im gewählten Zeitraum.",
    },
    previous: "Vorherige Seite",
    next: "Nächste Seite",
    page: "Seite",
    turnover: {
      basis:
        "Netto-Belege, Gutschriften und Stornos zählen am jeweiligen Buchungsdatum.",
      period: "Buchungszeitraum",
      empty: "Keine Umsatzbuchungen im gewählten Zeitraum.",
      salesMicros: "Netto-Belege",
      creditMicros: "Abzgl. Gutschriften",
      reversalMicros: "Stornokorrektur",
      netMicros: "Netto-Umsatz",
    },
  },
  en: {
    title: "Finance history",
    unavailable: "Finance history is unavailable to you in this project.",
    kind: "View",
    kinds: {
      open_item: "Open items",
      document: "Finance documents",
      payment: "Payment allocations",
      turnover: "Turnover overview",
    },
    documentKinds: {
      invoice: "Invoice",
      credit_note: "Credit note",
      receipt: "Receipt",
    },
    direction: {
      receivable: "Receivable",
      payable: "Payable",
      incoming: "Incoming payment",
      outgoing: "Outgoing payment",
    },
    status: {
      open: "Open",
      partially_paid: "Partially paid",
      paid: "Paid",
      void: "Voided",
      posted: "Posted",
    },
    from: "From",
    through: "Through",
    filter: "Apply date range",
    refresh: "Refresh finance history",
    observed: "Retrieved at",
    due: "Due on",
    total: "Document amount",
    outstanding: "Open amount",
    allocated: "Allocated amount",
    unnumbered: "Unnumbered document",
    openDocument: "Open finance document",
    openCredited: "Open credited invoice",
    empty: {
      open_item: "There are no open items in this date range.",
      document: "There are no finance documents in this date range.",
      payment: "There are no payment allocations in this date range.",
    },
    previous: "Previous page",
    next: "Next page",
    page: "Page",
    turnover: {
      basis:
        "Sales before tax, credit notes and reversals count on their respective posting dates.",
      period: "Posting period",
      empty: "There are no turnover postings in this date range.",
      salesMicros: "Sales before tax",
      creditMicros: "Less credit notes",
      reversalMicros: "Reversal adjustment",
      netMicros: "Net turnover",
    },
  },
};

export function PartnerFinanceHistory({
  partnerId,
  collapsible = false,
  showAccountingNumbers = true,
}: {
  partnerId: string;
  collapsible?: boolean;
  showAccountingNumbers?: boolean;
}) {
  const { locale, project } = useWorkspace();
  const finance = useShell().modules.find(({ id }) => id === "finance");
  const allowed =
    finance && moduleUsable(finance) && accessReaches(finance.access, "editor");
  const [expanded, setExpanded] = useState(false);
  const title = text[locale].title;
  const content = allowed ? (
    <FinanceHistory
      key={`${project.id}:${partnerId}:${finance.access}`}
      partnerId={partnerId}
      canAssignNumbers={accessReaches(finance.access, "owner")}
      showAccountingNumbers={showAccountingNumbers}
    />
  ) : (
    <Alert>{text[locale].unavailable}</Alert>
  );

  return collapsible ? (
    <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary className="min-h-11 cursor-pointer px-5 py-3">{title}</summary>
      {expanded && <div className="px-5 pb-5">{content}</div>}
    </details>
  ) : (
    <section aria-label={title}>{content}</section>
  );
}

function calendarYear(timeZone: string) {
  const year = new Intl.DateTimeFormat("en", {
    timeZone,
    year: "numeric",
  }).format(new Date());
  return { from: `${year}-01-01`, through: `${year}-12-31` };
}

function FinanceHistory({
  partnerId,
  canAssignNumbers,
  showAccountingNumbers,
}: {
  partnerId: string;
  canAssignNumbers: boolean;
  showAccountingNumbers: boolean;
}) {
  const { locale, project } = useWorkspace();
  const copy = text[locale];
  const id = useId();
  const [kind, setKind] = useState<FinanceView>("open_item");
  const [historyDraft, setHistoryDraft] = useState({ from: "", through: "" });
  const [historyPeriod, setHistoryPeriod] = useState(historyDraft);
  const [turnoverDraft, setTurnoverDraft] = useState(() =>
    calendarYear(project.timezone),
  );
  const [turnoverPeriod, setTurnoverPeriod] = useState(turnoverDraft);
  const turnover = kind === "turnover";
  const draft = turnover ? turnoverDraft : historyDraft;
  const setDraft = turnover ? setTurnoverDraft : setHistoryDraft;
  const period = turnover ? turnoverPeriod : historyPeriod;
  const [cursors, setCursors] = useState<Array<Cursor | null>>([null]);
  const [revision, setRevision] = useState(0);
  const [visible, setVisible] = useState(true);
  const results = useRef<HTMLDivElement>(null);
  const cursor = cursors.at(-1);
  const query = new URLSearchParams();
  if (period.from) query.set("from", period.from);
  if (period.through) query.set("through", period.through);
  if (!turnover) {
    query.set("kind", kind);
    query.set("limit", "10");
    if (cursor) {
      query.set("afterDate", cursor.date);
      query.set("afterId", cursor.id);
    }
  }
  const basePath = `/projects/${encodeURIComponent(project.id)}/finance/partners/${encodeURIComponent(partnerId)}`;
  const path = `${basePath}/${turnover ? "turnover" : "history"}?${query}`;

  useEffect(() => {
    const visibilityChanged = () =>
      setVisible(document.visibilityState === "visible");
    visibilityChanged();
    document.addEventListener("visibilitychange", visibilityChanged);
    return () =>
      document.removeEventListener("visibilitychange", visibilityChanged);
  }, []);

  return (
    <div className="work-stack">
      {showAccountingNumbers && (
        <PartnerAccountingNumbers
          base={basePath}
          german={locale === "de"}
          canAssign={canAssignNumbers}
        />
      )}
      <Field>
        <FieldLabel htmlFor={id}>{copy.kind}</FieldLabel>
        <select
          id={id}
          className="input"
          value={kind}
          onChange={(event) => {
            setKind(event.currentTarget.value as FinanceView);
            setCursors([null]);
          }}
        >
          {kinds.map((value) => (
            <option key={value} value={value}>
              {copy.kinds[value]}
            </option>
          ))}
        </select>
      </Field>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (turnover) {
            setTurnoverPeriod(draft);
          } else {
            setHistoryPeriod(draft);
            setCursors([null]);
          }
        }}
      >
        <label className="grid gap-1">
          {copy.from}
          <Input
            type="date"
            required={turnover}
            value={draft.from}
            max={draft.through || undefined}
            onChange={(event) =>
              setDraft({ ...draft, from: event.target.value })
            }
          />
        </label>
        <label className="grid gap-1">
          {copy.through}
          <Input
            type="date"
            required={turnover}
            value={draft.through}
            min={draft.from || undefined}
            onChange={(event) =>
              setDraft({ ...draft, through: event.target.value })
            }
          />
        </label>
        <Button type="submit" variant="outline">
          {copy.filter}
        </Button>
      </form>
      <div>
        <Button
          type="button"
          variant="outline"
          onClick={() => setRevision((value) => value + 1)}
        >
          {copy.refresh}
        </Button>
      </div>
      <div
        ref={results}
        tabIndex={-1}
        className="work-stack"
        aria-live={turnover ? "polite" : undefined}
      >
        {visible &&
          (turnover ? (
            <FinanceTurnoverPage key={`${path}:${revision}`} path={path} />
          ) : (
            <FinanceHistoryPage
              key={`${path}:${revision}`}
              path={path}
              kind={kind}
              page={cursors.length}
              onPrevious={() => {
                results.current?.focus();
                setCursors((pages) => pages.slice(0, -1));
              }}
              onNext={(next) => {
                results.current?.focus();
                setCursors((pages) => [...pages, next]);
              }}
            />
          ))}
      </div>
    </div>
  );
}

const turnoverAmounts = [
  "salesMicros",
  "creditMicros",
  "reversalMicros",
  "netMicros",
] as const;

function FinanceTurnoverPage({ path }: { path: string }) {
  const { locale } = useWorkspace();
  const copy = text[locale];
  const resource = useResource<FinancePartnerTurnover>(path);
  const { data, error, loading } = resource;
  if (error)
    return [401, 403, 404].includes(error.status) ? (
      <Alert>{copy.unavailable}</Alert>
    ) : (
      <ResourceError error={error} retry={resource.refresh} />
    );
  if (!data || loading) return <Loading />;

  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  });
  return (
    <>
      <p className="text-sm text-muted-foreground">
        {copy.turnover.period}{" "}
        <time dateTime={data.from}>{date.format(new Date(data.from))}</time>
        {" – "}
        <time dateTime={data.through}>
          {date.format(new Date(data.through))}
        </time>
      </p>
      <p className="text-sm text-muted-foreground">{copy.turnover.basis}</p>
      {data.items.length ? (
        <ul className="work-stack" aria-label={copy.kinds.turnover}>
          {data.items.map((row) => (
            <li
              key={row.currency}
              className="min-w-0 space-y-2 rounded border border-border p-3"
            >
              <strong>{row.currency}</strong>
              <dl className="flex flex-wrap gap-x-6 gap-y-2">
                {turnoverAmounts.map((amount) => (
                  <div key={amount} className="min-w-0">
                    <dt>{copy.turnover[amount]}</dt>
                    <dd
                      className={
                        amount === "netMicros"
                          ? "break-all font-semibold tabular-nums"
                          : "break-all tabular-nums"
                      }
                    >
                      {formatMoney(row[amount], row.currency, locale)}
                    </dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
      ) : (
        <Empty title={copy.turnover.empty} />
      )}
    </>
  );
}

function FinanceHistoryPage({
  path,
  kind,
  page,
  onPrevious,
  onNext,
}: {
  path: string;
  kind: FinancePartnerHistoryKind;
  page: number;
  onPrevious: () => void;
  onNext: (cursor: Cursor) => void;
}) {
  const { locale, project } = useWorkspace();
  const { hrefOf } = useShell();
  const copy = text[locale];
  const resource = useResource<FinancePartnerHistory>(path);
  const error = resource.error;
  const history = resource.data;
  if (error)
    return [401, 403, 404].includes(error.status) ? (
      <Alert>{copy.unavailable}</Alert>
    ) : (
      <ResourceError error={error} retry={resource.refresh} />
    );
  if (!history || resource.loading) return <Loading />;

  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  });
  const observed = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: project.timezone,
  });
  const invoiceHref = (invoiceId: string) =>
    `${hrefOf("finance.invoices")}?${new URLSearchParams({ invoice: invoiceId })}`;
  const { next } = history;

  return (
    <>
      <p className="text-sm text-muted-foreground">
        {copy.observed}{" "}
        <time dateTime={history.asOf}>
          {observed.format(new Date(history.asOf))}
        </time>
      </p>
      {history.items.length ? (
        <ul className="work-stack" aria-label={copy.kinds[kind]}>
          {history.items.map((row) => {
            const payment = row.kind === "payment";
            const invoiceId = payment ? row.invoiceId : row.id;
            const number =
              (payment ? row.invoiceNumber : row.number) ?? copy.unnumbered;
            return (
              <li
                key={row.id}
                className="min-w-0 space-y-2 rounded border border-border p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="break-all">{number}</strong>
                  <Badge>{copy.status[row.status]}</Badge>
                </div>
                <p>
                  <time dateTime={row.date}>
                    {date.format(new Date(row.date))}
                  </time>
                  {" · "}
                  {payment
                    ? copy.direction[row.direction]
                    : `${copy.documentKinds[row.documentKind]} · ${copy.direction[row.direction]}`}
                </p>
                <dl className="flex flex-wrap gap-x-6 gap-y-2">
                  <div>
                    <dt>{payment ? copy.allocated : copy.total}</dt>
                    <dd>
                      {formatMoney(
                        payment ? row.amountMicros : row.totalMicros,
                        row.currency,
                        locale,
                      )}
                    </dd>
                  </div>
                  {!payment && row.openAmountMicros !== null && (
                    <div>
                      <dt>{copy.outstanding}</dt>
                      <dd>
                        {formatMoney(
                          row.openAmountMicros,
                          row.currency,
                          locale,
                        )}
                      </dd>
                    </div>
                  )}
                  {!payment && row.dueDate && (
                    <div>
                      <dt>{copy.due}</dt>
                      <dd>
                        <time dateTime={row.dueDate}>
                          {date.format(new Date(row.dueDate))}
                        </time>
                      </dd>
                    </div>
                  )}
                </dl>
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  <AppLink
                    className="text-link inline-flex min-h-11 items-center"
                    aria-label={`${copy.openDocument} ${number}`}
                    href={invoiceHref(invoiceId)}
                  >
                    {copy.openDocument}
                  </AppLink>
                  {!payment && row.creditedInvoiceId && (
                    <AppLink
                      className="text-link inline-flex min-h-11 items-center"
                      href={invoiceHref(row.creditedInvoiceId)}
                    >
                      {copy.openCredited}
                    </AppLink>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <Empty title={copy.empty[kind]} />
      )}
      {(page > 1 || next) && (
        <div className="button-row">
          <Button
            type="button"
            variant="outline"
            disabled={page === 1}
            onClick={onPrevious}
          >
            {copy.previous}
          </Button>
          <span aria-live="polite">
            {copy.page} {page}
          </span>
          <Button
            type="button"
            variant="outline"
            disabled={!next}
            onClick={() => next && onNext(next)}
          >
            {copy.next}
          </Button>
        </div>
      )}
    </>
  );
}
