"use client";

import { CommerceNativeRecordLinks } from "./native-record-links";

import { useSearchParams } from "next/navigation";

import { useState, type FormEvent } from "react";
import type { z } from "zod";
import { useWorkspace } from "@/components/workspace-context";
import { Badge, Button, Checkbox, Empty, ErrorState, Field, FieldLabel, Input, Loading, Select } from "@/components/ui/primitives";
import { post, put, useResource } from "@/lib/api";
import { commerceOrderIssueLabel } from "@/platform/commerce/order-import-text";
import { useShell } from "@/platform/shell/shell-context";
import { EmbeddedErpStudioTable } from "@/platform/studio/embedded-erp-table";
import { AppLink } from "@/platform/ui/app-link";
import { PageHead } from "@/platform/ui/collection";
import { Panel } from "@/platform/ui/layout-patterns";
import type { commerceOrderMappingInput, commerceOrderPolicy, commerceOrderReceipt, commerceOrderStatus } from "../../../../../packages/schemas/src/commerce-orders";
import { commerceOrderImportStudioTable } from "../../../../../packages/studio/src/table-references";

type Receipt = z.infer<typeof commerceOrderReceipt>;
type QueueRow = Receipt & { channelId: string; channelName: string | null; externalOrderNumber: string };
type SourceAmounts = { net: string; tax: string; gross: string };
type Status = z.infer<typeof commerceOrderStatus> & {
  nativeDraftVersion: number | null;
  sourcePrices: {
    orderedAt: string; currency: string; totals: SourceAmounts; shipping: SourceAmounts;
    lines: { externalLineId: string; unitNet: string; quantity: string; unitCode: string; amounts: SourceAmounts }[];
  };
};
type Policy = { version: number; policy: z.infer<typeof commerceOrderPolicy> };
type Mapping = Omit<z.infer<typeof commerceOrderMappingInput>, "expectedRevision"> & { version: number };
type Labels = (en: string, de: string) => string;

function receiptLabel(status: Receipt["status"], t: Labels) {
  return {
    accepted: t("Queued", "In Warteschlange"),
    needs_review: t("Needs clarification", "Klärung erforderlich"),
    draft_created: t("Draft created", "Entwurf angelegt"),
    failed: t("Processing failed", "Verarbeitung fehlgeschlagen"),
    superseded: t("Superseded", "Ersetzt"),
  }[status];
}

const errorLabel = (t: Labels) => t("The change could not be saved.", "Die Änderung konnte nicht gespeichert werden.");

function useOrderAction() {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setFailed(false);
    try { await task(); }
    catch { setFailed(true); }
    finally { setBusy(false); }
  }
  return { busy, failed, run };
}

type CustomerClarification = {
  receiptId: string; version: number; externalRef: string | null; guest: boolean;
  candidates: { id: string; number: number; name: string }[];
};

function ResolveCustomer({ path, mappingPath, t, refresh }: {
  path: string; mappingPath: string; t: Labels; refresh: () => void;
}) {
  const match = useResource<CustomerClarification>(`${path}/customer-clarification`);
  const action = useOrderAction();
  if (match.loading) return <Loading />;
  if (match.error) return <ErrorState title={t("Customer suggestions are unavailable", "Kundenvorschläge nicht verfügbar")} />;
  if (!match.data?.candidates.length) return null;
  const { candidates, externalRef, guest, version, receiptId } = match.data;
  return <form className="grid gap-ods-4" onSubmit={(event) => {
    event.preventDefault();
    const customerId = new FormData(event.currentTarget).get("candidate");
    void action.run(async () => {
      if (externalRef) await put(mappingPath, { kind: "customer", externalRef, targetId: customerId, expectedRevision: 0 });
      else if (guest) await put(`${path}/guest-customer`, { customerId, expectedVersion: version, expectedReceiptId: receiptId });
      refresh();
    });
  }}>
    <Field><FieldLabel htmlFor="order-import-customer">{t("Suggested ERP customers", "Vorgeschlagene ERP-Kunden")}</FieldLabel>
      <Select id="order-import-customer" name="candidate" defaultValue="" required>
        <option value="">{t("Select customer", "Kunde auswählen")}</option>
        {candidates.map(customer => <option key={customer.id} value={customer.id}>{customer.number} · {customer.name}</option>)}
      </Select>
    </Field>
    {(externalRef || guest) && <Button type="submit" loading={action.busy}>{t("Confirm customer", "Kundenzuordnung bestätigen")}</Button>}
    {action.failed && <ErrorState title={errorLabel(t)} />}
  </form>;
}

function SourcePrices({ source, t }: { source: Status["sourcePrices"]; t: Labels }) {
  const { currency } = source;
  const amount = (value: SourceAmounts) => `${value.net} / ${value.tax} / ${value.gross} ${currency}`;
  return <details>
    <summary>{t("Reported prices and tax", "Gemeldete Preise und Steuern")}</summary>
    <dl>
      <div><dt>{t("Order total (net / tax / gross)", "Bestellsumme (netto / Steuer / brutto)")}</dt><dd>{amount(source.totals)}</dd></div>
      <div><dt>{t("Shipping (net / tax / gross)", "Versand (netto / Steuer / brutto)")}</dt><dd>{amount(source.shipping)}</dd></div>
    </dl>
    <ul>{source.lines.map(line => <li key={line.externalLineId}>{line.externalLineId} · {line.quantity} {line.unitCode}
      {" · "}{line.unitNet} {currency} {t("per unit", "pro Einheit")} · {amount(line.amounts)}
    </li>)}</ul>
  </details>;
}

function OrderImportDetail({ row, base, isOwner, t, refresh, close }: {
  row: QueueRow; base: string; isOwner: boolean; t: Labels; refresh: () => void; close: () => void;
}) {
  const { hrefOf } = useShell();
  const native = `${base}/channels/${row.channelId}/orders`;
  const detail = useResource<Status>(`${native}/${row.orderRef}`);
  const action = useOrderAction();
  const receipt = detail.data?.receipt ?? row;
  const changedDraft = receipt.issues.some(issue => issue.code === "COMMERCE_ORDER_NATIVE_DRAFT_CHANGED");
  const [replaceDraft, setReplaceDraft] = useState(false);
  const orderHref = receipt.orderId && `${hrefOf("sales-record")}?${new URLSearchParams({
    kind: "order", id: receipt.orderId, ...(detail.data?.salesStatus === "draft" && { mode: "edit" }),
  })}`;

  return <Panel title={row.externalOrderNumber} actions={<Button onClick={close}>{t("Close", "Schließen")}</Button>}>
    <p>{row.channelName ?? row.channelId} · {receiptLabel(receipt.status, t)} · {receipt.sourceRevision}</p>
    {detail.error && <ErrorState title={t("Order status is unavailable", "Auftragsstatus nicht verfügbar")} />}
    {detail.data?.reservationStatus && <p>{t("Stock", "Bestand")} · {{
      native: t("Native reservation path", "Native Reservierung"),
      awaiting_handoff: t("Awaiting reservation transfer", "Reservierungsübernahme ausstehend"),
      bound: t("Reserved in Orbit", "In Orbit reserviert"),
    }[detail.data.reservationStatus]}</p>}
    {detail.data?.sourcePrices && <SourcePrices source={detail.data.sourcePrices} t={t} />}
    {receipt.issues.length > 0 && <ul aria-label={t("Clarifications", "Klärfälle")}>
      {receipt.issues.map(({ code, externalLineId }, index) => <li key={`${code}-${index}`}>{commerceOrderIssueLabel(code, (de, en) => t(en, de)) ?? code}{externalLineId && ` · ${externalLineId}`}</li>)}
    </ul>}
    {isOwner && receipt.status === "needs_review" && receipt.issues.some(issue => issue.code === "COMMERCE_CUSTOMER_MATCH_REVIEW_REQUIRED") &&
      <ResolveCustomer path={`${native}/${row.orderRef}`} mappingPath={`${native}/mappings`} t={t} refresh={() => {
        detail.refresh();
        refresh();
      }} />}
    {orderHref && <Button asChild variant="outline"><AppLink href={orderHref}>{t("Open in Sales", "In Vertrieb öffnen")}</AppLink></Button>}
    {receipt.orderId && <CommerceNativeRecordLinks orderRef={row.orderRef} />}
    {action.failed && <ErrorState title={errorLabel(t)} />}
    {isOwner && changedDraft && <label>
      <Checkbox checked={replaceDraft} onChange={event => setReplaceDraft(event.target.checked)} />
      {" "}{t("Replace the modified draft with the current source revision", "Geänderten Entwurf durch die aktuelle Quellrevision ersetzen")}
    </label>}
    {isOwner && ["needs_review", "failed"].includes(receipt.status) && <Button loading={action.busy}
      disabled={changedDraft && (!replaceDraft || !detail.data?.nativeDraftVersion)}
      onClick={() => void action.run(async () => {
        await post(`${native}/imports/${receipt.id}/retry`, {
          expectedVersion: receipt.version, ...(changedDraft && { replaceDraftVersion: detail.data?.nativeDraftVersion }),
        });
        setReplaceDraft(false);
        detail.refresh();
        refresh();
      })}>{t("Retry processing", "Erneut verarbeiten")}</Button>}
  </Panel>;
}

function ChannelOrderMappings({ path, projectId, isOwner, t }: {
  path: string; projectId: string; isOwner: boolean; t: Labels;
}) {
  const policy = useResource<Policy>(`${path}/policy`);
  const mappings = useResource<{ items: Mapping[] }>(`${path}/mappings`);
  const [kind, setKind] = useState<Mapping["kind"]>("customer");
  const [query, setQuery] = useState("");
  const customers = useResource<{ items: { id: string; name: string; number: string }[] }>(
    isOwner && kind === "customer" && query.trim().length >= 2
      ? `/projects/${projectId}/sales/customers?q=${encodeURIComponent(query.trim())}&pageSize=15` : null,
  );
  const methods = useResource<{ items: { id: string; name: string; kind?: string; archivedAt?: string | null }[] }>(
    isOwner && kind !== "customer" ? `/projects/${projectId}/finance/${kind === "shipping" ? "sales/shipping-method-options" : "payment-conditions?kind=method"}` : null,
  );
  const action = useOrderAction();
  const flags = {
    enabled: t("Accept orders on this channel", "Bestellungen für diesen Kanal annehmen"),
    createBusiness: t("Create new business customers", "Neue Geschäftskunden anlegen"),
    createConsumer: t("Create new consumers", "Neue Privatkunden anlegen"),
    createGuest: t("Create guest customers", "Gastkunden anlegen"),
  };
  const names = { customer: t("Customer", "Kunde"), shipping: t("Shipping method", "Versandart"), payment: t("Payment method", "Zahlungsart") };

  function savePolicy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!policy.data) return;
    const fd = new FormData(event.currentTarget);
    const toggles = Object.fromEntries(Object.keys(flags).map(key => [key, fd.has(key)]));
    void action.run(async () => {
      await put(`${path}/policy`, { expectedRevision: policy.data!.version, inventoryAuthority: fd.get("authority"), ...toggles });
      policy.refresh();
    });
  }

  function saveMapping(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const externalRef = String(fd.get("externalRef")).trim();
    const existing = mappings.data?.items.find(row => row.kind === kind && row.externalRef === externalRef);
    void action.run(async () => {
      await put(`${path}/mappings`, { kind, externalRef, targetId: fd.get("targetId"), expectedRevision: existing?.version ?? 0 });
      mappings.refresh();
    });
  }

  return <Panel title={t("Order policy and mappings", "Importregeln und Zuordnungen")}>
    {action.failed && <ErrorState title={errorLabel(t)} />}
    {(policy.error || mappings.error) && <ErrorState title={t("Channel settings are unavailable", "Kanaleinstellungen nicht verfügbar")} />}
    {policy.data && <form key={policy.data.version} onSubmit={savePolicy} className="grid gap-ods-4">
      <fieldset disabled={!isOwner || action.busy} className="grid gap-ods-4">
        {Object.entries(flags).map(([name, label]) => <label key={name}>
          <Checkbox name={name} defaultChecked={policy.data?.policy[name as keyof typeof flags]} /> {label}
        </label>)}
        <Field><FieldLabel htmlFor="order-authority">{t("Inventory authority", "Bestandsautorität")}</FieldLabel>
          <Select id="order-authority" name="authority" defaultValue={policy.data.policy.inventoryAuthority}>
            <option value="orbit">{t("Orbit inventory", "Orbit-Bestand")}</option>
            <option value="channel_claim">{t("Channel stock receipts", "Kanal-Verbrauchsreceipts")}</option>
          </Select>
        </Field>
        {isOwner && <Button type="submit">{t("Save policy", "Importregeln speichern")}</Button>}
      </fieldset>
    </form>}
    {mappings.data?.items.length ? <ul>
      {mappings.data.items.map(mapping => <li key={`${mapping.kind}-${mapping.externalRef}`}>
        {names[mapping.kind]} · {mapping.externalRef} · {mapping.targetId}
      </li>)}
    </ul> : null}
    {isOwner && mappings.data && <form onSubmit={saveMapping} className="grid gap-ods-4">
      <Field><FieldLabel htmlFor="order-map-kind">{t("Mapping type", "Zuordnungstyp")}</FieldLabel>
        <Select id="order-map-kind" value={kind} onChange={event => setKind(event.target.value as Mapping["kind"])}>
          {Object.entries(names).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </Select>
      </Field>
      <Field><FieldLabel htmlFor="order-map-reference">{t("External reference", "Externe Referenz")}</FieldLabel>
        <Input id="order-map-reference" name="externalRef" maxLength={160} required />
      </Field>
      {kind === "customer" && <Field><FieldLabel htmlFor="order-customer-search">{t("Find ERP customer", "ERP-Kunde suchen")}</FieldLabel>
        <Input id="order-customer-search" value={query} onChange={event => setQuery(event.target.value)} />
      </Field>}
      <Field><FieldLabel htmlFor="order-map-target">{t("ERP master data", "ERP-Stammdaten")}</FieldLabel>
        {kind === "customer" ? <Select id="order-map-target" name="targetId" defaultValue="" required>
          <option value="">{t("Select customer", "Kunde auswählen")}</option>
          {customers.data?.items.map(customer => <option key={customer.id} value={customer.id}>{customer.number} · {customer.name}</option>)}
        </Select> : <Select id="order-map-target" name="targetId" key={kind} defaultValue="" required>
          <option value="">{t("Select method", "Methode auswählen")}</option>
          {methods.data?.items.filter(row => kind === "shipping" || (row.kind === "method" && !row.archivedAt))
            .map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </Select>}
      </Field>
      <Button type="submit" loading={action.busy}>{t("Save mapping", "Zuordnung speichern")}</Button>
    </form>}
  </Panel>;
}

export function CommerceOrderImports() {
  const { locale, project, isOwner } = useWorkspace();
  const { features, hrefOf } = useShell();
  const t = (en: string, de: string) => locale === "de" ? de : en;
  const enabled = features?.commerceOrderImport === true;
  const base = `/projects/${project.id}/commerce`;
  const search = useSearchParams();
  const [channelId, setChannelId] = useState(search.get("channel") ?? "");
  const [receiptId, setReceiptId] = useState(search.get("receipt") ?? "");
  const [after, setAfter] = useState("");
  const [status, setStatus] = useState<Receipt["status"] | "">(search.get("status") === "accepted" ? "accepted" : "");
  const [selection, setSelection] = useState<QueueRow | null>(null);
  const channels = useResource<{ items: { id: string; name: string }[] }>(enabled ? `${base}/channels?limit=100` : null);
  const params = new URLSearchParams({ ...(channelId && { channelId }), ...(after && { after }), ...(status && { status }), ...(receiptId && { receiptId }) });
  const queue = useResource<{ items: QueueRow[]; next: string | null }>(enabled ? `${base}/order-imports?${params}` : null);
  if (!enabled) return null;
  const title = t("Order imports", "Bestellimporte");
  const rows = queue.data?.items ?? [];
  const activeSelection = selection ?? rows.find(row => row.id === receiptId);
  const empty = <Empty title={t("No order imports", "Keine Bestellimporte")} />;
  const actions = (row: QueueRow) => <Button size="sm" aria-label={`${t("Order details", "Bestelldetails")} ${row.externalOrderNumber}`}
    onClick={() => setSelection(row)}>{t("Details", "Details")}</Button>;
  const fallback = rows.length ? <ul>{rows.map(row => <li key={row.id}>
    {row.externalOrderNumber} · {row.channelName} <Badge>{receiptLabel(row.status, t)}</Badge> {actions(row)}
  </li>)}</ul> : empty;

  return <>
    <PageHead title={title} />
    <Field><FieldLabel htmlFor="order-import-channel">{t("Sales channel", "Verkaufskanal")}</FieldLabel>
      <Select id="order-import-channel" value={channelId} onChange={event => {
        setChannelId(event.target.value);
        setAfter("");
        setSelection(null);
        setReceiptId("");
      }}>
        <option value="">{t("All channels", "Alle Kanäle")}</option>
        {channels.data?.items.map(channel => <option key={channel.id} value={channel.id}>{channel.name}</option>)}
      </Select>
    </Field>
    <Field><FieldLabel htmlFor="order-import-status">{t("Import status", "Importstatus")}</FieldLabel>
      <Select id="order-import-status" value={status} onChange={event => {
        setStatus(event.target.value as Receipt["status"] | "");
        setAfter("");
        setSelection(null);
        setReceiptId("");
      }}>
        <option value="">{t("All import statuses", "Alle Importstatus")}</option>
        {(["accepted", "needs_review", "draft_created", "failed"] as const).map(value =>
          <option key={value} value={value}>{receiptLabel(value, t)}</option>)}
      </Select>
    </Field>
    {queue.loading && <Loading />}
    {queue.error && <ErrorState title={t("Imports are unavailable", "Importe nicht verfügbar")} />}
    {queue.data && (features?.studioTables ? <EmbeddedErpStudioTable projectId={project.id} locale={locale}
      table={commerceOrderImportStudioTable} returnTo={hrefOf("commerce-order-imports")}
      rows={rows} rowId={row => row.id}
      value={(row, column) => column === "status" ? receiptLabel(row.status, t) : row[column as keyof QueueRow]}
      actions={actions}
      fallback={fallback}
    /> : fallback)}
    {after && <Button onClick={() => setAfter("")}>{t("First page", "Erste Seite")}</Button>}
    {queue.data?.next && <Button onClick={() => setAfter(queue.data!.next!)}>{t("Next page", "Nächste Seite")}</Button>}
    {activeSelection && <OrderImportDetail key={activeSelection.orderRef} row={activeSelection} base={base} isOwner={isOwner}
      t={t} refresh={queue.refresh} close={() => { setSelection(null); setReceiptId(""); }} />}
    {channelId && <ChannelOrderMappings key={channelId} path={`${base}/channels/${channelId}/orders`} projectId={project.id} isOwner={isOwner} t={t} />}
  </>;
}
