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
  PACKTISCH_CLIENT_UPGRADE_REQUIRED: "Bitte die Desktop-App für diesen Packvorgang aktualisieren.",
  PACKTISCH_SHIPMENT_UNBOUND:
    "Für dieses Packstück gibt es eine Sendung ohne bestätigte Zuordnung. Bitte im ERP klären.",
  PACKTISCH_SHIPMENT_NOT_ACTIVE: "Die Sendung ist storniert oder wurde ersetzt. Bitte im ERP klären.",
  PACKTISCH_LABEL_REVIEW_REQUIRED: "Das Versandetikett wurde für dieses Packstück noch nicht geprüft.",
  PACKTISCH_DELIVERY_PORTION_MISMATCH:
    "Die Packstückmengen lassen sich nicht exakt dem Lieferschein zuordnen. Bitte Einheiten und Sets im ERP prüfen.",
  PACKTISCH_MULTI_PARCEL_DISABLED: "Der Mehrpaketabschluss ist für diesen Vorgang pausiert.",
  PACKTISCH_MOVE_SAME_PIECE: "Bitte ein anderes Zielpackstück auswählen.",
  PACKTISCH_TRACE_NOT_RESERVED:
    "Die gewählte Seriennummer oder Charge ist in diesem Packstück nicht verfügbar.",
  PACKTISCH_TRACE_QUANTITY_INVALID:
    "Bitte eine verfügbare, ganze Chargenmenge auswählen.",
  PACKTISCH_EXPIRY_MISMATCH:
    "Die MHD-Nachweise stimmen nicht überein. Bitte die Charge prüfen.",
  PACKTISCH_POSITION_LIMIT: "In diesem Packstück sind keine weiteren Positionen möglich.",
  PACKTISCH_QUANTITY_INCOMPLETE:
    "Es fehlen Artikel. Bitte die Restmengen prüfen.",
  PACKAGING_MANUAL_REVIEW_REQUIRED:
    "Bitte Verpackung und Inhalt für jedes Packstück ausdrücklich prüfen.",
  PACKAGING_VERSION_CONFLICT:
    "Die Verpackung wurde im ERP geändert. Bitte Stammdaten neu laden und erneut prüfen.",
  PACKAGING_PAYLOAD_INVALID: "Das Gewicht liegt außerhalb der Nutzlast dieser Verpackung.",
  PACKAGING_SERVICE_INCOMPATIBLE: "Diese Verpackung ist für den Versandservice gesperrt.",
  PACKAGING_PARCEL_TOO_SMALL: "Die erfassten Maße unterschreiten die Verpackungsmaße.",
  PACKAGING_MATERIAL_POSITION_INVALID: "Diese Materialposition ist im Stationslager nicht verfügbar.",
  PACKAGING_MATERIAL_TRACE_REQUIRED: "Bitte die Charge oder Seriennummer des Verpackungsmaterials erfassen.",
  PACKTISCH_PACKAGING_STOCK_UNAVAILABLE: "Der freie Verpackungsbestand reicht für die ausgewählten Packstücke nicht aus.",
  PACKAGING_MATERIAL_POSITION_REQUIRED: "Für diese Verpackung ist eine Materialposition erforderlich.",
  PACKTISCH_PARCEL_FORMAT_UNSUPPORTED: "Paletten erfordern einen gesonderten ERP-Versandprozess.",
  PACKTISCH_PARCEL_INPUT_REQUIRED:
    "Bitte Artikel und Maße für jedes Packstück prüfen.",
  SHIPPING_WEIGHT_REQUIRED:
    "Für diese Versandart oder Verpackung ist ein Gewicht erforderlich. Du kannst es manuell eingeben.",
  PACKTISCH_CANCEL_UNAVAILABLE:
    "Diese Pack-Session kann nicht mehr abgebrochen werden. Bitte prüfe den aktuellen Status.",
  PACKTISCH_TRACE_REQUIRES_NATIVE_REVIEW:
    "Diese Position erfordert eine Prüfung im ERP.",
  PACKTISCH_TLS_FAILED: "Das TLS-Zertifikat konnte nicht geprüft werden. Bitte Adresse und Zertifikatskette prüfen.",
  PACKTISCH_DNS_FAILED: "Der Servername konnte nicht aufgelöst werden.",
  PACKTISCH_NETWORK_TIMEOUT: "Orbit hat nicht rechtzeitig geantwortet.",
  PACKTISCH_ORIGIN_INVALID: "Bitte die HTTPS-Adresse von Orbit ohne Pfad eingeben.",
  PACKTISCH_SERVER_UPGRADE_REQUIRED: "Packtisch ist auf diesem Orbit-Server nicht verfügbar. Bitte Freigabe und Serverversion prüfen.",
  PACKTISCH_PROJECT_REQUIRED: "Bitte zuerst ein Projekt auswählen.",
  PACKTISCH_SIGN_IN_REQUIRED: "Bitte erneut im Browser anmelden.",
  UNAUTHENTICATED: "Die Orbit-Anmeldung ist abgelaufen oder wurde widerrufen.",
  MODULE_ENTITLEMENT_REQUIRED: "Der Workspace hat keine gültige Packtisch-Lizenz.",
  MODULE_DISABLED: "Packtisch ist in diesem Projekt nicht aktiviert.",
  ORGANIZATION_MODULE_DISABLED: "Packtisch ist in diesem Workspace nicht aktiviert.",
  MODULE_DEPENDENCY_DISABLED: "Ein benötigtes ERP-Modul ist deaktiviert.",
  PACKTISCH_DEVICE_REQUIRED: "Dieser Arbeitsplatz benötigt eine gültige Gerätefreigabe.",
  PACKTISCH_PROFILE_CHANGE_REQUIRED: "Bitte zuerst den Arbeitsplatzwechsel in den Einstellungen ausführen.",
  PACKTISCH_ACTIVATION_INVALID: "Bitte den vollständigen Aktivierungscode eingeben.",
  PACKTISCH_REVOKE_PENDING: "Lokal abgemeldet. Der Widerruf in Orbit steht aus. Bitte die Verbindung prüfen oder den Administrator kontaktieren.",
  PACKTISCH_WORK_PENDING: "Bitte offene Pack- oder Druckvorgänge am bisherigen Arbeitsplatz klären.",
  PACKTISCH_INSTANCE_RUNNING: "Orbit Packtisch ist für dieses Benutzerprofil bereits geöffnet.",
  PACKTISCH_PROFILE_UPGRADE_REQUIRED: "Das lokale Profil benötigt eine neuere Packtisch-Version.",
  PACKTISCH_PROFILE_UNAVAILABLE: "Das lokale Arbeitsplatzprofil konnte nicht geöffnet oder gespeichert werden.",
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
