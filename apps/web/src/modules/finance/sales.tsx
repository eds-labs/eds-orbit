"use client";
import styles from "@/platform/ui/operations.module.css";
import { useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Button, Empty, Loading } from "@/components/ui/primitives";
import { api, post, useResource } from "@/lib/api";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import {
  ActionForm,
  formText as t,
  formNumber as n,
} from "@/platform/ui/action-form";
import { financePath } from "./api";
import { formatMoney } from "./money";
import { useFinanceAccess } from "./access";
type Item = {
  id: string;
  sku: string;
  variant: string;
  location: string;
  onHand: number;
  reserved: number;
};
type Offer = {
  id: string;
  revision: number;
  acceptedAt: string | null;
  snapshot: {
    recipient: { name: string };
    currency: string;
    businessType: string;
    lines: Array<{ quantity: number; description: string }>;
  };
};
type Order = {
  id: string;
  offerId: string;
  lines: Array<{
    id: string;
    description: string;
    quantity: number;
    reserved: number;
    delivered: number;
    outstanding: number;
  }>;
  deliveries: Array<{ id: string; lines: Array<{ quantity: number }> }>;
  invoices: Array<{
    id: string;
    invoiceId: string;
    deliveryId: string;
    number: string;
  }>;
};
type Sales = {
  drafts: Array<{
    id: string;
    period: string;
    snapshot: { product: string; net: string; currency: string };
  }>;
  items: Item[];
  offers: Offer[];
  orders: Order[];
  issuers: Array<{
    id: string;
    snapshot: { legalName: string; contact: string };
  }>;
};
const today = () => new Date().toISOString().slice(0, 10);
export function SalesView() {
  const { project, locale, isOwner } = useWorkspace();
  const de = locale === "de",
    L = (a: string, b: string) => (de ? a : b);
  const { write } = useFinanceAccess();
  const base = financePath(project.id) + "/sales";
  const settings = useResource<{ settings: { currencies: string[] } }>(
    financePath(project.id) + "/settings",
  );
  const data = useResource<Sales>(base),
    clients = useResource<{ companies: Array<{ id: string; name: string }> }>(
      financePath(project.id) + "/clients",
    ),
    categories = useResource<{
      items: Array<{ id: string; name: string; kind: string }>;
    }>(financePath(project.id) + "/categories");
  const [selectedInvoice, setSelectedInvoice] = useState<string | null>(null);
  const act = async (path: string, body: unknown = {}) => {
    await post(base + path, body);
    data.refresh();
  };
  if (data.loading) return <Loading />;
  if (data.error)
    return <ResourceError error={data.error} retry={data.refresh} />;
  if (!data.data) return null;
  const s = data.data;
  return (
    <div className={`support-page ${styles.root}`}>
      <PageHead
        title={L("Verkauf und Lager", "Sales and inventory")}
        description={L(
          "Angebot, Reservierung, Teillieferung und Rechnung mit offenem Rückstand.",
          "Offers, reservations, partial deliveries and invoices with outstanding quantities.",
        )}
      />
      {isOwner && (
        <details className="panel">
          <summary>
            {L("Ausstellerdaten freigeben", "Release issuer details")}
          </summary>
          <IssuerRelease base={base} refresh={data.refresh} />
        </details>
      )}
      {write && (
        <details className="panel">
          <summary>{L("Artikel anlegen", "Create item")}</summary>
          <ActionForm
            title="item"
            submit={L("Artikel speichern", "Save item")}
            fields={[
              { name: "sku", label: "SKU" },
              {
                name: "variant",
                label: L("Bezeichnung / Variante", "Name / variant"),
              },
              {
                name: "unit",
                label: L("Einheit", "Unit"),
                value: L("Stück", "piece"),
              },
              { name: "location", label: L("Lagerort", "Location") },
            ]}
            onSubmit={(f, requestKey) => act("/items", Object.fromEntries(f))}
          />
        </details>
      )}
      <section className="panel work-stack">
        <h2>{L("Bestand", "Stock")}</h2>
        {!s.items.length && (
          <Empty title={L("Noch keine Artikel.", "No items yet.")} />
        )}
        {s.items.map((item) => (
          <article className="panel work-stack" key={item.id}>
            <h3>
              {item.sku} · {item.variant}
            </h3>
            <p>
              {item.location} · {L("Bestand", "On hand")}: {item.onHand} ·{" "}
              {L("Reserviert", "Reserved")}: {item.reserved} ·{" "}
              {L("Verfügbar", "Available")}: {item.onHand - item.reserved}
            </p>
            {write && (
              <ActionForm
                title={item.sku}
                submit={L("Lagerbewegung buchen", "Record stock movement")}
                fields={[
                  {
                    name: "kind",
                    label: L("Bewegung", "Movement"),
                    options: [
                      { value: "receipt", label: L("Wareneingang", "Receipt") },
                      { value: "return", label: L("Retoure", "Return") },
                      {
                        value: "withdrawal",
                        label: L("Entnahme", "Withdrawal"),
                      },
                      {
                        value: "adjustment",
                        label: L("Inventurkorrektur", "Count correction"),
                      },
                    ],
                  },
                  {
                    name: "delta",
                    label: L(
                      "Mengenänderung (Entnahme negativ)",
                      "Quantity change (negative for withdrawal)",
                    ),
                    type: "number",
                  },
                  { name: "reason", label: L("Begründung", "Reason") },
                ]}
                onSubmit={(f, requestKey) =>
                  act(`/items/${item.id}/movements`, {
                    ...Object.fromEntries(f),
                    delta: n(f, "delta"),
                    externalKey: requestKey,
                  })
                }
              />
            )}
          </article>
        ))}
      </section>
      {write && (
        <details className="panel">
          <summary>{L("Angebot erstellen", "Create offer")}</summary>
          <ActionForm
            title="offer"
            submit={L("Angebot speichern", "Save offer")}
            fields={[
              {
                name: "companyId",
                label: L("CRM-Kunde", "CRM customer"),
                options:
                  clients.data?.companies.map((c) => ({
                    value: c.id,
                    label: c.name,
                  })) ?? [],
              },
              { name: "name", label: L("Empfängername", "Recipient name") },
              {
                name: "address",
                label: L("Rechnungsanschrift", "Billing address"),
              },
              { name: "country", label: L("Ländercode", "Country code") },
              {
                name: "businessType",
                label: L("Geschäftstyp", "Business type"),
                options: [
                  { value: "B2B", label: "B2B" },
                  { value: "B2C", label: "B2C" },
                ],
              },
              {
                name: "currency",
                label: L("Währung", "Currency"),
                value: "EUR",
                options: (
                  settings.data?.settings.currencies ?? ["EUR", "USD"]
                ).map((value) => ({ value, label: value })),
              },
              {
                name: "itemId",
                label: L("Artikel", "Item"),
                options: s.items.map((i) => ({
                  value: i.id,
                  label: i.sku + " · " + i.variant,
                })),
              },
              {
                name: "quantity",
                label: L("Menge", "Quantity"),
                type: "number",
                min: 1,
                value: "1",
              },
              {
                name: "unitNet",
                label: L("Nettopreis je Einheit", "Net unit price"),
                value: "100.00",
              },
              {
                name: "tax",
                label: L("Steuersatz (%)", "Tax rate (%)"),
                type: "number",
                min: 0,
                max: 100,
                step: "0.01",
                value: "19",
              },
              {
                name: "categoryId",
                label: L("Erlöskategorie", "Revenue category"),
                options:
                  categories.data?.items
                    .filter((c) => c.kind === "income")
                    .map((c) => ({ value: c.id, label: c.name })) ?? [],
              },
            ]}
            onSubmit={(f, requestKey) =>
              act("/offers", {
                companyId: t(f, "companyId"),
                externalKey: requestKey,
                revision: 1,
                snapshot: {
                  businessType: t(f, "businessType"),
                  currency: t(f, "currency"),
                  recipient: {
                    name: t(f, "name"),
                    address: t(f, "address"),
                    country: t(f, "country").toUpperCase(),
                  },
                  lines: [
                    {
                      itemId: t(f, "itemId"),
                      quantity: n(f, "quantity"),
                      unitNet: t(f, "unitNet"),
                      taxBasisPoints: Math.round(n(f, "tax") * 100),
                      categoryId: t(f, "categoryId"),
                      description:
                        s.items.find((i) => i.id === t(f, "itemId"))?.variant ??
                        "",
                    },
                  ],
                },
              })
            }
          />
        </details>
      )}
      <section className="panel work-stack">
        <h2>{L("Angebote und Aufträge", "Offers and orders")}</h2>
        {s.offers.map((o) => (
          <article className="panel work-stack" key={o.id}>
            <h3>
              {o.snapshot.recipient.name} · {o.snapshot.businessType} ·{" "}
              {o.snapshot.currency}
            </h3>
            <p>
              {o.snapshot.lines
                .map((l) => `${l.quantity} × ${l.description}`)
                .join(", ")}{" "}
              ·{" "}
              {o.acceptedAt
                ? L("Angenommen", "Accepted")
                : L("Entwurf", "Draft")}
            </p>
            {write && !o.acceptedAt && (
              <ActionForm
                title="accept"
                fields={[
                  {
                    name: "confirmed",
                    type: "checkbox",
                    label: L(
                      "Die Annahme dieser Angebotsfassung ist bestätigt.",
                      "Acceptance of this offer revision is confirmed.",
                    ),
                  },
                ]}
                submit={L("Annahme festhalten", "Record acceptance")}
                onSubmit={() => act(`/offers/${o.id}/accept`)}
              />
            )}{" "}
            {write &&
              o.acceptedAt &&
              !s.orders.some((x) => x.offerId === o.id) && (
                <ActionForm
                  title="create-order"
                  fields={[]}
                  submit={L("Auftrag erstellen", "Create order")}
                  onSubmit={() => act(`/offers/${o.id}/order`)}
                />
              )}
          </article>
        ))}
      </section>
      {s.orders.map((o) => (
        <section className="panel work-stack" key={o.id}>
          <h2>
            {L("Auftrag", "Order")} ·{" "}
            {s.offers.find((f) => f.id === o.offerId)?.snapshot.recipient.name}
          </h2>
          {o.lines.map((l) => (
            <article key={l.id}>
              <h3>{l.description}</h3>
              <p>
                {L("Bestellt", "Ordered")}: {l.quantity} ·{" "}
                {L("Geliefert", "Delivered")}: {l.delivered} ·{" "}
                {L("Offen", "Outstanding")}: {l.outstanding} ·{" "}
                {L("Reserviert", "Reserved")}: {l.reserved}
              </p>
              {write && l.outstanding > 0 && (
                <ActionForm
                  title={l.description}
                  submit={L("Buchen", "Record")}
                  fields={[
                    {
                      name: "action",
                      label: L("Schritt", "Action"),
                      options: [
                        {
                          value: "reserve",
                          label: L("Reservieren", "Reserve"),
                        },
                        { value: "deliver", label: L("Liefern", "Deliver") },
                      ],
                    },
                    {
                      name: "quantity",
                      label: L("Menge", "Quantity"),
                      type: "number",
                      min: 1,
                      max: l.outstanding,
                      value: String(l.reserved || l.outstanding),
                    },
                    {
                      name: "date",
                      label: L("Lieferdatum", "Delivery date"),
                      type: "date",
                      value: today(),
                    },
                  ]}
                  onSubmit={(f, requestKey) =>
                    act(`/orders/${o.id}/${t(f, "action")}`, {
                      externalKey: requestKey,
                      lines: [{ lineId: l.id, quantity: n(f, "quantity") }],
                      ...(t(f, "action") === "deliver"
                        ? { deliveredOn: t(f, "date") }
                        : {}),
                    })
                  }
                />
              )}
            </article>
          ))}
          {o.deliveries.map((d) => {
            const invoice = o.invoices.find((i) => i.deliveryId === d.id);
            return (
              <article className="panel work-stack" key={d.id}>
                <h3>
                  {L("Lieferschein", "Delivery note")} ·{" "}
                  {d.lines.reduce((a, l) => a + l.quantity, 0)}{" "}
                  {L("Stück", "units")}
                </h3>
                {invoice ? (
                  <>
                    <Button
                      variant="outline"
                      onClick={() => setSelectedInvoice(invoice.id)}
                    >
                      {invoice.number}
                    </Button>
                    <a
                      className="text-link"
                      href={`/api${base}/invoices/${invoice.id}/pdf`}
                    >
                      PDF
                    </a>
                  </>
                ) : (
                  write && (
                    <ActionForm
                      title="issue"
                      submit={L(
                        "Gelieferte Menge in Rechnung stellen",
                        "Invoice delivered quantity",
                      )}
                      fields={[
                        {
                          name: "issuerReleaseId",
                          label: L(
                            "Freigegebener Aussteller",
                            "Released issuer",
                          ),
                          options: s.issuers.map((i) => ({
                            value: i.id,
                            label: i.snapshot.legalName,
                          })),
                        },
                        {
                          name: "issueDate",
                          label: L("Rechnungsdatum", "Issue date"),
                          type: "date",
                          value: today(),
                        },
                        {
                          name: "dueDate",
                          label: L("Fälligkeit", "Due date"),
                          type: "date",
                          value: today(),
                        },
                        {
                          name: "confirmed",
                          type: "checkbox",
                          label: L(
                            "Aussteller, Empfänger, Mengen, Währung und Steuer sind geprüft.",
                            "Issuer, recipient, quantities, currency and tax are reviewed.",
                          ),
                        },
                      ]}
                      onSubmit={(f, requestKey) =>
                        act(`/deliveries/${d.id}/issue`, {
                          issuerReleaseId: t(f, "issuerReleaseId"),
                          issueDate: t(f, "issueDate"),
                          dueDate: t(f, "dueDate"),
                          confirmed: true,
                        })
                      }
                    />
                  )
                )}
              </article>
            );
          })}
        </section>
      ))}
      <section className="panel">
        <h2>{L("Abo-Rechnungsentwürfe", "Subscription invoice drafts")}</h2>
        {s.drafts.map((d) => (
          <p key={d.id}>
            {d.period} · {d.snapshot.product} · {d.snapshot.net}{" "}
            {d.snapshot.currency}
          </p>
        ))}
      </section>
      {selectedInvoice && <InvoiceStatus base={base} id={selectedInvoice} />}
    </div>
  );
}
function InvoiceStatus({ base, id }: { base: string; id: string }) {
  const { locale } = useWorkspace();
  const v = useResource<{
    number: string;
    finance: {
      currency: string;
      totalMicros: string;
      openAmountMicros: string;
      displayStatus: string;
    };
  }>(base + `/invoices/${id}`);
  return v.data ? (
    <section className="panel">
      <h2>{v.data.number}</h2>
      <p>
        {formatMoney(
          v.data.finance.totalMicros,
          v.data.finance.currency,
          locale,
        )}{" "}
        · {v.data.finance.displayStatus}
      </p>
      <p>
        {locale === "de" ? "Offen" : "Open"}:{" "}
        {formatMoney(
          v.data.finance.openAmountMicros,
          v.data.finance.currency,
          locale,
        )}
      </p>
    </section>
  ) : (
    <ResourceError error={v.error} retry={v.refresh} />
  );
}
function IssuerRelease({
  base,
  refresh,
}: {
  base: string;
  refresh: () => void;
}) {
  const { project, locale } = useWorkspace(),
    de = locale === "de";
  const [source, setSource] = useState<{
      version: number;
      profile: Record<string, unknown> & {
        bankAccounts: Array<{
          id: string;
          bank: string;
          accountNumber: string;
        }>;
      };
    } | null>(null),
    [error, setError] = useState("");
  return (
    <div className="work-stack">
      <p>
        {de
          ? "Nur ausgewählte Felder werden für Finance und den Beleg freigegeben."
          : "Only selected fields are released to Finance and the document."}
      </p>
      <Button
        onClick={() =>
          void api<typeof source>(
            `/management/projects/${project.id}/company-data?view=edit`,
          )
            .then(setSource)
            .catch((e) => setError(e.message))
        }
      >
        {de ? "Firmenprofil laden" : "Load company profile"}
      </Button>
      {error && <Alert kind="error">{error}</Alert>}
      {source?.profile && (
        <ActionForm
          title="issuer"
          submit={
            de
              ? "Aussteller ausdrücklich freigeben"
              : "Explicitly release issuer"
          }
          fields={[
            {
              name: "contact",
              label: de
                ? "Kontaktangaben auf dem Beleg"
                : "Document contact details",
              required: false,
            },
            {
              name: "confirmed",
              type: "checkbox",
              label: de
                ? "Die markierten Angaben dürfen auf Rechnungen erscheinen."
                : "The selected details may appear on invoices.",
            },
          ]}
          onSubmit={async (f) => {
            await post(base + "/issuer-releases", {
              profileVersion: source.version,
              confirmed: true,
              fields: f.getAll("fields"),
              bankAccountIds: f.getAll("banks"),
              contact: t(f, "contact"),
            });
            setSource(null);
            refresh();
          }}
        >
          {[
            ["legalName", de ? "Firmenname" : "Legal name"],
            ["legalForm", de ? "Rechtsform" : "Legal form"],
            ["address", de ? "Geschäftsanschrift" : "Business address"],
            ["taxNumber", de ? "Steuernummer" : "Tax number"],
            ["vatId", de ? "USt-ID" : "VAT ID"],
            ["registerName", de ? "Register" : "Register"],
            ["registerNumber", de ? "Registernummer" : "Registration number"],
          ].map(([field, label]) => (
            <label key={field}>
              <input
                type="checkbox"
                name="fields"
                value={field}
                defaultChecked={field === "legalName" || field === "address"}
              />
              {label}:{" "}
              {typeof source.profile[field!] === "object"
                ? Object.values(source.profile[field!] as object)
                    .filter(Boolean)
                    .join(", ")
                : String(source.profile[field!] ?? "")}
            </label>
          ))}
          {source.profile.bankAccounts.map((b) => (
            <label key={b.id}>
              <input type="checkbox" name="banks" value={b.id} />
              {b.bank} · {b.accountNumber}
            </label>
          ))}
        </ActionForm>
      )}
    </div>
  );
}
