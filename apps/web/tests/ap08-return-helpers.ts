import { randomUUID } from "node:crypto";
import type {
  LogisticsReturnDetail,
  LogisticsReturnReceipt,
} from "../../../packages/schemas/src/logistics-return";
import { body, mutate, responseFor } from "./ap08-invoice-helpers";
import { expect, type Page } from "./fixtures";

export async function bookFixtureShipment(
  page: Page,
  finance: string,
  deliveryId: string,
  lineId: string,
  quantity: number,
) {
  const externalKey = "Outbound-" + randomUUID().slice(0, 8);
  const parcel = {
    sender: {
      name: "Synthetic dispatch",
      street: "1 Test Lane",
      postalCode: "10115",
      city: "Berlin",
      country: "DE",
    },
    recipient: {
      name: "AP08 Position Customer",
      street: "18 Draft Lane",
      postalCode: "10115",
      city: "Berlin",
      country: "DE",
    },
    weightGrams: 500,
    lengthMm: 180,
    widthMm: 120,
    heightMm: 80,
  };
  const shipment = await body<{ id: string; externalKey: string }>(
    await mutate(page, finance + "/shipping", {
      externalKey,
      deliveryId,
      carrier: "fixture-carrier",
      service: "Synthetic parcel",
      parcel,
      lines: [{ lineId, quantity }],
    }),
  );
  expect(
    await body(
      await mutate(page, `${finance}/shipping/${shipment.id}/book`, {}),
    ),
  ).toMatchObject({ bookingState: "booked" });
  expect(
    await body(
      await mutate(page, `${finance}/shipping/${shipment.id}/tracking`, {}),
    ),
  ).toMatchObject({ status: "delivered" });
  return shipment;
}

export function returnPath(logistics: string, id: string) {
  return `${logistics}?view=returns&return=${id}`;
}

export async function makeReturn(
  page: Page,
  source: {
    finance: string;
    logistics: string;
    shipment: { id: string; externalKey: string };
    article: string;
  },
  quantity: number,
) {
  await page.goto(
    `${source.logistics}?view=shipments&shipment=${source.shipment.id}`,
  );
  const shipment = page.getByRole("article").filter({
    has: page.getByRole("heading", {
      name: source.shipment.externalKey,
      exact: true,
    }),
  });
  await shipment
    .getByRole("button", { name: "Create return", exact: true })
    .click();
  const creation = page.getByTestId("logistics-return-create");
  await creation
    .getByLabel("Return reason", { exact: true })
    .fill("Synthetic package return");
  await creation
    .getByLabel("Customer message", { exact: true })
    .fill("Return the selected units");
  await creation
    .getByLabel(`Return quantity: ${source.article}`, { exact: true })
    .fill(String(quantity));
  await creation
    .getByLabel(`Line reason: ${source.article}`, { exact: true })
    .fill("Synthetic line reason");
  await creation
    .getByLabel(`Requested handling: ${source.article}`, { exact: true })
    .selectOption("replacement_requested");
  const response = responseFor(page, source.finance + "/returns", "POST");
  await creation
    .getByRole("button", { name: "Save return", exact: true })
    .click();
  return await body<LogisticsReturnDetail>(await response);
}

export async function recordReceipt(
  page: Page,
  source: { finance: string; logistics: string; article: string },
  id: string,
  quantity = 1,
) {
  await page.goto(returnPath(source.logistics, id));
  const detail = page.getByTestId("logistics-return-detail");
  await detail
    .getByRole("button", { name: "Record receipt", exact: true })
    .click();
  const dialog = page.getByRole("dialog").filter({
    has: page.getByRole("heading", { name: "Record receipt", exact: true }),
  });
  await dialog
    .getByLabel(`Receipt quantity: ${source.article}`, { exact: true })
    .fill(String(quantity));
  await dialog
    .getByRole("checkbox", {
      name: "The goods have physically arrived.",
      exact: true,
    })
    .check();
  const received = responseFor(
    page,
    `${source.finance}/returns/${id}/receipts`,
    "POST",
  );
  await dialog
    .getByRole("button", { name: "Confirm receipt", exact: true })
    .click();
  return await body<LogisticsReturnReceipt>(await received);
}
