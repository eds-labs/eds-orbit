import { studioSpans, type StudioField, type StudioView } from "./layout.ts";

const label = { de: "Versandkostenprofil", en: "Shipping cost profile" };
const modes = ["view", "edit"] as const;
const fields: StudioField[] = [
  {
    binding: "name",
    label: { de: "Name", en: "Name" },
    sample: "Standard shipping",
  },
  {
    binding: "basis",
    label: { de: "Preisbasis", en: "Price basis" },
    sample: "Net",
  },
].map((field) => ({
  ...field,
  id: `erp.logistics.shipping_profile.${field.binding}`,
  module: "logistics",
  entity: "shipping_profile",
  category: label,
  control: "text",
  dataType: "string",
  modes,
  requiredIn: ["edit"],
  readOnlyIn: ["view"],
  readPermission: "logistics.settings",
  writePermission: "logistics.settings",
  introducedIn: 1,
  status: "active",
  defaultSpan: 6,
  allowedSpans: studioSpans,
}));

export const shippingProfileStudioView: StudioView = {
  key: "logistics.shipping.profile.details",
  module: "logistics",
  entity: "shipping_profile",
  label,
  fields,
  modes,
  standardLayout: {
    schemaVersion: 1,
    nodes: fields.map(({ binding, id, defaultSpan }) => ({
      id: binding,
      kind: "field",
      fieldId: id,
      span: defaultSpan,
    })),
  },
};
