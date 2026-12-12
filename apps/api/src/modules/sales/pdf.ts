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
  deliveredOn: string;
  total: string;
  lines: Array<{
    description: string;
    articleName?: string;
    salesDescription?: string | null;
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
    `Invoice ${snapshot.number}`,
    `Issued ${snapshot.issueDate} | Due ${snapshot.dueDate}`,
    ...discountRows,
    ...installments,
    `Delivery ${snapshot.deliveredOn}`,
    "Issuer",
    ...flatten(snapshot.issuer),
    "Recipient",
    ...flatten(snapshot.recipient),
    ...snapshot.lines.flatMap((l) => [
      l.articleName ?? l.description,
      ...(l.articleName && l.salesDescription ? [l.salesDescription] : []),
      `${l.quantity}${pdfUnitLabel(l.unitCode)} x ${l.unitNet} | net ${l.amount} | tax ${l.tax} (${l.taxBasisPoints / 100}%)`,
    ]),
    `Total ${snapshot.total} ${snapshot.currency}`,
  ].flatMap(pdfTextRows);
  const pages: string[][] = [];
  for (let i = 0; i < lines.length; i += 49) pages.push(lines.slice(i, i + 49));
  const language = snapshot.contentLanguage
    ? ` /Lang (${pdfString(snapshot.contentLanguage)})`
    : "";
  const objects: string[] = [
    `<< /Type /Catalog /Pages 2 0 R${language} >>`,
    "",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  ];
  const pageIds: number[] = [];
  for (const p of pages) {
    const id = objects.length + 1;
    pageIds.push(id);
    const stream = `BT /F1 10 Tf 45 795 Td 14 TL ${p.map((s, i) => (i ? "T* " : "") + `(${pdfString(s)}) Tj`).join("\n")} ET`;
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
