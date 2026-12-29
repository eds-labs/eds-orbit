"use client";

import { useState, type FormEvent } from "react";
import { Alert, Badge, Button, Input, Loading } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { post, put, useMutation, useResource } from "@/lib/api";
import {
  reservationAutomationView, reservationPolicyInput, reservationPolicyResult, reservationPolicyView,
} from "../../../../../packages/schemas/src/sales-reservation-lifecycle";
import type { z } from "zod";
import { financePath } from "./api";
import { PaymentConditionChoice } from "./payment-condition-choice";
import { RecordChooser } from "@/components/erp/sales-pricing-editors";

type Administration = z.infer<typeof reservationAutomationView>;
type Policy = z.infer<typeof reservationPolicyView>;
type Preview = z.infer<typeof reservationPolicyResult>;

function RuleForm({ path, rule, nextPriority, onSaved }: {
  path: string; rule?: Policy; nextPriority: number; onSaved: () => void;
}) {
  const { project, locale } = useWorkspace();
  const L = (de: string, en: string) => locale === "de" ? de : en;
  const [mode, setMode] = useState<Policy["definition"]["mode"]>(rule?.definition.mode ?? "never");
  const [paymentMethodId, setPayment] = useState(rule?.definition.match.paymentMethodId ?? "");
  const [group, setGroup] = useState(rule?.definition.match.customerGroupId ?? "");
  const [invalid, setInvalid] = useState(false);
  const write = useMutation();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) ?? "").trim();
    const parsed = reservationPolicyInput.safeParse({
      ruleId: rule?.ruleId, revision: rule?.revision ?? 0,
      active: value("active") === "on", priority: Number(value("priority")),
      definition: {
        name: value("name"), mode,
        ...(mode === "duration" && { hours: Number(value("duration")) * (value("unit") === "days" ? 24 : 1) }),
        ...(mode !== "never" && value("notice") && { noticeLeadHours: Number(value("notice")) }),
        match: {
          paymentMethodId: paymentMethodId || undefined,
          customerGroupId: group || undefined,
          payment: value("payment") || undefined,
          orderStatus: value("status") || undefined,
          origin: value("origin") || undefined,
        },
      },
    });
    setInvalid(!parsed.success);
    if (!parsed.success) return;
    if (await write.run(() => post<Policy>(path, parsed.data))) onSaved();
  }

  return (
    <form className="work-stack" onSubmit={(event) => void submit(event)}>
      <div className="grid gap-ods-12">
        <label className="grid gap-ods-4">{L("Name", "Name")}<Input name="name" required maxLength={100} defaultValue={rule?.definition.name} /></label>
        <label className="grid gap-ods-4">{L("Priorität (höchste zuerst)", "Priority (highest first)")}<Input name="priority" type="number" min={1} max={1000000} required defaultValue={rule?.priority ?? nextPriority} /></label>
        <PaymentConditionChoice projectId={project.id} kind="method" label={L("Zahlungsart", "Payment method")} value={paymentMethodId} change={setPayment} L={L} />
        <RecordChooser path={`/projects/${project.id}/sales/customer-groups`} name={L("Kundengruppe", "Customer group")} value={group} onChange={setGroup} L={L} />
        <label className="grid gap-ods-4">{L("Zahlungsstatus", "Payment status")}
          <select className="input" name="payment" defaultValue={rule?.definition.match.payment ?? ""}>
            <option value="">{L("Beliebig", "Any")}</option><option value="unpaid">{L("Unbezahlt", "Unpaid")}</option>
            <option value="partial">{L("Teilbezahlt", "Partially paid")}</option><option value="paid">{L("Bezahlt", "Paid")}</option><option value="unknown">{L("Ungeklärt", "Unknown")}</option>
          </select>
        </label>
        <label className="grid gap-ods-4">{L("Auftragsstatus", "Order status")}
          <select className="input" name="status" defaultValue={rule?.definition.match.orderStatus ?? ""}>
            <option value="">{L("Beliebig", "Any")}</option><option value="open">{L("Offen", "Open")}</option><option value="closed">{L("Abgeschlossen", "Closed")}</option>
          </select>
        </label>
        <label className="grid gap-ods-4">{L("Herkunft", "Origin")}
          <select className="input" name="origin" defaultValue={rule?.definition.match.origin ?? ""}>
            <option value="">{L("Beliebig", "Any")}</option><option value="native">{L("Nativ", "Native")}</option><option value="commerce">Commerce</option>
          </select>
        </label>
        <label className="grid gap-ods-4">{L("Ablauffrist", "Expiry deadline")}
          <select className="input" value={mode} onChange={(event) => setMode(event.currentTarget.value as typeof mode)}>
            <option value="never">{L("Keine automatische Freigabe", "No automatic release")}</option>
            <option value="duration">{L("Dauer ab Reservierung", "Duration from reservation")}</option>
            <option value="manual">{L("Manuelles Ablaufdatum", "Manually set expiry")}</option>
          </select>
        </label>
        {mode === "duration" && <>
          <label className="grid gap-ods-4">{L("Dauer", "Duration")}<Input name="duration" type="number" required min={1} defaultValue={rule?.definition.hours ?? 24} /></label>
          <label className="grid gap-ods-4">{L("Zeiteinheit", "Duration unit")}<select className="input" name="unit"><option value="hours">{L("Stunden", "Hours")}</option><option value="days">{L("Tage", "Days")}</option></select></label>
        </>}
        {mode !== "never" &&
          <label className="grid gap-ods-4">{L("Stunden bis zur Erinnerung vor Ablauf", "Reminder lead time in hours")}<Input name="notice" type="number" min={1} max={720} defaultValue={rule?.definition.noticeLeadHours} /></label>}
      </div>
      <label className="inline-flex items-center gap-ods-8"><input type="checkbox" name="active" defaultChecked={rule?.active ?? true} />{L("Regel für neue Reservierungen aktivieren", "Enable the rule for new reservations")}</label>
      {(invalid || write.error) && <Alert kind="error">{L("Prüfe die Felder, Priorität und Regelversion.", "Check the fields, priority and rule revision.")}</Alert>}
      <div>
        <Button type="submit" disabled={write.pending}>{L("Richtlinie speichern", "Save policy")}</Button>
      </div>
    </form>
  );
}

export function ReservationPolicySettings() {
  const { project, locale } = useWorkspace();
  const L = (de: string, en: string) => locale === "de" ? de : en;
  const path = `${financePath(project.id)}/sales/reservation-policies`;
  const resource = useResource<Administration>(path);
  const state = resource.path === path && !resource.error ? resource.data : null;
  const write = useMutation();
  const simulation = useMutation();
  const [selected, setSelected] = useState<string | "new">();
  const [resume, setResume] = useState(false);
  const [preview, setPreview] = useState<Preview>();
  const current = state?.rules.find(({ ruleId }) => ruleId === selected);
  const confirm = Boolean(state && !state.enabled && state.overdue);
  return (
    <section className="panel work-stack min-w-0" aria-labelledby="erp-reservation-policy-title">
      <h2 id="erp-reservation-policy-title" className="[font-weight:var(--ods-weight-semibold)]">{L("Reservierungsrichtlinien", "Reservation policies")}</h2>
      <p>{L("Fristen gelten ab der verbindlichen Reservierungsbuchung. Änderungen an einer Richtlinie wirken auf künftige Buchungen.", "Deadlines start when the reservation is booked. Policy changes apply to future bookings.")}</p>
      {resource.loading && <Loading label={L("Reservierungsrichtlinien laden …", "Loading reservation policies…")} />}
      {(resource.error || write.error || simulation.error) &&
        <Alert kind="error">
          {L("Die Daten konnten nicht geladen oder gespeichert werden.", "These settings could not be loaded or saved.")}
          <Button type="button" variant="outline" onClick={resource.refresh}>{L("Neu laden", "Reload")}</Button>
        </Alert>}
      {state && <>
        {confirm && <label className="inline-flex gap-ods-8">
          <input type="checkbox" checked={resume} onChange={(event) => setResume(event.currentTarget.checked)} />
          {L(`${state.overdue} überfällige Reservierungen zur erneuten Prüfung freigeben`, `Resume checks for ${state.overdue} overdue reservations`)}
        </label>}
        <div className="flex flex-wrap gap-ods-8">
          <Button type="button" variant="outline" disabled={write.pending || (confirm && !resume)}
            onClick={() => void write.run(async () => {
              await put(path, { enabled: !state.enabled, version: state.version, resumeOverdue: resume });
              setResume(false);
              resource.refresh();
            })}>
            {state.enabled ? L("Automatik ausschalten", "Turn off expiry") : L("Automatik einschalten", "Turn on expiry")}
          </Button>
          <Button type="button" variant="outline" onClick={() => setSelected("new")}>{L("Neue Richtlinie", "New policy")}</Button>
          <Button type="button" variant="outline" disabled={simulation.pending}
            onClick={() => void simulation.run(async () => setPreview(await post<Preview>(path + "/test", {
              facts: { payment: "unpaid", orderStatus: "open", origin: "native" },
              reservedAt: new Date().toISOString(),
            })))}>
            {L("Offenen unbezahlten Auftrag testen", "Test an open unpaid order")}
          </Button>
        </div>
        {preview && <p role="status">{preview.policy?.definition.name ?? L("Keine passende Richtlinie", "No matching policy")}{preview.expiresAt &&
          <> · <time dateTime={preview.expiresAt}>{new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: project.timezone }).format(new Date(preview.expiresAt))}</time></>}</p>}
        {state.rules.length > 0 && <ul className="work-stack">
          {state.rules.map((rule) => <li key={rule.ruleId} className="flex flex-wrap items-center gap-ods-8">
            <Button type="button" variant="outline" onClick={() => setSelected(rule.ruleId)}>{rule.definition.name}</Button>
            <Badge tone={rule.active ? "success" : "neutral"}>{rule.active ? L("Aktiv", "Active") : L("Pausiert", "Paused")}</Badge>
            <span>{L("Priorität", "Priority")} {rule.priority} · {L("Fassung", "Revision")} {rule.revision}</span>
          </li>)}
        </ul>}
        {selected && <RuleForm key={current ? `${current.ruleId}:${current.revision}` : `${project.id}:new`}
          path={path} rule={current} nextPriority={Math.min(1_000_000, (state.rules[0]?.priority ?? 0) + 1)}
          onSaved={() => { setSelected(undefined); setPreview(undefined); resource.refresh(); }} />}
      </>}
    </section>
  );
}
