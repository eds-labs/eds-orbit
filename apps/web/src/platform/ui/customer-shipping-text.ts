const labels: Record<string, [string, string]> = {
  pending: ["Vorbereitet", "Prepared"],
  booking: ["Buchung läuft", "Booking"],
  uncertain: ["Buchung abgleichen", "Reconcile booking"],
  booked: ["Etikett gebucht", "Label booked"],
  label_created: ["Etikett erstellt", "Label created"],
  in_transit: ["Unterwegs", "In transit"],
  out_for_delivery: ["In Zustellung", "Out for delivery"],
  delivered: ["Zugestellt", "Delivered"],
  requested: ["Retoure angelegt", "Return requested"],
  received: ["Retoure eingegangen", "Return received"],
  document: ["Dokument", "Document"],
  offer: ["Angebot", "Offer"],
  shipment: ["Sendung", "Shipment"],
  return: ["Retoure", "Return"],
};
export const shippingText = (key: string, de: boolean) =>
  labels[key]?.[de ? 0 : 1] ?? key;
