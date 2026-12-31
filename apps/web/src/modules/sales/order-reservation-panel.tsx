"use client";

import { useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Button, Empty, Loading } from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type {
  SalesOrderReservationLine,
  SalesOrderReservations,
} from "../../../../../packages/schemas/src/sales-order-reservation";
import { financePath } from "./api";
import { ReservationLifecyclePanel } from "./reservation-lifecycle-panel";
import { OrderPickList } from "./order-pick-list";
import {
  displaySalesQuantity,
  hasSalesQuantity,
  type SalesQuantity,
} from "./sales-position-values";

export const reservationTitle = (locale: Locale) =>
  locale === "de" ? "Reservierungen" : "Reservations";

export const orderReservationPath = (projectId: string, orderId: string) =>
  `${financePath(projectId)}/sales/orders/${orderId}/reservations`;

export function reservationQuantity(
  quantity: SalesQuantity,
  unit: string | undefined,
  locale: Locale,
) {
  const amount = displaySalesQuantity(quantity, locale);
  return unit ? `${amount} ${unit}` : amount;
}

export function ReservationAvailability({
  line,
  locale,
}: {
  line: SalesOrderReservationLine;
  locale: Locale;
}) {
  const de = locale === "de";
  const quantity = (amount: SalesQuantity) =>
    reservationQuantity(amount, line.unit, locale);
  const stockLabel = de ? "Bestand je Lagerort" : "Stock by location";
  const set = line.positions.some(
    ({ quantityPerSet }) => quantityPerSet !== undefined,
  );
  return (
    <div className="work-stack min-w-0">
      <dl className="record-detail grid min-w-0 gap-ods-8 orbit-shell-desktop:grid-cols-3">
        <div>
          <dt>{de ? "Offene Menge" : "Outstanding quantity"}</dt>
          <dd className="[overflow-wrap:anywhere]">{quantity(line.open)}</dd>
        </div>
        <div>
          <dt>{de ? "Aktuell gebunden" : "Currently reserved"}</dt>
          <dd className="[overflow-wrap:anywhere]">{quantity(line.bound)}</dd>
        </div>
        <div>
          <dt>
            {de ? "Durch Lieferungen verbraucht" : "Consumed by deliveries"}
          </dt>
          <dd className="[overflow-wrap:anywhere]">
            {quantity(line.consumed)}
          </dd>
        </div>
      </dl>
      <div
        className="table-wrap max-w-full"
        role="region"
        aria-label={stockLabel}
        tabIndex={0}
      >
        <table className="table-plain-head" aria-label={stockLabel}>
          <thead>
            <tr>
              <th scope="col">{de ? "Artikelnummer" : "SKU"}</th>
              <th scope="col">{de ? "Lagerort" : "Location"}</th>
              <th scope="col">{de ? "Einheit" : "Unit"}</th>
              <th scope="col" className="text-right">
                {de ? "Bestand" : "On hand"}
              </th>
              <th scope="col" className="text-right">
                {de ? "Gebunden" : "Held"}
              </th>
              <th scope="col" className="text-right">
                {de ? "Verfügbar" : "Available"}
              </th>
              {set && (
                <th scope="col" className="text-right">
                  {de ? "Je Set" : "Per set"}
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {line.positions.map((position) => (
              <tr key={position.itemId}>
                <th scope="row" className="[overflow-wrap:anywhere]">
                  {position.sku}
                </th>
                <td>{position.location}</td>
                <td>{position.unit}</td>
                <td className="text-right tabular-nums">{position.onHand}</td>
                <td className="text-right tabular-nums">{position.reserved}</td>
                <td className="text-right tabular-nums">
                  {position.available}
                </td>
                {set && (
                  <td className="text-right tabular-nums">
                    {position.quantityPerSet ?? "—"}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ReservationOverview({
  orderId,
  reference,
  fallback,
  showPickStatus = false,
}: {
  orderId: string;
  reference: string;
  fallback: boolean;
  showPickStatus?: boolean;
}) {
  const { project, locale } = useWorkspace();
  const de = locale === "de";
  const path = orderReservationPath(project.id, orderId);
  const resource = useResource<SalesOrderReservations>(path);
  const data =
    resource.path === path && !resource.loading ? resource.data : null;
  const error = resource.errorPath === path ? resource.error : null;
  const pickLines =
    data?.lines.filter((line) => hasSalesQuantity(line.bound)) ?? [];
  const cannotRead = error && [401, 403, 404].includes(error.status);
  return (
    <section
      className="work-stack min-w-0"
      aria-label={reservationTitle(locale)}
      data-testid="sales-order-reservations"
    >
      {!fallback && (
        <h3 className="[font-weight:var(--ods-weight-semibold)]">{reservationTitle(locale)}</h3>
      )}
      {error ? (
        <Alert kind={cannotRead ? "info" : "error"}>
          <p>
            {cannotRead
              ? de
                ? "Lagerbestände und Reservierungen sind hier nicht verfügbar."
                : "Stock and reservations are unavailable here."
              : de
                ? "Reservierungen konnten nicht geladen werden."
                : "Could not load reservations."}
          </p>
          {!cannotRead && (
            <Button
              className="mt-ods-8"
              size="sm"
              variant="outline"
              onClick={resource.refresh}
            >
              {de ? "Erneut versuchen" : "Try again"}
            </Button>
          )}
        </Alert>
      ) : !data ? (
        <Loading
          label={
            de ? "Reservierungen werden geladen …" : "Loading reservations…"
          }
        />
      ) : !data.lines.length ? (
        <Empty
          title={
            de
              ? "Keine Lagerpositionen für diesen Auftrag."
              : "No stock lines for this order."
          }
        />
      ) : (
        <>
          {data.canWrite && pickLines.length > 0 ? (
            <OrderPickList
              key={orderId}
              path={`${financePath(project.id)}/sales/orders/${encodeURIComponent(orderId)}/pick-list`}
              reference={reference}
              lines={pickLines}
              locale={locale}
            />
          ) : showPickStatus && (
            <Empty title={de ? "Keine reservierten Positionen zur Kommissionierung verfügbar." : "No reserved lines are available for picking."} />
          )}
          <ul className="work-stack min-w-0">
            {data.lines.map((line) => (
              <li className="panel work-stack min-w-0" key={line.lineId}>
                <h4 className="[font-weight:var(--ods-weight-semibold)] [overflow-wrap:anywhere]">
                  {line.description}
                </h4>
                <ReservationAvailability line={line} locale={locale} />
                {!!data.lifecycle?.some(({ lineId }) => lineId === line.lineId) &&
                  <ReservationLifecyclePanel
                    bindings={data.lifecycle.filter(({ lineId }) => lineId === line.lineId)}
                    canWrite={data.canWrite && hasSalesQuantity(line.open)}
                    path={path}
                    refresh={resource.refresh}
                  />}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

export function OrderReservationPanel({
  orderId,
  reference,
  fallback = false,
  showPickStatus,
}: {
  orderId: string;
  reference: string;
  fallback?: boolean;
  showPickStatus?: boolean;
}) {
  const { locale } = useWorkspace();
  const [opened, setOpened] = useState(false);
  if (!fallback)
    return (
      <ReservationOverview
        orderId={orderId}
        reference={reference}
        fallback={false}
        showPickStatus={showPickStatus}
      />
    );
  return (
    <details
      className="panel min-w-0"
      onToggle={(event) => setOpened(event.currentTarget.open)}
    >
      <summary className="cursor-pointer [font-weight:var(--ods-weight-semibold)]">
        {reservationTitle(locale)}
      </summary>
      {opened && (
        <div className="pt-ods-12">
          <ReservationOverview
            orderId={orderId}
            reference={reference}
            fallback
          />
        </div>
      )}
    </details>
  );
}
