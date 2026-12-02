import { ApiError } from "@/lib/api";
import type { Locale } from "@/lib/i18n";

export function variantErrorText(error: unknown, locale: Locale) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  if (!(error instanceof ApiError))
    return L(
      "Die Antwort ist ausgeblieben. Prüfe die Gruppe oder wiederhole denselben Auftrag.",
      "No response was received. Check the group or retry the same request.",
    );
  switch (error.code) {
    case "INVENTORY_VARIANT_GROUP_CODE_CONFLICT":
      return L(
        "Dieser Gruppencode ist bereits vergeben.",
        "This group code is already in use.",
      );
    case "INVENTORY_VARIANT_COMBINATION_CONFLICT":
      return L(
        "Eine Kombination gehört bereits zu einem Artikel mit einer anderen SKU. Aktualisiere die Vorschau.",
        "A combination already belongs to an article with a different SKU. Refresh the preview.",
      );
    case "INVENTORY_VARIANT_AXES_INVALID":
    case "INVENTORY_VARIANT_OPTIONS_INVALID":
      return L(
        "Mindestens ein Merkmal oder eine Option ist für diese Gruppe ungültig. Lade die Gruppe neu und prüfe deine Auswahl.",
        "At least one attribute or option is invalid for this group. Reload the group and review your selection.",
      );
    case "INVENTORY_VARIANT_GROUP_INACTIVE":
      return L(
        "Diese Variantengruppe ist archiviert.",
        "This variant group is archived.",
      );
    case "INVENTORY_VARIANT_VERSION_CONFLICT":
      return L(
        "Die Variantengruppe wurde geändert. Lade sie neu und prüfe die Änderungen.",
        "The variant group changed. Reload it and review the changes.",
      );
    case "INVENTORY_VARIANT_LIMIT":
      return L(
        "Wähle höchstens 100 Kombinationen je Vorschau.",
        "Choose at most 100 combinations per preview.",
      );
    case "INVENTORY_SKU_CONFLICT":
      return L(
        "Mindestens eine SKU ist bereits vergeben.",
        "At least one SKU is already in use.",
      );
    case "INVENTORY_GTIN_CONFLICT":
      return L(
        "Mindestens eine EAN oder GTIN ist bereits vergeben.",
        "At least one EAN or GTIN is already in use.",
      );
    case "INVENTORY_IDENTIFIER_CONFLICT":
      return L(
        "Eine SKU oder GTIN ist bereits als Artikelkennung vergeben.",
        "A SKU or GTIN is already used as an article identifier.",
      );
    case "INVENTORY_UNIT_NOT_FOUND":
    case "INVENTORY_UNIT_INVALID":
      return L(
        "Die gewählte Einheit ist nicht verfügbar.",
        "The selected unit is unavailable.",
      );
    case "INVENTORY_GTIN_INVALID":
      return L(
        "Prüfe Länge und Prüfziffer der eingegebenen GTIN.",
        "Check the length and check digit of each GTIN.",
      );
    default:
      if ([401, 403, 404].includes(error.status))
        return L(
          "Diese Aktion ist für deine Rolle oder dieses Projekt nicht verfügbar.",
          "This action is unavailable for your role or project.",
        );
      return L(
        "Die Aktion konnte nicht abgeschlossen werden.",
        "The action could not be completed.",
      );
  }
}
