import { studioSpans, type StudioField, type StudioText, type StudioView } from "./layout.ts";

const text = (de: string, en: string): StudioText => ({ de, en });
const modes = ["view"] as const;
type Metadata = readonly [binding: string, label: StudioText, sample: string];

function commerceDetail(entity: string, label: StudioText, metadata: readonly Metadata[]): StudioView {
  const fields: StudioField[] = metadata.map(([binding, fieldLabel, sample]) => ({
    id: `erp.commerce.${entity}.${binding}`,
    module: "commerce",
    entity,
    label: fieldLabel,
    sample,
    category: label,
    control: "text",
    dataType: "string",
    binding,
    modes,
    requiredIn: [],
    readOnlyIn: modes,
    readPermission: "commerce.read",
    writePermission: null,
    introducedIn: 1,
    status: "active",
    defaultSpan: 6,
    allowedSpans: studioSpans,
  }));
  return {
    key: `commerce.${entity}.detail`,
    module: "commerce",
    entity,
    label,
    fields,
    modes,
    standardLayout: {
      schemaVersion: 1,
      nodes: fields.map((field) => ({ id: field.binding, kind: "field", fieldId: field.id, span: field.defaultSpan })),
    },
  };
}

const declared: Metadata = ["capabilities", text("Gemeldete Fähigkeiten", "Declared capabilities"), "channel.read"];
export const commerceStudioDetails = {
  installations: commerceDetail("installations", text("Installationsdetails", "Installation details"), [
    ["description", text("Beschreibung", "Description"), "Example connector"],
    ["connectorType", text("Connector-Typ", "Connector type"), "example"],
    ["connectorVersion", text("Connector-Version", "Connector version"), "1.0.0"],
    ["apiVersion", text("API-Version", "API version"), "v1"],
    ["lastSeenAt", text("Letzte Verbindung", "Last connection"), "2026-12-27 14:30"],
    declared,
  ]),
  accounts: commerceDetail("accounts", text("Plattformkontodetails", "Platform account details"), [
    ["platformType", text("Plattformtyp", "Platform type"), "example"],
    ["providerNamespace", text("Provider-Instanz", "Provider instance"), "tenant.example"],
    ["externalAccountId", text("Externe Konto-ID", "External account ID"), "account-01"],
    ["lastSuccessAt", text("Letzter Abgleich", "Last synchronization"), "2026-12-27 14:30"],
  ]),
  channels: commerceDetail("channels", text("Verkaufskanaldetails", "Sales channel details"), [
    ["externalChannelId", text("Externe Kanal-ID", "External channel ID"), "channel-01"],
    ["locale", text("Sprache", "Language"), "de-DE"],
    ["currency", text("Währung", "Currency"), "EUR"],
    ["lastAttemptAt", text("Letzter Abgleichversuch", "Last attempted synchronization"), "2026-12-27 14:30"],
    ["lastSuccessAt", text("Letzter erfolgreicher Abgleich", "Last successful synchronization"), "2026-12-27 14:10"],
    ["nextRetryAt", text("Nächster Versuch", "Next retry"), "2026-12-27 14:31"],
    declared,
  ]),
};
