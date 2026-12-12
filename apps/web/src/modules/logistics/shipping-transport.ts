import { formText as t, type ActionField } from "@/platform/ui/action-form";

type Localize = (de: string, en: string) => string;

export function transportFields(L: Localize): ActionField[] {
  return [
    {
      name: "transportMode",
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
      required: false,
      label: L("Verpackung", "Packaging"),
    },
    {
      name: "transportCondition",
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
