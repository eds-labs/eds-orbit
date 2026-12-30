"use client";

import { ShipmentCommerceDecision } from "./shipment-commerce-decision";

import { useShippingCurrencies } from "./shipping-currencies";
import { useFinanceAccess } from "./access";

import { useState } from "react";
import { Alert, Button, Loading } from "@/components/ui/primitives";
import { api, ApiError, post, useResource } from "@/lib/api";
import {
  ActionForm,
  formNumber as n,
  formText as t,
  type ActionField,
} from "@/platform/ui/action-form";
import { parcelTransportFromForm, transportFields } from "./shipping-transport";
import {
  ParcelLines,
  parcelLinesError,
  readParcelLines,
  useParcelLines,
} from "./parcel-lines";
import {
  actualCostFields,
  actualCostFromForm,
  ShipmentCostFacts,
  type ShipmentCosts,
} from "./shipment-operational-facts";
import type { ShipmentInput } from "../../../../../packages/schemas/src/customer-shipping";
import type { ShipmentWorkflowParcel } from "../../../../../packages/schemas/src/logistics-shipment-workflow";
import type { ManagedShipmentView } from "../../../../../packages/schemas/src/logistics-managed-shipment";
import type { ShippingMethodSnapshot } from "../../../../../packages/schemas/src/logistics-shipping-master";

import type {
  ShippingTariffPreview,
  ShippingTariffSnapshot,
} from "../../../../../packages/schemas/src/logistics-tariff-shipment";
import type { TariffDecision } from "../../../../../packages/schemas/src/logistics-tariffs";

function decisionReason(decision: TariffDecision, L: Localize) {
  switch (decision.reason) {
    case "SAFETY_BLOCKED":
      return L(
        "Sicherheitsprüfung sperrt den Versand.",
        "Safety assessment blocks shipment.",
      );
    case "SAFETY_INCOMPLETE":
      return L("Sicherheitsdaten fehlen.", "Safety information is incomplete.");
    case "CONTEXT_INCOMPLETE":
      return L(
        "Regeldaten fehlen für diese Lieferung.",
        "Rule information is incomplete for this delivery.",
      );
    case "PRIORITY_CONFLICT":
      return L(
        "Mehrere Regeln mit gleicher Priorität passen.",
        "Several rules match at the same priority.",
      );
    case "RULE_EXCLUDED":
      return L(
        "Die passende Regel schließt die Versandart aus.",
        "The matching rule excludes this shipping method.",
      );
    case "RULE_APPLIED":
      return L("Tarifregel angewendet.", "Tariff rule applied.");
    case "BASE_RATE":
      return L("Grundtarif der Versandart.", "Shipping method base rate.");
    case "RATE_UNAVAILABLE":
      return L("Kein Tarif verfügbar.", "No rate available.");
    case "CURRENCY_MISMATCH":
      return L(
        "Die Tarif- und Bestellwährungen stimmen nicht überein.",
        "The tariff and order currencies differ.",
      );
  }
}

function TariffDecisionDetails({
  decision,
  L,
}: {
  decision: TariffDecision;
  L: Localize;
}) {
  const states = {
    eligible: L("Zulässig", "Eligible"),
    excluded: L("Ausgeschlossen", "Excluded"),
    conflict: L("Regelkonflikt", "Rule conflict"),
    incomplete: L("Angaben fehlen", "Incomplete information"),
  };
  return (
    <>
      <p>
        {states[decision.eligibility]} · {decisionReason(decision, L)}
      </p>
      <p>
        {L("Tarif", "Rate")} ·{" "}
        {decision.price
          ? `${decision.price.amount} ${decision.price.currency}`
          : L("Kein Betrag", "No amount")}
      </p>
      {decision.ruleVersion !== null && (
        <p>
          {L("Regelversion", "Rule version")} · {decision.ruleVersion}
        </p>
      )}
      {decision.chargeableWeightGrams !== null && (
        <p>
          {L("Abrechnungsgewicht", "Chargeable weight")} ·{" "}
          {decision.chargeableWeightGrams} g
        </p>
      )}
    </>
  );
}

type Localize = (de: string, en: string) => string;
type Delivery = {
  id: string;
  externalKey: string;
  lines: Array<{ lineId: string; quantity: number }>;
};
const recordStates = [
  "managed_pending",
  "managed_dispatched",
  "pickup_pending",
  "pickup_completed",
];

export function hasManagedMethod(bookingState: string) {
  return recordStates.includes(bookingState);
}

function dispatchError(error: unknown, L: Localize): never {
  if (error instanceof ApiError) {
    if (
      error.code === "PRODUCT_OPERATION_BLOCKED" ||
      error.code === "PRODUCT_OPERATION_INCOMPLETE"
    ) {
      throw new Error(
        L(
          "Die Sendungsprüfung muss vor Bestätigung geklärt sein.",
          "Resolve shipment assessment issues before confirmation.",
        ),
      );
    }
    if (error.status === 409) {
      throw new Error(
        L(
          "Versanddaten, Status oder Versandart passen nicht zur Aktion. Prüfe den Eintrag.",
          "Shipment data, status or method conflicts with this action. Review the record.",
        ),
      );
    }
  }
  throw error;
}

export function parcelMeasureFields(
  L: Localize,
  values?: ShipmentInput["parcel"],
): ActionField[] {
  return [
    { name: "weightGrams", label: L("Gewicht (g)", "Weight (g)"), max: 70_000 },
    { name: "lengthMm", label: L("Länge (mm)", "Length (mm)"), max: 3_000 },
    { name: "widthMm", label: L("Breite (mm)", "Width (mm)"), max: 3_000 },
    { name: "heightMm", label: L("Höhe (mm)", "Height (mm)"), max: 3_000 },
  ].map(({ name, label, max }) => ({
    name,
    label,
    max,
    min: 1,
    type: "number",
    step: "1",
    value: values ? String(values[name as keyof typeof values]) : undefined,
  }));
}

export function parcelMeasuresFromForm(data: FormData) {
  return {
    weightGrams: n(data, "weightGrams"),
    lengthMm: n(data, "lengthMm"),
    widthMm: n(data, "widthMm"),
    heightMm: n(data, "heightMm"),
  };
}

export function PrepareManagedShipment({
  base,
  deliveries,
  initialDeliveryId,
  defaults,
  replacement,
  onChanged,
  L,
}: {
  base: string;
  deliveries: Delivery[];
  initialDeliveryId?: string;
  defaults?: {
    methodId: string | null;
    recipient: ShipmentInput["parcel"]["recipient"] | null;
  };
  replacement?: Pick<
    ShipmentWorkflowParcel,
    "id" | "lines" | "parcel" | "method"
  >;
  onChanged?: () => void;
  L: Localize;
}) {
  const [open, setOpen] = useState(Boolean(replacement));
  const [methodId, setMethodId] = useState(
    replacement?.method?.methodId ?? defaults?.methodId ?? "",
  );
  const selection = useParcelLines(base, open, initialDeliveryId);
  const [preview, setPreview] = useState<{
    fingerprint: string;
    result: ShippingTariffPreview;
  } | null>(null);
  const methods = useResource<{ items: ShippingMethodSnapshot[] }>(
    open ? base + "/methods/options" : null,
  );
  const items = methods.data?.items ?? [];
  const method = items.find((option) => option.methodId === methodId);
  const pickup = method?.type === "pickup";
  const address = [
    ["name", L("Empfängername", "Recipient name")],
    ["street", L("Empfängerstraße", "Recipient street")],
    ["postalCode", L("Empfänger-Postleitzahl", "Recipient postal code")],
    ["city", L("Empfängerort", "Recipient city")],
    ["country", L("Empfänger-Ländercode", "Recipient country code")],
  ] as const;
  const recipient = defaults?.recipient ?? replacement?.parcel.recipient;
  const fields: ActionField[] = [
    ...(recipient ? [] : address.map(([name, label]) => ({ name, label }))),
    ...(pickup ? [] : transportFields(L, replacement?.parcel.transport)),
    ...parcelMeasureFields(L, replacement?.parcel),
  ];
  return (
    <details
      className="panel work-stack"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        {replacement
          ? L("Ersatzpaket vorbereiten", "Prepare replacement parcel")
          : defaults
            ? L("Paket hinzufügen", "Add parcel")
            : L(
                "Sendung mit Versandart vorbereiten",
                "Prepare shipment with a shipping method",
              )}
      </summary>
      {open && methods.loading && <Loading />}
      {methods.error && (
        <Alert kind="error">
          {L(
            "Versandarten konnten nicht geladen werden.",
            "Could not load shipping methods.",
          )}
        </Alert>
      )}
      {methods.data && !items.length && (
        <p>
          {L(
            "Keine verfügbare Versandart eingerichtet.",
            "No shipping methods are available.",
          )}
        </p>
      )}
      {open && items.length > 0 && (
        <label>
          {L("Versandart", "Shipping method")}
          <select
            className="input"
            value={method?.methodId ?? ""}
            onChange={(event) => setMethodId(event.currentTarget.value)}
          >
            <option value="">
              {L("Versandart auswählen", "Choose a shipping method")}
            </option>
            {items.map((item) => (
              <option key={item.methodId} value={item.methodId}>
                {item.methodName}
                {item.carrierName ? ` · ${item.carrierName}` : ""}
                {defaults && item.productCode ? ` · ${item.productCode}` : ""}
                {item.environment === "test" ? " · Test" : ""}
              </option>
            ))}
          </select>
        </label>
      )}
      {open && recipient && (
        <div>
          <strong>
            {L("Lieferadresse des Lieferscheins", "Delivery note address")}
          </strong>
          <p className="[overflow-wrap:anywhere]">
            {recipient.name} · {recipient.street} · {recipient.postalCode}{" "}
            {recipient.city} · {recipient.country}
          </p>
        </div>
      )}
      {open && items.length > 0 && (
        <ActionForm
          title={L("Sendung vorbereiten", "Prepare shipment")}
          submit={
            defaults
              ? L("Paket speichern", "Save parcel")
              : L("Sendung speichern", "Save shipment")
          }
          submitDisabled={Boolean(defaults && !method)}
          fields={fields}
          onSubmit={async (data, key, _requestedAt, submitter) => {
            const draft = {
              deliveryId: selection.deliveryId,
              lines: readParcelLines(data, selection, L),
              parcel: {
                recipient:
                  recipient ??
                  Object.fromEntries(
                    address.map(([name]) => [
                      name,
                      name === "country"
                        ? t(data, name).trim().toUpperCase()
                        : t(data, name),
                    ]),
                  ),
                transport: pickup
                  ? undefined
                  : parcelTransportFromForm(data, L),
                ...parcelMeasuresFromForm(data),
              },
            };
            const fingerprint = JSON.stringify(draft);
            if (submitter?.dataset.action === "preview-tariff") {
              setPreview(null);
              const result = await post<ShippingTariffPreview>(
                base + "/tariffs/preview",
                draft,
              );
              setPreview({ fingerprint, result });
              return;
            }
            if (!method)
              throw new Error(
                L("Versandart auswählen.", "Select a shipping method."),
              );
            const option = preview?.result.options.find(
              ({ method: candidate }) => candidate.methodId === methodId,
            );
            if (
              preview &&
              (preview.fingerprint !== fingerprint || !option?.decisionKey)
            ) {
              throw new Error(
                L(
                  "Prüfe den Tarif erneut oder wähle eine zulässige Versandart.",
                  "Preview the tariff again or choose an eligible shipping method.",
                ),
              );
            }
            try {
              await post(base + "/managed", {
                ...draft,
                externalKey: key,
                methodId: method.methodId,
                methodVersion: method.methodVersion,
                tariffDecisionKey: option?.decisionKey ?? undefined,
                replacesShipmentId: replacement?.id,
              });
              setPreview(null);
              setOpen(false);
              onChanged?.();
            } catch (error) {
              if (error instanceof ApiError && error.code.includes("TARIFF")) {
                throw new Error(
                  L(
                    "Für diese Versandart ist eine aktuelle zulässige Tarifentscheidung nötig.",
                    "Preview an eligible tariff for this shipping method before saving.",
                  ),
                );
              }
              if (
                error instanceof ApiError &&
                error.code === "SHIPMENT_QUANTITY_EXCEEDED"
              )
                selection.resource.refresh();
              if (
                error instanceof ApiError &&
                (error.code.startsWith("PARCEL_") ||
                  error.code === "SHIPMENT_QUANTITY_EXCEEDED")
              )
                parcelLinesError(error, L);
              dispatchError(error, L);
            }
          }}
        >
          <ParcelLines
            deliveries={deliveries}
            selection={selection}
            fixedDelivery={Boolean(defaults)}
            previous={
              replacement
                ? new Map(
                    replacement.lines.map(({ lineId, quantity }) => [
                      lineId,
                      quantity,
                    ]),
                  )
                : undefined
            }
            L={L}
          />
          <Button type="submit" data-action="preview-tariff">
            {L("Tarif prüfen", "Preview tariff")}
          </Button>
          {preview && (
            <section
              aria-label={L("Tarifvorschau", "Tariff preview")}
              className="work-stack"
              aria-live="polite"
            >
              {!preview.result.recommendedMethodId && (
                <p>
                  {L(
                    "Keine Versandart empfohlen.",
                    "No shipping method recommended.",
                  )}
                </p>
              )}
              {preview.result.options.map((option) => (
                <div key={option.method.methodId} className="work-stack">
                  <strong>
                    {option.method.methodName}
                    {preview.result.recommendedMethodId ===
                    option.method.methodId
                      ? ` · ${L("Empfohlen", "Recommended")}`
                      : ""}
                  </strong>
                  <TariffDecisionDetails decision={option.decision} L={L} />
                  {option.safetyIssues.length > 0 && (
                    <ul>
                      {option.safetyIssues.map((issue, index) => (
                        <li key={index}>{issue.code}</li>
                      ))}
                    </ul>
                  )}
                  {option.decisionKey && (
                    <Button
                      type="button"
                      onClick={() => setMethodId(option.method.methodId)}
                    >
                      {L("Versandart wählen", "Use shipping method")}
                    </Button>
                  )}
                </div>
              ))}
            </section>
          )}
          <p>
            {L(
              "Der Absender stammt aus dem Profil der Versandart.",
              "The shipping method provides the sender profile.",
            )}
          </p>
        </ActionForm>
      )}
    </details>
  );
}

export function ManagedShipmentDetails({
  path,
  write,
  onChanged,
  L,
}: {
  path: string;
  write: boolean;
  onChanged: () => void;
  L: Localize;
}) {
  const { owner } = useFinanceAccess();
  const [open, setOpen] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [uploading, setUploading] = useState(false);
  const record = useResource<ManagedShipmentView>(
    open ? path + "/method" : null,
  );
  const tariff = useResource<ShippingTariffSnapshot>(
    open ? path + "/tariff" : null,
  );
  const cost = useResource<ShipmentCosts>(open && owner ? path + "/costs" : null);
  const currencies = useShippingCurrencies(open && owner ? path.slice(0, path.lastIndexOf("/")) : null);
  const data = record.data;
  const pickup = data?.method.type === "pickup";
  const pending =
    data?.bookingState === "managed_pending" ||
    data?.bookingState === "pickup_pending";
  const fields: ActionField[] = [
    ...(!pickup
      ? [
          {
            name: "trackingNumber",
            label: L("Sendungsnummer", "Tracking number"),
            required: data?.method.trackingRequired,
          },
          ...(owner ? actualCostFields(L, currencies.data?.currencies) : []),
        ]
      : []),
    {
      name: "confirmed",
      type: "checkbox",
      label: pickup
        ? L("Die Abholung hat stattgefunden.", "The pickup took place.")
        : L(
            "Die Sendung wurde tatsächlich übergeben.",
            "The parcel was handed over.",
          ),
    },
  ];
  return (
    <details
      className="work-stack"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        {L("Versandart und Übergabe", "Shipping method and handover")}
      </summary>
      {open && record.loading && <Loading />}
      {record.error && (
        <Alert kind="error">
          {L(
            "Versanddaten konnten nicht geladen werden.",
            "Could not load shipment details.",
          )}
        </Alert>
      )}
      {data && (
        <>
          <p>
            {data.method.methodName} ·{" "}
            {pickup
              ? L("Abholung", "Pickup")
              : data.method.environment === "test"
                ? L("Testkonto", "Test account")
                : L("Manueller Versand", "Manual dispatch")}
          </p>
          <p>
            {pickup
              ? L("Abholort", "Pickup location")
              : L("Absender", "Sender")}{" "}
            · {data.method.sender.name}, {data.method.sender.street},{" "}
            {data.method.sender.postalCode} {data.method.sender.city}
          </p>
          {open && <ShipmentCommerceDecision path={path + "/commerce-eligibility"} L={L} />}
          {tariff.data && (
            <section
              aria-label={L(
                "Gespeicherte Tarifentscheidung",
                "Saved tariff decision",
              )}
            >
              <strong>
                {L("Gespeicherte Tarifentscheidung", "Saved tariff decision")}
              </strong>
              <TariffDecisionDetails decision={tariff.data.decision} L={L} />
              <p>
                {L("Bewertet am", "Evaluated on")}{" "}
                {new Date(tariff.data.evaluatedAt).toLocaleString(
                  L("de-DE", "en-GB"),
                )}
              </p>
            </section>
          )}
          {data.trackingUrl?.startsWith("https://") && (
            <a
              className="text-link"
              href={data.trackingUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              {L("Sendungsverfolgung öffnen", "Open tracking")}
            </a>
          )}
          {data.dispatchedAt && (
            <p>
              {L("Bestätigt am", "Confirmed on")}{" "}
              {new Date(data.dispatchedAt).toLocaleString(L("de-DE", "en-GB"))}
            </p>
          )}
          {write && pending && !pickup && data.method.labelFormat === "pdf" && (
            <label>
              {L("PDF-Etikett hochladen", "Upload PDF label")}
              <input
                type="file"
                accept="application/pdf,.pdf"
                disabled={uploading}
                onChange={async (event) => {
                  const input = event.currentTarget;
                  const file = input.files?.[0];
                  input.value = "";
                  if (!file) return;
                  setUploading(true);
                  setUploadError("");
                  try {
                    await api(path + "/label-file", {
                      method: "PUT",
                      body: file,
                      headers: {
                        "Content-Type": "application/octet-stream",
                        "x-file-type": "application/pdf",
                        "x-file-name": encodeURIComponent(file.name),
                      },
                    });
                    record.refresh();
                    onChanged();
                  } catch {
                    setUploadError(
                      L(
                        "Das PDF-Etikett konnte nicht hochgeladen werden.",
                        "Could not upload the PDF label.",
                      ),
                    );
                  } finally {
                    setUploading(false);
                  }
                }}
              />
            </label>
          )}
          {owner && cost.data && <ShipmentCostFacts cost={cost.data} L={L} />}
          {uploadError && <Alert kind="error">{uploadError}</Alert>}
          {write && pending && (
            <ActionForm
              title={L("Übergabe bestätigen", "Confirm handover")}
              submit={
                pickup
                  ? L("Abholung bestätigen", "Confirm pickup")
                  : L("Versand bestätigen", "Confirm dispatch")
              }
              fields={fields}
              submitDisabled={uploading}
              onSubmit={async (form, key) => {
                try {
                  await post(path + "/dispatch", {
                    externalKey: key,
                    confirmed: form.has("confirmed"),
                    trackingNumber: t(form, "trackingNumber") || undefined,
                    ...(!pickup && owner && actualCostFromForm(form, L)),
                  });
                  record.refresh();
                  cost.refresh();
                  onChanged();
                } catch (error) {
                  dispatchError(error, L);
                }
              }}
            />
          )}
        </>
      )}
    </details>
  );
}
