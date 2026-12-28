const labels: Record<string, readonly [string, string]> = {
  COMMERCE_CUSTOMER_MATCH_REVIEW_REQUIRED: [
    "Bestätige die Zuordnung zu einem ERP-Kunden.",
    "Confirm the mapping to an ERP customer.",
  ],
  COMMERCE_CUSTOMER_UNMAPPED: [
    "Für den Kunden fehlt eine freigegebene Zuordnung.",
    "The customer needs an approved mapping.",
  ],
  COMMERCE_ORDER_SHIPPING_UNMAPPED: [
    "Ordne die externe Versandart den ERP-Stammdaten zu.",
    "Map the external shipping method to ERP master data.",
  ],
  COMMERCE_ORDER_PAYMENT_UNMAPPED: [
    "Ordne die externe Zahlungsart den ERP-Stammdaten zu.",
    "Map the external payment method to ERP master data.",
  ],
  COMMERCE_ORDER_ARTICLE_UNMAPPED: [
    "Für die Position fehlt ein freigegebenes Listing.",
    "The line needs an approved listing.",
  ],
  COMMERCE_ORDER_HANDOFF_REQUIRED: [
    "Die Reservierung benötigt vollständige Verbrauchsreceipts.",
    "The reservation requires complete consumption receipts.",
  ],
  COMMERCE_ORDER_HANDOFF_POSITION_CONFLICT: [
    "Die gebundenen Lagerpositionen erfordern eine Bestandsklärung.",
    "The bound stock positions require inventory review.",
  ],
  COMMERCE_ORDER_STOCK_AUTHORITY_CONFLICT: [
    "Für den Auftrag wurden Kanalbindungen bei nativer Bestandsautorität erkannt.",
    "The order has channel claims under native inventory authority.",
  ],
  COMMERCE_ORDER_CHANNEL_PRICE_MISMATCH: [
    "Der Bestellpreis weicht vom freigegebenen Kanalpreis ab.",
    "The order price differs from the approved channel price.",
  ],
  COMMERCE_ORDER_CHANNEL_PRICE_UNAVAILABLE: [
    "Für den Bestellzeitpunkt ist kein verwendbarer Kanalpreis hinterlegt.",
    "An applicable channel price could not be verified for the order date.",
  ],
  COMMERCE_ORDER_HANDOFF_INCOMPLETE: [
    "Ergänze die übrigen Verbrauchsreceipts für diese Bestellung.",
    "Add the remaining consumption receipts for this order.",
  ],
  COMMERCE_ORDER_NATIVE_DRAFT_CHANGED: [
    "Der native Entwurf wurde inzwischen geändert. Prüfe die neue Importrevision.",
    "The native draft changed. Review the new import revision.",
  ],
  COMMERCE_ORDER_DISCOUNT_ALLOCATION_REQUIRED: [
    "Verteile den Bestellrabatt nachvollziehbar auf die Positionen.",
    "Allocate the order discount to its lines.",
  ],
  COMMERCE_ORDER_DISCOUNT_REVIEW_REQUIRED: [
    "Prüfe die Beträge und Rundung des gemeldeten Rabatts.",
    "Review the reported discount amounts and rounding.",
  ],
};

export function commerceOrderIssueLabel(code: string, localize: (de: string, en: string) => string) {
  const label = Object.hasOwn(labels, code) ? labels[code] : undefined;
  return label && localize(...label);
}
