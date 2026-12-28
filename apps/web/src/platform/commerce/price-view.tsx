"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useWorkspace } from "@/components/workspace-context";
import { Button, Empty, ErrorState, Field, FieldLabel, Input, Loading, Select } from "@/components/ui/primitives";
import { DateField } from "@/components/ui/date-field";
import { post, useResource } from "@/lib/api";
import { FormActions, Panel, Toolbar } from "@/platform/ui/layout-patterns";
import styles from "./price-view.module.css";

export type ChannelPriceProfile = {
  id: string; channelId: string; channel: { name: string; currency: string };
  audience: "B2C" | "B2B"; currency: string; listId: string | null;
  allowStandardPrice: boolean; destinationCountry: string | null; requireGross: boolean;
  enabled: boolean; revision: number;
};
export type ChannelPriceState = {
  profileId: string; status: "released" | "invalid"; releaseVersion: number; priceRevision: string | null;
  quote: ChannelPriceQuote | null; approvedAt: string; lastReportedAt: string | null; observedPrice: ObservedPrice | null;
};
export type PriceListing = {
  id: string; articleId: string; title: string | null; channelId: string; channelName: string; externalSku: string | null;
  prices: ChannelPriceState[];
};
type Money = { currency: string; unitNet: string; unitGross: string | null; unit: string };
type ObservedPrice = { amount: string; currency: string; basis: "net" | "gross"; expectedPriceRevision: string; observedAt: string; matchesTarget?: boolean | null };
export type ChannelPriceQuote = ({ status: "resolved"; source: { kind: "standard" | "list"; rule: { id: string; version: number } | null };
  validity: { validFrom: string; validUntil: string | null }; nextChangeOn: string | null } & Money)
  | { status: "unresolved" | "not_available" | "conflict" | "approval_required"; reason: string };
export type ChannelPricePreview = {
  profileRevision: number; releaseVersion: number | null; digest: string;
  draft: ChannelPriceQuote; approved: { quote: ChannelPriceQuote; version: number; approvedAt: string } | null;
  priceRevision: string | null; syncedRevision: string | null; lastSyncedAt: string | null; lastReportedAt: string | null; observedPrice: ObservedPrice | null;
};
export type ChannelPriceApproval = {
  listingId: string; profileId: string; digest: string;
  expectedProfileRevision: number; expectedReleaseVersion: number | null;
};
export const prepareChannelPriceApproval = (listingId: string, profileId: string, preview: ChannelPricePreview): ChannelPriceApproval =>
  ({ listingId, profileId, digest: preview.digest, expectedProfileRevision: preview.profileRevision, expectedReleaseVersion: preview.releaseVersion });

export function useChannelPrices() {
  const { project, locale, href } = useWorkspace();
  return {
    project, locale, href, t: (de: string, en: string) => locale === "de" ? de : en,
    base: `/projects/${encodeURIComponent(project.id)}/commerce/pricing`,
  };
}

export function priceMoney(value: string, currency: string, locale: string) {
  if (currency === "USDC") return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 6 }).format(Number(value))} USDC`;
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(Number(value));
}

function QuoteValue({ quote }: { quote: ChannelPriceQuote | null | undefined }) {
  const { t, locale } = useChannelPrices();
  if (!quote) return <>{t("Kein freigegebener Preis", "No approved price")}</>;
  if (quote.status !== "resolved") {
    const labels = {
      unresolved: t("Preis fehlt", "Price missing"), not_available: t("Preis ungültig", "Price unavailable"),
      conflict: t("Preiskonflikt", "Pricing conflict"), approval_required: t("Sales-Freigabe erforderlich", "Sales approval required"),
    };
    return <>{labels[quote.status]}</>;
  }
  return <>{priceMoney(quote.unitNet, quote.currency, locale)} {t("netto", "net")} / {quote.unit}
    {quote.unitGross ? ` · ${priceMoney(quote.unitGross, quote.currency, locale)} ${t("brutto", "gross")}`
      : ` · ${t("Brutto im Checkout", "Gross at checkout")}`}</>;
}

export function ChannelPriceEditor({ listingId, articleId, profile, canManage, onSaved }: {
  listingId: string; articleId: string; profile: ChannelPriceProfile; canManage: boolean; onSaved?: () => void;
}) {
  const { base, locale, t, href } = useChannelPrices();
  const fieldId = useId();
  const [quantity, setQuantity] = useState("1");
  const [on, setOn] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const query = new URLSearchParams({ profileId: profile.id, quantity: quantity || "1" });
  if (on) query.set("on", on);
  const path = `${base}/listings/${listingId}/preview?${query}`;
  const result = useResource<ChannelPricePreview>(path);
  const data = result.path === path ? result.data : null;
  async function save(withdraw: boolean) {
    if (!data || busy) return;
    setBusy(true);
    setError(false);
    try {
      if (withdraw) {
        await post(`${base}/listings/${listingId}/withdraw`, { profileId: profile.id, version: data.releaseVersion });
      } else {
        const { listingId: _listing, ...approval } = prepareChannelPriceApproval(listingId, profile.id, data);
        await post(`${base}/listings/${listingId}/approve`, approval);
      }
      result.refresh();
      onSaved?.();
    } catch { setError(true); }
    finally { setBusy(false); }
  }
  return <Panel title={`${profile.audience} · ${profile.currency}`}>
    <Toolbar filters={<>
      <Field><FieldLabel htmlFor={fieldId + "-qty"}>{t("Menge", "Quantity")}</FieldLabel>
        <Input id={fieldId + "-qty"} type="number" step="any" min="0.000001" value={quantity}
          onChange={(event) => setQuantity(event.target.value)} />
      </Field>
      <DateField id={fieldId + "-date"} label={t("Preisstichtag", "Price effective on")} locale={locale}
        value={on} onChange={(event) => setOn(event.target.value)} />
    </>} />
    {error && <ErrorState title={t("Preisänderung konnte nicht gespeichert werden", "Could not save price change")} retry={result.refresh} />}
    {result.loading && <Loading />}
    {result.error && <ErrorState title={t("Preisvorschau nicht verfügbar", "Price preview unavailable")} retry={result.refresh} />}
    {data && <>
      <dl className={styles.summary}>
        <div><dt>{t("Preisvorschau", "Price preview")}</dt><dd><QuoteValue quote={data.draft} /></dd></div>
        <div><dt>{t("Aktuell freigegeben", "Currently approved")}</dt><dd><QuoteValue quote={data.approved?.quote} /></dd></div>
        {data.draft.status === "resolved" && <>
          <div><dt>{t("Herkunft", "Source")}</dt>
            <dd>{data.draft.source.kind === "standard" ? t("Standardpreis", "Standard price") : t("Preisliste", "Price list")}
              {data.draft.source.rule && ` · ${t("Regelrevision", "Rule revision")} ${data.draft.source.rule.version}`}</dd></div>
          <div><dt>{t("Gültig bis", "Valid until")}</dt><dd>{data.draft.validity.validUntil ?? t("Offen", "Open ended")}</dd></div>
        </>}
        {data.approved && <div><dt>{t("Preisrevision", "Price revision")}</dt><dd>{data.approved.version}</dd></div>}
        <div><dt>{t("Zuletzt synchronisiert", "Last synchronized")}</dt>
          <dd>{data.lastSyncedAt ? new Date(data.lastSyncedAt).toLocaleString(locale) : "—"}
            {data.syncedRevision && data.priceRevision !== data.syncedRevision ? ` · ${t("Neue Revision ausstehend", "New revision pending")}` : ""}</dd></div>
        <div><dt>{t("Externer Preis", "Observed external price")}</dt>
          <dd>{data.observedPrice ? `${priceMoney(data.observedPrice.amount, data.observedPrice.currency, locale)} · ${new Date(data.observedPrice.observedAt).toLocaleString(locale)}` : "—"}
            {data.observedPrice && (data.observedPrice.expectedPriceRevision !== data.priceRevision
              ? ` · ${t("Frühere Revision", "Previous revision")}`
              : data.observedPrice.matchesTarget === false ? ` · ${t("Preise weichen ab", "Prices differ")}` : "")}</dd></div>
      </dl>
      <FormActions>
        <Link href={href(`/sales/pricing?pricingView=article&articleId=${encodeURIComponent(articleId)}`)}>{t("Native Preisregeln öffnen", "Open native pricing rules")}</Link>
        {canManage && data.approved && <Button variant="outline" disabled={busy} onClick={() => void save(true)}>{t("Preisfreigabe widerrufen", "Withdraw price approval")}</Button>}
        {canManage && <Button variant="primary" loading={busy} disabled={data.draft.status !== "resolved"}
          onClick={() => void save(false)}>{t("Kanalpreis freigeben", "Approve channel price")}</Button>}
      </FormActions>
    </>}
  </Panel>;
}

export function ArticleListingPrice({ listingId, articleId, channelId }: { listingId: string; articleId: string; channelId: string }) {
  const { base, t, href } = useChannelPrices();
  const resource = useResource<{ items: ChannelPriceProfile[]; canManage: boolean }>(`${base}/profiles?channelId=${channelId}`);
  const profiles = resource.data?.items.filter(({ enabled }) => enabled) ?? [];
  const [selected, setSelected] = useState("");
  const profile = profiles.find(({ id }) => id === selected) ?? profiles[0];
  const field = useId();
  if (resource.loading) return <Loading />;
  if (resource.error) return <ErrorState title={t("Kanalpreise nicht verfügbar", "Channel prices unavailable")} retry={resource.refresh} />;
  if (!profile) return <Empty title={t("Kein Preisprofil", "No price profile")}>
    <Link href={href("/commerce/pricing")}>{t("Kanalpreise öffnen", "Open channel prices")}</Link>
  </Empty>;
  return <>
    {profiles.length > 1 && <Field><FieldLabel htmlFor={field}>{t("Preisprofil", "Price profile")}</FieldLabel>
      <Select id={field} value={profile.id} onChange={(event) => setSelected(event.target.value)}>
        {profiles.map(({ id, audience, currency }) => <option key={id} value={id}>{audience} · {currency}</option>)}
      </Select></Field>}
    <ChannelPriceEditor key={profile.id} {...{ listingId, articleId, profile }} canManage={resource.data?.canManage === true} />
  </>;
}
