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
import { useResource, when } from "@/lib/api";
import { useDocumentVisible } from "@/lib/use-document-visible";
import { accessReaches, moduleUsable } from "@/platform/shell/routes";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import { ResourceError } from "@/platform/ui/collection";
import type {
  PurchasingPartnerOrders,
  PurchasingPartnerPriceHistory,
  PurchasingPartnerReliability,
} from "../../../../../packages/schemas/src/purchasing-partner-history";

type Kind = "orders" | "prices" | "reliability";
type Period = { from: string; through: string };
type Cursor = { id: string; day?: string; issuedAt?: string };
type History = PurchasingPartnerOrders | PurchasingPartnerPriceHistory;

const sections = {
  orders: ["Bestellungen", "Purchase orders"],
  reliability: ["Lieferzuverlässigkeit", "Delivery reliability"],
  prices: ["Preisentwicklung", "Price history"],
} as const;

const statuses = {
  open: ["Offen", "Open"],
  partial: ["Teilweise erhalten", "Partially received"],
  completed: ["Vollständig erhalten", "Completed"],
  cancelled: ["Storniert", "Cancelled"],
} as const;

const metrics = {
  eligibleOrders: ["Bewertete Bestellungen", "Eligible orders"],
  onTimeOrders: ["Pünktlich vollständig", "Complete on time"],
  lateOrders: ["Verspätet vollständig", "Complete late"],
  overduePartialOrders: [
    "Überfällig, teilweise erhalten",
    "Overdue, partially received",
  ],
  overdueUnreceivedOrders: ["Überfällig, kein Eingang", "Overdue, no receipt"],
  excludedCancelledOrders: [
    "Stornierte Bestellungen im Zeitraum",
    "Cancelled orders in period",
  ],
  excludedUndatedOrders: [
    "Bestellungen ohne Zusage insgesamt",
    "All orders without a promise",
  ],
} as const;

export function PartnerPurchasingHistory({ partnerId }: { partnerId: string }) {
  const { project, locale, revision } = useWorkspace();
  const purchasing = useShell().modules.find(({ id }) => id === "purchasing");
  if (
    !purchasing ||
    !moduleUsable(purchasing) ||
    !accessReaches(purchasing.access, "editor")
  )
    return <PurchasingUnavailable locale={locale} />;

  return (
    <PurchasingHistory
      key={`${project.id}:${partnerId}:${purchasing.access}:${revision}`}
      partnerId={partnerId}
    />
  );
}

function PurchasingUnavailable({ locale }: { locale: string }) {
  return (
    <Alert>
      {locale === "de"
        ? "Die Einkaufsdaten sind für diesen Partner nicht verfügbar."
        : "Purchasing data is unavailable for this partner."}
    </Alert>
  );
}

function PurchasingHistory({ partnerId }: { partnerId: string }) {
  const { project, locale } = useWorkspace();
  const visible = useDocumentVisible();
  const language = locale === "de" ? 0 : 1;
  const id = useId();
  const [kind, setKind] = useState<Kind>("orders");
  const [period, setPeriod] = useState<Period>({ from: "", through: "" });
  const base = `/projects/${project.id}/purchasing/partners/${partnerId}/${kind}`;
  const filters = new URLSearchParams();
  if (kind !== "orders") {
    if (period.from) filters.set("from", period.from);
    if (period.through) filters.set("through", period.through);
  }
  const query = filters.toString();
  return (
    <div className="work-stack">
      <label className="grid gap-1">
        <span>{language === 0 ? "Einkaufsansicht" : "Purchasing view"}</span>
        <select
          className="input"
          value={kind}
          onChange={(event) => setKind(event.target.value as Kind)}
        >
          {Object.entries(sections).map(([id, labels]) => (
            <option key={id} value={id}>
              {labels[language]}
            </option>
          ))}
        </select>
      </label>
      {kind !== "orders" && (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            setPeriod({
              from: String(data.get("from")),
              through: String(data.get("through")),
            });
          }}
        >
          <Field>
            <FieldLabel htmlFor={`${id}-from`}>
              {language === 0 ? "Von (UTC)" : "From (UTC)"}
            </FieldLabel>
            <input
              id={`${id}-from`}
              type="date"
              name="from"
              className="input"
              defaultValue={period.from}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-through`}>
              {language === 0 ? "Bis (UTC)" : "Through (UTC)"}
            </FieldLabel>
            <input
              id={`${id}-through`}
              type="date"
              name="through"
              className="input"
              defaultValue={period.through}
            />
          </Field>
          <Button type="submit" variant="outline">
            {language === 0 ? "Zeitraum anwenden" : "Apply period"}
          </Button>
        </form>
      )}
      {visible &&
        (kind === "reliability" ? (
          <Reliability key={`${base}?${query}`} path={`${base}?${query}`} />
        ) : (
          <PurchasePages
            key={`${base}?${query}`}
            base={base}
            filters={query}
            kind={kind}
          />
        ))}
    </div>
  );
}

function ResourceFailure({
  error,
  retry,
}: {
  error: NonNullable<ReturnType<typeof useResource>["error"]>;
  retry: () => void;
}) {
  const { locale } = useWorkspace();
  return [401, 403, 404].includes(error.status) ? (
    <PurchasingUnavailable locale={locale} />
  ) : (
    <ResourceError error={error} retry={retry} />
  );
}

function Reliability({ path }: { path: string }) {
  const { locale, project } = useWorkspace();
  const resource = useResource<PurchasingPartnerReliability>(path);
  const language = locale === "de" ? 0 : 1;
  if (resource.error)
    return <ResourceFailure error={resource.error} retry={resource.refresh} />;
  if (resource.loading || !resource.data) return <Loading />;
  const data = resource.data;
  if (data.onTimeRateBps === null) {
    return (
      <Empty
        title={
          language === 0
            ? "Keine bewertbaren Bestellungen im Zeitraum."
            : "No eligible orders in this period."
        }
      />
    );
  }
  const ratio = new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 2,
  }).format(data.onTimeRateBps / 10_000);
  return (
    <section aria-label={sections.reliability[language]} className="work-stack">
      <p className="text-sm text-muted-foreground">
        {language === 0
          ? "Bewertet werden fällige Bestellungen mit bestätigtem Liefertermin, deren Restmenge nicht storniert wurde. Pünktlich bedeutet vollständig bis zum Ende des zugesagten Tages (UTC)."
          : "The calculation covers due orders with a promised delivery date and no cancellation. On time means fully received by the end of the promised day (UTC)."}
      </p>
      <p>
        <strong className="tabular-nums">{ratio}</strong>{" "}
        {language === 0 ? "pünktlich vollständig" : "complete on time"}
      </p>
      <dl className="grid gap-3 sm:grid-cols-2">
        {Object.entries(metrics).map(([key, labels]) => (
          <div key={key}>
            <dt>{labels[language]}</dt>
            <dd className="tabular-nums">
              {data[key as keyof typeof metrics]}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-sm text-muted-foreground">
        {language === 0 ? "Stand" : "As of"}{" "}
        <time dateTime={data.asOf}>
          {when(data.asOf, locale, project.timezone)}
        </time>
      </p>
    </section>
  );
}

function PurchasePages({
  base,
  filters,
  kind,
}: {
  base: string;
  filters: string;
  kind: "orders" | "prices";
}) {
  const { locale } = useWorkspace();
  const { hrefOf } = useShell();
  const language = locale === "de" ? 0 : 1;
  const [cursors, setCursors] = useState<Array<Cursor | null>>([null]);
  const cursor = cursors.at(-1);
  const query = new URLSearchParams(filters);
  query.set("limit", "10");
  if (cursor) {
    query.set("afterId", cursor.id);
    if (cursor.day) query.set("afterDay", cursor.day);
    if (cursor.issuedAt) query.set("afterIssuedAt", cursor.issuedAt);
  }
  const path = `${base}?${query}`;
  const resource = useResource<History>(path);
  if (resource.errorPath === path && resource.error) {
    return <ResourceFailure error={resource.error} retry={resource.refresh} />;
  }
  if (resource.loading || resource.path !== path || !resource.data)
    return <Loading />;
  const { next, items } = resource.data;
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  });
  return (
    <>
      {items.length ? (
        <ul className="work-stack" aria-label={sections[kind][language]}>
          {items.map((item) => (
            <li
              key={item.id}
              className="min-w-0 space-y-2 rounded border border-border p-3"
            >
              {"issuedAt" in item ? (
                <>
                  <AppLink
                    className="text-link inline-flex min-h-11 items-center break-all"
                    href={`${hrefOf("purchasing-orders")}?${new URLSearchParams({ order: item.id })}`}
                  >
                    {item.number}
                  </AppLink>
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    <span>{statuses[item.status][language]}</span>
                    <time dateTime={item.issuedAt}>
                      {date.format(new Date(item.issuedAt))}
                    </time>
                    {item.promisedDeliveryOn && (
                      <span>
                        {language === 0 ? "Zugesagt" : "Promised"}{" "}
                        <time dateTime={item.promisedDeliveryOn}>
                          {date.format(new Date(item.promisedDeliveryOn))}
                        </time>
                      </span>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <strong className="break-all">{item.supplierSku}</strong>
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    <span className="break-all tabular-nums">
                      {language === 0 ? item.net.replace(".", ",") : item.net}{" "}
                      {item.currency} / {item.unitCode}
                    </span>
                    <time dateTime={item.validFrom}>
                      {date.format(new Date(item.validFrom))}
                    </time>
                    <span>
                      {item.numerator}/{item.denominator} {item.baseUnitCode} /{" "}
                      {item.unitCode}
                    </span>
                  </div>
                  <AppLink
                    className="text-link inline-flex min-h-11 items-center"
                    href={`${hrefOf("purchasing-suppliers")}?${new URLSearchParams(
                      {
                        supplier: item.supplierId,
                        source: item.sourceId,
                        price: item.id,
                      },
                    )}`}
                  >
                    {language === 0
                      ? "Preisrevision öffnen"
                      : "Open price revision"}
                  </AppLink>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <Empty
          title={
            language === 0 ? "Keine Einträge gefunden." : "No entries found."
          }
        />
      )}
      {(cursors.length > 1 || next) && (
        <div className="button-row">
          <Button
            variant="outline"
            disabled={cursors.length === 1}
            onClick={() => setCursors((pages) => pages.slice(0, -1))}
          >
            {language === 0 ? "Vorherige Seite" : "Previous page"}
          </Button>
          <span role="status">
            {language === 0 ? "Seite" : "Page"} {cursors.length}
          </span>
          <Button
            variant="outline"
            disabled={!next}
            onClick={() => next && setCursors((pages) => [...pages, next])}
          >
            {language === 0 ? "Nächste Seite" : "Next page"}
          </Button>
        </div>
      )}
    </>
  );
}
