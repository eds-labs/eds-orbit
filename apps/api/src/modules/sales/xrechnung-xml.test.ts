import { afterEach, describe, expect, it, vi } from "vitest";
import {
  validateXRechnung,
  XRechnungValidatorUnavailable,
} from "./xrechnung-validator.ts";
import { renderXRechnung, type XRechnungDocument } from "./xrechnung-xml.ts";

const invoice: XRechnungDocument = {
  kind: "invoice",
  number: "TEST-INV-001",
  issueDate: "2026-12-14",
  dueDate: "2026-12-28",
  deliveredOn: "2026-12-14",
  buyerReference: "TEST-EINKAUF-01",
  issuer: {
    name: "Fiktiver Aussteller & Partner",
    street: "Teststraße 1",
    postalCode: "12345",
    city: "Berlin",
    email: "sender@example.invalid",
    vatId: "DE123456789",
    contactName: "Testkontakt",
    contactPhone: "+49 1234-5678",
  },
  buyer: {
    name: "Fiktiver Geschäftskunde",
    street: "Testweg 2",
    postalCode: "12345",
    city: "Berlin",
    email: "recipient@example.invalid",
  },
  paymentIban: "DE79000000001234567890",
  lines: [
    {
      id: "1",
      description: 'Ware <A> "&" Testartikel',
      quantity: "10",
      unitCode: "C62",
      unitNet: "100.00",
      net: "1000.00",
    },
  ],
  totals: { net: "1000.00", tax: "190.00", gross: "1190.00" },
};

const correction: XRechnungDocument = {
  ...invoice,
  kind: "correction",
  number: "TEST-COR-001",
  issueDate: "2026-12-15",
  dueDate: undefined,
  paymentIban: undefined,
  original: { number: invoice.number, issueDate: invoice.issueDate },
  reason: "Teilkorrektur von zwei Stück",
  lines: [{ ...invoice.lines[0]!, quantity: "2", net: "200.00" }],
  totals: { net: "200.00", tax: "38.00", gross: "238.00" },
};

const artifactVariables = [
  "ORBIT_XRECHNUNG_JAVA",
  "ORBIT_XRECHNUNG_VALIDATOR_JAR",
  "ORBIT_XRECHNUNG_RULES_DIR",
];
const kositConfigured = artifactVariables.every((variable) =>
  Boolean(process.env[variable]),
);

afterEach(() => vi.unstubAllEnvs());

describe("XRechnung UBL pilot", () => {
  it("renders exact amounts and prevents document text from injecting XML", () => {
    const xml = renderXRechnung(invoice);
    expect(xml).toContain("<ubl:Invoice");
    expect(xml).toContain("<cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>");
    expect(xml).toContain("Ware &lt;A&gt; &quot;&amp;&quot; Testartikel");
    expect(xml).toContain('currencyID="EUR">1190.00</cbc:PayableAmount>');
    expect(xml).toBe(renderXRechnung(invoice));
    expect(() => renderXRechnung({ ...invoice, number: "\u0001" })).toThrow(
      "XR_XML_CHARACTER",
    );
  });

  it("renders a CreditNote with the original number and issue date", () => {
    const xml = renderXRechnung(correction);
    expect(xml).toContain(
      "<cbc:CreditNoteTypeCode>381</cbc:CreditNoteTypeCode>",
    );
    expect(xml).toContain("<cac:InvoiceDocumentReference>");
    expect(xml).toContain("<cbc:ID>TEST-INV-001</cbc:ID>");
    expect(xml).toContain("<cbc:IssueDate>2026-12-14</cbc:IssueDate>");
    expect(xml).toContain('<cbc:CreditedQuantity unitCode="C62">2');
    expect(xml).toContain('currencyID="EUR">238.00</cbc:PayableAmount>');
    expect(xml).not.toContain("<cbc:DueDate>");
  });

  it("rejects oversized or externally extensible XML and fails closed if tools are missing", async () => {
    const xml = renderXRechnung(invoice);
    const external = xml.replace(
      "<ubl:Invoice",
      '<!DOCTYPE x SYSTEM "file:///test"><ubl:Invoice',
    );
    for (const invalid of [external, xml + " ".repeat(256 * 1024)]) {
      await expect(validateXRechnung(invalid)).resolves.toMatchObject({
        accepted: false,
        issues: [{ code: "XR_XML_INPUT" }],
      });
    }
    vi.stubEnv("ORBIT_XRECHNUNG_JAVA", undefined);
    await expect(validateXRechnung(xml)).rejects.toBeInstanceOf(
      XRechnungValidatorUnavailable,
    );
  });
});

describe.skipIf(!kositConfigured)("pinned official KoSIT validator", () => {
  it("accepts mixed domestic VAT freight and the frozen quantity correction", async () => {
    const mixedInvoice: XRechnungDocument = {
      ...invoice,
      lines: [
        { ...invoice.lines[0]!, tax: "190.00", taxBasisPoints: 1900 },
        { id: "2", description: "Reduced-rate goods", unitCode: "C62", quantity: "2",
          unitNet: "50.00", net: "100.00", tax: "7.00", taxBasisPoints: 700 },
        { id: "3", description: "Shipping", unitCode: "C62", quantity: "1",
          unitNet: "10.00", net: "10.00", tax: "1.90", taxBasisPoints: 1900 },
        { id: "4", description: "Shipping", unitCode: "C62", quantity: "1",
          unitNet: "5.00", net: "5.00", tax: "0.35", taxBasisPoints: 700 },
      ],
      totals: { net: "1115.00", tax: "199.25", gross: "1314.25" },
    };
    const mixedCredit: XRechnungDocument = {
      ...correction,
      lines: [mixedInvoice.lines[2]!, mixedInvoice.lines[3]!],
      totals: { net: "15.00", tax: "2.25", gross: "17.25" },
    };
    for (const document of [mixedInvoice, mixedCredit]) {
      const xml = renderXRechnung(document);
      expect(xml.match(/<cac:TaxSubtotal>/gu)).toHaveLength(2);
      expect(xml).toContain("<cbc:Percent>7</cbc:Percent>");
      expect(xml).toContain("<cbc:Percent>19</cbc:Percent>");
      expect(await validateXRechnung(xml)).toEqual({ accepted: true, issues: [] });
    }
  }, 50_000);

  it.each([invoice, correction])(
    "accepts the minted $kind",
    async (document) => {
      await expect(
        validateXRechnung(renderXRechnung(document)),
      ).resolves.toEqual({
        accepted: true,
        issues: [],
      });
    },
    30_000,
  );

  it.each([
    {
      code: "BR-DE-15",
      invalidate: (xml: string) =>
        xml.replace(
          "<cbc:BuyerReference>TEST-EINKAUF-01</cbc:BuyerReference>",
          "",
        ),
    },
    {
      code: "BR-CO-16",
      invalidate: (xml: string) =>
        xml.replace(
          ">1190.00</cbc:PayableAmount>",
          ">1190.01</cbc:PayableAmount>",
        ),
    },
  ])(
    "returns official rule $code for an invalid document",
    async ({ code, invalidate }) => {
      const xml = invalidate(renderXRechnung(invoice));
      await expect(validateXRechnung(xml)).resolves.toMatchObject({
        accepted: false,
        issues: expect.arrayContaining([
          expect.objectContaining({ code, severity: "error" }),
        ]),
      });
    },
    30_000,
  );
});
