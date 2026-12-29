"use client";

import { Badge } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useShell } from "@/platform/shell/shell-context";
import { moduleUsable } from "@/platform/shell/routes";
import type { SalesPartnerHistory } from "../../../../../packages/schemas/src/sales-partner-history";
import styles from "./partner-source.module.css";

export const commercePartnerText = {
  de: {
    title: "E-Commerce",
    origin: "Herkunft",
    origins: { orbit: "Orbit", shop: "Shop", marketplace: "Marktplatz" },
    channel: "Verkaufskanal",
    orderNumber: "Externe Bestellnummer",
  },
  en: {
    title: "E-commerce",
    origin: "Origin",
    origins: { orbit: "Orbit", shop: "Shop", marketplace: "Marketplace" },
    channel: "Sales channel",
    orderNumber: "External order number",
  },
} as const;

export function useCommercePartnerRead() {
  const commerce = useShell().modules.find(({ id }) => id === "commerce");
  return Boolean(
    commerce &&
    moduleUsable(commerce) &&
    (commerce.access === "editor" || commerce.access === "owner"),
  );
}

export function commercePartnerContextPath(
  projectId: string,
  partnerId: string,
  kind: "identities" | "channels",
  after?: string | null,
) {
  const query = new URLSearchParams({ kind, limit: "20" });
  if (after) query.set("after", after);
  return `/projects/${encodeURIComponent(projectId)}/commerce/partners/${encodeURIComponent(partnerId)}/customer-context?${query}`;
}

type OrderSource = Pick<
  SalesPartnerHistory["items"][number],
  "commerce" | "origin"
>;

export function CommerceOrderSource({ origin, commerce }: OrderSource) {
  const { locale } = useWorkspace();
  const copy = commercePartnerText[locale];
  const resolvedOrigin = commerce?.origin ?? origin;
  if (!resolvedOrigin) return null;
  return (
    <dl className={styles.source} aria-label={copy.origin}>
      <div>
        <dt className="sr-only">{copy.origin}</dt>
        <dd>
          <Badge>{copy.origins[resolvedOrigin]}</Badge>
        </dd>
      </div>
      {commerce && (
        <>
          <div className="min-w-0">
            <dt className="text-muted-foreground">{copy.channel}</dt>
            <dd className={styles.value}>{commerce.channelName}</dd>
          </div>
          {commerce.externalOrderNumber && (
            <div className="min-w-0">
              <dt className="text-muted-foreground">{copy.orderNumber}</dt>
              <dd className={styles.value}>{commerce.externalOrderNumber}</dd>
            </div>
          )}
        </>
      )}
    </dl>
  );
}
