import { post, put } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type { BomView } from "../../../../../packages/schemas/src/inventory-bundles.ts";

export type { BomView };
export type BomVersion = BomView["versions"][number];
export type BomComponent = BomVersion["components"][number];
export type BundleStatus = "active" | "draft" | "missing" | "expired";
export type BundleSummary = {
  status: BundleStatus;
  componentCount: number;
  available: number | null;
  missingComponents: number | null;
  cost: null;
};
export type BomUsage = {
  items: {
    articleId: string;
    sku: string;
    name: string;
    lifecycle: "draft" | "active" | "discontinued" | "inactive" | "archived";
    version: number;
    quantity: string;
    unitCode: string;
  }[];
};
export type BomInput = {
  version?: number;
  description: string | null;
  validUntil: string | null;
  components: {
    id?: string;
    articleId: string;
    quantity: string;
    unitCode: string;
    note: string | null;
  }[];
};
export type BundleFilters = {
  bundleStatus?: BundleStatus;
  bundleMissingComponents?: boolean;
};
export const bundleColumns = [
  "bundleStatus",
  "bundleComponentCount",
  "bundleAvailable",
  "bundleMissingComponents",
  "bundleCost",
] as const;

export const bundlePath = (base: string, articleId: string) =>
  base + "/articles/" + encodeURIComponent(articleId) + "/bom";

export const bundleViewPath = (
  base: string,
  articleId: string,
  location: string,
) =>
  bundlePath(base, articleId) +
  (location ? "?" + new URLSearchParams({ location }) : "");

export const saveBundle = (base: string, articleId: string, data: BomInput) =>
  put<BomView>(bundlePath(base, articleId), data);

export const activateBundle = (
  base: string,
  articleId: string,
  version: number,
) => post<BomView>(bundlePath(base, articleId) + "/activate", { version });

export function bundleStatusLabel(
  status: BundleStatus | "historical",
  locale: Locale,
) {
  return {
    active: { de: "Aktiv", en: "Active" },
    draft: { de: "Entwurf", en: "Draft" },
    expired: { de: "Abgelaufen", en: "Expired" },
    historical: { de: "Historisch", en: "Historical" },
    missing: { de: "Fehlt", en: "Missing" },
  }[status][locale];
}

export function bundleMessage(code: string, locale: Locale) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const messages: Record<string, string> = {
    INVENTORY_BOM_REVISION_CONFLICT: L(
      "Die Stückliste wurde inzwischen geändert. Dein Entwurf ist erhalten.",
      "The bill of materials changed while you were editing. Your draft is still here.",
    ),
    INVENTORY_BOM_COMPONENT_INELIGIBLE: L(
      "Wähle einen zulässigen bestandsgeführten Artikel als Komponente.",
      "Choose an eligible stock-tracked item as a component.",
    ),
    INVENTORY_BOM_COMPONENT_QUANTITY: L(
      "Gib eine positive Menge ein, die sich exakt in ganze Bestandseinheiten umrechnen lässt.",
      "Enter a positive quantity that converts exactly to whole stock units.",
    ),
    INVENTORY_BOM_COMPONENT_UNIT: L(
      "Wähle eine für diese Komponente eingerichtete Mengeneinheit.",
      "Choose a unit configured for this component.",
    ),
    INVENTORY_BOM_DUPLICATE_COMPONENT: L(
      "Eine Komponente darf nur einmal in der Stückliste vorkommen.",
      "A component can appear only once in the bill of materials.",
    ),
    INVENTORY_BOM_COMPONENT_REQUIRED: L(
      "Füge mindestens eine Komponente hinzu.",
      "Add at least one component.",
    ),
    INVENTORY_BOM_COMPONENT_NOT_FOUND: L(
      "Die ausgewählte Komponente ist nicht mehr verfügbar.",
      "The selected component is no longer available.",
    ),
    INVENTORY_BOM_UNIT_CHANGED: L(
      "Die Einheiten einer Komponente wurden geändert. Prüfe die Mengen und speichere den Entwurf erneut.",
      "A component’s units changed. Review the quantities and save the draft again.",
    ),
    INVENTORY_BOM_EXPIRED: L(
      "Wähle ein aktuelles Gültigkeitsende.",
      "Choose a current validity end date.",
    ),
    INVENTORY_BOM_ARCHIVED: L(
      "Stelle den archivierten Setartikel wieder her, um eine Version zu aktivieren.",
      "Restore the archived bundle item to activate a version.",
    ),
    VALIDATION_FAILED: L(
      "Prüfe Mengen, Einheiten und Gültigkeit.",
      "Review quantities, units and validity.",
    ),
  };
  return (
    messages[code] ??
    L(
      "Die Stückliste konnte nicht aktualisiert werden.",
      "The bill of materials could not be updated.",
    )
  );
}
