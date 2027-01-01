"use client";

import { DateField } from "@/components/ui/date-field";
import { useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Checkbox,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { ApiError, post } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { useWorkspace } from "@/components/workspace-context";
import { useModuleAccess, type ModuleMember } from "@/platform/ui/module-access";
import type { CountList, CountSession } from "../../../../../packages/schemas/src/inventory-counts";
import type { InventoryValuationReadiness } from "../../../../../packages/schemas/src/inventory-valuation-readiness";
import type { ArticleDetail, StockPosition } from "./api";
import type { WarehouseCatalog } from "./warehouse-api";
import { useInventoryQuery } from "./use-inventory-query";

type Action = "start" | "observe" | "recount" | "approve" | "reassign";
type Command = { path: string; input: object; action?: Action };

export function ArticleStockCounts({
  initiallyOpen = false,
  article, base, locale, write, warehouses, positionName, onChanged,
}: {
  initiallyOpen?: boolean;
  article: ArticleDetail;
  base: string;
  locale: Locale;
  write: boolean;
  warehouses: WarehouseCatalog | null;
  positionName: (position: StockPosition) => string;
  onChanged: () => void;
}) {
  const L = (de: string, en: string) => locale === "de" ? de : en;
  const title = L("Inventur", "Stock counts");
  const owner = useModuleAccess("inventory").owner;
  const { identity } = useWorkspace();
  const [open, setOpen] = useState(initiallyOpen);
  const [warehouseId, setWarehouse] = useState("");
  const [kind, setKind] = useState<"scheduled" | "cycle">("scheduled");
  const [cursor, setCursor] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [create, setCreate] = useState(false);
  const [action, setAction] = useState<Action>();
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState<Command>();
  const busy = useRef(false);

  const warehouseList = warehouses?.warehouses ?? [];
  const activeWarehouse = warehouseList.find(({ active, type }) => active && type === "standard");
  const selectedWarehouse = warehouseId || activeWarehouse?.id || warehouseList[0]?.id || "";
  const selectedRecord = warehouseList.find(({ id }) => id === selectedWarehouse);
  const allowPlan = selectedRecord?.active && selectedRecord.type === "standard";
  const positions = allowPlan ? article.positions.filter(({ warehouseId, locationId }) =>
    warehouseId === selectedWarehouse && warehouses?.locations.some(({ id, active }) => id === locationId && active),
  ) : [];
  const path = `${base}/counts`;
  const memberQuery = useInventoryQuery<{ items: ModuleMember[] }>(open ? `${base}/members` : null);
  const members = memberQuery.data?.items ?? [];
  const listing = useInventoryQuery<CountList>(
    open && selectedWarehouse ? `${path}?warehouseId=${encodeURIComponent(selectedWarehouse)}&articleId=${encodeURIComponent(article.id)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}` : null,
  );
  const detail = useInventoryQuery<CountSession>(open && sessionId ? `${path}/${encodeURIComponent(sessionId)}` : null);
  const valuation = useInventoryQuery<InventoryValuationReadiness>(
    open ? `${base}/articles/${encodeURIComponent(article.id)}/valuation-readiness` : null,
  );
  const session = detail.data;
  const assigned = session?.assigneeId === identity.user.id;
  const created = session?.history.find(({ action }) => action === "create")?.actorId === identity.user.id;

  const formatDate = (date: string) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" })
    .format(new Date(date.length === 10 ? `${date}T00:00:00Z` : date));
  const person = (id: string) => members.find(({ userId }) => userId === id)?.name ?? id;
  const statuses = {
    planned: L("Geplant", "Planned"),
    counting: L("In Zählung", "Counting"),
    review: L("Zur Prüfung", "Ready for review"),
    closed: L("Abgeschlossen", "Closed"),
  };
  const labels = {
    start: L("Zählung starten", "Start count"),
    observe: L("Zählwerte erfassen", "Record count"),
    recount: L("Nachzählung anfordern", "Request recount"),
    approve: L("Inventur freigeben", "Approve stock count"),
    reassign: L("Zählung zuweisen", "Reassign count"),
  };
  const historyLabels: Record<string, string> = {
    created: L("Angelegt", "Created"),
    create: L("Angelegt", "Created"),
    start: labels.start,
    observe: labels.observe,
    recount: labels.recount,
    approve: labels.approve,
    reassign: labels.reassign,
  };

  function close() {
    if (busy.current) return;
    setOpen(false);
  }

  async function send(command: Command) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    setSuccess("");
    try {
      const result = await post<CountSession>(command.path, command.input);
      setRetry(undefined);
      setCreate(false);
      setAction(undefined);
      setSessionId(result.id);
      if (sessionId === result.id) detail.refresh(result);
      listing.refresh();
      if (command.action === "approve") onChanged();
      setSuccess(L("Inventur gespeichert.", "Stock count saved."));
    } catch (reason) {
      if (!(reason instanceof ApiError) || reason.status >= 500) {
        setRetry(command);
        setError(L("Der Buchungsstatus ist unbekannt. Sende denselben Auftrag erneut.", "The outcome is unknown. Retry the same request."));
      } else {
        setRetry(undefined);
        if (reason.status === 409) {
          detail.refresh();
          setAction(undefined);
          setError(reason.code === "COUNT_INSPECTION_REQUIRES_DISPOSITION"
            ? L(
              "Prüfbestandsdifferenzen müssen im vorhandenen Retourenprozess bearbeitet werden. Fordere nach der Disposition eine Nachzählung an.",
              "Resolve inspection stock differences through the existing return disposition. Then request a recount.",
            )
            : L(
              "Die Buchung ist mit dem aktuellen Bestand oder Sitzungsstand nicht möglich. Prüfe den Verlauf und fordere bei Bedarf eine Nachzählung an.",
              "The current stock or session state prevents this step. Check the history and request a recount if needed.",
            ));
        } else if (reason.status === 403 || reason.status === 404) {
          setError(L("Diese Aktion ist für dich nicht verfügbar.", "This action is unavailable to you."));
        } else {
          setError(L("Prüfe Lagerplatz, Zählmengen, Termin und Pflichtangaben.", "Check the selected positions, quantities, date and required fields."));
        }
      }
    } finally {
      setPending(false);
      busy.current = false;
    }
  }

  function submitCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const itemIds = data.getAll("itemIds");
    if (!itemIds.length) {
      setError(L("Wähle mindestens eine Lagerposition.", "Select at least one stock position."));
      return;
    }
    const assigneeId = data.get("assigneeId");
    const frequencyDays = data.get("frequencyDays");
    void send({ path, input: {
      requestId: crypto.randomUUID(), warehouseId: selectedWarehouse, kind,
      scheduledOn: data.get("scheduledOn"), blind: data.has("blind"),
      itemIds, reason: data.get("reason"),
      ...(assigneeId ? { assigneeId } : {}),
      ...(kind === "cycle" && frequencyDays ? { frequencyDays: Number(frequencyDays) } : {}),
    } });
  }

  function submitAction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session || !action || !detail.fresh) return;
    const data = new FormData(event.currentTarget);
    void send({
      path: `${path}/${encodeURIComponent(session.id)}/${action}`, action,
      input: {
        requestId: crypto.randomUUID(), version: session.version, reason: data.get("reason"),
        ...(action === "reassign" ? { assigneeId: data.get("assigneeId") } : {}),
        ...(action === "observe" ? { lines: session.lines.map(({ id }) => ({
          id, onHand: Number(data.get(`${id}:onHand`)),
          inspectionOnHand: Number(data.get(`${id}:inspectionOnHand`)),
        })) } : {}),
      },
    });
  }

  function selectSession(id: string) {
    if (pending || retry) return;
    setSessionId(id);
    setCreate(false);
    setAction(undefined);
    setError("");
    setSuccess("");
  }

  const itemName = ({ itemId, location, lotCode, serial }: CountSession["lines"][number]) => {
    const position = article.positions.find(({ id }) => id === itemId);
    return [
      position ? positionName(position) : location,
      lotCode && `${L("Charge", "Lot")} ${lotCode}`,
      serial && `${L("Seriennummer", "Serial number")} ${serial}`,
    ].filter(Boolean).join(" · ");
  };

  return <>
    <Button type="button" variant="outline" onClick={() => setOpen(true)}>{title}</Button>
    {open && <Modal title={title} onClose={close} wide>
      <div className="work-stack" aria-busy={pending}>
        {error && <Alert kind="error">{error}</Alert>}
        {success && <Alert kind="success">{success}</Alert>}
        {retry && <Button type="button" disabled={pending} onClick={() => void send(retry)}>
          {L("Denselben Auftrag erneut senden", "Retry the same request")}
        </Button>}
        <label className="field-label">
          {L("Inventurlager", "Count warehouse")}
          <select className="input" value={selectedWarehouse} disabled={pending || !!retry} onChange={(event) => {
            setWarehouse(event.target.value);
            setCursor("");
            selectSession("");
          }}>
            {warehouseList.map(({ id, code, name, active }) => <option key={id} value={id}>{code} · {name}{active ? "" : ` · ${L("Inaktiv", "Inactive")}`}</option>)}
          </select>
        </label>
        <section className="work-stack" aria-label={L("Bestandsbewertung", "Stock valuation")}>
          <h3>{L("Bestandsbewertung", "Stock valuation")}</h3>
          {valuation.loading && <Loading label={L("Bewertungsstatus wird geladen", "Loading valuation status")} />}
          {valuation.error && <Alert kind="error">{L("Bewertungsstatus konnte nicht geladen werden.", "Could not load valuation status.")}</Alert>}
          {valuation.data && <div>
            <p>{L("Unbewertet. Die Freigabe der Bewertungsmethode steht aus.", "Unvalued. The valuation method is awaiting approval.")}</p>
            <p>{valuation.data.receiptCostEvidence === "available"
              ? L("Eingangskostenbelege vorhanden.", "Receipt cost evidence available.")
              : valuation.data.receiptCostEvidence === "missing"
                ? L("Eingangskostenbelege fehlen.", "Receipt cost evidence is missing.")
                : L("Eingangskostenbelege nicht verfügbar.", "Receipt cost evidence unavailable.")}</p>
            <p>{L("Währungsumrechnung noch nicht geprüft.", "Currency conversion has not been evaluated.")}</p>
          </div>}
        </section>
        {!selectedWarehouse && <p>{L("Kein Lager verfügbar.", "No warehouse is available.")}</p>}
        {listing.loading && !listing.data && <Loading label={L("Inventuren werden geladen", "Loading stock counts")} />}
        {listing.error && <Alert kind="error">{L("Inventurhistorie konnte nicht geladen werden.", "Could not load stock count history.")}</Alert>}
        {selectedWarehouse && !sessionId && !create && <>
          <h3>{L("Inventurhistorie", "Stock count history")}</h3>
          {!listing.loading && !listing.data?.items.length && <p>{L("Für dieses Lager gibt es keine Inventur.", "There are no stock counts for this warehouse.")}</p>}
          <ul className="work-stack">
            {listing.data?.items.map((entry) => <li key={entry.id}>
              <Button type="button" variant="outline" disabled={!!retry} onClick={() => selectSession(entry.id)}>
                {formatDate(entry.scheduledOn)} · {statuses[entry.status]} · {entry.kind === "cycle" ? L("Rollierend", "Cycle count") : L("Stichtag", "Scheduled count")}
              </Button>
            </li>)}
          </ul>
          {(cursor || listing.data?.nextCursor) && <div className="flex flex-wrap gap-[var(--ods-space-8)]">
            {cursor && <Button type="button" variant="outline" onClick={() => setCursor("")}>{L("Neueste", "Newest")}</Button>}
            {listing.data?.nextCursor && <Button type="button" variant="outline" onClick={() => setCursor(listing.data?.nextCursor ?? "")}>{L("Ältere", "Older")}</Button>}
          </div>}
          {write && positions.length > 0 && <Button type="button" disabled={!!retry} onClick={() => setCreate(true)}>{L("Inventur planen", "Plan stock count")}</Button>}
          {write && allowPlan && positions.length === 0 && <p>{L("Dieser Artikel hat im gewählten Lager keine aktive Lagerposition.", "This article has no active stock position in the selected warehouse.")}</p>}
        </>}
        {create && <form className="work-stack" onSubmit={submitCreate}>
          <fieldset className="work-stack" disabled={pending || !!retry}>
            <legend>{L("Inventur planen", "Plan stock count")}</legend>
            <label className="field-label">{L("Inventurart", "Count type")}
              <select className="input" value={kind} onChange={(event) => setKind(event.target.value as typeof kind)}>
                <option value="scheduled">{L("Stichtag", "Scheduled count")}</option>
                <option value="cycle">{L("Rollierend", "Cycle count")}</option>
              </select>
            </label>
            <DateField label={L("Zähltermin", "Count date")} locale={locale} name="scheduledOn" required />
            {kind === "cycle" && <label className="field-label">{L("Intervall in Tagen", "Frequency in days")}<Input name="frequencyDays" type="number" min={1} max={365} required /></label>}
            <label className="field-label">{L("Zugewiesen an", "Assigned to")}
              <select className="input" name="assigneeId">
                <option value="">{L("Keine feste Zuweisung", "Unassigned")}</option>
                {members.filter(({ role }) => role !== "viewer").map(({ userId, name }) => <option key={userId} value={userId}>{name}</option>)}
              </select>
            </label>
            <label><Checkbox name="blind" /> {L("Blind zählen", "Blind count")}</label>
            <fieldset className="work-stack">
              <legend>{L("Lagerpositionen", "Stock positions")}</legend>
              {positions.map((position) => <label key={position.id}>
                <Checkbox name="itemIds" value={position.id} /> {positionName(position)}
              </label>)}
            </fieldset>
            <label className="field-label">{L("Grund", "Reason")}<Input name="reason" maxLength={500} required /></label>
            <div className="flex flex-wrap gap-[var(--ods-space-8)]">
              <Button type="submit">{L("Plan speichern", "Save count plan")}</Button>
              <Button type="button" variant="outline" onClick={() => setCreate(false)}>{L("Zurück", "Back")}</Button>
            </div>
          </fieldset>
        </form>}
        {sessionId && <Button type="button" variant="outline" disabled={pending || !!retry} onClick={() => selectSession("")}>{L("Zur Inventurhistorie", "Back to stock count history")}</Button>}
        {detail.loading && sessionId && !session && <Loading label={L("Inventurdetails werden geladen", "Loading count details")} />}
        {detail.error && <Alert kind="error">{L("Inventurdetails konnten nicht geladen werden.", "Could not load count details.")}</Alert>}
        {session && <>
          <h3>{statuses[session.status]} · {formatDate(session.scheduledOn)}</h3>
          <p>{session.reason}</p>
          <p>{L("Zählrunde", "Count round")} {session.round} · {session.kind === "cycle" ? L("Rollierend", "Cycle count") : L("Stichtag", "Scheduled count")}
            {session.frequencyDays ? ` · ${L("Intervall", "Frequency")} ${session.frequencyDays} ${L("Tage", "days")}` : ""}
            {session.assigneeId ? ` · ${L("Zugewiesen an", "Assigned to")} ${person(session.assigneeId)}` : ""}
          </p>
          {session.countedAsOf && <p>{L("Sollstand vom", "Snapshot date")} {formatDate(session.countedAsOf)}</p>}
          {!action && session.lines.length > 0 && <ul className="work-stack">
            {session.lines.map((line) => <li key={line.id} className="border-t pt-2 [overflow-wrap:anywhere]">
              <strong>{itemName(line)}</strong>
              {line.expectedOnHand != null && <div>{L("Soll", "Expected")} {line.expectedOnHand} · {L("Prüfbestand", "Inspection")} {line.expectedInspectionOnHand}</div>}
              {line.observedOnHand != null && <div>{L("Ist", "Observed")} {line.observedOnHand} · {L("Prüfbestand", "Inspection")} {line.observedInspectionOnHand}</div>}
              {line.movementId && <div>{L("Korrekturbuchung", "Correction movement")} {line.movementId}</div>}
            </li>)}
          </ul>}
          {!action && write && session.status !== "closed" && <div className="flex flex-wrap gap-[var(--ods-space-8)]">
            {([
              ...(session.status === "planned" && (owner || assigned) ? ["start"] : []),
              ...(session.status === "counting" && assigned ? ["observe"] : []),
              ...(session.status === "review" && (owner || assigned) ? (owner ? ["recount", "approve"] : ["recount"]) : []),
              ...(owner || assigned || created ? ["reassign"] : []),
            ] as Action[]).map((value) => <Button key={value} type="button" variant="outline" disabled={!detail.fresh || pending || !!retry} onClick={() => {
              setError("");
              setAction(value);
            }}>{labels[value]}</Button>)}
          </div>}
          {action && <form key={`${session.id}:${session.version}:${action}`} className="work-stack" onSubmit={submitAction}>
            <fieldset className="work-stack" disabled={pending || !detail.fresh || !!retry}>
              <legend>{labels[action]}</legend>
              {action === "observe" && session.lines.map((line) => <fieldset key={line.id} className="work-stack border-t pt-2">
                <legend className="[overflow-wrap:anywhere]">{itemName(line)}</legend>
                <label className="field-label">{L("Gezählter Bestand", "Counted stock")}<Input name={`${line.id}:onHand`} type="number" min={0} required /></label>
                <label className="field-label">{L("Gezählter Prüfbestand", "Counted inspection stock")}<Input name={`${line.id}:inspectionOnHand`} type="number" min={0} required /></label>
              </fieldset>)}
              {action === "reassign" && <label className="field-label">{L("Zugewiesen an", "Assigned to")}
                <select className="input" name="assigneeId" required defaultValue={session.assigneeId ?? ""}>
                  <option value="">{L("Person wählen", "Select person")}</option>
                  {members.filter(({ role }) => role !== "viewer").map(({ userId, name }) => <option key={userId} value={userId}>{name}</option>)}
                </select>
              </label>}
              {action === "approve" && <p>{L("Die Freigabe schließt die Sitzung ab und bucht geprüfte Differenzen als Korrektur.", "Approval closes this session and books verified differences as corrections.")}</p>}
              <label className="field-label">{L("Grund", "Reason")}<Input name="reason" maxLength={500} required /></label>
              <div className="flex flex-wrap gap-[var(--ods-space-8)]">
                <Button type="submit">{L("Bestätigen", "Confirm")}</Button>
                <Button type="button" variant="outline" onClick={() => setAction(undefined)}>{L("Zurück", "Back")}</Button>
              </div>
            </fieldset>
          </form>}
          <h4>{L("Sitzungsverlauf", "Session history")}</h4>
          <ul className="work-stack">
            {session.history.map((entry, index) => <li key={`${entry.at}:${index}`} className="[overflow-wrap:anywhere]">
              <strong>{historyLabels[entry.action] ?? entry.action}</strong> · {formatDate(entry.at)} · {person(entry.actorId)}
              <div>{entry.reason}</div>
              {entry.lines?.length ? <details>
                <summary>{L("Zählwerte der Runde", "Round quantities")} {entry.round}</summary>
                <ul>
                  {entry.lines.map((line) => <li key={line.id}>
                    <strong>{itemName(line)}</strong>
                    <div>{L("Soll", "Expected")} {line.expectedOnHand} · {L("Prüfbestand", "Inspection")} {line.expectedInspectionOnHand}</div>
                    <div>{L("Ist", "Observed")} {line.observedOnHand} · {L("Prüfbestand", "Inspection")} {line.observedInspectionOnHand}</div>
                  </li>)}
                </ul>
              </details> : null}
            </li>)}
          </ul>
        </>}
      </div>
    </Modal>}
  </>;
}
