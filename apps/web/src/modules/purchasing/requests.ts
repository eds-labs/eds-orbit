import { useResource } from "@/lib/api";
import { ApiError } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type { TableView } from "@/platform/ui/record-workspace";
import type { Supplier } from "../../../../../packages/schemas/src/purchasing";

export type Column = keyof Pick<
  Supplier,
  "name" | "number" | "groupName" | "active" | "ownCustomerNumber"
>;
export type Page<Row> = {
  items: Row[];
  total: number;
  page: number;
  pageSize: number;
};

export const defaultView: TableView<Column> = {
  columns: [
    { id: "number", visible: true, width: 120 },
    { id: "name", visible: true, width: 240 },
    { id: "groupName", visible: true, width: 180 },
    { id: "active", visible: true, width: 125 },
    { id: "ownCustomerNumber", visible: false, width: 180 },
  ],
  sort: { id: "name", direction: "asc" },
};

export function label(locale: Locale) {
  return (de: string, en: string) => (locale === "de" ? de : en);
}

export function purchasingError(error: unknown, locale: Locale) {
  const L = label(locale);
  const code = error instanceof ApiError ? error.code : "";
  switch (code) {
    case "VERSION_CONFLICT":
      return L(
        "Die gespeicherte Version hat sich geändert. Prüfe deinen Entwurf und lade den Datensatz bei Bedarf neu.",
        "The saved record has changed. Review your draft and reload the record when ready.",
      );
    case "INVENTORY_UNIT_INCOMPATIBLE":
      return L(
        "Die gewählte Einkaufseinheit ist für diesen Artikel nicht verfügbar.",
        "The purchasing unit is unavailable for this item.",
      );
    case "CURRENCY_UNSUPPORTED":
      return L(
        "Diese Währung wird nicht unterstützt.",
        "This currency is unsupported.",
      );
    case "SOURCE_PREFERENCE_CONFLICT":
      return L(
        "Die bevorzugte Bezugsquelle wurde geändert. Öffne den Editor erneut.",
        "The preferred source has changed. Reopen the editor.",
      );
    case "SUPPLIER_ARTICLE_ALREADY_LINKED":
      return L(
        "Dieser Artikel ist dem Lieferanten bereits zugeordnet.",
        "This item is already assigned to the supplier.",
      );
    case "SUPPLIER_SKU_CONFLICT":
      return L(
        "Die Lieferantenartikelnummer ist bereits vergeben.",
        "This supplier item number is already in use.",
      );
    case "SUPPLIER_ARCHIVED":
      return L("Der Lieferant ist archiviert.", "This supplier is archived.");
    case "INVENTORY_DISABLED":
      return L(
        "Die Warenwirtschaft ist für diese Bezugsquellenaktion nicht verfügbar.",
        "Inventory is unavailable for this source operation.",
      );
    case "PARTNER_NAME_CONFLICT":
      return L(
        "Ein ähnlich benannter Geschäftspartner existiert bereits. Wähle den vorhandenen Partner oder bestätige einen neuen.",
        "A similarly named business partner exists. Select that partner or confirm that this is a new one.",
      );
    case "SUPPLIER_ALREADY_REGISTERED":
      return L(
        "Dieser Geschäftspartner ist bereits als Lieferant registriert.",
        "This business partner already has a supplier profile.",
      );
    case "SUPPLIER_GROUP_ARCHIVED":
      return L(
        "Die Gruppe ist archiviert. Wähle eine aktive Gruppe.",
        "This group is archived. Choose an active group.",
      );
    case "SUPPLIER_GROUP_CODE_CONFLICT":
      return L(
        "Der Gruppencode ist bereits vergeben.",
        "This group code is already in use.",
      );
    default:
      if (error instanceof ApiError && error.status === 403)
        return L(
          "Deine Berechtigung für diese Aktion fehlt.",
          "You lack permission for this action.",
        );
      if (error instanceof ApiError && error.status === 404)
        return L(
          "Der Datensatz oder Einkauf ist nicht verfügbar.",
          "This record or Purchasing is unavailable.",
        );
      return L(
        "Die Anfrage konnte nicht verarbeitet werden.",
        "The request could not be completed.",
      );
  }
}

export function useScopedResource<T>(path: string | null) {
  const result = useResource<T>(path);
  return {
    ...result,
    data: path && result.path === path ? result.data : null,
    error: path && result.errorPath === path ? result.error : null,
  };
}
