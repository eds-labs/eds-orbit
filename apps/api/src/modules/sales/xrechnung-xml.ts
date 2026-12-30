type XRechnungParty = {
  name: string;
  street: string;
  postalCode: string;
  city: string;
  email: string;
};

type XRechnungLine = {
  id: string;
  description: string;
  quantity: string;
  unitCode: string;
  unitNet: string;
  net: string;
  tax?: string;
  taxBasisPoints?: 700 | 1900;
};

/** The normalized, frozen source of the approved domestic EUR pilot. */
export type XRechnungDocument = {
  kind: "invoice" | "correction";
  number: string;
  issueDate: string;
  dueDate?: string;
  deliveredOn?: string;
  original?: { number: string; issueDate: string };
  buyerReference: string;
  issuer: XRechnungParty & {
    vatId: string;
    contactName: string;
    contactPhone: string;
  };
  buyer: XRechnungParty;
  reason?: string;
  paymentIban?: string;
  lines: XRechnungLine[];
  totals: { net: string; tax: string; gross: string };
};

const customizationId =
  "urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0";
const processId = "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0";

export class XRechnungXmlError extends Error {}

function escapeXml(value: string) {
  // Reject invalid XML characters instead of silently changing the issued data.
  if (
    /[^\u0009\u000a\u000d\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u.test(
      value,
    )
  )
    throw new XRechnungXmlError("XR_XML_CHARACTER");
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;")
    .replaceAll("\r", "&#13;");
}

const basic = (name: string, value: string) =>
  `<cbc:${name}>${escapeXml(value)}</cbc:${name}>`;
const eur = (name: string, value: string) =>
  `<cbc:${name} currencyID="EUR">${escapeXml(value)}</cbc:${name}>`;

function party(p: XRechnungParty, supplier?: XRechnungDocument["issuer"]) {
  const role = supplier ? "AccountingSupplierParty" : "AccountingCustomerParty";
  return `
    <cac:${role}>
      <cac:Party>
        <cbc:EndpointID schemeID="EM">${escapeXml(p.email)}</cbc:EndpointID>
        <cac:PostalAddress>
          ${basic("StreetName", p.street)}
          ${basic("CityName", p.city)}
          ${basic("PostalZone", p.postalCode)}
          <cac:Country><cbc:IdentificationCode>DE</cbc:IdentificationCode></cac:Country>
        </cac:PostalAddress>
        ${
          supplier
            ? `<cac:PartyTaxScheme>
                 ${basic("CompanyID", supplier.vatId)}
                 <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
               </cac:PartyTaxScheme>`
            : ""
        }
        <cac:PartyLegalEntity>${basic("RegistrationName", p.name)}</cac:PartyLegalEntity>
        ${
          supplier
            ? `<cac:Contact>
                 ${basic("Name", supplier.contactName)}
                 ${basic("Telephone", supplier.contactPhone)}
                 ${basic("ElectronicMail", supplier.email)}
               </cac:Contact>`
            : ""
        }
      </cac:Party>
    </cac:${role}>`;
}

function vat(category: "TaxCategory" | "ClassifiedTaxCategory", rate: number) {
  return `
    <cac:${category}>
      <cbc:ID>S</cbc:ID>
      <cbc:Percent>${rate / 100}</cbc:Percent>
      <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
    </cac:${category}>`;
}

function line(item: XRechnungLine, root: "Invoice" | "CreditNote") {
  const quantity = root === "Invoice" ? "InvoicedQuantity" : "CreditedQuantity";
  return `
    <cac:${root}Line>
      ${basic("ID", item.id)}
      <cbc:${quantity} unitCode="${escapeXml(item.unitCode)}">${escapeXml(item.quantity)}</cbc:${quantity}>
      ${eur("LineExtensionAmount", item.net)}
      <cac:Item>
        ${basic("Name", item.description)}
        ${vat("ClassifiedTaxCategory", item.taxBasisPoints ?? 1900)}
      </cac:Item>
      <cac:Price>${eur("PriceAmount", item.unitNet)}</cac:Price>
    </cac:${root}Line>`;
}

export function renderXRechnung(document: XRechnungDocument): string {
  const { totals, original } = document;
  const invoice = document.kind === "invoice";
  const root = invoice ? "Invoice" : "CreditNote";
  const subtotals = new Map<number, { net: bigint; tax: bigint }>();
  const cents = (value: string) => BigInt(value.replace(".", ""));
  const money = (value: bigint) => `${value / 100n}.${String(value % 100n).padStart(2, "0")}`;
  if (document.lines.every(({ tax }) => tax !== undefined)) {
    for (const { net, tax, taxBasisPoints = 1900 } of document.lines) {
      const current = subtotals.get(taxBasisPoints) ?? { net: 0n, tax: 0n };
      subtotals.set(taxBasisPoints, { net: current.net + cents(net), tax: current.tax + cents(tax!) });
    }
  } else {
    subtotals.set(1900, { net: cents(totals.net), tax: cents(totals.tax) });
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<ubl:${root} xmlns:ubl="urn:oasis:names:specification:ubl:schema:xsd:${root}-2"
  xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
    ${basic("CustomizationID", customizationId)}
    ${basic("ProfileID", processId)}
    ${basic("ID", document.number)}
    ${basic("IssueDate", document.issueDate)}
    ${invoice && document.dueDate ? basic("DueDate", document.dueDate) : ""}
    ${basic(`${root}TypeCode`, invoice ? "380" : "381")}
    ${document.reason ? basic("Note", document.reason) : ""}
    <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
    ${basic("BuyerReference", document.buyerReference)}
    ${
      !invoice && original
        ? `<cac:BillingReference><cac:InvoiceDocumentReference>
             ${basic("ID", original.number)}
             ${basic("IssueDate", original.issueDate)}
           </cac:InvoiceDocumentReference></cac:BillingReference>`
        : ""
    }
    ${party(document.issuer, document.issuer)}
    ${party(document.buyer)}
    ${
      document.deliveredOn
        ? `<cac:Delivery>${basic("ActualDeliveryDate", document.deliveredOn)}</cac:Delivery>`
        : ""
    }
    ${
      !invoice
        ? `<cac:PaymentMeans><cbc:PaymentMeansCode>97</cbc:PaymentMeansCode></cac:PaymentMeans>`
        : document.paymentIban
          ? `<cac:PaymentMeans>
               <cbc:PaymentMeansCode>58</cbc:PaymentMeansCode>
               <cac:PayeeFinancialAccount>${basic("ID", document.paymentIban)}</cac:PayeeFinancialAccount>
             </cac:PaymentMeans>`
          : ""
    }
    <cac:TaxTotal>
      ${eur("TaxAmount", totals.tax)}
      ${[...subtotals].sort(([left], [right]) => left - right).map(([rate, subtotal]) => `<cac:TaxSubtotal>
        ${eur("TaxableAmount", money(subtotal.net))}
        ${eur("TaxAmount", money(subtotal.tax))}
        ${vat("TaxCategory", rate)}
      </cac:TaxSubtotal>`).join("")}
    </cac:TaxTotal>
    <cac:LegalMonetaryTotal>
      ${eur("LineExtensionAmount", totals.net)}
      ${eur("TaxExclusiveAmount", totals.net)}
      ${eur("TaxInclusiveAmount", totals.gross)}
      ${eur("PayableAmount", totals.gross)}
    </cac:LegalMonetaryTotal>
    ${document.lines.map((item) => line(item, root)).join("")}
</ubl:${root}>
`;
}
