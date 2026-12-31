"use client";

import { useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Button, Empty, Loading } from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import type { SalesOrderRevisionList } from "../../../../../packages/schemas/src/sales-order-revision";
import { financePath } from "./api";
import {
  OrderRevisionComparison,
  orderRevisionLabel,
} from "./order-revision-details";

export function OrderRevisionHistory({
  orderId,
  fallback = false,
}: {
  orderId: string;
  fallback?: boolean;
}) {
  const { locale } = useWorkspace();
  const [opened, setOpened] = useState(false);
  if (!fallback) return <RevisionList orderId={orderId} />;
  return (
    <details
      className="panel min-w-0"
      onToggle={(event) => setOpened(event.currentTarget.open)}
    >
      <summary className="cursor-pointer [font-weight:var(--ods-weight-semibold)]">
        {locale === "de" ? "Auftragshistorie" : "Order history"}
      </summary>
      {opened && (
        <div className="pt-ods-12">
          <RevisionList orderId={orderId} hideHeading />
        </div>
      )}
    </details>
  );
}

function RevisionList({
  orderId,
  hideHeading = false,
}: {
  orderId: string;
  hideHeading?: boolean;
}) {
  const { project, locale } = useWorkspace();
  const [page, setPage] = useState(1);
  const label = locale === "de" ? "Auftragshistorie" : "Order history";
  const path = `${financePath(project.id)}/sales/orders/${orderId}/revisions?page=${page}`;
  const result = useResource<SalesOrderRevisionList>(path);
  const data = result.path === path && !result.loading ? result.data : null;
  const error = result.errorPath === path ? result.error : null;
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: project.timezone ?? "UTC",
  });
  return (
    <section
      className="work-stack min-w-0"
      aria-label={label}
      data-testid="sales-order-revision-history"
    >
      {!hideHeading && <h3 className="[font-weight:var(--ods-weight-semibold)]">{label}</h3>}
      {error ? (
        <Alert kind="error">
          <p>
            {L(
              "Die Auftragshistorie konnte nicht geladen werden.",
              "Could not load the order history.",
            )}
          </p>
          <Button size="sm" variant="outline" onClick={result.refresh}>
            {L("Erneut versuchen", "Try again")}
          </Button>
        </Alert>
      ) : !data ? (
        <Loading label={L("Historie wird geladen …", "Loading history…")} />
      ) : !data.items.length ? (
        <Empty
          title={L(
            "Noch keine Änderungen oder Teilstornos",
            "No amendments or partial cancellations yet",
          )}
        />
      ) : (
        <>
          <ul className="work-stack min-w-0">
            {data.items.map((row) => (
              <RevisionEntry
                key={row.id}
                row={row}
                date={date}
                locale={locale}
              />
            ))}
          </ul>
          {(data.total > data.pageSize || data.page > 1) && (
            <nav
              className="flex flex-wrap items-center gap-ods-8"
              aria-label={L(
                "Seiten der Auftragshistorie",
                "Order history pages",
              )}
            >
              <Button
                size="sm"
                variant="outline"
                disabled={data.page <= 1}
                onClick={() => setPage(data.page - 1)}
              >
                {L("Vorherige", "Previous")}
              </Button>
              <span>
                {data.page} / {Math.ceil(data.total / data.pageSize)}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={data.page * data.pageSize >= data.total}
                onClick={() => setPage(data.page + 1)}
              >
                {L("Nächste", "Next")}
              </Button>
            </nav>
          )}
        </>
      )}
    </section>
  );
}

function RevisionEntry({
  row,
  date,
  locale,
}: {
  row: SalesOrderRevisionList["items"][number];
  date: Intl.DateTimeFormat;
  locale: "de" | "en";
}) {
  const [open, setOpen] = useState(false);
  return (
    <li className="panel min-w-0">
      <details onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary className="cursor-pointer break-words">
          <strong>Revision {row.revision}</strong>
          {" · "}
          {orderRevisionLabel(row.kind, locale)}
          {" · "}
          <time dateTime={row.createdAt}>
            {date.format(new Date(row.createdAt))}
          </time>
          {row.actorName && <span> · {row.actorName}</span>}
        </summary>
        <p className="pt-ods-8 [overflow-wrap:anywhere]">{row.reason}</p>
        {open && (
          <div className="pt-ods-12">
            <OrderRevisionComparison change={row} locale={locale} />
          </div>
        )}
      </details>
    </li>
  );
}
