const messages: Record<string, string> = {
  PACKTISCH_ORDER_NOT_READY:
    "Kein versandbereiter Auftrag für diesen Barcode gefunden.",
  PACKTISCH_ORDER_AMBIGUOUS:
    "Der Auftragsbarcode ist mehrdeutig. Bitte den Auftrag in der Liste prüfen.",
  PACKTISCH_CLAIM_CONFLICT:
    "Der Auftrag oder Arbeitsplatz ist bereits belegt. Bitte die Liste oder den offenen Vorgang prüfen.",
  PACKTISCH_LEASE_EXPIRED:
    "Die Übernahme ist abgelaufen. Bitte den Vorgang prüfen und fortsetzen.",
  PACKTISCH_REVISION_CHANGED:
    "Der Packstand hat sich geändert. Bitte mit dem ERP abgleichen.",
  PACKTISCH_BARCODE_UNKNOWN: "Dieser Artikelbarcode ist unbekannt.",
  PACKTISCH_BARCODE_AMBIGUOUS:
    "Der Artikelbarcode ist mehrdeutig. Bitte die Position manuell wählen.",
  PACKTISCH_BARCODE_NOT_IN_ORDER: "Der Artikel gehört nicht zu diesem Auftrag.",
  PACKTISCH_QUANTITY_EXCEEDED:
    "Die Sollmenge ist erreicht. Bitte den Packstand prüfen.",
  PACKTISCH_QUANTITY_INCOMPLETE:
    "Es fehlen Artikel. Bitte die Restmengen prüfen.",
  PACKTISCH_PARCEL_INPUT_REQUIRED:
    "Bitte Artikel, Maße und Gewicht für jedes Packstück prüfen.",
  PACKTISCH_TRACE_REQUIRES_NATIVE_REVIEW:
    "Diese Position erfordert eine Prüfung im ERP.",
  PACKTISCH_CONNECTION_LOST: "Die ERP-Verbindung ist unterbrochen.",
  FORBIDDEN: "Für diese Aktion fehlt die Berechtigung.",
  NOT_FOUND: "Der Vorgang ist an diesem Arbeitsplatz nicht verfügbar.",
};

export function packFeedback(code: string) {
  return (
    messages[code] ??
    (/^[A-Z0-9_]+$/.test(code)
      ? `Aktion konnte nicht abgeschlossen werden (${code}).`
      : code)
  );
}

const scale = 1_000_000n;
export function quantityUnits(value: string) {
  const [whole = "0", fraction = ""] = value.split(".");
  return BigInt(whole) * scale + BigInt(fraction.padEnd(6, "0"));
}

export function quantityText(value: bigint) {
  const fraction = String(value % scale)
    .padStart(6, "0")
    .replace(/0+$/, "");
  return fraction ? `${value / scale},${fraction}` : String(value / scale);
}
