"use client";

import { useState } from "react";
import type { z } from "zod";
import { Alert } from "@/components/ui/primitives";
import { post, useResource } from "@/lib/api";
import {
  ActionForm,
  formText,
  type ActionField,
} from "@/platform/ui/action-form";
import type {
  ShippingProfileQuote,
  ShippingSimulatorInput,
  shippingSimulatorResult,
} from "../../../../../packages/schemas/src/logistics-shipping-profiles";

type Simulation = z.infer<typeof shippingSimulatorResult>;
type Localize = (de: string, en: string) => string;
type Ref = { id: string; name: string; active?: boolean };
type List<T = Ref> = { items: T[] };

function optional(data: FormData, key: string) {
  return formText(data, key).trim() || null;
}

function readInput(data: FormData): ShippingSimulatorInput {
  const text = (key: string) => optional(data, key);
  const number = (key: string) => (text(key) ? Number(text(key)) : null);
  const amount = (key: string) => text(key)?.replace(",", ".") ?? null;
  const currency = text("currency")!;
  const unitCode = text("unitCode");
  const amountInUnits = amount("quantity");
  const count = number("packages");
  const net = amount("net");
  const gross = amount("gross");
  const group = text("groupId");
  const shippingClass = text("classId");
  return {
    at: new Date(text("date")!).toISOString(),
    taxDraftId: text("taxDraftId") ?? undefined,
    methodId: text("methodId"),
    preferredMethodId: text("preferredMethodId"),
    channelId: text("channelId"),
    context: {
      currency,
      country: text("country")?.toUpperCase() ?? null,
      postalCode: text("postalCode"),
      customerId: text("customerId"),
      customerGroupIds: group ? [group] : null,
      shippingClassIds: shippingClass ? [shippingClass] : null,
      hazardous: text("hazard") === null ? null : text("hazard") === "yes",
      lengthMm: number("length"),
      widthMm: number("width"),
      heightMm: number("height"),
      weightGrams: number("weight"),
      orderValue: net || gross ? { net, gross, currency } : null,
      articleCount: number("articles"),
      quantity:
        unitCode && amountInUnits && Number.isSafeInteger(Number(amountInUnits))
          ? { unitCode, amount: Number(amountInUnits) }
          : null,
      units:
        unitCode && amountInUnits
          ? [{ unitCode, quantity: amountInUnits }]
          : null,
      packages: count
        ? {
            count,
            status:
              text("packageStatus") === "confirmed" ? "confirmed" : "estimated",
          }
        : null,
    },
  };
}

function QuoteDetails({
  quote,
  L,
}: {
  quote: ShippingProfileQuote;
  L: Localize;
}) {
  const status = {
    priced: L("Berechnet", "Calculated"),
    incomplete: L("Angaben fehlen", "Missing information"),
    excluded: L("Versand ausgeschlossen", "Shipping excluded"),
    conflict: L("Regelkonflikt", "Rule conflict"),
    unavailable: L("Kein passender Tarif", "No applicable rate"),
  }[quote.status];
  const components: Record<string, string> = {
    base: L("Grundpreis", "Base price"),
    free: L("Kostenlos", "Free"),
    per_article: L("Je Artikel", "Per article"),
    per_unit: L("Je Einheit", "Per unit"),
    per_package: L("Je Paket", "Per parcel"),
    free_threshold: L("Versandkostenfreigrenze", "Free-shipping threshold"),
    surcharge: L("Zuschlag", "Surcharge"),
    discount: L("Rabatt", "Discount"),
    discount_percent: L("Prozentualer Rabatt", "Percentage discount"),
  };
  return (
    <div className="work-stack">
      <p>
        {status}
        {quote.total !== null &&
          ` · ${quote.total} ${quote.currency} · ${quote.basis === "net" ? L("netto", "net") : L("brutto", "gross")}`}
      </p>
      {quote.version !== null && (
        <p>
          {L("Tarifrevision", "Tariff revision")} {quote.version}
        </p>
      )}
      {quote.requiresPackageConfirmation && (
        <Alert>
          {L(
            "Die Paketanzahl ist geschätzt. Bestätige sie vor einer Preisvereinbarung.",
            "The parcel count is estimated. Confirm it before agreeing the price.",
          )}
        </Alert>
      )}
      {quote.parts.length > 0 && (
        <ul>
          {quote.parts.map((part) => (
            <li key={part.revisionId ?? part.kind}>
              {components[part.kind] ?? part.kind}
              {part.name ? ` · ${part.name}` : ""} · {part.amount}{" "}
              {quote.currency}
            </li>
          ))}
        </ul>
      )}
      {quote.issues.length > 0 && (
        <ul>
          {quote.issues.map((issue) => (
            <li key={issue}>{issue}</li>
          ))}
        </ul>
      )}
      {quote.conflictingRevisionIds.length > 0 && (
        <ul>
          {quote.conflictingRevisionIds.map((id) => (
            <li key={id}>{id}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ShippingSimulator({ base, L }: { base: string; L: Localize }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<Simulation | null>(null);
  const root = base.replace(/\/finance\/shipping$/u, "");
  const profiles = useResource<{ currencies: string[] }>(
    open ? base + "/tariffs/profiles" : null,
  );
  const methods = useResource<List>(open ? base + "/master/methods" : null);
  const groups = useResource<List>(
    open ? root + "/sales/customer-groups" : null,
  );
  const customers = useResource<List>(
    open ? root + "/sales/customers?pageSize=100&active=true" : null,
  );
  const classes = useResource<List>(open ? base + "/classes" : null);
  const drafts = useResource<
    List<{ id: string; orderNumber: string; customerName: string | null }>
  >(
    open ? root + "/finance/sales/orders?orderStatus=draft&pageSize=100" : null,
  );
  const channels = useResource<List>(
    open ? base + "/tariffs/rules/channels" : null,
  );
  function options(refs: Ref[] = []) {
    return [
      { value: "", label: L("Keine Auswahl", "No selection") },
      ...refs
        .filter(({ active }) => active !== false)
        .map(({ id, name }) => ({ value: id, label: name })),
    ];
  }
  const fields: ActionField[] = [
    ...(drafts.data?.items.length
      ? [
          {
            name: "taxDraftId",
            label: L(
              "Auftragsentwurf für die Steuervorschau",
              "Order draft for the tax preview",
            ),
            required: false,
            options: options(
              drafts.data.items.map(({ id, orderNumber, customerName }) => ({
                id,
                name: [orderNumber, customerName].filter(Boolean).join(" · "),
              })),
            ),
          },
        ]
      : []),
    {
      name: "methodId",
      label: L("Versandart", "Shipping method"),
      required: false,
      options: options(methods.data?.items),
    },
    {
      name: "preferredMethodId",
      label: L("Bevorzugte Versandart", "Preferred method"),
      required: false,
      options: options(methods.data?.items),
    },
    {
      name: "customerId",
      label: L("Kunde", "Customer"),
      required: false,
      options: options(customers.data?.items),
    },
    {
      name: "groupId",
      label: L("Kundengruppe", "Customer group"),
      required: false,
      options: options(groups.data?.items),
    },
    {
      name: "channelId",
      label: L("Verkaufskanal", "Sales channel"),
      required: false,
      options: options(channels.data?.items),
    },
    {
      name: "classId",
      label: L("Versandklasse", "Shipping class"),
      required: false,
      options: options(classes.data?.items),
    },
    {
      name: "country",
      label: L("Land (ISO-Code)", "Country (ISO code)"),
      value: "DE",
    },
    {
      name: "postalCode",
      label: L("Postleitzahl", "Postal code"),
      required: false,
    },
    {
      name: "date",
      label: L("Bewertungsdatum", "Valuation date"),
      type: "date",
      value: new Date().toISOString().slice(0, 10),
    },
    {
      name: "currency",
      label: L("Währung", "Currency"),
      options: (profiles.data?.currencies ?? []).map((currency) => ({
        value: currency,
        label: currency,
      })),
    },
    {
      name: "net",
      label: L("Warenwert netto", "Net goods value"),
      type: "number",
      min: 0,
      step: "any",
      required: false,
    },
    {
      name: "gross",
      label: L("Warenwert brutto", "Gross goods value"),
      type: "number",
      min: 0,
      step: "any",
      required: false,
    },
    {
      name: "weight",
      label: L("Gewicht (g)", "Weight (g)"),
      type: "number",
      min: 1,
      required: false,
    },
    {
      name: "length",
      label: L("Länge (mm)", "Length (mm)"),
      type: "number",
      min: 1,
      required: false,
    },
    {
      name: "width",
      label: L("Breite (mm)", "Width (mm)"),
      type: "number",
      min: 1,
      required: false,
    },
    {
      name: "height",
      label: L("Höhe (mm)", "Height (mm)"),
      type: "number",
      min: 1,
      required: false,
    },
    {
      name: "articles",
      label: L("Unterschiedliche Artikel", "Distinct articles"),
      type: "number",
      min: 1,
      required: false,
    },
    {
      name: "quantity",
      label: L("Menge", "Quantity"),
      type: "number",
      min: 0,
      step: "any",
      required: false,
    },
    {
      name: "unitCode",
      label: L("Einheit", "Unit"),
      value: "piece",
      required: false,
    },
    {
      name: "packages",
      label: L("Pakete", "Parcels"),
      type: "number",
      min: 1,
      max: 500,
      required: false,
    },
    {
      name: "packageStatus",
      label: L("Paketanzahl", "Parcel count"),
      options: [
        { value: "estimated", label: L("Geschätzt", "Estimated") },
        { value: "confirmed", label: L("Bestätigt", "Confirmed") },
      ],
    },
    {
      name: "hazard",
      label: L("Gefahrgut", "Dangerous goods"),
      required: false,
      options: [
        { value: "", label: L("Unbekannt", "Unknown") },
        { value: "no", label: L("Nein", "No") },
        { value: "yes", label: L("Ja", "Yes") },
      ],
    },
  ];
  return (
    <details
      className="panel work-stack"
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
        if (!event.currentTarget.open) setResult(null);
      }}
    >
      <summary>
        {L("Versandkosten-Simulator", "Shipping cost simulator")}
      </summary>
      {open && (
        <>
          {profiles.error && (
            <Alert kind="error">
              {L(
                "Währungen konnten nicht geladen werden.",
                "Could not load currencies.",
              )}
            </Alert>
          )}
          <ActionForm
            title={L("Versandkosten simulieren", "Simulate shipping costs")}
            fields={fields}
            submit={L("Berechnen", "Calculate")}
            submitDisabled={!profiles.data?.currencies.length}
            onSubmit={async (data) => {
              setResult(null);
              setResult(
                await post<Simulation>(
                  base + "/tariffs/simulate",
                  readInput(data),
                ),
              );
            }}
          />
          {result && (
            <section
              aria-label={L("Berechnungsergebnis", "Calculation result")}
              aria-live="polite"
            >
              {!result.options.length && (
                <p>
                  {L(
                    "Keine verfügbare Versandart.",
                    "No available shipping method.",
                  )}
                </p>
              )}
              {result.options.map((option) => (
                <article key={option.methodId} className="work-stack">
                  <h3>{option.name}</h3>
                  {result.recommended.cheapest === option.methodId && (
                    <p>
                      {L("Günstigster Kundenpreis", "Lowest customer price")}
                    </p>
                  )}
                  {result.recommended.lowestInternalCost ===
                    option.methodId && (
                    <p>
                      {L("Geringste interne Kosten", "Lowest internal cost")}
                    </p>
                  )}
                  {result.recommended.fastest === option.methodId && (
                    <p>
                      {L(
                        "Kürzeste bekannte Lieferzeit",
                        "Fastest known delivery",
                      )}
                    </p>
                  )}
                  {result.recommended.preferred === option.methodId && (
                    <p>
                      {L("Bevorzugte Versandart", "Preferred shipping method")}
                    </p>
                  )}
                  <h4>{L("Kundenpreis", "Customer price")}</h4>
                  <QuoteDetails quote={option.customer} L={L} />
                  {option.freightTax && (
                    <section aria-label={L("Versandsteuer", "Freight tax")}>
                      <h4>{L("Versandsteuer", "Freight tax")}</h4>
                      {option.freightTax.status === "review" ? (
                        <Alert>
                          {L(
                            "Die Versandsteuer muss geprüft werden.",
                            "Freight tax requires review.",
                          )}
                        </Alert>
                      ) : (
                        <ul>
                          {option.freightTax.groups.map((group) => (
                            <li key={group.key}>
                              {group.basisPoints / 100} % · {L("Netto", "Net")}{" "}
                              {group.net} · {L("Steuer", "Tax")} {group.tax}
                              {" · "}
                              {L("Brutto", "Gross")} {group.gross}{" "}
                              {option.freightTax!.price.currency}
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>
                  )}
                  {option.internal && (
                    <>
                      <h4>{L("Interne Kalkulation", "Internal estimate")}</h4>
                      <QuoteDetails quote={option.internal} L={L} />
                    </>
                  )}
                </article>
              ))}
            </section>
          )}
        </>
      )}
    </details>
  );
}
