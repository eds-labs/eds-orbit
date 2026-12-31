import { existsSync, writeFileSync } from "node:fs";
import type { SalesOutput } from "../../../packages/schemas/src/sales-document-output";
import { body, fixture } from "./ap08-invoice-helpers";
import { createPdfChain } from "./ap08-pdf-chain";
import { expect, test, type Locator } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const sizes = [
  { width: 1366, height: 768 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
  { width: 390, height: 844 },
];

const reflowWidths = [
  320, 390, 760, 761, 900, 901, 1020, 1021, 1280, 1366, 1440, 1920, 2560,
];

test("captures Sales lists, documents and output controls across desktop and mobile themes", async ({
  page,
}, info) => {
  test.skip(
    process.env.E2E_AP08_COMPOSER !== "1" || !existsSync(SEED),
    "needs the synthetic Sales and test Email fixture",
  );
  test.setTimeout(300_000);
  await signIn(page);
  const { api, sales } = fixture();
  const { offer, confirmation, delivery, invoice } = await createPdfChain(
    page,
    4,
  );
  const orderId = confirmation.orderId;
  const order = await body<{ externalKey: string }>(
    await page.request.get(`${api}/orders/${orderId}`),
  );
  const records = [
    { list: "offers", kind: "offer", id: offer.id, search: "Search offers" },
    { list: "orders", kind: "order", id: orderId, search: "Search orders" },
    {
      list: "deliveries",
      kind: "delivery",
      id: delivery.id,
      search: "Search delivery notes",
    },
    {
      list: "invoices",
      kind: "invoice",
      id: invoice.id,
      search: "Search invoices",
    },
  ];
  const header = page.getByTestId("sales-document-header");

  const actions: Record<string, string[]> = {};
  const reflow: Record<string, number[]> = {};

  async function checkReflow(scene: string) {
    reflow[scene] = [];
    for (const width of reflowWidths) {
      const height = width <= 390 ? 844 : width <= 1366 ? 768 : width <= 1440 ? 900 : 1080;
      await page.setViewportSize({ width, height });
      await expect.poll(
        () => page.evaluate(() => {
          const { scrollWidth, clientWidth } = document.documentElement;
          return scrollWidth - clientWidth;
        }),
        { message: `${scene} at ${width} CSS pixels` },
      ).toBeLessThanOrEqual(0);
      reflow[scene].push(width);
    }
    await page.setViewportSize(sizes[1]!);
  }

  async function capture(scene: string, anchor?: Locator) {
    for (const size of sizes) {
      await page.setViewportSize(size);
      await anchor?.scrollIntoViewIfNeeded();
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        const layout = await page.evaluate(() => ({
          width: document.documentElement.scrollWidth,
          dark: window.matchMedia("(prefers-color-scheme: dark)").matches,
          appearance: document.documentElement.dataset.appearance,
        }));
        expect(layout.dark).toBe(colorScheme === "dark");
        expect(layout.appearance ?? "system").toBe("system");
        expect(layout.width, scene).toBeLessThanOrEqual(size.width + 1);
        await page.screenshot({
          path: info.outputPath(
            `${scene}-${size.width}x${size.height}-${colorScheme}.png`,
          ),
          animations: "disabled",
        });
      }
      if ([390, 1440].includes(size.width) && !(await page.getByRole("dialog").isVisible())) {
        const root = page.locator("html");
        await page.getByRole("button", { name: "DE", exact: true }).click();
        await expect(root).toHaveAttribute("lang", "de");
        expect(await root.evaluate(({ scrollWidth, clientWidth }) => scrollWidth - clientWidth), scene)
          .toBeLessThanOrEqual(0);
        await page.screenshot({
          path: info.outputPath(`${scene}-${size.width}x${size.height}-dark-de.png`),
          animations: "disabled",
        });
        await page.getByRole("button", { name: "EN", exact: true }).click();
        await expect(root).toHaveAttribute("lang", "en");
      }
    }
    await page.setViewportSize(sizes[1]!);
    await page.emulateMedia({ colorScheme: "light" });
  }

  for (const { list, kind, id, search } of records) {
    const reference =
      kind === "order"
        ? order.externalKey
        : (
            await body<SalesOutput>(
              await page.request.get(`${api}/output/${kind}/${id}`),
            )
          ).document.reference;
    await page.goto(`${sales}/${list}`);
    const table = page.getByTestId(`sales-${list}-table`);
    await expect(table.getByRole("row").nth(1)).toBeVisible();
    await checkReflow(`${kind}-list`);
    await capture(`${kind}-list`);

    async function openQuick() {
      const input = page.getByRole("searchbox", { name: search, exact: true });
      await input.fill(reference);
      await input.press("Enter");
      const row = table.getByRole("button", { name: reference, exact: true });
      if ((await row.getAttribute("aria-current")) !== "true")
        await row.press("Enter");
      await expect(
        header.getByRole("heading", { name: reference, exact: true }),
      ).toBeVisible();
    }

    await openQuick();
    actions[`${kind}-quick-to-full`] = [
      "Activate matching row",
      `Open ${kind === "delivery" ? "delivery note" : kind}`,
    ];
    await checkReflow(`${kind}-quick`);
    await capture(`${kind}-quick`, header);

    await page
      .getByRole("link", {
        name: kind === "delivery" ? "Open delivery note" : `Open ${kind}`,
        exact: true,
      })
      .press("Enter");
    await expect(page).toHaveURL(new RegExp(`[?&]id=${id}(?:&|$)`, "u"));
    await expect(
      header.getByRole("heading", { name: reference, exact: true }),
    ).toBeVisible();
    if (kind !== "order")
      await expect(
        page.getByTestId("sales-document-dispatch-status"),
      ).toBeVisible();
    await checkReflow(`${kind}-full`);
    await capture(`${kind}-full`, header);

    if (kind === "order") {
      await page.goto(`${sales}/${list}`);
      await openQuick();
      await page
        .getByRole("tab", { name: "Document flow", exact: true })
        .press("Enter");
      const graph = page.getByTestId("sales-order-document-flow");
      await expect(
        graph.getByTestId("sales-document-flow-node").first(),
      ).toBeVisible();
      actions["order-document-flow"] = [
        "Activate matching row",
        "Document flow",
      ];
      await capture(
        "order-document-flow",
        graph.getByTestId("sales-document-flow-node").first(),
      );
    }
  }

  await page.goto(`${sales}/record?kind=confirmation&id=${confirmation.id}`);
  await expect(
    header.getByRole("heading", { name: confirmation.number, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByTestId("sales-document-dispatch-status"),
  ).toBeVisible();
  await capture("confirmation-full", header);

  async function openOutput(name: string) {
    const action = header.getByRole("button", { name, exact: true });
    const output = header.getByRole("button", { name: "Output", exact: true });
    if ((await output.getAttribute("aria-expanded")) === "true")
      await output.press("Enter");
    const steps: string[] = [];
    if (!(await action.isVisible())) {
      steps.push("Output");
      await output.press("Enter");
      await expect(output).toHaveAttribute("aria-expanded", "true");
    }
    await action.press("Enter");
    await expect(page.getByRole("dialog")).toBeVisible();
    actions[name] = [...steps, name];
  }

  await openOutput("View PDF");
  const viewer = page.getByRole("dialog", { name: "PDF preview", exact: true });
  await expect(viewer).toContainText(confirmation.number);
  await expect(viewer.getByTestId("sales-document-pdf-frame")).toHaveAttribute(
    "src",
    /^blob:/u,
  );
  await capture("confirmation-pdf");
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();

  await openOutput("Print");
  const print = page.getByRole("dialog", { name: "Print PDF", exact: true });
  await expect(
    print.getByRole("link", { name: "Print in PDF viewer", exact: true }),
  ).toBeVisible();
  await expect(print.getByTestId("sales-document-pdf-frame")).toHaveAttribute(
    "src",
    /^blob:/u,
  );
  await capture("confirmation-print");
  await page.keyboard.press("Escape");

  await openOutput("Send by email");
  const composer = page.getByRole("dialog", {
    name: "Send by email",
    exact: true,
  });
  await expect(
    composer.getByRole("textbox", { name: "Subject", exact: true }),
  ).not.toHaveValue("");
  await checkReflow("confirmation-email");
  await capture("confirmation-email");
  await composer
    .getByRole("button", { name: "Review email", exact: true })
    .press("Enter");
  await expect(
    composer.getByTestId("sales-document-email-review"),
  ).toContainText(confirmation.number);
  actions["Review email"] = [...actions["Send by email"]!, "Review email"];
  await capture(
    "confirmation-email-review",
    composer.getByRole("button", { name: "Send email now", exact: true }),
  );
  await page.keyboard.press("Escape");
  await expect(composer).toBeHidden();

  await openOutput("Email dispatch history");
  await capture("confirmation-email-history");
  writeFileSync(
    info.outputPath("reflow-widths.json"),
    JSON.stringify(reflow, null, 2) + "\n",
  );
  writeFileSync(
    info.outputPath("navigation-actions.json"),
    JSON.stringify(actions, null, 2) + "\n",
  );
});
