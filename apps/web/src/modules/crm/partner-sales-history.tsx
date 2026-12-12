"use client";

import { useEffect, useId, useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Button,
  Empty,
  Field,
  FieldLabel,
  Loading,
} from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import { accessReaches, moduleUsable } from "@/platform/shell/routes";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import { ResourceError } from "@/platform/ui/collection";
import {
  SalesInvoiceSettlementPanel,
  useSalesSettlementFinanceRead,
} from "@/platform/ui/sales-invoice-settlement";
import type { SalesInvoiceSettlement } from "../../../../../packages/schemas/src/sales-settlement";

const kinds = ["offer", "order", "delivery", "invoice"] as const;
type Kind = (typeof kinds)[number];
type Cursor = { createdAt: string; id: string };
type History = {
  items: Array<
    Cursor & {
      reference: string;
      state: string | null;
      revision: number | null;
      settlement?: SalesInvoiceSettlement;
    }
  >;
  next: Cursor | null;
};

const text = {
  de: {
    title: "Vertriebshistorie",
    unavailable:
      "Die Vertriebshistorie ist für dich in diesem Projekt nicht verfügbar.",
    kind: "Belegart",
    kinds: {
      offer: "Angebote",
      order: "Aufträge",
      delivery: "Lieferscheine",
      invoice: "Rechnungen",
    },
    links: {
      offer: "Angebot öffnen",
      order: "Auftrag öffnen",
      delivery: "Lieferschein öffnen",
      invoice: "Rechnung öffnen",
    },
    empty: "Keine Belege dieser Art vorhanden",
    accepted: "Angenommen",
    draft: "Entwurf",
    open: "Offen",
    closed: "Geschlossen",
    revision: "Revision",
    invoice: "Rechnung als PDF",
    previous: "Zurück",
    next: "Weiter",
    page: "Seite",
  },
  en: {
    title: "Sales history",
    unavailable: "Sales history is unavailable to you in this project.",
    kind: "Document type",
    kinds: {
      offer: "Offers",
      order: "Orders",
      delivery: "Delivery notes",
      invoice: "Invoices",
    },
    links: {
      offer: "Open offer",
      order: "Open order",
      delivery: "Open delivery note",
      invoice: "Open invoice",
    },
    empty: "There are no documents of this type",
    accepted: "Accepted",
    draft: "Draft",
    open: "Open",
    closed: "Closed",
    revision: "Revision",
    invoice: "Invoice PDF",
    previous: "Previous",
    next: "Next",
    page: "Page",
  },
};

export function PartnerSalesHistory({
  partnerId,
  collapsible = true,
}: {
  partnerId: string;
  collapsible?: boolean;
}) {
  const { locale, project, revision } = useWorkspace();
  const sales = useShell().modules.find(({ id }) => id === "sales");
  const financeRead = useSalesSettlementFinanceRead();
  const allowed =
    sales && moduleUsable(sales) && accessReaches(sales.access, "editor");
  const [expanded, setExpanded] = useState(false);
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const updateVisibility = () =>
      setVisible(document.visibilityState === "visible");
    updateVisibility();
    document.addEventListener("visibilitychange", updateVisibility);
    return () =>
      document.removeEventListener("visibilitychange", updateVisibility);
  }, []);

  const { title, unavailable } = text[locale];
  const content = allowed ? (
    visible && (
      <SalesHistory
        key={`${project.id}:${partnerId}:${sales.access}:${financeRead}:${revision}`}
        partnerId={partnerId}
      />
    )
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
    <section aria-label={title} data-testid="partner-sales-history">
      {content}
    </section>
  );
}

function SalesHistory({ partnerId }: { partnerId: string }) {
  const { locale, project } = useWorkspace();
  const { hrefOf } = useShell();
  const copy = text[locale];
  const kindId = useId();
  const [kind, setKind] = useState<Kind>("order");
  const [cursors, setCursors] = useState<Array<Cursor | null>>([null]);
  const cursor = cursors.at(-1);
  const query = new URLSearchParams({ kind, limit: "10" });
  if (cursor) {
    query.set("afterCreatedAt", cursor.createdAt);
    query.set("afterId", cursor.id);
  }
  const base = `/projects/${project.id}/finance/sales`;
  const path = `${base}/partners/${partnerId}/history?${query}`;
  const resource = useResource<History>(path);
  const history =
    resource.path === path && !resource.loading ? resource.data : null;
  const error = resource.errorPath === path ? resource.error : null;
  const next = history?.next;
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: project.timezone,
  });
  const states: Record<string, string> = {
    accepted: copy.accepted,
    draft: copy.draft,
    open: copy.open,
    closed: copy.closed,
  };
  return (
    <div className="work-stack">
      <Field>
        <FieldLabel htmlFor={kindId}>{copy.kind}</FieldLabel>
        <select
          id={kindId}
          className="input"
          value={kind}
          onChange={(event) => {
            setKind(event.currentTarget.value as Kind);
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
      {error ? (
        [401, 403, 404].includes(error.status) ? (
          <Alert>{copy.unavailable}</Alert>
        ) : (
          <ResourceError error={error} retry={resource.refresh} />
        )
      ) : history ? (
        history.items.length ? (
          <ul className="work-stack">
            {history.items.map((row) => (
              <li key={row.id} className="work-stack">
                <strong className="break-all">{row.reference}</strong>
                <span>
                  <time dateTime={row.createdAt}>
                    {date.format(new Date(row.createdAt))}
                  </time>
                  {row.revision !== null &&
                    ` · ${copy.revision} ${row.revision}`}
                  {row.state && states[row.state] && ` · ${states[row.state]}`}
                </span>
                <AppLink
                  className="text-link break-words"
                  href={`${hrefOf("sales-record")}?${new URLSearchParams({ kind, id: row.id })}`}
                >
                  {copy.links[kind]} {row.reference}
                </AppLink>
                {kind === "invoice" && (
                  <a
                    className="text-link"
                    href={`/api${base}/invoices/${row.id}/pdf`}
                  >
                    {copy.invoice} {row.reference}
                  </a>
                )}
                {kind === "invoice" && row.settlement && (
                  <SalesInvoiceSettlementPanel settlement={row.settlement} />
                )}
              </li>
            ))}
          </ul>
        ) : (
          <Empty title={copy.empty} />
        )
      ) : (
        <Loading />
      )}
      {(cursors.length > 1 || next) && (
        <div className="button-row">
          <Button
            type="button"
            variant="outline"
            disabled={cursors.length === 1}
            onClick={() => setCursors((pages) => pages.slice(0, -1))}
          >
            {copy.previous}
          </Button>
          <span aria-live="polite">
            {copy.page} {cursors.length}
          </span>
          <Button
            type="button"
            variant="outline"
            disabled={!next}
            onClick={() => next && setCursors((pages) => [...pages, next])}
          >
            {copy.next}
          </Button>
        </div>
      )}
    </div>
  );
}
