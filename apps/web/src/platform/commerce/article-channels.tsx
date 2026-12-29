"use client";

import { useId, useState, type FormEvent } from "react";
import { AppLink } from "@/platform/ui/app-link";
import { useWorkspace } from "@/components/workspace-context";
import { Badge, Button, Checkbox, Empty, ErrorState, Field, FieldLabel, Input, Loading, Modal, Select } from "@/components/ui/primitives";
import { patch, post, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { Disclosure } from "@/components/ui/disclosure";
import { FormActions, Panel, Toolbar } from "@/platform/ui/layout-patterns";
import type { z } from "zod";
import type { commerceListingView } from "../../../../../packages/schemas/src/commerce-catalog";

import { ArticleListingStock } from "./stock-view";
import { ArticleListingPrice } from "./price-view";
import { CommerceContentEditor } from "./content-editor";

type Subject = { id: string; kind: "article" | "variant-group" };
type Option = { id: string; name: string };
type Choices = { items: Option[]; nextCursor: string | null; canManage: boolean };
type Listing = z.infer<typeof commerceListingView>;
type ArticleCommerce = {
  canManage: boolean;
  items: { channelId: string; channelName: string; kind: string; status: string; channelActive: boolean; eligible: boolean; inherited: boolean }[];
  listings: Listing[];
};

export function useCommerceCatalog() {
  const { project, locale } = useWorkspace();
  const shell = useShell();
  const commerce = shell.modules.find(({ id }) => id === "commerce");
  const t = (de: string, en: string) => locale === "de" ? de : en;
  return {
    t, locale, stockEnabled: shell.features?.commerceChannelStock === true, pricingEnabled: shell.features?.commerceChannelPricing === true, contentEnabled: shell.features?.commerceChannelContent === true, manage: (commerce?.access ?? project.role) === "owner", enabled: commerce?.enabled === true && ["owner", "editor"].includes(commerce.access ?? project.role ?? ""),
    base: `/projects/${encodeURIComponent(project.id)}/commerce/catalog`,
  };
}

function loadChannels(base: string, cursor: string | null, search: string) {
  const params = new URLSearchParams({ limit: "25" });
  if (search.trim()) params.set("q", search.trim());
  if (cursor) params.set("cursor", cursor);
  return `${base}/channels?${params}`;
}

export function CommerceAssignmentDialog({ articles, subject, onClose, onSaved }: {
  articles: readonly Option[]; subject?: Subject; onClose: () => void; onSaved: () => void;
}) {
  const { base, t } = useCommerceCatalog();
  const fieldId = useId();
  const [picked, setPicked] = useState<string[]>([]);
  const [channels, setChannels] = useState<Option[]>([]);
  const [search, setSearch] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const [action, setAction] = useState("active");
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState(false);
  const choices = useResource<Choices>(loadChannels(base, cursor, search));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || !channels.length || (!subject && !picked.length)) return;
    setPending(true);
    setFailure(false);
    try {
      await post(`${base}/assignments`, {
        subjects: subject ? [subject] : picked.map((id) => ({ kind: "article", id })),
        channels: channels.map(({ id }) => id), status: action,
      });
      onSaved();
    } catch { setFailure(true); }
    finally { setPending(false); }
  }
  return <Modal title={t("Verkaufskanäle zuordnen", "Assign sales channels")} onClose={onClose}>
    <form className="settings-section" onSubmit={(event) => void submit(event)}>
      {failure && <ErrorState title={t("Zuordnung konnte nicht gespeichert werden", "Assignments could not be saved")} />}
      {!subject && <fieldset>
        <legend>{t("Artikel auf dieser Seite", "Articles on this page")}</legend>
        {articles.map(({ id, name }) => <Field key={id}><label>
          <Checkbox checked={picked.includes(id)} onChange={(event) => setPicked(event.currentTarget.checked ? [...picked, id] : picked.filter((value) => value !== id))} /> {name}
        </label></Field>)}
      </fieldset>}
      <Field>
        <FieldLabel htmlFor={fieldId + "-filter"}>{t("Verkaufskanäle suchen", "Find sales channels")}</FieldLabel>
        <Input id={fieldId + "-filter"} type="search" value={search} onChange={(event) => { setCursor(null); setSearch(event.currentTarget.value); }} />
      </Field>
      {choices.loading && <Loading />}
      {choices.error && <ErrorState title={t("Verkaufskanäle konnten nicht geladen werden", "Could not load sales channels")} retry={choices.refresh} />}
      {choices.data && <fieldset>
        <legend>{t("Aktive Verkaufskanäle", "Active sales channels")}</legend>
        {choices.data.items.map((row) => {
          const checked = channels.some(({ id }) => id === row.id);
          return <Field key={row.id}><label>
            <Checkbox checked={checked} disabled={!checked && channels.length >= 20}
              onChange={(event) => setChannels(event.currentTarget.checked ? [...channels, row] : channels.filter(({ id }) => id !== row.id))} /> {row.name}
          </label></Field>;
        })}
        {cursor && <Button type="button" onClick={() => setCursor(null)}>{t("Erste Seite", "First page")}</Button>}
        {choices.data.nextCursor && <Button type="button" onClick={() => setCursor(choices.data?.nextCursor ?? null)}>{t("Nächste Seite", "Next page")}</Button>}
      </fieldset>}
      {channels.length > 0 && <p>{t("Ausgewählte Kanäle", "Selected channels")} · {channels.map(({ name }) => name).join(", ")}</p>}
      <Field><FieldLabel htmlFor={fieldId + "-action"}>{t("Aktion", "Action")}</FieldLabel>
        <Select id={fieldId + "-action"} value={action} onChange={(event) => setAction(event.currentTarget.value)}>
          <option value="active">{t("Aktivieren", "Enable assignment")}</option>
          <option value="inactive">{t("Deaktivieren", "Disable assignment")}</option>
          <option value="removed">{t("Zuordnung entfernen", "Remove assignment")}</option>
        </Select>
      </Field>
      <FormActions>
        <Button type="button" onClick={onClose}>{t("Abbrechen", "Cancel")}</Button>
        <Button variant="primary" type="submit" loading={pending} disabled={!choices.data?.canManage || !channels.length || (!subject && !picked.length)}>
          {t("Zuordnungen speichern", "Save assignments")}
        </Button>
      </FormActions>
    </form>
  </Modal>;
}

function ListingEditor({ listing, onClose, onSaved }: { listing: Listing; onClose: () => void; onSaved: () => void }) {
  const { base, t, contentEnabled } = useCommerceCatalog();
  const prefix = useId();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const values = new FormData(event.currentTarget);
    const get = (name: string) => String(values.get(name) ?? "");
    setPending(true);
    setError(false);
    try {
      await patch(`${base}/listings/${listing.id}`, {
        expectedRevision: listing.revision, status: get("status"), desiredState: get("desiredState"),
        approveContent: get("approveContent") === "on",
        references: {
          externalProductId: get("product") || null, externalVariantId: get("variant") || null,
          externalListingId: get("listing") || null, externalSku: get("sku") || null,
        },
      });
      onSaved();
    } catch { setError(true); }
    finally { setPending(false); }
  }
  const fields = [
    ["product", t("Externe Artikel-ID", "External product ID"), listing.references.externalProductId],
    ["variant", t("Externe Varianten-ID", "External variant ID"), listing.references.externalVariantId],
    ["listing", t("Externe Listing-ID", "External listing ID"), listing.references.externalListingId],
    ["sku", t("Externe SKU", "External SKU"), listing.references.externalSku],
  ] as const;
  return <Modal title={t("Listing bearbeiten", "Edit listing")} onClose={onClose}>
    <form className="settings-section" onSubmit={(event) => void save(event)}>
      {error && <ErrorState title={t("Listing konnte nicht gespeichert werden", "Listing could not be saved")} />}
      {fields.map(([name, label, value]) => <Field key={name}>
        <FieldLabel htmlFor={prefix + name}>{label}</FieldLabel>
        <Input id={prefix + name} name={name} defaultValue={value ?? ""} maxLength={200} />
      </Field>)}
      <Field>
        <FieldLabel htmlFor={prefix + "intent"}>{t("Gewünschte Veröffentlichung", "Desired publication")}</FieldLabel>
        <Select id={prefix + "intent"} name="desiredState" defaultValue={listing.desiredState}>
          <option value="unpublished">{t("Unveröffentlicht", "Unpublished")}</option>
          <option value="published">{t("Veröffentlicht", "Published")}</option>
        </Select>
      </Field>
      <Field>
        <FieldLabel htmlFor={prefix + "state"}>{t("Listingstatus", "Listing status")}</FieldLabel>
        <Select id={prefix + "state"} name="status" defaultValue={listing.status}>
          <option value="active">{t("Aktiv", "Active")}</option>
          <option value="inactive">{t("Inaktiv", "Inactive")}</option>
          <option value="archived">{t("Archiviert", "Archived")}</option>
        </Select>
      </Field>
      {contentEnabled && <Field><label><Checkbox name="approveContent" /> {t("Kanalinhalte für dieses Listing freigeben", "Approve channel content for this listing")}</label></Field>}
      <FormActions>
        <Button type="button" onClick={onClose}>{t("Abbrechen", "Cancel")}</Button>
        <Button variant="primary" type="submit" loading={pending}>{t("Speichern", "Save")}</Button>
      </FormActions>
    </form>
  </Modal>;
}

export function CommerceArticleChannels({ subject, expanded = false }: { subject: Subject; expanded?: boolean }) {
  const { enabled, t } = useCommerceCatalog();
  const [opened, setOpened] = useState(false);
  if (expanded) return enabled ? <ChannelDetails key={subject.id} subject={subject} /> : null;
  return enabled ? <Disclosure title={t("Verkaufskanäle", "Sales channels")} onToggle={(event) => {
    if (event.currentTarget.open) setOpened(true);
  }}>
    {opened && <ChannelDetails key={subject.id} subject={subject} />}
  </Disclosure> : null;
}

function ChannelDetails({ subject }: { subject: Subject }) {
  const { base, t, locale, contentEnabled, pricingEnabled, stockEnabled } = useCommerceCatalog();
  const { hrefOf } = useShell();
  const resource = useResource<ArticleCommerce>(`${base}/subjects/${subject.kind}/${subject.id}`);
  const [assigning, setAssigning] = useState(false);
  const [content, setContent] = useState<{ id: string; name: string } | null>(null);
  const [editing, setEditing] = useState<Listing | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  async function perform(work: () => Promise<void>) {
    if (pending) return;
    setPending(true);
    setError(false);
    try { await work(); resource.refresh(); }
    catch { setError(true); }
    finally { setPending(false); }
  }
  const toggle = (channelId: string, status: "active" | "inactive" | "removed") => void perform(async () => {
    await post(`${base}/assignments`, { subjects: [subject], channels: [channelId], status });
  });
  const create = (channelId: string) => void perform(async () => {
    const listing = await post<Listing>(`${base}/listings`, { articleId: subject.id, channelId });
    setEditing(listing);
  });

  if (resource.loading) return <Loading />;
  if (resource.error) return <ErrorState title={t("Verkaufskanäle konnten nicht geladen werden", "Could not load sales channels")} retry={resource.refresh} />;
  const data = resource.data;
  if (!data) return null;
  const observed = {
    published: t("Veröffentlicht", "Published"), unpublished: t("Unveröffentlicht", "Unpublished"),
    pending: t("Ausstehend", "Pending"), error: t("Fehler", "Error"), unknown: t("Unbekannt", "Unknown"),
  };
  return <Panel title={subject.kind === "variant-group" ? t("Kanalvererbung", "Channel inheritance") : t("Zuordnungen und Listings", "Assignments and listings")}
    actions={data.canManage && <Button size="sm" onClick={() => setAssigning(true)}>{t("Kanäle zuordnen", "Assign channels")}</Button>}>
    {error && <ErrorState title={t("Änderung konnte nicht gespeichert werden", "Could not save change")} />}
    {!data.items.length && <Empty title={t("Keine Kanalzuordnung", "No channel assignment")} />}
    {data.items.map((row) => <Field key={row.channelId}>
      <strong>{row.channelName}</strong>
      <p>{row.kind === "shop" ? "Shop" : t("Marktplatz", "Marketplace")} · {row.status === "active" ? t("Aktiv", "Active") : t("Inaktiv", "Inactive")}
        {row.inherited ? ` · ${t("Geerbt", "Inherited")}` : ""}</p>
      {!row.eligible && <Badge tone="neutral">{t("Derzeit nicht veröffentlichbar", "Publication unavailable")}</Badge>}
      {contentEnabled && row.status === "active" && <Button size="sm" onClick={() => setContent({ id: row.channelId, name: row.channelName })}>
        {t("Kanalinhalte", "Channel content")}
      </Button>}
      {data.canManage && <Toolbar actions={<>
        {row.status === "active" ? <Button size="sm" disabled={pending} onClick={() => toggle(row.channelId, "inactive")}>{t("Zuordnung deaktivieren", "Disable assignment")}</Button>
          : row.channelActive && <Button size="sm" disabled={pending} onClick={() => toggle(row.channelId, "active")}>{t("Zuordnung aktivieren", "Enable assignment")}</Button>}
        {!row.inherited && <Button size="sm" disabled={pending} onClick={() => toggle(row.channelId, "removed")}>{t("Zuordnung entfernen", "Remove assignment")}</Button>}
        {subject.kind === "article" && row.eligible && <Button size="sm" disabled={pending} onClick={() => create(row.channelId)}>{t("Listing anlegen", "Create listing")}</Button>}
      </>} />}
    </Field>)}
    {data.listings.map((row) => <Field key={row.id}>
      <strong>{data.items.find(({ channelId }) => channelId === row.channelId)?.channelName ?? row.channelId}</strong>
      <dl>
        <dt>{t("Gewünscht", "Desired")}</dt><dd>{observed[row.desiredState]}</dd>
        <dt>{t("Zurückgemeldet", "Observed")}</dt><dd>{observed[row.observedState]}</dd>
        <dt>{t("Externe SKU", "External SKU")}</dt><dd>{row.references.externalSku ?? "—"}</dd>
        <dt>{t("Externe Artikel-ID", "External product ID")}</dt><dd>{row.references.externalProductId ?? "—"}</dd>
        <dt>{t("Letzter Abgleich", "Last synchronization")}</dt><dd>{row.lastSyncAt ? new Date(row.lastSyncAt).toLocaleString(locale) : "—"}</dd>
        {row.errorCode && <><dt>{t("Fehlerstatus", "Error status")}</dt><dd>{row.errorCode}</dd></>}
      </dl>
      {stockEnabled && row.status === "active" && row.desiredState === "published" &&
        <Disclosure title={t("Kanalbestand", "Channel stock")}>
          <ArticleListingStock channelId={row.channelId} listingId={row.id} showDetails />
        </Disclosure>}
      {stockEnabled && <AppLink href={hrefOf("commerce-stock-conflicts") + "?" + new URLSearchParams({ view: "reservations", channel: row.channelId, article: row.articleId })}>
        {t("Reservierungen öffnen", "Open reservations")}
      </AppLink>}
      <AppLink href={hrefOf("commerce-sync-errors") + "?" + new URLSearchParams({ channel: row.channelId, status: "error" })}>
        {t("Synchronisationsfehler öffnen", "Open synchronization errors")}
      </AppLink>
      {pricingEnabled && row.desiredState === "published" &&
        <Disclosure title={t("Kanalpreis", "Channel price")}>
          <ArticleListingPrice listingId={row.id} articleId={subject.id} channelId={row.channelId} />
        </Disclosure>}
      {data.canManage && row.status !== "archived" && <Button size="sm" onClick={() => setEditing(row)}>{t("Listing bearbeiten", "Edit listing")}</Button>}
    </Field>)}
    {content && <Modal title={`${t("Kanalinhalte", "Channel content")} · ${content.name}`} closeLabel={t("Dialog schließen", "Close dialog")} onClose={() => setContent(null)}>
      <CommerceContentEditor key={content.id} subject={subject} channelId={content.id} canManage={data.canManage} t={t} onClose={() => setContent(null)} />
    </Modal>}
    {assigning && <CommerceAssignmentDialog subject={subject} articles={[]} onClose={() => setAssigning(false)}
      onSaved={() => { setAssigning(false); resource.refresh(); }} />}
    {editing && <ListingEditor listing={editing} onClose={() => setEditing(null)}
      onSaved={() => { setEditing(null); resource.refresh(); }} />}
  </Panel>;
}
