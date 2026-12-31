"use client";

import { useState } from "react";
import { Alert, Button, Loading, Modal } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { AppLink } from "@/platform/ui/app-link";
import type { SalesServiceProof } from "../../../../../packages/schemas/src/sales-service-proof";
import { DeliveryInvoiceGroups, type InvoiceGroupDelivery } from "./delivery-invoice-groups";
import { newInvoiceDraftHref, newServiceInvoiceDraftHref } from "./invoice-record";
import { displaySalesQuantity } from "./sales-position-values";
import { useSourceInvoices } from "./source-invoices";

export function OrderInvoiceSources({
  base,
  recordHref,
  orderId,
  deliveries,
  proofs,
  withOrderOrigin,
  rememberOrder,
  reviewOnly,
  label,
}: {
  base: string;
  recordHref: string;
  orderId: string;
  deliveries: readonly InvoiceGroupDelivery[];
  proofs: readonly SalesServiceProof[];
  withOrderOrigin: (href: string) => string;
  rememberOrder: () => void;
  reviewOnly?: boolean;
  label?: string;
}) {
  const { locale } = useWorkspace();
  const L = (de: string, en: string) => locale === "de" ? de : en;
  const [open, setOpen] = useState(false);
  const [review, setReview] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const invoices = useSourceInvoices(open ? { orderId } : null);
  const selectedDeliveries = deliveries.filter(({ id }) => selected.includes(id));
  const deliveryHref = (id: string, ids?: readonly string[]) =>
    withOrderOrigin(newInvoiceDraftHref(recordHref, id, ids));
  const close = () => {
    setOpen(false);
    setReview(false);
    setSelected([]);
  };

  return (
    <>
      <Button type="button" size="sm" onClick={() => { rememberOrder(); setOpen(true); }}>
        {label ?? L("Rechnungsentwurf erstellen", "Create invoice draft")}
      </Button>
      {open && (review && selectedDeliveries.length > 1 ? (
        <DeliveryInvoiceGroups
          base={base}
          recordHref={recordHref}
          deliveries={selectedDeliveries}
          locale={locale}
          draftHref={deliveryHref}
          onOpenDraft={close}
          onClose={() => setReview(false)}
        />
      ) : (
        <Modal title={L("Rechnungsquellen", "Invoice sources")} onClose={close} wide>
          <div className="work-stack" data-testid="sales-order-invoice-sources">
            {invoices.loading && <Loading label={L("Rechnungen werden geladen …", "Loading invoices…")} />}
            {invoices.error && (
              <Alert kind="error">
                <p>{L("Verknüpfte Rechnungen konnten nicht geladen werden.", "Linked invoices could not be loaded.")}</p>
                <Button type="button" size="sm" variant="outline" onClick={invoices.refresh}>
                  {L("Erneut versuchen", "Try again")}
                </Button>
              </Alert>
            )}
            {invoices.total === 0 && reviewOnly && (
              <p>{L("Keine verknüpften Rechnungen.", "No linked invoices.")}</p>
            )}
            {invoices.total !== undefined && invoices.total > (invoices.items?.length ?? 0) && (
              <p>{L("Weitere Belege stehen im Rechnungsregister.", "More linked documents are available in the invoice register.")}</p>
            )}
            {(invoices.items ?? []).map((item) => {
              const query = new URLSearchParams({ kind: "invoice", id: item.id });
              if (item.documentStatus === "draft") query.set("mode", "draft");
              return (
                <div key={item.id}>
                  <Button asChild size="sm" variant="outline">
                    <AppLink href={withOrderOrigin(`${recordHref}?${query}`)}>
                      {item.documentStatus === "draft"
                        ? L("Entwurf öffnen", "Open invoice draft")
                        : L("Rechnung öffnen", "Open invoice")} · {item.reference}
                    </AppLink>
                  </Button>
                </div>
              );
            })}
            {!reviewOnly && deliveries.length > 0 && (
              <fieldset className="work-stack">
                <legend className="[font-weight:var(--ods-weight-semibold)]">{L("Ausgestellte Lieferscheine", "Issued delivery notes")}</legend>
                {deliveries.map(({ id, reference }) => (
                  <label key={id} className="flex min-h-[var(--ods-mobile-touch-target)] items-center gap-ods-8 [overflow-wrap:anywhere]">
                    <input
                      type="checkbox"
                      aria-label={L(`Lieferschein ${reference} auswählen`, `Select delivery ${reference}`)}
                      checked={selected.includes(id)}
                      disabled={selected.length >= 25 && !selected.includes(id)}
                      onChange={(event) => {
                        const checked = event.currentTarget.checked;
                        setSelected((current) => checked
                          ? [...current, id]
                          : current.filter((value) => value !== id));
                      }}
                    />
                    {reference}
                  </label>
                ))}
                {selected.length >= 25 && (
                  <p role="status">{L("Bis zu 25 Lieferscheine pro Rechnungsgruppe.", "Select up to 25 delivery notes per invoice group.")}</p>
                )}
                {selectedDeliveries.length === 1 ? (
                  <div>
                    <Button asChild size="sm">
                      <AppLink href={deliveryHref(selectedDeliveries[0]!.id)}>
                        {L("Abrechnung für Lieferschein prüfen", "Review delivery billing")}
                      </AppLink>
                    </Button>
                  </div>
                ) : (
                  <div>
                    <Button type="button" size="sm" onClick={() => setReview(true)} disabled={selectedDeliveries.length < 2}>
                      {L("Rechnungsgruppen prüfen", "Review invoice groups")}
                    </Button>
                  </div>
                )}
              </fieldset>
            )}
            {proofs.length > 0 && (
              <section className="work-stack">
                <h3 className="[font-weight:var(--ods-weight-semibold)]">{L("Abrechenbare Leistungsnachweise", "Billable service proofs")}</h3>
                <ul className="work-stack">
                  {proofs.map((proof) => (
                    <li key={proof.id}>
                      <Button asChild size="sm" variant="outline">
                        <AppLink
                          href={withOrderOrigin(newServiceInvoiceDraftHref(recordHref, proof.id, orderId))}

                        >
                          {proof.reference} · {displaySalesQuantity(String(proof.availableToInvoice), locale)} {proof.unitCode}
                        </AppLink>
                      </Button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        </Modal>
      ))}
    </>
  );
}
