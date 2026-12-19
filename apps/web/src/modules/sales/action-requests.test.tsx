import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { salesActionRequests } from "./action-requests";

const draft = "sales.mcp.sales_order_draft_propose";
const delivery = "sales.mcp.sales_delivery_propose";
const id = "a4c73df9-3014-4b54-a67b-85057247285a";
const header = { schemaVersion: 1, approvalHash: "a".repeat(64) };

function review(
  actionType: typeof draft | typeof delivery,
  sales: unknown,
  de = false,
) {
  const View = salesActionRequests[actionType].component;
  return renderToStaticMarkup(
    <View
      item={{ actionType, summary: { sales } }}
      de={de}
      pending={false}
      decide={() => undefined}
    />,
  );
}

describe("Sales approval review in Decisions", () => {
  it("shows the reviewed draft address, price, totals and unit conversion", () => {
    const html = review(draft, {
      ...header,
      kind: "order_draft",
      draftVersion: 1,
      customerId: id,
      customerName: "Synthetic customer",
      address: {
        street: "Review Street",
        postalCode: "12345",
        city: "Test City",
        countryCode: "DE",
      },
      currency: "EUR",
      processProfile: {
        kind: "b2b",
        label: "Synthetic B2B profile",
        configurationVersion: 4,
        source: "explicit",
        canChange: true,
      },
      promisedDeliveryOn: "2026-12-14",
      totals: {
        net: "90.00",
        gross: "107.10",
        tax: "17.10",
        discount: "10.00",
      },
      lines: [
        {
          lineId: id,
          description: "Synthetic carton",
          quantity: 2,
          unit: "box",
          unitNet: "50.00",
          effectiveUnitNet: "45.00",
          taxBasisPoints: 1900,
          discountBasisPoints: 1000,
          itemId: id,
          articleId: null,
          setLocation: null,
          setVersionId: null,
          unitConversion: {
            unitCode: "box",
            baseUnitCode: "piece",
            numerator: "6",
            denominator: "1",
            baseQuantity: 12,
          },
        },
      ],
    });
    for (const visible of [
      "Synthetic carton",
      "Review Street",
      "45.00",
      "107.10",
      "Base quantity",
      "Synthetic B2B profile",
      "Profile version",
      "Save draft",
    ])
      expect(html).toContain(visible);
  });

  it("shows the destination, quantity and stock effect in German", () => {
    const html = review(
      delivery,
      {
        ...header,
        kind: "delivery",
        orderId: id,
        orderReference: "Synthetic order",
        orderVersion: 7,
        orderRevision: 2,
        deliveredOn: "2026-12-14",
        destination: { kind: "pickup", country: "DE" },
        transport: null,
        lines: [
          {
            lineId: id,
            description: "Synthetic partial delivery",
            quantity: 2,
            unit: "piece",
            additionalReservation: 1,
            remaining: 3,
            physical: true,
          },
        ],
      },
      true,
    );
    for (const visible of [
      "Synthetic order",
      "Abholung",
      "Zusätzliche Bestandsreservierung",
      "Offen nach Lieferung",
      "Lieferung buchen",
    ])
      expect(html).toContain(visible);
  });

  it("leaves only rejection available for an unreviewable request", () => {
    const html = review(draft, { ...header, kind: "delivery" });
    expect(html).toContain("The exact change could not be displayed");
    expect(html).toContain("Reject");
    expect(html).not.toContain("Save draft");
    expect(html).not.toContain("Book delivery");
  });
});

describe("Pricing revision approval in Decisions", () => {
  const actionType = "sales.mcp.sales_price_revision_propose";
  const View = salesActionRequests[actionType].component;
  function pricingReview(pricing: unknown) {
    return renderToStaticMarkup(
      <View
        item={{ actionType, summary: { pricing } }}
        de={false}
        pending={false}
        decide={() => undefined}
      />,
    );
  }

  it("shows exact IDs, prices, validity and fingerprint before approval", () => {
    const fingerprint = "c".repeat(64);
    const html = pricingReview({
      kind: "fixed_price",
      schemaVersion: 1,
      before: { id, version: 3, value: "11.00" },
      fingerprint,
      reason: "Revise October shelf price",
      rule: {
        scope: "list",
        currency: "EUR",
        articleId: id,
        ruleId: id,
        listId: id,
        customerId: null,
        groupId: null,
        unitCode: "piece",
        priority: 0,
        validFrom: "2026-10-01",
        validUntil: null,
        expectedVersion: 3,
        archived: false,
        value: {
          kind: "price",
          net: "12.55",
          campaign: false,
          combinable: false,
          convert: false,
        },
      },
    });
    for (const text of [
      id,
      "11.00 EUR / piece",
      "12.55 EUR / piece",
      "2026-10-01",
      fingerprint,
      "Revise October shelf price",
      "Publish revision",
    ]) {
      expect(html).toContain(text);
    }
  });

  it("offers only rejection if the exact pricing package is missing", () => {
    const html = pricingReview({ kind: "fixed_price" });
    expect(html).toContain("The exact price revision could not be displayed");
    expect(html).toContain("Reject");
    expect(html).not.toContain("Publish revision");
  });
});
