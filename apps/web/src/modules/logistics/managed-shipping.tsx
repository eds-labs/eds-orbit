"use client";

import { useState } from "react";
import { Alert, Loading } from "@/components/ui/primitives";
import { api, ApiError, post, useResource } from "@/lib/api";
import {
  ActionForm,
  formNumber as n,
  formText as t,
  type ActionField,
} from "@/platform/ui/action-form";
import { transportFields, transportFromForm } from "./shipping-transport";
import type { ManagedShipmentView } from "../../../../../packages/schemas/src/logistics-managed-shipment";
import type { ShippingMethodSnapshot } from "../../../../../packages/schemas/src/logistics-shipping-master";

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

export function PrepareManagedShipment({
  base,
  deliveries,
  onChanged,
  L,
}: {
  base: string;
  deliveries: Delivery[];
  onChanged: () => void;
  L: Localize;
}) {
  const [open, setOpen] = useState(false);
  const [methodId, setMethodId] = useState("");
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
  ];
  const fields: ActionField[] = [
    {
      name: "deliveryId",
      label: L("Lieferung", "Delivery"),
      options: deliveries.map(({ id, externalKey }) => ({
        value: id,
        label: externalKey,
      })),
    },
    ...address.map(([name, label]) => ({ name: name!, label: label! })),
    ...(pickup ? [] : transportFields(L)),
    {
      name: "weightGrams",
      label: L("Gewicht (g)", "Weight (g)"),
      type: "number",
      min: 1,
      max: 70_000,
    },
    {
      name: "lengthMm",
      label: L("Länge (mm)", "Length (mm)"),
      type: "number",
      min: 1,
      max: 3_000,
    },
    {
      name: "widthMm",
      label: L("Breite (mm)", "Width (mm)"),
      type: "number",
      min: 1,
      max: 3_000,
    },
    {
      name: "heightMm",
      label: L("Höhe (mm)", "Height (mm)"),
      type: "number",
      min: 1,
      max: 3_000,
    },
  ];
  return (
    <details
      className="panel work-stack"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        {L(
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
            value={methodId}
            onChange={(event) => setMethodId(event.currentTarget.value)}
          >
            <option value="">
              {L("Versandart auswählen", "Choose a shipping method")}
            </option>
            {items.map((item) => (
              <option key={item.methodId} value={item.methodId}>
                {item.methodName}
                {item.carrierName ? ` · ${item.carrierName}` : ""}
                {item.environment === "test" ? " · Test" : ""}
              </option>
            ))}
          </select>
        </label>
      )}
      {open && method && (
        <ActionForm
          title={L("Sendung vorbereiten", "Prepare shipment")}
          submit={L("Sendung speichern", "Save shipment")}
          fields={fields}
          onSubmit={async (data, key) => {
            const delivery = deliveries.find(
              ({ id }) => id === t(data, "deliveryId"),
            );
            if (!delivery || !method)
              throw new Error(
                L(
                  "Lieferung und Versandart auswählen.",
                  "Select a delivery and a shipping method.",
                ),
              );
            try {
              await post(base + "/managed", {
                externalKey: key,
                deliveryId: delivery.id,
                methodId: method.methodId,
                methodVersion: method.methodVersion,
                lines: delivery.lines,
                parcel: {
                  recipient: Object.fromEntries(
                    address.map(([name]) => [
                      name,
                      name === "country"
                        ? t(data, name).trim().toUpperCase()
                        : t(data, name!),
                    ]),
                  ),
                  transport: pickup ? undefined : transportFromForm(data),
                  weightGrams: n(data, "weightGrams"),
                  lengthMm: n(data, "lengthMm"),
                  widthMm: n(data, "widthMm"),
                  heightMm: n(data, "heightMm"),
                },
              });
              setOpen(false);
              onChanged();
            } catch (error) {
              dispatchError(error, L);
            }
          }}
        >
          <p>
            {L(
              "Der Absender stammt aus dem Profil der Versandart. Alle Positionen der gewählten Lieferung werden übernommen.",
              "The shipping method provides the sender profile. All positions of the selected delivery are included.",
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
  const [open, setOpen] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [uploading, setUploading] = useState(false);
  const record = useResource<ManagedShipmentView>(
    open ? path + "/method" : null,
  );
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
                  });
                  record.refresh();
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
