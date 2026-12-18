import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { SalesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft";
import { body, fixture, mutate, responseFor } from "./ap08-invoice-helpers";
import { revealDraftPositions } from "./ap08-order-workspace-helpers";
import { positionLine } from "./ap08-position-helpers";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP08_UX16 !== "1" || !existsSync(SEED),
  "needs the isolated AP08 acceptance fixture",
);

test("F: keeps stale edits through a conflict, then explicitly reloads and saves the latest draft", async ({
  page,
}, testInfo) => {
  const { api, customerId, sales } = fixture();
  const drafts = `${api}/order-drafts`;
  const promisedDeliveryOn = new Date(Date.now() + 14 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const created = await body<SalesOrderDraftView>(
    await mutate(page, drafts, {
      id: randomUUID(),
      customerId,
      currency: "EUR",
      address: {
        street: "16 Acceptance Lane",
        postalCode: "10115",
        city: "Berlin",
        countryCode: "DE",
      },
      lines: [
        {
          id: randomUUID(),
          description: "Synthetic consultation",
          quantity: "1.5",
          unit: "hour",
          unitNet: "40.00",
          taxBasisPoints: 1900,
        },
        {
          id: randomUUID(),
          description: "Synthetic delivery planning",
          quantity: 2,
          unit: "piece",
          unitNet: "20.00",
          taxBasisPoints: 1900,
        },
      ],
    }),
  );
  const path = `${drafts}/${created.id}`;
  const url = `${sales}/record?kind=order&id=${created.id}`;
  await page.goto(url);
  const editor = page.getByTestId("sales-order-draft");
  await revealDraftPositions(page);
  const description = positionLine(editor).getByLabel("Description", {
    exact: true,
  });
  const save = editor.getByRole("button", { name: "Save draft", exact: true });
  const reload = editor.getByRole("button", {
    name: "Load latest version",
    exact: true,
  });
  const rejectedText = "Local edit from the stale version";
  const retryText = "Consultation confirmed after review";

  await description.fill(rejectedText);
  const concurrent = await body<SalesOrderDraftView>(
    await page.request.patch(path, {
      headers: { origin: new URL(page.url()).origin },
      data: { expectedVersion: created.version, promisedDeliveryOn },
    }),
  );
  expect(concurrent.version).toBe(created.version + 1);
  const conflict = responseFor(page, path, "PATCH");
  await expect(save).toBeEnabled();
  await save.click();
  expect((await conflict).status()).toBe(409);
  await expect(description).toHaveValue(rejectedText);
  await expect(save).toBeDisabled();
  await expect(reload).toBeVisible();
  expect(await body(await page.request.get(path))).toEqual(concurrent);

  await reload.click();
  const guard = page.getByRole("dialog", { name: "Unsaved changes" });
  await expect(
    guard.getByRole("button", { name: "Save and continue", exact: true }),
  ).toBeDisabled();
  await guard
    .getByRole("button", { name: "Keep editing", exact: true })
    .click();
  await expect(description).toHaveValue(rejectedText);
  expect(await body(await page.request.get(path))).toEqual(concurrent);
  await reload.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("conflict.png") });

  await reload.click();
  await guard.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(editor.getByRole("status")).toContainText(
    "Latest draft loaded.",
  );
  await expect(description).toHaveValue("Synthetic consultation");
  const promised = editor.getByLabel("Promised delivery date", { exact: true });
  await expect(promised).toHaveValue(promisedDeliveryOn);

  await description.fill(retryText);
  const saving = responseFor(page, path, "PATCH");
  await expect(save).toBeEnabled();
  await save.click();
  const response = await saving;
  expect(response.request().postDataJSON().expectedVersion).toBe(
    concurrent.version,
  );
  const saved = await body<SalesOrderDraftView>(response);
  expect(saved).toMatchObject({
    id: created.id,
    reference: created.reference,
    status: "draft",
    version: created.version + 2,
    promisedDeliveryOn,
    amounts: { totals: { net: "100.00", tax: "19.00", gross: "119.00" } },
    lines: [
      { id: created.lines[0]!.id, description: retryText },
      { id: created.lines[1]!.id, description: "Synthetic delivery planning" },
    ],
  });
  const economics = (draft: SalesOrderDraftView) =>
    draft.lines.map(({ id, quantity, unit, unitNet, taxBasisPoints }) => ({
      id,
      quantity,
      unit,
      unitNet,
      taxBasisPoints,
    }));
  expect(economics(saved)).toEqual(economics(concurrent));
  expect(await body(await page.request.get(path))).toEqual(saved);
  await expect(editor.getByRole("status")).toContainText("Draft saved.");
  await expect(save).toBeDisabled();
  await page.screenshot({ path: testInfo.outputPath("saved-retry.png") });
});
