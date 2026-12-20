"use client";

import { useState, type FormEvent } from "react";
import { Alert, Button, Modal } from "@/components/ui/primitives";
import { ApiError, useMutation } from "@/lib/api";
import {
  locationZones,
  saveStockLocation,
  saveWarehouse,
  warehouseTypes,
  type LocationFields,
  type StockLocation,
  type Warehouse,
  type WarehouseCatalog,
  type WarehouseFields,
} from "./warehouse-api";

type Localize = (de: string, en: string) => string;

export function warehouseError(error: unknown, L: Localize) {
  switch (error instanceof ApiError ? error.code : null) {
    case "VERSION_CONFLICT":
      return L(
        "Die Daten wurden geändert. Schließe das Formular und lade sie neu.",
        "This record changed. Close the form and reload it.",
      );
    case "WAREHOUSE_OCCUPIED":
    case "STOCK_LOCATION_OCCUPIED":
      return L(
        "Bestand oder Reservierungen verhindern die Deaktivierung.",
        "Stock or reservations prevent deactivation.",
      );
    case "STOCK_LOCATION_CYCLE":
      return L(
        "Diese Auswahl erzeugt einen Kreis in der Platzhierarchie.",
        "This choice creates a cycle in the location hierarchy.",
      );
    case "WAREHOUSE_CODE_CONFLICT":
    case "STOCK_LOCATION_CODE_CONFLICT":
      return L(
        "Die Nummer ist bereits vergeben.",
        "This code is already in use.",
      );
    case "STOCK_LOCATION_BARCODE_CONFLICT":
      return L(
        "Der Barcode ist bereits vergeben.",
        "This barcode is already in use.",
      );
    case "STOCK_LOCATION_UNAVAILABLE":
      return L(
        "Der ausgewählte Lagerplatz ist nicht verfügbar.",
        "The selected location is unavailable.",
      );
    default:
      return L(
        "Die Änderung konnte nicht gespeichert werden.",
        "The change could not be saved.",
      );
  }
}

export function warehouseTypeName(value: WarehouseFields["type"], L: Localize) {
  return {
    standard: L("Standard", "Standard"),
    external: L("Außenlager", "External"),
    fba: "FBA",
    dropship: "Dropshipping",
    returns: L("Retourenlager", "Returns"),
  }[value];
}
export function locationZoneName(
  value: NonNullable<LocationFields["zone"]>,
  L: Localize,
) {
  return {
    storage: L("Lagerung", "Storage"),
    receiving: L("Wareneingang", "Receiving"),
    shipping: L("Warenausgang", "Shipping"),
    picking: L("Kommissionierung", "Picking"),
    quarantine: L("Quarantäne", "Quarantine"),
  }[value];
}

export type WarehouseEditorTarget =
  | { kind: "warehouse"; record: Warehouse | null }
  | { kind: "location"; warehouseId: string; record: StockLocation | null };

export function WarehouseEditor({
  base,
  target,
  locations,
  L,
  onClose,
  onSaved,
}: {
  base: string;
  target: WarehouseEditorTarget;
  locations: StockLocation[];
  L: Localize;
  onClose: () => void;
  onSaved: (catalog: WarehouseCatalog, id: string) => void;
}) {
  const { record } = target;
  const [submittedId, setSubmittedId] = useState<string>();
  const mutation = useMutation();
  const warehouse = target.kind === "warehouse";
  const location = target.kind === "location" ? target.record : null;
  const warehouseRecord = target.kind === "warehouse" ? target.record : null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const value = (key: string) => String(fields.get(key) ?? "").trim();
    const nullable = (key: string) => value(key) || null;
    const decimal = (key: string) => (value(key) ? Number(value(key)) : null);
    const id = record?.id ?? submittedId ?? crypto.randomUUID();
    setSubmittedId(id);
    const common = {
      code: value("code"),
      name: value("name"),
      active: fields.has("active"),
    };
    const catalog = await mutation.run(async () => {
      try {
        return target.kind === "warehouse"
          ? await saveWarehouse(
              base,
              {
                ...common,
                type: value("type") as WarehouseFields["type"],
                address: nullable("address"),
                siteLabel: nullable("siteLabel"),
              },
              id,
              record?.version,
            )
          : await saveStockLocation(
              base,
              target.warehouseId,
              {
                ...common,
                parentId: nullable("parentId"),
                zone: nullable("zone") as LocationFields["zone"],
                barcode: nullable("barcode"),
                volumeLitres: decimal("volumeLitres"),
                maxWeightKg: decimal("maxWeightKg"),
                saleEnabled: fields.has("saleEnabled"),
                reservationEnabled: fields.has("reservationEnabled"),
              },
              id,
              record?.version,
            );
      } catch (error) {
        throw new Error(warehouseError(error, L));
      }
    });
    if (catalog) onSaved(catalog, id);
  }

  return (
    <Modal
      title={
        warehouse
          ? record
            ? L("Lager bearbeiten", "Edit warehouse")
            : L("Lager anlegen", "Create warehouse")
          : record
            ? L("Lagerplatz bearbeiten", "Edit location")
            : L("Lagerplatz anlegen", "Create location")
      }
      onClose={() => {
        if (!mutation.pending) onClose();
      }}
    >
      <form className="grid gap-3" onSubmit={(event) => void submit(event)}>
        <fieldset disabled={mutation.pending} className="grid min-w-0 gap-3">
          <label className="field-label">
            {L("Nummer", "Code")}
            <input
              className="input"
              name="code"
              required
              maxLength={80}
              defaultValue={record?.code}
            />
          </label>
          <label className="field-label">
            {L("Name", "Name")}
            <input
              className="input"
              name="name"
              required
              maxLength={160}
              defaultValue={record?.name}
            />
          </label>
          {warehouse ? (
            <>
              <label className="field-label">
                {L("Typ", "Type")}
                <select
                  className="input"
                  name="type"
                  defaultValue={warehouseRecord?.type ?? "standard"}
                >
                  {warehouseTypes.map((type) => (
                    <option key={type} value={type}>
                      {warehouseTypeName(type, L)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field-label">
                {L("Standort", "Site")}
                <input
                  className="input"
                  name="siteLabel"
                  maxLength={160}
                  defaultValue={warehouseRecord?.siteLabel ?? ""}
                />
              </label>
              <label className="field-label">
                {L("Adresse", "Address")}
                <textarea
                  className="input"
                  name="address"
                  maxLength={1000}
                  defaultValue={warehouseRecord?.address ?? ""}
                />
              </label>
            </>
          ) : (
            <>
              <label className="field-label">
                {L("Übergeordneter Platz", "Parent location")}
                <select
                  className="input"
                  name="parentId"
                  defaultValue={location?.parentId ?? ""}
                >
                  <option value="">{L("Keiner", "None")}</option>
                  {locations
                    .filter(({ id }) => id !== location?.id)
                    .map(({ id, code, name }) => (
                      <option key={id} value={id}>
                        {code} · {name}
                      </option>
                    ))}
                </select>
              </label>
              <label className="field-label">
                {L("Zone", "Zone")}
                <select
                  className="input"
                  name="zone"
                  defaultValue={location?.zone ?? ""}
                >
                  <option value="">{L("Keine", "None")}</option>
                  {locationZones.map((zone) => (
                    <option key={zone} value={zone}>
                      {locationZoneName(zone, L)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field-label">
                {L("Barcode", "Barcode")}
                <input
                  className="input"
                  name="barcode"
                  maxLength={120}
                  defaultValue={location?.barcode ?? ""}
                />
              </label>
              <label className="field-label">
                {L("Volumen (l)", "Volume (L)")}
                <input
                  className="input"
                  name="volumeLitres"
                  type="number"
                  step="0.000001"
                  min="0.000001"
                  max="1000000000"
                  defaultValue={location?.volumeLitres ?? ""}
                />
              </label>
              <label className="field-label">
                {L("Maximalgewicht (kg)", "Maximum weight (kg)")}
                <input
                  className="input"
                  name="maxWeightKg"
                  type="number"
                  step="0.000001"
                  min="0.000001"
                  max="1000000000"
                  defaultValue={location?.maxWeightKg ?? ""}
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  name="saleEnabled"
                  defaultChecked={location?.saleEnabled ?? true}
                />{" "}
                {L("Für Verkauf freigegeben", "Enabled for sales")}
              </label>
              <label>
                <input
                  type="checkbox"
                  name="reservationEnabled"
                  defaultChecked={location?.reservationEnabled ?? true}
                />{" "}
                {L(
                  "Für Reservierungen freigegeben",
                  "Enabled for reservations",
                )}
              </label>
            </>
          )}
          <label>
            <input
              type="checkbox"
              name="active"
              defaultChecked={record?.active ?? true}
            />{" "}
            {L("Aktiv", "Active")}
          </label>
        </fieldset>
        {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={mutation.pending}>
            {L("Speichern", "Save")}
          </Button>
          <Button
            variant="outline"
            type="button"
            disabled={mutation.pending}
            onClick={onClose}
          >
            {L("Abbrechen", "Cancel")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
