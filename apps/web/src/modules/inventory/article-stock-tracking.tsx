"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { Alert, Button, Input, Loading } from "@/components/ui/primitives";
import { ApiError, patch, post } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type { ArticleDetail, StockPosition } from "./api";
import styles from "./article-details.module.css";
import { useInventoryQuery } from "./use-inventory-query";

type TrackingMode = "none" | "lot" | "serial";
type TrackingPolicy = {
  mode: TrackingMode;
  rotation: "fifo" | "fefo";
  expiryRequired: boolean;
  version: number;
};
type StockTrace = {
  id: string;
  itemId: string;
  lotCode: string | null;
  expiresOn: string | null;
  serial: string | null;
  receivedAt: string;
  expired: boolean;
  onHand: number;
  reserved: number;
  inspectionOnHand: number;
};
type TraceMovement = {
  traceId: string;
  movementId: string;
  kind: string;
  createdAt: string;
  delta: number;
  reservedDelta: number;
  inspectionDelta: number;
  reversesMovementId: string | null;
};
export type TrackingPage = {
  policy: TrackingPolicy;
  items: StockTrace[];
  movements: TraceMovement[];
  nextCursor: string | null;
  nextTraceCursor: string | null;
};
type Labels = (de: string, en: string) => string;

function trackingError(error: unknown, L: Labels) {
  if (error instanceof ApiError) {
    if ([401, 403, 404].includes(error.status))
      return L(
        "Du hast keinen Zugriff auf diese Aktion.",
        "You do not have access to this action.",
      );
    if (error.code === "STOCK_UNAVAILABLE")
      return L(
        "Der rückverfolgbare freie Bestand reicht nicht aus.",
        "There is insufficient traceable free stock.",
      );
    if (error.code === "RETRY_CONFLICT")
      return L(
        "Die Buchung wurde mit anderen Angaben gespeichert. Prüfe den Verlauf.",
        "This movement was recorded with other details. Check the history.",
      );
    if (error.code === "TRACKING_RECONCILIATION_REQUIRED")
      return L(
        "Vor der Umstellung muss der Altbestand eindeutig zugeordnet sein. Die Rückverfolgung bleibt unverändert.",
        "Existing stock needs an explicit assignment before changing the policy. Tracking remains unchanged.",
      );
    if (error.code === "TRACKING_PURCHASE_COMMITMENT_OPEN")
      return L(
        "Für diesen Artikel ist noch ein Einkaufswareneingang offen. Schließe ihn vor der Umstellung ab.",
        "A purchase receipt is still outstanding for this item. Close it before enabling tracking.",
      );
    if (error.code === "TRACKING_HISTORY_MODE_LOCKED")
      return L(
        "Die Rückverfolgungsart ist durch die bisherigen Buchungen festgelegt.",
        "Existing movements lock the tracking mode.",
      );
    if (error.code === "TRACKING_DUPLICATE_SERIAL")
      return L(
        "Diese Seriennummer ist schon vergeben.",
        "This serial number is already in use.",
      );
    if (/EXPIRY|EXPIR|LOT.*MISMATCH/.test(error.code))
      return L(
        "Prüfe das MHD und die Angaben zur Charge.",
        "Check the expiry date and lot details.",
      );
    if (error.status === 409)
      return L(
        "Der aktuelle Artikel- oder Lagerbestand lässt diese Änderung nicht zu. Prüfe den Bestand und lade die Daten neu.",
        "This change is unavailable with the current article or stock state. Review the stock and reload.",
      );
    if (error.status === 400 || error.status === 422)
      return L("Prüfe die Eingaben.", "Check the entered values.");
  }
  return L(
    "Die Aktion konnte nicht bestätigt werden. Versuche es mit denselben Angaben erneut.",
    "The action could not be confirmed. Retry with the same details.",
  );
}

function PolicyForm({
  policy,
  path,
  L,
  onSaved,
}: {
  policy: TrackingPolicy;
  path: string;
  L: Labels;
  onSaved: (result: TrackingPage) => void;
}) {
  const [mode, setMode] = useState(policy.mode);
  const [pending, setPending] = useState(false);
  const [issue, setIssue] = useState<string>();
  const saving = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current) return;
    const data = new FormData(event.currentTarget);
    saving.current = true;
    setIssue(undefined);
    setPending(true);
    try {
      onSaved(
        await patch<TrackingPage>(path, {
          mode,
          rotation: mode === "none" ? "fifo" : data.get("rotation"),
          expiryRequired: mode !== "none" && data.has("expiryRequired"),
          version: policy.version,
        }),
      );
    } catch (error) {
      setIssue(trackingError(error, L));
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  return (
    <form className={styles.stack} onSubmit={submit}>
      <fieldset className={styles.formGrid} disabled={pending}>
        <legend>
          {L("Rückverfolgung konfigurieren", "Configure tracking")}
        </legend>
        <label className="field-label">
          {L("Rückverfolgungsart", "Tracking mode")}
          <select
            className="input"
            value={mode}
            onChange={(event) =>
              setMode(event.currentTarget.value as TrackingMode)
            }
          >
            <option value="none">
              {L("Ohne Rückverfolgung", "No tracking")}
            </option>
            <option value="lot">{L("Charge", "Lot")}</option>
            <option value="serial">{L("Seriennummer", "Serial number")}</option>
          </select>
        </label>
        {mode !== "none" && (
          <>
            <label className="field-label">
              {L("Entnahmereihenfolge", "Allocation order")}
              <select
                className="input"
                name="rotation"
                defaultValue={policy.rotation}
              >
                <option value="fifo">
                  {L(
                    "FIFO – ältester Zugang zuerst",
                    "FIFO – oldest receipt first",
                  )}
                </option>
                <option value="fefo">
                  {L(
                    "FEFO – frühestes MHD zuerst",
                    "FEFO – earliest expiry first",
                  )}
                </option>
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                name="expiryRequired"
                defaultChecked={policy.expiryRequired}
              />{" "}
              {L(
                "MHD bei Zugang erforderlich",
                "Require expiry date on receipt",
              )}
            </label>
          </>
        )}
      </fieldset>
      {issue && <Alert kind="error">{issue}</Alert>}
      <Button type="submit" disabled={pending}>
        {L("Rückverfolgung speichern", "Save tracking policy")}
      </Button>
    </form>
  );
}

type TrackedMovementKind =
  | "receipt"
  | "withdrawal"
  | "return"
  | "inspection_restock"
  | "inspection_dispose";

function MovementForm({
  base,
  article,
  policy,
  traces,
  L,
  positionName,
  onBooked,
}: {
  base: string;
  article: ArticleDetail;
  policy: TrackingPolicy;
  traces: StockTrace[];
  L: Labels;
  positionName: (position: StockPosition) => string;
  onBooked: () => void;
}) {
  const [kind, setKind] = useState<TrackedMovementKind>("receipt");
  const [item, setItem] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string }>();
  const intent = useRef<{ payload: string; key: string } | undefined>(
    undefined,
  );
  const saving = useRef(false);
  const formId = useId();
  const receipt = kind === "receipt";
  const serializedReceipt = receipt && policy.mode === "serial";
  const needsOrigin = !receipt && kind !== "withdrawal";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const value = (key: string) => String(data.get(key) ?? "").trim();
    const itemId = value("position");
    const quantity = serializedReceipt ? 1 : Number(value("quantity"));
    const lotCode = value("lotCode");
    const expiresOn = value("expiresOn");
    const serial = value("serial");
    const reason = value("reason");
    const traceId = value("traceId");
    const originMovementId = value("originMovementId");
    if (
      !article.positions.some((position) => position.id === itemId) ||
      !reason ||
      !Number.isSafeInteger(quantity) ||
      quantity <= 0 ||
      (receipt &&
        ((policy.mode === "lot" && !lotCode) ||
          (serializedReceipt && !serial) ||
          (policy.expiryRequired && !expiresOn) ||
          (expiresOn && !lotCode))) ||
      (needsOrigin &&
        (!originMovementId ||
          !traces.some(
            (trace) => trace.id === traceId && trace.itemId === itemId,
          )))
    ) {
      setMessage({
        error: true,
        text: L("Prüfe die Eingaben.", "Check the entered values."),
      });
      return;
    }
    const body = {
      kind,
      ...(needsOrigin && { traceId, originMovementId }),
      quantity,
      reason,
      ...(receipt && {
        ...(lotCode && { lotCode }),
        ...(expiresOn && { expiresOn }),
        ...(serial && { serial }),
      }),
    };
    const payload = JSON.stringify({ itemId, body });
    if (intent.current?.payload !== payload)
      intent.current = { payload, key: crypto.randomUUID() };
    saving.current = true;
    setPending(true);
    setMessage(undefined);
    try {
      await post(
        `${base}/stock-items/${encodeURIComponent(itemId)}/tracked-movements`,
        {
          ...body,
          externalKey: intent.current.key,
        },
      );
      intent.current = undefined;
      form.reset();
      setKind("receipt");
      setItem("");
      onBooked();
      setMessage({
        error: false,
        text: L("Lagerbewegung gebucht.", "Stock movement recorded."),
      });
    } catch (error) {
      setMessage({ error: true, text: trackingError(error, L) });
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  return (
    <form className={styles.stack} onSubmit={submit} aria-labelledby={formId}>
      <fieldset className={styles.formGrid} disabled={pending}>
        <legend id={formId}>
          {L(
            "Rückverfolgbare Lagerbewegung buchen",
            "Record traceable stock movement",
          )}
        </legend>
        <label className="field-label">
          {L("Lagerposition", "Stock position")}
          <select
            name="position"
            className="input"
            value={item}
            onChange={(event) => setItem(event.currentTarget.value)}
            required
          >
            <option value="">
              {L("Lagerposition auswählen", "Choose a stock position")}
            </option>
            {article.positions.map((position) => (
              <option key={position.id} value={position.id}>
                {positionName(position)}
              </option>
            ))}
          </select>
        </label>
        <label className="field-label">
          {L("Buchungsart", "Movement type")}
          <select
            className="input"
            value={kind}
            onChange={(event) =>
              setKind(event.currentTarget.value as typeof kind)
            }
          >
            <option value="receipt">{L("Wareneingang", "Receipt")}</option>
            <option value="withdrawal">{L("Auslagerung", "Withdrawal")}</option>
            <option value="return">
              {L("Rücknahme in Prüfung", "Return to inspection")}
            </option>
            <option value="inspection_restock">
              {L("Prüfbestand freigeben", "Restock inspection stock")}
            </option>
            <option value="inspection_dispose">
              {L("Prüfbestand entsorgen", "Dispose inspection stock")}
            </option>
          </select>
        </label>
        <label className="field-label">
          {L("Menge", "Quantity")}
          {serializedReceipt ? (
            <Input value="1" readOnly />
          ) : (
            <Input
              name="quantity"
              type="number"
              min={1}
              max={1_000_000}
              step={1}
              required
            />
          )}
        </label>
        {receipt && (
          <>
            <label className="field-label">
              {L("Charge", "Lot")}
              <Input
                name="lotCode"
                required={policy.mode === "lot" || policy.expiryRequired}
                maxLength={160}
              />
            </label>
            {serializedReceipt && (
              <label className="field-label">
                {L("Seriennummer", "Serial number")}
                <Input name="serial" required maxLength={160} />
              </label>
            )}
            <label className="field-label">
              {L("MHD", "Expiry date")}
              <Input
                name="expiresOn"
                type="date"
                required={policy.expiryRequired}
              />
            </label>
          </>
        )}
        {needsOrigin && (
          <>
            <label className="field-label">
              {L("Charge oder Seriennummer", "Lot or serial number")}
              <select
                key={item}
                name="traceId"
                className="input"
                defaultValue=""
                required
              >
                <option value="">
                  {L("Eintrag auswählen", "Choose a trace")}
                </option>
                {traces
                  .filter((trace) => trace.itemId === item)
                  .map((trace) => (
                    <option key={trace.id} value={trace.id}>
                      {trace.serial ?? trace.lotCode ?? trace.id} ·{" "}
                      {trace.receivedAt.slice(0, 10)} · {trace.id.slice(0, 8)}
                    </option>
                  ))}
              </select>
            </label>
            <label className="field-label">
              {L(
                "Referenz der Ursprungsbewegung",
                "Original movement reference",
              )}
              <Input
                name="originMovementId"
                required
                maxLength={36}
                pattern="[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"
              />
            </label>
          </>
        )}
        <label className="field-label">
          {L("Grund", "Reason")}
          <Input name="reason" required maxLength={500} />
        </label>
      </fieldset>
      {message && (
        <Alert kind={message.error ? "error" : "info"}>{message.text}</Alert>
      )}
      <Button type="submit" disabled={pending}>
        {L("Lagerbewegung buchen", "Record movement")}
      </Button>
    </form>
  );
}

function TraceTables({
  data,
  article,
  positionName,
  L,
  locale,
}: {
  data: TrackingPage;
  article: ArticleDetail;
  positionName: (position: StockPosition) => string;
  L: Labels;
  locale: Locale;
}) {
  const names = new Map(
    article.positions.map((position) => [position.id, positionName(position)]),
  );
  const traceNames = new Map(
    data.items.map((row) => [row.id, row.serial ?? row.lotCode ?? row.id]),
  );
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: "short",
    timeStyle: "short",
  });
  const kinds: Record<string, string> = {
    correction: L("Bestandskorrektur", "Stock correction"),
    transfer_out: L("Umlagerungsabgang", "Transfer issue"),
    transfer_in: L("Umlagerungseingang", "Transfer receipt"),
    transfer_return: L("Umlagerungsrückführung", "Transfer return"),
    receipt: L("Wareneingang", "Receipt"),
    withdrawal: L("Auslagerung", "Withdrawal"),
    reservation: L("Reservierung", "Reservation"),
    cancellation: L("Freigabe", "Release"),
    delivery: L("Lieferung", "Delivery"),
    return: L("Retoure", "Return"),
    inspection_restock: L(
      "Prüfbestand freigegeben",
      "Inspection stock restocked",
    ),
    inspection_dispose: L("Prüfbestand entsorgt", "Inspection stock disposed"),
  };
  return (
    <>
      {data.items.length > 0 && (
        <div
          className="table-wrap"
          role="region"
          tabIndex={0}
          aria-label={L("Chargen- und Serienbestand", "Lot and serial stock")}
        >
          <table className="table-plain-head">
            <thead>
              <tr>
                {[
                  L("Lagerposition", "Stock position"),
                  L("Charge", "Lot"),
                  L("Seriennummer", "Serial number"),
                  L("MHD", "Expiry date"),
                  L("Zugang", "Received"),
                  L("Bestand", "On hand"),
                  L("Reserviert", "Reserved"),
                  L("Prüfbestand", "Inspection stock"),
                  L("Status", "Status"),
                ].map((label) => (
                  <th key={label} scope="col">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.items.map((row) => (
                <tr key={row.id}>
                  <td>{names.get(row.itemId) ?? "—"}</td>
                  <td>{row.lotCode ?? "—"}</td>
                  <td>{row.serial ?? "—"}</td>
                  <td>{row.expiresOn ?? "—"}</td>
                  <td>{date.format(new Date(row.receivedAt))}</td>
                  <td>{row.onHand}</td>
                  <td>{row.reserved}</td>
                  <td>{row.inspectionOnHand}</td>
                  <td>{row.expired ? L("Abgelaufen", "Expired") : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data.movements.length > 0 && (
        <div
          className="table-wrap"
          role="region"
          tabIndex={0}
          aria-label={L("Rückverfolgungsverlauf", "Tracking history")}
        >
          <table className="table-plain-head">
            <thead>
              <tr>
                {[
                  L("Zeitpunkt", "Time"),
                  L("Charge oder Serie", "Lot or serial"),
                  L("Buchungsart", "Movement type"),
                  L("Bestandsänderung", "Stock change"),
                  L("Reservierungsänderung", "Reservation change"),
                  L("Prüfbestandsänderung", "Inspection change"),
                  L("Bewegungsreferenz", "Movement reference"),
                  L("Gegenbuchung zu", "Reverses movement"),
                ].map((label) => (
                  <th key={label} scope="col">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.movements.map((row) => (
                <tr key={`${row.traceId}:${row.movementId}`}>
                  <td>{date.format(new Date(row.createdAt))}</td>
                  <td>{traceNames.get(row.traceId) ?? row.traceId}</td>
                  <td>{kinds[row.kind] ?? row.kind}</td>
                  <td>{row.delta}</td>
                  <td>{row.reservedDelta}</td>
                  <td>{row.inspectionDelta}</td>
                  <td className="break-all">{row.movementId}</td>
                  <td className="break-all">{row.reversesMovementId ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!data.items.length && !data.movements.length && (
        <p>
          {L(
            "Es gibt noch keine rückverfolgbaren Lagerbewegungen.",
            "There are no traceable stock movements yet.",
          )}
        </p>
      )}
    </>
  );
}

export function ArticleStockTracking({
  article,
  base,
  locale,
  write,
  positionName,
  historyRevision,
  onChanged,
}: {
  article: ArticleDetail;
  base: string;
  locale: Locale;
  write: boolean;
  positionName: (position: StockPosition) => string;
  historyRevision?: number;
  onChanged: () => void;
}) {
  const L: Labels = (de, en) => (locale === "de" ? de : en);
  const [open, setOpen] = useState(false);
  const [pages, setPages] = useState<string[]>([]);
  const [tracePages, setTracePages] = useState<string[]>([]);
  const path = `${base}/articles/${encodeURIComponent(article.id)}/tracking`;
  const queryParams = new URLSearchParams();
  if (pages.length) queryParams.set("cursor", pages[pages.length - 1]!);
  if (tracePages.length)
    queryParams.set("traceCursor", tracePages[tracePages.length - 1]!);
  const query = useInventoryQuery<TrackingPage>(
    open ? `${path}${queryParams.size ? `?${queryParams}` : ""}` : null,
    historyRevision,
  );
  const data = query.data;
  const policy = data?.policy;
  function refresh(result?: TrackingPage) {
    setPages([]);
    setTracePages([]);
    query.refresh(queryParams.size ? undefined : result);
    onChanged();
  }

  return (
    <details
      className={styles.positionForm}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        {L("Charge, Serie und MHD", "Lots, serial numbers and expiry")}
      </summary>
      {open && (
        <section className={styles.stack}>
          {query.error && (
            <Alert kind="error">
              {L(
                "Die Lagerverfolgung konnte nicht geladen werden.",
                "Tracking could not be loaded.",
              )}{" "}
              <Button
                type="button"
                variant="outline"
                onClick={() => query.refresh()}
              >
                {L("Erneut laden", "Retry")}
              </Button>
            </Alert>
          )}
          {query.loading && (
            <Loading
              label={L("Rückverfolgung wird geladen …", "Loading tracking…")}
            />
          )}
          {policy && data && (
            <>
              {write && policy.mode === "none" && (
                <p>
                  {L(
                    "Die Rückverfolgung lässt sich erst aktivieren, wenn der Artikel weder physischen Bestand noch offene Reservierungen oder Sperren hat.",
                    "Activate tracking only when this article has no physical stock, outstanding reservations or holds.",
                  )}
                </p>
              )}
              {write && (
                <PolicyForm
                  key={policy.version}
                  policy={policy}
                  path={path}
                  L={L}
                  onSaved={refresh}
                />
              )}
              {policy.mode !== "none" && (
                <>
                  <p>
                    {policy.rotation === "fefo"
                      ? L("FEFO", "FEFO")
                      : L("FIFO", "FIFO")}{" "}
                    ·{" "}
                    {policy.mode === "lot"
                      ? L("Chargen", "Lots")
                      : L("Seriennummern", "Serial numbers")}
                  </p>
                  <p>
                    {L(
                      "Abgelaufener Bestand bleibt physisch erfasst und steht nicht zur Entnahme bereit.",
                      "Expired stock remains physically recorded and is unavailable for withdrawal.",
                    )}
                  </p>
                  <p>
                    {L(
                      "Buchungen für rückverfolgbaren Bestand laufen über diesen Bereich. Automatische Zugänge aus dem Einkauf, allgemeine Bestandssperren und Rücknahmen ohne Ursprungsbewegung bleiben gesperrt.",
                      "Use this section to book traceable stock. Automatic purchase receipts, general stock holds and returns without an original movement are unavailable.",
                    )}
                  </p>
                  {article.positions.length ? (
                    write && (
                      <MovementForm
                        key={`${policy.mode}:${policy.expiryRequired}`}
                        base={base}
                        article={article}
                        policy={policy}
                        traces={data.items}
                        L={L}
                        positionName={positionName}
                        onBooked={refresh}
                      />
                    )
                  ) : (
                    <p>
                      {L(
                        "Lege zuerst eine Lagerposition an.",
                        "Add a stock position first.",
                      )}
                    </p>
                  )}
                </>
              )}
              <TraceTables
                data={data}
                article={article}
                positionName={positionName}
                L={L}
                locale={locale}
              />
            </>
          )}
          {(tracePages.length > 0 || data?.nextTraceCursor) && (
            <nav
              className="flex flex-wrap gap-2"
              aria-label={L(
                "Chargen- und Serienseiten",
                "Lot and serial pages",
              )}
            >
              {tracePages.length > 0 && (
                <Button
                  variant="outline"
                  type="button"
                  onClick={() =>
                    setTracePages((current) => current.slice(0, -1))
                  }
                >
                  {L(
                    "Vorherige Charge- und Serienseite",
                    "Previous lot and serial page",
                  )}
                </Button>
              )}
              {data?.nextTraceCursor && (
                <Button
                  variant="outline"
                  type="button"
                  onClick={() =>
                    setTracePages((current) => [
                      ...current,
                      data.nextTraceCursor!,
                    ])
                  }
                >
                  {L("Weitere Chargen und Serien", "More lots and serials")}
                </Button>
              )}
            </nav>
          )}
          {(pages.length > 0 || data?.nextCursor) && (
            <nav
              className="flex flex-wrap gap-2"
              aria-label={L("Seiten der Rückverfolgung", "Tracking pages")}
            >
              {pages.length > 0 && (
                <Button
                  variant="outline"
                  type="button"
                  onClick={() => setPages((current) => current.slice(0, -1))}
                >
                  {L("Neuere Einträge", "Newer entries")}
                </Button>
              )}
              {data?.nextCursor && (
                <Button
                  variant="outline"
                  type="button"
                  onClick={() =>
                    setPages((current) => [...current, data.nextCursor!])
                  }
                >
                  {L("Ältere Einträge", "Older entries")}
                </Button>
              )}
            </nav>
          )}
        </section>
      )}
    </details>
  );
}
