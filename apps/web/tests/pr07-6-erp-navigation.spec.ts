import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import {
  erpAreas,
  erpGroups,
  erpTargets,
} from "../../../packages/module-contracts/src/erp-navigation";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const contextFixture = ".runtime/business-sidebar-browser.json";
test.skip(
  process.env.E2E_ERP_FAVORITES !== "1" ||
    !existsSync(SEED) ||
    !existsSync(contextFixture),
  "requires the isolated business-sidebar fixture with E2E_ERP_FAVORITES enabled",
);

const fixture = () =>
  JSON.parse(readFileSync(contextFixture, "utf8")) as {
    projectId: string;
    secondProjectId: string;
    owner: { email: string; password: string };
    viewer: { email: string; password: string };
  };

const expectedAreas = [
  ["Favorites", "Favoriten"],
  ["Articles & categories", "Artikel & Kategorien"],
  ["Procurement & suppliers", "Beschaffung & Lieferanten"],
  ["Inventory", "Lager"],
  ["Customers", "Kunden"],
  ["CRM", "CRM"],
  ["Sales", "Verkauf"],
  ["Payments", "Zahlungen"],
  ["Shipping", "Versand"],
  ["Returns", "Retouren"],
  ["Administration", "Verwaltung"],
];

const labels = {
  en: { tree: "ERP navigation", breadcrumb: "Breadcrumb" },
  de: { tree: "ERP-Navigation", breadcrumb: "Brotkrumennavigation" },
};
type Locale = keyof typeof labels;
const tree = (page: Page, locale: Locale = "en") =>
  page.getByRole("navigation", { name: labels[locale].tree, exact: true });

async function openAll(page: Page, locale: Locale = "en") {
  const nav = tree(page, locale);
  await expect(
    nav.getByRole("link", { name: "Dashboard", exact: true }),
  ).toBeVisible();
  await expect(
    nav.getByRole("button", {
      name: expectedAreas[0][locale === "en" ? 0 : 1],
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    nav.getByRole("button", {
      name:
        locale === "en"
          ? "Procurement & suppliers"
          : "Beschaffung & Lieferanten",
      exact: true,
    }),
  ).toBeVisible();
  const parents = new Set(erpTargets.map(({ parentId }) => parentId));
  const disclosures = [
    expectedAreas[0][locale === "en" ? 0 : 1],
    ...erpAreas
      .filter(({ id }) => id !== "dashboard")
      .map(({ label }) => label[locale]),
    ...Object.values(erpGroups).map((label) => label[locale]),
    ...erpTargets
      .filter(({ id }) => parents.has(id))
      .map(({ label }) => label[locale]),
  ];
  for (const name of disclosures) {
    const collapsed = nav.getByRole("button", {
      name,
      exact: true,
      expanded: false,
    });
    if (await collapsed.count()) await collapsed.press("Enter");
  }
}

const visibleTargets = (page: Page, locale: Locale = "en") =>
  tree(page, locale)
    .locator(":scope > ul > li:nth-child(n+3) a[href]:visible")
    .evaluateAll((anchors) =>
      anchors.map((anchor) => {
        const groups: string[] = [];
        for (
          let branch = anchor.closest("li")?.parentElement?.closest("li");
          branch;
          branch = branch.parentElement?.closest("li")
        ) {
          const toggle = branch.querySelector(
            ":scope > div > button[aria-expanded]",
          );
          if (toggle)
            groups.unshift(
              toggle.getAttribute("aria-label") || toggle.textContent!.trim(),
            );
        }
        return {
          href: anchor.getAttribute("href")!,
          label: anchor.textContent!.trim(),
          groups,
        };
      }),
    );

const targetForHref = (href: string, projectId: string) => {
  const id = new URL(href, "http://localhost").searchParams.get("erpView");
  return erpTargets.find(
    (target) =>
      target.id === id ||
      (target.settingsPath &&
        href === `/manage/p/${projectId}/${target.settingsPath.join("/")}`),
  );
};

async function assertActive(
  page: Page,
  href: string,
  breadcrumb: string,
  locale: Locale = "en",
) {
  await expect(
    tree(page, locale).locator(`a[aria-current="page"][href="${href}"]`),
  ).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: labels[locale].breadcrumb }),
  ).toContainText(breadcrumb);
}

test("ERP sidebar width follows its keyboard control and survives reload", async ({ page }) => {
  const { projectId } = fixture();
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.goto(`/p/${projectId}/erp`);
  const resize = page.getByRole("separator", { name: /ERP navigation width|Breite der ERP-Navigation/ });
  await resize.press("Home");
  await resize.press("ArrowRight");
  await expect(resize).toHaveAttribute("aria-valuenow", "216");
  await expect(page.locator("#erp-navigation")).toHaveCSS("width", "216px");
  const handle = (await resize.boundingBox())!;
  const x = handle.x + handle.width / 2;
  const y = handle.y + 24;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 32, y);
  await page.mouse.up();
  await expect(resize).toHaveAttribute("aria-valuenow", "248");
  await page.reload();
  await expect(resize).toHaveAttribute("aria-valuenow", "248");
  await page.setViewportSize({ width: 800, height: 900 });
  await expect(resize).toBeHidden();
});

test("ERP displays ordered localized areas and opens each authorized destination", async ({
  page,
}, testInfo) => {
  test.setTimeout(360_000);
  const { projectId } = fixture();
  const project = `/p/${projectId}`;
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.goto(`${project}/erp`);
  await expect(
    tree(page).getByRole("link", { name: "Dashboard", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  const seen = new Map<Locale, Awaited<ReturnType<typeof visibleTargets>>>();
  for (const [locale, column] of [
    ["en", 0],
    ["de", 1],
  ] as const) {
    await page
      .getByRole("button", { name: locale.toUpperCase(), exact: true })
      .click();
    await openAll(page, locale);
    const nav = tree(page, locale);
    await expect(
      nav.locator(":scope > ul > li > div > button[aria-expanded]"),
    ).toHaveText(expectedAreas.map((area) => area[column]));
    await expect(
      nav.getByRole("button", {
        name: /^(Business partners|Geschäftspartner)$/,
      }),
    ).toHaveCount(0);
    const entries = await visibleTargets(page, locale);
    expect(new Set(entries.map(({ href }) => href)).size).toBe(entries.length);
    for (const entry of entries) {
      const target = targetForHref(entry.href, projectId);
      expect(target, entry.href).toBeDefined();
      if (!target) throw new Error(`Unknown ERP destination ${entry.href}`);
      const area = erpAreas.find(({ id }) => id === target.area);
      const parent = erpTargets.find(({ id }) => id === target.parentId);
      const group = target.group ? erpGroups[target.group] : undefined;
      expect(entry.label, target.id).toBe(target.label[locale]);
      expect(entry.groups, target.id).toEqual(
        [area?.label[locale], parent?.label[locale] ?? group?.[locale]].filter(
          Boolean,
        ),
      );
    }
    seen.set(locale, entries);
    await nav.evaluate((element) => {
      element.scrollTop = 0;
    });
    await page.screenshot({
      path: testInfo.outputPath(`erp-navigation-${locale}-1440.png`),
    });
  }
  const english = seen.get("en")!;
  const german = seen.get("de")!;
  expect(english.map(({ href }) => targetForHref(href, projectId)?.id)).toEqual(
    erpAreas.flatMap((area) => erpTargets.filter((target) => target.area === area.id).map(({ id }) => id)),
  );
  expect(german.map(({ href }) => href)).toEqual(
    english.map(({ href }) => href),
  );
  for (const [id, label, area] of [
    ["articles", "Artikelverwaltung", "Artikel & Kategorien"],
    ["customers", "Kundenverwaltung", "Kunden"],
    ["business-partners", "Alle Geschäftspartner", "CRM"],
    ["suppliers", "Lieferanten", "Beschaffung & Lieferanten"],
  ]) {
    expect(
      german.find(({ href }) => targetForHref(href, projectId)?.id === id),
    ).toMatchObject({ label, groups: [area] });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const menu = page.getByRole("button", { name: "ERP-Menü", exact: true });
  await expect(tree(page, "de")).toBeHidden();
  await menu.press("Enter");
  await expect(
    page.getByRole("dialog", { name: "ERP-Navigation", exact: true }),
  ).toBeVisible();
  await tree(page, "de").evaluate((element) => {
    element.scrollTop = 0;
  });
  await page.screenshot({
    path: testInfo.outputPath("erp-navigation-de-390.png"),
  });
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "EN", exact: true }).click();

  for (const { href, label, groups } of english) {
    await test.step(`Open ${[...groups, label].join(" / ")}`, async () => {
      const target = targetForHref(href, projectId)!;
      await openAll(page);
      await tree(page)
        .locator(`:scope > ul > li:nth-child(n+3) a[href="${href}"]`)
        .click();
      await expect(page).toHaveURL((url) => url.pathname + url.search === href);
      if (target.settingsPath) {
        await expect(
          page.getByRole("heading", { level: 1 }).first(),
        ).toBeVisible();
        await page.goto(`${project}/erp`);
      } else {
        await assertActive(page, href, [...groups, label].join(" / "));
      }
    });
  }
});

test("ERP applies project license, module activation and member role changes", async ({
  page,
  browser,
  baseURL,
}) => {
  const { projectId, secondProjectId, owner, viewer } = fixture();
  await page.setViewportSize({ width: 1440, height: 900 });
  const ids = async (target: Page, project: string) => {
    await openAll(target);
    return (await visibleTargets(target)).map(
      ({ href }) => targetForHref(href, project)?.id,
    );
  };
  await signIn(page, owner);
  await page.goto(`/p/${projectId}/erp`);
  const ownerIds = await ids(page, projectId);
  expect(ownerIds).toEqual(
    expect.arrayContaining([
      "articles",
      "customers",
      "incoming-invoices",
      "sales-orders",
      "stock-overview",
      "suppliers",
      "purchase-price-lists",
    ]),
  );
  await page.goto(`/p/${secondProjectId}/erp`);
  const unlicensedIds = await ids(page, secondProjectId);
  expect(unlicensedIds).toContain("incoming-invoices");
  for (const id of ["suppliers", "purchase-price-lists", "purchase-orders"])
    expect(unlicensedIds).not.toContain(id);

  await page.goto(`/p/${projectId}/erp`);
  const setInventory = async (enabled: boolean) => {
    const response = await page.request.put(
      `/api/projects/${projectId}/modules/inventory`,
      {
        headers: { origin: new URL(page.url()).origin },
        data: { enabled },
      },
    );
    expect(response.status(), await response.text()).toBe(200);
  };
  await setInventory(false);
  try {
    await page.reload();
    const inactiveIds = await ids(page, projectId);
    for (const id of ["articles", "stock-overview", "purchase-price-lists"])
      expect(inactiveIds).not.toContain(id);
    await expect(
      tree(page).getByRole("button", { name: "Inventory", exact: true }),
    ).toHaveCount(0);
    expect(inactiveIds).toContain("customers");
  } finally {
    await setInventory(true);
  }
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 1440, height: 900 },
  });
  try {
    const viewerPage = await context.newPage();
    await signIn(viewerPage, viewer);
    const authorization = viewerPage.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          `/api/projects/${projectId}/erp-favorites` &&
        response.status() === 200,
    );
    await viewerPage.goto(`/p/${projectId}/erp`);
    await authorization;
    const viewerIds = await ids(viewerPage, projectId);
    expect(viewerIds).toContain("suppliers");
    expect(viewerIds).not.toContain("articles");
    for (const id of [
      "customers",
      "sales-cockpit",
      "sales-orders",
      "article-prices",
      "customer-conditions",
      "units",
    ])
      expect(viewerIds).not.toContain(id);
  } finally {
    await context.close();
  }
});

test("ERP restores article management for a directly opened detail record", async ({
  page,
}) => {
  const { projectId } = fixture();
  const project = `/p/${projectId}`;
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const article = {
    sku: `NAV-${randomUUID().slice(0, 8)}`,
    name: "Synthetic PR07.6 navigation article",
    unit: "piece",
  };
  const created = await page.request.post(
    `/api/projects/${projectId}/inventory/articles`,
    {
      headers: { origin: new URL(page.url()).origin },
      data: article,
    },
  );
  expect(created.ok(), await created.text()).toBe(true);
  const { id } = (await created.json()) as { id: string };

  await page.goto(`${project}/inventory/articles/${id}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    article.name,
  );
  await assertActive(
    page,
    `${project}/inventory?erpView=articles`,
    "Articles & categories / Article management",
  );
  await page.getByRole("button", { name: "DE", exact: true }).click();
  await assertActive(
    page,
    `${project}/inventory?erpView=articles`,
    "Artikel & Kategorien / Artikelverwaltung",
    "de",
  );
});

test("ERP restores role-specific destinations on direct partner profile links", async ({
  page,
}) => {
  const { projectId } = fixture();
  const project = `/p/${projectId}`;
  const api = `/api/projects/${projectId}`;
  const name = `Synthetic PR07.6 dual-role partner ${randomUUID().slice(0, 8)}`;
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const headers = { origin: new URL(page.url()).origin };
  const create = async (path: string, data: object) => {
    const response = await page.request.post(api + path, { headers, data });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()) as { id: string; partnerId?: string };
  };
  const partner = await create("/crm/partners", { name, kind: "business" });
  const customer = await create("/sales/customers", { partnerId: partner.id });
  expect(customer.partnerId).toBe(partner.id);
  await page.goto(`${project}/sales/customers?customer=${customer.id}`);
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await assertActive(
    page,
    `${project}/sales/customers?erpView=customers`,
    "Customers / Customer management",
  );

  const supplier = await create("/purchasing/suppliers", {
    partnerId: partner.id,
  });
  expect(supplier.partnerId).toBe(partner.id);
  await page.goto(`${project}/purchasing?supplier=${supplier.id}`);
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await assertActive(
    page,
    `${project}/purchasing?erpView=suppliers`,
    "Procurement & suppliers / Suppliers",
  );
});
