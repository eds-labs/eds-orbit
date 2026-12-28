import { commerceOrderIssueLabel } from "@/platform/commerce/order-import-text";
import { ApiError } from "@/lib/api";
import type { OrderReviewView } from "../../../../../packages/schemas/src/sales-order-review";
import { financePath } from "./api";

export type ReviewLocalize = (de: string, en: string) => string;

export function orderReviewPath(projectId: string) {
  return `${financePath(projectId)}/sales/order-reviews`;
}

export function orderReviewRulesPath(projectId: string) {
  return `${financePath(projectId)}/sales/order-review-rules`;
}

const reasonLabels: Record<string, readonly [string, string]> = {
  PARTNER_BLOCKED: [
    "Der Geschäftspartner ist gesperrt.",
    "The business partner is blocked.",
  ],
  CUSTOMER_PROFILE_ARCHIVED: [
    "Das Kundenprofil ist archiviert.",
    "The customer profile is archived.",
  ],
  CUSTOMER_RELEASE_HELD: [
    "Für den Kunden gilt eine Freigabesperre.",
    "The customer has a release hold.",
  ],
  ORDER_RELEASE_HELD: [
    "Für den Auftrag gilt eine Freigabesperre.",
    "The order has a release hold.",
  ],
  SALES_ORDER_REVIEW_CUSTOMER_HOLD: [
    "Für den Kunden gilt eine Freigabesperre.",
    "The customer has a release hold.",
  ],
  SALES_ORDER_REVIEW_ORDER_HOLD: [
    "Für den Auftrag gilt eine Freigabesperre.",
    "The order has a release hold.",
  ],
  COMMERCE_ORDER_SOURCE_UNAVAILABLE: [
    "Diese Auftragsquelle ist für das Projekt nicht verfügbar.",
    "This order source is unavailable for the project.",
  ],
  COMMERCE_ORDER_AUTO_RELEASE_DISABLED: [
    "Die automatische Freigabe ist für diese Quelle deaktiviert.",
    "Automatic release is disabled for this source.",
  ],
  COMMERCE_ORDER_EXTERNAL_RESERVATION_UNSUPPORTED: [
    "Der Bestand wird außerhalb von Orbit verwaltet.",
    "Inventory is managed outside Orbit.",
  ],
  COMMERCE_ORDER_LINE_UNMAPPED: [
    "Mindestens einer Position fehlt eine gültige Artikelzuordnung.",
    "At least one line has no valid item mapping.",
  ],
  COMMERCE_ORDER_IMPORT_CONFLICT: [
    "Für diese Importrevision wurden abweichende Daten übermittelt.",
    "Different data was received for this import revision.",
  ],
  COMMERCE_ORDER_PAYMENT_EVIDENCE_STALE: [
    "Für diesen Auftrag ist bereits ein neuerer Zahlungsnachweis gespeichert.",
    "A newer payment record is already available for this order.",
  ],
  SHIPPING_ADDRESS_REQUIRED: [
    "Ergänze die vollständige Lieferadresse.",
    "Complete the delivery address.",
  ],
  SHIPPING_ADDRESS_MISMATCH: [
    "Die Lieferadresse passt nicht zum Bestimmungsland.",
    "The delivery address does not match the destination country.",
  ],
  SHIPPING_METHOD_REQUIRED: [
    "Wähle eine Versandart.",
    "Select a shipping method.",
  ],
  SHIPPING_METHOD_UNAVAILABLE: [
    "Die Versandart ist derzeit nicht verfügbar.",
    "The shipping method is unavailable.",
  ],
  SHIPPING_TAX_REVIEW_REQUIRED: [
    "Prüfe die Steuerangaben für den Versand.",
    "Review the shipping tax details.",
  ],
  SALES_SHIPPING_REVIEW_REQUIRED: [
    "Prüfe und übernimm die aktuellen Versandkosten.",
    "Review and apply the current shipping charges.",
  ],
  ORDER_PRICE_CHANGED: [
    "Prüfe die Abweichung vom aktuellen Verkaufspreis.",
    "Review the difference from the current Sales price.",
  ],
  INSUFFICIENT_STOCK: [
    "Der verfügbare Bestand deckt den Auftrag nicht vollständig.",
    "Available stock does not cover the full order.",
  ],
  NO_RESERVATIONS: [
    "Es ist derzeit kein Bestand reserviert.",
    "No stock is currently reserved.",
  ],
  PARTIAL_DELIVERY_DISABLED: [
    "Für diesen Auftrag ist keine Teillieferung erlaubt.",
    "This order does not allow partial delivery.",
  ],
  SALES_ADVANCE_UNAVAILABLE: [
    "Finance hat die erforderliche Zahlung noch nicht bestätigt.",
    "Finance has not confirmed the required payment.",
  ],
  SALES_ADVANCE_HELD: [
    "Die Zahlung ist bei Finance gesperrt.",
    "Finance has placed a hold on the payment.",
  ],
  SALES_DISCOUNT_APPROVAL_REQUIRED: [
    "Für den Rabatt fehlt die erforderliche Freigabe.",
    "The discount still needs approval.",
  ],
  PROJECT_PAUSED: ["Das Projekt ist pausiert.", "The project is paused."],
  SOURCE_RULE_CONFLICT: [
    "Für diese Quelle gelten widersprüchliche Regeln.",
    "Conflicting rules apply to this source.",
  ],
  SALES_CUSTOMER_REVIEW_HOLD: [
    "Für den Kunden gilt eine Freigabesperre.",
    "The customer has a release hold.",
  ],
  SALES_ORDER_REVIEW_HOLD: [
    "Für den Auftrag gilt eine Freigabesperre.",
    "The order has a release hold.",
  ],
  ORDER_REVIEW_RULE_CONFLICT: [
    "Für diese Quelle gelten widersprüchliche Regeln.",
    "Conflicting rules apply to this source.",
  ],
  ORDER_REVIEW_MANUAL_REQUIRED: [
    "Die aktive Regel sieht eine manuelle Freigabe vor.",
    "The active rule requires manual release.",
  ],
  ORDER_REVIEW_STOCK_SHORT: [
    "Der verfügbare Bestand deckt den Auftrag nicht vollständig.",
    "Available stock does not cover the full order.",
  ],
  ORDER_REVIEW_STOCK_UNAVAILABLE: [
    "Der verfügbare Bestand konnte nicht geprüft werden.",
    "Available stock could not be checked.",
  ],
  ORDER_REVIEW_PAYMENT_REQUIRED: [
    "Es fehlt ein bestätigter Zahlungsnachweis.",
    "A verified payment is required.",
  ],
  ORDER_REVIEW_PAYMENT_METHOD_REQUIRED: [
    "Wähle die Zahlungsart des Auftrags.",
    "Select the payment method for this order.",
  ],
  ORDER_REVIEW_PAYMENT_METHOD_UNCONFIGURED: [
    "Für diese Zahlungsart ist keine automatische Freigabe konfiguriert.",
    "Automatic release is not configured for this payment method.",
  ],
  SALES_ORDER_REVIEW_PAYMENT_METHOD_UNAVAILABLE: [
    "Eine ausgewählte Zahlungsart ist in Finance nicht verfügbar.",
    "A selected payment method is unavailable in Finance.",
  ],
  ORDER_REVIEW_PAYMENT_REVERSED: [
    "Die Zahlung wurde erstattet oder beanstandet.",
    "The payment was refunded or disputed.",
  ],
  ORDER_REVIEW_PAYMENT_MISMATCH: [
    "Zahlbetrag oder Währung stimmt nicht mit dem Auftrag überein.",
    "The payment amount or currency does not match the order.",
  ],
  ORDER_REVIEW_FINANCE_ADVANCE_PENDING: [
    "Der Versand wartet nach der Freigabe auf den Finance-Nachweis.",
    "Dispatch waits for Finance confirmation after release.",
  ],
  ORDER_REVIEW_IMPORTED_ADVANCE_PROFILE: [
    "Für diesen Import ist das interne Vorkasseprofil nicht anwendbar.",
    "The internal prepayment profile is unavailable for this imported order.",
  ],
  ORDER_REVIEW_PRICE_MISMATCH: [
    "Der übermittelte Preis weicht vom geltenden Verkaufspreis ab.",
    "The imported price differs from the current Sales price.",
  ],
  ORDER_REVIEW_PRICE_CURRENCY_MISMATCH: [
    "Die Währung der importierten Preise passt nicht zum Auftrag.",
    "The imported price currency does not match the order.",
  ],
  ORDER_REVIEW_PRICE_UNAVAILABLE: [
    "Für mindestens eine Position fehlt ein prüfbarer Verkaufspreis.",
    "At least one line has no verifiable Sales price.",
  ],
  ORDER_REVIEW_IMPORT_TOTALS_REQUIRED: [
    "Die übermittelten Auftragssummen fehlen.",
    "The imported order totals are missing.",
  ],
  ORDER_REVIEW_IMPORT_TOTALS_MISMATCH: [
    "Die übermittelten Summen weichen von der Auftragsberechnung ab.",
    "The imported totals differ from the calculated order totals.",
  ],
  ORDER_REVIEW_IMPORT_FREIGHT_REQUIRED: [
    "Für den Abgleich fehlen die übermittelten Versandkosten.",
    "The imported shipping charges are missing.",
  ],
  ORDER_REVIEW_IMPORT_LINES_CHANGED: [
    "Die importierten Positionen weichen vom aktuellen Entwurf ab.",
    "The imported lines differ from the current draft.",
  ],
  ORDER_REVIEW_IMPORT_TAX_MISMATCH: [
    "Die Steuerangaben des Imports müssen geprüft werden.",
    "Review the imported tax details.",
  ],
  ORDER_REVIEW_TAX_MISMATCH: [
    "Die Steuerangaben müssen geprüft werden.",
    "Review the tax details.",
  ],
  ORDER_REVIEW_TAX_UNVERIFIED: [
    "Für die übermittelten Steuerangaben fehlt eine bestätigte Grundlage.",
    "The imported tax details need verified evidence.",
  ],
  ARTICLE_UNMAPPED: [
    "Mindestens einer Position fehlt eine gültige Artikelzuordnung.",
    "At least one line has no valid item mapping.",
  ],
  PRODUCT_OPERATION_BLOCKED: [
    "Die Produktprüfung sperrt die Freigabe.",
    "Product compliance blocks release.",
  ],
  PRODUCT_OPERATION_INCOMPLETE: [
    "Für die Produktprüfung fehlen Angaben.",
    "Product compliance information is incomplete.",
  ],
  ORDER_REVIEW_INELIGIBLE: [
    "Dieser Auftrag ist für die automatische Prüfung nicht vorgesehen.",
    "This order is not eligible for automatic review.",
  ],
  ORDER_REVIEW_ORDER_INELIGIBLE: [
    "Dieser Auftrag ist für die automatische Prüfung nicht vorgesehen.",
    "This order is not eligible for automatic review.",
  ],
  ORDER_REVIEW_PHYSICAL_ORDER_REQUIRED: [
    "Es fehlt eine physische Lieferposition.",
    "The order has no physical delivery line.",
  ],
  ORDER_REVIEW_ACTOR_UNAVAILABLE: [
    "Der bisherige Bearbeiter hat keinen Zugriff mehr.",
    "The previous operator no longer has access.",
  ],
  ORDER_REVIEW_MODULE_UNAVAILABLE: [
    "Ein benötigtes Modul ist derzeit nicht verfügbar.",
    "A required module is unavailable.",
  ],
  ORDER_REVIEW_REASON_REQUIRED: [
    "Gib eine Begründung für die manuelle Freigabe ein.",
    "Enter a reason for manual release.",
  ],
  SALES_ORDER_REVIEW_RULE_SOURCE_MISMATCH: [
    "Der ausgewählte Entwurf passt nicht zum Geltungsbereich der Regel.",
    "The selected draft does not match the rule scope.",
  ],
  SALES_ORDER_REVIEW_REQUIRED: [
    "Öffne den Prüfvorgang, um über die Freigabe zu entscheiden.",
    "Open the review to decide on release.",
  ],
};

export function orderReviewReason(code: string, L: ReviewLocalize) {
  const label = Object.hasOwn(reasonLabels, code)
    ? reasonLabels[code]
    : undefined;
  return label
    ? L(label[0], label[1])
    : commerceOrderIssueLabel(code, L) ?? L(`Prüfung erforderlich (${code}).`, `Review required (${code}).`);
}

export function orderReviewError(error: unknown, L: ReviewLocalize) {
  if (error instanceof ApiError) {
    if (Object.hasOwn(reasonLabels, error.code) || commerceOrderIssueLabel(error.code, L))
      return orderReviewReason(error.code, L);
    if (error.status === 401 || error.status === 403 || error.status === 404)
      return L(
        "Die Aktion ist mit deinem aktuellen Zugriff nicht verfügbar.",
        "This action is unavailable with your current access.",
      );
    if (error.status === 409)
      return L(
        "Der Stand wurde geändert. Lade die aktuellen Daten und prüfe sie erneut.",
        "The record changed. Load the latest data and review it again.",
      );
    if (error.status === 422 || error.status === 400)
      return L(
        "Prüfe die eingegebenen Angaben und versuche es erneut.",
        "Review the entered data and try again.",
      );
  }
  return L(
    "Die Aktion konnte nicht abgeschlossen werden.",
    "The action could not be completed.",
  );
}

export function orderReviewStatus(
  status: OrderReviewView["status"],
  L: ReviewLocalize,
) {
  switch (status) {
    case "draft":
      return L("Entwurf geprüft", "Draft evaluated");
    case "pending":
      return L("Prüfung läuft", "Review in progress");
    case "waiting":
      return L(
        "Wartet auf Nachweis oder Bestand",
        "Waiting for evidence or stock",
      );
    case "needs_review":
      return L("Zur Prüfung", "Needs review");
    case "released":
      return L("Freigegeben", "Released");
    case "failed":
      return L("Prüfung fehlgeschlagen", "Review failed");
  }
}

export function orderReviewSourceName(
  kind: OrderReviewView["source"]["kind"],
  L: ReviewLocalize,
) {
  switch (kind) {
    case "orbit":
      return L("Orbit-Auftrag", "Orbit order");
    case "shop":
      return L("Shop", "Shop");
    case "marketplace":
      return L("Marktplatz", "Marketplace");
    case "import":
      return L("Import", "Import");
  }
}
