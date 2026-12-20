"use client";

import { useRef, useState, type FormEvent } from "react";
import { Alert, Button, Input, Modal } from "@/components/ui/primitives";
import { ApiError, post } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type {
  ManualMovementCommit,
  ManualMovementInput,
  ManualMovementPreview,
  ManualMovementResult,
} from "../../../../../packages/schemas/src/inventory-manual-movements";
import type { ArticleDetail, StockPosition } from "./api";
import type { TrackingPage } from "@/lib/inventory-tracking";
import styles from "./article-details.module.css";
import { useInventoryQuery } from "./use-inventory-query";
import { locationZones, type WarehouseCatalog } from "./warehouse-api";
import { locationZoneName } from "./warehouse-editor";

type Labels = (de: string, en: string) => string;

function movementError(error: unknown, L: Labels) {
  if (error instanceof ApiError) {
    if (error.code === "MANUAL_MOVEMENT_PREVIEW_STALE")
      return L(
        "Bestand oder Lagerposition hat sich geändert. Prüfe die Buchung erneut.",
        "Stock or the stock position changed. Review the movement again.",
      );
    if (error.code === "STOCK_UNAVAILABLE")
      return L(
        "Der freie Bestand am Lagerplatz reicht nicht aus.",
        "There is insufficient free stock at this location.",
      );
    if (error.code === "RETRY_CONFLICT")
      return L(
        "Die Vorgangskennung wurde bereits verwendet. Prüfe den Bestandsverlauf.",
        "This reference was already used. Check the stock movement history.",
      );
    if ([401, 403, 404].includes(error.status))
      return L(
        "Diese Bestandsbuchung ist hier nicht verfügbar.",
        "This stock movement is unavailable here.",
      );
    if (error.code.includes("ROTATION"))
      return L(
        "Die Entnahme muss der FIFO- oder FEFO-Reihenfolge folgen.",
        "The withdrawal must follow FIFO or FEFO order.",
      );
    if (error.status < 500)
      return L(
        "Prüfe Lagerplatz, Mengen und Angaben zur Rückverfolgung.",
        "Check the location, quantities and tracking details.",
      );
  }
  return L(
    "Die Buchung konnte nicht bestätigt werden. Sende dieselbe Bestätigung erneut.",
    "Could not verify the movement. Retry the same confirmation.",
  );
}

function traceLabel(trace: TrackingPage["items"][number], L: Labels) {
  return [
    trace.lotCode && `${L("Charge", "Lot")} ${trace.lotCode}`,
    trace.serial && `${L("Serie", "Serial")} ${trace.serial}`,
    trace.expiresOn && `${L("MHD", "Expiry")} ${trace.expiresOn}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function ArticleManualMovement({
  base,
  article,
  locale,
  warehouses,
  positionName,
  onChanged,
}: {
  base: string;
  article: ArticleDetail;
  locale: Locale;
  warehouses: WarehouseCatalog | null;
  positionName: (position: StockPosition) => string;
  onChanged: () => void;
}) {
  const L: Labels = (de, en) => (locale === "de" ? de : en);
  const title = L("Wareneingang oder Auslagerung", "Receipt or withdrawal");
  const standardWarehouses = new Set(
    warehouses?.warehouses
      .filter(({ type, active }) => type === "standard" && active)
      .map(({ id }) => id),
  );
  const operationalLocations = new Set(
    warehouses?.locations
      .filter(
        ({ active, warehouseId, zone }) =>
          active &&
          zone !== "quarantine" &&
          standardWarehouses.has(warehouseId),
      )
      .map(({ id }) => id),
  );
  const positions = article.positions.filter(
    ({ locationId }) => locationId && operationalLocations.has(locationId),
  );
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<ManualMovementInput["kind"]>("receipt");
  const [positionId, setPositionId] = useState("");
  const [cursorStack, setCursorStack] = useState<string[]>([]);
  const [draft, setDraft] = useState<ManualMovementInput>();
  const [review, setReview] = useState<{
    path: string;
    input: ManualMovementCommit;
    preview: ManualMovementPreview;
    trace: string;
  }>();
  const [result, setResult] = useState<ManualMovementResult>();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const busy = useRef(false);
  const receipt = kind === "receipt";
  const position =
    positions.find((row) => row.id === positionId) ??
    (positions.length === 1 ? positions[0] : undefined);
  const cursor = cursorStack.at(-1);
  const tracked = !!article.trackingMode && article.trackingMode !== "none";
  const tracking = useInventoryQuery<TrackingPage>(
    open && tracked && !review
      ? `${base}/articles/${encodeURIComponent(article.id)}/tracking${cursor ? `?traceCursor=${encodeURIComponent(cursor)}` : ""}`
      : null,
  );
  const serialized = article.trackingMode === "serial";
  const nextCursor = tracking.fresh?.nextTraceCursor;
  const traces =
    tracking.fresh?.items.filter(
      (trace) =>
        trace.itemId === position?.id &&
        !trace.expired &&
        trace.onHand > trace.reserved,
    ) ?? [];
  const number = new Intl.NumberFormat(locale);
  const signed = new Intl.NumberFormat(locale, { signDisplay: "exceptZero" });
  const unit = article.baseUnitCode ?? article.unit;
  const zone = locationZones.find((value) => value === review?.preview.zone);
  const zoneLabel = zone ? locationZoneName(zone, L) : review?.preview.zone;

  function close() {
    if (busy.current) return;
    if (!uncertain) {
      setReview(undefined);
      setResult(undefined);
      setDraft(undefined);
      setError(undefined);
      setKind("receipt");
      setPositionId("");
      setCursorStack([]);
    }
    setOpen(false);
  }

  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current || !position || (tracked && !tracking.fresh)) return;
    const fields = new FormData(event.currentTarget);
    const value = (name: string) => String(fields.get(name) ?? "").trim();
    const reason = value("reason");
    const expectedQuantity = Number(value("expectedQuantity"));
    const actualQuantity = Number(value("actualQuantity"));
    const lotCode = value("lotCode");
    const expiresOn = value("expiresOn");
    const serial = value("serial");
    const traceId = value("traceId");
    const chosen = traces.find((trace) => trace.id === traceId);
    if (
      !reason ||
      (tracked && !receipt && !chosen) ||
      (expiresOn && !lotCode)
    ) {
      setError(
        L("Prüfe die Angaben zur Buchung.", "Check the movement details."),
      );
      return;
    }
    const common = { expectedQuantity, actualQuantity, reason };
    const input: ManualMovementInput = receipt
      ? {
          kind,
          ...common,
          ...(lotCode && { lotCode }),
          ...(expiresOn && { expiresOn }),
          ...(serial && { serial }),
        }
      : { kind, ...common, ...(traceId && { traceId }) };
    const path = `${base}/stock-items/${encodeURIComponent(position.id)}/manual-movements`;
    const trace = chosen
      ? traceLabel(chosen, L)
      : [
          lotCode && `${L("Charge", "Lot")} ${lotCode}`,
          serial && `${L("Serie", "Serial")} ${serial}`,
          expiresOn && `${L("MHD", "Expiry")} ${expiresOn}`,
        ]
          .filter(Boolean)
          .join(" · ");

    setDraft(input);
    setError(undefined);
    busy.current = true;
    setPending(true);
    try {
      const preview = await post<ManualMovementPreview>(
        `${path}/preview`,
        input,
      );
      setReview({
        path,
        input: {
          ...input,
          externalKey: crypto.randomUUID(),
          previewToken: preview.previewToken,
        },
        preview,
        trace,
      });
    } catch (issue) {
      setError(
        issue instanceof ApiError && issue.status < 500
          ? movementError(issue, L)
          : L(
              "Die Vorschau konnte nicht geladen werden.",
              "Could not load the movement preview.",
            ),
      );
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  async function confirm() {
    if (!review || busy.current) return;
    setError(undefined);
    busy.current = true;
    setPending(true);
    try {
      setResult(await post<ManualMovementResult>(review.path, review.input));
      setUncertain(false);
      onChanged();
    } catch (issue) {
      setError(movementError(issue, L));
      if (issue instanceof ApiError && issue.status < 500) {
        setUncertain(false);
        setReview(undefined);
      } else {
        setUncertain(true);
      }
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  if (!positions.length && !open) return null;
  return (
    <>
      <div>
        <Button type="button" variant="outline" onClick={() => setOpen(true)}>
          {title}
        </Button>
      </div>
      {open && (
        <Modal
          title={title}
          onClose={close}
          closeLabel={L("Dialog schließen", "Close dialog")}
        >
          <div className={styles.stack} aria-busy={pending}>
            {error && <Alert kind="error">{error}</Alert>}
            {result && (
              <Alert kind="success">
                {L("Lagerbewegung gebucht.", "Stock movement recorded.")}
              </Alert>
            )}
            {review ? (
              <>
                <dl className="record-detail grid min-w-0 gap-2 sm:grid-cols-2 [overflow-wrap:anywhere]">
                  <div>
                    <dt>{L("Lagerplatz", "Stock location")}</dt>
                    <dd>
                      {[
                        review.preview.warehouseCode,
                        zoneLabel,
                        review.preview.locationCode,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </dd>
                  </div>
                  <div>
                    <dt>{L("Art", "Kind")}</dt>
                    <dd>
                      {receipt
                        ? L("Wareneingang", "Receipt")
                        : L("Auslagerung", "Withdrawal")}
                    </dd>
                  </div>
                  <div>
                    <dt>{L("Sollmenge", "Expected quantity")}</dt>
                    <dd>
                      {number.format(review.preview.expectedQuantity)} {unit}
                    </dd>
                  </div>
                  <div>
                    <dt>{L("Istmenge", "Actual quantity")}</dt>
                    <dd>
                      {number.format(review.preview.actualQuantity)} {unit}
                    </dd>
                  </div>
                  <div>
                    <dt>{L("Abweichung", "Discrepancy")}</dt>
                    <dd>
                      {signed.format(review.preview.discrepancy)} {unit}
                    </dd>
                  </div>
                  <div>
                    <dt>
                      {L(
                        "Freier Bestand vor Buchung",
                        "Available stock before movement",
                      )}
                    </dt>
                    <dd>
                      {number.format(review.preview.available)} {unit}
                    </dd>
                  </div>
                  {review.trace && (
                    <div>
                      <dt>{L("Rückverfolgung", "Tracking")}</dt>
                      <dd>{review.trace}</dd>
                    </div>
                  )}
                  <div>
                    <dt>{L("Grund", "Reason")}</dt>
                    <dd>{review.input.reason}</dd>
                  </div>
                </dl>
                <div className="flex flex-wrap gap-2">
                  {result ? (
                    <Button type="button" onClick={close}>
                      {L("Schließen", "Close")}
                    </Button>
                  ) : (
                    <>
                      <Button
                        type="button"
                        onClick={() => void confirm()}
                        disabled={pending}
                      >
                        {uncertain
                          ? L("Bestätigung erneut senden", "Retry confirmation")
                          : L("Lagerbewegung bestätigen", "Confirm movement")}
                      </Button>
                      {!uncertain && (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={pending}
                          onClick={() => setReview(undefined)}
                        >
                          {L("Angaben ändern", "Change details")}
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </>
            ) : (
              <form
                className={styles.stack}
                onSubmit={(event) => void prepare(event)}
              >
                <fieldset className={styles.stack} disabled={pending}>
                  <label className="field-label">
                    {L("Lagerplatz", "Stock location")}
                    <select
                      className="input"
                      value={position?.id ?? ""}
                      required
                      onChange={(event) => {
                        setPositionId(event.currentTarget.value);
                        setCursorStack([]);
                      }}
                    >
                      <option value="">
                        {L("Lagerplatz auswählen", "Choose a stock location")}
                      </option>
                      {positions.map((row) => (
                        <option key={row.id} value={row.id}>
                          {positionName(row)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field-label">
                    {L("Art", "Kind")}
                    <select
                      className="input"
                      value={kind}
                      onChange={(event) =>
                        setKind(
                          event.currentTarget.value === "receipt"
                            ? "receipt"
                            : "withdrawal",
                        )
                      }
                    >
                      <option value="receipt">
                        {L("Wareneingang", "Receipt")}
                      </option>
                      <option value="withdrawal">
                        {L("Auslagerung", "Withdrawal")}
                      </option>
                    </select>
                  </label>
                  <label className="field-label">
                    {L("Sollmenge", "Expected quantity")} · {unit}
                    <Input
                      name="expectedQuantity"
                      type="number"
                      min={0}
                      max={1_000_000}
                      step={1}
                      required
                      defaultValue={draft?.expectedQuantity}
                    />
                  </label>
                  <label className="field-label">
                    {L("Istmenge", "Actual quantity")} · {unit}
                    <Input
                      name="actualQuantity"
                      type="number"
                      min={1}
                      max={serialized ? 1 : 1_000_000}
                      step={1}
                      required
                      defaultValue={serialized ? 1 : draft?.actualQuantity}
                    />
                  </label>
                  <label className="field-label">
                    {L("Grund", "Reason")}
                    <Input
                      name="reason"
                      maxLength={500}
                      required
                      defaultValue={draft?.reason}
                    />
                  </label>
                  {tracked && tracking.loading && (
                    <p className="field-hint" role="status">
                      {L(
                        "Rückverfolgung wird geladen …",
                        "Loading stock identities…",
                      )}
                    </p>
                  )}
                  {tracked && tracking.error && (
                    <Alert kind="error">
                      {L(
                        "Die Rückverfolgung ist derzeit nicht verfügbar.",
                        "Tracking is currently unavailable.",
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => tracking.refresh()}
                      >
                        {L("Erneut laden", "Retry")}
                      </Button>
                    </Alert>
                  )}
                  {tracked && receipt && (
                    <>
                      <label className="field-label">
                        {L("Charge", "Lot")}
                        <Input
                          name="lotCode"
                          maxLength={160}
                          required={
                            !serialized || tracking.fresh?.policy.expiryRequired
                          }
                          defaultValue={
                            draft?.kind === "receipt"
                              ? draft.lotCode
                              : undefined
                          }
                        />
                      </label>
                      {serialized && (
                        <label className="field-label">
                          {L("Seriennummer", "Serial number")}
                          <Input
                            name="serial"
                            maxLength={160}
                            required
                            defaultValue={
                              draft?.kind === "receipt"
                                ? draft.serial
                                : undefined
                            }
                          />
                        </label>
                      )}
                      <label className="field-label">
                        {L("MHD", "Expiry date")}
                        <Input
                          name="expiresOn"
                          type="date"
                          required={tracking.fresh?.policy.expiryRequired}
                          defaultValue={
                            draft?.kind === "receipt"
                              ? draft.expiresOn
                              : undefined
                          }
                        />
                      </label>
                    </>
                  )}
                  {tracked && !receipt && position && (
                    <>
                      <label className="field-label">
                        {L("Charge oder Seriennummer", "Lot or serial number")}
                        <select
                          key={`${position.id}:${cursor}`}
                          name="traceId"
                          className="input"
                          required
                          defaultValue={
                            draft?.kind === "withdrawal" ? draft.traceId : ""
                          }
                        >
                          <option value="">
                            {L(
                              "Rückverfolgung auswählen",
                              "Choose a stock identity",
                            )}
                          </option>
                          {traces.map((trace) => (
                            <option key={trace.id} value={trace.id}>
                              {traceLabel(trace, L)} ·{" "}
                              {number.format(trace.onHand - trace.reserved)}{" "}
                              {unit}
                            </option>
                          ))}
                        </select>
                      </label>
                      {tracking.fresh && !traces.length && (
                        <p className="field-hint">
                          {L(
                            "Auf dieser Seite ist keine verfügbare Charge oder Serie aufgeführt.",
                            "This page contains no available lots or serial numbers.",
                          )}
                        </p>
                      )}
                      {(cursor || nextCursor) && (
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            disabled={!cursor || tracking.loading}
                            onClick={() =>
                              setCursorStack((current) => current.slice(0, -1))
                            }
                          >
                            {L("Vorige Seite", "Previous page")}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            disabled={!nextCursor || tracking.loading}
                            onClick={() => {
                              if (nextCursor)
                                setCursorStack((current) => [
                                  ...current,
                                  nextCursor,
                                ]);
                            }}
                          >
                            {L("Nächste Seite", "Next page")}
                          </Button>
                        </div>
                      )}
                    </>
                  )}
                </fieldset>
                <div>
                  <Button
                    type="submit"
                    disabled={
                      !position || pending || (tracked && !tracking.fresh)
                    }
                  >
                    {L("Buchung prüfen", "Review movement")}
                  </Button>
                </div>
              </form>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
