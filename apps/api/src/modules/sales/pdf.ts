import { pickListBarcode } from "./pick-list-barcode.ts";
import type { SalesPickListPreview } from "../../../../../packages/schemas/src/sales-pick-list.ts";
import type { SalesInvoiceAdvanceApplication } from "../../../../../packages/schemas/src/sales-order-advance.ts";
import type { SalesOrderConfirmationSnapshot } from "../../../../../packages/schemas/src/sales-order-confirmation.ts";
import {
  formattedSalesDocumentAddress,
  type SalesDocumentAddresses,
  type SalesDocumentAddressSnapshot,
} from "../../../../../packages/schemas/src/sales-document-addresses.ts";
import type { SalesLineTotalsView } from "../../../../../packages/schemas/src/sales-line.ts";
import type { SalesQuantity } from "../../../../../packages/module-contracts/src/sales-quantities.ts";

// WinAnsi's extra printable characters in byte order (unassigned bytes use null).
const winAnsiExtras = [
  "€",
  null,
  "‚",
  "ƒ",
  "„",
  "…",
  "†",
  "‡",
  "ˆ",
  "‰",
  "Š",
  "‹",
  "Œ",
  null,
  "Ž",
  null,
  null,
  "‘",
  "’",
  "“",
  "”",
  "•",
  "–",
  "—",
  "˜",
  "™",
  "š",
  "›",
  "œ",
  null,
  "ž",
  "Ÿ",
];

function pdfString(text: string): string {
  const bytes = Array.from(text, (char) => {
    if (/^[\x20-\x7e\xa0-\xff]$/u.test(char)) return char;
    const offset = winAnsiExtras.indexOf(char);
    if (offset >= 0) return String.fromCharCode(0x80 + offset);
    throw new Error("PDF_CHARACTER_UNSUPPORTED");
  }).join("");
  return bytes.replace(/[\\()]/g, (char) => "\\" + char);
}

function pdfTextRows(text: string): string[] {
  return text
    .normalize("NFC")
    .replace(/\t/g, "    ")
    .split(/\r\n|[\n\r\u2028\u2029]/u)
    .flatMap((line) => line.match(/.{1,50}/gu) ?? [""]);
}

/** Validate with the same encoder that will render the committed line. */
export function assertPdfLineText(
  articleName: string,
  salesDescription?: string | null,
) {
  for (const row of pdfTextRows(articleName)) pdfString(row);
  if (salesDescription)
    for (const row of pdfTextRows(salesDescription)) pdfString(row);
}

function pdfUnitLabel(unitCode?: string) {
  if (!unitCode) return "";
  try {
    assertPdfLineText(unitCode);
    return ` ${unitCode}`;
  } catch {
    // Legacy implicit unit labels were never rendered and may use a script
    // outside this PDF encoder. The exact label remains in the snapshot.
    return "";
  }
}

/** Deterministic, archived PDF. This is a human-readable pilot document, not EN16931. */
export function invoicePdf(snapshot: {
  number: string;
  issuer: unknown;
  recipient: unknown;
  currency: string;
  contentLanguage?: string;
  issueDate: string;
  dueDate: string;
  paymentConditions?: { term?: { discount: { basisPoints: number } | null } };
  discountUntil?: string | null;
  installments?: { dueOn: string; amount: string }[];
  deliveredOn?: string;
  deliverySources?: Array<{ deliveryReference: string; deliveredOn: string }>;
  serviceProof?: { reference: string; performedOn: string };
  immediateSale?: { orderReference: string; soldOn: string };
  total: string;
  advanceApplication?: SalesInvoiceAdvanceApplication;
  crossBorderTax?: { treatment: "intra_community" | "export"; buyerVatId?: string; dispatchCountry?: string };
  lines: Array<{
    description: string;
    articleName?: string;
    salesDescription?: string | null;
    deliveryReference?: string;
    orderReference?: string;
    serviceProofReference?: string;
    performedOn?: string;
    quantity: SalesQuantity;
    unitCode?: string;
    unitNet: string;
    amount: string;
    tax: string;
    taxBasisPoints: number;
  }>;
}) {
  const flatten = (value: unknown): string[] => {
    if (typeof value === "object" && value !== null)
      return Object.entries(value).flatMap(([k, v]) =>
        v ? [`${k}:`, ...flatten(v)] : [],
      );
    return [String(value)];
  };
  const advance = snapshot.advanceApplication;
  const advanceAmounts = (
    title: string,
    { net, tax, gross }: SalesInvoiceAdvanceApplication["total"],
  ) => [title, `Netto ${net} EUR`, `USt ${tax} EUR`, `Brutto ${gross} EUR`];
  const discount = snapshot.paymentConditions?.term?.discount;
  const discountRows: string[] = [];
  const german = snapshot.contentLanguage?.split("-")[0].toLowerCase() === "de";
  const installments =
    snapshot.installments?.map(
      ({ dueOn, amount }, index) =>
        `${german ? "Rate" : "Installment"} ${index + 1}: ${amount} ${snapshot.currency} / ${dueOn}`,
    ) ?? [];

  if (discount && snapshot.discountUntil) {
    const rate = new Intl.NumberFormat(german ? "de" : "en", {
      maximumFractionDigits: 2,
    }).format(discount.basisPoints / 100);
    discountRows.push(
      german
        ? `Skonto ${rate} % bis ${snapshot.discountUntil}`
        : `Early-payment discount ${rate}% until ${snapshot.discountUntil}`,
    );
  }
  const lines = [
    advance
      ? `TESTBELEG · Schlussrechnung ${snapshot.number}`
      : `Invoice ${snapshot.number}`,
    ...(advance ? ["Synthetischer Entwicklungstest F06"] : []),
    ...(advance
      ? [`Ausgestellt ${snapshot.issueDate}`, `Fällig ${snapshot.dueDate}`]
      : [`Issued ${snapshot.issueDate} | Due ${snapshot.dueDate}`]),
    ...discountRows,
    ...installments,
    ...(snapshot.immediateSale
      ? [
          `${german ? "Direktverkauf" : "Direct sale"} ${snapshot.immediateSale.orderReference} | ${snapshot.immediateSale.soldOn}`,
        ]
      : snapshot.serviceProof
        ? [
            `${german ? "Leistungsnachweis" : "Service proof"} ${snapshot.serviceProof.reference} | ${snapshot.serviceProof.performedOn}`,
          ]
        : (snapshot.deliverySources?.flatMap(
            ({ deliveryReference, deliveredOn }) =>
              advance
                ? [
                    `Lieferbeleg ${deliveryReference}`,
                    `Geliefert ${deliveredOn}`,
                  ]
                : [`Delivery ${deliveryReference} | ${deliveredOn}`],
          ) ?? [
            advance
              ? `Geliefert ${snapshot.deliveredOn}`
              : `Delivery ${snapshot.deliveredOn}`,
          ])),
    "Issuer",
    ...flatten(snapshot.issuer),
    "Recipient",
    ...flatten(snapshot.recipient),
    ...(snapshot.crossBorderTax?.buyerVatId
      ? [`${german ? "USt-IdNr. des Abnehmers" : "Customer VAT ID"}: ${snapshot.crossBorderTax.buyerVatId}`]
      : []),
    ...(snapshot.crossBorderTax?.treatment === "intra_community"
      ? [german
        ? snapshot.crossBorderTax.dispatchCountry === "DE"
          ? "Steuerfreie innergemeinschaftliche Lieferung (§ 4 Nr. 1 Buchst. b, § 6a UStG)"
          : "Steuerfreie innergemeinschaftliche Lieferung (Art. 138 der Richtlinie 2006/112/EG)"
        : "VAT-exempt intra-Community supply (Article 138 of Directive 2006/112/EC)"]
      : snapshot.crossBorderTax?.treatment === "export"
        ? [german
          ? snapshot.crossBorderTax.dispatchCountry === "DE"
            ? "Steuerfreie Ausfuhrlieferung (§ 4 Nr. 1 Buchst. a, § 6 UStG)"
            : "Steuerfreie Ausfuhrlieferung (Art. 146 der Richtlinie 2006/112/EG)"
          : "VAT-exempt export (Article 146 of Directive 2006/112/EC)"]
        : []),
    ...snapshot.lines.flatMap((l) => [
      l.articleName ?? l.description,
      ...(l.articleName && l.salesDescription ? [l.salesDescription] : []),
      ...(l.deliveryReference
        ? [
            `Delivery ${l.deliveryReference}${l.orderReference ? ` | Sales order ${l.orderReference}` : ""}`,
          ]
        : []),
      ...(l.serviceProofReference && l.performedOn
        ? [
            `${german ? "Nachweis Direktverkauf" : "Direct sale proof"} ${l.serviceProofReference} | ${l.performedOn}`,
          ]
        : []),
      ...(advance
        ? [
            `Menge ${l.quantity}${pdfUnitLabel(l.unitCode)}`,
            `Einzelpreis ${l.unitNet} EUR`,
            `Netto ${l.amount} EUR`,
            `USt ${l.tax} EUR (${l.taxBasisPoints / 100} %)`,
          ]
        : [
            `${l.quantity}${(snapshot.serviceProof || l.serviceProofReference) && l.unitCode ? ` ${l.unitCode}` : pdfUnitLabel(l.unitCode)} x ${l.unitNet} | net ${l.amount} | tax ${l.tax} (${l.taxBasisPoints / 100}%)`,
          ]),
    ]),
    ...(advance
      ? [
          ...advanceAmounts("Gesamtleistung", advance.total),
          ...advance.sources.flatMap(
            ({ documentNumber, valueDate, applied }) => [
              "Anzahlungsbeleg",
              documentNumber,
              `Eingangsdatum ${valueDate}`,
              ...advanceAmounts("Verrechnet", applied),
            ],
          ),
          ...advanceAmounts("Verrechnete Anzahlungen", advance.applied),
          ...advanceAmounts("Offener Rest", advance.remaining),
        ]
      : [`Total ${snapshot.total} ${snapshot.currency}`]),
  ];
  return renderSalesTextPdf(lines, snapshot.contentLanguage);
}

function labeled(label: string, value: string | null | undefined) {
  return value ? [`${label}: ${value}`] : [];
}

/** Human-readable Sales output. The archived bytes are the issued version. */
export function orderConfirmationPdf(snapshot: SalesOrderConfirmationSnapshot) {
  const de = snapshot.contentLanguage?.split("-")[0]?.toLowerCase() === "de";
  const l = (german: string, english: string) => (de ? german : english);
  const {
    issuer,
    recipient,
    documentAddresses,
    paymentConditions,
    destination,
  } = snapshot;
  const term = paymentConditions?.term;
  const address = issuer.address;
  const rows = [
    `${l("Auftragsbestätigung", "Order confirmation")} ${snapshot.number}`,
    `${l("Auftrag", "Order")} ${snapshot.orderReference} · ${l("Fassung", "Revision")} ${snapshot.orderRevision}`,
    `${l("Ausgestellt", "Issued")} ${snapshot.issuedAt.slice(0, 10)}`,
    ...labeled(l("Ihr Zeichen", "Your reference"), snapshot.customerReferences?.yourReference),
    ...labeled(l("Bestellnummer des Bestellers", "Customer purchase order number"), snapshot.customerReferences?.customerPurchaseOrderNumber),
    ...(snapshot.sourceOffer
      ? [
          `${l("Angebot", "Offer")} ${snapshot.sourceOffer.externalKey} · V${snapshot.sourceOffer.revision}`,
        ]
      : []),
    l("Aussteller", "Issuer"),
    [issuer.legalName, issuer.legalForm].filter(Boolean).join(" "),
    [address.street, address.houseNumber].filter(Boolean).join(" "),
    ...[address.addressLine2, address.extra].filter(Boolean),
    [address.postalCode, address.city].filter(Boolean).join(" "),
    address.region ?? "",
    address.country,
    ...labeled(l("Kontakt", "Contact"), issuer.contact),
    ...labeled(l("Steuernummer", "Tax number"), issuer.taxNumber),
    ...labeled(l("USt-IdNr.", "VAT ID"), issuer.vatId),
    ...labeled(l("Register", "Register"), issuer.registerName),
    ...labeled(
      l("Registernummer", "Registration number"),
      issuer.registerNumber,
    ),
    l("Empfänger", "Recipient"),
    recipient.name,
    recipient.address,
    recipient.country,
    ...(documentAddresses?.billing
      ? [
          l("Rechnungsadresse", "Billing address"),
          documentAddresses.billing.name,
          formattedSalesDocumentAddress(documentAddresses.billing),
          documentAddresses.billing.countryCode,
        ]
      : []),
    ...(documentAddresses?.shipping
      ? [
          l("Lieferadresse", "Shipping address"),
          documentAddresses.shipping.name,
          formattedSalesDocumentAddress(documentAddresses.shipping),
          documentAddresses.shipping.countryCode,
        ]
      : []),
    ...(destination
      ? [
          `${l("Erfüllung", "Fulfilment")}: ${
            {
              delivery: l("Lieferung", "Delivery"),
              pickup: l("Abholung", "Pickup"),
              service: l("Leistung", "Service"),
            }[destination.kind]
          } · ${destination.country}`,
        ]
      : []),
    ...labeled(l("Versandart", "Shipping method"), snapshot.shippingMethod),
    ...labeled(
      l("Lieferbedingungen", "Delivery terms"),
      snapshot.deliveryTerms,
    ),
    ...labeled(
      l("Zahlungsart", "Payment method"),
      paymentConditions?.method?.name,
    ),
    ...(term
      ? [
          `${l("Zahlungsbedingung", "Payment term")}: ${term.name} · ${term.dueDays} ${l("Tage", "days")}`,
          ...(term.discount
            ? [
                `${l("Skonto", "Early-payment discount")}: ${term.discount.basisPoints / 100}% / ${term.discount.days} ${l("Tage", "days")}`,
              ]
            : []),
          ...(term.installments ?? []).map(
            (part, index) =>
              `${l("Rate", "Installment")} ${index + 1}: ${part.basisPoints / 100}% / ${part.days} ${l("Tage", "days")}`,
          ),
        ]
      : []),
    l("Positionen", "Order line items"),
    ...snapshot.lines.flatMap((line, index) => [
      `${index + 1}. ${line.articleName ?? line.description}`,
      ...(line.articleName && line.salesDescription
        ? [line.salesDescription]
        : []),
      `${line.quantity}${line.unitCode ? ` ${line.unitCode}` : ""} x ${line.unitNet} ${snapshot.currency}`,
      `${l("Netto", "Net")} ${line.net} | ${l("Steuer", "Tax")} ${line.tax} (${line.taxBasisPoints / 100}%)`,
      ...(line.discountBasisPoints
        ? [
            `${l("Berücksichtigter Rabatt", "Discount applied")}: ${line.discountBasisPoints / 100}%`,
          ]
        : []),
    ]),
    `${l("Summe netto", "Net total")} ${snapshot.totals.net} ${snapshot.currency}`,
    `${l("Steuersumme", "Tax total")} ${snapshot.totals.tax} ${snapshot.currency}`,
    `${l("Gesamtbetrag", "Gross total")} ${snapshot.totals.gross} ${snapshot.currency}`,
  ];
  return renderSalesTextPdf(
    rows.filter((row): row is string => Boolean(row)),
    snapshot.contentLanguage,
  );
}

type OutputRecipient = { name: string; address: string; country: string };

type OutputLine = {
  description: string;
  articleName?: string;
  salesDescription?: string | null;
  quantity: SalesQuantity;
};

type OutputCopy = (de: string, en: string) => string;

function outputCopy(language: string): OutputCopy {
  const de = language.toLowerCase().split("-")[0] === "de";
  return (german, english) => (de ? german : english);
}

function outputRecipient(l: OutputCopy, recipient: OutputRecipient) {
  return [
    l("Empfänger", "Recipient"),
    recipient.name,
    recipient.address,
    recipient.country,
  ];
}

function outputAddress(
  title: string,
  address: SalesDocumentAddressSnapshot | undefined,
) {
  return address
    ? [
        title,
        address.name,
        formattedSalesDocumentAddress(address),
        address.countryCode,
      ]
    : [];
}

function outputLineText(line: OutputLine, index: number) {
  return [
    `${index + 1}. ${line.articleName ?? line.description}`,
    ...(line.articleName && line.salesDescription
      ? [line.salesDescription]
      : []),
  ];
}

/** Output for an already released offer revision. */
export function salesOfferPdf(snapshot: {
  reference: string;
  revision: number;
  releasedOn: string;
  validThrough?: string;
  language: string;
  currency: string;
  recipient: OutputRecipient;
  documentAddresses?: SalesDocumentAddresses;
  paymentConditions?: SalesOrderConfirmationSnapshot["paymentConditions"];
  deliveryTerms?: string | null;
  shippingMethod?: string | null;
  amounts: SalesLineTotalsView;
  lines: Array<
    OutputLine & {
      unit?: string;
      unitCode?: string;
      unitSnapshot?: { unitCode: string };
      taxBasisPoints: number;
      discountBasisPoints?: number;
    }
  >;
}) {
  const l = outputCopy(snapshot.language);
  const addresses = snapshot.documentAddresses;
  const { currency } = snapshot;
  const term = snapshot.paymentConditions?.term;
  const rows = [
    `${l("Angebot", "Offer")} ${snapshot.reference}`,
    `${l("Fassung", "Revision")} ${snapshot.revision} · ${l("Freigegeben", "Released")} ${snapshot.releasedOn}`,
    ...labeled(l("Gültig bis", "Valid through"), snapshot.validThrough),
    ...outputRecipient(l, snapshot.recipient),
    ...outputAddress(
      l("Rechnungsadresse", "Billing address"),
      addresses?.billing,
    ),
    ...outputAddress(
      l("Lieferadresse", "Shipping address"),
      addresses?.shipping,
    ),
    ...labeled(l("Versandart", "Shipping method"), snapshot.shippingMethod),
    ...labeled(
      l("Lieferbedingungen", "Delivery terms"),
      snapshot.deliveryTerms,
    ),
    ...labeled(
      l("Zahlungsart", "Payment method"),
      snapshot.paymentConditions?.method?.name,
    ),
    ...(term
      ? [
          `${l("Zahlungsbedingung", "Payment term")}: ${term.name} · ${term.dueDays} ${l("Tage", "days")}`,
          ...(term.discount
            ? [
                `${l("Skonto", "Early-payment discount")}: ${term.discount.basisPoints / 100}% / ${term.discount.days} ${l("Tage", "days")}`,
              ]
            : []),
          ...(term.installments ?? []).map(
            (part, index) =>
              `${l("Rate", "Installment")} ${index + 1}: ${part.basisPoints / 100}% / ${part.days} ${l("Tage", "days")}`,
          ),
        ]
      : []),
    l("Positionen", "Line items"),
    ...snapshot.lines.flatMap((line, index) => {
      const amount = snapshot.amounts.lines[index]!;
      const unit = line.unitSnapshot?.unitCode ?? line.unitCode ?? line.unit;
      return [
        ...outputLineText(line, index),
        `${line.quantity}${unit ? ` ${unit}` : ""} x ${amount.effectiveUnitNet} ${currency}`,
        `${l("Netto", "Net")} ${amount.net} | ${l("Steuer", "Tax")} ${amount.tax} (${line.taxBasisPoints / 100}%)`,
        ...(line.discountBasisPoints
          ? [
              `${l("Berücksichtigter Rabatt", "Discount applied")}: ${line.discountBasisPoints / 100}%`,
            ]
          : []),
      ];
    }),
    `${l("Summe netto", "Net total")} ${snapshot.amounts.totals.net} ${currency}`,
    `${l("Steuersumme", "Tax total")} ${snapshot.amounts.totals.tax} ${currency}`,
    `${l("Gesamtbetrag", "Gross total")} ${snapshot.amounts.totals.gross} ${currency}`,
  ];
  return renderSalesTextPdf(rows, snapshot.language);
}

/** Quantity-only output for a booked delivery, including retained source revisions. */
export function salesDeliveryPdf(snapshot: {
  reference: string;
  deliveredOn: string;
  language: string;
  recipient: OutputRecipient;
  shippingAddress?: SalesDocumentAddressSnapshot;
  destination?: SalesOrderConfirmationSnapshot["destination"];
  deliveryTerms?: string | null;
  shippingMethod?: string | null;
  lines: Array<
    OutputLine & {
      orderReference: string;
      orderRevision: number;
      unit?: string;
    }
  >;
}) {
  const l = outputCopy(snapshot.language);
  const rows = [
    `${l("Lieferschein", "Delivery note")} ${snapshot.reference}`,
    `${l("Geliefert am", "Delivered on")} ${snapshot.deliveredOn}`,
    ...outputRecipient(l, snapshot.recipient),
    ...outputAddress(
      l("Lieferadresse", "Shipping address"),
      snapshot.shippingAddress,
    ),
    ...(snapshot.destination
      ? [
          `${l("Erfüllung", "Fulfilment")}: ${
            {
              delivery: l("Lieferung", "Delivery"),
              pickup: l("Abholung", "Pickup"),
              service: l("Leistung", "Service"),
            }[snapshot.destination.kind]
          } · ${snapshot.destination.country}`,
        ]
      : []),
    ...labeled(l("Versandart", "Shipping method"), snapshot.shippingMethod),
    ...labeled(
      l("Lieferbedingungen", "Delivery terms"),
      snapshot.deliveryTerms,
    ),
    l("Gelieferte Positionen", "Delivered line items"),
    ...snapshot.lines.flatMap((line, index) => [
      ...outputLineText(line, index),
      `${l("Auftrag", "Order")} ${line.orderReference} · ${l("Fassung", "Revision")} ${line.orderRevision}`,
      `${l("Menge", "Quantity")}: ${line.quantity}${line.unit ? ` ${line.unit}` : ""}`,
    ]),
  ];
  return renderSalesTextPdf(rows, snapshot.language);
}

export function salesPickListPdf(
  reference: string,
  plan: SalesPickListPreview,
  compact: boolean,
  state: "preview" | "confirmed",
  orderId: string,
) {
  const rows = [
    `Pick list / Kommissionierliste — ${reference}`,
    state === "confirmed" ? "Confirmed / Bestaetigt" : "Preview / Vorschau",
  ];
  for (const group of plan.groups) {
    rows.push("", `${group.warehouseCode} / ${group.binCode}`);
    for (const position of group.positions) {
      rows.push(`${position.sku}   ${position.quantity} ${position.unitCode}`);
      if (!compact) rows.push(position.itemTitle);
      const trace = [position.lotNumber, position.serialNumber, position.expiryDate].filter(Boolean);
      if (trace.length) rows.push(trace.join(" / "));
    }
  }
  return renderSalesTextPdf(rows, undefined, pickListBarcode(orderId));
}

function renderSalesTextPdf(rows: string[], contentLanguage?: string, firstPageMark?: string) {
  const lines = rows.flatMap(pdfTextRows);
  const pages: string[][] = [];
  for (let index = 0; index < lines.length;) {
    const count = index === 0 && firstPageMark ? 46 : 49;
    pages.push(lines.slice(index, index + count));
    index += count;
  }
  const language = contentLanguage
    ? ` /Lang (${pdfString(contentLanguage)})`
    : "";
  const objects: string[] = [
    `<< /Type /Catalog /Pages 2 0 R${language} >>`,
    "",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  ];
  const pageIds: number[] = [];
  for (const [page, p] of pages.entries()) {
    const mark = page === 0 ? firstPageMark : undefined;
    const id = objects.length + 1;
    pageIds.push(id);
    const stream = `${mark ? `${mark}\n` : ""}BT /F1 10 Tf 45 ${mark ? 753 : 795} Td 14 TL ${p.map((s, i) => (i ? "T* " : "") + `(${pdfString(s)}) Tj`).join("\n")} ET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${id + 1} 0 R >>`,
      `<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`,
    );
  }
  objects[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`;
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((o, i) => {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((o) => String(o).padStart(10, "0") + " 00000 n \n")
    .join(
      "",
    )}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}
