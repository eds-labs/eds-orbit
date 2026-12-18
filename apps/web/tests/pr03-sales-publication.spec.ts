import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type {
  SalesPriceListInput,
  SalesPriceRuleInput,
} from "../../../packages/schemas/src/sales-pricing";
import type {
  SalesPricingDraftInput,
  SalesPricingDraftRevision,
} from "../../../packages/schemas/src/sales-pricing-drafts";
import { body, mutate } from "./ap08-invoice-helpers";
import { openPositionDetails, positionLine } from "./ap08-position-helpers";
import { chooseSalesCustomer } from "./ap08-search-helpers";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const validity = { validFrom: "2020-01-01", validUntil: null, archived: false };
test.skip(
  process.env.E2E_PR03_PRICING !== "1" || !existsSync(SEED),
  "requires isolated PR03 Sales browser fixtures",
);

function waitForPost(page: Page, endpoint: string) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === endpoint &&
      response.request().method() === "POST",
  );
}

test("publishes an exact formula revision and retains the price of an existing offer", async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  const path = `/p/${projectId}/sales`;
  const api = `/api/projects/${projectId}`;
  const pricing = `${api}/sales/pricing`;
  const offers = `${api}/finance/sales/offers`;
  const publication = `${pricing}/publications`;
  const suffix = randomUUID().slice(0, 8).toUpperCase();
  const sku = `PR03-${suffix}`;
  const articleName = `Synthetic lens ${suffix}`;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
  await signIn(page);

  const { id: articleId } = await body<{ id: string }>(
    await mutate(page, `${api}/inventory/articles`, {
      sku,
      name: articleName,
      baseUnitCode: "piece",
      location: "PR03 sample stock",
      activate: true,
    }),
  );
  const { id: customerId } = await body<{ id: string }>(
    await mutate(page, `${api}/sales/customers`, {
      partnerName: `Synthetic customer ${suffix}`,
    }),
  );
  async function createList(code: string, name: string) {
    const input = {
      ...validity,
      listId: randomUUID(),
      expectedVersion: null,
      requestId: randomUUID(),
      code: `${code}-${suffix}`,
      name,
      currency: "EUR",
      standard: false,
    } satisfies SalesPriceListInput;
    await body(await mutate(page, `${pricing}/lists/publish`, input));
    return input;
  }
  const reference = await createList("BASE", `Reference list ${suffix}`);
  const target = await createList("PARTNER", `Partner list ${suffix}`);
  const basePrice = {
    ...validity,
    ruleId: randomUUID(),
    requestId: randomUUID(),
    expectedVersion: null,
    scope: "list",
    currency: "EUR",
    articleId,
    unitCode: "piece",
    customerId: null,
    groupId: null,
    listId: reference.listId,
    priority: 0,
    value: {
      kind: "price",
      net: "100",
      combinable: true,
      campaign: false,
      convert: false,
    },
  } satisfies SalesPriceRuleInput;
  await body(await mutate(page, `${pricing}/rules/publish`, basePrice));
  await body(
    await mutate(page, `${pricing}/conditions/publish`, {
      ...validity,
      ruleId: randomUUID(),
      requestId: randomUUID(),
      expectedVersion: null,
      scope: "customer",
      currency: "EUR",
      articleId: null,
      unitCode: null,
      customerId,
      groupId: null,
      listId: target.listId,
      priority: 0,
      value: { kind: "assignment", exclusive: true },
    } satisfies SalesPriceRuleInput),
  );
  const formula = {
    draftId: randomUUID(),
    expectedVersion: null,
    requestId: randomUUID(),
    archived: false,
    reason: "Synthetic approved partner terms",
    value: {
      kind: "derivation",
      listId: target.listId,
      referenceListId: reference.listId,
      validFrom: validity.validFrom,
      validUntil: null,
      adjustment: { type: "percent", basisPoints: -1500 },
    },
  } satisfies SalesPricingDraftInput;
  const draft = await body<SalesPricingDraftRevision>(
    await mutate(page, `${pricing}/drafts`, formula),
  );

  await page.goto(`${path}/pricing`);
  await page.getByLabel("Find price list", { exact: true }).fill(target.code);
  await page
    .getByRole("combobox", { name: "Price list", exact: true })
    .selectOption(target.listId);
  const formulas = page.getByRole("region", {
    name: "List formulas",
    exact: true,
  });
  const queue = formulas.getByRole("button", {
    name: "Select for release",
    exact: true,
  });
  await expect(formulas.getByText("Draft", { exact: true })).toBeVisible();

  async function review() {
    await queue.click();
    await page
      .getByRole("button", { name: "Review pricing release", exact: true })
      .click();
    const modal = page.getByRole("dialog", {
      name: "Pricing release",
      exact: true,
    });
    const reason = modal.getByLabel("Release reason", { exact: true });
    const validate = modal.getByRole("button", {
      name: "Validate selection",
      exact: true,
    });
    await reason.fill("Verified supplier-independent partner conditions");
    await reason.press("Tab");
    await expect(validate).toBeFocused();
    const prepared = waitForPost(page, `${publication}/preview`);
    await validate.press("Enter");
    await body(await prepared);
    await expect(
      modal.getByRole("button", {
        name: "Publish reviewed revisions",
        exact: true,
      }),
    ).toBeFocused();
    return modal;
  }

  const stale = await review();
  await body(
    await mutate(page, `${pricing}/drafts`, {
      ...formula,
      requestId: randomUUID(),
      expectedVersion: draft.version,
      reason: "Reconfirmed before publication",
    }),
  );
  const rejected = waitForPost(page, publication);
  await stale
    .getByRole("button", { name: "Publish reviewed revisions", exact: true })
    .click();
  expect((await rejected).status()).toBe(409);
  await expect(stale.getByRole("alert")).toContainText("changed");
  await stale.getByRole("button", { name: "Close", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Review pricing release", exact: true }),
  ).toBeFocused();
  await page.reload();
  await page.getByLabel("Find price list", { exact: true }).fill(target.code);
  await page
    .getByRole("combobox", { name: "Price list", exact: true })
    .selectOption(target.listId);
  await expect(formulas.getByText("Revision 2", { exact: true })).toBeVisible();
  const current = await review();
  await expect(current.getByText("Revision 2", { exact: false })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("pr03-review-1440-en-light.png"),
    animations: "disabled",
  });
  const released = waitForPost(page, publication);
  await current
    .getByRole("button", { name: "Publish reviewed revisions", exact: true })
    .click();
  const receipt = await body<{
    entries: Array<{ draftId: string; draftVersion: number; active: boolean }>;
  }>(await released);
  expect(receipt.entries).toContainEqual(
    expect.objectContaining({
      draftId: draft.draftId,
      draftVersion: 2,
      active: true,
    }),
  );
  await expect(formulas.getByText("Published", { exact: true })).toBeVisible();

  await page.goto(`${path}/offers`);
  await page.getByRole("link", { name: "New offer", exact: true }).click();
  const offer = page.getByRole("form", { name: "offer", exact: true });
  await chooseSalesCustomer(
    offer.getByRole("combobox", { name: "Customer", exact: true }),
    `customer:${customerId}`,
  );
  await offer
    .getByLabel("Billing address", { exact: true })
    .fill("1 Synthetic Lane, Berlin");
  await offer.getByLabel("Country code", { exact: true }).fill("DE");
  const line = positionLine(offer);
  await line
    .getByRole("combobox", { name: "Item or service", exact: true })
    .fill(sku);
  await page
    .locator(`[role="option"][data-choice-id="article:${articleId}"]`)
    .click();
  await line.getByLabel("Quantity", { exact: true }).fill("1");
  await openPositionDetails(line);
  await line.getByLabel("Tax rate (%)", { exact: true }).fill("19");
  const discount = line.getByLabel("Discount (%)", { exact: true });
  await discount.fill("5");
  await line
    .getByRole("button", { name: "Review current price", exact: true })
    .click();
  await expect(
    line.getByRole("status").filter({ hasText: "85.00 EUR" }),
  ).toBeVisible();
  await line
    .getByRole("button", { name: "Use quoted price", exact: true })
    .click();
  await expect(line.getByLabel("Net unit price", { exact: true })).toHaveValue(
    "85.00",
  );
  await expect(discount).toHaveValue("");

  const save = waitForPost(page, offers);
  await offer
    .getByRole("button", { name: /^(Save draft|Save offer)$/, exact: true })
    .click();
  const saved = await body<{
    id: string;
    snapshot: { lines: Array<{ id: string; unitNet: string }> };
  }>(await save);
  expect(saved.snapshot.lines[0]).toMatchObject({ unitNet: "85.00" });
  await body(
    await mutate(page, `${pricing}/rules/publish`, {
      ...basePrice,
      requestId: randomUUID(),
      expectedVersion: 1,
      value: { ...basePrice.value, net: "110" },
    }),
  );
  const fresh = await body<{
    lines: Array<{ status: string; unitNet?: string }>;
  }>(
    await mutate(page, `${offers}/price-preview`, {
      customerId,
      currency: "EUR",
      lines: [
        {
          id: saved.snapshot.lines[0]!.id,
          articleId,
          quantity: "1",
          unitCode: "piece",
          taxBasisPoints: 1900,
        },
      ],
    }),
  );
  expect(fresh.lines[0]).toMatchObject({
    status: "resolved",
    unitNet: "93.50",
  });
  const preserved = await body<{
    snapshot: { lines: Array<{ unitNet: string }> };
    appliedPrices: Array<{ id: string; unitNet: string; source: string }>;
  }>(await page.request.get(`${offers}/${saved.id}`));
  expect(preserved.snapshot.lines[0]?.unitNet).toBe("85.00");
  expect(preserved.appliedPrices[0]).toMatchObject({
    id: saved.snapshot.lines[0]!.id,
    unitNet: "85.00",
    source: "price_book",
  });

  await page.evaluate(() => localStorage.setItem("orbit.locale", "de"));
  await page.goto(`${path}/pricing`);
  await page.getByLabel("Preisliste suchen", { exact: true }).fill(target.code);
  await page
    .getByRole("combobox", { name: "Preisliste", exact: true })
    .selectOption(target.listId);
  for (const width of [761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 850 });
    await page.emulateMedia({ colorScheme: "dark" });
    const published = page.getByRole("region", {
      name: "Listenformeln",
      exact: true,
    });
    await expect(
      published.getByText("Freigegeben", { exact: true }),
    ).toBeVisible();
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const viewport = document.documentElement.clientWidth;
            const pageWidth = document.documentElement.scrollWidth;
            if (pageWidth <= viewport) return [];
            const overflowing = Array.from(document.querySelectorAll("main *"))
              .filter(
                (element) => element.getBoundingClientRect().right > viewport,
              )
              .slice(0, 10)
              .map((element) => ({
                tag: element.tagName,
                className: element.getAttribute("class"),
                right: element.getBoundingClientRect().right,
              }));
            return [{ viewport, pageWidth }, ...overflowing];
          }),
        { message: `Pricing workspace fits ${width}px`, timeout: 5000 },
      )
      .toEqual([]);
    if (width <= 390) {
      await published.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: testInfo.outputPath(`pr03-published-${width}-de-dark.png`),
        animations: "disabled",
      });
    }
  }
});
