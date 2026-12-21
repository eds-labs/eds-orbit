import { existsSync, readFileSync } from "node:fs";
import type { SalesOutput } from "../../../packages/schemas/src/sales-document-output";
import { body } from "./ap08-invoice-helpers";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_AP08_MODE !== "unlicensed" ||
    process.env.E2E_AP08_OUTPUT === "1" ||
    !existsSync(SEED),
  "needs the licensed Sales fixture without Email or Studio Designer",
);

test("views a pinned Sales PDF on a narrow screen without Email or a Designer license", async ({
  page,
}, testInfo) => {
  const {
    projectId,
    orderRecord: { offerId },
  } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
    orderRecord: { offerId: string };
  };
  const path = `/api/projects/${projectId}/finance/sales/output/offer/${offerId}`;
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const output = await body<SalesOutput>(await page.request.get(path));
  expect(output.canSend).toBe(false);

  await page.goto(`/p/${projectId}/sales/record?kind=offer&id=${offerId}`);
  const header = page.getByTestId("sales-document-header");
  const actions = header.getByRole("button", { name: "Output", exact: true });
  await actions.press("Enter");
  const view = header.getByRole("button", { name: "View PDF", exact: true });
  await expect(view).toHaveCount(1);
  await expect(view).toBeEnabled();
  await view.press("Enter");
  const preview = page.getByRole("dialog", { name: "PDF preview", exact: true });
  await expect(preview.getByRole("link", { name: "Open PDF in new tab" })).toHaveAttribute(
    "href", path + "/pdf?sha256=" + output.document.sha256,
  );
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
    if (width === 390)
      await preview.screenshot({ path: testInfo.outputPath("offer-pdf-mobile.png") });
  }
  await page.keyboard.press("Escape");

  // Exercise the real scoped endpoint with a stale fingerprint from this viewer.
  await page.route((url) => url.pathname === path + "/pdf", (route) => {
    const url = new URL(route.request().url());
    url.searchParams.set("sha256", "0".repeat(64));
    return route.continue({ url: url.href });
  });
  const result = page.waitForResponse((response) =>
    new URL(response.url()).pathname === path + "/pdf"
  );
  await view.press("Enter");
  expect((await result).status()).toBe(409);
  await expect(preview.getByText("The document version changed. Reload the output.")).toBeVisible();
  await expect(preview.getByTestId("sales-document-pdf-frame")).toHaveCount(0);
  await preview.getByRole("button", { name: "Reload output" }).press("Enter");
  await expect(preview).toBeHidden();

  // Display the renderer's specific failure without opening an empty viewer.
  await page.route((url) => url.pathname === path + "/pdf", (route) =>
    route.fulfill({
      status: 422,
      json: { error: { code: "SALES_DOCUMENT_OUTPUT_CHARACTER_UNSUPPORTED" } },
    }),
  );
  await expect(view).toBeEnabled();
  await view.press("Enter");
  await expect(preview.getByText("The document contains characters the PDF renderer cannot display.")).toBeVisible();
  await expect(preview.getByTestId("sales-document-pdf-frame")).toHaveCount(0);
});
