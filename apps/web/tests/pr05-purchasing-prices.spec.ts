import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { body, mutate } from "./ap08-invoice-helpers";
import { expect, test } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_PR05_PURCHASING !== "1" || !existsSync(SEED),
  "requires isolated PR05 Purchasing and Inventory fixtures",
);

test("filters and reviews purchase prices with native history and protects CSV roundtrips", async ({
  browser,
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const path = `/api/projects/${projectId}`;
  const purchasing = `${path}/purchasing`;
  const changes = `${purchasing}/price-changes`;
  const suffix = randomUUID().slice(0, 7).toUpperCase();
  const sku = `P05-EK-${suffix}`;
  const asOf = new Date().toISOString().slice(0, 10);
  const write = <T>(url: string, value: object) =>
    mutate(page, url, value).then(body<T>);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
  await signIn(page);
  const article = await write<{ id: string }>(`${path}/inventory/articles`, {
    sku,
    name: "Synthetic electrical fitting",
    baseUnitCode: "piece",
    activate: true,
  });
  const supplier = await write<{ id: string }>(`${purchasing}/suppliers`, {
    partnerName: `Synthetic supplier ${suffix}`,
  });
  const supplierPath = `${purchasing}/suppliers/${supplier.id}`;
  const source = await write<{ id: string; version: number }>(
    `${supplierPath}/sources`,
    {
      articleId: article.id,
      supplierSku: "=12+3",
    },
  );
  const native = `${supplierPath}/sources/${source.id}/prices`;
  const price = await write<{ id: string }>(native, {
    version: source.version,
    currency: "EUR",
    unitCode: "piece",
    net: "40.00",
    validFrom: asOf,
    conditions: { tiers: [{ minQuantity: "10", net: "38" }] },
  });

  await page.goto(`/p/${projectId}/purchasing/price-lists`);
  await expect(
    page.getByRole("heading", { name: "Purchase price lists", exact: true }),
  ).toBeVisible();
  await page.getByLabel("Article, SKU or supplier").fill(sku);
  await page
    .getByRole("button", { name: "Apply filters", exact: true })
    .click();
  const table = page.getByRole("region", { name: "Purchase price table" });
  await expect(table.getByText("40.000000 EUR / piece")).toBeVisible();
  await table.getByRole("button", { name: new RegExp(sku) }).click();
  const revision = page.getByRole("region", { name: "Price revision" });
  await expect(
    revision.getByRole("link", { name: "Open source and history" }),
  ).toHaveAttribute("href", new RegExp(price.id));
  await page.getByRole("button", { name: "Select filtered results" }).click();
  await expect(page.getByText("1 selected", { exact: true })).toBeVisible();
  await page.getByLabel("Percentage", { exact: true }).fill("10");
  await page
    .getByRole("button", { name: "Use input for preview", exact: true })
    .click();

  const workflow = page.getByRole("region", {
    name: "Price changes",
    exact: true,
  });
  await workflow
    .getByRole("button", { name: "Preview changes", exact: true })
    .click();
  await expect(
    workflow.getByText("After 44.000000", { exact: true }),
  ).toBeVisible();
  await expect(table.getByText("40.000000 EUR / piece")).toBeVisible();
  await workflow
    .getByRole("heading", { name: "Price changes" })
    .scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("pr05-purchasing-prices-1440.png"),
    animations: "disabled",
  });

  await workflow
    .getByLabel("Reason for change")
    .fill("Synthetic purchase market adjustment");
  const stagedRequest = page.waitForResponse(
    (response) =>
      response.url().endsWith(`${changes}/stage`) &&
      response.request().method() === "POST",
  );
  await workflow
    .getByRole("button", { name: "Stage change", exact: true })
    .click();
  await body(await stagedRequest);
  await expect(
    workflow.getByRole("heading", { name: /Awaiting approval/ }),
  ).toBeVisible();
  await expect(
    workflow.getByRole("button", { name: "Publish next batch" }),
  ).toHaveCount(0);

  const editorFile = ".runtime/pr05/editor.json";
  if (existsSync(editorFile)) {
    const editor = await browser.newContext();
    try {
      const editorPage = await editor.newPage();
      await signIn(editorPage, JSON.parse(readFileSync(editorFile, "utf8")));
      const editorInput = {
        kind: "bulk",
        selection: { kind: "ids", asOf, ids: [price.id] },
        operation: { amount: { kind: "fixed", net: "42" } },
      };
      const editorPreview = await body<{ fingerprint: string }>(
        await mutate(editorPage, changes + "/preview", { input: editorInput }),
      );
      const editorStage = await body<{ id: string; fingerprint: string }>(
        await mutate(editorPage, changes + "/stage", {
          input: editorInput,
          fingerprint: editorPreview.fingerprint,
          requestId: randomUUID(),
          reason: `Synthetic editor purchase change ${suffix}`,
        }),
      );
      await editorPage.goto(
        new URL(`/p/${projectId}/purchasing/price-lists`, page.url()).href,
      );
      const review = editorPage.getByRole("region", {
        name: "Price changes",
        exact: true,
      });
      await review
        .getByRole("button", {
          name: new RegExp(
            `Synthetic editor purchase change ${suffix} · Awaiting approval`,
          ),
        })
        .click();
      await expect(
        review.getByRole("heading", { name: /Awaiting approval/ }),
      ).toBeVisible();
      await expect(
        review.getByRole("button", { name: "Approve change" }),
      ).toHaveCount(0);
      const rejected = await editorPage.request.post(
        new URL(`${changes}/${editorStage.id}/decision`, page.url()).href,
        {
          headers: { origin: new URL(page.url()).origin },
          data: {
            fingerprint: editorStage.fingerprint,
            decision: "approve",
            reason: "Synthetic permission test",
          },
        },
      );
      expect(rejected.status()).toBe(403);
    } finally {
      await editor.close();
    }
  }

  await workflow
    .getByLabel("Decision reason")
    .fill("Compared with synthetic agreement");
  await workflow
    .getByRole("button", { name: "Approve change", exact: true })
    .click();
  await expect(
    workflow.getByRole("heading", { name: /Approved/ }),
  ).toBeVisible();
  await workflow
    .getByRole("button", { name: "Publish next batch", exact: true })
    .click();
  await expect(
    workflow.getByRole("heading", { name: /Completed/ }),
  ).toBeVisible();
  const history = await body<{
    items: { id: string; net: string; conditions: unknown }[];
  }>(await page.request.get(native));
  expect(history.items).toMatchObject([
    {
      net: "44.000000",
      conditions: { tiers: [{ minQuantity: "10.000000", net: "41.800000" }] },
    },
    { id: price.id, net: "40.000000" },
  ]);

  await page.reload();
  await page.getByLabel("Article, SKU or supplier").fill(sku);
  await page
    .getByRole("button", { name: "Apply filters", exact: true })
    .click();
  await expect(table.getByText("44.000000 EUR / piece")).toBeVisible();
  await page.getByRole("button", { name: "Select filtered results" }).click();
  const exportReady = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export selection", exact: true })
    .click();
  const download = await exportReady;
  expect(download.suggestedFilename()).toBe("orbit-purchasing-prices-v1.csv");
  const csv = readFileSync((await download.path())!, "utf8");
  expect(csv).toContain('"text:=12+3"');
  await page.getByRole("button", { name: "CSV import", exact: true }).click();
  const invalidCsv = csv.replace('"44.000000"', '"=1+2"');
  await page.getByLabel("CSV file", { exact: true }).setInputFiles({
    name: "invalid-purchase-prices.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(invalidCsv, "utf8"),
  });
  await expect(page.getByLabel("CSV rows")).toHaveValue(/=1\+2/);
  await page
    .getByRole("button", { name: "Use input for preview", exact: true })
    .click();

  await workflow
    .getByRole("button", { name: "Preview changes", exact: true })
    .click();
  await expect(workflow.getByRole("alert").getByText(/Row 2/)).toBeVisible();
  await expect(
    workflow.getByRole("button", { name: "Stage change", exact: true }),
  ).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  await expect
    .poll(
      () =>
        page.evaluate(() => ({
          width: window.innerWidth,
          overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
          visibleOverflow:
            document.documentElement.scrollWidth <= document.documentElement.clientWidth
              ? []
              : [...document.querySelectorAll<HTMLElement>("body *")]
                  .filter((element) => {
                    if (
                      element.closest('[aria-label="Purchase price table"]') ||
                      !element.checkVisibility()
                    )
                      return false;
                    const rect = element.getBoundingClientRect();
                    return (
                      rect.width > 0 &&
                      (rect.right + window.scrollX > document.documentElement.clientWidth + 1 ||
                        (element.scrollWidth - element.clientWidth > 4 &&
                          getComputedStyle(element).overflowX === "visible"))
                    );
                  })
                  .slice(0, 20)
                  .map((element) => {
                    const rect = element.getBoundingClientRect();
                    return {
                      tag: element.tagName,
                      className: element.getAttribute("class"),
                      left: Math.round(rect.left + window.scrollX),
                      right: Math.round(rect.right + window.scrollX),
                      measured: element.scrollWidth,
                      client: element.clientWidth,
                    };
                  }),
        })),
      { timeout: 3000 },
    )
    .toEqual({ width: 390, overflow: 0, visibleOverflow: [] });
  await workflow.getByRole("alert").scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("pr05-purchasing-csv-390.png"),
    animations: "disabled",
  });
});
