"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { Badge, Button, Checkbox, Empty, ErrorState, Field, FieldLabel, Input, Loading, Select } from "@/components/ui/primitives";
import { Disclosure } from "@/components/ui/disclosure";
import { post, put, useResource } from "@/lib/api";
import { FormActions } from "@/platform/ui/layout-patterns";
import type { z } from "zod";
import type { CommerceStockPolicy, commerceStockAvailability, commerceStockDetail } from "../../../../../packages/schemas/src/commerce-stock";

type Availability = { unitCode: string; stockRevision: string; availableQuantity: number };
type StockDetail = z.infer<typeof commerceStockDetail>;
type StockStatus = z.infer<typeof commerceStockAvailability> & { details?: StockDetail };
type Rule = { revision: number; policy: CommerceStockPolicy };
type Listing = { id: string; articleName: string | null; articleId: string; desiredState: string };

type WarehouseCatalog = {
  warehouses: { id: string; code: string; name: string; active: boolean; type: string }[];
  locations: { id: string; warehouseId: string; name: string; active: boolean; zone: string | null }[];
};

function useStockLabels(channelId: string) {
  const { project, locale, isOwner } = useWorkspace();
  const t = (en: string, de: string) => locale === "de" ? de : en;
  const root = `/projects/${encodeURIComponent(project.id)}`;
  return { root, base: `${root}/commerce/channels/${encodeURIComponent(channelId)}/stock`, isOwner, t, locale };
}

export function ArticleListingStock({ channelId, listingId, showDetails }: { channelId: string; listingId: string; showDetails?: boolean }) {
  const { base, t, locale } = useStockLabels(channelId);
  const status = useResource<StockStatus>(`${base}/status?${new URLSearchParams({ listingId, ...(showDetails && { details: "true" }) })}`);
  if (status.loading) return <Loading />;
  if (!status.data) return <ErrorState title={t("Channel stock could not be loaded", "Kanalbestand konnte nicht geladen werden")} retry={status.refresh} />;
  const data = status.data;
  const formatDate = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" });
  return <>
    <dl>
    <dt>{t("Stock status", "Bestandsstatus")}</dt>
    <dd><Badge tone={data.status === "available" ? "success" : "neutral"}>{data.status === "available"
      ? t("Covered", "Gedeckt") : data.status === "blocked" ? t("Blocked", "Gesperrt") : t("Unknown", "Unbekannt")}</Badge></dd>
    <dt>{t("Allocated quantity", "Zugewiesene Menge")}</dt><dd>{data.allocatedQuantity} {data.unitCode}</dd>
    <dt>{t("Publishable quantity", "Veröffentlichbare Menge")}</dt><dd>{data.publishableQuantity} {data.unitCode}</dd>
    <dt>{t("Last reported quantity", "Zuletzt gemeldete Menge")}</dt><dd>{data.observedQuantity == null ? "—" : `${data.observedQuantity} ${data.unitCode ?? ""}`}</dd>
    <dt>{t("Consumed, awaiting handoff", "Verbraucht, Übergabe ausstehend")}</dt><dd>{data.consumedQuantity} {data.unitCode}</dd>
    <dt>{t("Availability checked", "Verfügbarkeit geprüft")}</dt><dd>{formatDate.format(new Date(data.asOf))}</dd>
    {data.conflictCode && <>
      <dt>{t("Stock conflict", "Bestandskonflikt")}</dt><dd>{data.conflictCode === "COMMERCE_STOCK_RECONCILIATION_REQUIRED"
        ? t("Reconciliation required", "Abgleich erforderlich") : t("Stock coverage is no longer confirmed", "Bestandsdeckung nicht mehr bestätigt")}</dd>
    </>}
    </dl>
    {data.details && <>
      <Disclosure title={t("Recent stock allocations", "Letzte Bestandszuteilungen")}>
        {data.details.allocations.length === 0 && <Empty title={t("No allocations", "Keine Zuteilungen")} />}
        {data.details.allocations.map(allocation => <dl key={allocation.id}>
          <dt>{t("Allocation and revision", "Zuteilung und Revision")}</dt>
          <dd className="break-all">{allocation.id} · {allocation.revision}</dd>
          <dt>{t("Remaining and released", "Verbleibend und freigegeben")}</dt>
          <dd>{allocation.quantity - allocation.consumedQuantity - allocation.releasedQuantity} / {allocation.releasedQuantity} {allocation.unitCode}</dd>
          {allocation.validFrom && allocation.validUntil && <>
            <dt>{t("Offline budget window", "Offline-Budgetfenster")}</dt>
            <dd>{formatDate.format(new Date(allocation.validFrom))} – {formatDate.format(new Date(allocation.validUntil))}</dd>
          </>}
          {allocation.pendingReconciliation && <>
            <dt>{t("Stock conflict", "Bestandskonflikt")}</dt>
            <dd><Badge tone="neutral">{t("Reconciliation required", "Abgleich erforderlich")}</Badge></dd>
          </>}
        </dl>)}
      </Disclosure>
      <Disclosure title={t("Recent external reservations", "Letzte externe Reservierungen")}>
        {data.details.reservations.length === 0 && <Empty title={t("No reservation events", "Keine Reservierungsereignisse")} />}
        {data.details.reservations.map(reservation => <dl key={reservation.id}>
          <dt>{t("External order and line", "Externer Auftrag und Position")}</dt>
          <dd className="break-all">{reservation.externalOrderId} · {reservation.externalLineId}</dd>
          <dt>{reservation.cancelOfRef ? t("Reversed quantity", "Stornierte Menge") : t("Consumed quantity", "Verbrauchte Menge")}</dt>
          <dd>{reservation.quantity} {data.unitCode}</dd>
          <dt>{t("Receipt and revision", "Eingangsbeleg und Revision")}</dt>
          <dd className="break-all">{reservation.id} · {reservation.revision}</dd>
          <dt>{t("Handoff", "Übergabe")}</dt><dd>{reservation.cancelOfRef ? t("Reversed", "Storniert")
            : reservation.handoffStatus === "native_bound" ? t("Bound in ERP", "Im ERP gebunden")
            : t("Awaiting native handoff", "Native Übergabe ausstehend")}</dd>
        </dl>)}
      </Disclosure>
    </>}
  </>;
}

export function ChannelStockPanel({ channelId, initialArticle = "", initialListing = "" }: {
  channelId: string; initialArticle?: string; initialListing?: string;
}) {
  const { root, base, isOwner, t } = useStockLabels(channelId);
  const field = useId();
  const [ruleArticleId, setRuleArticleId] = useState(initialArticle);
  const [listingId, setListing] = useState(initialListing);
  const [warehouseId, setWarehouse] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const [notice, setNotice] = useState("");
  const attempt = useRef<{ input: string; requestRef: string } | null>(null);
  const rulePath = ruleArticleId ? `${base}/rule?articleId=${encodeURIComponent(ruleArticleId)}` : `${base}/rule`;
  const rule = useResource<Rule>(rulePath);
  const loadedRule = rule.path === rulePath ? rule.data : null;
  const warehouses = useResource<WarehouseCatalog>(`${root}/inventory/warehouses`);
  const listings = useResource<{ items: Listing[] }>(`${root}/commerce/catalog/listings?${new URLSearchParams({ channelId, status: "active", limit: "100" })}`);
  const options = warehouses.data?.warehouses.filter(warehouse => warehouse.active && warehouse.type === "standard") ?? [];
  const published = listings.data?.items.filter(listing => listing.desiredState === "published") ?? [];
  const ruleArticles = Array.from(new Map(published.map(listing => [listing.articleId, listing.articleName ?? listing.articleId])));
  const locations = warehouses.data?.locations.filter(location =>
    location.active && location.zone !== "quarantine" && options.some(warehouse => warehouse.id === location.warehouseId)) ?? [];
  const availabilityPath = listingId && warehouseId ? `${base}/availability?${new URLSearchParams({ listingId, warehouseId })}` : null;
  const availability = useResource<Availability>(availabilityPath);
  const currentAvailability = availability.path === availabilityPath ? availability.data : null;

  async function saveRule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!loadedRule || pending) return;
    const form = new FormData(event.currentTarget);
    const numeric = (name: string) => {
      const value = form.get(name);
      return value ? Number(value) : undefined;
    };
    const cap = numeric("cap");
    const percent = numeric("percent");
    const warehouseIds = form.getAll("warehouses").map(String);
    const stockLocationIds = form.getAll("locations").map(String);
    setPending(true); setError(false); setNotice("");
    try {
      await put(`${base}/rule`, { articleId: ruleArticleId || undefined, expectedRevision: loadedRule.revision, policy: {
        warehouseIds: warehouseIds.length ? warehouseIds : undefined,
        stockLocationIds: stockLocationIds.length ? stockLocationIds : undefined,
        safetyStock: numeric("safety"), bufferUnits: numeric("buffer"),
        bufferBasisPoints: percent === undefined ? undefined : Math.round(percent * 100),
        cap: form.has("clearCap") ? null : cap, priority: numeric("priority"),
      } });
      rule.refresh(); availability.refresh(); setNotice(t("Stock rule saved", "Bestandsregel gespeichert"));
    } catch { setError(true); }
    finally { setPending(false); }
  }
  async function allocate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!currentAvailability || pending) return;
    const input = { listingId, warehouseId, quantity, unitCode: currentAvailability.unitCode, expectedStockRevision: currentAvailability.stockRevision };
    const key = JSON.stringify(input);
    if (attempt.current?.input !== key) attempt.current = { input: key, requestRef: crypto.randomUUID() };
    setPending(true); setError(false); setNotice("");
    try {
      await post(`${base}/allocations`, { ...input, requestRef: attempt.current.requestRef });
      attempt.current = null;
      availability.refresh(); setNotice(t("Stock allocated", "Bestand zugeteilt"));
    } catch { setError(true); }
    finally { setPending(false); }
  }
  return <Disclosure title={t("Channel stock", "Kanalbestand")}>
    {(rule.loading || warehouses.loading || listings.loading) && <Loading />}
    {(error || rule.error || warehouses.error || listings.error) && <ErrorState
      title={t("Stock data or changes could not be saved or loaded", "Bestandsdaten oder Änderungen konnten nicht verarbeitet werden")} />}
    {notice && <p role="status">{notice}</p>}
    {isOwner && ruleArticles.length > 0 && <Field>
      <FieldLabel htmlFor={`${field}-rule-scope`}>{t("Stock rule scope", "Geltungsbereich der Bestandsregel")}</FieldLabel>
      <Select id={`${field}-rule-scope`} value={ruleArticleId} disabled={pending} onChange={(event) => {
        setRuleArticleId(event.currentTarget.value); setError(false); setNotice("");
      }}>
        <option value="">{t("Channel default", "Kanalstandard")}</option>
        {ruleArticles.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </Select>
    </Field>}
    {isOwner && loadedRule && <form key={`${rulePath}:${loadedRule.revision}`} className="settings-section" onSubmit={saveRule}>
      {ruleArticleId && <p>{t("Empty fields use the channel default.", "Leere Felder übernehmen den Kanalstandard.")}</p>}
      {([
        ["safety", t("Safety stock", "Sicherheitsbestand"), loadedRule.policy.safetyStock ?? (ruleArticleId ? "" : 0), undefined, "1"],
        ["buffer", t("Channel buffer", "Kanalpuffer"), loadedRule.policy.bufferUnits ?? (ruleArticleId ? "" : 0), undefined, "1"],
        ["percent", t("Channel buffer (%)", "Kanalpuffer (%)"), loadedRule.policy.bufferBasisPoints === undefined ? (ruleArticleId ? "" : 0) : loadedRule.policy.bufferBasisPoints / 100, 100, "0.01"],
        ["cap", t("Allocation cap", "Zuteilungsobergrenze"), loadedRule.policy.cap ?? "", undefined, "1"],
        ["priority", t("Allocation priority", "Zuteilungspriorität"), loadedRule.policy.priority ?? (ruleArticleId ? "" : 0), 1000, "1"],
      ] as const).map(([name, label, value, max, step]) => <Field key={name}>
        <FieldLabel htmlFor={`${field}-${name}`}>{label}</FieldLabel>
        <Input id={`${field}-${name}`} type="number" name={name} min={0} max={max} step={step} defaultValue={value} />
      </Field>)}
      {!!options.length && <fieldset>
        <legend>{ruleArticleId ? t("Eligible warehouses", "Zulässige Lager") : t("Eligible warehouses (leave empty for all)", "Zulässige Lager (leer für alle)")}</legend>
        {options.map(warehouse => <Field key={warehouse.id}><label>
          <Checkbox name="warehouses" value={warehouse.id} defaultChecked={loadedRule.policy.warehouseIds?.includes(warehouse.id)} /> {warehouse.name}
        </label></Field>)}
      </fieldset>}
      {!!locations.length && <fieldset>
        <legend>{t("Eligible stock locations", "Zulässige Lagerplätze")}</legend>
        {locations.map(location => <Field key={location.id}><label>
          <Checkbox name="locations" value={location.id} defaultChecked={loadedRule.policy.stockLocationIds?.includes(location.id)} /> {options.find(warehouse => warehouse.id === location.warehouseId)?.code} · {location.name}
        </label></Field>)}
      </fieldset>}
      {ruleArticleId && <Field><label>
        <Checkbox name="clearCap" defaultChecked={loadedRule.policy.cap === null} /> {t("Override the channel cap with no cap", "Obergrenze des Kanalstandards aufheben")}
      </label></Field>}
      <FormActions><Button type="submit" variant="primary" loading={pending}>{t("Save stock rule", "Bestandsregel speichern")}</Button></FormActions>
    </form>}
    {listings.data && !published.length && <Empty title={t("No published listings", "Keine veröffentlichten Listings")} />}
    {published.length > 0 && <form className="settings-section" onSubmit={allocate}>
      <Field><FieldLabel htmlFor={`${field}-listing`}>{t("Listing", "Listing")}</FieldLabel>
        <Select id={`${field}-listing`} value={listingId} onChange={(event) => setListing(event.currentTarget.value)}>
          <option value="">{t("Select a listing", "Listing auswählen")}</option>
          {published.map(listing => <option key={listing.id} value={listing.id}>{listing.articleName ?? listing.articleId}</option>)}
        </Select>
      </Field>
      <Field><FieldLabel htmlFor={`${field}-warehouse`}>{t("Warehouse", "Lager")}</FieldLabel>
        <Select id={`${field}-warehouse`} value={warehouseId} onChange={(event) => setWarehouse(event.currentTarget.value)}>
          <option value="">{t("Select a warehouse", "Lager auswählen")}</option>
          {options.map(warehouse => <option key={warehouse.id} value={warehouse.id}>{warehouse.name} · {warehouse.code}</option>)}
        </Select>
      </Field>
      {availability.loading && <Loading />}
      {availability.error && <ErrorState title={t("Availability could not be loaded", "Verfügbarkeit konnte nicht geladen werden")} retry={availability.refresh} />}
      {currentAvailability && <p>{t("Available for allocation", "Für Zuteilung verfügbar")} · {currentAvailability.availableQuantity} {currentAvailability.unitCode}</p>}
      {isOwner && currentAvailability && <>
        <Field><FieldLabel htmlFor={`${field}-quantity`}>{t("Quantity", "Menge")}</FieldLabel>
          <Input id={`${field}-quantity`} type="number" min={1} max={currentAvailability.availableQuantity} value={quantity}
            onChange={(event) => setQuantity(event.currentTarget.valueAsNumber || 0)} required />
        </Field>
        <FormActions><Button type="submit" variant="primary" loading={pending} disabled={quantity < 1 || quantity > currentAvailability.availableQuantity}>
          {t("Allocate stock", "Bestand zuteilen")}</Button></FormActions>
      </>}
    </form>}
    {listingId && <ArticleListingStock key={`${listingId}:${notice}`} channelId={channelId} listingId={listingId} showDetails />}
  </Disclosure>;
}
