"use client";

import { useState } from "react";
import { Input, Loading } from "@/components/ui/primitives";
import { ApiError, useResource } from "@/lib/api";
import { ResourceError } from "@/platform/ui/collection";
import type { ShipmentParcelLines } from "../../../../../packages/schemas/src/logistics-parcel-lines";

type Localize = (de: string, en: string) => string;
type ParcelLine = ShipmentParcelLines["items"][number];

export function useParcelLines(
  base: string,
  open: boolean,
  initialDeliveryId = "",
) {
  const [deliveryId, setDeliveryId] = useState(initialDeliveryId);
  const path =
    open && deliveryId
      ? `${base}/deliveries/${encodeURIComponent(deliveryId)}/parcel-lines`
      : null;
  const resource = useResource<ShipmentParcelLines>(path);
  const items =
    path && resource.path === path && !resource.loading && !resource.error
      ? resource.data?.items
      : undefined;
  return { deliveryId, setDeliveryId, items, resource, path };
}

function fieldName(line: ParcelLine) {
  return `parcel-line-${line.lineId}`;
}

export function readParcelLines(
  form: FormData,
  selection: ReturnType<typeof useParcelLines>,
  L: Localize,
) {
  if (!selection.items || form.get("deliveryId") !== selection.deliveryId) {
    throw new Error(
      L(
        "Die verfügbaren Paketpositionen sind noch nicht geladen.",
        "The available parcel positions have not loaded.",
      ),
    );
  }
  return readParcelQuantities(form, selection.items, L);
}

export function readParcelQuantities(
  form: FormData,
  items: ParcelLine[],
  L: Localize,
) {
  const picked = items.flatMap((line) => {
    const quantity = Number(form.get(fieldName(line)) || 0);
    if (
      !Number.isSafeInteger(quantity) ||
      quantity < 0 ||
      quantity > line.remainingQuantity
    )
      throw new Error(
        L(
          "Prüfe die Paketmenge gegen die verfügbare Menge.",
          "Check the parcel quantity against the remaining quantity.",
        ),
      );
    if (quantity > 0 && line.separateSetConflict)
      throw new Error(
        L(
          "Eine separat markierte Setkomponente kann so nicht versendet werden.",
          "A separately marked bundle component cannot be shipped in this parcel.",
        ),
      );
    return quantity > 0 ? [{ ...line, quantity }] : [];
  });
  if (!picked.length)
    throw new Error(
      L(
        "Wähle mindestens eine Paketposition.",
        "Select at least one parcel position.",
      ),
    );
  if (picked.length > 1 && picked.some((line) => line.separatelyShipped))
    throw new Error(
      L(
        "Separat zu versendende Positionen benötigen ein eigenes Paket.",
        "A separately shipped position needs its own parcel.",
      ),
    );
  return picked.map(({ lineId, quantity }) => ({ lineId, quantity }));
}

export function ParcelLines({
  deliveries,
  selection,
  fixedDelivery,
  previous,
  L,
}: {
  deliveries: { id: string; externalKey: string }[];
  selection: ReturnType<typeof useParcelLines>;
  fixedDelivery?: boolean;
  previous?: ReadonlyMap<string, number>;
  L: Localize;
}) {
  const { deliveryId, setDeliveryId, items, resource, path } = selection;
  return (
    <fieldset
      className="work-stack"
      aria-label={L("Paketpositionen", "Parcel positions")}
    >
      {fixedDelivery ? (
        <input type="hidden" name="deliveryId" value={deliveryId} />
      ) : (
        <label>
          {L("Lieferung", "Delivery")}
          <select
            name="deliveryId"
            className="input"
            value={deliveryId}
            onChange={(event) => setDeliveryId(event.currentTarget.value)}
            required
          >
            <option value="">
              {L("Lieferung auswählen", "Select delivery")}
            </option>
            {deliveries.map(({ id, externalKey }) => (
              <option value={id} key={id}>
                {externalKey}
              </option>
            ))}
          </select>
        </label>
      )}
      {path && resource.loading && <Loading />}
      {path && resource.errorPath === path && resource.error && (
        <ResourceError error={resource.error} retry={resource.refresh} />
      )}
      {items && !items.some((line) => line.remainingQuantity > 0) && (
        <p>
          {L(
            "Alle Liefermengen wurden Paketen zugewiesen.",
            "All delivered quantities have been assigned to parcels.",
          )}
        </p>
      )}
      {items && (
        <ParcelQuantityFields
          key={deliveryId}
          items={items}
          previous={previous}
          L={L}
        />
      )}
    </fieldset>
  );
}

export function ParcelQuantityFields({
  items,
  previous,
  L,
}: {
  items: ParcelLine[];
  previous?: ReadonlyMap<string, number>;
  L: Localize;
}) {
  const available = items.filter(
    (line) => line.remainingQuantity > 0 && !line.separateSetConflict,
  );
  const labels = new Intl.NumberFormat(L("de-DE", "en-GB"));
  return (
    <div className="work-stack min-w-0">
      {items.map((line, index) => {
        const description =
          line.description ?? `${L("Position", "Position")} ${index + 1}`;
        return (
          <div key={`${line.lineId}-${line.remainingQuantity}`}>
            <p className="[overflow-wrap:anywhere]">
              <strong>{description}</strong>
              {line.separatelyShipped &&
                ` · ${L("Separat versenden", "Ship separately")}`}
            </p>
            <p className="muted text-ods-body">
              {L("Geliefert", "Delivered")}{" "}
              {labels.format(line.deliveredQuantity)} ·{" "}
              {L("Zugewiesen", "Assigned")}{" "}
              {labels.format(line.assignedQuantity)} ·{" "}
              {L("Verfügbar", "Remaining")}{" "}
              {labels.format(line.remainingQuantity)} {line.unitCode}
            </p>
            {line.separateSetConflict && (
              <p>
                {L(
                  "Setkomponente muss separat versendet werden.",
                  "Bundle component must be shipped separately.",
                )}
              </p>
            )}
            {line.remainingQuantity > 0 && !line.separateSetConflict && (
              <label>
                {L("Paketmenge", "Parcel quantity")}
                <Input
                  aria-label={`${L("Paketmenge", "Parcel quantity")}: ${description}`}
                  name={fieldName(line)}
                  type="number"
                  min={0}
                  max={line.remainingQuantity}
                  step={1}
                  defaultValue={
                    previous
                      ? Math.min(
                          line.remainingQuantity,
                          previous.get(line.lineId) ?? 0,
                        )
                      : line.separatelyShipped && available.length > 1
                        ? 0
                        : line.remainingQuantity
                  }
                />
              </label>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function parcelLinesError(error: unknown, L: Localize): never {
  if (error instanceof ApiError) {
    if (error.code === "SHIPMENT_QUANTITY_EXCEEDED") {
      throw new Error(
        L(
          "Die verfügbare Menge hat sich geändert. Prüfe die Paketpositionen erneut.",
          "The remaining quantity changed. Check the parcel positions again.",
        ),
      );
    }
    if (error.code === "PARCEL_SEPARATE_ARTICLE_REQUIRED") {
      throw new Error(
        L(
          "Separat zu versendende Positionen benötigen ein eigenes Paket.",
          "A separately shipped position needs its own parcel.",
        ),
      );
    }
    if (error.code === "PARCEL_SEPARATE_SET_COMPONENT") {
      throw new Error(
        L(
          "Für eine Setkomponente ist ein separater Versand erforderlich. Prüfe das Set vor dem Versand.",
          "A bundle component requires separate shipping. Review the bundle before dispatch.",
        ),
      );
    }
  }
  throw error;
}
