import {
  studioSpans,
  type StudioField,
  type StudioText,
  type StudioView,
} from "./layout.ts";

const text = (de: string, en: string): StudioText => ({ de, en });
const modes = ["view", "edit"] as const;

function warehouseView(
  entity: "warehouse" | "warehouse_location",
  label: StudioText,
  options: readonly {
    key: string;
    label: StudioText;
    sample: string;
  }[],
): StudioView {
  const fields: StudioField[] = options.map(
    ({ key, label: fieldLabel, sample }) => ({
      id: `erp.${entity}.${key}`,
      module: "inventory",
      entity,
      label: fieldLabel,
      sample,
      category: label,
      control: "text",
      dataType: "string",
      binding: key,
      modes,
      requiredIn: [],
      readOnlyIn: modes,
      readPermission: "inventory.read",
      writePermission: null,
      introducedIn: 1,
      status: "active",
      defaultSpan: 6,
      allowedSpans: studioSpans,
    }),
  );
  return {
    key: `inventory.warehouses.${entity}.detail`,
    module: "inventory",
    entity,
    label,
    fields,
    modes,
    standardLayout: {
      schemaVersion: 1,
      nodes: fields.map((field) => ({
        id: field.binding,
        kind: "field",
        fieldId: field.id,
        span: field.defaultSpan,
      })),
    },
  };
}

export const warehouseDetailStudioView = warehouseView(
  "warehouse",
  text("Lagerdetails", "Warehouse details"),
  [
    { key: "type", label: text("Typ", "Type"), sample: "Standard" },
    {
      key: "siteLabel",
      label: text("Standort", "Site"),
      sample: "Sample site",
    },
    {
      key: "address",
      label: text("Adresse", "Address"),
      sample: "1 Example Street",
    },
    {
      key: "defaultLocation",
      label: text("Standardlagerplatz", "Default location"),
      sample: "A-01",
    },
  ],
);

export const warehouseLocationStudioView = warehouseView(
  "warehouse_location",
  text("Lagerplatzdetails", "Location details"),
  [
    {
      key: "volumeLitres",
      label: text("Volumen (l)", "Volume (L)"),
      sample: "650",
    },
    {
      key: "maxWeightKg",
      label: text("Maximalgewicht (kg)", "Maximum weight (kg)"),
      sample: "200",
    },
    {
      key: "saleEnabled",
      label: text("Für Verkauf freigegeben", "Enabled for sales"),
      sample: "Yes",
    },
    {
      key: "reservationEnabled",
      label: text("Für Reservierungen freigegeben", "Enabled for reservations"),
      sample: "Yes",
    },
  ],
);
