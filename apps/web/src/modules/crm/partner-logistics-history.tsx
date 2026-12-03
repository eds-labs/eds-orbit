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
  Loading,
} from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import { accessReaches, moduleUsable } from "@/platform/shell/routes";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import { ResourceError } from "@/platform/ui/collection";
import { shippingText } from "@/platform/ui/customer-shipping-text";
import type {
  LogisticsPartnerHistory,
  LogisticsPartnerHistoryKind,
} from "../../../../../packages/schemas/src/logistics-partner-history";

const kinds = ["shipment", "return"] as const;
type Cursor = NonNullable<LogisticsPartnerHistory["next"]>;

const text = {
  de: {
    title: "Logistikhistorie",
    unavailable:
      "Die Logistikhistorie ist für dich in diesem Projekt nicht verfügbar.",
    kind: "Ansicht",
    kinds: { shipment: "Sendungen", return: "Retouren" },
    refresh: "Logistikhistorie aktualisieren",
    created: "Angelegt am",
    lastEvent: "Letztes Ereignis",
    received: "Eingegangen am",
    booking: "Transportbuchung",
    open: { shipment: "Sendung öffnen", return: "Retoure öffnen" },
    empty: {
      shipment: "Keine Sendungen vorhanden.",
      return: "Keine Retouren vorhanden.",
    },
    previous: "Vorherige Seite",
    next: "Nächste Seite",
    page: "Seite",
  },
  en: {
    title: "Logistics history",
    unavailable: "Logistics history is unavailable to you in this project.",
    kind: "View",
    kinds: { shipment: "Shipments", return: "Returns" },
    refresh: "Refresh Logistics history",
    created: "Created on",
    lastEvent: "Latest event",
    received: "Received on",
    booking: "Transport booking",
    open: { shipment: "Open shipment", return: "Open return" },
    empty: {
      shipment: "No shipments are available.",
      return: "No returns are available.",
    },
    previous: "Previous page",
    next: "Next page",
    page: "Page",
  },
};

export function PartnerLogisticsHistory({
  partnerId,
  collapsible = false,
}: {
  partnerId: string;
  collapsible?: boolean;
}) {
  const { locale, project } = useWorkspace();
  const logistics = useShell().modules.find(({ id }) => id === "logistics");
  const allowed =
    logistics &&
    moduleUsable(logistics) &&
    accessReaches(logistics.access, "editor");
  const [expanded, setExpanded] = useState(false);
  const title = text[locale].title;
  const content = allowed ? (
    <LogisticsHistory
      key={`${project.id}:${partnerId}:${logistics.access}`}
      partnerId={partnerId}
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

function LogisticsHistory({ partnerId }: { partnerId: string }) {
  const { locale, project } = useWorkspace();
  const copy = text[locale];
  const id = useId();
  const [kind, setKind] = useState<LogisticsPartnerHistoryKind>("shipment");
  const [cursors, setCursors] = useState<Array<Cursor | null>>([null]);
  const [revision, setRevision] = useState(0);
  const [visible, setVisible] = useState(true);
  const results = useRef<HTMLDivElement>(null);
  const cursor = cursors.at(-1);
  const query = new URLSearchParams({ kind, limit: "10" });
  if (cursor) {
    query.set("afterCreatedAt", cursor.createdAt);
    query.set("afterId", cursor.id);
  }
  const path = `/projects/${encodeURIComponent(project.id)}/finance/shipping/partners/${encodeURIComponent(partnerId)}/history?${query}`;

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
      <Field>
        <FieldLabel htmlFor={id}>{copy.kind}</FieldLabel>
        <select
          id={id}
          className="input"
          value={kind}
          onChange={(event) => {
            setKind(event.currentTarget.value as LogisticsPartnerHistoryKind);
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
      <div>
        <Button
          type="button"
          variant="outline"
          onClick={() => setRevision((value) => value + 1)}
        >
          {copy.refresh}
        </Button>
      </div>
      <div ref={results} tabIndex={-1} className="work-stack">
        {visible && (
          <LogisticsHistoryPage
            key={`${path}:${revision}`}
            path={path}
            partnerId={partnerId}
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
        )}
      </div>
    </div>
  );
}

function LogisticsHistoryPage({
  path,
  partnerId,
  kind,
  page,
  onNext,
  onPrevious,
}: {
  path: string;
  partnerId: string;
  kind: LogisticsPartnerHistoryKind;
  page: number;
  onNext: (cursor: Cursor) => void;
  onPrevious: () => void;
}) {
  const { locale, project } = useWorkspace();
  const { hrefOf } = useShell();
  const copy = text[locale];
  const resource = useResource<LogisticsPartnerHistory>(path);
  const { error, data: history } = resource;
  if (error)
    return [401, 403, 404].includes(error.status) ? (
      <Alert>{copy.unavailable}</Alert>
    ) : (
      <ResourceError error={error} retry={resource.refresh} />
    );
  if (!history || resource.loading) return <Loading />;

  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: project.timezone,
  });
  const timestamp = (value: string) => (
    <time dateTime={value}>{date.format(new Date(value))}</time>
  );
  const { next } = history;

  return (
    <>
      {history.items.length ? (
        <ul className="work-stack" aria-label={copy.kinds[kind]}>
          {history.items.map((row) => {
            const updated =
              row.kind === "shipment" ? row.lastEventAt : row.receivedAt;
            const label =
              row.kind === "shipment" ? copy.lastEvent : copy.received;
            const query = new URLSearchParams({
              partnerId,
              kind: row.kind,
              recordId: row.id,
            });
            return (
              <li
                key={row.id}
                className="min-w-0 space-y-2 rounded border border-border p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="break-all">{row.reference}</strong>
                  <Badge>{shippingText(row.state, locale === "de")}</Badge>
                </div>
                <dl className="flex flex-wrap gap-x-6 gap-y-2">
                  <div>
                    <dt>{copy.created}</dt>
                    <dd>{timestamp(row.createdAt)}</dd>
                  </div>
                  {updated && (
                    <div>
                      <dt>{label}</dt>
                      <dd>{timestamp(updated)}</dd>
                    </div>
                  )}
                  {row.kind === "shipment" &&
                    row.bookingState !== row.state && (
                      <div>
                        <dt>{copy.booking}</dt>
                        <dd>
                          {shippingText(row.bookingState, locale === "de")}
                        </dd>
                      </div>
                    )}
                </dl>
                <AppLink
                  className="text-link inline-flex min-h-11 items-center"
                  aria-label={`${copy.open[row.kind]} ${row.reference}`}
                  href={`${hrefOf("logistics-record")}?${query}`}
                >
                  {copy.open[row.kind]}
                </AppLink>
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
