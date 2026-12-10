import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { studioReferenceProfile } from "../../../packages/studio/src/profile-references.ts";
import { expect, test, type Page } from "./fixtures";
import { SEED, signIn } from "./settings-center-helpers";

const surfaces = [
  {
    key: "partner",
    module: "crm",
    flag: "ORBIT_STUDIO_PARTNER_FULL",
    route: "/crm/partners",
    nativeApi: "/crm/partners",
    table: "crm.partner.list",
    tableView: "crm.partner.list",
    quick: "crm.partner.quick-edit",
    detail: "crm.partner.detail",
    title: "Business partners",
    search: "Search partners",
    pane: "Partner quick details",
    full: "Full record",
    back: "Back to list",
    field: "Name",
    masterTab: "Identity",
    lazyTab: "Change history",
    edit: "Edit identity",
  },
  {
    key: "customer",
    module: "sales",
    flag: "ORBIT_STUDIO_CUSTOMERS",
    route: "/sales/customers",
    nativeApi: "/sales/customers",
    table: "sales.customers",
    tableView: "sales.customer.list",
    quick: "sales.customer.quick",
    detail: "sales.customer.detail",
    title: "Customers",
    search: "Name or customer number",
    pane: "Customer quick edit",
    full: "Full record",
    back: "Back to list",
    field: "Website",
    masterTab: "Master data",
    lazyTab: "Documents",
    edit: "Edit",
  },
  {
    key: "supplier",
    module: "purchasing",
    flag: "ORBIT_STUDIO_SUPPLIERS",
    route: "/purchasing?erpView=suppliers",
    nativeApi: "/purchasing/suppliers",
    table: "purchasing.supplier.list",
    tableView: "purchasing.supplier.list",
    quick: "purchasing.supplier.quick",
    detail: "purchasing.supplier.detail",
    title: "Suppliers",
    search: "Find suppliers",
    pane: "Supplier quick edit",
    full: "Open full view",
    back: "Back to suppliers",
    field: "Your customer number with the supplier",
    masterTab: "Master data",
    lazyTab: "Sources",
  },
] as const;
type Surface = (typeof surfaces)[number];
const enabled = (surface: Surface) => process.env[surface.flag] === "true";
const profilesEnabled = process.env.ORBIT_STUDIO_PROFILES === "true";
const evidence = resolve(".runtime/studio07-evidence");

test.skip(
  process.env.E2E_STUDIO !== "partners" || !existsSync(SEED),
  "requires isolated AP07 browser acceptance with the synthetic AP02 fixture",
);

type Identity = { id: string; version: number; name: string };
type Profile = {
  id: string;
  partnerId: string;
  version: number;
  number: number;
};
type Records = { partner: Identity; customer: Profile; supplier: Profile };

async function setup(page: Page) {
  const { projectId } = JSON.parse(await readFile(SEED, "utf8")) as {
    projectId: string;
  };
  await signIn(page);
  return { root: `/p/${projectId}`, api: `/api/projects/${projectId}` };
}

async function request<T>(
  page: Page,
  method: string,
  path: string,
  data?: object,
) {
  const response = await page.request.fetch(path, {
    method,
    ...(data ? { data, headers: { origin: new URL(page.url()).origin } } : {}),
  });
  const reply = await response.text();
  expect(response.status(), `${method} ${path} ${reply}`).toBe(200);
  return JSON.parse(reply) as T;
}

async function createDual(page: Page, api: string): Promise<Records> {
  const partner = await request<Identity>(page, "POST", api + "/crm/partners", {
    name: `AP07 Synthetic Business ${randomUUID().slice(0, 7)} GmbH`,
    kind: "business",
  });
  const customer = await request<Profile>(
    page,
    "POST",
    api + "/sales/customers",
    {
      partnerId: partner.id,
    },
  );
  const supplier = await request<Profile>(
    page,
    "POST",
    api + "/purchasing/suppliers",
    {
      partnerId: partner.id,
    },
  );
  expect(customer.partnerId).toBe(partner.id);
  expect(supplier.partnerId).toBe(partner.id);
  expect(customer.id).not.toBe(supplier.id);
  expect(customer.number).toBeGreaterThan(0);
  expect(supplier.number).toBeGreaterThan(0);
  return { partner, customer, supplier };
}

async function capture(page: Page, name: string) {
  await mkdir(evidence, { recursive: true });
  const browser = page.context().browser()?.browserType().name();
  const suffix = browser === "webkit" ? "-webkit" : "";
  await page.screenshot({ path: resolve(evidence, name + suffix + ".png") });
}

async function openList(page: Page, root: string, surface: Surface) {
  const initialized = page.waitForResponse((response) => {
    const path = new URL(response.url()).pathname;
    return (
      response.request().method() === "GET" &&
      path.startsWith("/api/projects/") &&
      path.endsWith(surface.nativeApi)
    );
  });
  await page.goto(root + surface.route);
  expect((await initialized).status()).toBe(200);
  await expect(
    page.getByRole("heading", { name: surface.title, exact: true }),
  ).toBeVisible();
  const table = page.getByRole("table", { name: surface.title, exact: true });
  await expect(table).toBeVisible();
  await expect(table.locator("..")).not.toHaveAttribute("aria-busy", "true");
  return table;
}

async function findRecord(page: Page, surface: Surface, name: string) {
  const search = page.getByLabel(surface.search, { exact: true });
  const result = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      response.request().method() === "GET" &&
      url.pathname.endsWith(surface.nativeApi) &&
      url.searchParams.get("q") === name
    );
  });
  await search.fill(name);
  await search.press("Enter");
  expect((await result).status()).toBe(200);
  const table = page.getByRole("table", { name: surface.title, exact: true });
  return table.getByRole("button", { name, exact: true });
}

function quickPane(page: Page, surface: Surface) {
  return page.getByRole("region", { name: surface.pane, exact: true });
}

const layout = (page: Page) => page.locator("[data-studio-layout]").first();

async function openLayoutSection(page: Page, name: string, group?: string) {
  const regions = page.getByRole("navigation", {
    name: "Layout sections",
    exact: true,
  });
  const control = regions.getByRole("button", { name, exact: true });
  await expect(regions).toBeVisible();
  if (group && !(await control.isVisible())) {
    await regions.locator("summary").getByText(group, { exact: true }).click();
  }
  await control.click();
  await expect(control).toHaveAttribute("aria-current", "location");
}

test("AP07 flags independently expose the owning registry and preserve native fallbacks", async ({
  page,
}) => {
  const { api, root } = await setup(page);
  const views = await request<{ views: { key: string }[] }>(
    page,
    "GET",
    api + "/studio/views",
  );
  const tables = await request<{ tables: { id: string }[] }>(
    page,
    "GET",
    api + "/studio/tables",
  );
  for (const surface of surfaces) {
    for (const key of [surface.quick, surface.detail]) {
      expect(
        views.views.some((view) => view.key === key),
        key,
      ).toBe(enabled(surface));
      const response = await page.request.get(
        `${api}/studio/views/${key}/active`,
      );
      expect(response.status(), key).toBe(enabled(surface) ? 200 : 404);
    }
    const useTableStudio =
      enabled(surface) ||
      (surface.module === "crm" && process.env.ORBIT_STUDIO_TABLES === "true");
    expect(tables.tables.some((table) => table.id === surface.table)).toBe(
      useTableStudio,
    );
    const table = await openList(page, root, surface);
    if (useTableStudio)
      await expect(table).toHaveAttribute("data-studio-table", surface.table);
    else await expect(table).not.toHaveAttribute("data-studio-table");
  }

  for (const surface of surfaces.filter(enabled)) {
    const modulePath = `${api}/modules/${surface.module}`;
    await request(page, "PUT", modulePath, { enabled: false });
    try {
      expect(
        (
          await page.request.get(`${api}/studio/views/${surface.detail}/active`)
        ).status(),
      ).toBe(404);
      expect(
        (
          await page.request.get(`${api}/studio/tables/${surface.table}/active`)
        ).status(),
      ).toBe(404);
      const visible = await request<{ views: { key: string }[] }>(
        page,
        "GET",
        api + "/studio/views",
      );
      expect(visible.views.some((view) => view.key === surface.detail)).toBe(
        false,
      );
      for (const other of surfaces.filter(
        (other) => other !== surface && enabled(other),
      )) {
        expect(
          (
            await page.request.get(`${api}/studio/views/${other.detail}/active`)
          ).status(),
        ).toBe(200);
      }
    } finally {
      await request(page, "PUT", modulePath, { enabled: true });
    }
  }
});

for (const surface of surfaces) {
  test(`${surface.title} preserve their draft across quick and full edit and retain shared identity`, async ({
    page,
  }) => {
    test.skip(!enabled(surface));
    await page.setViewportSize({ width: 1440, height: 1000 });
    const { api, root } = await setup(page);
    const records = await createDual(page, api);
    const name = records.partner.name;
    const record = records[surface.key];
    const nativePath = api + surface.nativeApi + "/" + record.id;
    const writes: string[] = [];
    page.on("request", (event) => {
      const url = new URL(event.url());
      if (
        /\/(crm|sales|purchasing)\//.test(url.pathname) &&
        !["GET", "HEAD"].includes(event.method())
      )
        writes.push(event.method() + " " + url.pathname);
    });

    await openList(page, root, surface);
    const row = await findRecord(page, surface, name);
    await expect(row).toBeVisible();
    if (surface.key === "partner") await capture(page, "business-partner-list");
    await row.press("Enter");
    const pane = quickPane(page, surface);
    const quickLayout = pane.locator("[data-studio-layout]").first();
    await expect(quickLayout).toBeVisible();
    if (surface.key !== "partner")
      await capture(page, surface.key + "-list-quick-edit");

    const divider = page.getByRole("separator", {
      name: /Resize quick details|Resize record details/,
    });
    await expect(divider).toBeVisible();
    await divider.press("Home");
    const min = await divider.getAttribute("aria-valuenow");
    await divider.press("ArrowUp");
    await expect(divider).not.toHaveAttribute("aria-valuenow", min!);
    await pane.getByRole("button", { name: "Collapse quick details" }).click();
    await expect(quickLayout).toBeHidden();
    await pane.getByRole("button", { name: "Expand quick details" }).click();
    await expect(quickLayout).toBeVisible();
    await pane.getByRole("button", { name: "Maximize quick details" }).click();
    await expect(row).toBeHidden();
    await pane.getByRole("button", { name: "Restore split view" }).click();
    await expect(row).toBeVisible();

    if ("edit" in surface)
      await pane
        .getByRole("button", { name: surface.edit, exact: true })
        .click();
    const field = pane.getByRole("textbox", {
      name: surface.field,
      exact: true,
    });
    const value =
      surface.key === "partner"
        ? name + " revised"
        : surface.key === "customer"
          ? "https://example.invalid/ap07-customer"
          : "AP07-CUSTOMER-REF";
    await field.fill(value);
    await pane.getByRole("tab", { name: surface.lazyTab, exact: true }).click();
    await pane
      .getByRole("tab", { name: surface.masterTab, exact: true })
      .click();
    await expect(field).toHaveValue(value);
    await pane.getByRole("button", { name: surface.full, exact: true }).click();
    const detail = page.getByRole("heading", { name, exact: true });
    await expect(detail).toBeFocused();
    await expect(layout(page)).toBeVisible();
    if (surface.key === "customer")
      await openLayoutSection(page, "General", "Master data");
    if (surface.key === "supplier")
      await openLayoutSection(page, "Master data");
    await expect(
      page.getByRole("textbox", { name: surface.field, exact: true }),
    ).toHaveValue(value);
    expect(writes).toEqual([]);

    const save = page.waitForResponse(
      (response) =>
        response.request().method() === "PATCH" &&
        new URL(response.url()).pathname === nativePath,
    );
    await page.getByRole("button", { name: "Save", exact: true }).click();
    expect((await save).status()).toBe(200);
    expect(writes).toEqual(["PATCH " + nativePath]);
    await expect(
      page.getByRole("heading", {
        name: surface.key === "partner" ? value : name,
        exact: true,
      }),
    ).toBeVisible();
    await capture(page, surface.key + "-full-detail");
    for (const width of [320, 390, 760, 761, 800, 2560]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(layout(page)).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth,
          ),
        )
        .toBe(true);
      if (width === 390 || width === 800)
        await capture(page, `${surface.key}-detail-${width}`);
    }

    const currentPartner = await request<Identity>(
      page,
      "GET",
      api + "/crm/partners/" + records.partner.id,
    );
    const currentCustomer = await request<Profile>(
      page,
      "GET",
      api + "/sales/customers/" + records.customer.id,
    );
    const currentSupplier = await request<Profile>(
      page,
      "GET",
      api + "/purchasing/suppliers/" + records.supplier.id,
    );
    expect(currentPartner.name).toBe(surface.key === "partner" ? value : name);
    expect(currentCustomer).toMatchObject({
      partnerId: records.partner.id,
      number: records.customer.number,
    });
    expect(currentSupplier).toMatchObject({
      partnerId: records.partner.id,
      number: records.supplier.number,
    });
    await page.getByRole("button", { name: surface.back, exact: true }).click();
    await expect(page.getByLabel(surface.search, { exact: true })).toHaveValue(
      name,
    );
    await expect(
      page
        .getByRole("table", { name: surface.title, exact: true })
        .getByRole("button", {
          name: surface.key === "partner" ? value : name,
          exact: true,
        }),
    ).toBeVisible();
  });
}

test("customer and supplier designers keep their synthetic preview outside business APIs", async ({
  page,
}) => {
  const supported = surfaces.filter(
    (surface) => surface.key !== "partner" && enabled(surface),
  );
  test.skip(supported.length === 0);
  const { api, root } = await setup(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  const businessRequests: string[] = [];
  const externalRequests: string[] = [];
  const origin = new URL(page.url()).origin;
  page.on("request", (event) => {
    const url = new URL(event.url());
    if (/^https?:$/.test(url.protocol) && url.origin !== origin)
      externalRequests.push(url.origin);
    if (
      new URL(page.url()).pathname.startsWith(root + "/studio/") &&
      [
        "crm",
        "sales",
        "purchasing",
        "finance",
        "inventory",
        "logistics",
        "contracts",
      ].some((module) => url.pathname.startsWith(`${api}/${module}/`))
    )
      businessRequests.push(event.method() + " " + url.pathname);
  });
  for (const surface of supported) {
    await page.goto(`${root}/studio/${surface.detail}`);
    await expect(page.getByLabel("Layout name", { exact: true })).toBeVisible();
    await capture(page, surface.key + "-studio-designer");
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    const preview = page.getByRole("region", {
      name: "Layout preview",
      exact: true,
    });
    await expect(
      preview.getByText("This preview uses sample data."),
    ).toBeVisible();
    await preview.getByLabel("Preview device").selectOption("phone");
    await expect(
      preview.getByText("This preview uses sample data."),
    ).toBeVisible();
    await capture(page, surface.key + "-studio-preview");
    await page
      .getByRole("button", { name: "Show editor", exact: true })
      .click();
    await page
      .getByLabel("Layout name", { exact: true })
      .fill("AP07 acceptance " + surface.key);
    await page
      .getByRole("button", { name: "Validate layout", exact: true })
      .click();
    await expect(
      page.getByText("The layout is ready to publish.", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Save draft", exact: true }).click();
    await expect(page.getByText("Draft saved.", { exact: true })).toBeVisible();
    await page
      .getByRole("button", { name: "Publish layout", exact: true })
      .click();
    const publish = page.getByRole("dialog", {
      name: "Publish layout",
      exact: true,
    });
    await publish.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(page.getByText(/Active · Version \d+/)).toBeVisible();
    const full = `${api}/studio/views/${surface.detail}/active`;
    const quick = `${api}/studio/views/${surface.quick}/active`;
    expect((await request<{ source: string }>(page, "GET", full)).source).toBe(
      "published",
    );
    expect((await request<{ source: string }>(page, "GET", quick)).source).toBe(
      "standard",
    );

    await page
      .getByRole("button", { name: "Restore standard layout", exact: true })
      .click();
    const restore = page.getByRole("dialog", {
      name: "Restore standard layout",
      exact: true,
    });
    await restore.getByRole("button", { name: "Restore", exact: true }).click();
    await expect(
      page.getByText("Active · Standard layout", { exact: true }),
    ).toBeVisible();
    expect((await request<{ source: string }>(page, "GET", full)).source).toBe(
      "standard",
    );
  }
  expect(businessRequests).toEqual([]);
  expect(externalRequests).toEqual([]);
});

test("customer and supplier table preferences survive a reload", async ({
  page,
}) => {
  const supported = surfaces.filter(
    (surface) => surface.key !== "partner" && enabled(surface),
  );
  test.skip(supported.length === 0);
  const { root } = await setup(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  for (const surface of supported) {
    await openList(page, root, surface);
    const customize = page.getByRole("button", {
      name: "Customize columns",
      exact: true,
    });
    await customize.click();
    const dialog = page.getByRole("dialog", {
      name: "Customize columns",
      exact: true,
    });
    const width = dialog.getByRole("spinbutton").first();
    const old = await width.inputValue();
    const updated = old === "198" ? "200" : "198";
    await width.fill(updated);
    await width.press("Tab");
    await dialog
      .getByRole("button", { name: "Save personal changes", exact: true })
      .click();
    await expect(dialog).toBeHidden();
    await page.reload();
    await customize.click();
    await expect(width).toHaveValue(updated);
    await capture(page, surface.key + "-table-personal-layout");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  }
});

async function selectProfile(page: Page, id: string) {
  await page
    .getByRole("button", { name: "Layout profile", exact: true })
    .click();
  const panel = page.getByRole("dialog", { name: "Layout profile" });
  await panel.getByLabel("Available profiles").selectOption(id);
  await panel.getByRole("button", { name: "Apply profile" }).click();
  await expect(panel).toBeHidden();
}

test("Sales and Purchasing profiles resolve their own views on one dual-profile identity", async ({
  page,
}) => {
  test.skip(!profilesEnabled || !surfaces.every(enabled));
  const { api, root } = await setup(page);
  const { partner } = await createDual(page, api);
  const suffix = " AP07 " + randomUUID().slice(0, 6);
  const timings: { profile: string; switchMs: number }[] = [];
  let applied = false;
  await page.setViewportSize({ width: 1440, height: 1000 });

  try {
    for (const [key, surface] of [
      ["sales", surfaces[1]],
      ["purchasing", surfaces[2]],
    ] as const) {
      const reference = studioReferenceProfile(key, "en");
      expect(reference.views.map((view) => view.viewKey)).toEqual(
        expect.arrayContaining([
          surface.tableView,
          surface.quick,
          surface.detail,
        ]),
      );
      const name = reference.name + suffix;
      const created = await request<{ id: string; revision: number }>(
        page,
        "POST",
        api + "/studio/profiles",
        {
          document: { ...reference, name, selectable: true },
        },
      );
      await request(
        page,
        "POST",
        `${api}/studio/profiles/${created.id}/publish`,
        {
          expectedRevision: created.revision,
        },
      );
      await openList(page, root, surface);
      const selectionStarted = performance.now();
      await selectProfile(page, created.id);
      applied = true;
      await expect(
        page
          .getByLabel("Layout source", { exact: true })
          .filter({ hasText: name })
          .first(),
      ).toBeVisible();
      timings.push({
        profile: key,
        switchMs: Math.round(performance.now() - selectionStarted),
      });
      await (await findRecord(page, surface, partner.name)).click();
      await expect(
        quickPane(page, surface).locator("[data-studio-layout]").first(),
      ).toBeVisible();
      await capture(page, key + "-profile-workspace");
    }

    await page.goto(
      `${root}/crm/partners?partner=${partner.id}&section=profiles&studioSection=profiles`,
    );
    await expect(
      page.getByRole("link", { name: "Open customer profile", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Open supplier profile", exact: true }),
    ).toBeVisible();
    await capture(page, "business-partner-both-profiles");
    await writeFile(
      resolve(evidence, "partner-layout-profile-performance.json"),
      JSON.stringify(timings, null, 2),
    );
  } finally {
    if (applied) {
      await openList(page, root, surfaces[1]);
      await selectProfile(page, "");
    }
  }
});

async function benchmarkRecords(page: Page, api: string) {
  const records = await createDual(page, api);
  const partnerPath = `${api}/crm/partners/${records.partner.id}`;
  let version = records.partner.version;
  const relatedCount = 15;
  for (let index = 1; index <= relatedCount; index++) {
    ({ version } = await request<Identity>(page, "PATCH", partnerPath, {
      version,
      operation: "save_address",
      address: {
        kind: "main",
        street: "AP07 Synthetic Lane",
        houseNumber: String(index),
        postalCode: "10115",
        city: "Berlin",
        countryCode: "DE",
        isDefault: false,
      },
    }));
    ({ version } = await request<Identity>(page, "PATCH", partnerPath, {
      version,
      operation: "save_contact",
      contact: {
        kind: "contact",
        name: "Synthetic Contact " + index,
        email: `contact-${index}@example.invalid`,
        preferred: false,
      },
    }));
  }
  const supplierPath = `${api}/purchasing/suppliers/${records.supplier.id}`;
  const priceRows = 20;
  const priceListName = "AP07 Synthetic Price List " + randomUUID().slice(0, 7);
  const entries = [];
  for (let index = 1; index <= priceRows; index++) {
    const article = await request<{ id: string }>(
      page,
      "POST",
      api + "/inventory/articles",
      {
        sku: "AP07-" + randomUUID().slice(0, 8),
        name: "AP07 Synthetic Article " + index,
        baseUnitCode: "piece",
        activate: true,
      },
    );
    const source = await request<{ id: string; version: number }>(
      page,
      "POST",
      supplierPath + "/sources",
      {
        articleId: article.id,
        supplierSku: "AP07-SOURCE-" + index,
      },
    );
    entries.push({
      sourceId: source.id,
      expectedSourceVersion: source.version,
      unitCode: "piece",
      net: "12.34",
    });
  }
  await request(page, "POST", supplierPath + "/price-lists", {
    requestId: randomUUID(),
    code: "AP07-BENCHMARK",
    name: priceListName,
    expectedRevision: null,
    currency: "EUR",
    validFrom: "2026-01-01",
    entries,
  });
  return { records, relatedCount, priceRows, priceListName };
}

test("measures repeated CRM, Sales and Purchasing workspace transitions", async ({
  page,
  browserName,
}) => {
  test.skip(
    process.env.E2E_STUDIO_PARTNER_PERF !== "1" ||
      !surfaces.every(enabled) ||
      browserName !== "chromium",
  );
  test.setTimeout(300_000);
  const { api, root } = await setup(page);
  const { records, relatedCount, priceRows, priceListName } =
    await benchmarkRecords(page, api);
  const { partnerId: salesPartnerId } = JSON.parse(
    await readFile(SEED, "utf8"),
  ) as {
    partnerId: string;
  };
  const salesPartner = await request<Identity>(
    page,
    "GET",
    `${api}/crm/partners/${salesPartnerId}`,
  );
  const nativeCustomerQuery = new URLSearchParams({ q: salesPartner.name });
  const salesCustomers = await request<{ items: Profile[] }>(
    page,
    "GET",
    `${api}/sales/customers?${nativeCustomerQuery}`,
  );
  if (
    !salesCustomers.items.some(({ partnerId }) => partnerId === salesPartnerId)
  ) {
    await request(page, "POST", api + "/sales/customers", {
      partnerId: salesPartnerId,
    });
  }
  const rounds = 12;
  const samples = [];
  const memory: {
    round: number;
    heapBytes: number;
    documents: number;
    nodes: number;
  }[] = [];
  const requests = [];
  const modules = new Set(["crm", "sales", "purchasing"]);
  const observed: { method: string; path: string }[] = [];
  page.on("request", (event) => {
    const path = new URL(event.url()).pathname;
    if (path.startsWith(api + "/"))
      observed.push({ method: event.method(), path: path.slice(api.length) });
  });
  const session = await page.context().newCDPSession(page);

  async function measureMemory(round: number) {
    await session.send("HeapProfiler.collectGarbage");
    const [{ usedSize }, { documents, nodes }] = await Promise.all([
      session.send("Runtime.getHeapUsage"),
      session.send("Memory.getDOMCounters"),
    ]);
    memory.push({ round, heapBytes: usedSize, documents, nodes });
  }

  function detailRequest(surface: Surface) {
    switch (surface.key) {
      case "partner":
        return `/crm/partners/${records.partner.id}/changes`;
      case "customer":
        return `/finance/sales/partners/${salesPartnerId}/history`;
      case "supplier":
        return `/purchasing/suppliers/${records.supplier.id}/sources`;
    }
  }

  await page.setViewportSize({ width: 1440, height: 1000 });
  await measureMemory(0);
  const started = performance.now();
  for (let round = 1; round <= rounds; round++) {
    for (const surface of surfaces) {
      const partner =
        surface.key === "customer" ? salesPartner : records.partner;
      const firstRequest = observed.length;
      const navigationStart = performance.now();
      await openList(page, root, surface);
      const listReady = performance.now();
      const row = await findRecord(page, surface, partner.name);
      await row.click();
      const quick = quickPane(page, surface);
      await expect(quick.locator("[data-studio-layout]").first()).toBeVisible();
      const selectedReady = performance.now();
      const heavy = detailRequest(surface);
      if (round === 1) {
        expect(
          observed.slice(firstRequest).map(({ path }) => path),
        ).not.toContain(heavy);
        if (surface.key === "supplier") {
          expect(
            observed.slice(firstRequest).map(({ path }) => path),
          ).not.toContain(
            `/purchasing/suppliers/${records.supplier.id}/price-lists`,
          );
        }
      }
      const tabRead = page.waitForResponse(
        (response) =>
          response.request().method() === "GET" &&
          new URL(response.url()).pathname === api + heavy,
      );
      await quick
        .getByRole("tab", { name: surface.lazyTab, exact: true })
        .click();
      expect((await tabRead).status()).toBe(200);
      const tabReady = performance.now();
      await quick
        .getByRole("button", { name: surface.full, exact: true })
        .click();
      await expect(
        page.getByRole("heading", { name: partner.name, exact: true }),
      ).toBeFocused();
      await expect(layout(page)).toBeVisible();
      const fullReady = performance.now();
      if (round === 1 && surface.key === "supplier") {
        await openLayoutSection(page, "Price lists");
        await expect(
          page.getByText(priceListName, { exact: true }).first(),
        ).toBeVisible();
      }
      await page
        .getByRole("button", { name: surface.back, exact: true })
        .click();
      await expect(row).toBeVisible();
      const backReady = performance.now();
      samples.push({
        round,
        surface: surface.key,
        listMs: Math.round(listReady - navigationStart),
        selectMs: Math.round(selectedReady - listReady),
        tabMs: Math.round(tabReady - selectedReady),
        fullMs: Math.round(fullReady - tabReady),
        backMs: Math.round(backReady - fullReady),
        apiCalls: observed.length - firstRequest,
      });
      if (round === 1) {
        const scripts = await page.evaluate(() =>
          (
            performance.getEntriesByType(
              "resource",
            ) as PerformanceResourceTiming[]
          )
            .filter((entry) => entry.initiatorType === "script")
            .map(({ transferSize, encodedBodySize }) => ({
              transferSize,
              encodedBodySize,
            })),
        );
        requests.push({ surface: surface.key, scriptResources: scripts });
      }
    }
    if ([1, 6, rounds].includes(round)) await measureMemory(round);
  }
  const businessWrites = observed.filter(
    ({ method, path }) =>
      !["GET", "HEAD"].includes(method) && modules.has(path.split("/")[1]),
  );
  expect(businessWrites).toEqual([]);
  const apiCalls = observed.reduce<Record<string, number>>(
    (counts, { method, path }) => {
      const key = method + " " + path;
      counts[key] = (counts[key] ?? 0) + 1;
      return counts;
    },
    {},
  );
  await mkdir(evidence, { recursive: true });
  await writeFile(
    resolve(evidence, "partner-workspaces-performance.json"),
    JSON.stringify(
      {
        browser: browserName,
        durationMs: Math.round(performance.now() - started),
        rounds,
        fixture: {
          partnerAddresses: relatedCount,
          partnerContacts: relatedCount,
          supplierPriceListRows: priceRows,
          salesHistory: "AP02 linked CRM company with 12 offers and an order",
        },
        samples,
        memory,
        apiCalls,
        requests,
        notes:
          "Production build if E2E_STUDIO_PRODUCTION=1. Timings include Playwright and repository API pacing. Memory samples collected after Chromium garbage collection. First round supplier return includes the price-list check.",
      },
      null,
      2,
    ),
  );
});
