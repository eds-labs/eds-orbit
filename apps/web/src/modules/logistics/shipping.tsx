"use client";
import { useSearchParams } from "next/navigation";
import { ErpPageStar } from "@/platform/erp/workspace";
import { useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Button, Empty, Loading } from "@/components/ui/primitives";
import { ApiError, post, useResource } from "@/lib/api";
import Link from "next/link";
import { useShell } from "@/platform/shell/shell-context";
import type { ProductOperationAssessment } from "../../../../../packages/schemas/src/inventory-regulatory";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import {
  ActionForm,
  formText as t,
  formNumber as n,
  type ActionField,
} from "@/platform/ui/action-form";
import styles from "@/platform/ui/operations.module.css";
import { financePath } from "./api";
import { useFinanceAccess } from "./access";
import { shippingText } from "./shipping-text";
type Shipment = {
  id: string;
  externalKey: string;
  originShipmentId: string | null;
  bookingState: string;
  status: string;
  trackingNumber: string | null;
  carrier: string;
  service: string;
  labelFileId: string | null;
  carrierReady: boolean;
  costMinor: number | null;
  currency: string | null;
};
type Shipping = {
  carriers: Array<{ id: string; name: string }>;
  shipments: Shipment[];
  returns: Array<{
    id: string;
    externalKey: string;
    originShipmentId: string;
    shipmentId: string;
    state: string;
  }>;
  deliveries: Array<{
    id: string;
    externalKey: string;
    lines: Array<{ lineId: string; quantity: number }>;
    setPicking?: BundlePick[];
  }>;
  pendingBundlePicks?: Array<BundlePick & { orderKey: string; name: string }>;
};
type BundlePick = {
  lineId: string;
  version: number;
  location: string;
  quantity: number;
  components: Array<{
    sku: string;
    name: string;
    baseUnitCode: string;
    quantity: number;
  }>;
};
export function ShippingView() {
  const view = useSearchParams()?.get("view");
  const { project, locale, canEdit } = useWorkspace(),
    { write } = useFinanceAccess(),
    shell = useShell(),
    inventory = shell.modules.find(({ id }) => id === "inventory"),
    inventoryHref =
      inventory?.enabled &&
      (inventory.access
        ? ["owner", "editor"].includes(inventory.access)
        : canEdit)
        ? shell.hrefOf("inventory-article")
        : undefined,
    de = locale === "de",
    L = (a: string, b: string) => (de ? a : b);
  const supplierDispatch = shell.modules.find(({ id }) => id === "logistics")
    ?.enabled
    ? shell.hrefOf("logistics-direct-fulfillment")
    : null;
  const base = financePath(project.id),
    data = useResource<Shipping>(base + "/shipping");
  const act = async (path: string, body: unknown = {}) => {
    try {
      await post(base + path, body);
      data.refresh();
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.code === "PRODUCT_OPERATION_BLOCKED")
          throw new Error(
            L(
              "Eine aktuelle Länder- oder Rückrufregel sperrt die Sendung.",
              "A current country rule or recall blocks the shipment.",
            ),
          );
        if (error.code === "PRODUCT_OPERATION_INCOMPLETE")
          throw new Error(
            L(
              "Versanddaten oder Transportnachweise sind unvollständig.",
              "Shipment information or transport evidence is incomplete.",
            ),
          );
        if (error.code === "SHIPMENT_DESTINATION_MISMATCH")
          throw new Error(
            L(
              "Das Empfängerland passt nicht zum dokumentierten Lieferziel.",
              "The recipient country differs from the recorded delivery destination.",
            ),
          );
      }
      throw error;
    }
  };
  if (data.loading) return <Loading />;
  if (data.error)
    return <ResourceError error={data.error} retry={data.refresh} />;
  if (!data.data) return null;
  const d = data.data;
  const addressFields = (prefix: string, label: string): ActionField[] => [
    { name: prefix + "name", label: label + " · " + L("Name", "Name") },
    { name: prefix + "street", label: label + " · " + L("Straße", "Street") },
    {
      name: prefix + "postalCode",
      label: label + " · " + L("Postleitzahl", "Postal code"),
    },
    { name: prefix + "city", label: label + " · " + L("Ort", "City") },
    {
      name: prefix + "country",
      label: label + " · " + L("Ländercode", "Country code"),
    },
  ];
  const address = (f: FormData, prefix: string) =>
    Object.fromEntries(
      ["name", "street", "postalCode", "city", "country"].map((k) => [
        k,
        t(f, prefix + k),
      ]),
    );
  const customerReturns = (
    <>
      {d.returns.map((r) => (
        <article className="panel work-stack" key={r.id}>
          <h2>
            {L("Retoure", "Return")}: {r.externalKey}
          </h2>
          <p>{shippingText(r.state, de)}</p>
          {write && r.state !== "received" && (
            <ActionForm
              title={`receive-${r.externalKey}`}
              submit={L("Wareneingang buchen", "Record receipt")}
              fields={[
                {
                  name: "confirmed",
                  label: L(
                    "Die Ware ist tatsächlich eingegangen.",
                    "The goods have physically arrived.",
                  ),
                  type: "checkbox",
                },
              ]}
              onSubmit={() => act(`/returns/${r.id}/receive`)}
            />
          )}
        </article>
      ))}
    </>
  );
  if (view === "returns")
    return (
      <div className={`support-page ${styles.root}`}>
        <PageHead title={L("Kundenretouren", "Customer returns")} description="">
          <ErpPageStar />
        </PageHead>
        {d.returns.length ? customerReturns : (
          <Empty title={L("Keine Kundenretouren", "No customer returns")} />
        )}
      </div>
    );
  return (
    <div className={`support-page ${styles.root}`}>
      <PageHead
        title={
          view === "shipments"
            ? L("Sendungen", "Shipments")
            : L("Versand und Retouren", "Shipping and returns")
        }
        description={L(
          "Pakete, Etiketten und Sendungsverlauf je Lieferung.",
          "Parcels, labels and tracking for each delivery.",
        )}
      >
        <ErpPageStar />
      </PageHead>
      {supplierDispatch && (
        <Link className="text-link" href={supplierDispatch}>
          {L("Lieferantenversand", "Supplier dispatch")}
        </Link>
      )}
      {!d.carriers.length && (
        <Alert>
          {L(
            "Es ist noch kein Versanddienstleister eingerichtet. Vor der ersten Buchung ist ein geprüfter Anbieterzugang erforderlich.",
            "No shipping carrier is configured. A verified provider connection is required before the first booking.",
          )}
        </Alert>
      )}
      {d.pendingBundlePicks?.map((set) => (
        <details className="panel" key={set.lineId}>
          <summary>
            {L("Kommissionierung", "Picking")} · {set.orderKey} · {set.quantity}{" "}
            × {set.name}
          </summary>
          <BundlePickDetails set={set} de={de} />
        </details>
      ))}
      {d.deliveries.map((delivery) =>
        delivery.setPicking?.length ? (
          <details className="panel" key={delivery.id}>
            <summary>
              {L("Setkomponenten", "Bundle components")} ·{" "}
              {delivery.externalKey}
            </summary>
            {delivery.setPicking.map((set) => (
              <BundlePickDetails key={set.lineId} set={set} de={de} />
            ))}
          </details>
        ) : null,
      )}
      {write && d.carriers.length > 0 && d.deliveries.length > 0 && (
        <details className="panel">
          <summary>{L("Paket vorbereiten", "Prepare parcel")}</summary>
          <ActionForm
            title="shipment"
            submit={L("Paket speichern", "Save parcel")}
            fields={[
              {
                name: "deliveryId",
                label: L("Lieferung", "Delivery"),
                options: d.deliveries.map((o) => ({
                  value: o.id,
                  label: o.externalKey,
                })),
              },
              {
                name: "carrier",
                label: L("Versanddienstleister", "Carrier"),
                options: d.carriers.map((o) => ({
                  value: o.id,
                  label: o.name,
                })),
              },
              {
                name: "service",
                label: L("Versandprodukt", "Shipping service"),
              },
              ...addressFields("sender", L("Absender", "Sender")),
              ...addressFields("recipient", L("Empfänger", "Recipient")),
              ...transportFields(L),
              {
                name: "weightGrams",
                label: L("Gewicht (g)", "Weight (g)"),
                type: "number",
                min: 1,
                max: 70000,
              },
              ...["lengthMm", "widthMm", "heightMm"].map((name, i) => ({
                name,
                label: [
                  L("Länge (mm)", "Length (mm)"),
                  L("Breite (mm)", "Width (mm)"),
                  L("Höhe (mm)", "Height (mm)"),
                ][i]!,
                type: "number",
                min: 1,
                max: 3000,
              })),
            ]}
            onSubmit={(f, key) => {
              const delivery = d.deliveries.find(
                (o) => o.id === t(f, "deliveryId"),
              )!;
              return act("/shipping", {
                externalKey: key,
                deliveryId: delivery.id,
                carrier: t(f, "carrier"),
                service: t(f, "service"),
                lines: delivery.lines,
                parcel: {
                  sender: address(f, "sender"),
                  recipient: address(f, "recipient"),
                  transport: transportFromForm(f),
                  weightGrams: n(f, "weightGrams"),
                  lengthMm: n(f, "lengthMm"),
                  widthMm: n(f, "widthMm"),
                  heightMm: n(f, "heightMm"),
                },
              });
            }}
          >
            <p className="muted">
              {L(
                "Dieses Paket enthält alle Positionen der ausgewählten Lieferung.",
                "This parcel contains all positions of the selected delivery.",
              )}
            </p>
          </ActionForm>
        </details>
      )}
      {!d.shipments.length && (
        <Empty title={L("Noch keine Pakete.", "No parcels yet.")} />
      )}
      {d.shipments.map((p) => (
        <article className="panel work-stack" key={p.id}>
          <h2>
            {p.bookingState === "supplier_dispatched"
              ? `${L("Lieferantensendung", "Supplier shipment")} · ${p.carrier}`
              : p.externalKey}
          </h2>
          <p>
            {shippingText(p.bookingState, de)} · {shippingText(p.status, de)}
          </p>
          {p.bookingState === "supplier_dispatched" && <p>{p.service}</p>}
          {p.originShipmentId && (
            <p>
              {L("Retoure zu", "Return for")}:{" "}
              {d.shipments.find((o) => o.id === p.originShipmentId)
                ?.externalKey ?? p.originShipmentId}
            </p>
          )}
          {p.trackingNumber && (
            <p>
              {L("Sendungsnummer", "Tracking number")}: {p.trackingNumber}
            </p>
          )}
          {p.costMinor !== null && (
            <p>
              {L("Versandkosten", "Shipping cost")}:{" "}
              {(p.costMinor / 100).toFixed(2)} {p.currency}
            </p>
          )}
          {p.bookingState !== "supplier_dispatched" && (
            <ShipmentOperationPreview
              path={`${base}/shipping/${p.id}/operation`}
              articleHref={inventoryHref}
              labelAwaitingDispatch={Boolean(
                p.labelFileId && p.status === "label_created",
              )}
              L={L}
            />
          )}
          {p.labelFileId && (
            <a
              className="text-link"
              href={`/api${base}/shipping/${p.id}/label`}
            >
              {L("Etikett herunterladen", "Download label")}
            </a>
          )}
          {write && p.carrierReady && p.bookingState !== "booked" && (
            <ActionForm
              title={`book-${p.externalKey}`}
              fields={[]}
              submit={L(
                "Buchung prüfen und fortsetzen",
                "Check and resume booking",
              )}
              onSubmit={() => act(`/shipping/${p.id}/book`)}
            />
          )}
          {write && p.carrierReady && p.bookingState === "booked" && (
            <ActionForm
              title={`track-${p.externalKey}`}
              fields={[]}
              submit={L("Tracking aktualisieren", "Refresh tracking")}
              onSubmit={() => act(`/shipping/${p.id}/tracking`)}
            />
          )}
          {write &&
            p.bookingState === "booked" &&
            !p.originShipmentId &&
            !d.returns.some((r) => r.originShipmentId === p.id) && (
              <details>
                <summary>{L("Retoure anlegen", "Create return")}</summary>
                <ActionForm
                  title={`return-${p.externalKey}`}
                  submit={L("Retoure speichern", "Save return")}
                  fields={[
                    {
                      name: "reason",
                      label: L(
                        "Interner Retourengrund",
                        "Internal return reason",
                      ),
                    },
                    {
                      name: "customerMessage",
                      label: L("Nachricht für den Kunden", "Customer message"),
                    },
                    ...transportFields(L),
                    {
                      name: "returnCarrier",
                      required: false,
                      label: L(
                        "Rücktransport · Dienstleister",
                        "Return transport · Carrier",
                      ),
                      options: [
                        {
                          value: "",
                          label: L("Noch offen", "Not yet specified"),
                        },
                        ...d.carriers.map((carrier) => ({
                          value: carrier.id,
                          label: carrier.name,
                        })),
                      ],
                    },
                    {
                      name: "returnService",
                      required: false,
                      label: L(
                        "Rücktransport · Service",
                        "Return transport · Service",
                      ),
                    },
                    {
                      name: "returnWeight",
                      type: "number",
                      min: 1,
                      required: false,
                      label: L(
                        "Rückpaketmasse in g",
                        "Return parcel weight in g",
                      ),
                    },
                    {
                      name: "returnLength",
                      type: "number",
                      min: 1,
                      required: false,
                      label: L(
                        "Rückpaketlänge in mm",
                        "Return parcel length in mm",
                      ),
                    },
                    {
                      name: "returnWidth",
                      type: "number",
                      min: 1,
                      required: false,
                      label: L(
                        "Rückpaketbreite in mm",
                        "Return parcel width in mm",
                      ),
                    },
                    {
                      name: "returnHeight",
                      type: "number",
                      min: 1,
                      required: false,
                      label: L(
                        "Rückpakethöhe in mm",
                        "Return parcel height in mm",
                      ),
                    },
                  ]}
                  onSubmit={(f, key) => {
                    const transport = transportFromForm(f);
                    return act(`/shipping/${p.id}/returns`, {
                      externalKey: key,
                      reason: t(f, "reason"),
                      customerMessage: t(f, "customerMessage"),
                      ...(transport
                        ? {
                            returnTransport: {
                              ...transport,
                              carrier: t(f, "returnCarrier"),
                              service: t(f, "returnService"),
                              weightGrams: n(f, "returnWeight"),
                              lengthMm: n(f, "returnLength"),
                              widthMm: n(f, "returnWidth"),
                              heightMm: n(f, "returnHeight"),
                            },
                          }
                        : {}),
                    });
                  }}
                />
              </details>
            )}
        </article>
      ))}
      {view !== "shipments" && customerReturns}
    </div>
  );
}

type Localize = (de: string, en: string) => string;

function transportFields(L: Localize): ActionField[] {
  return [
    {
      name: "transportMode",
      required: false,
      label: L("Verkehrsträger", "Transport mode"),
      options: [
        { value: "", label: L("Noch offen", "Not yet specified") },
        { value: "road", label: L("Straße", "Road") },
        { value: "rail", label: L("Schiene", "Rail") },
        { value: "air", label: L("Luft", "Air") },
        { value: "sea", label: L("See", "Sea") },
        {
          value: "inland_waterway",
          label: L("Binnenwasserstraße", "Inland waterways"),
        },
      ],
    },
    {
      name: "transportPackaging",
      required: false,
      label: L("Verpackung", "Packaging"),
    },
    {
      name: "transportCondition",
      required: false,
      label: L("Zustand", "Condition"),
      options: [
        { value: "", label: L("Noch offen", "Not yet specified") },
        { value: "normal", label: L("Unbeschädigt", "Undamaged") },
        { value: "damaged", label: L("Beschädigt", "Damaged") },
        { value: "defective", label: L("Defekt", "Defective") },
      ],
    },
  ];
}

function transportFromForm(form: FormData) {
  const mode = t(form, "transportMode");
  const packaging = t(form, "transportPackaging");
  const condition = t(form, "transportCondition");
  return mode || packaging || condition
    ? { mode, packaging, condition }
    : undefined;
}

function ShipmentOperationPreview({
  path,
  L,
  articleHref,
  labelAwaitingDispatch,
}: {
  path: string;
  L: Localize;
  articleHref?: string;
  labelAwaitingDispatch: boolean;
}) {
  const [open, setOpen] = useState(false);
  const review = useResource<ProductOperationAssessment>(open ? path : null);
  const assessment = review.data;
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        {L("Sendungsprüfung und Sperren", "Shipment assessment and holds")}
      </summary>
      {review.loading && <Loading />}
      {review.error && (
        <Alert kind="error">
          {L(
            "Die Sendungsprüfung konnte nicht geladen werden.",
            "The shipment assessment could not be loaded.",
          )}
        </Alert>
      )}
      {assessment && (
        <div className="work-stack">
          <p>
            {assessment.decision === "blocked"
              ? L("Gesperrt", "Blocked")
              : assessment.decision === "incomplete"
                ? L("Offene Angaben", "Missing information")
                : assessment.configured
                  ? L(
                      "Nach den ausgewerteten Regeln zulässig",
                      "Allowed under the evaluated rules",
                    )
                  : L(
                      "Keine einschlägige Regel konfiguriert",
                      "No applicable rule configured",
                    )}
            {" · "}
            {assessment.destinationCountry ??
              L("Zielland offen", "Missing destination country")}
          </p>
          {labelAwaitingDispatch && assessment.decision !== "allowed" && (
            <Alert kind="error">
              {L(
                "Übergabe gesperrt. Kläre die vorhandene Etikettbuchung mit dem Versanddienstleister.",
                "Handoff is blocked. Resolve the existing label booking with the carrier.",
              )}
            </Alert>
          )}
          {assessment.issues.length > 0 && (
            <ul>
              {assessment.issues.map((issue, index) => {
                const recall = issue.code.includes("RECALL");
                const country = issue.code.includes("COUNTRY");
                const pane = recall
                  ? "recalls"
                  : country
                    ? "restrictions"
                    : "transport";
                const link = articleHref
                  ? `${articleHref}/${encodeURIComponent(issue.articleId)}?safetyPane=${pane}${recall && issue.sourceId ? "&recall=" + encodeURIComponent(issue.sourceId) : ""}`
                  : undefined;
                return (
                  <li key={index}>
                    {recall
                      ? L("Aktive Rückrufsperre.", "Active recall hold.")
                      : country
                        ? L(
                            "Bestimmungsland prüfen.",
                            "Review destination country.",
                          )
                        : L(
                            "Transportangaben oder Nachweise prüfen.",
                            "Review transport details or evidence.",
                          )}
                    {link && (
                      <>
                        {" "}
                        ·{" "}
                        <Link href={link}>
                          {L(
                            "Betroffenen Artikel öffnen",
                            "Open affected article",
                          )}
                        </Link>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </details>
  );
}

function BundlePickDetails({ set, de }: { set: BundlePick; de: boolean }) {
  return (
    <div>
      <p>
        {de ? "Stücklistenversion" : "Bill-of-materials version"} {set.version}{" "}
        · {set.location}
      </p>
      <ul>
        {set.components.map((component) => (
          <li key={component.sku}>
            {component.sku} · {component.name} · {component.quantity}{" "}
            {component.baseUnitCode}
          </li>
        ))}
      </ul>
    </div>
  );
}
