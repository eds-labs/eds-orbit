"use client";
import { CommerceLifecycleLink } from "@/platform/commerce/lifecycle-link";
import { useSearchParams } from "next/navigation";
import { z } from "zod";
import { ErpPageStar } from "@/platform/erp/workspace";
import { useEffect, useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Button, Empty, Loading } from "@/components/ui/primitives";
import { ApiError, post, useResource } from "@/lib/api";
import Link from "next/link";
import { useShell } from "@/platform/shell/shell-context";
import type { DeliveryShipmentProps } from "@/platform/shell/types";
import { DispatchShipmentBatches } from "./delivery-shipment-workflow";
import type { ShipmentOperationAssessment } from "../../../../../packages/schemas/src/shipment-article-logistics";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import { AppLink } from "@/platform/ui/app-link";
import {
  ActionForm,
  formText as t,
  formNumber as n,
  type ActionField,
} from "@/platform/ui/action-form";
import styles from "@/platform/ui/operations.module.css";
import settingsStyles from "./shipping-settings.module.css";
import { financePath } from "./api";
import { useFinanceAccess } from "./access";
import { PackagingCatalog } from "./packaging-catalog";
import { ShipmentPackaging } from "./shipment-packaging";
import { ShippingDashboard } from "./shipping-dashboard";
import { ShippingPriceProfiles } from "./shipping-price-profiles";
import { ShippingClasses } from "./shipping-classes";
import { ShippingSimulator } from "./shipping-simulator";
import { TariffSettings } from "./tariff-settings";
import { ShippingMaster } from "./shipping-master";
import {
  hasManagedMethod,
  ManagedShipmentDetails,
  PrepareManagedShipment,
} from "./managed-shipping";
import { shippingText } from "./shipping-text";
import { transportFields, transportFromForm } from "./shipping-transport";
import {
  ParcelLines,
  parcelLinesError,
  readParcelLines,
  useParcelLines,
} from "./parcel-lines";
import {
  ActualCost,
  ManualTrackingAction,
  type ActualShippingCost,
} from "./shipment-operational-facts";
import { LogisticsReturnsWorkspace } from "./returns-workspace";
import { ReturnRequestAction } from "./return-request";
import { ManualReturnLabel } from "./manual-return-label";
import { returnHref } from "./return-links";
import type { LogisticsReturnDetail } from "../../../../../packages/schemas/src/logistics-return";
import {
  isShippingSettingsView,
  shippingSettingsTargets,
  type ShippingSettingsView,
} from "../../../../../packages/module-contracts/src/erp-navigation";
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
  hasMethod?: boolean;
  actualCost?: ActualShippingCost | null;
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
  const { project, identity, locale } = useWorkspace();
  const {
    modules,
    features,
    dispatchWorkspace: DispatchWorkspace,
    deliveryShipmentWorkflow: DeliveryShipmentWorkflow,
  } = useShell();
  const access = modules.find(({ id }) => id === "logistics")?.access;
  const search = useSearchParams();
  const view = search.get("view");
  const scope = `${identity.user.id}:${project.workspaceId}:${project.id}:${access ?? ""}`;
  if (view === "dispatch") {
    if (features?.dispatchWorkspace === true && DispatchWorkspace) {
      if (features.shipmentWorkflow && DeliveryShipmentWorkflow) {
        return (
          <DispatchShipmentBatches key={scope} scope={scope}>
            <DispatchWorkspace prepareShipment={DeliveryShipmentWorkflow} />
          </DispatchShipmentBatches>
        );
      }
      return <DispatchWorkspace prepareShipment={DispatchShipmentPreparation} />;
    }
    return (
      <div className="support-page">
        <Alert>{locale === "de" ? "Die Versandabwicklung ist nicht verfügbar." : "The dispatch workspace is unavailable."}</Alert>
      </div>
    );
  }
  if (view === "dashboard") return <ShippingDashboard key={scope} />;
  if (view === "returns") return <LogisticsReturnsWorkspace />;
  if (isShippingSettingsView(view)) {
    return <ShippingSettingsWorkspace key={`${scope}:${view}`} view={view} />;
  }
  return (
    <ShipmentsWorkspace
      key={scope}
      view={view}
      shipmentId={z.uuid().safeParse(search.get("shipment")).data ?? null}
      dispatchReturn={features?.dispatchWorkspace ? search.get("dispatchReturn") : null}
    />
  );
}

function DispatchShipmentPreparation({
  deliveryId,
  reference,
  onChanged,
}: DeliveryShipmentProps) {
  const { project, locale } = useWorkspace();
  const { write } = useFinanceAccess();
  if (!write) return null;
  return (
    <PrepareManagedShipment
      key={deliveryId}
      base={financePath(project.id) + "/shipping"}
      deliveries={[{ id: deliveryId, externalKey: reference, lines: [] }]}
      initialDeliveryId={deliveryId}
      L={(de, en) => locale === "de" ? de : en}
      onChanged={onChanged}
    />
  );
}

function ShippingSettingsWorkspace({ view }: { view: ShippingSettingsView }) {
  const { project, locale } = useWorkspace();
  const { owner } = useFinanceAccess();
  const L = (de: string, en: string) => locale === "de" ? de : en;
  const base = financePath(project.id) + "/shipping";
  return (
    <div className={`support-page work-stack ${styles.root} ${settingsStyles.workspace}`}>
      <PageHead title={shippingSettingsTargets[view].label[locale]} description="">
        <ErpPageStar />
      </PageHead>
      {view === "prices" ? (
        owner ? <ShippingPriceProfiles base={base} L={L} /> :
          <Alert>{L("Versandkostenprofile sind für deine Rolle nicht verfügbar.", "Shipping cost profiles are unavailable to your role.")}</Alert>
      ) : view === "rules" ? (
        owner ? (
          <>
            <TariffSettings base={base} owner={owner} L={L} initiallyOpen initialTab="rules" />
            <ShippingSimulator base={base} L={L} />
          </>
        ) : (
          <Alert>{L("Versandregeln sind für deine Rolle nicht verfügbar.", "Shipping rules are unavailable to your role.")}</Alert>
        )
      ) : view === "classes" ? (
        <ShippingClasses path={base + "/classes"} owner={owner} L={L} />
      ) : view === "packaging" ? (
        <PackagingCatalog path={base + "/packaging"} projectId={project.id} owner={owner} L={L} initiallyOpen />
      ) : (
        <>
          <ShippingMaster base={base} owner={owner} L={L} initiallyOpen initialKind={view} />
        </>
      )}
    </div>
  );
}

function ShipmentsWorkspace({
  view,
  shipmentId,
  dispatchReturn,
}: {
  view: string | null;
  shipmentId: string | null;
  dispatchReturn?: string | null;
}) {
  const { project, locale, canEdit } = useWorkspace(),
    { owner, write } = useFinanceAccess(),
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
    data = useResource<Shipping>(
      base + "/shipping" + (shipmentId ? "?" + new URLSearchParams({ shipment: shipmentId }) : ""),
    );
  const [legacyOpen, setLegacyOpen] = useState(false);
  const legacySelection = useParcelLines(base + "/shipping", legacyOpen);
  const [createdReturn, setCreatedReturn] =
    useState<LogisticsReturnDetail | null>(null);
  const logisticsHref = shell.hrefOf("logistics");
  const prefix = logisticsHref + "?";
  const returnToDispatch = dispatchReturn?.startsWith(prefix) &&
    new URLSearchParams(dispatchReturn.slice(prefix.length)).get("view") === "dispatch"
    ? dispatchReturn
    : null;
  useEffect(() => {
    if (!data.loading && shipmentId)
      document.getElementById(`shipment-${shipmentId}`)?.focus();
  }, [data.loading, shipmentId]);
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
        {returnToDispatch && <Button asChild size="sm" variant="outline">
          <AppLink href={returnToDispatch}>{L("Zurück zur Versandabwicklung", "Back to dispatch workspace")}</AppLink>
        </Button>}
      </PageHead>
      <AppLink className="text-link" href={returnHref(logisticsHref)}>
        {L("Kundenretouren", "Customer returns")}
      </AppLink>
      {createdReturn && (
        <Alert kind="success">
          {L("Retoure wurde angemeldet.", "Return requested.")}{" "}
          <AppLink
            className="text-link"
            href={returnHref(logisticsHref, createdReturn.id)}
          >
            {L("Retoure öffnen", "Open return")} {createdReturn.reference}
          </AppLink>
        </Alert>
      )}
      {supplierDispatch && (
        <Link className="text-link" href={supplierDispatch}>
          {L("Lieferantenversand", "Supplier dispatch")}
        </Link>
      )}
      {write && d.deliveries.length > 0 && (
        <PrepareManagedShipment
          base={base + "/shipping"}
          deliveries={d.deliveries}
          onChanged={data.refresh}
          L={L}
        />
      )}
      {!d.carriers.length && (
        <Alert>
          {L(
            "Für die direkte Anbieterbuchung ist ein geprüfter Anbieterzugang erforderlich.",
            "Direct carrier booking requires a verified provider connection.",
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
        <details
          className="panel"
          onToggle={(event) => setLegacyOpen(event.currentTarget.open)}
        >
          <summary>{L("Paket vorbereiten", "Prepare parcel")}</summary>
          <ActionForm
            title="shipment"
            submit={L("Paket speichern", "Save parcel")}
            fields={[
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
              return act("/shipping", {
                externalKey: key,
                deliveryId: legacySelection.deliveryId,
                carrier: t(f, "carrier"),
                service: t(f, "service"),
                lines: readParcelLines(f, legacySelection, L),
                parcel: {
                  sender: address(f, "sender"),
                  recipient: address(f, "recipient"),
                  transport: transportFromForm(f),
                  weightGrams: n(f, "weightGrams"),
                  lengthMm: n(f, "lengthMm"),
                  widthMm: n(f, "widthMm"),
                  heightMm: n(f, "heightMm"),
                },
              }).catch((error: unknown) => {
                if (
                  error instanceof ApiError &&
                  error.code === "SHIPMENT_QUANTITY_EXCEEDED"
                )
                  legacySelection.resource.refresh();
                parcelLinesError(error, L);
              });
            }}
          >
            <ParcelLines
              deliveries={d.deliveries}
              selection={legacySelection}
              L={L}
            />
          </ActionForm>
        </details>
      )}
      {!d.shipments.length && (
        <Empty title={L("Noch keine Pakete.", "No parcels yet.")} />
      )}
      {d.shipments.map((p) => {
        const returnCase = p.originShipmentId
          ? d.returns.find((record) => record.shipmentId === p.id)
          : undefined;
        return (
          <article className="panel work-stack" key={p.id}>
            <h2 id={`shipment-${p.id}`} tabIndex={-1}>
              {p.bookingState === "supplier_dispatched"
                ? `${L("Lieferantensendung", "Supplier shipment")} · ${p.carrier}`
                : p.externalKey}
            </h2>
            <p>
              {shippingText(p.bookingState, de)} · {shippingText(p.status, de)}
            </p>
            {shipmentId === p.id && <CommerceLifecycleLink kind="shipment" recordId={p.id} />}
            {p.bookingState === "supplier_dispatched" && <p>{p.service}</p>}
            {(p.hasMethod || hasManagedMethod(p.bookingState)) && (
              <ManagedShipmentDetails
                path={`${base}/shipping/${p.id}`}
                write={write}
                onChanged={data.refresh}
                L={L}
              />
            )}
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
            {p.actualCost && <ActualCost cost={p.actualCost} L={L} />}
            {write &&
              p.trackingNumber &&
              p.bookingState === "managed_dispatched" &&
              p.status !== "delivered" && (
                <ManualTrackingAction
                  path={`${base}/shipping/${p.id}`}
                  trackingNumber={p.trackingNumber}
                  onChanged={data.refresh}
                  L={L}
                />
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
            {p.bookingState !== "supplier_dispatched" &&
              !p.bookingState.startsWith("pickup_") &&
              !p.originShipmentId && (
                <ShipmentPackaging
                  path={`${base}/shipping/${p.id}/packaging`}
                  catalogPath={base + "/shipping/packaging"}
                  projectId={project.id}
                  write={write}
                  owner={owner}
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
            {write &&
              !hasManagedMethod(p.bookingState) &&
              p.carrierReady &&
              p.bookingState !== "booked" && (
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
            {d.returns
              .filter((record) => record.originShipmentId === p.id)
              .map((record) => (
                <AppLink
                  key={record.id}
                  className="text-link [overflow-wrap:anywhere]"
                  href={returnHref(logisticsHref, record.id)}
                >
                  {L("Retoure", "Return")} {record.externalKey}
                </AppLink>
              ))}
            {write && returnCase && p.bookingState === "managed_pending" && (
              <ManualReturnLabel
                path={`${base}/returns/${returnCase.id}`}
                hasLabel={Boolean(p.labelFileId)}
                labelHref={`/api${base}/shipping/${p.id}/label`}
                onChanged={data.refresh}
                L={L}
              />
            )}
            {write &&
              ["booked", "managed_dispatched"].includes(p.bookingState) &&
              !p.originShipmentId && (
                <ReturnRequestAction
                  shipmentId={p.id}
                  reference={p.externalKey}
                  carriers={d.carriers}
                  manualOnly={p.bookingState === "managed_dispatched"}
                  onCreated={(record) => {
                    setCreatedReturn(record);
                    data.refresh();
                  }}
                />
              )}
          </article>
        );
      })}
    </div>
  );
}

type Localize = (de: string, en: string) => string;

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
  const review = useResource<ShipmentOperationAssessment>(open ? path : null);
  const assessment = review.data;
  const summary = assessment?.articleLogistics;
  const formatWeight = (weight: number | null) =>
    weight === null
      ? L("Unbekannt", "Unknown")
      : `${new Intl.NumberFormat(L("de", "en")).format(weight)} g`;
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
          {summary && (
            <dl>
              <dt>
                {L(
                  "Nettogewicht laut Artikelstamm",
                  "Net weight from article profiles",
                )}
              </dt>
              <dd>{formatWeight(summary.netWeightGrams)}</dd>
              <dt>
                {L(
                  "Versandgewicht laut Artikelstamm",
                  "Shipping weight from article profiles",
                )}
              </dt>
              <dd>{formatWeight(summary.shippingWeightGrams)}</dd>
            </dl>
          )}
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
                const shippingClassIssue =
                  issue.code === "SHIPMENT_CLASS_UNAVAILABLE" ||
                  issue.code === "SHIPMENT_CLASS_CAPABILITY_REQUIRED";
                const recall = issue.code.includes("RECALL");
                const country = issue.code.includes("COUNTRY");
                const pane = recall
                  ? "recalls"
                  : country
                    ? "restrictions"
                    : "transport";
                const link = articleHref
                  ? `${articleHref}/${encodeURIComponent(issue.articleId)}${shippingClassIssue ? "" : `?safetyPane=${pane}${recall && issue.sourceId ? "&recall=" + encodeURIComponent(issue.sourceId) : ""}`}`
                  : undefined;
                return (
                  <li key={index}>
                    {issue.code === "SHIPMENT_CLASS_UNAVAILABLE"
                      ? L(
                          "Die zugewiesene Versandklasse ist nicht verfügbar.",
                          "The assigned shipping class is unavailable.",
                        )
                      : issue.code === "SHIPMENT_CLASS_CAPABILITY_REQUIRED"
                        ? L(
                            "Für diese Versandklasse fehlt eine passende Freigabe des Versanddienstes.",
                            "The shipping service has no verified capability for this shipping class.",
                          )
                        : recall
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
