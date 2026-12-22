import { existsSync, readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

type Specimen = {
  kind: "order" | "offer";
  count: 20 | 50;
  id: string;
};

const file =
  process.env.E2E_AP08_UX18_SPECIMENS ?? ".runtime/ap08-ux18/specimens.json";
const matrix = [
  { width: 1366, height: 768 },
  { width: 1440, height: 900 },
] as const;

test.skip(
  !process.env.E2E_AP08_MODE || !existsSync(SEED) || !existsSync(file),
  "requires isolated AP08 order and offer specimens",
);

async function fullyVisibleRows(rows: Locator) {
  return rows.evaluateAll((elements) =>
    elements.filter((row) => {
      const quantity = row.querySelector("[data-position-cell=quantity]");
      if (!quantity) return false;
      const cell = quantity.getBoundingClientRect();
      const bounds = row.getBoundingClientRect();
      const x = cell.left + cell.width / 2;
      if (cell.width <= 0 || bounds.height <= 4) return false;
      return [bounds.top + 2, bounds.top + bounds.height / 2, bounds.bottom - 2]
        .every((y) => row.contains(document.elementFromPoint(x, y)));
    }).length,
  );
}

function pageOverflow(page: Page) {
  return page.evaluate(() => {
    const { scrollWidth, clientWidth } = document.documentElement;
    return scrollWidth - clientWidth;
  });
}

for (const kind of ["order", "offer"] as const) {
  test(`keeps ${kind} payment, save, totals and the position grid in the same viewport`, async ({
    page,
  }, testInfo) => {
    const seed = JSON.parse(readFileSync(SEED, "utf8")) as {
      draftProjectId: string;
      positionProjectId: string;
    };
    const specimens = (JSON.parse(readFileSync(file, "utf8")) as Specimen[])
      .filter((specimen) => specimen.kind === kind);
    expect(specimens.map(({ count }) => count).sort()).toEqual([20, 50]);
    const project = kind === "order" ? seed.draftProjectId : seed.positionProjectId;
    const mode = kind === "order" ? "edit" : "open";
    const main = page.getByRole("main");
    const grid = main.getByTestId("sales-position-editor");
    const rows = grid.locator("[data-position-row]");
    const totals = main.getByTestId("sales-document-totals");
    const errors: string[] = [];
    page.on("pageerror", ({ message }) => errors.push(message));
    await signIn(page);
    for (const size of matrix) {
      await page.setViewportSize(size);
      for (const { id, count } of specimens) {
        await page.goto(`/p/${project}/sales/record?kind=${kind}&id=${id}&mode=${mode}`);
        await expect(main.getByRole("heading", { level: 1 })).toHaveCount(1);
        await expect(rows).toHaveCount(count);
        await expect(main.getByRole("button", {
          name: kind === "order" ? "Save & release" : "Save & close",
          exact: true,
        }))
          .toBeInViewport({ ratio: 1 });
        await expect(main.getByRole("combobox", { name: "Payment method", exact: true }))
          .toBeInViewport({ ratio: 1 });
        await expect(main.getByRole("combobox", { name: /^Payment terms?$/i }))
          .toBeInViewport({ ratio: 1 });
        await expect(totals).toHaveCount(1);
        await expect(totals).toBeInViewport({ ratio: 1 });
        await expect(totals.getByTestId("sales-total-discount")).toHaveText(/EUR$/);
        await expect(totals.getByTestId("sales-total-gross")).toHaveText(/EUR$/);
        await expect.poll(() => fullyVisibleRows(rows)).toBeGreaterThanOrEqual(
          size.width === 1366 ? 2 : kind === "offer" ? 5 : 4,
        );
        expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
        const scrollport = grid.locator("[data-position-scroll]");
        const before = await scrollport.evaluate((element) => ({
          top: element.getBoundingClientRect().top,
          offset: element.scrollTop,
        }));
        const details = main.getByRole("button", {
          name: kind === "order" ? "More terms" : "More conditions",
          exact: true,
        });
        await details.press("Enter");
        const panel = main.getByRole(kind === "order" ? "dialog" : "region", {
          name: kind === "order" ? "More terms" : "More conditions",
          exact: true,
        });
        await expect(panel).toBeVisible();
        const opened = await scrollport.evaluate((element) => ({
          top: element.getBoundingClientRect().top,
          offset: element.scrollTop,
        }));
        expect(opened).toEqual(before);
        await page.keyboard.press("Escape");
        await expect(panel).toBeHidden();
        await expect(details).toBeFocused();
        await expect(rows).toHaveCount(count);
        await page.screenshot({
          path: testInfo.outputPath(`${kind}-${count}-${size.width}.png`),
          animations: "disabled",
        });
      }
    }
    const payment = main.getByRole("combobox", {
      name: "Payment method",
      exact: true,
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(payment).toBeVisible();
    if (kind === "order") {
      await expect(
        main.getByRole("combobox", { name: "Customer", exact: true }),
      ).toBeVisible();
    }
    await expect.poll(() => pageOverflow(page)).toBeLessThanOrEqual(0);
    await page.setViewportSize(matrix[1]);
    await expect(payment).toBeInViewport({ ratio: 1 });
    expect(errors).toEqual([]);
  });
}
