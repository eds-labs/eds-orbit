import { existsSync, readFileSync } from "node:fs";
import { test, expect, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

test.skip(
  process.env.E2E_INVENTORY !== "1" || !existsSync(SEED),
  "needs the isolated Orbit shell and synthetic inventory fixture",
);

function scope() {
  const { projectId } = JSON.parse(readFileSync(SEED, "utf8")) as {
    projectId: string;
  };
  return {
    view: `/p/${projectId}/inventory`,
    api: `/api/projects/${projectId}/inventory`,
  };
}
function call(
  page: Page,
  method: "GET" | "POST" | "PATCH",
  path: string,
  data?: object,
) {
  return page.request.fetch(path, {
    method,
    ...(data ? { data, headers: { origin: new URL(page.url()).origin } } : {}),
  });
}

test("edits persisted articles, preserves drafts on failure and resolves concurrent changes", async ({
  page,
}) => {
  const { api, view } = scope();
  const sku = `CARD-${Date.now()}`;
  await signIn(page);
  await page.goto(view);
  await page.getByRole("button", { name: "Create item", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Create item" });
  await dialog.getByLabel("SKU", { exact: true }).fill(sku);
  await dialog
    .getByLabel("Name", { exact: true })
    .fill("Synthetic safety-rated valve");
  await dialog.getByLabel(/EAN\s*\/\s*GTIN/).fill("0123456789012");
  const [created] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith(`${api}/articles`) &&
        response.request().method() === "POST",
    ),
    dialog.getByRole("button", { name: "Save item" }).click(),
  ]);
  expect(created.status()).toBe(200);
  const article = await created.json();
  await page.getByRole("tab", { name: "Master data" }).click();
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  await name.fill("Retained synthetic edit");
  await page.getByRole("tab", { name: "Master data" }).press("ArrowRight");
  await expect(
    page.getByRole("tab", { name: "Stock", exact: true }),
  ).toBeFocused();
  await page.getByRole("tab", { name: "Master data" }).click();
  await expect(name).toHaveValue("Retained synthetic edit");

  const routeMatch = (url: URL) =>
    url.pathname === `${api}/articles/${article.id}`;
  await page.route(routeMatch, async (route) => {
    if (route.request().method() === "PATCH")
      await route.fulfill({
        status: 503,
        json: { error: { code: "TEMPORARY_FAILURE" } },
      });
    else await route.fallback();
  });
  const search = page.getByLabel("Search articles", { exact: true });
  await search.fill("outside-this-selection");
  await search.press("Enter");
  await expect(
    page.getByRole("dialog", { name: "Unsaved changes" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Save and continue", exact: true })
    .click();
  await expect(
    page.getByText(
      "The changes could not be saved. Your draft is still here.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(name).toHaveValue("Retained synthetic edit");
  await page.unroute(routeMatch);

  const otherEdit = await call(page, "PATCH", `${api}/articles/${article.id}`, {
    version: article.version,
    name: "Other synthetic edit",
  });
  expect(otherEdit.status()).toBe(200);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(
    page.getByText(
      "The article changed while you were editing. Your draft is still here.",
    ),
  ).toBeVisible();
  await expect(name).toHaveValue("Retained synthetic edit");
  await page
    .getByRole("button", { name: "Use the new version and keep my draft" })
    .click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(
    page.getByRole("button", { name: `${sku} · Retained synthetic edit` }),
  ).toBeVisible();

  await page.reload();
  await page
    .getByLabel("Search articles", { exact: true })
    .fill("0123456789012");
  await page
    .getByRole("button", { name: `${sku} · Retained synthetic edit` })
    .click();
  await page.getByRole("tab", { name: "Master data" }).click();
  await expect(
    page
      .getByRole("tabpanel")
      .getByRole("textbox", { name: "EAN / GTIN", exact: true }),
  ).toHaveValue("0123456789012");
  await expect(name).toHaveValue("Retained synthetic edit");
  await name.fill("Local navigation draft");
  await page
    .getByRole("link", { name: "Overview", exact: true })
    .first()
    .click();
  await expect(
    page.getByRole("dialog", { name: "Unsaved changes" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Keep editing", exact: true }).click();
  await expect(name).toHaveValue("Local navigation draft");
  await page
    .getByRole("link", { name: "Overview", exact: true })
    .first()
    .click();
  await page
    .getByRole("button", { name: "Save and continue", exact: true })
    .click();
  await expect(page).not.toHaveURL(new RegExp(view + "$"));
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(view + "$"));
  await expect(
    page.getByRole("button", { name: `${sku} · Local navigation draft` }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Master data", exact: true }).click();
  const gtin = page
    .getByRole("tabpanel")
    .getByRole("textbox", { name: "EAN / GTIN", exact: true });
  await gtin.fill("12");
  await page.getByRole("tab", { name: "Categories", exact: true }).click();
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(
    page.getByRole("tab", { name: "Master data", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(gtin).toBeFocused();
  await expect(gtin).toHaveValue("12");
  await page
    .getByRole("button", { name: "Discard draft", exact: true })
    .click();
});

test("keeps an ambiguous stock booking bound to the original position across tab and row changes", async ({
  page,
}) => {
  const { api, view } = scope();
  await signIn(page);
  const prefix = `BOOK-${Date.now()}`;
  const create = async (suffix: string, location: string) => {
    const response = await call(page, "POST", `${api}/articles`, {
      sku: `${prefix}-${suffix}`,
      name: `Synthetic booking ${suffix}`,
      unit: "piece",
      location,
      activate: true,
    });
    expect(response.status()).toBe(200);
    return response.json();
  };
  const article = await create("A", "Synthetic north warehouse");
  const other = await create("B", "Synthetic south warehouse");
  const anotherPosition = await call(
    page,
    "POST",
    `${api}/articles/${article.id}/positions`,
    { location: "Synthetic east warehouse" },
  );
  expect(anotherPosition.status()).toBe(200);
  const { positions } = await anotherPosition.json();
  const position = positions.find(
    (row: { location: string }) => row.location === "Synthetic east warehouse",
  );
  const movement = `${api}/items/${position.id}/movements`;
  const sent: unknown[] = [];
  let hiddenOutcomes = 0;
  await page.route(
    (url) =>
      url.pathname === movement || url.pathname.startsWith(movement + "/"),
    async (route) => {
      if (route.request().method() === "POST") {
        sent.push(route.request().postDataJSON());
        if (sent.length === 1) {
          const response = await route.fetch();
          expect(response.status()).toBe(200);
          await route.abort("connectionreset");
          return;
        }
      } else if (hiddenOutcomes++ < 2) {
        await route.fulfill({ status: 200, json: { movement: null } });
        return;
      }
      await route.fallback();
    },
  );
  await page.goto(view);
  await page.getByLabel("Search articles", { exact: true }).fill(prefix);
  await page
    .getByRole("button", { name: `${article.sku} · ${article.name}` })
    .click();
  await page.getByRole("tab", { name: "Stock booking", exact: true }).click();
  await page
    .getByLabel("Booking location", { exact: true })
    .selectOption({ label: "Synthetic north warehouse" });
  await page
    .getByLabel("Booking location", { exact: true })
    .selectOption(position.id);
  await page
    .getByLabel("Movement type", { exact: true })
    .selectOption("receipt");
  await page.getByLabel(/^Quantity change/).fill("5");
  await page
    .getByLabel("Reason", { exact: true })
    .fill("Synthetic receipt with lost reply");
  await page
    .getByRole("button", { name: "Record stock movement", exact: true })
    .click();
  await expect(
    page.getByText(/The booking result is still unknown/),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Stock", exact: true }).click();
  await page
    .getByRole("button", { name: `${other.sku} · ${other.name}` })
    .click();
  await expect(
    page.getByRole("heading", {
      name: `${other.name} ${other.sku} Active`,
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Retry the same booking", exact: true })
    .click();
  await expect(
    page.getByText("Stock booking confirmed.", { exact: true }),
  ).toBeVisible();
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
  const confirmed = await call(page, "GET", `${api}/articles/${article.id}`);
  const incorrect = await call(page, "GET", `${api}/articles/${other.id}`);
  expect((await confirmed.json()).positions).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: position.id,
        onHand: 5,
        reserved: 0,
        available: 5,
      }),
      expect.objectContaining({ id: article.positions[0].id, onHand: 0 }),
    ]),
  );
  expect((await incorrect.json()).positions[0].onHand).toBe(0);
});

test("renders the populated German Orbit shell at the mobile boundary and in both appearances", async ({
  page,
}, testInfo) => {
  const { api, view } = scope();
  await signIn(page);
  const name =
    "Druckbeständige Verschraubung für die automatisierte Anlagenüberwachung und Ersatzteilverwaltung";
  const article = await call(page, "POST", `${api}/articles`, {
    sku: `VISUAL-${Date.now()}`,
    name,
    unit: "Stück",
    ean: "00123891",
    location: "Hauptlager Verbindungstechnik West",
    activate: true,
  });
  expect(article.status()).toBe(200);
  const record = await article.json();
  const categoryName = `Maschinenkomponenten für die industrielle Anlagenüberwachung ${record.sku.slice(-5)}`;
  const childName = "Verbindungstechnik und Sicherheitsverschraubungen";
  await page.evaluate(() => localStorage.setItem("orbit.locale", "de"));
  await page.goto(view);
  await expect(
    page.getByRole("heading", { name: "Warenwirtschaft", exact: true }),
  ).toBeVisible();
  const makeCategory = async (label: string, parentId?: string) => {
    await page
      .getByRole("button", { name: "Kategorie anlegen", exact: true })
      .click();
    const modal = page.getByRole("dialog", {
      name: "Kategorie anlegen",
      exact: true,
    });
    await modal.getByLabel("Kategoriename", { exact: true }).fill(label);
    if (parentId)
      await modal
        .getByLabel("Übergeordnete Kategorie", { exact: true })
        .selectOption(parentId);
    await modal.getByLabel("Reihenfolge", { exact: true }).fill("5");
    const [response] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().endsWith(`${api}/categories`) &&
          response.request().method() === "POST",
      ),
      modal
        .getByRole("button", { name: "Kategorie speichern", exact: true })
        .click(),
    ]);
    expect(response.status()).toBe(200);
    return (await response.json()).id as string;
  };
  const parentId = await makeCategory(categoryName);
  const childId = await makeCategory(childName, parentId);
  await page.getByLabel("Artikel suchen", { exact: true }).fill(record.sku);
  await page
    .getByLabel("Lagerort", { exact: true })
    .selectOption({ label: "Hauptlager Verbindungstechnik West" });
  await page.getByRole("button", { name: `${record.sku} · ${name}` }).click();
  await page.getByRole("tab", { name: "Kategorien", exact: true }).click();
  await page.getByRole("checkbox", { name: categoryName, exact: true }).check();
  await page
    .getByRole("checkbox", {
      name: `${categoryName} / ${childName}`,
      exact: true,
    })
    .check();
  await page
    .getByRole("button", { name: "Änderungen speichern", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (await (await call(page, "GET", `${api}/articles/${record.id}`)).json())
          .categoryIds,
    )
    .toEqual(expect.arrayContaining([parentId, childId]));
  await page
    .getByRole("button", { name: `${categoryName} 1`, exact: true })
    .click();
  await page.getByRole("button", { name: `${record.sku} · ${name}` }).click();
  await page.getByRole("tab", { name: "Kategorien", exact: true }).click();
  await page
    .getByRole("checkbox", {
      name: `${categoryName} / ${childName}`,
      exact: true,
    })
    .uncheck();
  const concurrentCategory = await call(page, "POST", `${api}/categories`, {
    name: `Parallele Zuordnung ${record.sku.slice(-5)}`,
    parentId: null,
    sortOrder: 8,
  });
  const concurrentCategoryId = (await concurrentCategory.json()).id;
  const beforeConflict = await call(
    page,
    "GET",
    `${api}/articles/${record.id}`,
  );
  const changedElsewhere = await call(
    page,
    "PATCH",
    `${api}/articles/${record.id}`,
    {
      version: (await beforeConflict.json()).version,
      categoryIds: [parentId, childId, concurrentCategoryId],
    },
  );
  expect(changedElsewhere.status()).toBe(200);
  await page
    .getByRole("button", { name: "Änderungen speichern", exact: true })
    .click();
  await page
    .getByRole("button", {
      name: "Neue Version übernehmen und Entwurf behalten",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: "Änderungen speichern", exact: true })
    .click();
  await expect
    .poll(async () =>
      (
        await (await call(page, "GET", `${api}/articles/${record.id}`)).json()
      ).categoryIds.sort(),
    )
    .toEqual([parentId, concurrentCategoryId].sort());
  await page.getByRole("tab", { name: "Stammdaten" }).click();
  const separator = page.getByRole("separator", { name: /Höhe|Größe/ });
  if (await separator.isVisible()) {
    const before = Number(await separator.getAttribute("aria-valuenow"));
    await separator.press("ArrowDown");
    expect(
      Number(await separator.getAttribute("aria-valuenow")),
    ).toBeGreaterThan(before);
  }
  for (const appearance of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: appearance });
    for (const width of [320, 390, 759, 760, 761, 1440, 2560]) {
      await page.setViewportSize({ width, height: width > 1000 ? 1050 : 850 });
      await expect(
        page.getByRole("table", { name: "Artikel", exact: true }),
      ).toBeVisible();
      await expect(page.getByRole("tab", { name: "Stammdaten" })).toBeVisible();
      if (width <= 760) {
        await expect(
          page.getByLabel("Kategorie auswählen", { exact: true }),
        ).toHaveValue(parentId);
        await page
          .getByRole("button", { name: "Zu den Schnelldetails", exact: true })
          .click();
        await expect(
          page.getByRole("region", {
            name: "Artikelschnelldetails",
            exact: true,
          }),
        ).toBeFocused();
      }
      const bounds = await page.evaluate(() => {
        const { scrollWidth: scroll, clientWidth: client } =
          document.documentElement;
        const overflow =
          scroll > client + 1
            ? Array.from(document.querySelectorAll("body *"))
                .filter((element) => {
                  if (element.getBoundingClientRect().right <= client + 1)
                    return false;
                  for (
                    let ancestor = element.parentElement;
                    ancestor && ancestor !== document.body;
                    ancestor = ancestor.parentElement
                  ) {
                    if (getComputedStyle(ancestor).overflowX !== "visible")
                      return false;
                  }
                  return true;
                })
                .slice(0, 12)
                .map(
                  (element) =>
                    `${element.tagName}.${element.getAttribute("class")} @ ${Math.round(element.getBoundingClientRect().right)}`,
                )
            : [];
        return { scroll, client, overflow };
      });
      expect(
        bounds.scroll,
        `${appearance} ${width}px ${bounds.overflow.join(", ")}`,
      ).toBeLessThanOrEqual(bounds.client + 1);
      if (width <= 760) {
        await page.screenshot({
          path: testInfo.outputPath(
            `inventory-details-${appearance}-${width}.png`,
          ),
          animations: "disabled",
        });
      }
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({
        path: testInfo.outputPath(`inventory-${appearance}-${width}.png`),
        fullPage: true,
        animations: "disabled",
      });
    }
  }
  await page.getByText("Spalten und Sortierung", { exact: true }).click();
  await page.getByLabel("EAN/GTIN", { exact: true }).check();
  await expect(
    page.getByRole("cell", { name: "00123891", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("columnheader", { name: "EAN/GTIN" }),
  ).toBeVisible();
  await expect
    .poll(async () => {
      const result = await call(page, "GET", `${api}/article-list-preference`);
      return (await result.json()).preference?.columns?.find(
        (column: { id: string }) => column.id === "ean",
      )?.visible;
    })
    .toBe(true);
  const widthInput = page.getByLabel("Mindestbreite in Pixeln: EAN/GTIN", {
    exact: true,
  });
  await widthInput.fill("212");
  await widthInput.press("Enter");
  await page
    .getByRole("button", {
      name: "EAN/GTIN nach oben verschieben",
      exact: true,
    })
    .press("Enter");
  const eanHeader = page.getByRole("columnheader", {
    name: "EAN/GTIN",
    exact: true,
  });
  await eanHeader.getByRole("button").click();
  await expect(eanHeader).toHaveAttribute("aria-sort", "ascending");
  await eanHeader.getByRole("button").click();
  await expect(eanHeader).toHaveAttribute("aria-sort", "descending");
  await expect
    .poll(async () => {
      const response = await call(
        page,
        "GET",
        `${api}/article-list-preference`,
      );
      return (await response.json()).preference;
    })
    .toMatchObject({
      sort: { id: "ean", direction: "desc" },
      columns: expect.arrayContaining([
        expect.objectContaining({ id: "ean", width: 212 }),
      ]),
    });
  await page.reload();
  await expect(
    page.getByRole("columnheader", { name: "EAN/GTIN" }),
  ).toBeVisible();
  await page.getByText("Spalten und Sortierung", { exact: true }).click();
  await page
    .getByRole("button", {
      name: "Standardeinstellungen wiederherstellen",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("columnheader", { name: "EAN/GTIN" }),
  ).toHaveCount(0);
});
