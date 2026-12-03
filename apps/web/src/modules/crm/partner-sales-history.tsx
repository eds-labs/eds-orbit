"use client";

import { useId, useState } from "react";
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
import { useShell } from "@/platform/shell/shell-context";
import { ResourceError } from "@/platform/ui/collection";

const kinds = ["offer", "order", "delivery", "invoice"] as const;
type Kind = (typeof kinds)[number];
type Cursor = { createdAt: string; id: string };
type History = {
  items: Array<
    Cursor & {
      reference: string;
      state: string | null;
      revision: number | null;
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
    empty: "Keine Belege dieser Art vorhanden",
    accepted: "Angenommen",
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
    empty: "There are no documents of this type",
    accepted: "Accepted",
    open: "Open",
    closed: "Closed",
    revision: "Revision",
    invoice: "Invoice PDF",
    previous: "Previous",
    next: "Next",
    page: "Page",
  },
};

export function PartnerSalesHistory({ partnerId }: { partnerId: string }) {
  const { locale, project, canEdit } = useWorkspace();
  const { modules } = useShell();
  const sales = modules.find((module) => module.id === "sales");
  const allowed =
    sales?.enabled &&
    (sales.access ? ["owner", "editor"].includes(sales.access) : canEdit);
  const [expanded, setExpanded] = useState(false);
  return (
    <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>{text[locale].title}</summary>
      {expanded &&
        (allowed ? (
          <SalesHistory
            key={`${project.id}:${partnerId}`}
            partnerId={partnerId}
          />
        ) : (
          <Alert>{text[locale].unavailable}</Alert>
        ))}
    </details>
  );
}

function SalesHistory({ partnerId }: { partnerId: string }) {
  const { locale, project } = useWorkspace();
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
        [403, 404].includes(error.status) ? (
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
                {kind === "invoice" && (
                  <a
                    className="text-link"
                    href={`/api${base}/invoices/${row.id}/pdf`}
                  >
                    {copy.invoice} {row.reference}
                  </a>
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
