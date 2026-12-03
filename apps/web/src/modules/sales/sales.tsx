"use client";
import styles from "@/platform/ui/operations.module.css";
import { useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Button,
  Empty,
  Input,
  Loading,
  Textarea,
} from "@/components/ui/primitives";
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
import { languageName } from "@/platform/project-settings/catalog";
import { contentLimits } from "../../../../../packages/schemas/src/inventory-content";
import type { SetSnapshot } from "../../../../../packages/schemas/src/inventory-bundles";
type Item = {
  id: string;
  sku: string;
  variant: string;
  location: string;
  onHand: number;
  reserved: number;
};
type LineText = {
  description: string;
  articleName?: string | null;
  salesDescription?: string | null;
};
type Offer = {
  id: string;
  companyId: string;
  externalKey: string;
  revision: number;
  acceptedAt: string | null;
  snapshot: {
    recipient: { name: string; address: string; country: string };
    currency: string;
    businessType: string;
    contentLanguage?: string;
    lines: Array<
      LineText & {
        quantity: number;
        itemId?: string | null;
        articleId?: string | null;
        setLocation?: string;
        unitNet: string;
        taxBasisPoints: number;
        categoryId?: string | null;
      }
    >;
  };
};
type Order = {
  id: string;
  offerId: string;
  lines: Array<
    LineText & {
      id: string;
      itemId: string | null;
      setSnapshot?: SetSnapshot | null;
      quantity: number;
      reserved: number;
      delivered: number;
      canceled?: number;
      outstanding: number;
    }
  >;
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
type SalesContext = {
  companies: Array<{ id: string; name: string }>;
  categories: Array<{ id: string; name: string; kind: string }>;
  settings: { currencies: string[] };
};
type Sales = {
  drafts: Array<{
    id: string;
    period: string;
    snapshot: { product: string; net: string; currency: string };
  }>;
  items: Item[];
  contentLanguages: { defaultLanguage: string; languages: string[] };
  nonstockArticles: Array<{ id: string; sku: string; name: string }>;
  setArticles?: Array<{
    id: string;
    sku: string;
    name: string;
    locations: string[];
  }>;
  offers: Offer[];
  orders: Order[];
  issuers: Array<{
    id: string;
    snapshot: { legalName: string; contact: string };
  }>;
};
function isPhysicalLine(line: Order["lines"][number]) {
  return Boolean(line.itemId || line.setSnapshot);
}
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
  [
    "SET_LOCATION_REQUIRED",
    [
      "Wähle einen Lagerort für das Handelsset.",
      "Choose a stock location for the bundle.",
    ],
  ],
  [
    "SALE_BUNDLE_TAX_CLASS_UNSUPPORTED",
    [
      "Verwende für das Set und alle Komponenten dieselbe aktive Steuerklasse.",
      "Use the same active tax class for the bundle and its components.",
    ],
  ],
  [
    "SALE_BUNDLE_COMPONENT_POSITION_REQUIRED",
    [
      "Für mindestens eine Komponente fehlt eine Lagerposition am gewählten Ort.",
      "At least one component has no stock position at the selected location.",
    ],
  ],
  [
    "SET_RESERVATION_CHANGED",
    [
      "Die Reservierung wurde inzwischen geändert. Lade den Auftrag erneut.",
      "The reservation has changed. Reload the order.",
    ],
  ],
  [
    "SET_CANCELLATION_CHANGED",
    [
      "Die Position wurde inzwischen teilweise storniert. Lade den Auftrag erneut.",
      "Part of this line has already been canceled. Reload the order.",
    ],
  ],
  [
    "SET_CANCELLATION_EXCEEDS_OUTSTANDING",
    [
      "Es können nur offene Sets storniert werden.",
      "Only outstanding sets can be canceled.",
    ],
  ],
  [
    "SET_STOCK_QUANTITY_EXCEEDED",
    [
      "Die benötigte Komponentenmenge überschreitet die Buchungsgrenze.",
      "The required component quantity exceeds the booking limit.",
    ],
  ],
  [
    "OFFER_TEXT_PDF_UNSUPPORTED",
    [
      "Die PDF-Schrift unterstützt mindestens ein Zeichen nicht. Prüfe die Artikeltexte im Entwurf und speichere eine neue Angebotsfassung.",
      "The PDF font cannot display one or more characters. Review the draft item texts and save a new offer revision.",
    ],
  ],
] as const);
export function SalesView() {
  const { project, locale, isOwner } = useWorkspace();
  const de = locale === "de",
    L = (a: string, b: string) => (de ? a : b);
  const { write } = useFinanceAccess();
  const base = financePath(project.id) + "/sales";
  const context = useResource<SalesContext>(base + "/context");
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
  const offersById = new Map(
    s.offers.map((offer) => [offer.id, offer.snapshot]),
  );
  const latestRevisions = new Map<string, number>();
  for (const offer of s.offers) {
    latestRevisions.set(
      offer.externalKey,
      Math.max(latestRevisions.get(offer.externalKey) ?? 0, offer.revision),
    );
  }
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
          <NewOffer
            base={base}
            sales={s}
            context={context.data}
            save={(body) => act("/offers", body)}
          />
        </details>
      )}
      <section className="panel work-stack">
        <h2>{L("Angebote und Aufträge", "Offers and orders")}</h2>
        {s.offers.map((o) => {
          const current = o.revision === latestRevisions.get(o.externalKey);
          return (
            <article className="panel work-stack" key={o.id}>
              <h3>
                {o.snapshot.recipient.name} · {o.snapshot.businessType} ·{" "}
                {o.snapshot.currency}
              </h3>
              <p>
                {o.acceptedAt
                  ? L("Angenommen", "Accepted")
                  : current
                    ? L("Entwurf", "Draft")
                    : L("Ersetzt", "Superseded")}
                {o.snapshot.contentLanguage
                  ? ` · ${o.snapshot.contentLanguage}`
                  : ""}
              </p>
              <ul>
                {o.snapshot.lines.map((line, position) => (
                  <li key={position} lang={o.snapshot.contentLanguage}>
                    {line.quantity} × {line.articleName ?? line.description}
                    <SalesLineDescription
                      line={line}
                      language={o.snapshot.contentLanguage}
                    />
                  </li>
                ))}
              </ul>
              {write && current && !o.acceptedAt && (
                <OfferTextRevision
                  offer={o}
                  save={(body) => act("/offers", body)}
                />
              )}
              {write && current && !o.acceptedAt && (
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
          );
        })}
      </section>
      {s.orders.map((o) => (
        <section className="panel work-stack" key={o.id}>
          <h2>
            {L("Auftrag", "Order")} ·{" "}
            {offersById.get(o.offerId)?.recipient.name}
          </h2>
          {write &&
            o.lines.some(
              (line) => line.setSnapshot && line.outstanding > 0,
            ) && (
              <details>
                <summary>
                  {L("Offenen Auftrag stornieren", "Cancel outstanding order")}
                </summary>
                <ActionForm
                  title={L("Auftrag stornieren", "Cancel order")}
                  submit={L(
                    "Offenen Auftrag stornieren",
                    "Cancel outstanding order",
                  )}
                  fields={[
                    {
                      name: "confirmed",
                      type: "checkbox",
                      label: L(
                        "Alle offenen Positionen stornieren und Reservierungen freigeben.",
                        "Cancel all outstanding lines and release reservations.",
                      ),
                    },
                  ]}
                  onSubmit={() => act(`/orders/${o.id}/cancel`)}
                />
              </details>
            )}
          {o.lines.map((l) => (
            <article key={l.id}>
              <h3>{l.articleName ?? l.description}</h3>
              <SalesLineDescription
                line={l}
                language={offersById.get(o.offerId)?.contentLanguage}
              />
              <p>
                {L("Bestellt", "Ordered")}: {l.quantity} ·{" "}
                {isPhysicalLine(l)
                  ? L("Geliefert", "Delivered")
                  : L("Erbracht", "Completed")}
                : {l.delivered} · {L("Offen", "Outstanding")}: {l.outstanding}
                {isPhysicalLine(l)
                  ? " · " + L("Reserviert", "Reserved") + " " + l.reserved
                  : ""}
                {!!l.canceled &&
                  " · " + L("Storniert", "Canceled") + " " + l.canceled}
              </p>
              {l.setSnapshot && (
                <details>
                  <summary>
                    {L("Stückliste", "Bill of materials")} ·{" "}
                    {L("Version", "Version")} {l.setSnapshot.version} ·{" "}
                    {l.setSnapshot.location}
                  </summary>
                  <ul>
                    {l.setSnapshot.components.map((component) => (
                      <li key={component.articleId}>
                        {component.sku} · {component.name} ·{" "}
                        {component.quantityPerSet} {component.baseUnitCode}{" "}
                        {L("je Set", "per set")} ·{" "}
                        {component.quantityPerSet * l.reserved}{" "}
                        {L("reserviert", "reserved")} ·{" "}
                        {component.quantityPerSet * l.delivered}{" "}
                        {L("geliefert", "delivered")}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {write &&
                l.outstanding > 0 &&
                (!l.setSnapshot || l.reserved > 0) && (
                  <ActionForm
                    title={l.articleName ?? l.description}
                    submit={L("Buchen", "Record")}
                    fields={[
                      {
                        name: "action",
                        label: L("Schritt", "Action"),
                        options: [
                          ...(isPhysicalLine(l) && !l.setSnapshot
                            ? [
                                {
                                  value: "reserve",
                                  label: L("Reservieren", "Reserve"),
                                },
                              ]
                            : []),
                          {
                            value: "deliver",
                            label: isPhysicalLine(l)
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
                        max: l.setSnapshot ? l.reserved : l.outstanding,
                        value: String(l.reserved || l.outstanding),
                      },
                      {
                        name: "date",
                        label: isPhysicalLine(l)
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
              {write && l.setSnapshot && l.outstanding > 0 && (
                <details>
                  <summary>
                    {L("Setreservierung ändern", "Change bundle reservation")}
                  </summary>
                  <ActionForm
                    key={l.reserved}
                    title={L("Setreservierung", "Bundle reservation")}
                    submit={L("Reservierung speichern", "Save reservation")}
                    fields={[
                      {
                        name: "quantity",
                        label: L("Zu reservierende Sets", "Sets to reserve"),
                        type: "number",
                        min: 0,
                        max: l.outstanding,
                        value: String(l.reserved),
                      },
                    ]}
                    onSubmit={(form, externalKey) =>
                      act(`/orders/${o.id}/reserve`, {
                        externalKey,
                        mode: "target",
                        lines: [
                          {
                            lineId: l.id,
                            quantity: n(form, "quantity"),
                            expectedReserved: l.reserved,
                          },
                        ],
                      })
                    }
                  />
                  <ActionForm
                    key={`cancel:${l.canceled ?? 0}`}
                    title={L(
                      "Offene Setmenge stornieren",
                      "Cancel outstanding sets",
                    )}
                    submit={L("Setmenge stornieren", "Cancel set quantity")}
                    fields={[
                      {
                        name: "quantity",
                        label: L("Zu stornierende Sets", "Sets to cancel"),
                        type: "number",
                        min: 1,
                        max: l.outstanding,
                        value: String(l.outstanding),
                      },
                      {
                        name: "confirmed",
                        type: "checkbox",
                        label: L(
                          "Stornierung und Freigabe bestätigen.",
                          "Confirm cancellation and release.",
                        ),
                      },
                    ]}
                    onSubmit={(form, externalKey) =>
                      act(`/orders/${o.id}/cancel`, {
                        externalKey,
                        lineId: l.id,
                        quantity: n(form, "quantity"),
                        expectedCanceled: l.canceled ?? 0,
                      })
                    }
                  />
                </details>
              )}
            </article>
          ))}
          {o.deliveries.map((d) => {
            const invoice = o.invoices.find((i) => i.deliveryId === d.id);
            const stockDelivery = d.lines.some(({ lineId }) =>
              o.lines.some(
                (line) => line.id === lineId && isPhysicalLine(line),
              ),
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
function OfferTextRevision({
  offer,
  save,
}: {
  offer: Offer;
  save: (body: unknown) => Promise<void>;
}) {
  const { locale } = useWorkspace();
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const fields = offer.snapshot.lines.flatMap((line, position) =>
    line.articleName
      ? [
          {
            name: `articleName-${position}`,
            label: `${position + 1}. ${L("Artikelbezeichnung im Beleg", "Item name on document")}`,
            value: line.articleName,
          },
          {
            name: `salesDescription-${position}`,
            label: `${position + 1}. ${L("Verkaufsbeschreibung", "Sales description")}`,
            type: "textarea",
            required: false,
            value: line.salesDescription ?? "",
          },
        ]
      : [],
  );
  if (!fields.length) return null;
  const title = L("Textentwurf bearbeiten", "Edit draft texts");
  return (
    <details>
      <summary>{title}</summary>
      <ActionForm
        title={title}
        submit={L("Neue Angebotsfassung speichern", "Save new offer revision")}
        fields={fields}
        onSubmit={(form) =>
          save({
            companyId: offer.companyId,
            externalKey: offer.externalKey,
            revision: offer.revision + 1,
            snapshot: {
              ...offer.snapshot,
              lines: offer.snapshot.lines.map((line, position) => {
                if (!line.articleName) return line;
                const description = t(form, `salesDescription-${position}`);
                return {
                  ...line,
                  articleName: t(form, `articleName-${position}`),
                  salesDescription:
                    !description && line.salesDescription == null
                      ? null
                      : description,
                };
              }),
            },
          })
        }
      />
    </details>
  );
}
function NewOffer({
  base,
  sales,
  context,
  save,
}: {
  base: string;
  sales: Sales;
  context: SalesContext | null;
  save: (body: unknown) => Promise<void>;
}) {
  const { locale } = useWorkspace();
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const [language, setLanguage] = useState<string>();
  const [source, setSource] = useState("");
  const [location, setLocation] = useState("");
  const [manualText, setManualText] = useState("");
  const [drafts, setDrafts] = useState<
    Record<string, { articleName?: string; salesDescription?: string }>
  >({});
  const contentLanguage =
    language ?? sales.contentLanguages?.defaultLanguage ?? "";
  const [kind, id] = source.split(":");
  const bundle =
    kind === "bundle" ? sales.setArticles?.find((row) => row.id === id) : null;
  const reference = id
    ? kind === "stock"
      ? { itemId: id }
      : { articleId: id }
    : null;
  const previewPath = id
    ? `${base}/offer-text?${new URLSearchParams({
        [kind === "stock" ? "itemId" : "articleId"]: id,
        ...(contentLanguage ? { contentLanguage } : {}),
      })}`
    : null;
  const preview = useResource<{
    articleName: string;
    description: string | null;
  }>(previewPath);
  const resolved = preview.path === previewPath ? preview.data : null;
  const draftKey = `${source}/${contentLanguage}`;
  const draft = drafts[draftKey] ?? {};
  const edit = (values: typeof draft) =>
    setDrafts((previous) => ({
      ...previous,
      [draftKey]: { ...previous[draftKey], ...values },
    }));
  return (
    <ActionForm
      title="offer"
      submit={L("Angebot speichern", "Save offer")}
      fields={[
        {
          name: "companyId",
          label: L("CRM-Kunde", "CRM customer"),
          options:
            context?.companies.map((c) => ({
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
          options: (context?.settings.currencies ?? ["EUR", "USD"]).map(
            (value) => ({ value, label: value }),
          ),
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
            context?.categories
              .filter((c) => c.kind === "income")
              .map((c) => ({ value: c.id, label: c.name })) ?? [],
        },
      ]}
      onSubmit={(f, requestKey) => {
        const description = t(f, "description").trim();
        if (bundle && !location)
          throw new Error(
            L(
              "Wähle einen Lagerort für das Handelsset.",
              "Choose a stock location for the bundle.",
            ),
          );
        if (reference && !resolved)
          throw new Error(
            L("Lade zuerst die Artikeltexte.", "Load the item texts first."),
          );
        if (!reference && !description)
          throw new Error(
            L(
              "Gib eine Leistungsbeschreibung ein.",
              "Enter a service description.",
            ),
          );
        return save({
          companyId: t(f, "companyId"),
          externalKey: requestKey,
          revision: 1,
          snapshot: {
            businessType: t(f, "businessType"),
            currency: t(f, "currency"),
            ...(contentLanguage ? { contentLanguage } : {}),
            recipient: {
              name: t(f, "name"),
              address: t(f, "address"),
              country: t(f, "country").toUpperCase(),
            },
            lines: [
              {
                ...(reference ?? {}),
                ...(bundle ? { setLocation: location } : {}),
                quantity: n(f, "quantity"),
                unitNet: t(f, "unitNet"),
                taxBasisPoints: Math.round(n(f, "tax") * 100),
                categoryId: t(f, "categoryId") || null,
                ...(resolved
                  ? {
                      articleName: draft.articleName ?? resolved.articleName,
                      salesDescription:
                        draft.salesDescription ?? resolved.description,
                    }
                  : { description }),
              },
            ],
          },
        });
      }}
    >
      {sales.contentLanguages && (
        <label>
          {L("Belegsprache", "Document language")}
          <select
            className="input"
            value={contentLanguage}
            onChange={(event) => setLanguage(event.currentTarget.value)}
          >
            {sales.contentLanguages.languages.map((value) => (
              <option key={value} value={value}>
                {languageName(value, locale)}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        {L("Artikel oder Leistung", "Item or service")}
        <select
          className="input"
          value={source}
          onChange={(event) => {
            setSource(event.currentTarget.value);
            setLocation("");
          }}
        >
          <option value="">
            {L("Freie Leistungsposition", "Manual service line")}
          </option>
          {sales.items.map((item) => (
            <option key={item.id} value={`stock:${item.id}`}>
              {item.sku} · {item.variant} · {item.location}
            </option>
          ))}
          {(sales.setArticles ?? []).map((article) => (
            <option key={article.id} value={`bundle:${article.id}`}>
              {article.sku} · {article.name} ({L("Handelsset", "Bundle")})
            </option>
          ))}
          {(sales.nonstockArticles ?? []).map((article) => (
            <option key={article.id} value={`article:${article.id}`}>
              {article.sku} · {article.name} ({L("ohne Bestand", "nonstock")})
            </option>
          ))}
        </select>
      </label>
      {bundle && (
        <label>
          {L("Lager für Handelsset", "Bundle location")}
          <select
            className="input"
            required
            value={location}
            onChange={(event) => setLocation(event.currentTarget.value)}
          >
            <option value="">{L("Lager wählen", "Choose a location")}</option>
            {bundle.locations.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
      )}
      {reference ? (
        resolved ? (
          <>
            <label>
              {L("Artikelbezeichnung im Beleg", "Item name on document")}
              <Input
                required
                maxLength={500}
                value={draft.articleName ?? resolved.articleName}
                onChange={(event) =>
                  edit({ articleName: event.currentTarget.value })
                }
              />
            </label>
            <label>
              {L("Leistung / Beschreibung", "Service / description")}
              <Textarea
                maxLength={contentLimits.salesDescription}
                value={draft.salesDescription ?? resolved.description ?? ""}
                onChange={(event) =>
                  edit({ salesDescription: event.currentTarget.value })
                }
              />
            </label>
          </>
        ) : preview.error && preview.errorPath === previewPath ? (
          <ResourceError error={preview.error} retry={preview.refresh} />
        ) : (
          <Loading />
        )
      ) : (
        <label>
          {L("Leistung / Beschreibung", "Service / description")}
          <Input
            required
            maxLength={500}
            name="description"
            value={manualText}
            onChange={(event) => setManualText(event.currentTarget.value)}
          />
        </label>
      )}
    </ActionForm>
  );
}
function SalesLineDescription({
  line,
  language,
}: {
  line: LineText;
  language?: string;
}) {
  if (!line.articleName || !line.salesDescription) return null;
  return (
    <p
      lang={language}
      style={{ whiteSpace: "pre-line", overflowWrap: "anywhere" }}
    >
      {line.salesDescription}
    </p>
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
      contentLanguage?: string;
      lines: Array<
        LineText & {
          lineId: string;
          categoryId: string | null;
        }
      >;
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
      <ul>
        {v.data.snapshot.lines.map((line) => (
          <li key={line.lineId} lang={v.data?.snapshot.contentLanguage}>
            {line.articleName ?? line.description}
            <SalesLineDescription
              line={line}
              language={v.data?.snapshot.contentLanguage}
            />
          </li>
        ))}
      </ul>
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
                    label: line.articleName ?? line.description,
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
