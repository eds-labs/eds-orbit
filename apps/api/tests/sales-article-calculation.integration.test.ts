import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import { makeAuth } from "../src/auth.ts";
import { buildServer } from "../src/server.ts";
import { previewArticlePriceAmount, readArticlePriceOverview } from "../src/modules/sales/article-price-overview.ts";
import { saveCompanyData } from "../src/platform/management/company-data.ts";
import { emptyCompanyProfile } from "../../../packages/schemas/src/project-company-data.ts";
import {
  articleCalculationView,
  type ArticleCalculationInput,
} from "../../../packages/schemas/src/sales-article-calculation.ts";
import {
  articlePagePricing,
  articlePriceCells,
  articlePriceColumns,
} from "../../../packages/schemas/src/inventory-table-pricing.ts";
import type { SalesPriceRuleInput } from "../../../packages/schemas/src/sales-pricing.ts";

const users = ["owner", "editor", "viewer"] as const;
type User = (typeof users)[number];
const base: ArticleCalculationInput = {
  on: "2026-12-01",
  currency: "EUR",
  quantity: "1",
  unit: "piece",
  costBasis: "manual",
};

describe.skipIf(
  !process.env.TEST_DATABASE_URL || !process.env.TEST_AUTH_DATABASE_URL,
)("PR04 article profitability and trade set costing", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let workspaceId: string;
  let projectId: string;
  const listId = randomUUID();
  let sibling: string;
  const accounts = new Map<User, { id: string; cookie: string }>();

  beforeAll(async () => {
    for (const [k, v] of Object.entries({
      ORBIT_MODULES: "true",
      ORBIT_STUDIO_TABLES: "true",
      ORBIT_MODULE_ROLES: "true",
      ORBIT_INVENTORY: "true",
      ORBIT_SALES: "true",
      ORBIT_PURCHASING: "true",
      ORBIT_ENTITLEMENT_MODE: "internal",
      EXECUTION_MODE: "test",
      ENABLE_EXTERNAL_WRITES: "false",
    }))
      vi.stubEnv(k, v);
    app = await buildServer();
    for (const [index, role] of users.entries()) {
      const payload = {
        email: `pr04-calculation-${randomUUID()}@example.invalid`,
        password: randomBytes(24).toString("base64url"),
        name: `Synthetic calculation ${role}`,
      };
      const { user } = await makeAuth().api.signUpEmail({ body: payload });
      const response = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        remoteAddress: `198.18.92.${index + 10}`,
        headers: { origin: process.env.APP_ORIGIN! },
        payload,
      });
      expect(response.statusCode).toBe(200);
      const headers = response.headers["set-cookie"];
      accounts.set(role, {
        id: user.id,
        cookie: (Array.isArray(headers) ? headers : [headers!])
          .map((value) => value.split(";")[0])
          .join("; "),
      });
    }
    workspaceId = (
      await authDb.workspace.create({
        data: {
          name: "Synthetic trade calculation",
          members: {
            create: [...accounts].map(([role, { id }]) => ({
              userId: id,
              role,
            })),
          },
        },
      })
    ).id;
    vi.stubEnv("ORBIT_INTERNAL_PURCHASING_WORKSPACE_ID", workspaceId);
    async function project(name: string) {
      const row = await authDb.project.create({
        data: {
          workspaceId,
          name,
          members: {
            create: (["editor", "viewer"] as const).map((role) => ({
              userId: accounts.get(role)!.id,
              role,
            })),
          },
        },
      });
      await scoped(workspaceId, row.id, (tx) =>
        tx.projectModule.createMany({
          data: ["inventory", "sales", "purchasing"].map((moduleId) => ({
            workspaceId,
            projectId: row.id,
            moduleId,
            moduleVersion: "1.0.0",
            enabled: true,
          })),
        }),
      );
      return row.id;
    }
    projectId = await project("Calculation pilot");
    sibling = await project("Other project");
    await success(
      call("POST", "/sales/pricing/lists/publish", {
        listId,
        requestId: randomUUID(),
        expectedVersion: null,
        archived: false,
        code: "PR04-STANDARD",
        name: "Synthetic standard calculation list",
        currency: "EUR",
        standard: true,
        validFrom: base.on,
        validUntil: null,
      }),
    );
  });

  afterAll(async () => {
    await app?.close();
    if (workspaceId)
      await authDb.workspace.deleteMany({ where: { id: workspaceId } });
    await authDb.user.deleteMany({
      where: { id: { in: [...accounts.values()].map(({ id }) => id) } },
    });
    vi.unstubAllEnvs();
  });

  function call(
    method: "POST" | "GET" | "PUT" | "PATCH",
    path: string,
    payload?: object,
    user: User = "owner",
    project = projectId,
  ) {
    return app.inject({
      method,
      url: `/api/projects/${project}${path}`,
      remoteAddress: `198.18.93.${user === "owner" ? 11 : user === "editor" ? 12 : 13}`,
      headers: {
        origin: process.env.APP_ORIGIN!,
        cookie: accounts.get(user)!.cookie,
      },
      ...(payload && { payload }),
    });
  }

  async function success<T>(request: ReturnType<typeof call>) {
    const result = await request;
    expect(result.statusCode, result.body).toBe(200);
    return result.json<T>();
  }

  function preview(
    articleId: string,
    input: Partial<ArticleCalculationInput> = {},
    user?: User,
    project?: string,
  ) {
    return call(
      "POST",
      `/sales/pricing/articles/${articleId}/calculation/preview`,
      { ...base, ...input },
      user,
      project,
    );
  }
  const result = async (request: ReturnType<typeof preview>) =>
    articleCalculationView.parse(await success(request));

  function article(
    options: {
      activate?: boolean;
      bundle?: boolean;
      taxClassId?: string;
      project?: string;
    } = {},
  ) {
    return success<{ id: string }>(
      call(
        "POST",
        "/inventory/articles",
        {
          sku: randomUUID(),
          name: "Synthetic calculation article",
          baseUnitCode: "piece",
          activate: options.activate ?? !options.bundle,
          master: {
            ...(options.bundle && { articleType: "bundle" }),
            ...(options.taxClassId && { taxClassId: options.taxClassId }),
          },
        },
        "owner",
        options.project,
      ),
    );
  }

  async function manual(articleId: string, net: string, expectedVersion = 0) {
    return success(
      call("POST", `/purchasing/articles/${articleId}/cost-basis/manual`, {
        requestId: randomUUID(),
        expectedVersion,
        currency: "EUR",
        unitCode: "piece",
        effectiveOn: base.on,
        net,
        reason: "Synthetic confirmed comparison basis",
      }),
    );
  }

  const rule = (
    articleId: string,
    value: SalesPriceRuleInput["value"],
  ): SalesPriceRuleInput => ({
    ruleId: randomUUID(),
    expectedVersion: null,
    requestId: randomUUID(),
    archived: false,
    scope: "standard",
    articleId,
    unitCode: "piece",
    currency: "EUR",
    priority: 0,
    listId: null,
    customerId: null,
    groupId: null,
    validFrom: base.on,
    validUntil: null,
    value,
  });

  function fixed(articleId: string, net: string) {
    return success(
      call("POST", "/sales/pricing/rules/publish", {
        ...rule(articleId, {
          kind: "price",
          net,
          campaign: false,
          combinable: true,
          convert: false,
        }),
        scope: "list",
        listId,
      }),
    );
  }

  it("uses the current Sales quote, exact costs, optional tax and conditional gross profit", async () => {
    const { id } = await article();
    await manual(id, "40");
    await fixed(id, "100");
    const customer = await success<{ id: string; partnerId: string }>(
      call("POST", "/sales/customers", {
        partnerName: "Synthetic margin customer",
      }),
    );
    await success(
      call("POST", "/sales/pricing/conditions/publish", {
        ...rule(id, {
          kind: "discount",
          discount: { type: "percent", basisPoints: 1500 },
        }),
        scope: "customer",
        customerId: customer.id,
      }),
    );
    const response = await preview(id, {
      partnerId: customer.partnerId,
      manualTaxBasisPoints: 1900,
      variableCostNet: "5",
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers["cache-control"]).toContain("no-store");
    expect(articleCalculationView.parse(response.json())).toMatchObject({
      sale: {
        net: "85.00",
        gross: "101.15",
        tax: { basisPoints: 1900, source: "manual" },
      },
      cost: { basis: "manual", status: "available", net: "40.000000" },
      metrics: {
        grossProfitNet: "45.00",
        marginPercent: "52.94",
        markupPercent: "112.50",
        contributionNet: "40.00",
      },
    });
    const current = await result(preview(id));
    expect(current.sale.gross).toBeNull();
    expect(current.metrics.contributionNet).toBeNull();
    const target = await result(
      preview(id, {
        strategy: { kind: "targetMargin", basisPoints: 2000 },
        rounding: "99",
      }),
    );
    expect(target.proposal).toMatchObject({
      status: "ready",
      unroundedNet: "50.000000",
      net: "50.99",
      roundingDeltaNet: "0.990000",
    });
    expect(
      (
        await result(
          preview(id, {
            strategy: { kind: "markup", basisPoints: 2000 },
          }),
        )
      ).proposal,
    ).toMatchObject({ status: "ready", net: "48.00" });
    await success(
      call(
        "POST",
        "/sales/pricing/rules/publish",
        rule(id, { kind: "floor", net: "49.95", convert: false }),
      ),
    );
    expect(
      (
        await result(
          preview(id, {
            strategy: { kind: "markup", basisPoints: 2000 },
          }),
        )
      ).proposal,
    ).toMatchObject({ status: "blocked", reason: "PRICE_APPROVAL_REQUIRED" });
    await manual(id, "0", 1);
    expect((await result(preview(id))).metrics).toMatchObject({
      marginPercent: "100.00",
      markupPercent: null,
    });
    expect((await result(preview(id, { currency: "CHF" }))).cost).toMatchObject(
      { status: "unavailable" },
    );
    expect(await preview(id, { unit: "kg" })).toMatchObject({
      statusCode: 422,
    });
    expect(await preview(id, { on: "0000-01-01" })).toMatchObject({
      statusCode: 400,
    });
  });

  it("costs the selected BOM version, handles missing components and keeps the set price", async () => {
    const taxClass = await success<{ id: string }>(
      call("POST", "/inventory/tax-classes", {
        code: "PR04-COST",
        name: "Synthetic test classification",
        pricePreviewTaxBasisPoints: 1900,
      }),
    );
    const a = await article({ taxClassId: taxClass.id });
    const b = await article({ taxClassId: taxClass.id });
    const set = await article({ bundle: true, taxClassId: taxClass.id });
    const path = `/inventory/articles/${set.id}`;
    const draft = await success<{
      versions: { status: string; revision: number }[];
    }>(
      call("PUT", `${path}/bom`, {
        description: null,
        validUntil: null,
        components: [
          { articleId: a.id, quantity: "2", unitCode: "piece", note: null },
          { articleId: b.id, quantity: "1", unitCode: "piece", note: null },
        ],
      }),
    );
    await success(
      call("POST", `${path}/bom/activate`, {
        version: draft.versions.find(({ status }) => status === "draft")!
          .revision,
      }),
    );
    const current = await success<{ version: number }>(call("GET", path));
    await success(
      call("POST", `${path}/lifecycle`, {
        target: "active",
        version: current.version,
      }),
    );
    await fixed(set.id, "75");
    await fixed(a.id, "30");
    await fixed(b.id, "25");
    const today = new Date().toISOString().slice(0, 10);
    await manual(a.id, "12");
    const missing = await result(
      preview(set.id, { on: today, additionalSetCostNet: "5" }),
    );
    expect(missing.cost).toMatchObject({
      status: "unavailable",
      reason: "incomplete_components",
    });
    expect(missing.metrics.grossProfitNet).toBeNull();
    expect(missing.set?.versionId).toBeTruthy();
    await manual(b.id, "16");
    const complete = await result(
      preview(set.id, { on: today, additionalSetCostNet: "5" }),
    );
    expect(complete).toMatchObject({
      sale: { net: "75.00", gross: "89.25", tax: { source: "article_class", basisPoints: 1900 } },
      cost: { status: "available", net: "45.000000" },
      metrics: { grossProfitNet: "30.00" },
      set: {
        versionId: missing.set?.versionId,
        components: [
          { articleId: a.id, quantityPerSet: 2, lineCostNet: "24.000000" },
          { articleId: b.id, quantityPerSet: 1, lineCostNet: "16.000000" },
        ],
      },
    });
    expect(complete.fingerprint).not.toBe(missing.fingerprint);
    const simulation = await result(preview(set.id, {
      on: today, additionalSetCostNet: "5", manualTaxBasisPoints: 700,
    }));
    expect(simulation.sale).toMatchObject({
      net: "75.00", gross: "80.25", tax: { source: "manual", basisPoints: 700 },
    });
    const alternate = await result(
      preview(set.id, {
        on: today,
        additionalSetCostNet: "5",
        strategy: { kind: "componentSales" },
      }),
    );
    expect(alternate).toMatchObject({
      sale: { net: "75.00" },
      proposal: { net: "85.00", status: "ready" },
    });
    expect(
      (await result(preview(set.id, { on: "2001-01-01" }))).cost,
    ).toMatchObject({ status: "unavailable", reason: "no_effective_bom" });
  });

  it("projects only allowed price cells on the native page and preserves the table counts", async () => {
    const { id } = await article();
    await manual(id, "0");
    await fixed(id, "100");
    await success(call("POST", "/sales/pricing/rules/publish", rule(id, {
      kind: "floor", net: "60", convert: false,
    })));
    await success(call("POST", "/sales/pricing/rules/publish", rule(id, {
      kind: "retail", net: "120", convert: false,
    })));
    const supplier = await success<{ id: string }>(
      call("POST", "/purchasing/suppliers", { partnerName: "Synthetic table supplier" }),
    );
    const sources = `/purchasing/suppliers/${supplier.id}/sources`;
    const source = await success<{ id: string; version: number }>(
      call("POST", sources, { articleId: id, supplierSku: "TABLE-EK" }),
    );
    const preferred = await success<{ version: number }>(call("PATCH", `${sources}/${source.id}`, {
      version: source.version, preference: { preferred: true, expectedPreferredId: null },
    }));
    await success(call("POST", `${sources}/${source.id}/prices`, {
      version: preferred.version, unitCode: "piece", net: "40", currency: "EUR", validFrom: base.on,
    }));
    const selectedList = {
      listId: randomUUID(), archived: false, code: "PR06-LIST", name: "Synthetic selected list",
      standard: false, currency: "EUR", validFrom: base.on, validUntil: null,
    };
    await success(call("POST", "/sales/pricing/lists/publish", {
      ...selectedList, requestId: randomUUID(), expectedVersion: null,
    }));
    await success(call("POST", "/sales/pricing/rules/publish", {
      ...rule(id, { kind: "price", net: "85", combinable: false, campaign: false, convert: false }),
      scope: "list",
      listId: selectedList.listId,
    }));
    const { sku } = await success<{ sku: string }>(call("GET", `/inventory/articles/${id}`));
    const native = `/inventory/articles?q=${encodeURIComponent(sku)}&pageSize=1`;
    const prices = `${native}&pricingColumns=${articlePriceColumns.join(",")}&priceOn=${base.on}&priceTaxBasisPoints=1900`;
    type Page = { items: { id: string; prices: unknown }[]; total: number; counts: unknown; pricing: unknown };
    const [normal, expanded] = await Promise.all([
      success<Page>(call("GET", native)),
      success<Page>(call("GET", `${prices}&priceListId=${selectedList.listId}`)),
    ]);
    expect(expanded.items).toHaveLength(1);
    expect(expanded.items[0]?.id).toBe(id);
    expect(expanded.total).toBe(normal.total);
    expect(expanded.counts).toEqual(normal.counts);
    expect(articlePagePricing.parse(expanded.pricing)).toEqual({
      on: base.on, currency: "EUR", listStatus: "available",
    });
    expect(articlePriceCells.parse(expanded.items[0]?.prices)).toMatchObject({
      saleNet: "100.00", saleGross: "119.00", retailNet: "120.00", floorNet: "60.000000",
      priceStatus: "resolved", priceSource: "list", selectedListNet: "85.00",
      purchasePreferredNet: "40.000000", purchaseLastNet: null, purchaseAverageNet: null,
      calculationCostNet: "0.000000", grossProfitNet: "100.00", marginPercent: "100.00",
      contributionNet: null,
    });
    const first = await call("GET", `${native}&pricingColumns=saleGross&priceOn=${base.on}`);
    expect(first.headers["cache-control"]).toContain("no-store");
    expect(first.json().items[0].prices).toEqual({ saleGross: null });

    const rejected = [
      `${prices}&sort=purchasePreferredNet`,
      `${prices}&purchasePreferredNet=40`,
      `${prices}&export=csv`,
    ];
    for (const target of rejected) expect((await call("GET", target)).statusCode).toBe(400);
    expect((await success<Page>(call("GET", `${prices}&priceListId=${randomUUID()}`))).pricing)
      .toMatchObject({ listStatus: "missing" });

    const assignments = [
      { userId: accounts.get("editor")!.id, moduleId: "purchasing", role: "none" },
      { userId: accounts.get("viewer")!.id, moduleId: "sales", role: "none" },
      { userId: accounts.get("viewer")!.id, moduleId: "purchasing", role: "editor" },
      { userId: accounts.get("viewer")!.id, moduleId: "inventory", role: "editor" },
    ];
    await authDb.projectMemberModuleRole.createMany({
      data: assignments.map((entry) => ({ ...entry, projectId, workspaceId })),
    });
    const studio = "/studio/tables/inventory.article.list/active";
    type Studio = { definition: { columns: { id: string }[]; sorts: { id: string }[] } };
    try {
      const sales = await success<Page>(call("GET", prices, undefined, "editor"));
      expect(sales.items[0]?.prices).toMatchObject({ saleNet: "100.00" });
      expect(sales.items[0]?.prices).not.toHaveProperty("purchasePreferredNet");
      expect(sales.items[0]?.prices).not.toHaveProperty("grossProfitNet");
      expect(sales.counts).toEqual(normal.counts);
      const purchase = await success<Page>(call("GET", prices, undefined, "viewer"));
      expect(purchase.items[0]?.prices).toEqual({
        purchasePreferredNet: "40.000000", purchaseLastNet: null, purchaseAverageNet: null,
      });
      expect(purchase.pricing).not.toHaveProperty("listStatus");
      const salesStudio = (await success<Studio>(call("GET", studio, undefined, "editor"))).definition;
      const purchaseStudio = (await success<Studio>(call("GET", studio, undefined, "viewer"))).definition;
      expect(salesStudio.columns.map(({ id }) => id)).not.toContain("purchasePreferredNet");
      expect(purchaseStudio.columns.map(({ id }) => id)).not.toContain("saleNet");
      expect(purchaseStudio.sorts.map(({ id }) => id)).not.toContain("purchasePreferredNet");

      const purchasing = { workspaceId, projectId, moduleId: "purchasing" };
      async function enablePurchasing(enabled: boolean) {
        await scoped(workspaceId, projectId, (tx) => tx.projectModule.update({
          where: { workspaceId_projectId_moduleId: purchasing },
          data: { enabled },
        }));
      }
      await enablePurchasing(false);
      try {
        expect((await success<Page>(call("GET", prices, undefined, "viewer"))).items[0])
          .not.toHaveProperty("prices");
        expect((await success<Studio>(call("GET", studio, undefined, "owner"))).definition.columns.map(({ id }) => id))
          .not.toContain("calculationCostNet");
      } finally {
        await enablePurchasing(true);
      }
    } finally {
      await authDb.projectMemberModuleRole.deleteMany({
        where: { workspaceId, projectId, OR: assignments.map(({ userId, moduleId }) => ({ userId, moduleId })) },
      });
    }
    await success(call("POST", "/sales/pricing/lists/publish", {
      ...selectedList, archived: true, requestId: randomUUID(), expectedVersion: 1,
    }));
    const archived = await success<Page>(call("GET", `${prices}&priceListId=${selectedList.listId}`));
    expect(archived.pricing).toMatchObject({ listStatus: "archived" });
    expect(archived.items[0]?.prices).toMatchObject({ saleNet: "100.00", selectedListNet: null });
    const foreign = await success<Page>(call("GET", prices, undefined, "owner", sibling));
    expect(foreign.items).toEqual([]);
  });

  it("uses the company country and the dated country rate for article prices and gross conversion", async () => {
    await scoped(workspaceId, projectId, (tx) => saveCompanyData(
      tx,
      { workspaceId, projectId, userId: accounts.get("owner")!.id, role: "owner" },
      { version: 0, profile: { ...emptyCompanyProfile, address: { ...emptyCompanyProfile.address, country: "DE" } } },
    ));
    const taxClass = await success<{ id: string; version: number }>(
      call("POST", "/inventory/tax-classes", {
        code: "PR079-COUNTRY-VAT", name: "Synthetic dated rate", pricePreviewTaxBasisPoints: 1750,
      }),
    );
    let version = taxClass.version;
    for (const [countryCode, basisPoints, effectiveFrom] of [
      ["DE", 1600, "2024-01-01"], ["DE", 1900, "2025-01-01"], ["AT", 2000, "2025-01-01"],
    ] as const) {
      const rate = await success<{ version: number }>(call(
        "POST", `/inventory/tax-classes/${taxClass.id}/rates`,
        { version, countryCode, basisPoints, effectiveFrom },
      ));
      version = rate.version;
    }
    const { id } = await article({ taxClassId: taxClass.id });
    await fixed(id, "100");
    const path = `/sales/pricing/articles/${id}`;
    const overview = (params: string) => success(call("GET", `${path}/overview?currency=EUR&${params}`));
    expect(await overview("taxMode=automatic&taxOn=2026-12-20")).toMatchObject({
      configuredTaxBasisPoints: 1750,
      taxBasisPoints: 1900,
      taxPreview: { mode: "automatic", status: "resolved", defaultCountryCode: "DE", countryCode: "DE", on: "2026-12-20" },
      standard: { unitNet: "100.00", unitGross: "119.00" },
    });
    expect(await overview("taxMode=automatic&taxOn=2024-12-31&taxCountryCode=DE")).toMatchObject({
      taxBasisPoints: 1600,
      standard: { unitNet: "100.00", unitGross: "116.00" },
    });
    expect(await overview("taxMode=automatic&taxCountryCode=AT")).toMatchObject({
      taxBasisPoints: 2000,
      standard: { unitNet: "100.00", unitGross: "120.00" },
    });
    expect(await overview("taxMode=automatic&taxCountryCode=CH&manualTaxBasisPoints=1900")).toMatchObject({
      taxBasisPoints: null,
      taxPreview: { status: "missing_rate", countryCode: "CH" },
      standard: { unitNet: "100.00", unitGross: null },
    });
    expect(await overview("taxMode=manual&taxCountryCode=CH&manualTaxBasisPoints=810")).toMatchObject({
      taxBasisPoints: 810,
      taxPreview: { status: "manual", countryCode: "CH" },
      standard: { unitNet: "100.00", unitGross: "108.10" },
    });
    const amount = (country: string) => call("POST", path + "/amount-preview", {
      currency: "EUR", basis: "gross", amount: "120.00",
      taxMode: "automatic", taxCountryCode: country, taxOn: "2026-12-20",
    });
    expect(await success(amount("AT"))).toMatchObject({
      net: "100.000000", gross: "120.00", taxBasisPoints: 2000,
    });
    expect((await amount("CH")).json()).toMatchObject({
      error: { code: "SALES_PRICE_TAX_RATE_REQUIRED" },
    });
    expect((await call("GET", path + "/overview?taxMode=automatic", undefined, "owner", sibling)).statusCode)
      .toBe(404);

    await authDb.project.update({ where: { id: projectId }, data: { timezone: "Europe/Berlin" } });
    const beforeUtcMidnight = new Date();
    beforeUtcMidnight.setUTCHours(23, 30, 0, 0);
    const projectTomorrow = new Date(beforeUtcMidnight.getTime() + 3_600_000).toISOString().slice(0, 10);
    await success(call("POST", `/inventory/tax-classes/${taxClass.id}/rates`, {
      version, countryCode: "DE", basisPoints: 2100, effectiveFrom: projectTomorrow,
    }));
    const ownerScope = { workspaceId, projectId, userId: accounts.get("owner")!.id, role: "owner" as const };
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(beforeUtcMidnight);
      const datedOverview = await scoped(workspaceId, projectId, (tx) =>
        readArticlePriceOverview(tx, ownerScope, id, { currency: "EUR", page: 1, taxMode: "automatic" }),
      );
      expect(datedOverview).toMatchObject({
        on: beforeUtcMidnight.toISOString().slice(0, 10),
        taxBasisPoints: 2100,
        taxPreview: { on: projectTomorrow },
      });
      const datedAmount = await scoped(workspaceId, projectId, (tx) =>
        previewArticlePriceAmount(tx, ownerScope, id, {
          currency: "EUR", basis: "gross", amount: "121.00", taxMode: "automatic",
        }),
      );
      expect(datedAmount).toMatchObject({ net: "100.000000", taxBasisPoints: 2100 });
    } finally {
      vi.useRealTimers();
    }

  });

  it("keeps article sales and purchase projections behind their module roles", async () => {
    const { id } = await article();
    await manual(id, "37.91");
    await fixed(id, "109.13");
    const path = `/sales/pricing/articles/${id}`;
    const listInput = {
      on: base.on,
      unit: base.unit,
      quantity: base.quantity,
      currency: base.currency,
    };
    const assignments = [
      {
        workspaceId,
        projectId,
        userId: accounts.get("editor")!.id,
        moduleId: "purchasing",
        role: "none",
      },
      {
        workspaceId,
        projectId,
        userId: accounts.get("viewer")!.id,
        moduleId: "sales",
        role: "none",
      },
      {
        workspaceId,
        projectId,
        userId: accounts.get("viewer")!.id,
        moduleId: "inventory",
        role: "editor",
      },
    ];
    await authDb.projectMemberModuleRole.createMany({ data: assignments });
    try {
      expect(
        await success(call("GET", `${path}/capabilities`, undefined, "editor")),
      ).toMatchObject({ sales: true, calculation: false });
      const sales = await call("POST", `${path}/lists`, listInput, "editor");
      expect(sales.statusCode, sales.body).toBe(200);
      expect(sales.body).toContain("109.13");
      expect(sales.body).not.toContain("37.91");
      const quickPath = `${path}/quick?currency=EUR`;
      const quick = await call("GET", quickPath, undefined, "editor");
      expect(quick.statusCode, quick.body).toBe(200);
      expect(quick.headers["cache-control"]).toContain("no-store");
      expect(quick.json()).toMatchObject({
        quote: { status: "resolved", unitNet: "109.13" },
        version: 1,
        rule: { articleId: id, version: 1, value: { kind: "price" } },
      });
      expect(quick.body).not.toContain("37.91");
      expect(quick.json().quote).not.toHaveProperty("evidence");
      expect((await call("GET", quickPath, undefined, "viewer")).statusCode).toBe(404);
      expect((await call("GET", quickPath, undefined, "owner", sibling)).statusCode).toBe(404);

      expect(
        await call(
          "GET",
          `/purchasing/articles/${id}/cost-basis`,
          undefined,
          "editor",
        ),
      ).toMatchObject({ statusCode: 404 });

      const inventory = await call(
        "GET",
        `/inventory/articles/${id}`,
        undefined,
        "viewer",
      );
      expect(inventory.statusCode, inventory.body).toBe(200);
      expect(inventory.body).not.toContain("109.13");
      const denied = await call("POST", `${path}/lists`, listInput, "viewer");
      expect(denied.statusCode).toBe(404);
      expect(denied.body).not.toContain("109.13");
    } finally {
      await authDb.projectMemberModuleRole.deleteMany({
        where: {
          workspaceId,
          projectId,
          OR: assignments.map(({ userId, moduleId }) => ({ userId, moduleId })),
        },
      });
    }
  });

  it("requires the separate profitability rights and respects project isolation", async () => {
    const { id } = await article();
    const other = await article({ project: sibling });
    expect(await preview(id, {}, "editor")).toMatchObject({ statusCode: 403 });
    expect(await preview(id, {}, "viewer")).toMatchObject({ statusCode: 403 });
    expect(await preview(other.id)).toMatchObject({ statusCode: 404 });
    await scoped(workspaceId, projectId, async (tx) => {
      await tx.projectModule.update({
        where: {
          workspaceId_projectId_moduleId: {
            workspaceId,
            projectId,
            moduleId: "purchasing",
          },
        },
        data: { enabled: false },
      });
    });
    try {
      expect(await preview(id)).toMatchObject({ statusCode: 404 });
    } finally {
      await scoped(workspaceId, projectId, (tx) =>
        tx.projectModule.update({
          where: {
            workspaceId_projectId_moduleId: {
              workspaceId,
              projectId,
              moduleId: "purchasing",
            },
          },
          data: { enabled: true },
        }),
      );
    }
  });
});
