"use client";

import { useWorkspace } from "@/components/workspace-context";
import type { ReservationBindingView } from "../../../../../packages/schemas/src/sales-reservation-lifecycle";
import { unitLabelForCode } from "./unit-label";
import { useId, useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { ApiError, post, useMutation } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type { ManualMovementDetails } from "../../../../../packages/schemas/src/inventory-manual-movements";
import type { ArticleDetail, InventoryUnit, StockPosition } from "./api";
import styles from "./article-details.module.css";
import { useInventoryQuery } from "./use-inventory-query";
import { locationZones } from "./warehouse-api";
import { locationZoneName } from "./warehouse-editor";

type Movement = {
  id: string;
  itemId: string;
  kind: string;
  delta: number;
  inspectionDelta: number;
  reservedDelta: number;
  blockedDelta: number;
  reference: string | null;
  reason: string;
  createdAt: string;
  reversesMovementId: string | null;
  manualMovement?: ManualMovementDetails;
};
type MovementPage = { items: Movement[]; nextCursor: string | null };
type Hold = {
  id: string;
  kind: "block" | "reservation";
  status: "active" | "released" | "expired";
  quantity: number;
  reference: string;
  expiresAt: string | null;
};

const movementLabels: Record<string, [string, string]> = {
  receipt: ["Wareneingang", "Receipt"],
  return: ["Retoure", "Return"],
  withdrawal: ["Auslagerung", "Withdrawal"],
  adjustment: ["Korrektur", "Adjustment"],
  correction: ["Bestandskorrektur", "Stock correction"],
  transfer_out: ["Umlagerungsabgang", "Transfer issue"],
  transfer_in: ["Umlagerungseingang", "Transfer receipt"],
  transfer_return: ["Umlagerungsrückführung", "Transfer return"],
  reservation: ["Reservierung", "Reservation"],
  delivery: ["Lieferung", "Delivery"],
  cancellation: ["Stornierung", "Cancellation"],
  hold_created: ["Sperre oder Reservierung angelegt", "Stock hold created"],
  hold_released: ["Freigegeben", "Released"],
  hold_expired: ["Abgelaufen", "Expired"],
};

function mutationError(error: unknown, locale: Locale): Error {
  const de = locale === "de";
  if (error instanceof ApiError) {
    if (error.status === 401 || error.status === 403 || error.status === 404)
      return new Error(
        de
          ? "Diese Aktion ist derzeit nicht zulässig."
          : "This action is currently unavailable.",
      );
    if (error.code === "STOCK_UNAVAILABLE")
      return new Error(
        de
          ? "Der freie Bestand reicht nicht aus."
          : "There is insufficient free stock.",
      );
    if (error.code === "STOCK_LOCATION_NOT_RESERVABLE")
      return new Error(
        de
          ? "An diesem Lagerplatz sind Reservierungen gesperrt."
          : "This location does not allow reservations.",
      );
    if (error.status === 400 || error.status === 422)
      return new Error(
        de
          ? "Bitte prüfe Menge, Referenz und Ablaufdatum."
          : "Check the quantity, reference and expiry time.",
      );
    if (error.status === 409)
      return new Error(
        de
          ? "Der Bestand oder die Sperre hat sich geändert. Lade die Daten erneut."
          : "Stock or the hold has changed. Reload the data.",
      );
  }
  return new Error(
    de
      ? "Die Aktion konnte nicht bestätigt werden."
      : "The action could not be confirmed.",
  );
}

function StockActivity({
  base,
  article,
  position,
  locale,
  unitLabel,
  write,
  positionName,
  historyRevision,
  onChanged,
}: {
  base: string;
  article: ArticleDetail;
  position: StockPosition | undefined;
  locale: Locale;
  unitLabel: string;
  write: boolean;
  positionName: (position: StockPosition) => string;
  historyRevision?: number;
  onChanged: () => void;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const { project } = useWorkspace();
  const itemPath = position
    ? `${base}/stock-items/${encodeURIComponent(position.id)}`
    : null;
  const articlePath = `${base}/articles/${encodeURIComponent(article.id)}`;
  const [pages, setPages] = useState<string[]>([]);
  const [editing, setEditing] = useState<"new" | Hold>();
  const [kind, setKind] = useState<Hold["kind"]>("block");
  const mutation = useMutation();
  const intent = useRef<{ payload: string; key: string } | null>(null);
  const params = new URLSearchParams({ limit: "25" });
  if (pages.length) params.set("cursor", pages[pages.length - 1]!);
  const ledger = useInventoryQuery<MovementPage>(
    `${itemPath ?? articlePath}/history?${params}`,
    historyRevision,
  );
  const holds = useInventoryQuery<{ items: Hold[] }>(
    itemPath ? `${itemPath}/holds` : null,
  );
  const sales = useInventoryQuery<{ items: Array<ReservationBindingView & { orderId: string; unit: string | null }> }>(
    position ? `/projects/${project.id}/finance/sales/stock-items/${encodeURIComponent(position.id)}/reservations` : null, historyRevision,
  );
  const number = new Intl.NumberFormat(locale);
  const signed = new Intl.NumberFormat(locale, { signDisplay: "exceptZero" });
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: project.timezone,
  });
  const locationNames = new Map(
    article.positions.map((row) => [row.id, positionName(row)]),
  );
  const allowAction = Boolean(
    itemPath && write && holds.fresh && !mutation.pending,
  );
  const canCreate =
    allowAction &&
    Boolean(
      position && position.onHand > position.reserved + (position.blocked ?? 0),
    );

  function close() {
    setEditing(undefined);
    mutation.clear();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || !itemPath || !allowAction) return;
    const fields = new FormData(event.currentTarget);
    const expires = String(fields.get("expiresAt") ?? "");
    const body =
      editing === "new"
        ? {
            kind,
            reference: String(fields.get("reference") ?? "").trim(),
            quantity: Number(fields.get("quantity")),
            ...(expires && { expiresAt: new Date(expires).toISOString() }),
          }
        : {};
    const path =
      editing === "new"
        ? `${itemPath}/holds`
        : `${itemPath}/holds/${encodeURIComponent(editing.id)}/release`;
    const payload = JSON.stringify({ path, body });
    if (intent.current?.payload !== payload)
      intent.current = { payload, key: crypto.randomUUID() };
    const externalKey = intent.current.key;
    const result = await mutation.run(async () => {
      try {
        return await post<{ movementId: string }>(path, {
          ...body,
          externalKey,
        });
      } catch (error) {
        throw mutationError(error, locale);
      }
    });
    if (result !== undefined) {
      intent.current = null;
      setEditing(undefined);
      setPages([]);
      ledger.refresh();
      holds.refresh();
      onChanged();
    }
  }

  return (
    <div className={styles.stack}>
      {!!sales.data?.items.length && (
        <section className={styles.stack} aria-label={L("Auftragsreservierungen", "Order reservations")}>
          <h3 className="[font-weight:var(--ods-weight-semibold)]">{L("Auftragsreservierungen", "Order reservations")}</h3>
          <ul className={styles.stack}>
            {sales.data.items.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center gap-ods-8">
                <a className="link" href={`/p/${project.id}/sales/record?kind=order&id=${row.orderId}`}>{L("Auftrag öffnen", "Open order")}</a>
                <span>{L("Gebunden", "Reserved")} {number.format(Number(row.quantity))} {row.unit}</span>
                {row.status === "expired" && <span>{L("Abgelaufen", "Expired")}</span>}
                {row.status === "spent" && <span>{L("Beendet", "Closed")}</span>}
                {(row.status === "clarification" || row.reason === "RESERVATION_PROTECTED") && <span>{L("Geschützt", "Protected")}</span>}
                <span>{L("Seit", "Since")} <time dateTime={row.reservedAt}>{date.format(new Date(row.reservedAt))}</time></span>
                {row.expiresAt && <span>{L("Ablauf", "Expiry")} <time dateTime={row.expiresAt}>{date.format(new Date(row.expiresAt))}</time></span>}
                {row.rule && <span>{row.rule.name}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {itemPath && (
        <section
          className={styles.stack}
          aria-label={L("Sperren und Reservierungen", "Stock holds")}
        >
          {position?.reservationEligible === false && (
            <Alert kind="warning">
              {L(
                "Dieser Lagerplatz ist für Reservierungen gesperrt.",
                "Reservations are disabled for this location.",
              )}
            </Alert>
          )}
          {holds.loading && (
            <Loading
              label={L("Sperren werden geladen …", "Loading stock holds…")}
            />
          )}
          {holds.error && (
            <Alert kind="error">
              {L(
                "Sperren konnten nicht geladen werden.",
                "Stock holds could not be loaded.",
              )}
              <Button
                type="button"
                variant="outline"
                onClick={() => holds.refresh()}
              >
                {L("Erneut laden", "Retry")}
              </Button>
            </Alert>
          )}
          {holds.data &&
            (holds.data.items.length ? (
              <ul className={styles.stack}>
                {holds.data.items.map((hold) => (
                  <li
                    key={hold.id}
                    className="flex flex-wrap items-center gap-ods-8"
                  >
                    <strong>{hold.reference}</strong>
                    <span>
                      {hold.kind === "block"
                        ? L("Sperre", "Block")
                        : L(
                            "Befristete Reservierung",
                            "Temporary reservation",
                          )}{" "}
                      · {number.format(hold.quantity)} {unitLabel}
                      {" · "}
                      {hold.status === "active"
                        ? L("Aktiv", "Active")
                        : hold.status === "released"
                          ? L("Freigegeben", "Released")
                          : L("Abgelaufen", "Expired")}
                      {hold.expiresAt && (
                        <>
                          {" "}
                          ·{" "}
                          <time dateTime={hold.expiresAt}>
                            {date.format(new Date(hold.expiresAt))}
                          </time>
                        </>
                      )}
                    </span>
                    {allowAction && hold.status === "active" && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setEditing(hold)}
                      >
                        {L("Freigeben", "Release")}
                        <span className="sr-only"> {hold.reference}</span>
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p>
                {L(
                  "Keine Sperren oder befristeten Reservierungen.",
                  "No blocks or temporary reservations.",
                )}
              </p>
            ))}
          {canCreate && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setKind("block");
                setEditing("new");
              }}
            >
              {L("Bestand sperren", "Create stock hold")}
            </Button>
          )}
          {mutation.success && !editing && (
            <Alert kind="success">
              {L("Bestand aktualisiert.", "Stock updated.")}
            </Alert>
          )}
        </section>
      )}
      <section
        className={styles.stack}
        aria-label={L("Bewegungshistorie", "Movement history")}
      >
        {ledger.loading && (
          <Loading
            label={L("Bewegungen werden geladen …", "Loading stock movements…")}
          />
        )}
        {ledger.error && (
          <Alert kind="error">
            {L(
              "Die Bewegungshistorie konnte nicht geladen werden.",
              "Movement history could not be loaded.",
            )}
            <Button
              type="button"
              variant="outline"
              onClick={() => ledger.refresh()}
            >
              {L("Erneut laden", "Retry")}
            </Button>
          </Alert>
        )}
        {ledger.data &&
          (ledger.data.items.length ? (
            <ol className={styles.stack}>
              {ledger.data.items.map((movement) => {
                const label =
                  movementLabels[movement.kind]?.[locale === "de" ? 0 : 1] ??
                  movement.kind;
                const manual = movement.manualMovement;
                const zone = locationZones.find(
                  (value) => value === manual?.zone,
                );
                const deltas = [
                  [L("Bestand", "On hand"), movement.delta],
                  [L("Prüfbestand", "Inspection"), movement.inspectionDelta],
                  [L("Reserviert", "Reserved"), movement.reservedDelta],
                  [L("Gesperrt", "Blocked"), movement.blockedDelta],
                ] as const;
                return (
                  <li
                    key={movement.id}
                    id={`stock-movement-${movement.id}`}
                    className="rounded-ods-control border p-ods-12"
                  >
                    <strong>{label}</strong>
                    {" · "}
                    <time dateTime={movement.createdAt}>
                      {date.format(new Date(movement.createdAt))}
                    </time>
                    {!position && locationNames.has(movement.itemId) && (
                      <p>{locationNames.get(movement.itemId)}</p>
                    )}
                    <p>
                      {deltas
                        .filter(([, delta]) => delta !== 0)
                        .map(
                          ([title, delta]) =>
                            `${title} ${signed.format(delta)} ${unitLabel}`,
                        )
                        .join(" · ") ||
                        L("Ohne Bestandsänderung", "No quantity change")}
                    </p>
                    {manual && (
                      <>
                        <p>
                          {[
                            manual.warehouseCode,
                            zone ? locationZoneName(zone, L) : manual.zone,
                            manual.locationCode,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                        <p>
                          {L("Soll", "Expected")}{" "}
                          {number.format(manual.expectedQuantity)}{" "}
                          {unitLabel}
                          {" · "}
                          {L("Ist", "Actual")}{" "}
                          {number.format(manual.actualQuantity)} {unitLabel}
                          {" · "}
                          {L("Abweichung", "Discrepancy")}{" "}
                          {signed.format(manual.discrepancy)} {unitLabel}
                        </p>
                        <p>{movement.reason}</p>
                      </>
                    )}
                    {!manual && <p>{movement.reference ?? movement.reason}</p>}
                    {!manual &&
                      movement.reference &&
                      movement.reason !== movement.reference && (
                        <p>{movement.reason}</p>
                      )}
                    {movement.reversesMovementId && (
                      <p className="break-all">
                        {L("Gegenbuchung zu", "Reverses")}{" "}
                        {movement.reversesMovementId}
                      </p>
                    )}
                  </li>
                );
              })}
            </ol>
          ) : (
            <p>{L("Keine Bestandsbewegungen.", "No stock movements.")}</p>
          ))}
        {(pages.length > 0 || ledger.data?.nextCursor) && (
          <div className="flex flex-wrap gap-ods-8">
            {pages.length > 0 && (
              <Button
                type="button"
                variant="outline"
                disabled={ledger.loading}
                onClick={() => setPages((current) => current.slice(0, -1))}
              >
                {L("Neuere Bewegungen", "Newer movements")}
              </Button>
            )}
            {ledger.data?.nextCursor && (
              <Button
                type="button"
                variant="outline"
                disabled={ledger.loading || Boolean(ledger.error)}
                onClick={() => {
                  const cursor = ledger.data?.nextCursor;
                  if (cursor) setPages((current) => [...current, cursor]);
                }}
              >
                {L("Ältere Bewegungen", "Older movements")}
              </Button>
            )}
          </div>
        )}
      </section>
      {editing && (
        <Modal
          title={
            editing === "new"
              ? L(
                  "Sperre oder Reservierung anlegen",
                  "Create block or reservation",
                )
              : L("Bestand freigeben", "Release stock hold")
          }
          onClose={() => {
            if (!mutation.pending) close();
          }}
        >
          <form
            onSubmit={(event) => void submit(event)}
            className={styles.stack}
          >
            {editing === "new" ? (
              <fieldset disabled={mutation.pending} className={styles.stack}>
                <label className="field-label">
                  {L("Art", "Kind")}
                  <select
                    className="input"
                    value={kind}
                    onChange={(event) =>
                      setKind(
                        event.currentTarget.value === "reservation"
                          ? "reservation"
                          : "block",
                      )
                    }
                  >
                    <option value="block">{L("Sperre", "Block")}</option>
                    {position?.reservationEligible !== false && (
                      <option value="reservation">
                        {L("Befristete Reservierung", "Temporary reservation")}
                      </option>
                    )}
                  </select>
                </label>
                <label className="field-label">
                  {L("Menge", "Quantity")}
                  <Input
                    type="number"
                    name="quantity"
                    min={1}
                    step={1}
                    required
                  />
                </label>
                <label className="field-label">
                  {L("Referenz", "Reference")}
                  <Input name="reference" required maxLength={200} />
                </label>
                <label className="field-label">
                  {L("Ablauf (lokale Zeit)", "Expiry (local time)")}
                  <Input
                    type="datetime-local"
                    name="expiresAt"
                    required={kind === "reservation"}
                  />
                </label>
              </fieldset>
            ) : (
              <p>
                {editing.reference} · {number.format(editing.quantity)}{" "}
                {unitLabel}
              </p>
            )}
            {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
            <div className="flex flex-wrap gap-ods-8">
              <Button
                type="button"
                variant="outline"
                disabled={mutation.pending}
                onClick={close}
              >
                {L("Abbrechen", "Cancel")}
              </Button>
              <Button type="submit" disabled={!allowAction}>
                {editing === "new"
                  ? L("Speichern", "Save hold")
                  : L("Freigeben", "Release stock")}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

export function ArticleStockOperations({
  initiallyOpen = false,
  base,
  article,
  locale,
  unitCatalog,
  write,
  positionName,
  historyRevision,
  onChanged,
}: {
  initiallyOpen?: boolean;
  base: string;
  article: ArticleDetail;
  locale: Locale;
  unitCatalog?: readonly InventoryUnit[];
  write: boolean;
  positionName: (position: StockPosition) => string;
  historyRevision?: number;
  onChanged: () => void;
}) {
  const selector = useId();
  const [opened, setOpened] = useState(initiallyOpen);
  const [selected, setSelected] = useState("");
  const position = article.positions.find((row) => row.id === selected);
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  return (
    <details
      open={opened}
      className={styles.positionForm}
      onToggle={(event) => setOpened(event.currentTarget.open)}
    >
      <summary>
        {L("Bestandsverlauf und Sperren", "Stock history and holds")}
      </summary>
      {opened && (
        <>
          <label className="field-label" htmlFor={selector}>
            {L(
              "Position für Verlauf und Sperren",
              "Position for history and holds",
            )}
          </label>
          <select
            id={selector}
            className="input"
            value={position?.id ?? ""}
            onChange={(event) => setSelected(event.currentTarget.value)}
          >
            <option value="">
              {L("Alle Lagerpositionen", "All stock positions")}
            </option>
            {article.positions.map((row) => (
              <option key={row.id} value={row.id}>
                {positionName(row)}
              </option>
            ))}
          </select>
          <StockActivity
            key={position?.id ?? "article"}
            base={base}
            article={article}
            position={position}
            locale={locale}
            unitLabel={unitLabelForCode(article.baseUnitCode ?? article.unit, locale, unitCatalog)}
            write={write}
            positionName={positionName}
            historyRevision={historyRevision}
            onChanged={onChanged}
          />
        </>
      )}
    </details>
  );
}
