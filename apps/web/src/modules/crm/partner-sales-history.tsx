"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Button,
  Empty,
  Field,
  FieldLabel,
  Input,
  Loading,
  Select,
} from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import {
  CommerceOrderSource,
  commercePartnerContextPath,
  commercePartnerText,
  useCommercePartnerRead,
} from "@/platform/commerce/partner-source";
import { accessReaches, moduleUsable } from "@/platform/shell/routes";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import { ResourceError } from "@/platform/ui/collection";
import {
  appendCustomerSalesContext,
  CustomerSalesDocumentNavigation,
  type PartnerSalesHistoryReturnContext,
} from "@/platform/ui/partner-sales-navigation";
import {
  SalesInvoiceSettlementPanel,
  useSalesSettlementFinanceRead,
} from "@/platform/ui/sales-invoice-settlement";
import type {
  SalesPartnerDocumentKind,
  SalesPartnerHistory,
} from "../../../../../packages/schemas/src/sales-partner-history";
import type { CommercePartnerChannelPage } from "../../../../../packages/schemas/src/commerce-partner-history";
import styles from "./partner-sales-history.module.css";

const kinds = [
  "all",
  "offer",
  "order",
  "delivery",
  "invoice",
  "correction",
] as const;
type Kind = (typeof kinds)[number];
type Cursor = NonNullable<SalesPartnerHistory["next"]>;
type Row = SalesPartnerHistory["items"][number] & {
  kind: SalesPartnerDocumentKind;
};

type CommerceFilters = {
  origin: NonNullable<Row["origin"]> | "";
  channelId: string;
  externalOrderNumber: string;
};
type Filters = CommerceFilters & { kind: Kind; q: string; from: string; to: string };
const emptyCommerceFilters: CommerceFilters = {
  origin: "",
  channelId: "",
  externalOrderNumber: "",
};

const origins = ["orbit", "shop", "marketplace"] as const;
type Channel = CommercePartnerChannelPage["items"][number];
type Visit = {
  filters: Filters;
  cursors: Array<Cursor | null>;
  inspected: string | null;
  opener: string;
};

// In-memory presentation state only. The customer record and its rows are
// always read again from their authorized native endpoints after navigation.
const visits = new Map<string, Visit>();
const rowKey = ({ kind, id }: Row) => `${kind}:${id}`;

const text = {
  de: {
    title: "Vertriebshistorie",
    table: "Verkaufsbelege",
    unavailable:
      "Die Vertriebshistorie ist für dich in diesem Projekt nicht verfügbar.",
    kind: "Belegart",
    kinds: {
      all: "Alle Belege",
      offer: "Angebote",
      order: "Aufträge",
      delivery: "Lieferscheine",
      invoice: "Rechnungen",
      correction: "Korrekturen",
    },
    singular: {
      offer: "Angebot",
      order: "Auftrag",
      delivery: "Lieferschein",
      invoice: "Rechnung",
      correction: "Korrektur",
    },
    links: {
      offer: "Angebot öffnen",
      order: "Auftrag öffnen",
      delivery: "Lieferschein öffnen",
      invoice: "Rechnung öffnen",
      correction: "Korrektur öffnen",
    },
    empty: "Keine passenden Verkaufsbelege vorhanden",
    states: {
      accepted: "Angenommen",
      draft: "Entwurf",
      open: "Offen",
      closed: "Geschlossen",
      released: "Freigegeben",
      posted: "Gebucht",
      issued: "Ausgestellt",
      rejected: "Abgelehnt",
      superseded: "Ersetzt",
      expired: "Abgelaufen",
    },
    revision: "Revision",
    invoice: "Rechnung als PDF",
    previous: "Zurück",
    next: "Weiter",
    page: "Seite",
    pagination: "Seiten der Verkaufsbelege",
    search: "Verkaufsbelege suchen",
    searchAction: "Suchen",
    anyOrigin: "Alle Herkünfte",
    anyChannel: "Alle Verkaufskanäle",
    selectedChannel: "Ausgewählter Verkaufskanal",
    moreChannels: "Weitere Verkaufskanäle laden",
    channelFailed: "Verkaufskanäle konnten nicht geladen werden.",
    commerceUnavailable: "E-Commerce-Daten sind für dich in diesem Projekt nicht verfügbar.",
    from: "Von",
    to: "Bis",
    invalidRange: "Das Enddatum muss am oder nach dem Startdatum liegen.",
    reference: "Belegnummer",
    date: "Datum",
    status: "Status",
    payment: "Zahlungsstatus",
    action: "Aktionen",
    inspect: "Auftrag ansehen",
    preview: "Auftrags-Schnellansicht",
    closePreview: "Schnellansicht schließen",
  },
  en: {
    title: "Sales history",
    table: "Sales documents",
    unavailable: "Sales history is unavailable to you in this project.",
    kind: "Document type",
    kinds: {
      all: "All documents",
      offer: "Offers",
      order: "Orders",
      delivery: "Delivery notes",
      invoice: "Invoices",
      correction: "Corrections",
    },
    singular: {
      offer: "Offer",
      order: "Order",
      delivery: "Delivery note",
      invoice: "Invoice",
      correction: "Correction",
    },
    links: {
      offer: "Open offer",
      order: "Open order",
      delivery: "Open delivery note",
      invoice: "Open invoice",
      correction: "Open correction",
    },
    empty: "No sales documents match these filters",
    states: {
      accepted: "Accepted",
      draft: "Draft",
      open: "Open",
      closed: "Closed",
      released: "Released",
      posted: "Posted",
      issued: "Issued",
      rejected: "Rejected",
      superseded: "Superseded",
      expired: "Expired",
    },
    revision: "Revision",
    invoice: "Invoice PDF",
    previous: "Previous",
    next: "Next",
    page: "Page",
    pagination: "Sales document pages",
    search: "Search sales documents",
    searchAction: "Search",
    anyOrigin: "All origins",
    anyChannel: "All sales channels",
    selectedChannel: "Selected sales channel",
    moreChannels: "Load more sales channels",
    channelFailed: "Could not load sales channels.",
    commerceUnavailable: "E-commerce data is unavailable to you in this project.",
    from: "From",
    to: "To",
    invalidRange: "The end date must be on or after the start date.",
    reference: "Document number",
    date: "Date",
    status: "Status",
    payment: "Payment status",
    action: "Actions",
    inspect: "Inspect order",
    preview: "Order preview",
    closePreview: "Close preview",
  },
} as const;

export function PartnerSalesHistory({
  partnerId,
  collapsible = true,
  returnContext,
}: {
  partnerId: string;
  collapsible?: boolean;
  returnContext?: PartnerSalesHistoryReturnContext;
}) {
  const { identity, locale, project, revision } = useWorkspace();
  const sales = useShell().modules.find(({ id }) => id === "sales");
  const financeRead = useSalesSettlementFinanceRead();
  const commerceRead = useCommercePartnerRead();
  const allowed =
    sales && moduleUsable(sales) && accessReaches(sales.access, "editor");
  const [expanded, setExpanded] = useState(false);
  const scope = [
    identity.user.id,
    project.workspaceId,
    project.id,
    partnerId,
    returnContext?.id ?? "partner",
    returnContext?.mode ?? (collapsible ? "compact" : "record"),
  ].join(":");
  const { title, unavailable } = text[locale];
  const content = allowed ? (
    <SalesHistory
      key={`${scope}:${sales.access}:${financeRead}:${commerceRead}:${revision}`}
      scope={scope}
      partnerId={partnerId}
      compact={collapsible}
      commerceRead={commerceRead}
      returnContext={returnContext}
    />
  ) : (
    <Alert>{unavailable}</Alert>
  );

  return collapsible ? (
    <details
      data-testid="partner-sales-history"
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary className="min-h-11 cursor-pointer px-5 py-3">{title}</summary>
      {expanded && <div className="px-5 pb-5">{content}</div>}
    </details>
  ) : (
    <section
      aria-label={title}
      className="min-w-0"
      data-testid="partner-sales-history"
    >
      {content}
    </section>
  );
}

function SalesHistory({
  scope,
  partnerId,
  compact,
  commerceRead,
  returnContext,
}: {
  scope: string;
  partnerId: string;
  compact: boolean;
  commerceRead: boolean;
  returnContext?: PartnerSalesHistoryReturnContext;
}) {
  const { locale, project } = useWorkspace();
  const { hrefOf, salesOrderQuick: OrderQuick } = useShell();
  const financeRead = useSalesSettlementFinanceRead();
  const copy = text[locale];
  const filterId = useId();
  const previewId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const preview = useRef<HTMLElement>(null);
  const previewOpener = useRef<HTMLButtonElement>(null);
  const focusPreview = useRef(false);
  const [initial] = useState(() => visits.get(scope));
  const returnFocus = useRef(initial?.opener);
  const correctionUnavailable =
    initial?.filters.kind === "correction" && !financeRead;
  const commerceUnavailable = Boolean(
    !commerceRead &&
      initial &&
      (initial.filters.origin || initial.filters.channelId || initial.filters.externalOrderNumber),
  );
  const reset = correctionUnavailable || commerceUnavailable;
  const [filters, setFilters] = useState<Filters>(() => {
    if (!initial)
      return {
        ...emptyCommerceFilters,
        kind: returnContext ? "all" : "order",
        q: "",
        from: "",
        to: "",
      };
    return {
      ...initial.filters,
      ...(!commerceRead && emptyCommerceFilters),
      ...(correctionUnavailable ? { kind: "all" } : {}),
    };
  });
  const [draftFilter, setDraftFilter] = useState(() => ({
    q: filters.q,
    from: filters.from,
    to: filters.to,
    origin: filters.origin,
    channelId: filters.channelId,
    externalOrderNumber: filters.externalOrderNumber,
  }));
  const [cursors, setCursors] = useState<Array<Cursor | null>>(
    reset ? [null] : (initial?.cursors ?? [null]),
  );
  const [inspected, setInspected] = useState(reset ? null : initial?.inspected ?? null);
  const [invalidRange, setInvalidRange] = useState(false);
  const [visible, setVisible] = useState(true);
  const [commerceRejected, setCommerceRejected] = useState(false);
  const cursor = cursors.at(-1);
  const { kind } = filters;
  const showCommerce = commerceRead && !commerceRejected && (kind === "all" || kind === "order");
  const sourceCopy = commercePartnerText[locale];
  const query = new URLSearchParams({ kind, details: "1", limit: "10" });
  if (filters.q) query.set("q", filters.q);
  if (filters.from) query.set("from", filters.from);
  if (filters.to) query.set("to", filters.to);
  if (showCommerce) {
    if (filters.origin) query.set("origin", filters.origin);
    if (filters.channelId) query.set("channelId", filters.channelId);
    if (filters.externalOrderNumber)
      query.set("externalOrderNumber", filters.externalOrderNumber);
  }
  if (cursor) {
    query.set("afterCreatedAt", cursor.createdAt);
    query.set("afterId", cursor.id);
    if (kind === "all" && cursor.kind) query.set("afterKind", cursor.kind);
  }
  const base = `/projects/${encodeURIComponent(project.id)}/finance/sales`;
  const path = `${base}/partners/${encodeURIComponent(partnerId)}/history?${query}`;
  const resource = useResource<SalesPartnerHistory>(visible ? path : null);
  const history =
    visible && resource.path === path && !resource.loading
      ? resource.data
      : null;
  const error = visible && resource.errorPath === path ? resource.error : null;
  useEffect(() => {
    if (error?.code !== "SALES_ORDER_SOURCE_UNAVAILABLE") return;
    visits.delete(scope);
    setCommerceRejected(true);
    setFilters((previous) => ({ ...previous, ...emptyCommerceFilters }));
    setDraftFilter((previous) => ({ ...previous, ...emptyCommerceFilters }));
    setCursors([null]);
    setInspected(null);
  }, [error, scope]);
  const next = history?.next;
  const rows: Row[] =
    history?.items.flatMap((row) => {
      const rowKind = row.kind ?? (kind === "all" ? undefined : kind);
      return rowKind && (financeRead || rowKind !== "correction")
        ? [
            {
              ...row,
              kind: rowKind,
              reference:
                rowKind === "order" && row.state === "draft"
                  ? (row.draftReference ?? row.reference)
                  : row.reference,
            },
          ]
        : [];
    }) ?? [];
  const selected = rows.find(
    (row) => row.kind === "order" && row.id === inspected,
  );
  const refresh = resource.refresh;
  useEffect(() => {
    const updateVisibility = () =>
      setVisible(document.visibilityState === "visible");
    updateVisibility();
    document.addEventListener("visibilitychange", updateVisibility);
    window.addEventListener("focus", refresh);
    return () => {
      document.removeEventListener("visibilitychange", updateVisibility);
      window.removeEventListener("focus", refresh);
    };
  }, [refresh]);

  useEffect(() => {
    const key = returnFocus.current;
    if (!key || !history) return;
    returnFocus.current = undefined;
    const active = document.activeElement;
    // The returned rows can arrive after the user has focused another control.
    if (
      active instanceof HTMLElement &&
      active !== document.body &&
      active.tabIndex >= 0
    )
      return;
    const link = Array.from(
      panel.current?.querySelectorAll<HTMLElement>("[data-history-opener]") ??
        [],
    ).find((element) => element.dataset.historyOpener === key);
    (link ?? search.current)?.focus();
  }, [history]);

  const selectedOrderId = selected?.id;
  useEffect(() => {
    if (!selectedOrderId || !focusPreview.current) return;
    focusPreview.current = false;
    preview.current?.focus();
  }, [selectedOrderId]);

  const recordDate = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: project.timezone,
  });
  const calendarDate = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  });
  const labels = copy.states as Record<string, string>;
  const page = cursors.length;

  function changeFilters(value: Filters) {
    setFilters(
      value.kind === "all" || value.kind === "order"
        ? value
        : { ...value, ...emptyCommerceFilters },
    );
    setCursors([null]);
    setInspected(null);
  }

  function submitFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const invalid = Boolean(
      draftFilter.from && draftFilter.to && draftFilter.to < draftFilter.from,
    );
    setInvalidRange(invalid);
    if (invalid) return;
    changeFilters({
      kind,
      ...draftFilter,
      q: draftFilter.q.trim(),
      externalOrderNumber: draftFilter.externalOrderNumber.trim(),
    });
  }

  function remember(row: Row, opener: "record" | "preview" = "record") {
    visits.delete(scope);
    if (visits.size >= 24) {
      const oldest = visits.keys().next().value;
      if (oldest) visits.delete(oldest);
    }
    visits.set(scope, {
      filters,
      cursors,
      inspected,
      opener: `${opener}:${rowKey(row)}`,
    });
  }

  function documentHref(row: Row) {
    if (row.kind === "correction" && !row.originalInvoiceId) return undefined;
    const params = new URLSearchParams({
      kind: row.kind === "correction" ? "invoice" : row.kind,
      id: row.kind === "correction" ? row.originalInvoiceId! : row.id,
    });
    if (row.kind === "correction") params.set("correction", row.id);
    if (row.kind === "order" && row.state === "draft")
      params.set("mode", "edit");
    if (returnContext) appendCustomerSalesContext(params, returnContext);
    return `${hrefOf("sales-record")}?${params}`;
  }

  function actions(row: Row) {
    const href = documentHref(row);
    return (
      <div className={styles.actions}>
        {href && (
          <AppLink
            className="text-link break-words"
            href={href}
            data-history-opener={`record:${rowKey(row)}`}
            onNavigate={() => remember(row)}
            prefetch={false}
          >
            {copy.links[row.kind]} {row.reference}
          </AppLink>
        )}
        {row.kind === "invoice" && (
          <a
            className="text-link break-words"
            href={`/api${base}/invoices/${row.id}/pdf`}
          >
            {copy.invoice} {row.reference}
          </a>
        )}
        {OrderQuick && row.kind === "order" && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-history-opener={`preview:${rowKey(row)}`}
            aria-controls={previewId}
            aria-expanded={selected?.id === row.id}
            onClick={(event) => {
              previewOpener.current = event.currentTarget;
              focusPreview.current = inspected !== row.id;
              setInspected(inspected === row.id ? null : row.id);
            }}
          >
            {copy.inspect} {row.reference}
          </Button>
        )}
      </div>
    );
  }

  function displayDate(row: Row) {
    const day = row.documentDate;
    return (
      <time dateTime={day ?? row.createdAt}>
        {day
          ? calendarDate.format(new Date(`${day}T00:00:00Z`))
          : recordDate.format(new Date(row.createdAt))}
      </time>
    );
  }

  const showPayments = financeRead && (kind === "all" || kind === "invoice");
  return (
    <div className="work-stack min-w-0" ref={panel}>
      <form className={styles.filters} onSubmit={submitFilters}>
        <Field>
          <FieldLabel htmlFor={filterId + "-kind"}>{copy.kind}</FieldLabel>
          <select
            className="input"
            id={filterId + "-kind"}
            value={kind}
            onChange={(event) => {
              const type = kinds.find(
                (option) => option === event.currentTarget.value,
              );
              if (!type) return;
              if (type !== "all" && type !== "order")
                setDraftFilter((current) => ({ ...current, ...emptyCommerceFilters }));
              changeFilters({ ...filters, kind: type });
            }}
          >
            {kinds
              .filter((value) => financeRead || value !== "correction")
              .map((value) => (
                <option key={value} value={value}>
                  {copy.kinds[value]}
                </option>
              ))}
          </select>
        </Field>
        <Field>
          <FieldLabel htmlFor={filterId + "-q"}>{copy.search}</FieldLabel>
          <Input
            id={filterId + "-q"}
            type="search"
            maxLength={160}
            value={draftFilter.q}
            ref={search}
            onChange={(event) =>
              setDraftFilter({ ...draftFilter, q: event.currentTarget.value })
            }
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={filterId + "-from"}>{copy.from}</FieldLabel>
          <Input
            id={filterId + "-from"}
            type="date"
            value={draftFilter.from}
            onChange={(event) =>
              setDraftFilter({
                ...draftFilter,
                from: event.currentTarget.value,
              })
            }
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={filterId + "-to"}>{copy.to}</FieldLabel>
          <Input
            id={filterId + "-to"}
            type="date"
            value={draftFilter.to}
            onChange={(event) =>
              setDraftFilter({ ...draftFilter, to: event.currentTarget.value })
            }
          />
        </Field>
        {showCommerce && (
          <>
            <Field>
              <FieldLabel htmlFor={filterId + "-origin"}>{sourceCopy.origin}</FieldLabel>
              <Select
                id={filterId + "-origin"}
                value={draftFilter.origin}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  setDraftFilter({
                    ...draftFilter,
                    origin: origins.find((option) => option === value) ?? "",
                  });
                }}
              >
                <option value="">{copy.anyOrigin}</option>
                {origins.map((origin) => (
                  <option value={origin} key={origin}>{sourceCopy.origins[origin]}</option>
                ))}
              </Select>
            </Field>
            <CommerceChannelFilter
              id={filterId + "-channel"}
              partnerId={partnerId}
              value={draftFilter.channelId}
              onChange={(channelId) => setDraftFilter({ ...draftFilter, channelId })}
            />
            <Field>
              <FieldLabel htmlFor={filterId + "-external-number"}>{sourceCopy.orderNumber}</FieldLabel>
              <Input
                id={filterId + "-external-number"}
                type="search"
                maxLength={160}
                value={draftFilter.externalOrderNumber}
                onChange={(event) =>
                  setDraftFilter({ ...draftFilter, externalOrderNumber: event.currentTarget.value })
                }
              />
            </Field>
          </>
        )}
        <Button type="submit">{copy.searchAction}</Button>
      </form>
      {invalidRange && <Alert kind="error">{copy.invalidRange}</Alert>}
      {commerceRejected && <Alert>{copy.commerceUnavailable}</Alert>}
      {error ? (
        [401, 403, 404].includes(error.status) ? (
          <Alert>{copy.unavailable}</Alert>
        ) : (
          <ResourceError error={error} retry={refresh} />
        )
      ) : history ? (
        rows.length ? (
          compact ? (
            <ul className="work-stack">
              {rows.map((row) => (
                <li key={rowKey(row)} className="work-stack min-w-0">
                  <strong className="break-all">{row.reference}</strong>
                  <span>
                    {copy.singular[row.kind]} · {displayDate(row)}
                    {row.revision !== null &&
                      ` · ${copy.revision} ${row.revision}`}
                    {row.state &&
                      labels[row.state] &&
                      ` · ${labels[row.state]}`}
                  </span>
                  {showCommerce && row.kind === "order" && <CommerceOrderSource {...row} />}
                  {actions(row)}
                  {row.kind === "invoice" && row.settlement && (
                    <SalesInvoiceSettlementPanel settlement={row.settlement} />
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <div
              className="table-wrap max-w-full"
              role="region"
              aria-label={copy.table}
              tabIndex={0}
            >
              <table
                className={`table-plain-head ${styles.table}`}
                aria-label={copy.table}
                role="table"
                data-testid="partner-sales-history-table"
              >
                <thead role="rowgroup">
                  <tr role="row">
                    <th scope="col" role="columnheader">
                      {copy.reference}
                    </th>
                    <th scope="col" role="columnheader" className={styles.kind}>
                      {copy.kind}
                    </th>
                    <th scope="col" role="columnheader" className={styles.date}>
                      {copy.date}
                    </th>
                    <th
                      scope="col"
                      role="columnheader"
                      className={styles.status}
                    >
                      {copy.status}
                    </th>
                    {showPayments && (
                      <th
                        scope="col"
                        role="columnheader"
                        className={styles.payment}
                      >
                        {copy.payment}
                      </th>
                    )}
                    <th
                      scope="col"
                      role="columnheader"
                      className={styles.action}
                    >
                      {copy.action}
                    </th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {rows.map((row) => (
                    <tr
                      role="row"
                      key={rowKey(row)}
                      data-selected={
                        selected?.id === row.id && row.kind === "order"
                      }
                    >
                      <th
                        scope="row"
                        role="rowheader"
                        className={styles.reference}
                      >
                        {row.reference}
                        {row.revision !== null && (
                          <small className="block">
                            {copy.revision} {row.revision}
                          </small>
                        )}
                        {showCommerce && row.kind === "order" && <CommerceOrderSource {...row} />}
                      </th>
                      <td role="cell">
                        <span aria-hidden="true" className={styles.mobileLabel}>
                          {copy.kind}
                        </span>
                        {copy.singular[row.kind]}
                      </td>
                      <td role="cell">
                        <span aria-hidden="true" className={styles.mobileLabel}>
                          {copy.date}
                        </span>
                        {displayDate(row)}
                      </td>
                      <td role="cell" className={styles.status}>
                        <span aria-hidden="true" className={styles.mobileLabel}>
                          {copy.status}
                        </span>
                        {(row.state && labels[row.state]) || "—"}
                      </td>
                      {showPayments && (
                        <td role="cell" className={styles.payment}>
                          {row.kind === "invoice" && row.settlement ? (
                            <SalesInvoiceSettlementPanel
                              settlement={row.settlement}
                            />
                          ) : (
                            "—"
                          )}
                        </td>
                      )}
                      <td role="cell" className={styles.action}>
                        {actions(row)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : (
          <Empty title={copy.empty} />
        )
      ) : visible ? (
        <Loading />
      ) : null}
      {(page > 1 || next) && (
        <nav className="button-row" aria-label={copy.pagination}>
          <Button
            type="button"
            variant="outline"
            disabled={page === 1 || !history}
            onClick={() => {
              setInspected(null);
              setCursors((pages) => pages.slice(0, -1));
            }}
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
            onClick={() => {
              if (!next) return;
              setInspected(null);
              setCursors((pages) => [...pages, next]);
            }}
          >
            {copy.next}
          </Button>
        </nav>
      )}
      <div id={previewId}>
        {selected && OrderQuick && (
          <section
            aria-label={copy.preview}
            className="work-stack min-w-0 rounded-lg border p-3"
            tabIndex={-1}
            ref={preview}
          >
            <div className="button-row justify-end">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setInspected(null);
                  (previewOpener.current ?? search.current)?.focus();
                }}
              >
                {copy.closePreview}
              </Button>
            </div>
            <CustomerSalesDocumentNavigation
              context={returnContext}
              beforeOpen={() => remember(selected, "preview")}
            >
              <OrderQuick
                key={selected.id}
                id={selected.id}
                mode="quick"
                onUpdated={refresh}
              />
            </CustomerSalesDocumentNavigation>
          </section>
        )}
      </div>
    </div>
  );
}

function CommerceChannelFilter({
  id,
  partnerId,
  value,
  onChange,
}: {
  id: string;
  partnerId: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const { locale, project } = useWorkspace();
  const copy = text[locale];
  const [after, setAfter] = useState<string | null>(null);
  const [previous, setPrevious] = useState<Channel[]>([]);
  const path = commercePartnerContextPath(project.id, partnerId, "channels", after);
  const resource = useResource<CommercePartnerChannelPage>(path);
  const page = resource.path === path && !resource.loading ? resource.data : null;
  const error = resource.errorPath === path && resource.error;
  const denied = error && [401, 403, 404].includes(error.status);
  const items = denied ? [] : [...previous, ...(page?.items ?? [])];
  const missing = Boolean(value && !items.some(({ id: channelId }) => channelId === value));

  return (
    <Field>
      <FieldLabel htmlFor={id}>{commercePartnerText[locale].channel}</FieldLabel>
      <Select
        id={id}
        disabled={Boolean(denied) || (!items.length && !value)}
        value={denied ? "" : value}
        onChange={(event) => onChange(event.currentTarget.value)}
      >
        <option value="">{copy.anyChannel}</option>
        {!denied && missing && <option value={value}>{copy.selectedChannel}</option>}
        {items.map((channel) => (
          <option value={channel.id} key={channel.id}>
            {channel.name} · {channel.account.name}
          </option>
        ))}
      </Select>
      {page?.next && !denied && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            setPrevious(items);
            setAfter(page.next);
          }}
        >
          {copy.moreChannels}
        </Button>
      )}
      {error && !denied && (
        <Alert kind="error">
          <p>{copy.channelFailed}</p>
          <Button type="button" size="sm" variant="outline" onClick={resource.refresh}>
            {locale === "de" ? "Erneut versuchen" : "Try again"}
          </Button>
        </Alert>
      )}
    </Field>
  );
}
