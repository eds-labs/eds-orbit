"use client";

import { useId, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Button, Checkbox, Empty, ErrorState, Field, FieldLabel, Input, Loading, Select } from "@/components/ui/primitives";
import { api, post, put, useResource } from "@/lib/api";
import { ChannelPriceEditor, prepareChannelPriceApproval, priceMoney, useChannelPrices,
  type ChannelPriceApproval, type ChannelPricePreview, type ChannelPriceProfile, type PriceListing,
} from "@/platform/commerce/price-view";
import { EmbeddedErpStudioTable } from "@/platform/studio/embedded-erp-table";
import { useStudioTable } from "@/platform/studio/table-runtime";
import { PageHead } from "@/platform/ui/collection";
import { FormActions, Panel, Toolbar } from "@/platform/ui/layout-patterns";
import { commercePriceStudioTable } from "../../../../../packages/studio/src/table-references";
import { studioTableFilterValues } from "../../../../../packages/studio/src/table";
import { salesPriceCurrency, type SalesPriceListRevision } from "../../../../../packages/schemas/src/sales-pricing";
import { erpCountryCodes } from "../../../../../packages/module-contracts/src/countries";
import styles from "./workspace.module.css";

type Page<T> = { items: T[]; nextCursor: string | null };
type Channel = { id: string; name: string };
type ApprovedCandidate = { row: PriceListing; preview: ChannelPricePreview; input: ChannelPriceApproval };

function ProfileForm({ channelId, profile, channels, profiles, onSaved }: {
  channelId: string; profile?: ChannelPriceProfile; channels: Channel[];
  profiles: ChannelPriceProfile[]; onSaved: () => void;
}) {
  const { base, locale, t, project } = useChannelPrices();
  const field = useId();
  const [currency, setCurrency] = useState(profile?.currency ?? "EUR");
  const [search, setSearch] = useState("");
  const [listId, setListId] = useState(profile?.listId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const query = new URLSearchParams({ currency, on: new Date().toISOString().slice(0, 10), pageSize: "50" });
  if (search.trim()) query.set("q", search.trim());
  const lists = useResource<{ items: SalesPriceListRevision[] }>(`/projects/${project.id}/sales/pricing/lists?${query}`);
  const selectCountry = new Intl.DisplayNames(locale, { type: "region" });
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fd = new FormData(event.currentTarget);
    setBusy(true);
    setError(false);
    try {
      const fields = {
        audience: profile?.audience ?? fd.get("audience"), currency,
        listId: listId || null, allowStandardPrice: fd.has("standard"),
        destinationCountry: fd.get("country") || null, requireGross: fd.has("gross"), enabled: fd.has("enabled"),
      };
      const extra = fd.getAll("channel-id").map(String);
      if (extra.length) {
        const items = [channelId, ...extra].map((id) => ({
          ...fields, channelId: id, expectedRevision: id === channelId ? profile?.revision ?? null
            : profiles.find((row) => row.channelId === id && row.audience === fields.audience && row.currency === currency)?.revision ?? null,
        }));
        await put(`${base}/profiles`, { items });
      } else {
        await put(`${base}/channels/${channelId}/profile`, { ...fields, expectedRevision: profile?.revision ?? null });
      }
      onSaved();
    } catch { setError(true); }
    finally { setBusy(false); }
  }
  return <form className="settings-section" onSubmit={(event) => void submit(event)}>
    {error && <ErrorState title={t("Preisprofil konnte nicht gespeichert werden", "Could not save price profile")} />}
    {!profile && <Toolbar filters={<>
      <Field><FieldLabel htmlFor={field + "-audience"}>{t("Zielgruppe", "Audience")}</FieldLabel>
        <Select id={field + "-audience"} name="audience"><option>B2C</option><option>B2B</option></Select>
      </Field>
      <Field><FieldLabel htmlFor={field + "-currency"}>{t("Währung", "Currency")}</FieldLabel>
        <Select id={field + "-currency"} value={currency} onChange={(event) => { setCurrency(event.target.value); setListId(""); }}>
          {salesPriceCurrency.options.map((code) => <option key={code}>{code}</option>)}
        </Select>
      </Field>
    </>} />}
    <Field><FieldLabel htmlFor={field + "-search"}>{t("Preislisten suchen", "Find price lists")}</FieldLabel>
      <Input id={field + "-search"} type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
    </Field>
    <Field><FieldLabel htmlFor={field + "-list"}>{t("Native Preisliste", "Native price list")}</FieldLabel>
      <Select id={field + "-list"} value={listId} onChange={(event) => setListId(event.target.value)}>
        <option value="">{t("Standardpreis verwenden", "Use standard price")}</option>
        {listId && !lists.data?.items.some((item) => item.listId === listId)
          && <option value={listId}>{t("Zugeordnete Liste", "Assigned list")} · {listId}</option>}
        {lists.data?.items.map(({ listId: id, code, name }) => <option key={id} value={id}>{code} · {name}</option>)}
      </Select>
    </Field>
    {lists.error && <ErrorState title={t("Preislisten konnten nicht geladen werden", "Could not load price lists")} retry={lists.refresh} />}
    <Field><label><Checkbox name="standard" defaultChecked={profile?.allowStandardPrice ?? true} /> {t("Standardpreis bei fehlender Regel zulassen", "Allow standard price when no rule matches")}</label></Field>
    <Field><FieldLabel htmlFor={field + "-country"}>{t("Lieferland für steuerliche Vorschau", "Delivery country for tax preview")}</FieldLabel>
      <Select id={field + "-country"} name="country" defaultValue={profile?.destinationCountry ?? ""}>
        <option value="">{t("Erst im Checkout bekannt", "Known at checkout")}</option>
        {erpCountryCodes.map((code) => <option key={code} value={code}>{selectCountry.of(code)} ({code})</option>)}
      </Select>
    </Field>
    <Field><label><Checkbox name="gross" defaultChecked={profile?.requireGross} /> {t("Bruttopreis für Auslieferung erforderlich", "Require gross price for delivery")}</label></Field>
    <Field><label><Checkbox name="enabled" defaultChecked={profile?.enabled ?? true} /> {t("Preisprofil aktiv", "Price profile enabled")}</label></Field>
    {channels.some(({ id }) => id !== channelId) && <details>
      <summary>{t("Für weitere Kanäle übernehmen", "Apply to more channels")}</summary>
      <fieldset disabled={busy}>
        <legend>{t("Weitere Verkaufskanäle", "Additional sales channels")}</legend>
        {channels.filter(({ id }) => id !== channelId).map(({ id, name }) => <Field key={id}><label>
          <Checkbox name="channel-id" value={id} /> {name}
        </label></Field>)}
      </fieldset>
    </details>}
    <FormActions><Button variant="primary" type="submit" loading={busy}>{t("Preisprofil speichern", "Save price profile")}</Button></FormActions>
  </form>;
}

export function CommercePricing() {
  const { base, project, locale, href, t } = useChannelPrices();
  const search = useSearchParams();
  const controls = useId();
  const [channel, setChannel] = useState("");
  const [profileId, setProfileId] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const [editing, setEditing] = useState<"new" | "edit" | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [picks, setPicks] = useState<string[]>([]);
  const [batch, setBatch] = useState<ApprovedCandidate[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(false);
  const selectedArticleId = search.get("articleId");
  const channels = useResource<Page<Channel>>(`/projects/${project.id}/commerce/catalog/channels?limit=100`);
  const profiles = useResource<{ items: ChannelPriceProfile[]; canManage: boolean }>(`${base}/profiles`);
  const all = profiles.data?.items ?? [];
  const activeChannel = channel || all.find(row => row.channelId === search.get("channel"))?.channelId || all[0]?.channelId || channels.data?.items[0]?.id || "";
  const channelProfiles = all.filter((row) => row.channelId === activeChannel);
  const profile = channelProfiles.find((item) => item.id === (profileId || search.get("profileId"))) ?? channelProfiles[0];
  const studio = useStudioTable(project.id, commercePriceStudioTable.id, true);
  const studioFilter = studio.layout ? studioTableFilterValues(studio.layout).state : undefined;
  const urlStatus = ["missing", "released", "invalid", "attention"].find(value => value === search.get("status"));
  const inherited = urlStatus ?? (studioFilter === "missing" || studioFilter === "invalid" || studioFilter === "released" ? studioFilter : "");
  const filters = new URLSearchParams({ limit: "25" });
  if (activeChannel) filters.set("channelId", activeChannel);
  if (profile) filters.set("profileId", profile.id);
  if (profile && (status ?? inherited)) filters.set("status", status ?? inherited);
  if (selectedArticleId) filters.set("articleId", selectedArticleId);
  if (query.trim()) filters.set("q", query.trim());
  if (cursor) filters.set("cursor", cursor);
  const listings = useResource<Page<PriceListing>>(activeChannel ? `${base}/listings?${filters}` : null);
  const rows = listings.data?.items ?? [];
  const selected = rows.find(({ id }) => id === open);
  const canManage = profiles.data?.canManage === true;
  const title = t("Kanalpreise", "Channel prices");

  function clearSelection() { setCursor(null); setOpen(null); setPicks([]); setBatch(null); }
  const labels = {
    missing: t("Fehlt", "Missing"), released: t("Freigegeben", "Approved"), invalid: t("Gesperrt oder abgelaufen", "Blocked or expired"),
  } as const;
  const visibleState = (row: PriceListing) => row.prices.find((item) => item.profileId === profile?.id);
  function cell(row: PriceListing, columnId: string) {
    const state = visibleState(row);
    const quote = state?.quote;
    if (columnId === "name") return row.title ?? row.externalSku ?? row.id;
    if (columnId === "channelName") return row.channelName;
    if (columnId === "state") return labels[state?.status ?? "missing"];
    if (columnId === "price") return quote?.status === "resolved" ? priceMoney(quote.unitNet, quote.currency, locale) : null;
    if (columnId === "source") return quote?.status === "resolved"
      ? quote.source.kind === "standard" ? t("Standardpreis", "Standard price") : t("Preisliste", "Price list") : null;
    return columnId === "approvedAt" ? state?.approvedAt : state?.lastReportedAt;
  }
  function actions(row: PriceListing) {
    return <Toolbar actions={<>
      {canManage && profile?.enabled && <label><Checkbox checked={picks.includes(row.id)}
        disabled={busy || (picks.length >= 25 && !picks.includes(row.id))}
        onChange={(event) => { setBatch(null); setPicks(event.target.checked ? [...picks, row.id] : picks.filter((id) => id !== row.id)); }} />
        {t("Auswählen", "Select")}<span className="sr-only"> {row.title ?? row.id}</span></label>}
      <Button size="sm" onClick={() => setOpen(open === row.id ? null : row.id)} disabled={!profile?.enabled}>
        {t("Preis prüfen", "Review price")}<span className="sr-only"> {row.title ?? row.id}</span>
      </Button>
    </>} />;
  }
  async function reviewBatch() {
    if (!profile || busy) return;
    setBusy(true); setFailure(false);
    try {
      const candidates = await Promise.all(rows.filter(({ id }) => picks.includes(id)).map(async (row) => {
        const preview = await api<ChannelPricePreview>(`${base}/listings/${row.id}/preview?profileId=${profile.id}`);
        return { row, preview, input: prepareChannelPriceApproval(row.id, profile.id, preview) };
      }));
      setBatch(candidates);
    } catch { setFailure(true); }
    finally { setBusy(false); }
  }
  async function approveBatch() {
    if (!batch?.length || busy || batch.some(({ preview }) => preview.draft.status !== "resolved")) return;
    setBusy(true); setFailure(false);
    try {
      await post(`${base}/approve`, { items: batch.map(({ input }) => input) });
      setPicks([]); setBatch(null); listings.refresh();
    } catch { setFailure(true); }
    finally { setBusy(false); }
  }

  return <div className={styles.records}>
    <PageHead title={title} actions={<Link href={href("/sales/pricing")}>{t("Preisverwaltung", "Sales pricing")}</Link>} />
    {profiles.error && <ErrorState title={t("Preisprofile konnten nicht geladen werden", "Could not load price profiles")} retry={profiles.refresh} />}
    <Toolbar className={styles.priceFilters} label={t("Kanalpreise filtern", "Filter channel prices")}
      search={<Field><FieldLabel htmlFor={controls + "-search"}>{t("Listings suchen", "Find listings")}</FieldLabel>
        <Input id={controls + "-search"} type="search" value={query}
          onChange={(event) => { setQuery(event.target.value); clearSelection(); }} />
      </Field>}
      filters={<>
        <Field><FieldLabel htmlFor={controls + "-channel"}>{t("Verkaufskanal", "Sales channel")}</FieldLabel>
          <Select id={controls + "-channel"} value={activeChannel}
            onChange={(event) => { setChannel(event.target.value); setProfileId(""); setEditing(null); clearSelection(); }}>
            {channels.data?.items.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </Select>
        </Field>
        <Field><FieldLabel htmlFor={controls + "-profile"}>{t("Preisprofil", "Price profile")}</FieldLabel>
          <Select id={controls + "-profile"} value={profile?.id ?? ""}
            onChange={(event) => { setProfileId(event.target.value); setEditing(null); clearSelection(); }}>
            {!channelProfiles.length && <option value="">{t("Kein Preisprofil", "No price profile")}</option>}
            {channelProfiles.map((item) => <option key={item.id} value={item.id}>{item.audience} · {item.currency}</option>)}
          </Select>
        </Field>
        <Field><FieldLabel htmlFor={controls + "-status"}>{t("Preisstatus", "Price status")}</FieldLabel>
          <Select id={controls + "-status"} value={status ?? inherited} disabled={!profile}
            onChange={(event) => { setStatus(event.target.value); clearSelection(); }}>
            <option value="">{t("Alle Preisstatus", "All price statuses")}</option>
            {Object.entries(labels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </Select>
        </Field>
      </>} />
    {canManage && activeChannel && <Toolbar actions={<>
      <Button size="sm" variant="outline" onClick={() => setEditing(editing === "new" ? null : "new")}>{t("Preisprofil anlegen", "Create price profile")}</Button>
      {profile && <Button size="sm" variant="outline" onClick={() => setEditing(editing === "edit" ? null : "edit")}>{t("Preisprofil bearbeiten", "Edit price profile")}</Button>}
    </>} />}
    {editing && <Panel title={editing === "new" ? t("Neues Preisprofil", "New price profile") : t("Preisprofil bearbeiten", "Edit price profile")}>
      <ProfileForm key={editing === "edit" ? profile?.id : activeChannel}
        channelId={activeChannel} channels={channels.data?.items ?? []} profiles={all}
        {...(editing === "edit" && profile ? { profile } : {})}
        onSaved={() => { setEditing(null); profiles.refresh(); listings.refresh(); }} />
    </Panel>}
    {failure && <ErrorState title={t("Sammelfreigabe fehlgeschlagen", "Bulk approval failed")} />}
    {canManage && picks.length > 0 && <Button size="sm" loading={busy} onClick={() => void reviewBatch()}>
      {t("Auswahl prüfen", "Review selection")} ({picks.length})
    </Button>}
    {batch && <Panel title={t("Sammelfreigabe prüfen", "Review bulk approval")}>
      <ul>{batch.map(({ row, preview }) => <li key={row.id}>{row.title ?? row.id} ·
        {preview.draft.status === "resolved" ? ` ${priceMoney(preview.draft.unitNet, preview.draft.currency, locale)}` : ` ${labels.invalid}`}</li>)}</ul>
      <FormActions><Button variant="primary" loading={busy} disabled={batch.some(({ preview }) => preview.draft.status !== "resolved")}
        onClick={() => void approveBatch()}>{t("Kanalpreise freigeben", "Approve channel prices")}</Button></FormActions>
    </Panel>}
    {listings.loading || channels.loading ? <Loading /> : listings.error || channels.error
      ? <ErrorState title={t("Kanalpreise konnten nicht geladen werden", "Could not load channel prices")} retry={listings.refresh} />
      : <EmbeddedErpStudioTable projectId={project.id} table={commercePriceStudioTable} locale={locale}
          returnTo={href("/commerce/pricing")} rows={rows} rowId={(row) => row.id} value={cell} actions={actions}
          fallback={rows.length ? <div className="table-wrap">
            <table aria-label={title}><thead><tr>{["name", "channelName", "price", "state", "source"].map((id) =>
              <th key={id} scope="col">{commercePriceStudioTable.columns.find((column) => column.id === id)?.label[locale]}</th>)}
              <th scope="col">{t("Aktionen", "Actions")}</th></tr></thead>
              <tbody>{rows.map((row) => <tr key={row.id}>
                {["name", "channelName", "price", "state", "source"].map((id) => <td key={id}>{cell(row, id) ?? "—"}</td>)}
                <td>{actions(row)}</td></tr>)}</tbody>
            </table></div> : <Empty title={t("Keine veröffentlichten Listings", "No published listings")} />} />}
    <Toolbar actions={<>
      {cursor && <Button size="sm" onClick={clearSelection}>{t("Erste Seite", "First page")}</Button>}
      {listings.data?.nextCursor && <Button size="sm" onClick={() => { clearSelection(); setCursor(listings.data?.nextCursor ?? null); }}>{t("Nächste Seite", "Next page")}</Button>}
    </>} />
    {selected && profile && <ChannelPriceEditor key={`${selected.id}:${profile.id}`} listingId={selected.id} articleId={selected.articleId}
      profile={profile} canManage={canManage} onSaved={listings.refresh} />}
  </div>;
}
