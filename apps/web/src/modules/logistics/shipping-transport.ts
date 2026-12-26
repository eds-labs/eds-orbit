import { formText as t, type ActionField } from "@/platform/ui/action-form";
import type { ShipmentInput } from "../../../../../packages/schemas/src/customer-shipping";

type Localize = (de: string, en: string) => string;

export function transportFields(
  L: Localize,
  values?: ShipmentInput["parcel"]["transport"],
): ActionField[] {
  return [
    {
      name: "transportMode",
      value: values?.mode,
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
      value: values?.packaging,
      required: false,
      label: L("Verpackung", "Packaging"),
    },
    {
      name: "transportCondition",
      value: values?.condition,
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

export function transportFromForm(form: FormData) {
  const mode = t(form, "transportMode");
  const packaging = t(form, "transportPackaging");
  const condition = t(form, "transportCondition");
  return mode || packaging || condition
    ? { mode, packaging, condition }
    : undefined;
}

export function parcelTransportFromForm(form: FormData, L: Localize) {
  const transport = transportFromForm(form);
  if (!transport) return undefined;
  const { mode, condition } = transport;
  const packaging = transport.packaging.trim();
  if (!mode && !packaging && !condition) return undefined;
  if (!mode || !packaging || !condition) {
    const missingLabels = transportFields(L)
      .filter(({ name }) => !t(form, name).trim())
      .map(({ label }) => label);
    const missing = new Intl.ListFormat(L("de", "en")).format(missingLabels);
    throw new Error(
      L(
        `Ergänze ${missing}, um die Transportangaben zu vervollständigen.`,
        `Enter ${missing} to complete the transport details.`,
      ),
    );
  }
  return { mode, packaging, condition };
}
