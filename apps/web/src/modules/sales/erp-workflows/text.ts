import { ApiError, collectionPath } from "@/lib/api";
import type {
  ErpWorkflowAction,
  ErpWorkflowTrigger,
} from "../../../../../../packages/schemas/src/erp-workflow";

export type Localize = (de: string, en: string) => string;

export const workflowPath = (projectId: string) =>
  collectionPath(projectId, "erp/workflows");

export const workflowRunsPath = (projectId: string) =>
  collectionPath(projectId, "erp/workflow-runs");

export const triggerLabels = {
  manual: ["Manueller Start", "Manual start"],
  order_created: ["Auftrag angelegt", "Order created"],
  order_imported: ["Auftrag importiert", "Order imported"],
  order_released: ["Auftrag freigegeben", "Order released"],
  order_ready: ["Auftrag versandbereit", "Order ready to ship"],
  package_packed: ["Verpackung abgeschlossen", "Packing confirmed"],
  delivery_booked: ["Lieferschein gebucht", "Delivery note booked"],
  shipment_confirmed: ["Versand bestätigt", "Shipment confirmed"],
} as const satisfies Record<ErpWorkflowTrigger, readonly [string, string]>;

export const actionLabels = {
  review_order: ["Auftrag prüfen und freigeben", "Review and release order"],
  book_delivery: ["Lieferschein buchen", "Book delivery note"],
  print_delivery: ["Lieferschein drucken", "Print delivery note"],
  print_confirmation: [
    "Auftragsbestätigung drucken",
    "Print order confirmation",
  ],
  print_pick_list: ["Kommissionierliste drucken", "Print pick list"],
  print_invoice: ["Rechnung drucken", "Print invoice"],
  email_confirmation: [
    "Auftragsbestätigung per E-Mail senden",
    "Email order confirmation",
  ],
  email_delivery: ["Lieferschein per E-Mail senden", "Email delivery note"],
  prepare_shipment: ["Paket vorbereiten", "Prepare parcel"],
  acquire_label: ["Versandetikett bereitstellen", "Obtain shipping label"],
  print_label: ["Versandetikett drucken", "Print shipping label"],
  draft_invoice: ["Rechnungsentwurf erstellen", "Create invoice draft"],
  issue_invoice: ["Rechnung ausstellen", "Issue invoice"],
  email_invoice: ["Rechnung per E-Mail senden", "Send invoice by email"],
  push_tracking: ["Tracking an Connect melden", "Send tracking to Connect"],
} as const satisfies Record<ErpWorkflowAction, readonly [string, string]>;

export function workflowTrigger(trigger: ErpWorkflowTrigger, L: Localize) {
  const [de, en] = triggerLabels[trigger];
  return L(de, en);
}

export function workflowAction(action: ErpWorkflowAction, L: Localize) {
  const [de, en] = actionLabels[action];
  return L(de, en);
}

export const stateLabels: Record<string, readonly [string, string]> = {
  pending: ["Ausstehend", "Pending"],
  ready: ["Bereit", "Ready"],
  queued: ["In der Warteschlange", "Queued"],
  running: ["Läuft", "Running"],
  waiting: ["Wartet", "Waiting"],
  approval_required: ["Bestätigung erforderlich", "Approval required"],
  reconcile_required: ["Abgleich erforderlich", "Reconciliation required"],
  failed: ["Fehlgeschlagen", "Failed"],
  succeeded: ["Abgeschlossen", "Completed"],
  cancelled: ["Abgebrochen", "Cancelled"],
  skipped: ["Übersprungen", "Skipped"],
};

export function workflowState(state: string, L: Localize) {
  const labels = stateLabels[state];
  return labels ? L(...labels) : state;
}

const reasonLabels: Record<string, readonly [string, string]> = {
  ERP_WORKFLOW_DESIGNER_DISABLED: [
    "Der visuelle Workflow-Designer ist derzeit deaktiviert.",
    "The visual workflow designer is currently disabled.",
  ],
  ERP_WORKFLOW_DESIGN_INVALID: [
    "Behebe die markierten Fehler im Ablauf, bevor du diese Version veröffentlichst.",
    "Fix the highlighted workflow errors before publishing this version.",
  ],
  ERP_WORKFLOW_BRANCH_FACT_REQUIRED: [
    "Für diese Bedingung fehlt ein Wert im Auftrag oder in der Lieferung. Ergänze die fehlende Angabe im Beleg.",
    "A value required by this condition is missing from the order or delivery. Fill it in on the source record.",
  ],
  ERP_WORKFLOW_GUIDED_EMPTY_PATH: [
    "Mindestens ein Pfad endet ohne Aktion oder manuelle Übergabe.",
    "At least one path ends without an action or a manual handoff.",
  ],
  ERP_WORKFLOW_GUIDED_LIMIT: [
    "Der Ablauf enthält zu viele Schritte.",
    "The workflow has too many steps.",
  ],
  ERP_WORKFLOW_DUPLICATE_NODE: [
    "Dieser Schritt wurde mehrfach eingefügt. Entferne eine Kopie.",
    "This step was inserted more than once. Remove one copy.",
  ],
  ERP_WORKFLOW_DUPLICATE_STEP: [
    "Diese Aktion kommt auf mindestens einem Pfad mehrfach vor.",
    "This action appears more than once on at least one path.",
  ],
  ERP_WORKFLOW_STEP_ORDER_INVALID: [
    "Verschiebe diese Aktion vor den Schritt, der sie voraussetzt.",
    "Move this action before the step that requires it.",
  ],
  ERP_WORKFLOW_PREREQUISITE_MISSING_ON_PATH: [
    "Davor fehlt in mindestens einem Pfad die Aktion:",
    "An action is missing before this step on at least one path:",
  ],
  ERP_WORKFLOW_NATIVE_PREREQUISITE: [
    "Die Ausführung erfordert ein vorhandenes Ergebnis der Aktion:",
    "Execution requires a result from the action:",
  ],
  ERP_WORKFLOW_CONDITIONS_NOT_MET: [
    "Die Bedingungen passen nicht zu diesem Auftrag.",
    "The conditions do not match this order.",
  ],
  ERP_WORKFLOW_VERSION_CONFLICT: [
    "Die Definition wurde geändert. Lade die Ansicht erneut.",
    "The definition changed. Reload the view.",
  ],
  ERP_WORKFLOW_RUN_CONFLICT: [
    "Die Ausführung wurde geändert. Lade die Details erneut.",
    "The run changed. Reload the details.",
  ],
  ERP_WORKFLOW_REQUEST_CONFLICT: [
    "Diese Startanfrage wurde bereits mit anderen Angaben verwendet.",
    "This start request was already used with different details.",
  ],
  ERP_WORKFLOW_PAUSED: [
    "Der Workflow ist pausiert oder noch nicht veröffentlicht.",
    "The workflow is paused or has not been published.",
  ],
  ERP_WORKFLOW_DISABLED: [
    "ERP-Workflows sind derzeit deaktiviert.",
    "ERP workflows are currently disabled.",
  ],
  ERP_WORKFLOW_SUBJECT_BUSY: [
    "Für diese Liefermenge läuft bereits ein Workflow.",
    "A workflow is already running for this delivery quantity.",
  ],
  ERP_WORKFLOW_SUBJECT_CHANGED: [
    "Auftrag oder Lieferung passen nicht mehr zu dieser Ausführung.",
    "The order or delivery no longer matches this run.",
  ],
  ERP_WORKFLOW_ORDER_REQUIRED: [
    "Ein passender Auftrag ist erforderlich.",
    "A matching order is required.",
  ],
  ERP_WORKFLOW_ORDER_CHANGED: [
    "Der Auftrag wurde seit dem Start geändert. Prüfe den Auftrag.",
    "The order changed since this run started. Review the order.",
  ],
  ERP_WORKFLOW_ORDER_NOT_RELEASABLE: [
    "Der Auftrag kann in seinem aktuellen Status nicht freigegeben werden.",
    "The order cannot be released in its current state.",
  ],
  ERP_WORKFLOW_ORDER_REVIEW_UNAVAILABLE: [
    "Die Auftragsprüfung ist derzeit nicht verfügbar.",
    "Order review is currently unavailable.",
  ],
  ERP_WORKFLOW_NATIVE_ORDER_REVIEW: [
    "Die Auftragsprüfung muss abgeschlossen sein.",
    "Order review must be completed.",
  ],
  ERP_WORKFLOW_ORDER_MAPPING_REQUIRED: [
    "Der Import muss zuerst einem Auftrag zugeordnet werden.",
    "The import must first be mapped to an order.",
  ],
  ERP_WORKFLOW_AUTOMATIC_BOOKING_DISABLED: [
    "Die automatische Lieferscheinbuchung ist für diese Version deaktiviert.",
    "Automatic delivery note booking is disabled for this version.",
  ],
  ERP_WORKFLOW_SHIPPING_PREREQUISITES: [
    "Wartet auf verfügbaren Bestand oder bestätigte Zahlungsdeckung.",
    "Waiting for available stock or confirmed payment coverage.",
  ],
  ERP_WORKFLOW_CONFIRMED_PICK_REQUIRED: [
    "Die Kommissionierung muss vor der Buchung bestätigt sein.",
    "Picking must be confirmed before booking.",
  ],
  ERP_WORKFLOW_DELIVERY_WAVE_CHANGED: [
    "Die Liefermenge hat sich geändert. Prüfe die vorhandenen Lieferungen.",
    "The delivery quantity changed. Check the existing deliveries.",
  ],
  ERP_WORKFLOW_DELIVERY_SELECTION_REQUIRED: [
    "Es gibt mehrere Lieferscheine. Öffne den gewünschten Lieferschein und starte den Workflow dort.",
    "Several delivery notes exist. Open the intended delivery note and start the workflow there.",
  ],
  ERP_WORKFLOW_TRACKING_REQUIRED: [
    "Erfasse oder überprüfe zuerst die Trackingdaten der Lieferung.",
    "Enter or check the delivery tracking details first.",
  ],
  ERP_WORKFLOW_DELIVERY_REQUIRED: [
    "Ein gebuchter Lieferschein ist erforderlich.",
    "A booked delivery note is required.",
  ],
  ERP_WORKFLOW_PARCEL_INPUT_REQUIRED: [
    "Erfasse oder vervollständige die Packstücke am Lieferschein.",
    "Enter or complete the parcels on the delivery note.",
  ],
  ERP_WORKFLOW_CARRIER_LABEL_REQUIRED: [
    "Für mindestens ein Packstück fehlt das Etikett.",
    "At least one parcel is missing its label.",
  ],
  ERP_WORKFLOW_MANUAL_LABEL_REQUIRED: [
    "Lade das Versandetikett am Packstück hoch.",
    "Upload the shipping label to the parcel.",
  ],
  ERP_WORKFLOW_PRINT_AGENT_UNAVAILABLE: [
    "Öffne das PDF, drucke es und bestätige den Druck.",
    "Open the PDF, print it and confirm printing.",
  ],
  ERP_WORKFLOW_SHIPMENT_CANCELLATION_UNCERTAIN: [
    "Der Ausgang einer Versandstornierung muss abgeglichen werden.",
    "A shipment cancellation must be reconciled.",
  ],
  ERP_WORKFLOW_CONFIRMED_HANDOVER_REQUIRED: [
    "Die Versandübergabe muss für die gesamte Lieferung belegt sein.",
    "Handover evidence is required for the entire delivery.",
  ],
  ERP_WORKFLOW_INVOICE_DRAFT_REQUIRED: [
    "Ein gültiger Rechnungsentwurf ist erforderlich.",
    "A valid invoice draft is required.",
  ],
  ERP_WORKFLOW_INVOICE_SOURCE_CONFLICT: [
    "Die Lieferung ist bereits einem anderen Rechnungsbeleg zugeordnet.",
    "The delivery is already assigned to a different invoice document.",
  ],
  ERP_WORKFLOW_INVOICE_SOURCE_UNAVAILABLE: [
    "Für diese Lieferung steht keine abrechenbare Position zur Verfügung.",
    "This delivery has no billable positions available.",
  ],
  ERP_WORKFLOW_ISSUED_INVOICE_REQUIRED: [
    "Die Rechnung muss zuerst ausgestellt sein.",
    "The invoice must be issued first.",
  ],
  ERP_WORKFLOW_FINANCE_DUE_DATE_REQUIRED: [
    "Für die Rechnung fehlt ein verbindliches Fälligkeitsdatum. Prüfe die Zahlungsbedingungen in Finance.",
    "The invoice is missing a confirmed due date. Review the payment terms in Finance.",
  ],
  ERP_WORKFLOW_FINANCE_ISSUER_REQUIRED: [
    "Für die Rechnung muss ein eindeutiger Aussteller hinterlegt sein.",
    "The invoice requires an unambiguous issuer.",
  ],
  ERP_WORKFLOW_FINANCE_ISSUE_CONFIRMATION_REQUIRED: [
    "Finance muss die Ausstellung der Rechnung bestätigen.",
    "Finance must approve invoice issuance.",
  ],
  ERP_WORKFLOW_FINANCE_MAIL_CONFIRMATION_REQUIRED: [
    "Finance muss den Rechnungsversand per E-Mail bestätigen.",
    "Finance must approve sending the invoice by email.",
  ],
  ERP_WORKFLOW_FINANCE_MAIL_COMPOSER_REQUIRED: [
    "Prüfe Absender, Empfänger und E-Mail-Vorlage am Rechnungsbeleg.",
    "Check the sender, recipient and email template on the invoice.",
  ],
  ERP_WORKFLOW_FINANCE_APPROVER_REQUIRED: [
    "Für diese Bestätigung ist eine Finance-Berechtigung erforderlich.",
    "This approval requires Finance permission.",
  ],
  ERP_WORKFLOW_FINANCE_APPROVER_UNAVAILABLE: [
    "Die berechtigte Person ist für diese Bestätigung nicht verfügbar.",
    "The authorized approver is unavailable.",
  ],
  ERP_WORKFLOW_OUTPUT_DISABLED: [
    "Die Dokumentenausgabe ist deaktiviert.",
    "Document output is off.",
  ],
  ERP_WORKFLOW_OUTPUT_LOCATION_REQUIRED: [
    "Wähle einen Standort für den Druck.",
    "Choose a site for the print action.",
  ],
  ERP_WORKFLOW_OUTPUT_PRINT_PENDING: [
    "Der Workflow läuft nach bestätigter Druckübernahme weiter. Beim Browserdruck bestätigst du das Ergebnis in der Dokumentenausgabe.",
    "The workflow continues when the print job is accepted. For browser printing, confirm the result in Document output.",
  ],
  ERP_PRINT_ROUTE_REQUIRED: [
    "Für Dokument und Standort fehlt eine Druckerzuordnung.",
    "Configure a printer for this document and location.",
  ],
  ERP_PRINT_ROUTE_CONFLICT: [
    "Für Dokument und Ort ist bereits eine Druckerzuordnung vorhanden.",
    "This document and location already have a printer route.",
  ],
  ERP_PRINT_PRINTER_UNAVAILABLE: [
    "Der zugeordnete Drucker ist nicht verfügbar.",
    "The configured printer is unavailable.",
  ],
  ERP_PRINT_FORMAT_UNAVAILABLE: [
    "Das konfigurierte Ausgabeformat wird aktuell nicht ausgeführt.",
    "The configured output format cannot be executed yet.",
  ],
  ERP_PRINT_PAPER_UNSUPPORTED: [
    "Das Papierformat passt nicht zur Dokumentart.",
    "This paper format is unsuitable for the document type.",
  ],
  ERP_PRINT_ROUTE_CHANGED: [
    "Die Druckerzuordnung wurde geändert. Prüfe den Auftrag vor der Ausgabe.",
    "The printer route changed. Review the job before printing.",
  ],
  ERP_PRINT_RESULT_UNKNOWN: [
    "Der Druckstatus ist unklar. Gleiche das Ergebnis vor einem Nachdruck ab.",
    "The print result is unknown. Reconcile it before reprinting.",
  ],
  ERP_PRINT_EXECUTION_FAILED: [
    "Der Druck ist fehlgeschlagen. Öffne den Druckauftrag und veranlasse bei Bedarf einen Nachdruck.",
    "Printing failed. Open the print job to request a reprint if needed.",
  ],
  ERP_PRINT_REPRINT_ALREADY_EXISTS: [
    "Für diesen Auftrag gibt es bereits einen Nachdruck.",
    "A reprint already exists for this job.",
  ],
  ERP_PRINT_RECONCILIATION_REQUIRED: [
    "Der Druckversuch muss zuerst abgeglichen werden.",
    "Reconcile the print attempt first.",
  ],
  ERP_PRINT_NOT_CLAIMABLE: [
    "Der Auftrag kann zurzeit nicht übernommen werden.",
    "The job cannot be claimed now.",
  ],
  ERP_PRINT_ATTEMPT_CHANGED: [
    "Der Druckversuch gehört zu einer anderen Übernahme.",
    "The print attempt belongs to a different claim.",
  ],
  ERP_PRINT_LABEL_CHANGED: [
    "Das Versandetikett wurde geändert oder fehlt.",
    "The shipping label changed or is missing.",
  ],
  ERP_PRINT_PICK_LIST_EMPTY: [
    "Für den Auftrag gibt es keine offenen Kommissionierpositionen.",
    "No picking positions remain for the order.",
  ],
  ERP_OUTPUT_RULE_REQUIRED: [
    "Wähle eine Finance-Regel für diese Aktion.",
    "Select a Finance rule for this action.",
  ],
  ERP_OUTPUT_RULE_INACTIVE: [
    "Die zugeordnete Finance-Regel ist inaktiv.",
    "The assigned Finance rule is inactive.",
  ],
  ERP_OUTPUT_RULE_CHANGED: [
    "Die Finance-Regel wurde nach der Einplanung geändert.",
    "The Finance rule changed after the output was queued.",
  ],
  ERP_OUTPUT_RULE_SCOPE_MISMATCH: [
    "Die Versandart passt nicht zur Finance-Regel.",
    "The shipping method does not match the Finance rule.",
  ],
  ERP_OUTPUT_RULE_ACTION_MISMATCH: [
    "Die Finance-Regel gehört zu einer anderen Aktion.",
    "The Finance rule belongs to a different action.",
  ],
  ERP_OUTPUT_MAIL_RECIPIENT_REQUIRED: [
    "Es fehlt eine eindeutige passende Empfängeradresse im CRM.",
    "A single matching CRM email address is required.",
  ],
  ERP_OUTPUT_CONFIRMATION_REQUIRED: [
    "Für die aktuelle Auftragsrevision fehlt eine Auftragsbestätigung.",
    "The current order revision has no order confirmation.",
  ],
  SALES_XRECHNUNG_EXPORT_NOT_AVAILABLE: [
    "Für die Rechnung fehlt eine validierte XRechnung im Archiv.",
    "The invoice has no validated XRechnung in the archive.",
  ],
  ERP_WORKFLOW_INVOICE_MAIL_QUEUED: [
    "Der E-Mail-Versand wartet auf einen Versandnachweis.",
    "Invoice email is awaiting a delivery result.",
  ],
  ERP_WORKFLOW_INVOICE_MAIL_NEEDS_RECONCILIATION: [
    "Der E-Mail-Versand muss vor einer weiteren Aktion abgeglichen werden.",
    "The email result must be reconciled before another action.",
  ],
  ERP_WORKFLOW_CONNECT_UNAVAILABLE: [
    "Die Übermittlung an Connect ist derzeit nicht verfügbar.",
    "Sending to Connect is currently unavailable.",
  ],
  ERP_WORKFLOW_EXTERNAL_RESULT_UNKNOWN: [
    "Das Ergebnis des externen Dienstes ist unklar und muss abgeglichen werden.",
    "The external service result is unclear and needs reconciliation.",
  ],
  ERP_WORKFLOW_EXTERNAL_RETRY_REQUIRES_CONFIRMATION: [
    "Der Abgleich ist abgeschlossen. Prüfe das Ergebnis vor dem Fortsetzen.",
    "Reconciliation is complete. Check the result before resuming.",
  ],
  ERP_WORKFLOW_INTERRUPTED: [
    "Die Ausführung wurde unterbrochen. Prüfe den aktuellen Schritt.",
    "The run was interrupted. Check the current step.",
  ],
  ERP_WORKFLOW_ACTION_FAILED: [
    "Der Schritt ist fehlgeschlagen. Prüfe seine Voraussetzungen.",
    "The step failed. Check its prerequisites.",
  ],
  ERP_WORKFLOW_ACTOR_UNAVAILABLE: [
    "Für die Ausführung fehlt eine berechtigte Person.",
    "The run needs an authorized operator.",
  ],
  ERP_WORKFLOW_APPROVAL_NOT_PENDING: [
    "Der Schritt wartet nicht mehr auf Bestätigung.",
    "The step is no longer awaiting approval.",
  ],
  ERP_WORKFLOW_APPROVAL_CHANGED: [
    "Die Bestätigungsvorschau hat sich geändert. Lade sie erneut.",
    "The approval preview changed. Reload it.",
  ],
  ERP_WORKFLOW_CANNOT_CANCEL: [
    "Die Ausführung kann im aktuellen Status nicht abgebrochen werden.",
    "The run cannot be cancelled in its current state.",
  ],
  ERP_WORKFLOW_START_VERSION_CHANGED: [
    "Der Workflow wurde neu veröffentlicht. Prüfe die Auswahl mit der aktuellen Version.",
    "The workflow was republished. Check the selection against the current version.",
  ],
  ERP_WORKFLOW_CANNOT_RESUME: [
    "Die Ausführung kann im aktuellen Status nicht fortgesetzt werden.",
    "The run cannot be resumed in its current state.",
  ],
  PROJECT_PAUSED: ["Das Projekt ist pausiert.", "The project is paused."],
  NOT_FOUND: ["Der Eintrag ist nicht verfügbar.", "The record is unavailable."],
  FORBIDDEN: [
    "Für diese Aktion fehlt die Berechtigung.",
    "You do not have permission for this action.",
  ],
};

export function workflowReason(code: string | null | undefined, L: Localize) {
  if (!code) return null;
  const labels = reasonLabels[code];
  return labels ? L(...labels) : code;
}

export function workflowError(error: unknown, L: Localize) {
  if (error instanceof ApiError) {
    const known = reasonLabels[error.code];
    if (known) return L(...known);
    if (error.status === 401 || error.status === 403)
      return L(
        "Für diese Aktion fehlt die Berechtigung.",
        "You do not have permission for this action.",
      );
    if (error.status === 409)
      return L(
        "Der Eintrag wurde geändert. Lade die Ansicht erneut.",
        "The record changed. Reload the view.",
      );
    return (
      workflowReason(error.code, L) ??
      L("Die Aktion ist fehlgeschlagen.", "The action failed.")
    );
  }
  return L(
    "Die Aktion konnte nicht abgeschlossen werden.",
    "The action could not be completed.",
  );
}

export function workflowDate(value: string, locale: string) {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}
