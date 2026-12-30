"use client";

import { useShippingCurrencies } from "./shipping-currencies";
import { useId, useState } from "react";
import { Alert, Badge, Button, Input } from "@/components/ui/primitives";
import { api, ApiError, patch, post } from "@/lib/api";
import {
  ActionForm,
  formText,
  type ActionField,
} from "@/platform/ui/action-form";
import type {
  ShipmentWorkflowDelivery,
  ShipmentWorkflowParcel,
} from "../../../../../packages/schemas/src/logistics-shipment-workflow";
import {
  parcelMeasureFields,
  parcelMeasuresFromForm,
  PrepareManagedShipment,
} from "./managed-shipping";
import { ShipmentCommerceDecision } from "./shipment-commerce-decision";
import { ParcelQuantityFields, readParcelQuantities } from "./parcel-lines";
import {
  actualCostFields,
  actualCostFromForm,
  ManualTrackingAction,
} from "./shipment-operational-facts";
import { parcelTransportFromForm, transportFields } from "./shipping-transport";
import {
  shipmentWorkflowLabelHref,
  ShipmentWorkflowLabelDialog,
} from "./shipment-workflow-label";
import {
  workflowActionError,
  type LocalizeShipment,
} from "./shipment-workflow-text";

const statusNames: Record<string, readonly [string, string]> = {
  pending: ["Vorbereitet", "Prepared"],
  label_created: ["Etikett erstellt", "Label created"],
  in_transit: ["Unterwegs", "In transit"],
  out_for_delivery: ["In Zustellung", "Out for delivery"],
  delivered: ["Zugestellt", "Delivered"],
  exception: ["Versandausnahme", "Shipping exception"],
};

function ParcelStatus({
  parcel,
  L,
}: {
  parcel: ShipmentWorkflowParcel;
  L: LocalizeShipment;
}) {
  if (parcel.cancellationState === "cancelled")
    return <Badge>{L("Storniert", "Cancelled")}</Badge>;
  if (parcel.cancellationState === "void_pending") {
    return (
      <Badge tone="warning">
        {L("Stornoausgang unklar", "Cancellation outcome unknown")}
      </Badge>
    );
  }
  if (parcel.bookingState === "booking") {
    return (
      <Badge tone="warning">{L("Buchung läuft", "Booking in progress")}</Badge>
    );
  }
  if (["uncertain", "reconcile_required"].includes(parcel.bookingState)) {
    return (
      <Badge tone="warning">
        {L("Buchungsausgang unklar", "Booking outcome unknown")}
      </Badge>
    );
  }
  const status = statusNames[parcel.status] ?? [
    "Versandstatus unklar",
    "Shipping status unknown",
  ];
  return <Badge>{L(...status)}</Badge>;
}

function EditParcel({
  path,
  parcel,
  lines,
  onChanged,
  L,
}: {
  path: string;
  parcel: ShipmentWorkflowParcel;
  lines: ShipmentWorkflowDelivery["parcelLines"];
  onChanged: () => void;
  L: LocalizeShipment;
}) {
  const prior = new Map(
    parcel.lines.map(({ lineId, quantity }) => [lineId, quantity]),
  );
  const available = lines.map((line) => {
    const assignedToThisParcel = prior.get(line.lineId) ?? 0;
    return {
      ...line,
      assignedQuantity: line.assignedQuantity - assignedToThisParcel,
      remainingQuantity: line.remainingQuantity + assignedToThisParcel,
    };
  });
  const { recipient, transport } = parcel.parcel;
  const fields: ActionField[] = [
    ...parcelMeasureFields(L, parcel.parcel),
    ...(parcel.method?.type === "pickup" ? [] : transportFields(L, transport)),
  ];

  return (
    <ActionForm
      title={L("Paket bearbeiten", "Edit parcel")}
      fields={fields}
      submit={L("Paketänderungen speichern", "Save parcel changes")}
      onSubmit={async (form) => {
        try {
          await patch<ShipmentWorkflowParcel>(path, {
            expectedVersion: parcel.version,
            parcel: {
              recipient,
              ...parcelMeasuresFromForm(form),
              transport:
                parcel.method?.type === "pickup"
                  ? undefined
                  : parcelTransportFromForm(form, L),
            },
            lines: readParcelQuantities(form, available, L),
          });
          onChanged();
        } catch (error) {
          workflowActionError(error, L);
        }
      }}
    >
      <fieldset
        className="work-stack"
        aria-label={L("Paketpositionen", "Parcel positions")}
      >
        <ParcelQuantityFields items={available} previous={prior} L={L} />
      </fieldset>
    </ActionForm>
  );
}

function UploadLabel({
  path,
  version,
  onChanged,
  L,
}: {
  path: string;
  version: number;
  onChanged: () => void;
  L: LocalizeShipment;
}) {
  return (
    <ActionForm
      title={L("Versandetikett hinterlegen", "Store shipping label")}
      submit={L("PDF-Etikett speichern", "Save PDF label")}
      fields={[]}
      onSubmit={async (form) => {
        const file = form.get("label");
        if (!(file instanceof File) || !file.size) {
          throw new Error(
            L("Wähle ein PDF-Etikett aus.", "Choose a PDF label."),
          );
        }
        try {
          await api(`${path}?expectedVersion=${version}`, {
            method: "PUT",
            body: file,
            headers: { "Content-Type": "application/octet-stream" },
          });
          onChanged();
        } catch (error) {
          workflowActionError(error, L);
        }
      }}
    >
      <label>
        {L("Etikettdatei (PDF)", "Label file (PDF)")}
        <Input
          type="file"
          name="label"
          accept="application/pdf,.pdf"
          required
        />
      </label>
    </ActionForm>
  );
}

type ParcelAction = "edit" | "upload" | "handover" | "cancel" | "replace";
type LabelIntent = "view" | "print";

export function ShipmentWorkflowParcelCard({
  shippingBase,
  delivery,
  reference,
  parcel,
  eligibleForReplacement,
  write,
  owner,
  selection,
  onChanged,
  L,
}: {
  shippingBase: string;
  delivery: ShipmentWorkflowDelivery;
  reference: string;
  parcel: ShipmentWorkflowParcel;
  eligibleForReplacement: boolean;
  write: boolean;
  owner: boolean;
  selection?: { checked: boolean; disabled: boolean; toggle: () => void };
  onChanged: () => void;
  L: LocalizeShipment;
}) {
  const [action, setAction] = useState<ParcelAction>();
  const currencies = useShippingCurrencies(owner && action === "handover" ? shippingBase : null);
  const [labelIntent, setLabelIntent] = useState<LabelIntent>();
  const [notice, setNotice] = useState("");
  const headingId = useId();
  const pickup = parcel.method?.type === "pickup";
  const active = parcel.cancellationState === "active";
  const cancelled = parcel.cancellationState === "cancelled";
  const voidPending = parcel.cancellationState === "void_pending";
  const bookingPending = [
    "booking",
    "uncertain",
    "reconcile_required",
  ].includes(parcel.bookingState);
  const needsExternalVoid =
    parcel.method?.environment !== "test" && Boolean(parcel.labelFileId);
  const allowUpload =
    write &&
    active &&
    !pickup &&
    !parcel.labelFileId &&
    parcel.bookingState === "managed_pending" &&
    parcel.method?.environment !== "test" &&
    parcel.method?.labelFormat === "pdf";
  const labelHref =
    active && parcel.labelFileId
      ? shipmentWorkflowLabelHref(shippingBase, parcel.id, parcel.labelFileId)
      : null;
  const path = `${shippingBase}/workflow/parcels/${parcel.id}`;
  const nativePath = `${shippingBase}/${parcel.id}`;
  const descriptions = new Map(
    delivery.parcelLines.map((line) => [line.lineId, line]),
  );
  const format = new Intl.NumberFormat(L("de-DE", "en-GB"));
  const { recipient, weightGrams, lengthMm, widthMm, heightMm } = parcel.parcel;
  const numbers = [lengthMm, widthMm, heightMm]
    .map((number) => format.format(number))
    .join(" × ");
  const trackingKnown =
    parcel.status === "in_transit" ||
    parcel.status === "out_for_delivery" ||
    parcel.status === "delivered";

  function changed(message?: string) {
    setAction(undefined);
    setNotice(message ?? L("Paket aktualisiert.", "Parcel updated."));
    onChanged();
  }

  async function lifecycle(suffix: string, input: unknown, message: string) {
    try {
      const current = await post<ShipmentWorkflowParcel>(path + suffix, input);
      changed(
        current.cancellationState === "void_pending" ||
          ["booking", "uncertain", "reconcile_required"].includes(
            current.bookingState,
          )
          ? L(
              "Der Anbieter hat das Ergebnis noch nicht bestätigt.",
              "The provider has not confirmed the outcome yet.",
            )
          : message,
      );
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.code === "CARRIER_RECONCILIATION_REQUIRED"
      ) {
        onChanged();
      }
      workflowActionError(error, L);
    }
  }

  const handoverFields: ActionField[] = [
    ...(!pickup
      ? [
          {
            name: "trackingNumber",
            value: parcel.trackingNumber ?? undefined,
            label: L("Sendungsnummer", "Tracking number"),
            required:
              parcel.method?.trackingRequired === true &&
              !parcel.trackingNumber,
          },
          ...(owner && parcel.method?.environment !== "test"
            ? actualCostFields(L, currencies.data?.currencies)
            : []),
        ]
      : []),
    {
      name: "confirmed",
      type: "checkbox",
      label: pickup
        ? L("Die Abholung hat stattgefunden.", "The pickup took place.")
        : L(
            "Das Paket wurde tatsächlich übergeben.",
            "The parcel was handed over.",
          ),
    },
  ];

  return (
    <article
      className="work-stack min-w-0 rounded-ods-panel border p-ods-12 orbit-shipment-parcel-wide:p-ods-16"
      aria-labelledby={headingId}
      data-testid="shipment-workflow-parcel"
      data-parcel-id={parcel.id}
    >
      <div className="flex flex-wrap items-start justify-between gap-ods-8">
        <h4
          id={headingId}
          className="min-w-0 [overflow-wrap:anywhere]"
        >
          <span className="[font-weight:var(--ods-weight-semibold)]">
            {L("Paket", "Parcel")}
          </span>{" "}
          <span className="text-ods-body">{parcel.id}</span>
        </h4>
        <ParcelStatus parcel={parcel} L={L} />
      </div>
      <ShipmentCommerceDecision key={parcel.version} path={nativePath + "/commerce-eligibility"} L={L} />
      {selection && (
        <label className="support-check min-h-[var(--ods-mobile-touch-target)]">
          <input
            type="checkbox"
            checked={selection.checked}
            disabled={selection.disabled}
            onChange={selection.toggle}
          />
          {L("Paket für Stapel auswählen", "Select parcel for batch")}
        </label>
      )}
      <dl className="grid min-w-0 grid-cols-1 gap-ods-8 text-ods-body orbit-shipment-parcel-wide:grid-cols-2">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <dt className="muted">{L("Versandart", "Shipping method")}</dt>
          <dd>
            {parcel.method
              ? [
                  parcel.method.methodName,
                  parcel.method.carrierName,
                  parcel.method.productCode,
                ]
                  .filter(Boolean)
                  .join(" · ")
              : "—"}
            {parcel.method?.environment === "test" &&
              ` · ${L("Testkonto", "Test account")}`}
          </dd>
        </div>
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <dt className="muted">{L("Empfänger", "Recipient")}</dt>
          <dd>
            {recipient.name} · {recipient.street} · {recipient.postalCode}{" "}
            {recipient.city} · {recipient.country}
          </dd>
        </div>
        <div>
          <dt className="muted">
            {L("Gewicht und Maße", "Weight and dimensions")}
          </dt>
          <dd>
            {format.format(weightGrams)} g · {numbers} mm
          </dd>
        </div>
        <div>
          <dt className="muted">{L("Etikett", "Label")}</dt>
          <dd>
            {pickup
              ? L("Abholung", "Pickup")
              : cancelled
                ? L("Storniert", "Cancelled")
                : parcel.labelFileId
                  ? L("PDF gespeichert", "PDF stored")
                  : L("Ausstehend", "Pending")}
          </dd>
        </div>
        <div>
          <dt className="muted">
            {pickup ? L("Abholung", "Pickup") : L("Übergabe", "Handover")}
          </dt>
          <dd>
            {parcel.handedOverAt ? (
              <time dateTime={parcel.handedOverAt}>
                {new Date(parcel.handedOverAt).toLocaleString(
                  L("de-DE", "en-GB"),
                )}
              </time>
            ) : trackingKnown ? (
              L("Durch Tracking belegt", "Verified by tracking")
            ) : cancelled ? (
              "—"
            ) : (
              L("Ausstehend", "Pending")
            )}
          </dd>
        </div>
        {parcel.trackingNumber && (
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <dt className="muted">{L("Sendungsnummer", "Tracking number")}</dt>
            <dd>
              {parcel.trackingUrl?.startsWith("https://") ? (
                <a
                  className="text-link"
                  href={parcel.trackingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {parcel.trackingNumber}
                </a>
              ) : (
                parcel.trackingNumber
              )}
            </dd>
          </div>
        )}
      </dl>
      {parcel.lines.length > 0 && (
        <div className="min-w-0">
          <h5 className="[font-weight:var(--ods-weight-medium)] text-ods-body">
            {L("Paketinhalt", "Parcel contents")}
          </h5>
          <ul className="list-disc space-y-ods-4 pl-ods-20 text-ods-body">
            {parcel.lines.map(({ lineId, quantity }) => {
              const line = descriptions.get(lineId);
              return (
                <li key={lineId} className="[overflow-wrap:anywhere]">
                  {format.format(quantity)} {line?.unitCode} ·{" "}
                  {line?.description || lineId}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {parcel.replacesShipmentId && (
        <p className="text-ods-body [overflow-wrap:anywhere]">
          {L("Ersatz für Paket", "Replaces parcel")} {parcel.replacesShipmentId}
        </p>
      )}
      {parcel.cancellationReason && (
        <p className="text-ods-body [overflow-wrap:anywhere]">
          {L("Stornogrund", "Cancellation reason")} ·{" "}
          {parcel.cancellationReason}
        </p>
      )}
      {(voidPending || bookingPending) && (
        <Alert kind="warning">
          {L(
            "Prüfe den Anbieterstatus. Sobald das Ergebnis feststeht, erscheinen die nächsten Aktionen.",
            "Check the provider status. The next actions become available when the outcome is confirmed.",
          )}
        </Alert>
      )}
      {notice && (
        <p role="status" className="text-ods-body">
          {notice}
        </p>
      )}
      <div className="flex flex-wrap gap-ods-8">
        {write && parcel.canEdit && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-expanded={action === "edit"}
            onClick={() => setAction(action === "edit" ? undefined : "edit")}
          >
            {L("Paket bearbeiten", "Edit parcel")}
          </Button>
        )}
        {allowUpload && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-expanded={action === "upload"}
            onClick={() =>
              setAction(action === "upload" ? undefined : "upload")
            }
          >
            {L("PDF-Etikett hinterlegen", "Store PDF label")}
          </Button>
        )}
        {labelHref && (
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setLabelIntent("view")}
            >
              {L("Etikett anzeigen", "View label")}
            </Button>
            <Button asChild size="sm" variant="outline">
              <a href={labelHref} download>
                {L("Etikett herunterladen", "Download label")}
              </a>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setLabelIntent("print")}
            >
              {L("Etikett drucken / nachdrucken", "Print / reprint label")}
            </Button>
          </>
        )}
        {write && parcel.canHandover && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-expanded={action === "handover"}
            onClick={() =>
              setAction(action === "handover" ? undefined : "handover")
            }
          >
            {pickup
              ? L("Abholung erfassen", "Record pickup")
              : L("Übergabe erfassen", "Record handover")}
          </Button>
        )}
        {write && parcel.canCancel && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-expanded={action === "cancel"}
            onClick={() =>
              setAction(action === "cancel" ? undefined : "cancel")
            }
          >
            {L("Paket stornieren", "Cancel parcel")}
          </Button>
        )}
        {write && eligibleForReplacement && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-expanded={action === "replace"}
            onClick={() =>
              setAction(action === "replace" ? undefined : "replace")
            }
          >
            {L("Ersatzpaket anlegen", "Create replacement parcel")}
          </Button>
        )}
      </div>
      {write && parcel.canBook && (
        <ActionForm
          title={L("Testetikett buchen", "Book test label")}
          fields={[]}
          submit={L("Testetikett buchen", "Book test label")}
          onSubmit={() =>
            lifecycle(
              "/book",
              { expectedVersion: parcel.version },
              L("Buchung geprüft.", "Booking checked."),
            )
          }
        />
      )}
      {write && (voidPending || bookingPending) && (
        <ActionForm
          title={L("Anbieterstatus prüfen", "Check provider status")}
          fields={[]}
          submit={L("Anbieterstatus prüfen", "Check provider status")}
          onSubmit={() =>
            lifecycle(
              voidPending ? "/cancel/reconcile" : "/book/reconcile",
              {},
              L("Anbieterstatus aktualisiert.", "Provider status updated."),
            )
          }
        />
      )}
      {action === "edit" && write && parcel.canEdit && (
        <EditParcel
          key={parcel.version}
          path={path}
          parcel={parcel}
          lines={delivery.parcelLines}
          onChanged={() => changed()}
          L={L}
        />
      )}
      {action === "upload" && allowUpload && (
        <UploadLabel
          path={nativePath + "/label-file"}
          version={parcel.version}
          onChanged={() =>
            changed(L("PDF-Etikett gespeichert.", "PDF label saved."))
          }
          L={L}
        />
      )}
      {action === "handover" && write && parcel.canHandover && (
        <ActionForm
          title={L("Übergabe bestätigen", "Confirm handover")}
          fields={handoverFields}
          submit={
            pickup
              ? L("Abholung bestätigen", "Confirm pickup")
              : L("Übergabe bestätigen", "Confirm handover")
          }
          onSubmit={(form, key) =>
            lifecycle(
              "/handover",
              {
                expectedVersion: parcel.version,
                externalKey: key,
                confirmed: true,
                trackingNumber:
                  formText(form, "trackingNumber").trim() || undefined,
                ...(owner && !pickup && parcel.method?.environment !== "test" && actualCostFromForm(form, L)),
              },
              pickup
                ? L("Abholung erfasst.", "Pickup recorded.")
                : L("Übergabe erfasst.", "Handover recorded."),
            )
          }
        />
      )}
      {action === "cancel" && write && parcel.canCancel && (
        <ActionForm
          title={L("Paket stornieren", "Cancel parcel")}
          fields={[]}
          submit={L("Storno bestätigen", "Confirm cancellation")}
          onSubmit={async (form, key) => {
            await lifecycle(
              "/cancel",
              {
                expectedVersion: parcel.version,
                requestId: key,
                reason: formText(form, "reason").trim(),
                externalConfirmation:
                  formText(form, "confirmation").trim() || undefined,
              },
              L("Paket storniert.", "Parcel cancelled."),
            );
          }}
        >
          <label>
            {L("Stornogrund", "Cancellation reason")}
            <Input name="reason" maxLength={500} required />
          </label>
          {needsExternalVoid && (
            <label>
              {L(
                "Bestätigung des externen Stornos",
                "External cancellation confirmation",
              )}
              <Input name="confirmation" maxLength={200} required />
            </label>
          )}
        </ActionForm>
      )}
      {action === "replace" && write && eligibleForReplacement && (
        <PrepareManagedShipment
          base={shippingBase}
          deliveries={[
            { id: delivery.deliveryId, externalKey: reference, lines: [] },
          ]}
          initialDeliveryId={delivery.deliveryId}
          defaults={delivery.defaults}
          replacement={parcel}
          onChanged={() =>
            changed(L("Ersatzpaket gespeichert.", "Replacement parcel saved."))
          }
          L={L}
        />
      )}
      {write &&
        active &&
        parcel.trackingNumber &&
        parcel.bookingState === "managed_dispatched" &&
        parcel.status !== "delivered" && (
          <ManualTrackingAction
            path={nativePath}
            trackingNumber={parcel.trackingNumber}
            onChanged={() =>
              changed(L("Tracking aktualisiert.", "Tracking updated."))
            }
            L={L}
          />
        )}
      {labelHref && labelIntent && (
        <ShipmentWorkflowLabelDialog
          key={labelHref}
          href={labelHref}
          print={labelIntent === "print"}
          close={() => setLabelIntent(undefined)}
        />
      )}
    </article>
  );
}
