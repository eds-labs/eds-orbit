"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { Alert, Badge, Button, Input, Modal } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { post, useMutation } from "@/lib/api";
import type { ReservationBindingView } from "../../../../../packages/schemas/src/sales-reservation-lifecycle";
import { displaySalesQuantity } from "./sales-position-values";

const labels = {
  active: ["Gebunden", "Reserved"], spent: ["Beendet", "Closed"],
  expired: ["Abgelaufen", "Expired"], clarification: ["Prüfung nötig", "Review required"],
} as const;
const reasons: Record<string, [string, string]> = {
  RESERVATION_EXPIRED: ["Frist abgelaufen", "Deadline elapsed"],
  RESERVATION_DELIVERED: ["Durch Lieferung verbraucht", "Consumed by delivery"],
  RESERVATION_NATIVE_RELEASE: ["Im Auftrag freigegeben", "Released in the order"],
  RESERVATION_PAYMENT_PAID: ["Auftrag bezahlt", "Order paid"],
  RESERVATION_PAYMENT_PARTIAL: ["Teilzahlung schützt die gebundene Menge", "Partial payment protects the reserved stock"],
  RESERVATION_PAYMENT_UNKNOWN: ["Zahlung ungeklärt", "Payment evidence unavailable"],
  RESERVATION_PICK_IN_PROGRESS: ["Kommissionierung läuft", "Picking in progress"],
  RESERVATION_SHIPMENT_IN_PROGRESS: ["Verpackung oder Versand läuft", "Packing or shipment in progress"],
  RESERVATION_INVENTORY_CONFLICT: ["Bestand muss geklärt werden", "Inventory needs review"],
  RESERVATION_ORDER_HOLD: ["Auftrag gesperrt", "Order on hold"],
  RESERVATION_EXTERNAL_AUTHORITY: ["Extern gebunden", "Externally reserved"],
  RESERVATION_NATIVE_CHANGED: ["Warenbindung muss geprüft werden", "Stock binding needs review"],
};

function localValue(date: Date, zone: string) {
  const part = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  const fields = Object.fromEntries(part.map(({ type, value }) => [type, value]));
  return `${fields.year}-${fields.month}-${fields.day}T${fields.hour}:${fields.minute}`;
}

/** Treat a nonexistent or ambiguous wall time as invalid in the project's zone. */
export function projectDeadline(local: string, zone: string) {
  const desired = Date.parse(local + "Z");
  if (!Number.isFinite(desired)) return null;
  const offsets = new Set([-1, 0, 1].map((day) => {
    const probe = desired + day * 86_400_000;
    return Date.parse(localValue(new Date(probe), zone) + "Z") - probe;
  }));
  const stamps = [...offsets].map((offset) => new Date(desired - offset))
    .filter((value) => localValue(value, zone) === local);
  return stamps.length === 1 ? stamps[0]!.toISOString() : null;
}

function LifecycleAction({ binding, path, action, onClose, refresh }: {
  binding: ReservationBindingView; path: string; action: "deadline" | "reallocate";
  onClose: () => void; refresh: () => void;
}) {
  const { project, locale } = useWorkspace();
  const id = useId();
  const zone = project.timezone ?? "UTC";
  const L = (de: string, en: string) => locale === "de" ? de : en;
  const mutation = useMutation();
  const token = useRef<{ body: string; id: string } | null>(null);
  const [invalid, setInvalid] = useState(false);
  const title = action === "deadline" ? L("Ablauffrist bearbeiten", "Edit expiry deadline") : L("Neubindung zur Prüfung freigeben", "Authorize reallocation");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const end = String(fields.get("deadline") ?? "");
    const expiresAt = end ? projectDeadline(end, zone) : null;
    setInvalid(Boolean(end && !expiresAt));
    if (end && !expiresAt) return;
    const payload = {
      action, version: binding.version, reason: String(fields.get("reason") ?? ""),
      ...(action === "deadline" && { expiresAt, confirmShorter: fields.get("shorter") === "on" }),
    };
    const body = JSON.stringify(payload);
    if (token.current?.body !== body) token.current = { body, id: crypto.randomUUID() };
    const requestId = token.current.id;
    if (await mutation.run(() => post<ReservationBindingView>(
      path + "/lifecycle/" + binding.id, { ...payload, requestId },
    ))) {
      refresh();
      onClose();
    }
  }
  return <Modal title={title} closeLabel={L("Dialog schließen", "Close dialog")} onClose={onClose}>
    <form className="work-stack" id={id} onSubmit={(event) => void submit(event)}>
      {action === "deadline" && <>
        <label className="grid gap-ods-4">{L("Ablaufdatum und Uhrzeit", "Expiry date and time")} ({zone})
          <Input name="deadline" type="datetime-local" defaultValue={binding.expiresAt ? localValue(new Date(binding.expiresAt), zone) : ""} />
        </label>
        <p>{L("Ein leeres Feld entfernt die Frist.", "Leave empty to remove the deadline.")}</p>
        <label className="inline-flex items-center gap-ods-8"><input type="checkbox" name="shorter" />{L("Eine frühere Frist ausdrücklich bestätigen", "Confirm an earlier deadline")}</label>
      </>}
      <label className="grid gap-ods-4">{L("Grund", "Reason")}<Input name="reason" maxLength={240} required /></label>
      {invalid && <Alert kind="error">{L("Die Uhrzeit ist in der Projektzeitzone nicht eindeutig.", "This time is ambiguous or unavailable in the project time zone.")}</Alert>}
      {mutation.error && <Alert kind="error">{L("Die Änderung konnte nicht bestätigt werden. Prüfe Frist und aktuelle Fassung.", "The change could not be confirmed. Check the deadline and current revision.")}</Alert>}
      <div className="flex flex-wrap gap-ods-8">
        <Button type="submit" disabled={mutation.pending}>{L("Speichern", "Save")}</Button>
        <Button type="button" variant="outline" onClick={onClose}>{L("Abbrechen", "Cancel")}</Button>
      </div>
    </form>
  </Modal>;
}

export function ReservationLifecyclePanel({ bindings, path, canWrite, refresh }: {
  bindings: ReservationBindingView[]; path: string; canWrite: boolean; refresh: () => void;
}) {
  const { locale, project } = useWorkspace();
  const lang = locale === "de" ? 0 : 1;
  const L = (de: string, en: string) => lang === 0 ? de : en;
  const [edit, setEdit] = useState<{ binding: ReservationBindingView; action: "deadline" | "reallocate" }>();
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: project.timezone });
  function open(binding: ReservationBindingView, action: "deadline" | "reallocate", button: HTMLButtonElement) {
    button.focus({ preventScroll: true });
    setEdit({ binding, action });
  }
  return <>
    <ul className="work-stack">
      {bindings.map((binding) => {
        const reason = binding.reason && reasons[binding.reason];
        return <li className="work-stack" key={binding.id}>
          <div className="flex flex-wrap items-center gap-ods-8">
            <Badge tone={binding.waitingForSignal || binding.status === "clarification" ? "warning" : "neutral"}>
              {labels[binding.status][lang]}
            </Badge>
            <span>{L("Gebunden", "Reserved")} {displaySalesQuantity(binding.quantity, locale)}</span>
            {Boolean(Number(binding.expiredQuantity)) && <span>{L("Abgelaufen", "Expired")} {displaySalesQuantity(binding.expiredQuantity, locale)}</span>}
            <span>{L("Seit", "Since")} <time dateTime={binding.reservedAt}>{date.format(new Date(binding.reservedAt))}</time></span>
            {binding.expiresAt
              ? <span>{L("Ablauf", "Expiry")} <time dateTime={binding.expiresAt}>{date.format(new Date(binding.expiresAt))}</time></span>
              : <span>{L("Ohne Frist", "No deadline")}</span>}
            {binding.rule && <span>{binding.rule.name} ({L("Fassung", "revision")} {binding.rule.revision})</span>}
          </div>
          {binding.reason && <small>{reason ? reason[lang] : L("Reservierung prüfen", "Review reservation")}</small>}
          {canWrite && binding.status === "active" && <div>
            <Button type="button" size="sm" variant="outline" onClick={(event) => open(binding, "deadline", event.currentTarget)}>{L("Frist ändern oder verlängern", "Change or extend deadline")}</Button>
          </div>}
          {canWrite && (binding.status === "expired" || binding.status === "active") && binding.waitingForSignal && <div>
            <Button type="button" size="sm" variant="outline" onClick={(event) => open(binding, "reallocate", event.currentTarget)}>{L("Neubindung prüfen lassen", "Authorize reallocation")}</Button>
          </div>}
        </li>;
      })}
    </ul>
    {edit && <LifecycleAction {...edit} path={path} refresh={refresh} onClose={() => setEdit(undefined)} />}
  </>;
}
