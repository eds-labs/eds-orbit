"use client";

import { CommerceNativeRecordLinks } from "./native-record-links";

import { CommerceWorklistView } from "./worklists";

import { useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import type { z } from "zod";
import { useWorkspace } from "@/components/workspace-context";
import { Badge, Button, Checkbox, Empty, ErrorState, Field, FieldLabel, Input, Loading, Select } from "@/components/ui/primitives";
import { ApiError, post, put, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { useStudioTable } from "@/platform/studio/table-runtime";
import { EmbeddedErpStudioTable } from "@/platform/studio/embedded-erp-table";
import { AppLink } from "@/platform/ui/app-link";
import { PageHead } from "@/platform/ui/collection";
import { Panel } from "@/platform/ui/layout-patterns";
import type { LifecycleKind, lifecycleMethodView, lifecycleReceipt, lifecycleReported } from "../../../../../packages/schemas/src/commerce-lifecycle";
import { studioTableFilterValues } from "../../../../../packages/studio/src/table";
import { commerceLifecycleStudioTable } from "../../../../../packages/studio/src/table-references";

type Translate = (en: string, de: string) => string;
type Receipt = z.infer<typeof lifecycleReceipt>;
type Method = z.infer<typeof lifecycleMethodView>;
type MethodKind = "shipping" | "payment";
type Row = z.infer<typeof lifecycleReported> & {
  order: { id: string; orderId: string | null; version: number | null; externalOrderNumber: string } | null;
  request: { reason: string; lines?: { externalLineId: string; quantity: string }[] } | null;
};
type Option = { id: string; name: string; kind?: string; archivedAt?: string | null };
const kinds: LifecycleKind[] = ["method", "payment", "fee", "refund", "cancellation", "return"];
const statuses: Receipt["status"][] = ["accepted", "needs_review", "applied", "rejected", "superseded"];
const get = (form: FormData, key: string) => String(form.get(key) ?? "").trim();

function statusText(t: Translate, status: string | null) {
  const values: Record<string, string> = {
    accepted: t("Received", "Eingegangen"), needs_review: t("Needs clarification", "Klärung erforderlich"),
    applied: t("Confirmed", "Bestätigt"), rejected: t("Rejected", "Abgelehnt"), superseded: t("Superseded", "Ersetzt"),
    paid: t("Reported paid", "Als bezahlt gemeldet"), pending: t("Pending", "Ausstehend"),
    authorized: t("Authorized", "Autorisiert"), failed: t("Failed", "Fehlgeschlagen"),
    reversed: t("Reversed", "Rückgängig gemacht"), posted: t("Posted", "Gebucht"),
    advance_recorded: t("Advance recorded", "Anzahlung erfasst"), refunded: t("Reported refunded", "Als erstattet gemeldet"),
    cancelled: t("Cancelled", "Storniert"), requested: t("Requested", "Angefragt"),
    in_transit: t("In transit", "Unterwegs"), received: t("Received", "Empfangen"),
    refused: t("Refused", "Verweigert"), withdrawn: t("Withdrawn", "Zurückgezogen"),
  };
  return status ? values[status] ?? status : "";
}

function useDecision(t: Translate, refresh: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError(undefined);
    try { await work(); refresh(); }
    catch (failure) {
      const code = failure instanceof ApiError ? failure.code : "";
      const messages: Record<string, string> = {
        COMMERCE_STOCK_RECONCILIATION_REQUIRED: t("Reconcile channel stock first.", "Zuerst den Kanalbestand abgleichen."),
        COMMERCE_LIFECYCLE_EFFECT_EXISTS: t("An ERP action already exists for this reference.", "Für diese Referenz besteht bereits ein ERP-Vorgang."),
        COMMERCE_RETURN_SHIPMENT_AMBIGUOUS: t("Confirm the originating shipment in Logistics.", "Die ursprüngliche Sendung in Logistik klären."),
        COMMERCE_METHOD_STANDARD_OVERLAP: t("A default mapping already covers this period.", "Für diesen Zeitraum besteht bereits eine Standardzuordnung."),
        STALE_VERSION: t("The record changed. Refresh and review the current version.", "Der Datensatz wurde geändert. Aktualisieren und aktuelle Version prüfen."),
      };
      setError(messages[code] ?? t("The ERP could not confirm the change. Check the selected record and permissions.", "Das ERP konnte die Änderung nicht bestätigen. Datensatz und Berechtigungen prüfen."));
    } finally { setBusy(false); }
  }
  return { busy, error, run };
}

function MethodMappings({ path, projectId, t, canManage, report, refresh }: {
  path: string; projectId: string; t: Translate; canManage: boolean; report?: Row; refresh: () => void;
}) {
  const [kind, setKind] = useState<MethodKind>(report?.method?.kind ?? "shipping");
  const [reference, setReference] = useState(report?.receipt.externalRef ?? "");
  const methodsPath = `${path}/methods/${kind}`;
  const versions = useResource<{ items: Method[] }>(methodsPath);
  const options = useResource<{ items: Option[] }>(canManage ? `/projects/${projectId}/finance/${kind === "shipping" ? "sales/shipping-method-options" : "payment-conditions"}` : null);
  const action = useDecision(t, () => { versions.refresh(); refresh(); });
  const mappings = versions.path === methodsPath ? versions.data?.items ?? [] : [];
  const selected = mappings.find(row => row.externalRef === reference.trim());
  const canAttach = report?.receipt.status === "needs_review" && report.method?.kind === kind && report.receipt.externalRef === reference.trim();
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void action.run(() => put(`${methodsPath}/${encodeURIComponent(reference.trim())}`, {
      expectedRevision: selected?.version ?? 0, targetId: get(form, "targetId"), standard: form.has("standard"), enabled: !form.has("disabled"),
      ...(canAttach && { receiptId: report.receipt.id }),
      ...(get(form, "paymentTermId") && { paymentTermId: get(form, "paymentTermId") }),
      ...(get(form, "validFrom") && { validFrom: get(form, "validFrom") }),
      ...(get(form, "validUntil") && { validUntil: get(form, "validUntil") }),
    }));
  }
  return <Panel title={t("Shipping and payment mappings", "Versand- und Zahlungsartzuordnungen")}>
    <Field><FieldLabel htmlFor="lifecycle-method-kind">{t("Method type", "Art der Zuordnung")}</FieldLabel>
      <Select id="lifecycle-method-kind" value={kind} onChange={event => {
        setKind(event.target.value as MethodKind);
        setReference("");
      }}>
        <option value="shipping">{t("Shipping methods", "Versandarten")}</option>
        <option value="payment">{t("Payment methods", "Zahlungsarten")}</option>
      </Select>
    </Field>
    {versions.loading && <Loading />}
    {versions.error && <ErrorState title={t("Mappings are unavailable", "Zuordnungen nicht verfügbar")} />}
    {versions.data && !mappings.length && <Empty title={t("No approved mappings", "Keine freigegebenen Zuordnungen")} />}
    {versions.data && <ul className="work-stack">{mappings.map(row => <li key={row.externalRef}>
      <Button variant="ghost" size="sm" onClick={() => setReference(row.externalRef)}>{row.externalRef}</Button>
      <Badge>{row.active ? t("Active", "Aktiv") : t("Inactive or invalid", "Inaktiv oder ungültig")}</Badge>
      {row.standard && <Badge>{t("Channel default", "Kanalstandard")}</Badge>}
    </li>)}</ul>}
    {action.error && <ErrorState title={action.error} />}
    {canManage && versions.data && <form className="work-stack" key={kind + (selected?.externalRef ?? "") + (selected?.version ?? "")} onSubmit={save}>
      <Field><FieldLabel htmlFor="lifecycle-method-reference">{t("External method reference", "Externe Methodenreferenz")}</FieldLabel>
        <Input id="lifecycle-method-reference" maxLength={160} value={reference} required
          onChange={event => setReference(event.target.value)} />
      </Field>
      <Field><FieldLabel htmlFor="lifecycle-method-target">{t("ERP method", "ERP-Methode")}</FieldLabel>
        <Select id="lifecycle-method-target" name="targetId" defaultValue={selected?.targetId ?? ""} required>
          <option value="">{t("Select ERP method", "ERP-Methode auswählen")}</option>
          {options.data?.items.filter(row => kind === "shipping" || (row.kind === "method" && !row.archivedAt))
            .map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </Select>
      </Field>
      {kind === "payment" && <Field><FieldLabel htmlFor="lifecycle-payment-term">{t("ERP payment term", "ERP-Zahlungsbedingung")}</FieldLabel>
        <Select id="lifecycle-payment-term" name="paymentTermId" defaultValue={selected?.paymentTermId ?? ""}>
          <option value="">{t("Use method defaults", "Standard der Zahlungsart verwenden")}</option>
          {options.data?.items.filter(row => row.kind === "term" && !row.archivedAt)
            .map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </Select>
      </Field>}
      <Field><FieldLabel htmlFor="lifecycle-valid-from">{t("Valid from", "Gültig ab")}</FieldLabel>
        <Input id="lifecycle-valid-from" name="validFrom" type="date" defaultValue={selected?.validFrom ?? ""} />
      </Field>
      <Field><FieldLabel htmlFor="lifecycle-valid-until">{t("Valid until", "Gültig bis")}</FieldLabel>
        <Input id="lifecycle-valid-until" name="validUntil" type="date" defaultValue={selected?.validUntil ?? ""} />
      </Field>
      <label><Checkbox name="standard" defaultChecked={selected?.standard} /> {t("Use as channel default", "Als Kanalstandard verwenden")}</label>
      <label><Checkbox name="disabled" defaultChecked={selected?.enabled === false || report?.method?.available === false} /> {t("Deactivate mapping", "Zuordnung deaktivieren")}</label>
      <Button type="submit" loading={action.busy}>{t("Approve mapping", "Zuordnung freigeben")}</Button>
    </form>}
  </Panel>;
}

function ReturnTransport({ t }: { t: Translate }) {
  const fields = [
    ["carrier", t("Carrier code", "Versanddienstleister-Code")], ["service", t("Service", "Versandservice")],
    ["packaging", t("Packaging", "Verpackung")], ["weightGrams", t("Weight (g)", "Gewicht (g)")],
    ["lengthMm", t("Length (mm)", "Länge (mm)")], ["widthMm", t("Width (mm)", "Breite (mm)")], ["heightMm", t("Height (mm)", "Höhe (mm)")],
  ];
  return <>
    <Field><FieldLabel htmlFor="lifecycle-mode">{t("Transport mode", "Verkehrsträger")}</FieldLabel>
      <Select id="lifecycle-mode" name="mode">
        <option value="road">{t("Road", "Straße")}</option><option value="rail">{t("Rail", "Schiene")}</option>
        <option value="air">{t("Air", "Luft")}</option><option value="sea">{t("Sea", "See")}</option>
        <option value="inland_waterway">{t("Inland waterway", "Binnenwasserstraße")}</option>
      </Select>
    </Field>
    <Field><FieldLabel htmlFor="lifecycle-condition">{t("Condition", "Zustand")}</FieldLabel>
      <Select id="lifecycle-condition" name="condition">
        <option value="normal">{t("Normal", "Normal")}</option><option value="damaged">{t("Damaged", "Beschädigt")}</option>
        <option value="defective">{t("Defective", "Defekt")}</option>
      </Select>
    </Field>
    {fields.map(([name, label], index) => <Field key={name}>
      <FieldLabel htmlFor={`lifecycle-${name}`}>{label}</FieldLabel>
      <Input id={`lifecycle-${name}`} name={name} required
        {...(index > 2 && { type: "number", min: 1, max: index === 3 ? 70000 : 3000 })} />
    </Field>)}
  </>;
}

function ReceiptDetail({ row, path, t, canManage, refresh, close }: {
  row: Row; path: string; t: Translate; canManage: boolean; refresh: () => void; close: () => void;
}) {
  const { hrefOf } = useShell();
  const { locale } = useWorkspace();
  const [outcome, setOutcome] = useState("confirm");
  const action = useDecision(t, refresh);
  const { receipt } = row;
  const decisionPath = `${path}/receipts/${receipt.id}`;
  const financial = ["payment", "fee", "refund"].includes(receipt.kind);
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const returnTransport = outcome === "confirm" && receipt.kind === "return" ? {
      carrier: get(form, "carrier"), service: get(form, "service"), packaging: get(form, "packaging"),
      mode: get(form, "mode"), condition: get(form, "condition"), weightGrams: Number(get(form, "weightGrams")),
      lengthMm: Number(get(form, "lengthMm")), widthMm: Number(get(form, "widthMm")), heightMm: Number(get(form, "heightMm")),
    } : undefined;
    void action.run(() => post(`${decisionPath}/decision`, {
      expectedVersion: receipt.version, expectedOrderVersion: row.order?.version ?? undefined, outcome,
      confirmed: true, reason: get(form, "reason"), nativeRef: get(form, "nativeRef") || undefined, returnTransport,
    }));
  }
  return <Panel title={receipt.externalRef} actions={<Button variant="outline" onClick={close}>{t("Close", "Schließen")}</Button>}>
    <Badge>{statusText(t, receipt.status)}</Badge>
    <p>{t("Source event time", "Quellzeitpunkt")} · <time dateTime={row.occurredAt}>{new Date(row.occurredAt).toLocaleString(locale)}</time></p>
    {receipt.issueCode && <p>{t("Clarification code", "Klärfallcode")} · {receipt.issueCode}</p>}
    {row.method && <p>{row.method.name} · {row.method.available ? t("Available", "Verfügbar") : t("Unavailable", "Nicht verfügbar")}</p>}
    {row.reportedStatus && <p>{t("Reported status", "Gemeldeter Status")} · {statusText(t, row.reportedStatus)}</p>}
    {row.nativeStatus && <p>{t("ERP status", "ERP-Status")} · {statusText(t, row.nativeStatus)}</p>}
    {row.amount && <p>{row.amount} {row.currency}</p>}
    {row.settlementRef && <p>{t("Settlement reference", "Abrechnungsreferenz")} · {row.settlementRef}</p>}
    {row.paymentMethodRef && <p>{t("External payment method", "Externe Zahlungsart")} · {row.paymentMethodRef}</p>}
    {row.fee?.tax && <p>{t("Reported tax", "Gemeldete Steuer")} · {row.fee.tax} {row.currency}</p>}
    {row.fee?.gross && <p>{t("Reported gross amount", "Gemeldeter Bruttobetrag")} · {row.fee.gross} {row.currency}</p>}
    {row.fee?.netPayout && <p>{t("Reported payout", "Gemeldeter Auszahlungsbetrag")} · {row.fee.netPayout} {row.currency}</p>}
    {row.refund && <p>{t("Original payment reference", "Ursprüngliche Zahlungsreferenz")} · {row.refund.paymentRef}</p>}
    {row.request && <p>{row.request.reason}</p>}
    {row.request?.lines && <ul>{row.request.lines.map((line, index) => <li key={line.externalLineId + index}>{line.externalLineId} · {line.quantity}</li>)}</ul>}
    {row.order?.orderId && <CommerceNativeRecordLinks orderRef={row.order.id} />}
    {row.order?.orderId && <AppLink href={`${hrefOf("sales-record")}?kind=order&id=${row.order.orderId}`}>{t("Open in Sales", "In Vertrieb öffnen")}</AppLink>}
    {row.returns?.map(item => <p key={item.returnRef}>
      <AppLink href={`${hrefOf("logistics")}?view=returns&return=${item.returnRef}`}>{t("Open ERP return", "ERP-Retoure öffnen")}</AppLink>
      {" · "}{statusText(t, item.state)}
    </p>)}
    {action.error && <ErrorState title={action.error} />}
    {canManage && receipt.status === "needs_review" && receipt.kind !== "method" && <Button variant="outline" loading={action.busy}
      onClick={() => void action.run(() => post(`${decisionPath}/retry`, { expectedVersion: receipt.version }))}>{t("Recheck", "Erneut prüfen")}</Button>}
    {canManage && receipt.kind !== "method" && ["accepted", "needs_review"].includes(receipt.status) && <form className="work-stack" onSubmit={save}>
      <Field><FieldLabel htmlFor="lifecycle-decision">{t("Decision", "Entscheidung")}</FieldLabel>
        <Select id="lifecycle-decision" value={outcome} onChange={event => setOutcome(event.target.value)}>
          <option value="confirm">{t("Confirm", "Bestätigen")}</option>
          <option value="reject">{t("Reject", "Ablehnen")}</option>
        </Select>
      </Field>
      {outcome === "confirm" && financial && <Field>
        <FieldLabel htmlFor="lifecycle-native-ref">{t("Reference of the checked ERP transaction", "Referenz des geprüften ERP-Vorgangs")}</FieldLabel>
        <Input id="lifecycle-native-ref" name="nativeRef" required />
      </Field>}
      {outcome === "confirm" && receipt.kind === "return" && <ReturnTransport t={t} />}
      <Field><FieldLabel htmlFor="lifecycle-reason">{t("Decision notes", "Begründung")}</FieldLabel>
        <Input id="lifecycle-reason" name="reason" maxLength={250} required />
      </Field>
      <label><Checkbox required /> {t("I have checked the request and its ERP references.", "Ich habe die Anforderung und die ERP-Referenzen geprüft.")}</label>
      <Button type="submit" loading={action.busy}>{t("Save decision", "Entscheidung speichern")}</Button>
    </form>}
  </Panel>;
}

export function CommerceLifecycle() {
  const search = useSearchParams();
  if (search.get("queue") === "open") return <CommerceWorklistView list="open-follow-up" />;
  return <CommerceLifecycleChannel key={search.toString()} />;
}

function CommerceLifecycleChannel() {
  const { locale, project, isOwner } = useWorkspace();
  const searchParams = useSearchParams();
  const { features, hrefOf } = useShell();
  const enabled = features?.commerceOrderLifecycle === true;
  const t: Translate = (en, de) => locale === "de" ? de : en;
  const [channelId, setChannelId] = useState(searchParams.get("channel") ?? "");
  const [kindOverride, setKind] = useState<LifecycleKind | undefined>(() => kinds.find(kind => kind === searchParams.get("kind")));
  const [statusOverride, setStatus] = useState<string>();
  const [page, setPage] = useState<{ key: string; cursor: string }>();
  const [receiptId, setReceiptId] = useState(searchParams.get("receipt") ?? "");
  const [selectedId, setSelectedId] = useState(receiptId);
  const studio = useStudioTable(project.id, commerceLifecycleStudioTable.id, enabled && features?.studioTables === true);
  const filters = studio.layout ? studioTableFilterValues(studio.layout) : {};
  const kind = kindOverride ?? kinds.find(value => value === filters.kind) ?? "method";
  const status = statusOverride ?? (receiptId ? "" : statuses.find(value => value === filters.status) ?? "");
  const filterKey = JSON.stringify([channelId, kind, status]);
  const after = page?.key === filterKey ? page.cursor : "";
  const root = `/projects/${project.id}/commerce`;
  const path = `${root}/channels/${channelId}/lifecycle`;
  const channels = useResource<{ items: { id: string; name: string }[] }>(enabled ? `${root}/channels?limit=100` : null);
  const query = new URLSearchParams({ kind, ...(status && { status }), ...(after && { after }), ...(receiptId && { receiptId }) });
  const list = useResource<{ items: Row[]; nextCursor: string | null }>(enabled && channelId ? `${path}/receipts?${query}` : null);
  const syncIssues = useResource<{ items: { stream: string; errorCode: string; nextRetryAt: string | null }[] }>(
    enabled && channelId ? `${path}/sync-issues` : null,
  );
  if (!enabled) return null;
  const names = {
    method: t("Method reports", "Gemeldete Versand- und Zahlungsarten"),
    payment: t("Payment evidence", "Zahlungsnachweise"), fee: t("Fee evidence", "Gebührennachweise"),
    refund: t("Refund evidence", "Erstattungsnachweise"), cancellation: t("Cancellation requests", "Stornoanforderungen"),
    return: t("Return requests", "Retourenanforderungen"),
  };
  const streamLabels: Record<string, string> = {
    "lifecycle-shipping_methods": t("Shipping methods", "Versandarten"),
    "lifecycle-payment_methods": t("Payment methods", "Zahlungsarten"),
    "lifecycle-shipments": t("Shipments", "Sendungen"),
    "lifecycle-payments": names.payment, "lifecycle-fees": names.fee, "lifecycle-refunds": names.refund,
    "lifecycle-cancellations": names.cancellation, "lifecycle-returns": names.return,
  };
  function reset() { setPage(undefined); setSelectedId(""); setReceiptId(""); }
  const rows = list.data?.items ?? [];
  const selected = rows.find(row => row.receipt.id === selectedId);
  const details = (row: Row) => <Button variant="outline" size="sm" onClick={() => setSelectedId(row.receipt.id)}>{t("Details", "Details")}</Button>;
  const fallback = rows.length ? <ul className="work-stack">{rows.map(row => <li key={row.receipt.id}>
    {row.receipt.externalRef} <Badge>{statusText(t, row.receipt.status)}</Badge> {details(row)}
  </li>)}</ul> : <Empty title={t("No matching receipts", "Keine passenden Receipts")} />;
  return <>
    <PageHead title={t("Order follow-up", "Bestellabwicklung")} />
    <Field><FieldLabel htmlFor="lifecycle-channel">{t("Sales channel", "Verkaufskanal")}</FieldLabel>
      <Select id="lifecycle-channel" value={channelId} onChange={event => { setChannelId(event.target.value); reset(); }}>
        <option value="">{t("Select sales channel", "Verkaufskanal auswählen")}</option>
        {channels.data?.items.map(channel => <option key={channel.id} value={channel.id}>{channel.name}</option>)}
      </Select>
    </Field>
    {channels.error && <ErrorState title={t("Channels are unavailable", "Verkaufskanäle nicht verfügbar")} />}
    {channelId && <>
      {syncIssues.data?.items.length ? <Panel title={t("Synchronization issues", "Synchronisationsfehler")}>
        <ul className="work-stack">{syncIssues.data.items.map(issue => <li key={issue.stream}>
          {streamLabels[issue.stream] ?? issue.stream} <Badge>{issue.errorCode}</Badge>
          {issue.nextRetryAt && <> · <time dateTime={issue.nextRetryAt}>{new Date(issue.nextRetryAt).toLocaleString(locale)}</time></>}
        </li>)}</ul>
      </Panel> : null}
      <Field><FieldLabel htmlFor="lifecycle-kind">{t("Process", "Vorgang")}</FieldLabel>
        <Select id="lifecycle-kind" value={kind} onChange={event => { setKind(event.target.value as LifecycleKind); reset(); }}>
          {kinds.map(value => <option key={value} value={value}>{names[value]}</option>)}
        </Select>
      </Field>
      <Field><FieldLabel htmlFor="lifecycle-status">{t("Processing status", "Bearbeitungsstatus")}</FieldLabel>
        <Select id="lifecycle-status" value={status} onChange={event => { setStatus(event.target.value); reset(); }}>
          <option value="">{t("All statuses", "Alle Status")}</option>
          {statuses.map(value => <option key={value} value={value}>{statusText(t, value)}</option>)}
        </Select>
      </Field>
      {list.loading && <Loading />}
      {list.error && <ErrorState title={t("Receipts are unavailable", "Receipts nicht verfügbar")} />}
      {list.data && (features?.studioTables ? <EmbeddedErpStudioTable projectId={project.id} locale={locale}
        table={commerceLifecycleStudioTable} returnTo={hrefOf("commerce-order-lifecycle")} rows={rows}
        rowId={row => row.receipt.id} actions={details} fallback={fallback}
        value={(row, column) => {
          if (column === "externalOrderNumber") return row.order?.externalOrderNumber;
          if (column === "amount") return row.amount && `${row.amount} ${row.currency}`;
          if (column === "status") return statusText(t, row.receipt.status);
          if (column === "nativeStatus" || column === "reportedStatus") return statusText(t, row[column]);
          if (column === "settlementRef") return row.settlementRef;
          return row.receipt[column as keyof Receipt];
        }} /> : fallback)}
      {after && <Button onClick={reset}>{t("First page", "Erste Seite")}</Button>}
      {list.data?.nextCursor && <Button onClick={() => { setSelectedId(""); setPage({ key: filterKey, cursor: list.data!.nextCursor! }); }}>{t("Next page", "Nächste Seite")}</Button>}
      {selected && <ReceiptDetail key={selected.receipt.id} row={selected} path={path} t={t} canManage={isOwner}
        refresh={list.refresh} close={() => { setSelectedId(""); setReceiptId(""); }} />}
      {kind === "method" && <MethodMappings key={channelId + (selected?.receipt.id ?? "")} path={path} projectId={project.id}
        canManage={isOwner} t={t} report={selected} refresh={list.refresh} />}
    </>}
  </>;
}
