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

function quantityDetail(error: unknown, field: string, locale: Locale) {
  if (
    !(error instanceof ApiError) ||
    !error.detail ||
    typeof error.detail !== "object"
  )
    return null;
  const value = (error.detail as Record<string, unknown>)[field];
  if (typeof value !== "string" || !/^\d{1,12}(?:\.\d{1,6})?$/.test(value))
    return null;
  return locale === "de" ? value.replace(".", ",") : value;
}

export function purchasingError(error: unknown, locale: Locale) {
  const L = label(locale);
  const code = error instanceof ApiError ? error.code : "";
  switch (code) {
    case "PURCHASE_DELIVERY_TERM_CHANGED":
    case "PURCHASE_DELIVERY_TERM_UNAVAILABLE":
      return L(
        "Die Lieferbedingungen haben sich geändert oder sind nicht mehr aktiv. Prüfe deine Auswahl erneut.",
        "Delivery terms changed or are no longer active. Review your selection again.",
      );
    case "DELIVERY_TERM_CODE_TAKEN":
      return L(
        "Dieser Code wird bereits für Lieferbedingungen verwendet.",
        "This delivery terms code is already in use.",
      );
    case "SUPPLIER_DOCUMENT_CHANGED":
      return L(
        "Die Bestellkontakte oder Adressen haben sich geändert. Prüfe deine Auswahl erneut.",
        "The order contacts or supplier addresses changed. Review your selection again.",
      );
    case "PURCHASE_REPLACEMENT_LIMIT":
      return L(
        "Die Menge überschreitet die noch freigebbare Retourenmenge.",
        "The quantity exceeds the amount available to approve for replacement.",
      );
    case "PURCHASE_REPLACEMENT_OVER_RECEIPT":
      return L(
        "Die Menge überschreitet die offene Ersatzmenge.",
        "The quantity exceeds the remaining replacement amount.",
      );
    case "SUPPLIER_RETURN_EXCEEDS_RECEIPT":
      return L(
        "Die Menge überschreitet die rückgabefähige Menge.",
        "The quantity exceeds the amount available to return.",
      );
    case "STOCK_UNAVAILABLE":
      return L(
        "Am ursprünglichen Lagerplatz ist nicht genug freier Bestand verfügbar.",
        "There is insufficient unreserved stock at the original position.",
      );
    case "PURCHASE_ORDER_NOT_OPEN":
      return L(
        "Die Bestellung hat keine offene Restmenge mehr.",
        "The order has no outstanding quantity.",
      );
    case "PURCHASE_ORDER_CANCELLED":
      return L(
        "Die offene Restmenge der Bestellung wurde storniert.",
        "The order's outstanding quantity has been cancelled.",
      );
    case "PURCHASE_OVER_RECEIPT":
      return L(
        "Die Menge überschreitet die offene Restmenge.",
        "The quantity exceeds the remaining amount.",
      );
    case "PURCHASE_MINIMUM_QUANTITY": {
      const minimum = quantityDetail(error, "minOrderQuantity", locale);
      return minimum
        ? L(
            `Die Mindestbestellmenge beträgt ${minimum} in der gewählten Einkaufseinheit.`,
            `The minimum order quantity is ${minimum} in the selected purchasing unit.`,
          )
        : L(
            "Die Menge unterschreitet die Mindestbestellmenge.",
            "The quantity is below the minimum order quantity.",
          );
    }
    case "PURCHASE_ORDER_MULTIPLE": {
      const multiple = quantityDetail(error, "orderMultiple", locale);
      return multiple
        ? L(
            `Bestelle ein Vielfaches von ${multiple} in der gewählten Einkaufseinheit.`,
            `Order a multiple of ${multiple} in the selected purchasing unit.`,
          )
        : L(
            "Die Menge muss ein gültiges Bestellvielfaches sein.",
            "The quantity must be a valid order multiple.",
          );
    }
    case "PURCHASE_QUANTITY_INCOMPATIBLE":
      return L(
        "Die Menge lässt sich nicht in ganze Lagereinheiten umrechnen.",
        "The quantity does not convert to whole stock units.",
      );
    case "PURCHASE_POSITION_INCOMPATIBLE":
      return L(
        "Der Lagerplatz gehört nicht zum bestellten Artikel.",
        "The stock position does not belong to the ordered item.",
      );
    case "ORDER_DRAFT_ISSUED":
      return L(
        "Dieser Entwurf wurde bereits freigegeben.",
        "This draft has already been approved.",
      );
    case "SUPPLIER_RETURN_COUNTRY_INVALID":
    case "PURCHASE_SHIP_TO_COUNTRY_INVALID":
      return L(
        "Verwende einen gültigen zweistelligen Ländercode.",
        "Use a valid two-letter country code.",
      );
    case "SOURCE_PRICE_CHANGED":
    case "PAYMENT_CONDITION_CHANGED":
    case "SUPPLIER_SOURCE_INACTIVE":
      return L(
        "Die Beschaffungsgrundlage hat sich geändert. Prüfe Quelle, Preis und Konditionen vor einer erneuten Freigabe.",
        "The purchasing data has changed. Check the source, price and payment terms before approving another draft.",
      );
    case "FINANCE_DISABLED":
      return L(
        "Zahlungskonditionen sind verfügbar, sobald Finance für dieses Projekt aktiv ist.",
        "Payment conditions are available when Finance is enabled for this project.",
      );
    case "PAYMENT_CONDITION_UNAVAILABLE":
    case "PAYMENT_CONDITION_KIND_MISMATCH":
      return L(
        "Die Zahlungskondition ist für diese Auswahl nicht gültig. Wähle eine verfügbare Kondition.",
        "The payment condition is invalid for this selection. Choose an available condition.",
      );
    case "RETRY_CONFLICT":
      return L(
        "Diese Anfrage wurde bereits mit anderen Angaben verarbeitet. Prüfe die vorhandene Bestellung oder den Wareneingang.",
        "This request was already processed with different details. Check the existing order or receipt.",
      );
    case "PRICE_PUBLICATION_REQUEST_CONFLICT":
      return L(
        "Diese Veröffentlichung wurde bereits mit anderen Angaben verarbeitet. Prüfe die vorhandene Preisrevision.",
        "This publication was already processed with different details. Review the existing price revision.",
      );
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
    case "SUPPLIER_PACKAGING_UNIT_UNAVAILABLE":
      return L(
        "Die Verpackungseinheit ist für diesen Artikel nicht zum Einkauf zugelassen.",
        "The packaging unit is not available for purchasing this item.",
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
    case "PARTNER_BLOCKED":
      return L(
        "Der Geschäftspartner ist für neue Bestellungen gesperrt.",
        "This business partner is blocked from new purchase orders.",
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
