"use client";

import { useState } from "react";
import Link from "next/link";
import { useWorkspace } from "@/components/workspace-context";
import { Button, Empty, Loading } from "@/components/ui/primitives";
import { ApiError, post, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import {
  ActionForm,
  formNumber,
  formText,
  type ActionField,
} from "@/platform/ui/action-form";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import type {
  DirectFulfillmentSummary,
  DirectLogisticsQueue,
} from "../../../../../packages/schemas/src/direct-fulfillment";
import { useFinanceAccess } from "./access";

type Localize = (de: string, en: string) => string;

function eventTime(form: FormData, fallback: string) {
  const local = formText(form, "occurredAt");
  return local ? new Date(local).toISOString() : fallback;
}

function dispatchError(error: unknown, L: Localize): never {
  if (error instanceof ApiError) {
    switch (error.code) {
      case "PRODUCT_OPERATION_BLOCKED":
      case "DROPSHIPPING_DESTINATION_BLOCKED":
        throw new Error(
          L(
            "Die aktuelle Lieferfreigabe oder eine Artikelregel sperrt den Versand.",
            "Current supplier approval or a product rule blocks dispatch.",
          ),
        );
      case "PRODUCT_OPERATION_INCOMPLETE":
        throw new Error(
          L(
            "Die Versandprüfung benötigt vollständige Transportnachweise.",
            "The dispatch check requires complete transport evidence.",
          ),
        );
      case "DIRECT_DISPATCH_TIME_INVALID":
        throw new Error(
          L(
            "Der Versandzeitpunkt muss zwischen der Einkaufsfreigabe und jetzt liegen.",
            "Enter a dispatch time between purchase release and now.",
          ),
        );
      case "VERSION_CONFLICT":
      case "RETRY_CONFLICT":
        throw new Error(
          L(
            "Der Auftrag wurde bereits geändert. Lade die Liste neu.",
            "This order has changed. Refresh the list.",
          ),
        );
    }
  }
  throw error;
}

function DispatchForm({
  item,
  submit,
  L,
}: {
  item: DirectFulfillmentSummary;
  submit: (suffix: string, body: unknown) => Promise<void>;
  L: Localize;
}) {
  const [withTransport, setWithTransport] = useState(false);
  const fields: ActionField[] = [
    {
      name: "carrier",
      label: L("Versanddienstleister (Kürzel)", "Carrier code"),
    },
    { name: "service", label: L("Versandservice", "Shipping service") },
    { name: "trackingNumber", label: L("Sendungsnummer", "Tracking number") },
    {
      name: "occurredAt",
      type: "datetime-local",
      required: false,
      label: L(
        "Versandzeitpunkt (optional, sonst jetzt)",
        "Dispatch time (optional, defaults to now)",
      ),
    },
    {
      name: "confirmed",
      type: "checkbox",
      label: L(
        "Der Lieferant hat die Sendung bestätigt.",
        "The supplier has confirmed dispatch.",
      ),
    },
  ];
  if (withTransport)
    fields.splice(
      4,
      0,
      {
        name: "mode",
        label: L("Transportart", "Transport mode"),
        options: [
          { value: "road", label: L("Straße", "Road") },
          { value: "rail", label: L("Bahn", "Rail") },
          { value: "air", label: L("Luft", "Air") },
          { value: "sea", label: L("See", "Sea") },
          {
            value: "inland_waterway",
            label: L("Binnenwasserstraße", "Inland waterway"),
          },
        ],
      },
      { name: "packaging", label: L("Verpackung", "Packaging") },
      {
        name: "condition",
        label: L("Zustand", "Condition"),
        options: [
          { value: "normal", label: L("Normal", "Normal") },
          { value: "damaged", label: L("Beschädigt", "Damaged") },
          { value: "defective", label: L("Defekt", "Defective") },
        ],
      },
      {
        name: "weightGrams",
        type: "number",
        min: 1,
        max: 70000,
        label: L("Gewicht (g)", "Weight (g)"),
      },
      {
        name: "lengthMm",
        type: "number",
        min: 1,
        max: 3000,
        label: L("Länge (mm)", "Length (mm)"),
      },
      {
        name: "widthMm",
        type: "number",
        min: 1,
        max: 3000,
        label: L("Breite (mm)", "Width (mm)"),
      },
      {
        name: "heightMm",
        type: "number",
        min: 1,
        max: 3000,
        label: L("Höhe (mm)", "Height (mm)"),
      },
    );
  return (
    <div className="work-stack">
      <label className="support-check">
        <input
          type="checkbox"
          checked={withTransport}
          onChange={(event) => setWithTransport(event.currentTarget.checked)}
        />
        {L("Transportnachweise erfassen", "Enter transport evidence")}
      </label>
      <ActionForm
        title={L("Lieferantenversand bestätigen", "Confirm supplier dispatch")}
        submit={L("Lieferantenversand erfassen", "Record supplier dispatch")}
        fields={fields}
        onSubmit={async (form, _key, requestedAt) => {
          const carrier = formText(form, "carrier").trim().toLowerCase();
          if (!/^[a-z0-9_-]{1,50}$/.test(carrier))
            throw new Error(
              L(
                "Gib ein Dienstleister-Kürzel aus Buchstaben, Ziffern, Bindestrichen oder Unterstrichen ein.",
                "Enter a carrier code with letters, digits, hyphens or underscores.",
              ),
            );
          const transport = withTransport
            ? {
                mode: formText(form, "mode"),
                packaging: formText(form, "packaging"),
                condition: formText(form, "condition"),
                weightGrams: formNumber(form, "weightGrams"),
                lengthMm: formNumber(form, "lengthMm"),
                widthMm: formNumber(form, "widthMm"),
                heightMm: formNumber(form, "heightMm"),
              }
            : undefined;
          await submit("dispatch", {
            expectedVersion: item.version,
            occurredAt: eventTime(form, requestedAt),
            carrier,
            service: formText(form, "service"),
            trackingNumber: formText(form, "trackingNumber"),
            transport,
          });
        }}
      />
    </div>
  );
}

function trackingLabel(state: string, L: Localize) {
  if (state === "in_transit") return L("Unterwegs", "In transit");
  if (state === "out_for_delivery")
    return L("In Zustellung", "Out for delivery");
  if (state === "delivered") return L("Zugestellt", "Delivered");
  return state;
}

export function SupplierDispatchView() {
  const { project, locale } = useWorkspace();
  const shell = useShell();
  const { write } = useFinanceAccess();
  const [page, setPage] = useState(1);
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const base = `/projects/${project.id}/fulfillment/dropshipping/logistics`;
  const queue = useResource<DirectLogisticsQueue>(`${base}?page=${page}`);
  const shipping = shell.hrefOf("logistics");
  return (
    <div className="support-page work-stack">
      <PageHead
        title={L("Lieferantenversand", "Supplier dispatch")}
        description={L(
          "Bestätigte Direktlieferungen und Sendungsstatus erfassen.",
          "Record confirmed direct shipments and tracking updates.",
        )}
      />
      <Link href={shipping}>
        {L("Versand und Retouren", "Shipping and returns")}
      </Link>
      {queue.loading && <Loading />}
      {queue.error && (
        <ResourceError error={queue.error} retry={queue.refresh} />
      )}
      {queue.data?.items.length === 0 && (
        <Empty
          title={L(
            "Keine Lieferantenaufträge für den Versand.",
            "No supplier orders ready for dispatch.",
          )}
        />
      )}
      {queue.data?.items.map((item) => {
        const submit = async (suffix: string, body: unknown) => {
          try {
            await post(`${base}/${item.id}/${suffix}`, body);
            queue.refresh();
          } catch (error) {
            dispatchError(error, L);
          }
        };
        return (
          <section className="panel work-stack" key={item.id}>
            <h2>
              {item.state === "released"
                ? L("Versand bereit", "Ready for dispatch")
                : L("Lieferant hat versendet", "Dispatched by supplier")}{" "}
              · {item.country}
            </h2>
            <p style={{ overflowWrap: "anywhere" }}>
              {L("Bestellreferenz", "Purchase reference")} {item.id}
            </p>
            {item.tracking && (
              <p style={{ overflowWrap: "anywhere" }} aria-live="polite">
                {item.tracking.carrier.toUpperCase()} · {item.tracking.number} ·{" "}
                {trackingLabel(item.tracking.state, L)}
                {item.tracking.lastEventAt &&
                  ` · ${new Date(item.tracking.lastEventAt).toLocaleString(locale)}`}
              </p>
            )}
            {write && item.state === "released" && (
              <details>
                <summary>{L("Versand erfassen", "Record dispatch")}</summary>
                <DispatchForm item={item} submit={submit} L={L} />
              </details>
            )}
            {write && item.tracking && item.tracking.state !== "delivered" && (
              <details>
                <summary>
                  {L("Sendungsstatus erfassen", "Record tracking status")}
                </summary>
                <ActionForm
                  title={L("Sendungsstatus erfassen", "Record tracking status")}
                  submit={L("Status speichern", "Save tracking update")}
                  fields={[
                    {
                      name: "state",
                      label: L("Neuer Status", "New status"),
                      options: [
                        ...(item.tracking.state === "in_transit"
                          ? [
                              {
                                value: "out_for_delivery",
                                label: L("In Zustellung", "Out for delivery"),
                              },
                            ]
                          : []),
                        {
                          value: "delivered",
                          label: L("Zugestellt", "Delivered"),
                        },
                      ],
                    },
                    {
                      name: "occurredAt",
                      type: "datetime-local",
                      required: false,
                      label: L(
                        "Ereigniszeitpunkt (optional, sonst jetzt)",
                        "Event time (optional, defaults to now)",
                      ),
                    },
                  ]}
                  onSubmit={(form, requestKey, requestedAt) =>
                    submit("tracking", {
                      externalKey: requestKey,
                      state: formText(form, "state"),
                      occurredAt: eventTime(form, requestedAt),
                    })
                  }
                />
              </details>
            )}
          </section>
        );
      })}
      {(page > 1 || queue.data?.hasNextPage) && (
        <div className="wrap">
          <Button
            variant="outline"
            type="button"
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
          >
            {L("Zurück", "Previous")}
          </Button>
          <Button
            variant="outline"
            type="button"
            disabled={!queue.data?.hasNextPage}
            onClick={() => setPage(page + 1)}
          >
            {L("Weiter", "Next")}
          </Button>
        </div>
      )}
    </div>
  );
}
