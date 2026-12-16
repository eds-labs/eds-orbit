const en = {
  title: "Orbit Analytics",
  sites: "Websites and apps",
  tracking: "Tracking code",
  privacy: "Privacy and retention",
  intro:
    "Manage native measurement for this project. Collector configuration is synchronized independently.",
  reload: "Reload saved version",
  create: "Add website or app",
  edit: "Edit settings",
  save: "Save",
  cancel: "Cancel",
  select: "Website or app",
  name: "Name",
  kind: "Type",
  website: "Website",
  app: "App",
  origins: "Allowed origins",
  originHint:
    "One exact HTTP(S) origin per line, without a path or trailing slash.",
  timezone: "Reporting timezone",
  enabled: "Enable collection",
  consent: "Require analytics consent",
  retention: "Retention in days",
  privacyHint:
    "Consent is required by default, including cookieless measurement. URLs lose queries and fragments. Keep paths and event labels free of personal information.",
  retentionHint:
    "Raw data and related processing records are deleted according to the retention policy. Backup expiry is managed separately.",
  empty: "No websites or apps configured",
  choose: "Select a website or app to review its configuration.",
  readonly:
    "You can view this configuration. Management permission is required to change it.",
  invalidOrigins: "Enter valid exact origins, one per line.",
  failure:
    "The change could not be saved. Check your access and the current version, then try again.",
  saved: "Saved. Collector synchronization may still be pending.",
  stale: "Configuration check overdue",
  staleHint:
    "The expected refresh deadline has passed. This does not stop capture under the last confirmed configuration; pending changes may not yet be applied.",
  requestedActive: "Collection requested: enabled",
  requestedDisabled: "Collection requested: disabled",
  pending: "Synchronization pending",
  synced: "Synchronized",
  error: "Synchronization failed",
  lastSynced: "Last synchronized",
  validUntil: "Next configuration check expected",
  syncHint:
    "When Orbit Core is unavailable, the collector continues with its last confirmed configuration. Changes, including disabling collection and revoking credentials, take effect only after synchronization.",
  refresh: "Refresh status",
  trackingId: "Public tracking ID",
  collector: "Collector",
  notConfigured: "Collector address is not configured.",
  snippetHint:
    "Connect grantConsent and revokeConsent to your existing consent manager. The public tracking ID is not a server credential.",
  credentials: "Server tracking credential",
  issue: "Issue server credential",
  rotate: "Replace server credential",
  revoke: "Revoke server credential",
  requestedCredential: "Credential configured; synchronization pending",
  requestedNoCredential: "Requested state: no server credential",
  configured: "Credential configured",
  absent: "No server credential",
  once: "Copy this credential now. It is shown only once and must stay on your backend.",
  hide: "Hide credential",
  copy: "Copy",
  copied: "Copied",
  copyFailed: "Copy failed. Select and copy the text manually.",
  discard: "Discard your unsaved changes?",
  confirmRotate:
    "Replace the current server credential? Existing backend clients must use the new credential after synchronization.",
  confirmRevoke:
    "Revoke the server tracking credential? Backend tracking will stop after synchronization.",
  disabled: "Collection disabled",
  active: "Collection enabled",
  credentialHint:
    "Credential changes also need collector synchronization. Never embed a server credential in a website or mobile app.",
};
const de: typeof en = {
  title: "Orbit Analytics",
  sites: "Websites und Apps",
  tracking: "Tracking-Code",
  privacy: "Datenschutz und Aufbewahrung",
  intro:
    "Native Messung für dieses Projekt verwalten. Die Collector-Konfiguration wird unabhängig synchronisiert.",
  reload: "Gespeicherte Version neu laden",
  create: "Website oder App hinzufügen",
  edit: "Einstellungen bearbeiten",
  save: "Speichern",
  cancel: "Abbrechen",
  select: "Website oder App",
  name: "Name",
  kind: "Typ",
  website: "Website",
  app: "App",
  origins: "Erlaubte Ursprünge",
  originHint:
    "Ein exakter HTTP(S)-Ursprung pro Zeile, ohne Pfad oder abschließenden Schrägstrich.",
  timezone: "Berichtszeitzone",
  enabled: "Erfassung aktivieren",
  consent: "Analytics-Einwilligung verlangen",
  retention: "Aufbewahrung in Tagen",
  privacyHint:
    "Eine Einwilligung ist standardmäßig auch für cookielose Messung erforderlich. URL-Abfragen und Fragmente werden entfernt. Pfade und Ereignisnamen dürfen keine personenbezogenen Daten enthalten.",
  retentionHint:
    "Rohdaten und zugehörige Verarbeitungsdaten werden entsprechend der Aufbewahrungsrichtlinie gelöscht. Die Aufbewahrung von Backups wird getrennt verwaltet.",
  empty: "Keine Websites oder Apps eingerichtet",
  choose: "Wähle eine Website oder App aus, um ihre Konfiguration zu prüfen.",
  readonly:
    "Du kannst die Konfiguration ansehen. Änderungen erfordern die Verwaltungsberechtigung.",
  invalidOrigins: "Gib gültige exakte Ursprünge ein, einen pro Zeile.",
  failure:
    "Die Änderung konnte nicht gespeichert werden. Prüfe deine Berechtigung und die aktuelle Version und versuche es erneut.",
  saved: "Gespeichert. Die Collector-Synchronisation kann noch ausstehen.",
  stale: "Konfigurationsprüfung überfällig",
  staleHint:
    "Der erwartete Prüfzeitpunkt ist überschritten. Die Erfassung nach der zuletzt bestätigten Konfiguration läuft dadurch weiter; ausstehende Änderungen sind möglicherweise noch nicht wirksam.",
  requestedActive: "Erfassung gewünscht: aktiviert",
  requestedDisabled: "Erfassung gewünscht: deaktiviert",
  pending: "Synchronisation ausstehend",
  synced: "Synchronisiert",
  error: "Synchronisation fehlgeschlagen",
  lastSynced: "Zuletzt synchronisiert",
  validUntil: "Nächste Konfigurationsprüfung erwartet",
  syncHint:
    "Ist Orbit Core nicht verfügbar, arbeitet der Collector mit seiner zuletzt bestätigten Konfiguration weiter. Änderungen einschließlich Deaktivierung und Schlüsselwiderruf gelten erst nach der Synchronisation.",
  refresh: "Status aktualisieren",
  trackingId: "Öffentliche Tracking-ID",
  collector: "Collector",
  notConfigured: "Die Collector-Adresse ist nicht eingerichtet.",
  snippetHint:
    "Verbinde grantConsent und revokeConsent mit deiner bestehenden Einwilligungsverwaltung. Die öffentliche Tracking-ID ist kein Server-Zugangsschlüssel.",
  credentials: "Server-Tracking-Zugangsschlüssel",
  issue: "Server-Zugangsschlüssel erstellen",
  rotate: "Server-Zugangsschlüssel ersetzen",
  revoke: "Server-Zugangsschlüssel widerrufen",
  requestedCredential:
    "Zugangsschlüssel eingerichtet; Synchronisation ausstehend",
  requestedNoCredential: "Gewünschter Zustand: kein Server-Zugangsschlüssel",
  configured: "Zugangsschlüssel eingerichtet",
  absent: "Kein Server-Zugangsschlüssel",
  once: "Kopiere den Zugangsschlüssel jetzt. Er wird nur einmal angezeigt und darf nur in deinem Backend verwendet werden.",
  hide: "Zugangsschlüssel ausblenden",
  copy: "Kopieren",
  copied: "Kopiert",
  copyFailed: "Kopieren fehlgeschlagen. Markiere und kopiere den Text manuell.",
  discard: "Ungespeicherte Änderungen verwerfen?",
  confirmRotate:
    "Den bisherigen Server-Zugangsschlüssel ersetzen? Backend-Clients müssen nach der Synchronisation den neuen Zugangsschlüssel verwenden.",
  confirmRevoke:
    "Den Server-Tracking-Zugangsschlüssel widerrufen? Backend-Tracking endet nach der Synchronisation.",
  disabled: "Erfassung deaktiviert",
  active: "Erfassung aktiviert",
  credentialHint:
    "Auch Änderungen am Zugangsschlüssel müssen synchronisiert werden. Binde ihn niemals in eine Website oder mobile App ein.",
};
export const analyticsText = (locale: "en" | "de") =>
  locale === "de" ? de : en;
