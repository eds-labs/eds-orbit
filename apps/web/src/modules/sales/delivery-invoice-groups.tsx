"use client";

import {
  Alert,
  Button,
  Empty,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { AppLink } from "@/platform/ui/app-link";
import type { SalesDeliveryListItem } from "../../../../../packages/schemas/src/sales-delivery-list";
import type { SalesInvoiceDraftGroups } from "../../../../../packages/schemas/src/sales-invoice-draft";
import { resumeDeliveries } from "./delivery-record";
import { newInvoiceDraftHref } from "./invoice-record";
import { displaySalesQuantity, hasSalesQuantity } from "./sales-position-values";

export type InvoiceGroupDelivery = Pick<
  SalesDeliveryListItem,
  "id" | "reference"
>;

const differenceLabels = {
  customer: { de: "Kunde", en: "Customer" },
  recipient: { de: "Empfängerfassung", en: "Recipient version" },
  address: { de: "Adressfassung", en: "Address version" },
  issuer: { de: "Rechnungsaussteller", en: "Invoice issuer" },
  currency: { de: "Währung", en: "Currency" },
  taxProfile: { de: "Steuerprofil", en: "Tax profile" },
  accountingProfile: { de: "Buchungsprofil", en: "Accounting profile" },
  paymentConditions: { de: "Zahlungsbedingungen", en: "Payment terms" },
  deliveryTerms: { de: "Lieferbedingungen", en: "Delivery terms" },
  language: { de: "Dokumentsprache", en: "Document language" },
} satisfies Record<
  SalesInvoiceDraftGroups["groups"][number]["reasons"][number],
  Record<Locale, string>
>;

const unavailableLabels = {
  unavailable: {
    de: "Für die Abrechnung nicht verfügbar",
    en: "Unavailable for invoicing",
  },
  historical_source_uncertain: {
    de: "Frühere Rechnungszuordnungen sind ungeklärt",
    en: "Historical invoice allocations are unresolved",
  },
  fully_invoiced: {
    de: "Bereits vollständig abgerechnet",
    en: "Already fully invoiced",
  },
} satisfies Record<
  SalesInvoiceDraftGroups["unavailable"][number]["reason"],
  Record<Locale, string>
>;

export function DeliveryInvoiceGroups({
  base,
  recordHref,
  deliveries,
  locale,
  onOpenDraft,
  draftHref,
  onClose,
}: {
  base: string;
  recordHref: string;
  deliveries: readonly InvoiceGroupDelivery[];
  locale: Locale;
  onOpenDraft: () => void;
  draftHref?: (deliveryId: string, deliveryIds: readonly string[]) => string;
  onClose: () => void;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const query = new URLSearchParams({
    deliveryIds: deliveries.map(({ id }) => id).join(","),
  });
  const path = `${base}/sales/invoice-drafts/group-context?${query}`;
  const result = useResource<SalesInvoiceDraftGroups>(path);
  const data = result.path === path && !result.loading ? result.data : null;
  const error = result.errorPath === path && result.error;
  const refs = new Map(deliveries.map(({ id, reference }) => [id, reference]));
  const unavailable = new Set(
    data?.unavailable.map(({ deliveryId }) => deliveryId),
  );
  const groups =
    data?.groups.flatMap((group) => {
      const deliveryIds = group.deliveryIds.filter(
        (id) => !unavailable.has(id),
      );
      const anchor = group.context.deliveryId;
      const deliveryId =
        anchor && deliveryIds.includes(anchor) ? anchor : deliveryIds[0];
      return deliveryId ? [{ ...group, deliveryId, deliveryIds }] : [];
    }) ?? [];
  const listFormat = new Intl.ListFormat(locale);

  return (
    <Modal
      title={L("Rechnungsgruppen", "Invoice groups")}
      onClose={onClose}
      wide
    >
      <div className="work-stack" data-testid="sales-delivery-invoice-groups">
        {error ? (
          <Alert kind="error">
            <p>
              {L(
                "Die Rechnungsgruppen konnten nicht geladen werden.",
                "The invoice groups could not be loaded.",
              )}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={result.refresh}
            >
              {L("Erneut versuchen", "Try again")}
            </Button>
          </Alert>
        ) : !data ? (
          <Loading
            label={L(
              "Rechnungsgruppen werden geprüft …",
              "Checking invoice groups…",
            )}
          />
        ) : (
          <>
            {groups.length > 1 && (
              <Alert>
                {L(
                  "Die gewählten Lieferbelege unterscheiden sich in ihren Abrechnungsdaten. Erstelle für jede Gruppe einen eigenen Entwurf.",
                  "The selected delivery notes have different billing details. Create a separate draft for each group.",
                )}
              </Alert>
            )}
            {groups.length === 0 && (
              <Empty
                title={L("Keine abrechenbaren Gruppen", "No billable groups")}
              />
            )}
            {groups.map((group, index) => {
              const href = draftHref?.(group.deliveryId, group.deliveryIds)
                ?? `${newInvoiceDraftHref(recordHref, group.deliveryId, group.deliveryIds)}&${resumeDeliveries}=1`;
              return (
                <section key={group.id} className="panel work-stack min-w-0 p-ods-12 orbit-shipment-parcel-wide:p-ods-16">
                  <h3 className="[font-weight:var(--ods-weight-semibold)]">
                    {L(`Gruppe ${index + 1}`, `Group ${index + 1}`)}
                  </h3>
                  <p className="min-w-0 [overflow-wrap:anywhere]">
                    {[group.context.customerName, group.context.currency]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  <ul className="list-disc space-y-ods-4 ps-ods-20">
                    {group.deliveryIds.map((id) => (
                      <li key={id} className="[overflow-wrap:anywhere]">
                        <span>{refs.get(id) ?? id}</span>
                        <ul className="list-none pl-3 text-ods-label" aria-label={L("Offene Rechnungsmengen", "Open invoice quantities")}>
                          {group.context.lines
                            .filter((line) => (line.deliveryId ?? group.context.deliveryId) === id && hasSalesQuantity(line.available))
                            .map((line) => (
                              <li key={line.lineId}>
                                {line.description} · {displaySalesQuantity(line.available, locale)} {line.unitCode}
                              </li>
                            ))}
                        </ul>
                      </li>
                    ))}
                  </ul>
                  {group.reasons.length > 0 && (
                    <p className="text-ods-label">
                      {L(
                        "Abweichende Abrechnungsdaten",
                        "Differences in billing details",
                      )}
                      {" · "}
                      {listFormat.format(
                        group.reasons.map(
                          (reason) => differenceLabels[reason][locale],
                        ),
                      )}
                    </p>
                  )}
                  <div>
                    <Button asChild size="sm" className="min-h-[var(--ods-mobile-touch-target)] orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)]">
                      <AppLink
                        href={href}
                        onNavigate={onOpenDraft}
                      >
                        {L(
                          `Entwurf für Gruppe ${index + 1} erstellen`,
                          `Create draft for group ${index + 1}`,
                        )}
                      </AppLink>
                    </Button>
                  </div>
                </section>
              );
            })}
            {data.unavailable.length > 0 && (
              <Alert kind="warning">
                <p>
                  {L("Ausgeschlossene Lieferbelege", "Excluded delivery notes")}
                </p>
                <ul className="list-disc space-y-ods-4 ps-ods-20">
                  {data.unavailable.map(({ deliveryId, reason }) => (
                    <li key={deliveryId} className="[overflow-wrap:anywhere]">
                      {refs.get(deliveryId) ?? deliveryId} ·{" "}
                      {unavailableLabels[reason][locale]}
                    </li>
                  ))}
                </ul>
              </Alert>
            )}
          </>
        )}
        <div className="flex justify-end">
          <Button type="button" size="sm" variant="outline" onClick={onClose}>
            {L("Schließen", "Close")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
