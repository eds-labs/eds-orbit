"use client";

import { FormActions } from "@/platform/ui/layout-patterns";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Input,
  Loading,
  Modal,
  Select,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { post, useResource } from "@/lib/api";
import {
  formNumber,
  formText,
  type ActionField,
} from "@/platform/ui/action-form";
import { ResourceError } from "@/platform/ui/collection";
import { useRecordTransition } from "@/platform/ui/record-transition";
import {
  logisticsReturnCreateInput,
  logisticsReturnDetail,
  type LogisticsReturnContext,
  type LogisticsReturnCreateInput,
  type LogisticsReturnDetail,
} from "../../../../../packages/schemas/src/logistics-return";
import { financePath } from "./api";
import { transportFields, transportFromForm } from "./shipping-transport";
import { useReturnOperation } from "./return-operations";

const labels = {
  de: {
    title: "Retoure anlegen",
    reason: "Retourengrund",
    message: "Nachricht für den Kunden",
    quantity: "Retourenmenge",
    lineReason: "Positionsgrund",
    handling: "Gewünschte Bearbeitung",
    choose: "Bearbeitung wählen",
    inspect: "Prüfung anfragen",
    replacement_requested: "Ersatz anfragen",
    credit_requested: "Gutschrift anfragen",
    shipped: "Versandt",
    claimed: "Angemeldet",
    available: "Noch retournierbar",
    empty: "Für diese Sendung sind keine weiteren Mengen retournierbar.",
    save: "Retoure speichern",
    cancel: "Abbrechen",
    busy: "Wird gespeichert …",
    retry: "Dieselbe Anmeldung erneut versuchen",
    invalid:
      "Prüfe Mengen, Gründe und gewünschte Bearbeitung der ausgewählten Positionen.",
    failed: "Die Retoure konnte nicht angemeldet werden.",
    unavailable: "Die Rücksendung ist für diese Sendung nicht verfügbar.",
    conflict:
      "Die verfügbaren Retourenmengen haben sich geändert. Prüfe deine Auswahl.",
    uncertain:
      "Die Anmeldung konnte nicht bestätigt werden. Du kannst dieselbe Anmeldung erneut versuchen.",
    dirty: "Speichere die Anmeldung oder verwirf deine Eingaben.",
  },
  en: {
    title: "Create return",
    reason: "Return reason",
    message: "Customer message",
    quantity: "Return quantity",
    lineReason: "Line reason",
    handling: "Requested handling",
    choose: "Choose handling",
    inspect: "Request inspection",
    replacement_requested: "Request replacement",
    credit_requested: "Request credit",
    shipped: "Shipped",
    claimed: "Requested",
    available: "Still returnable",
    empty: "There are no further returnable quantities on this shipment.",
    save: "Save return",
    cancel: "Cancel",
    busy: "Saving…",
    retry: "Retry the same request",
    invalid:
      "Check quantities, reasons and requested handling for the selected lines.",
    failed: "The return could not be requested.",
    unavailable: "A return is unavailable for this shipment.",
    conflict:
      "The remaining returnable quantities changed. Check your selection.",
    uncertain:
      "The request could not be confirmed. You can retry the same request.",
    dirty: "Save the return request or discard your input.",
  },
};
const handlingOptions = [
  "inspect",
  "replacement_requested",
  "credit_requested",
] as const;
type Carrier = { id: string; name: string };
type Localize = (de: string, en: string) => string;

export function ReturnRequestAction({
  shipmentId,
  reference,
  carriers,
  manualOnly = false,
  onCreated,
}: {
  shipmentId: string;
  reference: string;
  carriers: Carrier[];
  manualOnly?: boolean;
  onCreated: (record: LogisticsReturnDetail) => void;
}) {
  const { project, locale } = useWorkspace();
  const copy = labels[locale];
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const base = financePath(project.id);
  const [open, setOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [manual, setManual] = useState(manualOnly);
  const [lastContext, setLastContext] = useState<LogisticsReturnContext | null>(
    null,
  );
  const operation = useReturnOperation<
    LogisticsReturnCreateInput,
    LogisticsReturnDetail
  >();
  const trigger = useRef<HTMLButtonElement>(null);
  const errorSummary = useRef<HTMLDivElement>(null);
  const path = open
    ? `${base}/shipping/${encodeURIComponent(shipmentId)}/returns`
    : null;
  const resource = useResource<LogisticsReturnContext>(path);
  const resourceError = resource.errorPath === path ? resource.error : null;
  const latest =
    resource.path === path && resource.data?.originShipmentId === shipmentId
      ? resource.data
      : null;
  if (latest && latest !== lastContext) setLastContext(latest);
  const context = latest ?? lastContext;
  const unavailable =
    resourceError && [401, 403, 404].includes(resourceError.status);
  const eligible = (context?.lines ?? []).filter(
    ({ availableQuantity }) => availableQuantity > 0,
  );
  const number = new Intl.NumberFormat(locale);
  const transition = useRecordTransition({
    dirty: open && dirty && !operation.retry,
    saving: operation.busy,
    save: async () => false,
    discard: () => setDirty(false),
    locale,
    saveBlockReason: copy.dirty,
  });

  useEffect(() => {
    if (open && operation.error) errorSummary.current?.focus();
  }, [open, operation.error]);

  function close() {
    if (operation.locked()) return;
    transition.run(() => {
      setDirty(false);
      if (!operation.retry) operation.setError(null);
      setOpen(false);
      requestAnimationFrame(() => trigger.current?.focus());
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (operation.locked()) return;
    const form = new FormData(event.currentTarget);
    const transport = transportFromForm(form);
    const parcelTouched = [
      "returnCarrier",
      "returnService",
      "returnWeight",
      "returnLength",
      "returnWidth",
      "returnHeight",
    ].some((field) => formText(form, field).trim());
    const parsed = logisticsReturnCreateInput.safeParse(
      operation.retry ?? {
        originShipmentId: shipmentId,
        externalKey: crypto.randomUUID(),
        reason: formText(form, "reason"),
        customerMessage: formText(form, "customerMessage"),
        ...(manual ? { labelMode: "manual" as const } : {}),
        ...(transport || parcelTouched
          ? {
              returnTransport: {
                ...transport,
                carrier: formText(form, "returnCarrier").trim().toLowerCase(),
                service: formText(form, "returnService"),
                weightGrams: formNumber(form, "returnWeight"),
                lengthMm: formNumber(form, "returnLength"),
                widthMm: formNumber(form, "returnWidth"),
                heightMm: formNumber(form, "returnHeight"),
              },
            }
          : {}),
        lines: eligible.flatMap((line) => {
          if (!formText(form, `quantity-${line.lineId}`)) return [];
          return [
            {
              lineId: line.lineId,
              quantity: formNumber(form, `quantity-${line.lineId}`),
              reason: formText(form, `reason-${line.lineId}`),
              handling: formText(form, `handling-${line.lineId}`),
            },
          ];
        }),
      },
    );
    if (!parsed.success) {
      operation.setError(copy.invalid);
      return;
    }
    const input = parsed.data;
    void operation.run({
      request: input,
      send: async (request) => {
        const result = logisticsReturnDetail.parse(
          await post<unknown>(`${base}/returns`, request),
        );
        if (
          result.originShipmentId !== shipmentId ||
          result.reference !== request.externalKey
        )
          throw new Error("Return request receipt mismatch");
        return result;
      },
      complete: (result) => {
        setDirty(false);
        setOpen(false);
        onCreated(result);
      },
      failure: (error) => {
        if ([401, 403, 404].includes(error.status)) return copy.unavailable;
        if (error.status === 409) {
          resource.refresh();
          return copy.conflict;
        }
        return error.status === 422 ? copy.invalid : copy.failed;
      },
      uncertain: copy.uncertain,
    });
  }

  return (
    <>
      <Button
        ref={trigger}
        type="button"
        size="sm"
        variant="outline"
        onClick={() => setOpen(true)}
      >
        {copy.title}
      </Button>
      {open && (
        <Modal title={copy.title} description={reference} wide onClose={close}>
          {unavailable && !operation.retry ? (
            <Alert>{copy.unavailable}</Alert>
          ) : resourceError && !operation.retry ? (
            <ResourceError error={resourceError} retry={resource.refresh} />
          ) : !context && !operation.retry ? (
            <Loading />
          ) : (
            <form
              className="work-stack min-w-0"
              onSubmit={submit}
              onChange={() => setDirty(true)}
              data-testid="logistics-return-create"
            >
              {operation.error && (
                <div ref={errorSummary} tabIndex={-1}>
                  <Alert kind="error">{operation.error}</Alert>
                </div>
              )}
              <fieldset
                disabled={
                  operation.busy || Boolean(operation.retry) || resource.loading
                }
                className="work-stack min-w-0"
              >
                <div className="grid gap-[var(--ods-space-12)] sm:grid-cols-2">
                  <label className="grid gap-[var(--ods-space-4)]">
                    {copy.reason}
                    <Input name="reason" maxLength={250} required />
                  </label>
                  <label className="grid gap-[var(--ods-space-4)]">
                    {copy.message}
                    <Input name="customerMessage" maxLength={250} required />
                  </label>
                </div>
                {eligible.length === 0 && <p>{copy.empty}</p>}
                {eligible.map((line) => (
                  <div
                    className="work-stack min-w-0 rounded-[var(--ods-radius-control)] border border-border p-[var(--ods-space-12)]"
                    key={line.lineId}
                  >
                    <div className="min-w-0 [overflow-wrap:anywhere]">
                      <strong>{line.description}</strong>
                      <p className="text-[length:var(--ods-font-size-metadata)] text-muted-foreground">
                        {copy.shipped} {number.format(line.shippedQuantity)} ·{" "}
                        {copy.claimed} {number.format(line.claimedQuantity)} ·{" "}
                        <span data-testid="logistics-return-available">
                          {copy.available}{" "}
                          {number.format(line.availableQuantity)}{" "}
                          {line.unitCode}
                        </span>
                      </p>
                    </div>
                    <div className="grid gap-[var(--ods-space-8)] sm:grid-cols-3">
                      <label className="grid gap-[var(--ods-space-4)]">
                        {copy.quantity}
                        <Input
                          aria-label={`${copy.quantity}: ${line.description}`}
                          type="number"
                          min={1}
                          max={line.availableQuantity}
                          step={1}
                          name={`quantity-${line.lineId}`}
                        />
                      </label>
                      <label className="grid gap-[var(--ods-space-4)]">
                        {copy.lineReason}
                        <Input
                          aria-label={`${copy.lineReason}: ${line.description}`}
                          maxLength={250}
                          name={`reason-${line.lineId}`}
                        />
                      </label>
                      <label className="grid gap-[var(--ods-space-4)]">
                        {copy.handling}
                        <Select
                          aria-label={`${copy.handling}: ${line.description}`}
                          name={`handling-${line.lineId}`}
                          defaultValue=""
                        >
                          <option value="">{copy.choose}</option>
                          {handlingOptions.map((option) => (
                            <option key={option} value={option}>
                              {copy[option]}
                            </option>
                          ))}
                        </Select>
                      </label>
                    </div>
                  </div>
                ))}
                {!manualOnly && (
                  <label>
                    {L("Etikettenquelle", "Label source")}
                    <Select
                      value={manual ? "manual" : "fixture"}
                      onChange={(event) =>
                        setManual(event.currentTarget.value === "manual")
                      }
                    >
                      <option value="manual">
                        {L("Externes PDF-Etikett", "External PDF label")}
                      </option>
                      <option value="fixture">
                        {carriers.length
                          ? L("Test-Etikett", "Test label")
                          : L(
                              "Ursprünglicher Versanddienst",
                              "Original shipping service",
                            )}
                      </option>
                    </Select>
                  </label>
                )}
                <ReturnTransport
                  key={String(manual)}
                  carriers={carriers}
                  manual={manual}
                  L={L}
                />
              </fieldset>
              <FormActions>
                <Button
                  type="button"
                  variant="outline"
                  disabled={operation.busy}
                  onClick={close}
                >
                  {copy.cancel}
                </Button>
                <Button
                  type="submit"
                  disabled={
                    operation.busy ||
                    (!operation.retry &&
                      (!latest || eligible.length === 0 || resource.loading))
                  }
                >
                  {operation.busy
                    ? copy.busy
                    : operation.retry
                      ? copy.retry
                      : copy.save}
                </Button>
              </FormActions>
            </form>
          )}
        </Modal>
      )}
      {transition.dialog}
    </>
  );
}

function ReturnTransport({
  carriers,
  manual,
  L,
}: {
  carriers: Carrier[];
  manual: boolean;
  L: Localize;
}) {
  const fields: ActionField[] = [
    ...transportFields(L),
    {
      name: "returnCarrier",
      label: manual
        ? L("Dienstleistercode", "Carrier code")
        : L("Dienstleister", "Carrier"),
      options: manual
        ? undefined
        : [
            { value: "", label: L("Noch offen", "Not yet specified") },
            ...carriers.map(({ id, name }) => ({ value: id, label: name })),
          ],
    },
    { name: "returnService", label: L("Service", "Service") },
    {
      name: "returnWeight",
      label: L("Paketmasse in g", "Parcel weight in g"),
      type: "number",
      min: 1,
      max: 70000,
    },
    {
      name: "returnLength",
      label: L("Paketlänge in mm", "Parcel length in mm"),
      type: "number",
      min: 1,
      max: 3000,
    },
    {
      name: "returnWidth",
      label: L("Paketbreite in mm", "Parcel width in mm"),
      type: "number",
      min: 1,
      max: 3000,
    },
    {
      name: "returnHeight",
      label: L("Pakethöhe in mm", "Parcel height in mm"),
      type: "number",
      min: 1,
      max: 3000,
    },
  ];
  return (
    <details className="min-w-0" open={manual || undefined}>
      <summary className="min-h-[var(--ods-mobile-touch-target)] cursor-pointer py-[var(--ods-space-8)]">
        {L("Rücktransport", "Return transport")}
      </summary>
      <div className="grid gap-[var(--ods-space-12)] sm:grid-cols-3">
        {fields.map((field) => (
          <label key={field.name} className="grid min-w-0 gap-[var(--ods-space-4)]">
            {field.label}
            {field.options ? (
              <Select name={field.name} defaultValue="">
                {field.options.map(({ value, label }) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            ) : (
              <Input
                name={field.name}
                type={field.type}
                min={field.min}
                max={field.max}
                maxLength={250}
              />
            )}
          </label>
        ))}
      </div>
    </details>
  );
}
