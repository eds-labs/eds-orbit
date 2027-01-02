"use client";

import { useSearchParams } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { Badge, Button, Checkbox, Empty, ErrorState, Field, FieldLabel, Input, Loading, Select, Status } from "@/components/ui/primitives";
import { patch, post, useResource } from "@/lib/api";
import { ChannelStockPanel } from "@/platform/commerce/stock-view";
import { useChannelPrices, type ChannelPriceProfile } from "@/platform/commerce/price-view";
import { PageHead } from "@/platform/ui/collection";
import { Panel, Toolbar } from "@/platform/ui/layout-patterns";
import { EmbeddedErpStudioTable } from "@/platform/studio/embedded-erp-table";
import { ErpStudioLayoutTools, useErpStudioLayout } from "@/platform/studio/erp-layout";
import { StudioLayoutRuntime } from "@/platform/studio/layout-runtime";
import { useShell } from "@/platform/shell/shell-context";
import { commerceStudioDetails } from "../../../../../packages/studio/src/commerce-details";
import { useStudioTable } from "@/platform/studio/table-runtime";
import { commerceStudioTables } from "../../../../../packages/studio/src/table-references";
import { studioTableFilterValues } from "../../../../../packages/studio/src/table";

import { CommerceDashboard } from "./dashboard";
import styles from "./workspace.module.css";

type Collection = keyof typeof commerceStudioTables;
type State = "active" | "inactive" | "archived";
type Row = {
  id: string; name: string; status: State; revision: number;
  connectorType?: string; connectorVersion?: string | null; apiVersion?: string;
  description?: string | null; lastSeenAt?: string | null;
  platformType?: string; providerNamespace?: string; externalAccountId?: string;
  installationId?: string; lastSuccessAt?: string | null;
  accountId?: string; externalChannelId?: string; locale?: string; currency?: string; kind?: string;
  capabilities?: string[];
  sync?: { lastAttemptAt: string | null; lastSuccessAt: string | null; errorCode: string | null; nextRetryAt: string | null }[];
};
type Page<T> = { items: T[]; nextCursor: string | null };
type Proposal = {
  id: string; kind: string; revision: number; sourceRevision: string;
  payload: { name: string; platformType: string; providerNamespace: string; externalAccountId: string; externalChannelId?: string };
};
type KeyList = {
  supportedCapabilities: string[];
  scopes: { key: string; access: "read" | "write"; description: { en: string; de: string } }[];
  items: { id: string; name: string; prefix: string; scopes: string[]; status: string; expiresAt: string | null; validUntil: string | null;
    grants: { channelId: string; capabilities: string[]; effectiveCapabilities: string[]; revision: number; revokedAt: string | null; salesPriceListIds: string[]; allowStandardPrice: boolean }[] }[];
};

const labels = {
  installations: { en: "Connector installations", de: "Connector-Installationen" },
  accounts: { en: "Platform accounts", de: "Plattformkonten" },
  channels: { en: "Sales channels", de: "Verkaufskanäle" },
} as const;
const controlCapabilities = ["channel.read", "sync.read", "sync.report", "catalog.read", "listing.read", "listing.report", "taxonomy.read", "taxonomy.report", "media.read", "pricing.read", "pricing.report"];
const orderCapabilities = ["orders.read", "orders.write", "order_retry.write", "order_mappings.read"];
const lifecycleCapabilities = [
  "shipping_methods.read", "payment_methods.read", "method_reports.read", "method_reports.write",
  "shipments.read", "payments.read", "payments.report", "fees.read", "fees.report",
  "refunds.read", "refunds.report", "cancellations.read", "cancellations.write",
  "returns.read", "returns.write", "lifecycle_retry.write",
];
const stockCapabilities = ["stock.read", "stock.consume", "stock.publication.report", "stock.reconcile"];
const formValue = (data: FormData, name: string) => String(data.get(name) ?? "");

function useCommerce() {
  const { project, locale, isOwner } = useWorkspace();
  const href = (path: string) => `/p/${encodeURIComponent(project.id)}${path}`;
  const t = (en: string, de: string) => locale === "de" ? de : en;
  const base = `/projects/${encodeURIComponent(project.id)}/commerce`;
  const formatDate = (date: string | null | undefined) => date ? new Date(date).toLocaleString(locale) : "—";
  return { project, locale, isOwner, href, t, base, formatDate };
}

function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(false);
    try { await work(); }
    catch { setError(true); }
    finally { setBusy(false); }
  }
  return { busy, error, run };
}

function TextField({ name, label, value, maxLength, required = true }: {
  name: string; label: string; value?: string; maxLength: number; required?: boolean;
}) {
  return <Field><FieldLabel htmlFor={`commerce-${name}`}>{label}</FieldLabel>
    <Input id={`commerce-${name}`} name={name} defaultValue={value} maxLength={maxLength} required={required} />
  </Field>;
}

function ActionError({ error }: { error: boolean }) {
  const { t } = useCommerce();
  return error ? <ErrorState title={t("Change could not be saved", "Änderung konnte nicht gespeichert werden")}
    description={t("Check the current status, revision and permissions.", "Prüfe den aktuellen Status, die Revision und die Berechtigungen.")} /> : null;
}

function RecordForm({ collection, record, onSaved }: { collection: Collection; record?: Row; onSaved: () => void }) {
  const { t, base } = useCommerce();
  const { features } = useShell();
  const stockEnabled = features?.commerceChannelStock === true;
  const act = useAction();
  const parent = useResource<Page<Row>>(!record && collection !== "installations"
    ? `${base}/${collection === "accounts" ? "installations" : "accounts"}?limit=100` : null);
  const parents = parent.data?.items.filter(({ status }) => status !== "archived") ?? [];
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const value = (name: string) => formValue(fd, name);
    const name = value("name");
    void act.run(async () => {
      if (record) {
        const edits = collection === "installations" ? { description: value("description") || null }
          : collection === "channels" ? { locale: value("locale"), currency: value("currency") } : {};
        await patch(`${base}/${collection}/${record.id}`, { name, ...edits, expectedRevision: record.revision });
      } else {
        const fields = collection === "installations"
          ? { connectorType: value("connectorType"), description: value("description") }
          : collection === "accounts"
            ? { installationId: value("parent"), platformType: value("platformType"), providerNamespace: value("providerNamespace"), externalAccountId: value("externalAccountId") }
            : { accountId: value("parent"), externalChannelId: value("externalChannelId"), kind: value("kind"), locale: value("locale"), currency: value("currency"), capabilities: fd.getAll("capability") };
        await post(`${base}/${collection}`, { name, ...fields });
      }
      onSaved();
    });
  }
  return <form onSubmit={submit}>
    <ActionError error={act.error} />
    <TextField name="name" label="Name" value={record?.name} maxLength={120} />
    {collection === "installations" && <>
      {!record && <TextField name="connectorType" label={t("Connector type", "Connector-Typ")} value="connector" maxLength={60} />}
      <TextField name="description" label={t("Description", "Beschreibung")} value={record?.description ?? ""} maxLength={1000} required={false} />
    </>}
    {!record && collection !== "installations" && <Field>
      <FieldLabel htmlFor="commerce-parent">{collection === "accounts" ? t("Installation", "Installation") : t("Platform account", "Plattformkonto")}</FieldLabel>
      <Select id="commerce-parent" name="parent" required defaultValue="">
        <option value="">{t("Select…", "Auswählen…")}</option>
        {parents.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </Select>
    </Field>}
    {!record && collection === "accounts" && <>
      <TextField name="platformType" label={t("Platform type", "Plattformtyp")} maxLength={60} />
      <TextField name="providerNamespace" label={t("Provider instance", "Provider-Instanz")} maxLength={200} />
      <TextField name="externalAccountId" label={t("External account ID", "Externe Konto-ID")} maxLength={200} />
    </>}
    {collection === "channels" && <>
      {!record && <>
        <TextField name="externalChannelId" label={t("External channel ID", "Externe Kanal-ID")} maxLength={200} />
        <Field><FieldLabel htmlFor="commerce-kind">{t("Channel type", "Kanaltyp")}</FieldLabel>
          <Select id="commerce-kind" name="kind"><option value="shop">Shop</option><option value="marketplace">{t("Marketplace", "Marktplatz")}</option></Select>
        </Field>
        <fieldset><legend>{t("Declared channel capabilities", "Gemeldete Kanalfähigkeiten")}</legend>
          {[...controlCapabilities, ...(stockEnabled ? stockCapabilities : []), ...(features?.commerceOrderImport ? orderCapabilities : []), ...(features?.commerceOrderLifecycle ? lifecycleCapabilities : [])].map((cap) => <label key={cap}>
            <Checkbox name="capability" value={cap} defaultChecked={!cap.startsWith("taxonomy.") && !cap.startsWith("stock.") && cap !== "media.read" && !orderCapabilities.includes(cap) && !lifecycleCapabilities.includes(cap)} /> {cap}
          </label>)}
        </fieldset>
      </>}
      <TextField name="locale" label={t("Language code", "Sprachcode")} value={record?.locale ?? "de"} maxLength={35} />
      <TextField name="currency" label={t("Currency", "Währung")} value={record?.currency ?? "EUR"} maxLength={3} />
    </>}
    <Button type="submit" variant="primary" loading={act.busy} disabled={!record && collection !== "installations" && !parents.length}>{t("Save", "Speichern")}</Button>
  </form>;
}

function KeyManagement({ installation }: { installation: Row }) {
  const { t, base, locale } = useCommerce();
  const route = `${base}/installations/${installation.id}/keys`;
  const { base: pricingBase } = useChannelPrices();
  const pricingEnabled = useShell().features?.commerceChannelPricing === true;
  const priceProfiles = useResource<{ items: ChannelPriceProfile[] }>(pricingEnabled ? `${pricingBase}/profiles` : null);

  const keys = useResource<KeyList>(route);
  const channels = useResource<Page<Row>>(`${base}/channels?status=active&installationId=${encodeURIComponent(installation.id)}&limit=100`);
  const act = useAction();
  const [token, setToken] = useState<string | null>(null);
  const [previous, setPrevious] = useState<KeyList["items"][number] | null>(null);
  const supportsOrders = useShell().features?.commerceOrderImport === true;
  const grantCapabilities = supportsOrders ? [...controlCapabilities, ...orderCapabilities] : controlCapabilities;
  const grantableChannels = (channels.data?.items ?? []).flatMap((row) => {
    const capabilities = grantCapabilities.filter((cap) =>
      installation.capabilities?.includes(cap) && row.capabilities?.includes(cap),
    );
    return capabilities.length ? [{ row, capabilities }] : [];
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const grants = fd.getAll("channel").map((id) => ({
      channelId: String(id),
      capabilities: fd.getAll(`grant:${String(id)}`).map(String),
      salesPriceListIds: fd.getAll(`price-list:${String(id)}`).map(String),
      allowStandardPrice: fd.has(`price-standard:${String(id)}`),
    }));
    void act.run(async () => {
      const result = await post<{ token: string }>(route, {
        name: formValue(fd, "keyName"), expectedRevision: installation.revision,
        scopes: fd.getAll("scope"), grants,
        expiresInDays: Number(formValue(fd, "expiresInDays")),
        confirmWrite: fd.has("confirmWrite"),
        ...(previous ? { replacesKeyId: previous.id, overlapHours: Number(formValue(fd, "overlap")) } : {}),
      });
      setToken(result.token);
      setPrevious(null);
      keys.refresh();
    });
  }
  return <Panel title={t("API keys and channel grants", "API-Keys und Kanalrechte")}>
    <ActionError error={act.error} />
    {keys.error && <ErrorState title={t("Could not load keys", "API-Keys konnten nicht geladen werden")} retry={keys.refresh} />}
    {keys.data?.items.length ? <ul>
      <li>{t("Supported by Orbit", "Von Orbit unterstützt")} · {keys.data.supportedCapabilities.join(", ")}</li>
      {keys.data.items.map((key) => <li key={key.id}>
        <strong>{key.name}</strong> {key.prefix} <Status value={key.status} /> {key.scopes.join(", ")}
        <div>{t("Expires", "Läuft ab")} {key.expiresAt ? new Date(key.expiresAt).toLocaleString(locale) : "—"}</div>
        {key.validUntil && <div>{t("Rotation overlap ends", "Rotationsfrist endet")} {new Date(key.validUntil).toLocaleString(locale)}</div>}
        {key.status === "active" && <Toolbar actions={<>
          <Button size="sm" onClick={() => setPrevious(key)}>{t("Rotate", "Rotieren")}</Button>
          <Button size="sm" onClick={() => void act.run(async () => { await post(`${base}/keys/${key.id}/revoke`, {}); keys.refresh(); })}>{t("Revoke", "Widerrufen")}</Button>
        </>} />}
        <ul>{key.grants.map((grant) => <li key={grant.channelId}>
          <strong>{channels.data?.items.find(({ id }) => id === grant.channelId)?.name ?? grant.channelId}</strong>
          <div>{t("Granted", "Freigegeben")} · {grant.capabilities.join(", ") || "—"}</div>
          <div>{t("Effective", "Wirksam")} · {grant.effectiveCapabilities.join(", ") || "—"}</div>
          {pricingEnabled && grant.capabilities.includes("pricing.read") && <>
            <div>{t("Price lists", "Preislisten")} · {grant.salesPriceListIds.length}{grant.allowStandardPrice ? ` · ${t("Standard price", "Standardpreis")}` : ""}</div>
            {!grant.revokedAt && key.status === "active" && (grant.salesPriceListIds.length > 0 || grant.allowStandardPrice) &&
              <Button size="sm" onClick={() => void act.run(async () => {
                await patch(`${pricingBase}/keys/${key.id}/channels/${grant.channelId}/grant`, {
                  expectedRevision: grant.revision, salesPriceListIds: [], allowStandardPrice: false,
                });
                keys.refresh();
              })}>{t("Withdraw price access", "Preiszugriff entziehen")}</Button>}
          </>}
          {!grant.revokedAt && key.status === "active" && <Button size="sm" onClick={() => void act.run(async () => {
            await post(`${base}/keys/${key.id}/channels/${grant.channelId}/revoke`, { expectedRevision: grant.revision });
            keys.refresh();
          })}>{t("Remove grant", "Kanalrecht entziehen")}</Button>}
        </li>)}</ul>
      </li>)}
    </ul> : <p>{t("No keys assigned.", "Keine API-Keys zugeordnet.")}</p>}
    {token && <Panel as="h3" title={t("Save this key now", "API-Key jetzt sichern")}>
      <Field><FieldLabel htmlFor="commerce-issued-token">{t("API key", "API-Key")}</FieldLabel>
        <Input id="commerce-issued-token" value={token} readOnly autoComplete="off" />
      </Field>
      <Button onClick={() => setToken(null)}>{t("Hide key", "API-Key ausblenden")}</Button>
    </Panel>}
    {keys.data && installation.status === "active" && <form key={previous?.id ?? "new"} onSubmit={submit}>
      <TextField name="keyName" label={t("Key name", "Name des API-Keys")} value={previous?.name} maxLength={80} />
      <Field><FieldLabel htmlFor="commerce-key-days">{t("Expires in days", "Läuft ab in Tagen")}</FieldLabel>
        <Input id="commerce-key-days" type="number" name="expiresInDays" defaultValue="365" min={1} max={730} required />
      </Field>
      <fieldset><legend>Scopes</legend>{keys.data.scopes.map((scope) => <label key={scope.key}>
        <Checkbox name="scope" value={scope.key} defaultChecked={previous?.scopes.includes(scope.key) ?? scope.key === "commerce:installation.read"} />
        {scope.description[locale]}
      </label>)}</fieldset>
      {grantableChannels.length ? <fieldset><legend>{t("Channel grants", "Kanalberechtigungen")}</legend>
        {grantableChannels.map(({ row, capabilities }) => {
          const old = previous?.grants.find((grant) => grant.channelId === row.id && !grant.revokedAt);
          return <div key={row.id}><label><Checkbox name="channel" value={row.id} defaultChecked={!!old} /> {row.name}</label>
            {capabilities.map((cap) => <label key={cap}>
              <Checkbox name={`grant:${row.id}`} value={cap} defaultChecked={old?.capabilities.includes(cap) ?? cap === "channel.read"} /> {cap}
            </label>)}
            {pricingEnabled && capabilities.includes("pricing.read") && <fieldset>
              <legend>{t("Authorized sales prices", "Berechtigte Verkaufspreise")}</legend>
              {[...new Map((priceProfiles.data?.items ?? []).flatMap((profile) => profile.channelId === row.id && profile.listId
                ? [[profile.listId, profile] as const] : [])).values()].map((profile) => <label key={profile.listId}>
                <Checkbox name={`price-list:${row.id}`} value={profile.listId ?? ""}
                  defaultChecked={old?.salesPriceListIds.includes(profile.listId ?? "") ?? false} />
                {profile.audience} · {profile.currency}
              </label>)}
              <label><Checkbox name={`price-standard:${row.id}`} defaultChecked={old?.allowStandardPrice ?? false} />
                {t("Authorize standard prices", "Standardpreise freigeben")}</label>
            </fieldset>}

          </div>;
        })}
      </fieldset> : null}
      <label><Checkbox name="confirmWrite" /> {t("I confirm the selected write scopes.", "Ich bestätige die ausgewählten Schreib-Scopes.")}</label>
      {previous && <Field><FieldLabel htmlFor="commerce-key-overlap">{t("Overlap (hours)", "Übergangszeit (Stunden)")}</FieldLabel>
        <Input id="commerce-key-overlap" type="number" name="overlap" min={0} max={24} defaultValue={0} required />
      </Field>}
      <Toolbar actions={<>
        {previous && <Button onClick={() => setPrevious(null)}>{t("Cancel rotation", "Rotation abbrechen")}</Button>}
        <Button type="submit" variant="primary" loading={act.busy}>{previous ? t("Issue replacement", "Ersatz-Key ausstellen") : t("Issue key", "API-Key ausstellen")}</Button>
      </>} />
    </form>}
  </Panel>;
}

function RecordDetails({ collection, record, refresh, close }: {
  collection: Collection; record: Row; refresh: () => void; close: () => void;
}) {
  const { t, base, isOwner, formatDate, project, href, locale } = useCommerce();
  const params = useSearchParams();
  const { features } = useShell();
  const definition = commerceStudioDetails[collection];
  const studio = useErpStudioLayout(project.id, features?.studioTables === true, definition, locale, () => definition.standardLayout);
  const act = useAction();
  const [editing, setEditing] = useState(false);
  const profileSync = record.sync?.[0];
  const values: Record<string, unknown> = {
    ...record,
    capabilities: record.capabilities?.join(", "),
    lastSeenAt: formatDate(record.lastSeenAt),
    lastAttemptAt: formatDate(profileSync?.lastAttemptAt),
    lastSuccessAt: formatDate(profileSync?.lastSuccessAt ?? record.lastSuccessAt),
    nextRetryAt: formatDate(profileSync?.nextRetryAt),
  };
  function transition(status: State) {
    void act.run(async () => {
      await post(`${base}/${collection}/${record.id}/status`, { status, expectedRevision: record.revision });
      refresh();
    });
  }
  return <Panel title={record.name} actions={<>
    <ErpStudioLayoutTools projectId={project.id} viewKey={definition.key} locale={locale}
      returnTo={href(`/commerce/${collection}`)} active={studio.active} />
    <Button onClick={close}>{t("Close", "Schließen")}</Button>
  </>}>
    <Badge tone={record.status === "active" ? "success" : "neutral"}>
      {record.status === "active" ? t("Active", "Aktiv") : record.status === "inactive" ? t("Inactive", "Inaktiv") : t("Archived", "Archiviert")}
    </Badge>
    {profileSync?.errorCode && <p>{t("Synchronization error", "Abgleichfehler")} · {profileSync.errorCode}</p>}
    <StudioLayoutRuntime layout={studio.layout ?? definition.standardLayout} view={definition} locale={locale} mode="view"
      canRead={(field) => field.readPermission === "commerce.read"} canWrite={() => false}
      renderField={(node, field) => <dl>
        <dt>{node.label ?? field.label[locale]}</dt>
        <dd>{String(values[field.binding] || "—")}</dd>
      </dl>}
    />
    <ActionError error={act.error} />
    {isOwner && record.status !== "archived" && <Toolbar actions={<>
      <Button onClick={() => setEditing(!editing)}>{editing ? t("Cancel", "Abbrechen") : t("Edit", "Bearbeiten")}</Button>
      <Button loading={act.busy} onClick={() => transition(record.status === "active" ? "inactive" : "active")}>
        {record.status === "active" ? t("Deactivate", "Deaktivieren") : t("Activate", "Aktivieren")}
      </Button>
      {record.status === "inactive" && <Button variant="secondary" disabled={act.busy} onClick={() => {
        if (window.confirm(t("Archive this record and retain its identity?", "Datensatz archivieren und Identität erhalten?"))) transition("archived");
      }}>{t("Archive", "Archivieren")}</Button>}
    </>} />}
    {isOwner && editing && <RecordForm key={record.revision} collection={collection} record={record} onSaved={() => { setEditing(false); refresh(); }} />}
    {isOwner && collection === "installations" && <KeyManagement installation={record} />}
    {features?.commerceChannelStock === true && collection === "channels" && record.status === "active" && <ChannelStockPanel channelId={record.id}
      initialArticle={params.get("record") === record.id ? params.get("article") ?? "" : ""}
      initialListing={params.get("record") === record.id ? params.get("listing") ?? "" : ""} />}
  </Panel>;
}

function CommerceRecords({ collection }: { collection: Collection }) {
  const { t, base, project, locale, isOwner, href, formatDate } = useCommerce();
  const table = commerceStudioTables[collection];
  const studio = useStudioTable(project.id, table.id, true);
  const filter = studio.layout ? studioTableFilterValues(studio.layout).status : undefined;
  const inheritedStatus = filter === "active" || filter === "inactive" || filter === "archived" ? filter : "";
  const [status, setStatus] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const params = useSearchParams();
  const requested = params.get("record") ?? "";
  const recordId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(requested) ? requested : null;
  const [selected, setSelected] = useState<string | null>(recordId);
  const [creating, setCreating] = useState(false);
  const query = new URLSearchParams({ limit: "20" });
  const requestedStatus = params.get("status");
  const effectiveStatus = status ?? (["active", "inactive", "archived"].includes(requestedStatus ?? "") ? requestedStatus : undefined) ?? inheritedStatus;
  if (effectiveStatus) query.set("status", effectiveStatus);
  const contact = params.get("contact");
  if (collection === "installations" && (contact === "seen" || contact === "unseen")) query.set("contact", contact);
  if (search.trim()) query.set("q", search.trim());
  if (cursor) query.set("cursor", cursor);
  const list = useResource<Page<Row>>(`${base}/${collection}?${query}`);
  const detail = useResource<Row>(selected ? `${base}/${collection}/${selected}` : null);
  const rows = list.data?.items ?? [];
  function cell(row: Row, id: string) {
    if (id === "lastSuccessAt") return row.lastSuccessAt ?? row.sync?.[0]?.lastSuccessAt ?? null;
    if (id === "syncError") return row.sync?.[0]?.errorCode ?? null;
    if (id === "status") return row.status === "active" ? t("Active", "Aktiv") : row.status === "archived" ? t("Archived", "Archiviert") : t("Inactive", "Inaktiv");
    return row[id as keyof Row];
  }
  const action = (row: Row) => <Button size="sm" variant="ghost" onClick={() => setSelected(row.id)} aria-label={`${t("Open", "Öffnen")} ${row.name}`}>{t("Open", "Öffnen")}</Button>;
  const fallback: ReactNode = rows.length ? <div className="table-wrap" role="region" aria-label={table.label[locale]} tabIndex={0}>
    <table aria-label={table.label[locale]}>
      <thead><tr>{table.columns.filter(({ defaultVisible }) => defaultVisible).map((column) => <th scope="col" key={column.id}>{column.label[locale]}</th>)}<th scope="col">{t("Actions", "Aktionen")}</th></tr></thead>
      <tbody>{rows.map((row) => <tr key={row.id}>{table.columns.filter(({ defaultVisible }) => defaultVisible).map((column) => {
        const value = cell(row, column.id);
        return <td key={column.id}>{column.dataType === "dateTime" ? formatDate(value as string | null) : String(value ?? "—")}</td>;
      })}<td>{action(row)}</td></tr>)}</tbody>
    </table>
  </div> : <Empty title={t("No records found", "Keine Einträge gefunden")} />;
  return <div className={styles.records}>
    <PageHead title={labels[collection][locale]} actions={isOwner && <Button variant="primary" onClick={() => setCreating(!creating)}>{creating ? t("Cancel", "Abbrechen") : t("Create", "Anlegen")}</Button>} />
    {creating && isOwner && <Panel title={t("New record", "Neuer Eintrag")}><RecordForm collection={collection} onSaved={() => { setCreating(false); list.refresh(); }} /></Panel>}
    <Toolbar search={<Input type="search" placeholder={t("Search by name", "Nach Name suchen")} aria-label={t("Search by name", "Nach Name suchen")} value={search} onChange={(event) => { setSearch(event.target.value); setCursor(null); }} />}
      filters={<Select aria-label="Status" value={effectiveStatus} onChange={(event) => { setStatus(event.target.value); setCursor(null); }}>
        <option value="">{t("All statuses", "Alle Status")}</option><option value="active">{t("Active", "Aktiv")}</option>
        <option value="inactive">{t("Inactive", "Inaktiv")}</option><option value="archived">{t("Archived", "Archiviert")}</option>
      </Select>} />
    {list.loading ? <Loading /> : list.error ? <ErrorState title={t("Could not load records", "Einträge konnten nicht geladen werden")} retry={list.refresh} />
      : <EmbeddedErpStudioTable projectId={project.id} table={table} locale={locale}
          returnTo={href(`/commerce/${collection}`)}
          rows={rows} rowId={(row) => row.id} value={cell} actions={action} fallback={fallback} />}
    <Toolbar actions={<>
      {cursor && <Button size="sm" onClick={() => setCursor(null)}>{t("First page", "Erste Seite")}</Button>}
      {list.data?.nextCursor && <Button size="sm" onClick={() => setCursor(list.data!.nextCursor)}>{t("Next page", "Nächste Seite")}</Button>}
    </>} />
    {selected && (detail.loading ? <Loading /> : detail.error ? <ErrorState title={t("Could not load record", "Eintrag konnte nicht geladen werden")} retry={detail.refresh} />
      : detail.data && <RecordDetails key={selected} collection={collection} record={detail.data}
          refresh={() => { detail.refresh(); list.refresh(); }} close={() => setSelected(null)} />)}
  </div>;
}

export function CommerceInstallations() { return <CommerceRecords collection="installations" />; }
export function CommerceAccounts() { return <CommerceRecords collection="accounts" />; }
export function CommerceChannels() { return <CommerceRecords collection="channels" />; }

export function CommerceSettings() {
  const { t, base, href, isOwner } = useCommerce();
  const [cursor, setCursor] = useState<string | null>(null);
  const proposals = useResource<Page<Proposal>>(`${base}/proposals${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`);
  const act = useAction();
  function decision(proposal: Proposal, decision: "accept" | "reject") {
    void act.run(async () => {
      await post(`${base}/proposals/${proposal.id}/decision`, { decision, expectedRevision: proposal.revision });
      proposals.refresh();
    });
  }
  return <>
    <PageHead title={t("E-commerce settings", "E-Commerce-Einstellungen")} />
    <Toolbar actions={<a href={href("/commerce/installations")}>{t("Connector installations", "Connector-Installationen")}</a>} />
    <Panel title={t("Discovery proposals", "Erkannte Konten und Kanäle")}>
      <ActionError error={act.error} />
      {proposals.loading ? <Loading /> : proposals.error ? <ErrorState title={t("Could not load proposals", "Vorschläge konnten nicht geladen werden")} retry={proposals.refresh} />
        : proposals.data?.items.length ? <ul>{proposals.data.items.map((proposal) => <li key={proposal.id}>
          <strong>{proposal.payload.name}</strong> · {proposal.payload.platformType} · {proposal.payload.externalChannelId ?? proposal.payload.externalAccountId}
          <div>{proposal.payload.providerNamespace} · {t("Source revision", "Quellrevision")} {proposal.sourceRevision}</div>
          {isOwner && <Toolbar actions={<>
            <Button size="sm" disabled={act.busy} onClick={() => decision(proposal, "accept")}>{t("Accept proposal", "Vorschlag übernehmen")}</Button>
            <Button size="sm" disabled={act.busy} onClick={() => decision(proposal, "reject")}>{t("Reject", "Ablehnen")}</Button>
          </>} />}
        </li>)}</ul> : <Empty title={t("No pending proposals", "Keine offenen Vorschläge")} />}
      <Toolbar actions={<>
        {cursor && <Button size="sm" onClick={() => setCursor(null)}>{t("First page", "Erste Seite")}</Button>}
        {proposals.data?.nextCursor && <Button size="sm" onClick={() => setCursor(proposals.data!.nextCursor)}>{t("Next page", "Nächste Seite")}</Button>}
      </>} />
    </Panel>
  </>;
}


export function CommerceOverview() {
  const { t, href } = useCommerce();
  return <>
    <PageHead title={t("E-commerce overview", "E-Commerce-Übersicht")} />
    <CommerceDashboard />
    <a className="text-link" href={href("/commerce/settings")}>{t("Settings and discovery proposals", "Einstellungen und erkannte Kanäle")}</a>
  </>;
}
