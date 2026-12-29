import { ApiError } from "@/lib/api";

export type LocalizeShipment = (de: string, en: string) => string;

export function workflowIssue(code: string | undefined, L: LocalizeShipment) {
  switch (code) {
    case "SHIPMENT_WORKFLOW_VERSION_CONFLICT":
    case "SHIPMENT_VERSION_CONFLICT":
    case "SHIPMENT_CHANGED":
    case "VERSION_CONFLICT":
      return L(
        "Die Paketdaten wurden geändert. Lade den Versandstatus neu.",
        "The parcel changed. Refresh the shipping status.",
      );
    case "COMMERCE_SHIPMENT_ORIGIN_UNVERIFIED":
    case "COMMERCE_SHIPMENT_CHANNEL_MISMATCH":
      return L("Die Kanalherkunft der Paketpositionen muss geklärt werden.", "Verify the sales channel for the parcel positions.");
    case "COMMERCE_SHIPMENT_CHANNEL_UNAVAILABLE":
      return L("Der Verkaufskanal ist für diese Sendung nicht verfügbar.", "The sales channel is unavailable for this shipment.");
    case "COMMERCE_SHIPMENT_METHOD_UNMAPPED":
      return L("Für den externen Versandcode fehlt eine aktuelle Freigabe.", "The external shipping method needs a current approval.");
    case "COMMERCE_SHIPMENT_METHOD_CHANGED":
    case "COMMERCE_SHIPMENT_MANAGED_REQUIRED":
      return L("Prüfe die freigegebene Versandart und die Zuordnung des Pakets.", "Review the approved shipping method and the parcel assignment.");
    case "SHIPPING_TARIFF_PREVIEW_CHANGED":
      return L("Die Tarifentscheidung hat sich geändert. Prüfe das Paket erneut.", "The tariff decision changed. Review the parcel again.");
    case "PRIORITY_CONFLICT":
      return L("Mehrere Versandregeln haben dieselbe Priorität.", "Multiple shipping rules share the same priority.");
    case "CONTEXT_INCOMPLETE":
      return L("Für die Versandregel fehlen Angaben zum Paket.", "The shipping rule needs more parcel details.");
    case "RULE_EXCLUDED":
      return L("Die wirksame Versandregel schließt diese Sendung aus.", "The applicable shipping rule excludes this shipment.");
    case "SHIPMENT_QUANTITY_EXCEEDED":
      return L(
        "Die verfügbare Menge hat sich geändert. Prüfe den Paketinhalt.",
        "The available quantity changed. Review the parcel contents.",
      );
    case "PRODUCT_OPERATION_BLOCKED":
    case "PRODUCT_OPERATION_INCOMPLETE":
      return L(
        "Die Sicherheitsprüfung muss vor dem Versand geklärt sein.",
        "Resolve the shipment assessment before dispatch.",
      );
    case "SHIPPING_TRACKING_REQUIRED":
    case "SHIPPING_TRACKING_NUMBER_REQUIRED":
    case "TRACKING_NUMBER_REQUIRED":
      return L(
        "Für diese Versandart ist eine Sendungsnummer erforderlich.",
        "This shipping method requires a tracking number.",
      );
    case "SHIPPING_TRACKING_NOT_SUPPORTED":
      return L(
        "Die Sendungsnummer passt nicht zur Versandart oder zum gespeicherten Tracking.",
        "The tracking number conflicts with the shipping method or saved tracking.",
      );
    case "SHIPMENT_LABEL_ALREADY_STORED":
      return L(
        "Für dieses Paket ist bereits ein Etikett gespeichert.",
        "This parcel already has a stored label.",
      );
    case "SHIPPING_LABEL_CHANGED":
    case "SHIPMENT_LABEL_NOT_AVAILABLE":
    case "SHIPPING_LABEL_FILE_INVALID":
    case "SHIPPING_LABEL_FORMAT_UNSUPPORTED":
      return L(
        "Das PDF-Etikett ist für dieses Paket nicht zulässig oder nicht mehr verfügbar.",
        "This PDF label is unavailable or unsupported for this parcel.",
      );
    case "SHIPMENT_CANCELLATION_ACTIVE":
    case "SHIPMENT_CANCELLED_OR_PENDING":
      return L(
        "Das Paket ist storniert oder wird gerade storniert.",
        "This parcel is cancelled or cancellation is pending.",
      );
    case "SHIPMENT_CANCELLATION_UNAVAILABLE":
      return L(
        "In diesem Status kann das Paket nicht mehr storniert werden.",
        "This parcel cannot be cancelled in its current state.",
      );
    case "SHIPMENT_EXTERNAL_VOID_CONFIRMATION_REQUIRED":
      return L(
        "Erfasse die Bestätigung des externen Stornos.",
        "Enter confirmation of the external cancellation.",
      );
    case "SHIPMENT_BOOKING_DATA_LOCKED":
    case "SHIPMENT_EDIT_UNAVAILABLE":
      return L(
        "Dieses Paket kann nicht mehr bearbeitet werden.",
        "This parcel can no longer be edited.",
      );
    case "SHIPMENT_REPLACEMENT_NOT_ALLOWED":
    case "SHIPMENT_REPLACEMENT_EXISTS":
      return L(
        "Für dieses Paket kann kein weiterer Ersatz angelegt werden.",
        "A further replacement cannot be created for this parcel.",
      );
    case "RECONCILIATION_IN_PROGRESS":
      return L(
        "Die Anbieterprüfung läuft bereits.",
        "The provider check is already in progress.",
      );
    case "RECONCILIATION_NOT_APPLICABLE":
      return L(
        "Der Anbieterstatus hat sich geändert. Aktualisiere das Paket.",
        "The provider status changed. Refresh the parcel.",
      );
    case "SHIPMENT_VOID_RECONCILIATION_REQUIRED":
    case "CARRIER_RECONCILIATION_REQUIRED":
      return L(
        "Der Anbieterstatus ist unklar. Prüfe das vorhandene Ergebnis.",
        "The provider outcome is unclear. Check the existing result.",
      );
    case "SHIPPING_PACKAGING_CONFIRMATION_REQUIRED":
      return L(
        "Bestätige die Verpackung, bevor du das Paket übergibst.",
        "Confirm the packaging before handing over the parcel.",
      );
    case "SHIPMENT_ALREADY_HANDED_OVER":
      return L(
        "Für dieses Paket ist die Übergabe bereits belegt.",
        "Handover has already been confirmed for this parcel.",
      );
    case "SHIPMENT_ALREADY_BOOKED":
      return L(
        "Das Paket wurde bereits gebucht.",
        "This parcel is already booked.",
      );
    case "SHIPPING_METHOD_NOT_ASSIGNED":
      return L(
        "Für das Paket ist keine Versandart gespeichert.",
        "This parcel has no saved shipping method.",
      );
    case "SHIPMENT_AUTOMATIC_BOOKING_UNAVAILABLE":
      return L(
        "Für dieses Paket ist keine Testbuchung verfügbar.",
        "Test booking is unavailable for this parcel.",
      );
    case "SHIPMENT_HANDOVER_UNAVAILABLE":
      return L(
        "Übergabe für dieses Paket ist derzeit nicht möglich.",
        "Handover is currently unavailable for this parcel.",
      );
    case "SHIPMENT_BATCH_PREVIEW_CHANGED":
      return L(
        "Paketdaten haben sich seit der Vorschau geändert. Prüfe die Auswahl erneut.",
        "Parcels changed after preview. Check the selection again.",
      );
    case "SHIPMENT_BATCH_BOOKING_NOT_STARTED":
      return L(
        "Die Buchung wurde noch nicht ausgelöst. Prüfe das Paket erneut.",
        "Booking has not started yet. Check the parcel again.",
      );
    case "SHIPMENT_BATCH_BOOKING_FAILED":
    case "SHIPMENT_BATCH_ITEM_FAILED":
      return L(
        "Die Aktion für dieses Paket ist fehlgeschlagen.",
        "The action failed for this parcel.",
      );
    case "SHIPMENT_BATCH_NOT_FOUND":
    case "FORBIDDEN":
      return L(
        "Deine Rolle erlaubt diese Aktion nicht.",
        "Your role does not allow this action.",
      );
    case "NOT_FOUND":
      return L(
        "Der Eintrag ist nicht mehr verfügbar.",
        "This record is no longer available.",
      );
    case undefined:
      return null;
    default:
      return L(
        `Aktion nicht verfügbar (${code}).`,
        `Action unavailable (${code}).`,
      );
  }
}

export function workflowActionError(
  error: unknown,
  L: LocalizeShipment,
): never {
  if (error instanceof ApiError) {
    throw new Error(
      workflowIssue(error.code, L) ??
        L(
          "Die Versandaktion ist fehlgeschlagen.",
          "The shipping action failed.",
        ),
    );
  }
  throw error;
}
