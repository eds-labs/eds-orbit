"use client";
import styles from "@/platform/ui/operations.module.css";
import { useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Button, Empty, Loading } from "@/components/ui/primitives";
import { api, ApiError, post, useResource } from "@/lib/api";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import {
  ActionForm,
  formText as t,
  formNumber as n,
} from "@/platform/ui/action-form";
import { financePath } from "./api";
import { formatMoney } from "@/platform/ui/money";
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
    itemId: string | null;
    description: string;
    quantity: number;
    reserved: number;
    delivered: number;
    outstanding: number;
  }>;
  deliveries: Array<{
    id: string;
    lines: Array<{ lineId: string; quantity: number }>;
  }>;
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
  nonstockArticles: Array<{ id: string; sku: string; name: string }>;
  offers: Offer[];
  orders: Order[];
  issuers: Array<{
    id: string;
    snapshot: { legalName: string; contact: string };
  }>;
};
const today = () => new Date().toISOString().slice(0, 10);
const salePolicyErrors = new Map<string, readonly [string, string]>([
  [
    "ARTICLE_NOT_OPERATIONAL",
    [
      "Der Artikelstatus oder Artikeltyp sperrt diesen Verkauf.",
      "The article status or type prevents this sale.",
    ],
  ],
  [
    "ARTICLE_SALE_DISABLED",
    [
      "Die Verkaufsfreigabe des Artikels ist deaktiviert.",
      "Sales are disabled for this article.",
    ],
  ],
  [
    "SALE_STOCK_POSITION_REQUIRED",
    [
      "Wähle eine Lagerposition für den bestandsgeführten Artikel.",
      "Choose a stock position for the stock-tracked article.",
    ],
  ],
  [
    "ARTICLE_STOCK_DISABLED",
    [
      "Der Artikel ist nicht bestandsführend.",
      "This article is not stock-tracked.",
    ],
  ],
] as const);
export function SalesView() {
  const { project, locale, isOwner } = useWorkspace();
  const de = locale === "de",
    L = (a: string, b: string) => (de ? a : b);
  const { write } = useFinanceAccess();
  const base = financePath(project.id) + "/sales";
  const context = useResource<{
    companies: Array<{ id: string; name: string }>;
    categories: Array<{ id: string; name: string; kind: string }>;
    settings: { currencies: string[] };
  }>(base + "/context");
  const data = useResource<Sales>(base);
  const [selectedInvoice, setSelectedInvoice] = useState<string | null>(null);
  const act = async (path: string, body: unknown = {}) => {
    try {
      await post(base + path, body);
      data.refresh();
    } catch (error) {
      const message =
        error instanceof ApiError
          ? salePolicyErrors.get(error.code)
          : undefined;
      if (message) throw new Error(L(...message));
      throw error;
    }
  };
  if (data.loading) return <Loading />;
  if (data.error)
    return <ResourceError error={data.error} retry={data.refresh} />;
  if (!data.data) return null;
  const s = data.data;
  const nonstockArticles = s.nonstockArticles ?? [];
  return (
    <div className={`support-page ${styles.root}`}>
      <PageHead
        title={L("Vertrieb", "Sales")}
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
          <summary>{L("Angebot erstellen", "Create offer")}</summary>
          <ActionForm
            title="offer"
            submit={L("Angebot speichern", "Save offer")}
            fields={[
              {
                name: "companyId",
                label: L("CRM-Kunde", "CRM customer"),
                options:
                  context.data?.companies.map((c) => ({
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
                  context.data?.settings.currencies ?? ["EUR", "USD"]
                ).map((value) => ({ value, label: value })),
              },
              {
                name: "lineSource",
                required: false,
                label: L("Artikel oder Leistung", "Item or service"),
                options: [
                  {
                    value: "",
                    label: L("Freie Leistungsposition", "Manual service line"),
                  },
                  ...s.items.map((i) => ({
                    value: "stock:" + i.id,
                    label: i.sku + " · " + i.variant + " · " + i.location,
                  })),
                  ...nonstockArticles.map((article) => ({
                    value: "article:" + article.id,
                    label:
                      article.sku +
                      " · " +
                      article.name +
                      " (" +
                      L("ohne Bestand", "nonstock") +
                      ")",
                  })),
                ],
              },
              {
                name: "description",
                required: false,
                label: L("Leistung / Beschreibung", "Service / description"),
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
              },
              {
                name: "categoryId",
                required: false,
                label: L("Erlöskategorie", "Revenue category"),
                options:
                  context.data?.categories
                    .filter((c) => c.kind === "income")
                    .map((c) => ({ value: c.id, label: c.name })) ?? [],
              },
            ]}
            onSubmit={(f, requestKey) => {
              const [kind, id] = t(f, "lineSource").split(":");
              const stockItem =
                kind === "stock" && s.items.find((item) => item.id === id);
              const nonstock =
                kind === "article" &&
                nonstockArticles.find((item) => item.id === id);
              if (
                (kind === "stock" && !stockItem) ||
                (kind === "article" && !nonstock)
              )
                throw new Error(
                  L(
                    "Der gewählte Artikel steht nicht mehr zur Auswahl.",
                    "The selected item is no longer available.",
                  ),
                );
              const description =
                t(f, "description").trim() ||
                (stockItem && stockItem.variant) ||
                (nonstock && nonstock.name);
              if (!description)
                throw new Error(
                  L(
                    "Gib eine Leistungsbeschreibung ein.",
                    "Enter a service description.",
                  ),
                );
              return act("/offers", {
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
                      itemId: stockItem ? stockItem.id : null,
                      ...(nonstock ? { articleId: nonstock.id } : {}),
                      quantity: n(f, "quantity"),
                      unitNet: t(f, "unitNet"),
                      taxBasisPoints: Math.round(n(f, "tax") * 100),
                      categoryId: t(f, "categoryId") || null,
                      description,
                    },
                  ],
                },
              });
            }}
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
                {l.itemId
                  ? L("Geliefert", "Delivered")
                  : L("Erbracht", "Completed")}
                : {l.delivered} · {L("Offen", "Outstanding")}: {l.outstanding}
                {l.itemId
                  ? " · " + L("Reserviert", "Reserved") + " " + l.reserved
                  : ""}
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
                        ...(l.itemId
                          ? [
                              {
                                value: "reserve",
                                label: L("Reservieren", "Reserve"),
                              },
                            ]
                          : []),
                        {
                          value: "deliver",
                          label: l.itemId
                            ? L("Liefern", "Deliver")
                            : L("Leistung erfassen", "Record service"),
                        },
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
                      label: l.itemId
                        ? L("Lieferdatum", "Delivery date")
                        : L("Leistungsdatum", "Service date"),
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
            const stockDelivery = d.lines.some(({ lineId }) =>
              o.lines.some((line) => line.id === lineId && line.itemId),
            );
            return (
              <article className="panel work-stack" key={d.id}>
                <h3>
                  {stockDelivery
                    ? L("Lieferschein", "Delivery note")
                    : L("Leistungsnachweis", "Service completion")}{" "}
                  · {d.lines.reduce((a, l) => a + l.quantity, 0)}{" "}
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
      {selectedInvoice && (
        <InvoiceStatus
          base={base}
          id={selectedInvoice}
          write={write}
          categories={
            context.data?.categories.filter((c) => c.kind === "income") ?? []
          }
        />
      )}
    </div>
  );
}
function InvoiceStatus({
  base,
  id,
  write,
  categories,
}: {
  base: string;
  id: string;
  write: boolean;
  categories: Array<{ id: string; name: string }>;
}) {
  const { locale } = useWorkspace();
  const v = useResource<{
    number: string;
    accountingStatus: "posted" | "pending";
    snapshot: {
      lines: Array<{
        lineId: string;
        description: string;
        categoryId: string | null;
      }>;
    };
    finance: null | {
      currency: string;
      totalMicros: string;
      openAmountMicros: string;
      displayStatus: string;
    };
  }>(base + `/invoices/${id}`);
  return v.data ? (
    <section className="panel">
      <h2>{v.data.number}</h2>
      {v.data.finance ? (
        <>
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
        </>
      ) : (
        <>
          <p>
            {v.data.accountingStatus === "posted"
              ? locale === "de"
                ? "An Finance übergeben"
                : "Handed off to Finance"
              : locale === "de"
                ? "Finanzübergabe ausstehend"
                : "Accounting handoff pending"}
          </p>
          {v.data.accountingStatus === "pending" &&
            write &&
            categories.length > 0 && (
              <ActionForm
                title="accounting-handoff"
                submit={
                  locale === "de"
                    ? "An Finance übergeben"
                    : "Hand off to Finance"
                }
                fields={v.data.snapshot.lines
                  .filter((line) => !line.categoryId)
                  .map((line) => ({
                    name: line.lineId,
                    label: line.description,
                    options: categories.map((category) => ({
                      value: category.id,
                      label: category.name,
                    })),
                  }))}
                onSubmit={async (form) => {
                  await post(base + `/invoices/${id}/accounting`, {
                    categories: Object.fromEntries(
                      v
                        .data!.snapshot.lines.filter((line) => !line.categoryId)
                        .map((line) => [line.lineId, t(form, line.lineId)]),
                    ),
                  });
                  v.refresh();
                }}
              />
            )}
        </>
      )}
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
