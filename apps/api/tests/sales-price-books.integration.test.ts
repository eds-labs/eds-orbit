import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import type {
  SalesPriceListInput,
  SalesPriceListRevision,
  SalesPriceRuleInput,
  SalesPriceRuleRevision,
} from "../../../packages/schemas/src/sales-pricing.ts";
import type {
  OrderDraftPricePreviewView,
  SalesOrderDraftInput,
  SalesOrderDraftView,
} from "../../../packages/schemas/src/sales-order-draft.ts";
import type { SalesVariantPolicyInput } from "../../../packages/schemas/src/sales-variant-pricing.ts";
import { makeAuth } from "../src/auth.ts";
import { loadPricingCandidates } from "../src/modules/sales/pricing-store.ts";
import { buildServer } from "../src/server.ts";
import { readPriceCsv, writePriceCsv } from "../src/platform/price-changes/contract.ts";
import * as contributions from "../src/platform/modules/contributions.ts";

const users = ["owner", "editor", "viewer"] as const;
type User = (typeof users)[number];
const validFrom = "2026-01-01";
const validity = { validFrom, validUntil: null, archived: false } as const;

describe.skipIf(
  !process.env.TEST_DATABASE_URL || !process.env.TEST_AUTH_DATABASE_URL,
)("AP03 versioned Sales prices and conditions", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let workspaceId: string;
  let projectId: string;
  let separateProject: string;
  let variantProject: string;
  const accounts = new Map<User, { id: string; cookie: string }>();
  let scenario = 0;
  beforeEach(() => { scenario++; });

  function call(
    method: "GET" | "POST" | "PUT",
    path: string,
    payload?: object,
    user: User = "owner",
    project = projectId,
  ) {
    return app.inject({
      method,
      remoteAddress: `198.18.95.${scenario + 10}`,
      url: `/api/projects/${project}${path}`,
      headers: {
        origin: process.env.APP_ORIGIN!,
        cookie: accounts.get(user)!.cookie,
      },
      ...(payload ? { payload } : {}),
    });
  }

  async function success<T>(response: ReturnType<typeof call>) {
    const result = await response;
    expect(result.statusCode, result.body).toBe(200);
    return result.json<T>();
  }

  async function failure(
    response: ReturnType<typeof call>,
    status: number,
    code?: string,
  ) {
    const result = await response;
    expect(result.statusCode, result.body).toBe(status);
    if (code) expect(result.json()).toMatchObject({ error: { code } });
  }

  beforeAll(async () => {
    for (const [k, v] of Object.entries({
      ORBIT_MODULES: "true",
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
    for (const [i, role] of users.entries()) {
      const payload = {
        email: `ap03-books-${randomUUID()}@example.invalid`,
        password: randomBytes(24).toString("base64url"),
        name: `Synthetic pricing ${role}`,
      };
      const { user } = await makeAuth().api.signUpEmail({ body: payload });
      const response = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        remoteAddress: `198.18.96.${i + 94}`,
        headers: { origin: process.env.APP_ORIGIN! },
        payload: { email: payload.email, password: payload.password },
      });
      expect(response.statusCode).toBe(200);
      const cookies = response.headers["set-cookie"];
      accounts.set(role, {
        id: user.id,
        cookie: (Array.isArray(cookies) ? cookies : [cookies])
          .map((value) => value!.split(";")[0])
          .join("; "),
      });
    }
    workspaceId = (
      await authDb.workspace.create({
        data: {
          name: "Synthetic AP03 pricing",
          members: {
            create: [...accounts].map(([role, { id }]) => ({
              userId: id,
              role,
            })),
          },
        },
      })
    ).id;
    async function project(name: string) {
      const { id } = await authDb.project.create({
        data: {
          workspaceId,
          name,
          members: {
            create: ["editor", "viewer"].map((role) => ({
              userId: accounts.get(role as User)!.id,
              role,
            })),
          },
        },
      });
      await scoped(workspaceId, id, (tx) =>
        tx.projectModule.createMany({
          data: ["inventory", "sales"].map((moduleId) => ({
            moduleId,
            moduleVersion: "1.0.0",
            workspaceId,
            projectId: id,
            enabled: true,
          })),
        }),
      );
      return id;
    }
    projectId = await project("AP03 pricing");
    separateProject = await project("Other pricing scope");
    variantProject = await project("Synthetic PR04 variant prices");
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

  const path = "/sales/pricing";
  const listInput = (
    currency: SalesPriceListInput["currency"],
    standard = true,
  ): SalesPriceListInput => ({
    ...validity,
    currency,
    standard,
    listId: randomUUID(),
    requestId: randomUUID(),
    expectedVersion: null,
    code: `BOOK-${randomUUID().slice(0, 8).toUpperCase()}`,
    name: `Synthetic ${currency} list`,
  });
  function ruleInput(
    articleId: string,
    list: SalesPriceListInput,
    net: string,
  ): SalesPriceRuleInput {
    return {
      ...validity,
      currency: list.currency,
      scope: "list",
      articleId,
      listId: list.listId,
      unitCode: "piece",
      ruleId: randomUUID(),
      requestId: randomUUID(),
      expectedVersion: null,
      customerId: null,
      groupId: null,
      priority: 0,
      value: {
        kind: "price",
        net,
        campaign: false,
        combinable: false,
        convert: false,
      },
    };
  }
  function article(project = projectId) {
    return success<{ id: string }>(
      call(
        "POST",
        "/inventory/articles",
        {
          sku: `AP03-${randomUUID().slice(0, 9).toUpperCase()}`,
          name: "Synthetic price book article",
          baseUnitCode: "piece",
          activate: true,
        },
        "owner",
        project,
      ),
    );
  }
  const actor = () => ({
    workspaceId,
    projectId,
    userId: accounts.get("owner")!.id,
    role: "owner" as const,
  });
  function candidates(
    articleId: string,
    currency: SalesPriceListInput["currency"],
    on: string,
    customerId?: string,
  ) {
    return scoped(workspaceId, projectId, (tx) =>
      loadPricingCandidates(tx, actor(), {
        articleId,
        currency,
        on,
        customerId,
      }),
    );
  }

  it("maintains article prices from the overview with confirmed, project-scoped setup", async () => {
    const { id } = await article(separateProject);
    const articlePath = `${path}/articles/${id}`;
    const params = "?currency=CHF";
    const taxClass = await success<{ id: string }>(call(
      "POST", "/inventory/tax-classes", {
        code: "PR077-VAT",
        name: "Synthetic preview tax class",
        pricePreviewTaxBasisPoints: 1900,
      }, "owner", separateProject,
    ));
    const [groupId, fallbackGroupId] = [randomUUID(), randomUUID()];
    await scoped(workspaceId, separateProject, async (tx) => {
      const currentScope = { workspaceId, projectId: separateProject };
      await tx.projectModule.create({ data: {
        ...currentScope, moduleId: "finance", moduleVersion: "1.0.0", enabled: true,
        settings: { baseCurrency: "CHF", currencies: ["CHF"] }, settingsVersion: 2,
      } });
      await tx.inventoryArticle.updateMany({
        where: { ...currentScope, id },
        data: { taxClassId: taxClass.id },
      });
      await tx.salesCustomerGroup.createMany({
        data: [
          { ...currentScope, id: groupId, code: "ONE", name: "Wholesale" },
          { ...currentScope, id: fallbackGroupId, code: "TWO", name: "Retailers" },
        ],
      });
    });
    const read = (user: User = "owner") => call(
      "GET", `${articlePath}/overview`, undefined, user, separateProject,
    );
    expect(await success(read())).toMatchObject({
      projectCurrency: "CHF", currency: "CHF", unit: "piece", taxBasisPoints: 1900,
      standardListStatus: "missing", standardList: null, standard: { status: "unresolved" },
    });

    const setup = (payload: object, user: User = "owner", project = separateProject) =>
      call("POST", `${articlePath}/standard-list`, payload, user, project);
    const confirmed = { currency: "CHF", confirmed: true };
    await failure(setup({ currency: "CHF", confirmed: false }), 400);
    await failure(setup(confirmed, "editor"), 403);
    await failure(setup(confirmed, "owner", projectId), 404);
    await failure(call("GET", `${articlePath}/overview${params}`, undefined, "viewer", separateProject), 403);
    const sameList = await Promise.all([
      success<{ list: SalesPriceListRevision; created: boolean }>(setup(confirmed)),
      success<{ list: SalesPriceListRevision; created: boolean }>(setup(confirmed)),
    ]);
    const [{ list }] = sameList as [typeof sameList[number], typeof sameList[number]];
    expect(sameList.map((item) => item.created).sort()).toEqual([false, true]);
    expect(sameList[1]?.list.listId).toBe(list.listId);
    expect(list).toMatchObject({ currency: "CHF", standard: true });

    const converted = await success<{ net: string }>(call("POST", `${articlePath}/amount-preview`, {
      currency: "CHF", basis: "gross", amount: "119", manualTaxBasisPoints: 0,
    }, "owner", separateProject));
    expect(converted).toMatchObject({ net: "100.000000", gross: "119.00", taxBasisPoints: 1900 });
    const standard = ruleInput(id, { ...list, requestId: randomUUID(), expectedVersion: null }, converted.net);
    standard.validFrom = list.validFrom;
    await success(call("POST", `${path}/rules/publish`, standard, "owner", separateProject));
    const group = {
      ...standard, scope: "group", ruleId: randomUUID(), requestId: randomUUID(),
      groupId, listId: null, value: { ...standard.value, net: "80" },
    };
    await failure(call("POST", `${path}/conditions/preview`, group, "editor", separateProject), 403);
    await success(call("POST", `${path}/conditions/publish`, group, "owner", separateProject));
    expect(await success(read())).toMatchObject({
      standardListStatus: "active", standardSource: "individual",
      standard: { status: "resolved", unitNet: "100.00", unitGross: "119.00" },
      groups: { total: 2, items: [
        { id: fallbackGroupId, source: "inherited", quote: { unitNet: "100.00" } },
        { id: groupId, source: "individual", quote: { unitNet: "80.00", unitGross: "95.20" } },
      ] },
    });
    expect(await success(read("editor"))).toMatchObject({ groups: { total: 0, items: [] }, discountGroups: [] });

    const derived = { ...listInput("CHF", false), validFrom: list.validFrom };
    await success(call("POST", `${path}/lists/publish`, derived, "owner", separateProject));
    const discount = await success<{ draftId: string; version: number }>(call("POST", `${path}/drafts`, {
      draftId: randomUUID(), requestId: randomUUID(), expectedVersion: null, archived: false,
      reason: "Synthetic group list discount",
      value: {
        kind: "derivation", listId: derived.listId, referenceListId: list.listId,
        validFrom: list.validFrom, validUntil: null, adjustment: { type: "percent", basisPoints: -3000 },
      },
    }, "owner", separateProject));
    const publication = {
      expectedVersion: null, reason: "Publish synthetic group list discount",
      entries: [{ draftId: discount.draftId, expectedDraftVersion: discount.version, active: true }],
    };
    const { fingerprint } = await success<{ fingerprint: string }>(
      call("POST", `${path}/publications/preview`, publication, "owner", separateProject),
    );
    await success(call("POST", `${path}/publications`, {
      ...publication, fingerprint, requestId: randomUUID(),
    }, "owner", separateProject));
    await success(call("POST", `${path}/conditions/publish`, {
      ...standard, scope: "group", ruleId: randomUUID(), requestId: randomUUID(),
      groupId: fallbackGroupId, listId: derived.listId, articleId: null, unitCode: null,
      value: { kind: "assignment", exclusive: true },
    }, "owner", separateProject));
    expect(await success(read())).toMatchObject({
      standard: { unitNet: "100.00", unitGross: "119.00" },
      groups: { items: [
        { id: fallbackGroupId, source: "calculated", quote: { unitNet: "70.00", unitGross: "83.30" } },
        { id: groupId, source: "individual", quote: { unitNet: "80.00", unitGross: "95.20" } },
      ] },
    });
    const buyer = await success<{ partnerId: string }>(call("POST", "/sales/customers", {
      partnerName: "Synthetic group-list pricing buyer", groupId: fallbackGroupId,
    }, "owner", separateProject));
    expect(await success(call("POST", `${path}/quote`, {
      articleId: id, partnerId: buyer.partnerId, on: list.validFrom, currency: "CHF", quantity: "1",
      manualTaxBasisPoints: 1900,
    }, "owner", separateProject))).toMatchObject({
      status: "resolved", unitNet: "70.00", unitGross: "83.30",
    });
    await success(call("POST", `${path}/lists/publish`, {
      ...listInput("CHF"), listId: list.listId, validFrom: list.validFrom,
      code: list.code, name: list.name, expectedVersion: list.version, archived: true,
    }, "owner", separateProject));
    expect(await success(read())).toMatchObject({ standardListStatus: "inactive" });
    await failure(setup(confirmed), 409, "SALES_STANDARD_PRICE_LIST_INACTIVE");
    expect(await success(setup({ ...confirmed, mode: "reactivate" }))).toMatchObject({
      created: false, list: { listId: list.listId, version: 3, archived: false },
    });
    expect(await success(read())).toMatchObject({
      standardListStatus: "active", standard: { unitNet: "100.00" },
    });

    const scheduledDate = new Date();
    scheduledDate.setUTCDate(scheduledDate.getUTCDate() + 1);
    const scheduled = { ...listInput("USD"), validFrom: scheduledDate.toISOString().slice(0, 10) };
    await success(call("POST", `${path}/lists/publish`, scheduled, "owner", separateProject));
    expect(await success(call("GET", `${articlePath}/overview?currency=USD`, undefined, "owner", separateProject)))
      .toMatchObject({ standardListStatus: "scheduled" });
    await failure(setup({ ...confirmed, currency: "USD" }), 409, "SALES_STANDARD_PRICE_LIST_SCHEDULED");
  });

  it("pages only additional article price lists while retaining the native standard", async () => {
    const { id } = await article(separateProject);
    const standard = { ...listInput("GBP"), code: "PR078-00" };
    const additional = Array.from({ length: 21 }, (_, index) => ({
      ...listInput("GBP", false),
      code: `PR078-${String(index + 1).padStart(2, "0")}`,
    }));
    for (const list of [standard, ...additional]) {
      await success(call("POST", `${path}/lists/publish`, list, "owner", separateProject));
    }
    await success(call("POST", `${path}/rules/publish`, ruleInput(id, standard, "100"), "owner", separateProject));
    await success(call("POST", `${path}/rules/publish`, ruleInput(id, additional[0]!, "80"), "owner", separateProject));

    type OverviewLists = {
      lists: { items: { list: SalesPriceListRevision }[]; page: number; total: number };
    };
    const read = (page: number) => success<OverviewLists>(
      call("GET", `${path}/articles/${id}/overview?currency=GBP&page=${page}`, undefined, "owner", separateProject),
    );
    const first = await read(1);
    expect(first).toMatchObject({
      standardList: { listId: standard.listId, name: standard.name, standard: true },
      standard: { status: "resolved", unitNet: "100.00" },
      lists: { page: 1, total: 21, items: expect.arrayContaining([{
        list: expect.objectContaining({ listId: additional[0]!.listId, name: standard.name, standard: false }),
        quote: expect.objectContaining({ status: "resolved", unitNet: "80.00" }),
        source: "individual",
      }]) },
    });
    expect(first.lists.items.map(({ list }) => list.listId)).toEqual(additional.slice(0, 20).map(({ listId }) => listId));
    const second = await read(2);
    expect(second.lists).toMatchObject({ page: 2, total: 21 });
    expect(second.lists.items.map(({ list }) => list.listId)).toEqual([additional[20]!.listId]);

    const central = await success<{ items: SalesPriceListRevision[]; total: number }>(
      call("GET", `${path}/lists?currency=GBP&pageSize=50`, undefined, "owner", separateProject),
    );
    expect(central.total).toBe(22);
    expect(central.items.find(({ listId }) => listId === standard.listId)?.standard).toBe(true);
  });

  it("filters authorized Sales subjects and statuses before paging", async () => {
    const list = listInput("EUR", false);
    await success(call("POST", `${path}/lists/publish`, list));
    const { id } = await article();
    const { id: other } = await article();
    const first = ruleInput(id, list, "40");
    const second = ruleInput(other, list, "60");
    await success(call("POST", `${path}/rules/publish`, first));
    await success(call("POST", `${path}/rules/publish`, second));
    const future = {
      ...first,
      validFrom: "2026-03-01",
      expectedVersion: 1,
      requestId: randomUUID(),
    };
    await success(call("POST", `${path}/rules/publish`, future));

    const categoryId = randomUUID();
    await scoped(workspaceId, projectId, async (tx) => {
      const tenant = { projectId, workspaceId };
      await tx.inventoryCategory.create({
        data: {
          ...tenant,
          id: categoryId,
          name: "Synthetic category for pricing filter",
        },
      });
      const child = await tx.inventoryCategory.create({
        data: {
          ...tenant,
          id: randomUUID(),
          parentId: categoryId,
          name: "Synthetic subcategory",
        },
      });
      await tx.inventoryArticleCategory.create({
        data: { ...tenant, articleId: id, categoryId: child.id },
      });
    });

    const currentQuery = `listId=${list.listId}&on=2026-02-01&status=current&categoryId=${categoryId}&pageSize=1`;
    const current = await success<{
      items: SalesPriceRuleRevision[];
      total: number;
    }>(call("GET", `${path}/rules?${currentQuery}`, undefined, "editor"));
    expect(current).toMatchObject({
      total: 1,
      items: [{ ruleId: first.ruleId, version: 1 }],
    });
    const futureRules = await success<{
      items: SalesPriceRuleRevision[];
      total: number;
    }>(
      call(
        "GET",
        `${path}/rules?${currentQuery.replace("status=current", "status=future")}`,
      ),
    );
    expect(futureRules).toMatchObject({
      total: 1,
      items: [{ ruleId: first.ruleId, version: 2 }],
    });
    expect(
      await success(
        call(
          "GET",
          `${path}/rules?${currentQuery}`,
          undefined,
          "owner",
          separateProject,
        ),
      ),
    ).toMatchObject({ total: 0, items: [] });
    expect(
      await success(call("GET", `${path}/rules?${currentQuery}&q=unknown-sku`)),
    ).toMatchObject({ total: 0, items: [] });
    expect(
      await success(call("GET", `${path}/rules?${currentQuery}&unitCode=box`)),
    ).toMatchObject({ total: 0, items: [] });
    await failure(
      call(
        "GET",
        `${path}/rules?${currentQuery}&discountGroupId=${randomUUID()}`,
        undefined,
        "editor",
      ),
      403,
    );
    await failure(
      call("GET", `${path}/rules?${currentQuery}&channelId=${randomUUID()}`),
      404,
      "SALES_PRICE_CHANNEL_UNAVAILABLE",
    );
    await failure(
      call(
        "GET",
        `${path}/rules?${currentQuery}&recordedFrom=2026-03-05&recordedUntil=2026-03-04`,
      ),
      422,
    );
  });

  it("preserves separate currencies, price precision, replay and archived history", async () => {
    const eur = listInput("EUR");
    const usd = listInput("USD");
    const { id } = await article();
    await success(call("POST", `${path}/lists/preview`, eur, "editor"));
    await failure(call("POST", `${path}/lists/publish`, eur, "editor"), 403);
    await success(call("POST", `${path}/lists/publish`, eur));
    await success(call("POST", `${path}/lists/publish`, usd));
    await failure(
      call("POST", `${path}/lists/publish`, listInput("EUR")),
      409,
      "SALES_PRICE_LIST_CONFLICT",
    );

    const rule = ruleInput(id, eur, "1.005001");
    const initial = await success<SalesPriceRuleRevision>(
      call("POST", `${path}/rules/publish`, rule),
    );
    expect(initial).toMatchObject({
      value: { net: "1.005001" },
      unit: { baseUnit: "piece", numerator: "1", denominator: "1" },
    });
    expect(await success(call("POST", `${path}/rules/publish`, rule))).toEqual(
      initial,
    );
    await failure(
      call("POST", `${path}/rules/publish`, { ...rule, priority: 1 }),
      409,
      "RETRY_CONFLICT",
    );
    await success(
      call("POST", `${path}/rules/publish`, ruleInput(id, usd, "20")),
    );

    const amendment = {
      ...rule,
      expectedVersion: 1,
      requestId: randomUUID(),
      validFrom: "2026-02-01",
      validUntil: "2026-02-05",
      value: { ...rule.value, net: "2.00" },
    };
    const race = await Promise.all([
      call("POST", `${path}/rules/publish`, amendment),
      call("POST", `${path}/rules/publish`, {
        ...amendment,
        requestId: randomUUID(),
      }),
    ]);
    expect(race.map((response) => response.statusCode).sort()).toEqual([
      200, 409,
    ]);
    const book = await success<{ items: SalesPriceListRevision[] }>(
      call("GET", `${path}/lists?currency=USD&pageSize=1`),
    );
    expect(book.items.map(({ code }) => code)).toEqual([usd.code]);
    const history = await success<{ items: SalesPriceRuleRevision[] }>(
      call("GET", `${path}/rules/${rule.ruleId}/history`),
    );
    expect(history.items.map(({ version }) => version)).toEqual([2, 1]);
    expect((await candidates(id, "EUR", "2026-01-31")).rules).toMatchObject([
      { id: initial.id },
    ]);
    expect((await candidates(id, "EUR", "2026-02-01")).rules).toMatchObject([
      { version: 2 },
    ]);
    expect((await candidates(id, "EUR", "2026-02-05")).rules).toMatchObject([
      { version: 2 },
    ]);
    expect((await candidates(id, "EUR", "2026-02-06")).rules).toEqual([]);
    expect((await candidates(id, "USD", "2026-02-06")).rules).toHaveLength(1);
    expect((await candidates(id, "CHF", "2026-02-06")).rules).toEqual([]);

    await success(
      call("POST", `${path}/lists/publish`, {
        ...usd,
        requestId: randomUUID(),
        expectedVersion: 1,
        archived: true,
        validFrom: "2026-03-01",
      }),
    );
    expect((await candidates(id, "USD", "2026-03-01")).lists).toEqual([]);
    await failure(
      call("POST", `${path}/rules/publish`, {
        ...ruleInput(id, usd, "22"),
        validFrom: "2026-03-01",
      }),
      404,
    );
  });

  it("separates confidential conditions, customer membership, and foreign scope", async () => {
    const list = listInput("EUR", false);
    await success(call("POST", `${path}/lists/publish`, list));
    const { id } = await article();
    const { id: groupId } = await success<{ id: string }>(
      call("POST", "/sales/customer-groups", {
        code: "AP03-GROUP",
        name: "Synthetic group",
      }),
    );
    const { id: customerId, partnerId } = await success<{
      id: string;
      partnerId: string;
    }>(
      call("POST", "/sales/customers", {
        partnerName: "Synthetic pricing customer",
        groupId,
      }),
    );
    const assignment = {
      ...ruleInput(id, list, "100"),
      scope: "customer",
      customerId,
      articleId: null,
      unitCode: null,
      value: { kind: "assignment", exclusive: true },
    };
    const negotiated = {
      ...ruleInput(id, list, "80"),
      scope: "customer",
      customerId,
      listId: null,
    };
    const group = {
      ...ruleInput(id, list, "90"),
      scope: "group",
      groupId,
      listId: null,
    };
    await success(call("POST", `${path}/conditions/publish`, assignment));
    await success(call("POST", `${path}/conditions/publish`, negotiated));
    await success(call("POST", `${path}/conditions/publish`, group));

    const assignmentsPath =
      `${path}/conditions?kind=assignment&customerId=${customerId}`;
    expect(await success(call("GET", assignmentsPath))).toMatchObject({
      total: 1,
      items: [{
        ruleId: assignment.ruleId,
        list: { code: list.code, name: list.name, archived: false },
      }],
    });
    await failure(call("GET", assignmentsPath, undefined, "editor"), 403);
    expect(
      await success(call("GET", assignmentsPath, undefined, "owner", separateProject)),
    ).toMatchObject({ total: 0, items: [] });

    const scopedPrice = await candidates(id, "EUR", "2026-02-01", customerId);
    expect(scopedPrice.customer).toMatchObject({ id: customerId, groupId });
    expect(scopedPrice.rules.map((rule) => rule.ruleId)).toEqual(
      expect.arrayContaining([
        assignment.ruleId,
        negotiated.ruleId,
        group.ruleId,
      ]),
    );
    expect((await candidates(id, "EUR", "2026-02-01")).rules).toEqual([]);
    const preview = await success<Record<string, unknown>>(
      call(
        "POST",
        `${path}/quote`,
        {
          articleId: id,
          partnerId,
          quantity: "1",
          currency: "EUR",
          on: "2026-02-01",
        },
        "editor",
      ),
    );
    expect(preview).toMatchObject({
      status: "resolved",
      unitNet: "80.00",
      unitGross: null,
    });
    expect(JSON.stringify(preview)).not.toContain(negotiated.ruleId);
    expect(JSON.stringify(preview)).not.toContain(customerId);
    const batch = await success<{ items: Record<string, unknown>[] }>(
      call(
        "POST",
        `${path}/quote/batch`,
        {
          items: [
            { articleId: id, quantity: "1", currency: "EUR", on: "2026-02-01" },
            {
              articleId: id,
              partnerId,
              quantity: "1",
              currency: "EUR",
              on: "2026-02-01",
            },
          ],
        },
        "editor",
      ),
    );
    expect(batch.items).toMatchObject([
      { status: "unresolved" },
      { status: "resolved", unitNet: "80.00" },
    ]);
    const groupOnly = await success<{ partnerId: string }>(
      call("POST", "/sales/customers", {
        partnerName: "Synthetic group-only pricing customer",
        groupId,
      }),
    );
    const grouped = await success<Record<string, unknown>>(
      call("POST", `${path}/quote`, {
        articleId: id,
        partnerId: groupOnly.partnerId,
        quantity: "1",
        currency: "EUR",
        on: "2026-02-01",
      }),
    );
    expect(grouped).toMatchObject({ status: "resolved", unitNet: "90.00" });

    const listOnly = await success<{ id: string; partnerId: string }>(
      call("POST", "/sales/customers", {
        partnerName: "Synthetic exclusive-list customer",
        groupId,
      }),
    );
    await success(
      call("POST", `${path}/conditions/publish`, {
        ...assignment,
        customerId: listOnly.id,
        ruleId: randomUUID(),
        requestId: randomUUID(),
      }),
    );
    const assignedQuote = {
      articleId: id,
      partnerId: listOnly.partnerId,
      quantity: "1",
      currency: "EUR",
      on: "2026-02-01",
    };
    expect(
      await success(call("POST", `${path}/quote`, assignedQuote)),
    ).toMatchObject({
      status: "unresolved",
      reason: "EXCLUSIVE_PRICE_LIST_NO_MATCH",
    });
    await success(
      call("POST", `${path}/rules/publish`, ruleInput(id, list, "85")),
    );
    expect(
      await success(call("POST", `${path}/quote`, assignedQuote)),
    ).toMatchObject({
      status: "resolved",
      unitNet: "85.00",
    });
    await failure(call("GET", `${path}/conditions`, undefined, "editor"), 403);
    await failure(
      call(
        "GET",
        `${path}/rules/${negotiated.ruleId}/history`,
        undefined,
        "editor",
      ),
      404,
    );
    await failure(call("GET", `${path}/rules`, undefined, "viewer"), 403);
    const preferenceRoute = `${path}/rules/list-preference`;
    const preference = {
      columns: [{ id: "amount", visible: true, width: 120 }],
      sort: { id: "amount", direction: "desc" },
    };
    expect(await success(call("PUT", preferenceRoute, { preference }))).toEqual(
      { preference },
    );
    expect(await success(call("GET", preferenceRoute))).toEqual({ preference });
    expect(
      await success(call("GET", preferenceRoute, undefined, "editor")),
    ).toEqual({ preference: null });
    expect(
      await success(call("GET", `${path}/conditions/list-preference`)),
    ).toEqual({ preference: null });

    const foreign = await article(separateProject);
    await failure(
      call("POST", `${path}/rules/publish`, ruleInput(foreign.id, list, "10")),
      404,
    );
    await failure(
      call(
        "GET",
        `${path}/lists/${list.listId}/history`,
        undefined,
        "owner",
        separateProject,
      ),
      404,
    );
  });

  it("quotes concrete AP01 variants, keeps retail prices separate and applies campaigns and discounts within scope", async () => {
    const taxonomy = await success<{ id: string }>(
      call("POST", "/inventory/attribute-groups", {
        code: "AP03_PRICE",
        name: "Synthetic variant price attributes",
      }),
    );
    const axis = await success<{ id: string }>(
      call("POST", "/inventory/attributes", {
        code: "AP03_PRICE_AXIS",
        name: "Synthetic variant axis",
        groupId: taxonomy.id,
        kind: "single",
        variantAxis: true,
      }),
    );
    const options = [];
    for (const code of ["A", "B", "C"])
      options.push(
        await success<{ id: string }>(
          call("POST", `/inventory/attributes/${axis.id}/options`, {
            code,
            name: code,
          }),
        ),
      );
    const { group } = await success<{ group: { id: string; version: number } }>(
      call("POST", "/inventory/variant-groups", {
        code: "AP03_PRICE_VARIANTS",
        name: "Synthetic variants",
        baseUnitCode: "piece",
        axisIds: [axis.id],
      }),
    );
    const { variants } = await success<{
      variants: { articleId: string; sku: string }[];
    }>(
      call("POST", `/inventory/variant-groups/${group.id}/apply`, {
        version: group.version,
        activate: true,
        variants: options.map(({ id }, index) => ({
          sku: `AP03-CONCRETE-${index}`,
          optionIds: [id],
        })),
      }),
    );
    const a = variants.find(({ sku }) => sku.endsWith("-0"))!.articleId;
    const b = variants.find(({ sku }) => sku.endsWith("-1"))!.articleId;
    const c = variants.find(({ sku }) => sku.endsWith("-2"))!.articleId;
    const list = listInput("CHF");
    await success(call("POST", `${path}/lists/publish`, list));
    await success(
      call("POST", `${path}/rules/publish`, ruleInput(a, list, "100")),
    );
    const bPrice = ruleInput(b, list, "120");
    await success(
      call("POST", `${path}/rules/publish`, {
        ...bPrice,
        value: {
          ...bPrice.value,
          combinable: true,
          tiers: [{ minimum: "100", net: "110" }],
          quantityDiscounts: [{ minimum: "10", basisPoints: 500 }],
        },
      }),
    );
    await success(
      call("POST", `${path}/rules/publish`, {
        ...ruleInput(c, list, "130"),
        listId: null,
        scope: "standard",
        value: { kind: "retail", net: "130", convert: false },
      }),
    );
    const campaign = ruleInput(a, list, "75");
    await success(
      call("POST", `${path}/rules/publish`, {
        ...campaign,
        validFrom: "2026-03-01",
        validUntil: "2026-03-05",
        value: { ...campaign.value, campaign: true },
      }),
    );
    const customer = await success<{ id: string; partnerId: string }>(
      call("POST", "/sales/customers", {
        partnerName: "Synthetic variant contract customer",
      }),
    );
    await success(
      call("POST", `${path}/conditions/publish`, {
        ...ruleInput(a, list, "80"),
        listId: null,
        scope: "customer",
        customerId: customer.id,
      }),
    );
    await success(
      call("POST", `${path}/conditions/publish`, {
        ...ruleInput(b, list, "100"),
        listId: null,
        scope: "customer",
        customerId: customer.id,
        value: {
          kind: "discount",
          discount: { type: "percent", basisPoints: 1000 },
        },
      }),
    );
    const quote = (
      articleId: string,
      on: string,
      quantity = "1",
      partnerId?: string,
    ) => ({ articleId, on, quantity, partnerId, currency: "CHF" });
    const cases = [
      quote(a, "2026-02-28"),
      quote(a, "2026-03-01"),
      quote(a, "2026-03-05"),
      quote(a, "2026-03-06"),
      quote(a, "2026-03-03", "1", customer.partnerId),
      quote(b, "2026-03-03", "9"),
      quote(b, "2026-03-03", "10"),
      quote(b, "2026-03-03", "100"),
      quote(b, "2026-03-03", "10", customer.partnerId),
      quote(c, "2026-03-03"),
    ];
    const result = await success<{
      items: { status: string; unitNet?: string }[];
    }>(call("POST", `${path}/quote/batch`, { items: cases }));
    expect(
      result.items.map(({ status, unitNet }) => unitNet ?? status),
    ).toEqual([
      "100.00",
      "75.00",
      "75.00",
      "100.00",
      "80.00",
      "120.00",
      "114.00",
      "104.50",
      "108.00",
      "unresolved",
    ]);

    const alternative = listInput("CHF", false);
    await success(call("POST", `${path}/lists/publish`, alternative));
    for (const assigned of [list, alternative])
      await success(
        call("POST", `${path}/conditions/publish`, {
          ...ruleInput(a, assigned, "100"),
          scope: "customer",
          customerId: customer.id,
          articleId: null,
          unitCode: null,
          value: { kind: "assignment", exclusive: true },
        }),
      );
    expect(
      await success(
        call(
          "POST",
          `${path}/quote`,
          quote(a, "2026-03-04", "1", customer.partnerId),
        ),
      ),
    ).toMatchObject({ status: "resolved", unitNet: "80.00" });
    expect(
      await success(
        call(
          "POST",
          `${path}/quote`,
          quote(b, "2026-03-04", "1", customer.partnerId),
        ),
      ),
    ).toMatchObject({ status: "conflict", reason: "CUSTOMER_LIST_CONFLICT" });
  });

  it("inherits native group prices per list, overrides and restores them while pinning historical draft values", async () => {
    const send = <T>(route: string, value: object) =>
      success<T>(call("POST", route, value, "owner", variantProject));
    const taxonomy = await send<{ id: string }>("/inventory/attribute-groups", {
      code: "PR04_PRICE", name: "Synthetic inherited price attributes",
    });
    const axis = await send<{ id: string }>("/inventory/attributes", {
      code: "PR04_AXIS", name: "Synthetic PR04 price axis",
      groupId: taxonomy.id, kind: "single", variantAxis: true,
    });
    const options = [];
    for (const code of ["A", "B"])
      options.push(await send<{ id: string }>(`/inventory/attributes/${axis.id}/options`, { code, name: code }));
    const { group } = await send<{ group: { id: string; version: number } }>("/inventory/variant-groups", {
      code: "PR04_PRICE_VARIANTS", name: "Synthetic inherited variants",
      baseUnitCode: "piece", axisIds: [axis.id],
    });
    const { variants } = await send<{ variants: { articleId: string; sku: string }[] }>(
      `/inventory/variant-groups/${group.id}/apply`, {
        version: group.version, activate: true,
        variants: options.map(({ id }, index) => ({ sku: `PR04-CONCRETE-${index}`, optionIds: [id] })),
      },
    );
    const a = variants.find(({ sku }) => sku.endsWith("-0"))!.articleId;
    const b = variants.find(({ sku }) => sku.endsWith("-1"))!.articleId;
    const list = listInput("EUR");
    await send(`${path}/lists/publish`, list);
    const parentRule = { ...ruleInput(a, list, "100"), articleId: null, variantGroupId: group.id };
    await send(`${path}/rules/publish`, parentRule);
    await send(`${path}/rules/publish`, {
      ...ruleInput(a, list, "125"), scope: "standard", listId: null,
      articleId: null, variantGroupId: group.id,
      value: { kind: "retail", net: "125", convert: false },
    });
    await send(`${path}/rules/publish`, ruleInput(b, list, "95"));
    const policyPath = `${path}/articles/${a}/variant-policy`;
    const policyInput: SalesVariantPolicyInput = {
      listId: list.listId, currency: list.currency, kind: "price", mode: "inherit",
      expectedVersion: null, requestId: randomUUID(), validFrom: "2026-01-01",
      reason: "Synthetic inheritance selection",
    };
    const quote = (articleId = a, on = "2026-06-01", user: User = "owner") =>
      success<Record<string, unknown>>(call("POST", `${path}/quote`, {
        articleId, on, quantity: "1", currency: list.currency,
      }, user, variantProject));
    expect(await quote()).toMatchObject({ status: "unresolved", reason: "PRICE_NOT_CONFIGURED" });
    await failure(call("POST", policyPath, policyInput, "editor", variantProject), 403);
    await failure(call("POST", policyPath, policyInput, "owner", separateProject), 404);
    await failure(call("POST", `${path}/rules/publish`, { ...parentRule, requestId: randomUUID() }, "owner", separateProject), 404);
    const inherit = await send<{ id: string; version: number }>(policyPath, policyInput);
    expect(await send(policyPath, policyInput)).toEqual(inherit);
    await failure(call("POST", policyPath, { ...policyInput, requestId: randomUUID() }, "owner", variantProject), 409, "VERSION_CONFLICT");
    await send(policyPath, { ...policyInput, requestId: randomUUID(), kind: "retail", listId: null });
    const initial = await quote();
    expect(initial).toMatchObject({
      status: "resolved", unitNet: "100.00", retailNet: { net: "125.00" },
      evidence: { variant: { groupId: group.id, decisions: expect.arrayContaining([
        expect.objectContaining({ id: inherit.id, version: 1, mode: "inherit" }),
      ]) } },
    });
    expect(await quote(a, "2026-06-01", "editor")).not.toHaveProperty("evidence");
    expect(await quote(b)).toMatchObject({ unitNet: "95.00" });

    const customer = await send<{ id: string }>("/sales/customers", { partnerName: "Synthetic inherited price buyer" });
    const drafts = "/finance/sales/order-drafts";
    const line = {
      id: randomUUID(), articleId: a, unit: "piece", unitCode: "piece", quantity: "2",
      description: "Synthetic variant price snapshot", taxBasisPoints: 1900, unitNet: "100.00",
    };
    const draft: SalesOrderDraftInput = {
      id: randomUUID(), customerId: customer.id, currency: "EUR", lines: [line],
      address: { street: "Synthetic Street", countryCode: "DE", postalCode: "10115", city: "Berlin" },
    };
    const preview = await send<OrderDraftPricePreviewView>(`${drafts}/price-preview`, {
      customerId: customer.id, currency: "EUR", lines: [{
        id: line.id, articleId: a, unitCode: "piece", quantity: "2", taxBasisPoints: 1900,
      }],
    });
    const priced = preview.lines[0]!;
    if (priced.status !== "resolved") throw new Error("Expected inherited native draft price");
    const saved = await send<SalesOrderDraftView>(drafts, {
      ...draft, lines: [{ ...line, pricing: { fingerprint: priced.fingerprint } }],
    });

    await failure(call("POST", policyPath, {
      ...policyInput, requestId: randomUUID(), currency: "GBP",
    }, "owner", variantProject), 422, "SALES_PRICE_CURRENCY_MISMATCH");
    async function change(mode: SalesVariantPolicyInput["mode"], expectedVersion: number) {
      return send(policyPath, { ...policyInput, mode, expectedVersion, requestId: randomUUID() });
    }
    await change("override", 1);
    expect(await quote()).toMatchObject({
      status: "unresolved", reason: "SALES_VARIANT_PRICE_OVERRIDE_MISSING",
    });
    await send(`${path}/rules/publish`, ruleInput(a, list, "80"));
    expect(await quote()).toMatchObject({ unitNet: "80.00" });
    await change("reset", 2);
    expect(await quote()).toMatchObject({ unitNet: "100.00" });
    if (parentRule.value.kind !== "price") throw new Error("Expected parent price fixture");
    await send(`${path}/rules/publish`, {
      ...parentRule, requestId: randomUUID(), expectedVersion: 1,
      validFrom: "2026-08-01", value: { ...parentRule.value, net: "110" },
    });
    expect(await quote()).toMatchObject({ unitNet: "100.00" });
    const updated = await quote(a, "2026-08-01");
    expect(updated).toMatchObject({ unitNet: "110.00" });
    expect(updated.fingerprint).not.toEqual(initial.fingerprint);
    const historic = await success<SalesOrderDraftView>(call("GET", `${drafts}/${saved.id}`, undefined, "owner", variantProject));
    expect(historic.lines[0]).toMatchObject({ unitNet: "100.00", appliedPrice: { fingerprint: priced.fingerprint } });
    await change("exclude", 3);
    expect(await quote()).toMatchObject({ status: "unresolved", reason: "SALES_VARIANT_PRICE_EXCLUDED" });
    expect(await quote(b)).toMatchObject({ unitNet: "95.00" });
    const variantDetailPath = `/inventory/articles/${a}`;
    const detail = await success<{ version: number }>(call("GET", variantDetailPath, undefined, "owner", variantProject));
    await send(`${variantDetailPath}/lifecycle`, { target: "archived", version: detail.version });
    expect(await quote()).toMatchObject({ status: "not_available" });

    expect(await success(call("GET", `${policyPath}?kind=price&currency=EUR&listId=${list.listId}`, undefined, "owner", variantProject))).toMatchObject({
      effective: { mode: "exclude", version: 4 },
      recent: [{ mode: "exclude" }, { mode: "inherit" }, { mode: "override" }, { mode: "inherit" }],
    });
  }, 45_000);

  it("applies only a verified Commerce channel within the applicable Sales scope and keeps v1 readers neutral", async () => {
    const channelId = randomUUID();
    const otherChannel = randomUUID();
    const scopedChannels = vi.spyOn(contributions, "registeredCommerceSalesChannels")
      .mockReturnValue(async (_tx, scope, ids) => new Set(
        scope.workspaceId === workspaceId && scope.projectId === projectId
          ? ids.filter((id) => id === channelId || id === otherChannel) : [],
      ));
    try {
      const gbp = listInput("GBP");
      const item = await article();
      await success(call("POST", `${path}/lists/publish`, gbp));
      const neutral = ruleInput(item.id, gbp, "80");
      const online = ruleInput(item.id, gbp, "78");
      if (online.value.kind !== "price") throw new Error("Expected price fixture");
      const bound = await success<SalesPriceRuleRevision>(call("POST", `${path}/rules/publish`, {
        ...online,
        value: { ...online.value, channelId },
      }));
      expect(bound).toMatchObject({ archived: false, value: { channelId } });
      await success(call("POST", `${path}/rules/publish`, neutral));
      const base = { articleId: item.id, currency: "GBP", on: "2026-07-01", quantity: "1", unit: "piece" };
      expect(await success(call("POST", `${path}/quote`, base))).toMatchObject({ unitNet: "80.00", unitGross: null });
      expect(await success(call("POST", `${path}/quote`, { ...base, channelId: otherChannel }))).toMatchObject({ unitNet: "80.00" });
      expect(await success(call("POST", `${path}/quote`, { ...base, channelId }))).toMatchObject({
        unitNet: "78.00", evidence: { policy: "orbit-sales-pricing-v2", channelId },
      });
      const editorQuote = await success(call("POST", `${path}/quote`, {
        ...base, channelId, manualTaxBasisPoints: 1900,
      }, "editor"));
      expect(editorQuote).toMatchObject({ unitNet: "78.00", unitGross: "92.82" });
      expect(editorQuote).not.toHaveProperty("evidence");
      await failure(call("POST", `${path}/quote`, { ...base, channelId: randomUUID() }), 404, "SALES_PRICE_CHANNEL_UNAVAILABLE");
      await failure(call("POST", `${path}/quote`, { ...base, channelId }, "owner", separateProject), 404, "SALES_PRICE_CHANNEL_UNAVAILABLE");
      await failure(call("POST", `${path}/quote`, { ...base, partnerId: randomUUID() }), 404, "NOT_FOUND");
      const persisted = await scoped(workspaceId, projectId, (tx) => tx.salesPriceRuleRevision.findFirstOrThrow({ where: { id: bound.id } }));
      expect(persisted.archived).toBe(true);
      expect(persisted.details).not.toHaveProperty("channelId");
      scopedChannels.mockReturnValue(undefined);
      await failure(call("POST", `${path}/quote`, { ...base, channelId }), 404, "SALES_PRICE_CHANNEL_UNAVAILABLE");
    } finally {
      scopedChannels.mockRestore();
    }
  });

  it("validates bulk changes atomically and replays exactly", async () => {
    const list = listInput("USDC");
    await success(call("POST", `${path}/lists/publish`, list));
    const [a, b] = [await article(), await article()];
    const entries = [
      ruleInput(a.id, list, "0.000001"),
      ruleInput(b.id, list, "1.000020"),
    ];
    await failure(
      call("POST", `${path}/rules/bulk-preview`, {
        entries: [entries[0], { ...entries[1], unitCode: "pallet" }],
      }),
      422,
      "SALES_PRICE_UNIT_NOT_AVAILABLE",
    );
    const preview = await success<{ previewHash: string }>(
      call("POST", `${path}/rules/bulk-preview`, { entries }),
    );
    await failure(
      call("POST", `${path}/rules/bulk-publish`, {
        entries: [entries[0], { ...entries[1], priority: 1 }],
        previewHash: preview.previewHash,
      }),
      409,
      "VERSION_CONFLICT",
    );
    expect((await candidates(a.id, "USDC", "2026-02-01")).rules).toEqual([]);
    const payload = { entries, previewHash: preview.previewHash };
    const result = await success<{ items: SalesPriceRuleRevision[] }>(
      call("POST", `${path}/rules/bulk-publish`, payload),
    );
    expect(result.items.map(({ value }) => value)).toMatchObject([
      { net: "0.000001" },
      { net: "1.000020" },
    ]);
    expect(
      await success(call("POST", `${path}/rules/bulk-publish`, payload)),
    ).toEqual(result);
  });

  it("uses the reviewed article calculation to publish the same native price revision", async () => {
    vi.stubEnv("ORBIT_INTERNAL_PURCHASING_WORKSPACE_ID", workspaceId);
    await scoped(workspaceId, separateProject, (tx) => tx.projectModule.create({
      data: { workspaceId, projectId: separateProject, moduleId: "purchasing", moduleVersion: "1.0.0", enabled: true },
    }));
    const item = await article(separateProject);
    const list = listInput("EUR");
    const endpoint = `${path}/articles/${item.id}`;
    const policyPath = `${endpoint}/calculation/policy`;
    const calcPath = `${endpoint}/calculation/preview`;
    const publishPath = `${endpoint}/calculation/publish`;
    const reviewPath = `${endpoint}/calculation/publication/preview`;
    const costPath = `/purchasing/articles/${item.id}/cost-basis/manual`;
    const post = (url: string, value: object, user: User = "owner") =>
      call("POST", url, value, user, separateProject);
    const get = (url: string, user: User = "owner") =>
      call("GET", url, undefined, user, separateProject);
    const context = { on: "2026-07-01", unit: "piece", quantity: "1", currency: "EUR" };
    const manualCost = {
      currency: "EUR", unitCode: "piece", reason: "Synthetic approved cost",
      effectiveOn: validFrom,
    };
    await success(post(`${path}/lists/publish`, list));
    const native = ruleInput(item.id, list, "100");
    await success(post(`${path}/rules/publish`, native));
    await success(post(costPath, { ...manualCost, expectedVersion: 0, requestId: randomUUID(), net: "40" }));
    expect(await success(get(`${endpoint}/capabilities`))).toMatchObject({
      sales: true, conditions: true, calculation: true, approve: true,
    });
    expect(await success(get(`${endpoint}/capabilities`, "editor"))).toMatchObject({
      sales: true, conditions: false, calculation: false, approve: false,
    });
    await failure(post(calcPath, { ...context, costBasis: "manual" }, "editor"), 403);
    await failure(call("GET", `${endpoint}/history`, undefined, "owner", projectId), 404, "NOT_FOUND");
    await failure(get(`${endpoint}/history?scope=conditions`, "editor"), 403);
    expect(await success(post(`${endpoint}/lists`, context, "editor"))).toMatchObject({
      total: 1, items: [{ list: { listId: list.listId }, quote: { status: "resolved", unitNet: "100.00" } }],
    });

    const policy = {
      currency: "EUR", minimumMarginBasisPoints: 2000, costBasis: "manual",
      expectedVersion: null, requestId: randomUUID(), mode: "block",
      reason: "Synthetic article margin floor",
    };
    const releasedPolicy = await success(post(policyPath, policy));
    expect(releasedPolicy).toMatchObject({ version: 1, mode: "block" });
    expect(await success(post(policyPath, policy))).toEqual(releasedPolicy);
    await failure(post(policyPath, { ...policy, requestId: randomUUID() }), 409, "VERSION_CONFLICT");
    const { value } = native;
    if (value.kind !== "price") throw Error("Expected native fixed price");
    const lowered = {
      ...native, expectedVersion: 1, requestId: randomUUID(), validFrom: context.on,
      value: { ...value, net: "50" },
    };
    await failure(post(`${path}/rules/publish`, lowered), 409, "SALES_MARGIN_REVIEW_REQUIRED");
    const calc = { ...context, costBasis: "manual", strategy: { kind: "targetMargin", basisPoints: 2000 } };
    const preview = await success<{ fingerprint: string }>(post(calcPath, calc));
    expect(preview).toMatchObject({
      proposal: { status: "ready", net: "50.00" },
      marginPolicy: { outcome: "pass", version: 1 },
    });
    const firstDraft = { calculation: calc, calculationFingerprint: preview.fingerprint, rule: lowered };
    const exactReview = await success<{ fingerprint: string }>(post(reviewPath, firstDraft));
    expect(exactReview).toMatchObject({ outcome: "ready", terms: [{ kind: "base", net: "50" }] });
    await failure(post(publishPath, {
      ...firstDraft, rule: { ...lowered, priority: 1 }, fingerprint: exactReview.fingerprint,
      reason: "Unreviewed priority",
    }), 409, "SALES_CALCULATION_VERSION_CONFLICT");
    const publication = {
      ...firstDraft, fingerprint: exactReview.fingerprint,
      reason: "Synthetic approved target margin",
    };
    const revised = await success<SalesPriceRuleRevision>(post(publishPath, publication));
    expect(revised).toMatchObject({ ruleId: native.ruleId, version: 2, value: { net: "50.000000" } });
    expect(await success(post(publishPath, publication))).toEqual(revised);
    expect(await success(get(`${endpoint}/history?on=${context.on}`))).toMatchObject({
      total: 2,
      items: [
        { version: 2, historyStatus: "current", listCode: list.code },
        { version: 1, historyStatus: "historical", listCode: list.code },
      ],
    });
    expect(await success(post(`${endpoint}/lists`, context))).toMatchObject({
      items: [{ quote: { unitNet: "50.00" } }],
    });
    const next = { ...lowered, expectedVersion: 2, requestId: randomUUID() };
    const unsafeTier = { ...next, value: { ...lowered.value, tiers: [{ minimum: "10", net: "45" }] } };
    const tierDraft = { calculation: calc, rule: unsafeTier };
    const tierReview = await success<{ fingerprint: string }>(post(reviewPath, tierDraft));
    expect(tierReview).toMatchObject({
      outcome: "blocked",
      terms: [{ kind: "base", status: "ready" }, { kind: "breakpoint", quantity: "10", status: "blocked", net: "45.00" }],
    });
    await failure(post(publishPath, { ...tierDraft, fingerprint: tierReview.fingerprint,
      reason: "Synthetic proposal with a below-margin tier" }), 409, "SALES_MARGIN_PUBLICATION_BLOCKED");
    const nextDraft = { calculation: calc, rule: next };
    const beforeCost = await success<{ fingerprint: string }>(post(reviewPath, nextDraft));
    await success(post(costPath, { ...manualCost, expectedVersion: 1, requestId: randomUUID(), net: "44" }));
    await failure(post(publishPath, { ...nextDraft, fingerprint: beforeCost.fingerprint, reason: publication.reason }),
      409, "SALES_CALCULATION_VERSION_CONFLICT");
    const discounted = { ...calc, strategy: { kind: "manual", net: "50.00" } };
    const discountedDraft = { calculation: discounted, rule: next };
    const blocked = await success<{ fingerprint: string }>(post(reviewPath, discountedDraft));
    expect(blocked).toMatchObject({ outcome: "blocked" });
    await failure(post(publishPath, { ...discountedDraft, fingerprint: blocked.fingerprint, reason: publication.reason }),
      409, "SALES_MARGIN_PUBLICATION_BLOCKED");
    await success(post(policyPath, { ...policy, expectedVersion: 1, requestId: randomUUID(), mode: "warn" }));
    const warning = await success<{ fingerprint: string }>(post(reviewPath, discountedDraft));
    expect(warning).toMatchObject({ outcome: "warning" });
    const warningPublication = { ...discountedDraft, fingerprint: warning.fingerprint, reason: publication.reason };
    await failure(post(publishPath, warningPublication), 409, "SALES_MARGIN_WARNING_CONFIRMATION_REQUIRED");
    expect(await success(post(publishPath, { ...warningPublication, acceptWarning: true })))
      .toMatchObject({ ruleId: native.ruleId, version: 3 });
  }, 60_000);


  const changes = `${path}/price-changes`;

  async function changePreview(input: object, user: User = "owner") {
    return success<import("../../../packages/schemas/src/price-changes.ts").PriceChangePreview>(
      call("POST", `${changes}/preview`, { input }, user),
    );
  }

  async function changeDetail(id: string) {
    return success<import("../../../packages/schemas/src/price-changes.ts").PriceChangeDetail>(call("GET", `${changes}/${id}`));
  }

  async function stage(input: object, user: User = "owner") {
    const preview = await changePreview(input, user);
    expect(preview.stageable, JSON.stringify(preview)).toBe(true);
    const command = { input, fingerprint: preview.fingerprint, requestId: randomUUID(), reason: "Synthetic exact price review" };
    const draft = await success<{ id: string; version: number; fingerprint: string; phase: string }>(
      call("POST", `${changes}/stage`, command, user),
    );
    expect(await success(call("POST", `${changes}/stage`, command, user))).toEqual(draft);
    return draft;
  }

  async function approve(draft: { id: string; fingerprint: string }) {
    return success(call("POST", `${changes}/${draft.id}/decision`, {
      fingerprint: draft.fingerprint, decision: "approve", reason: "Reviewed the exact local draft",
    }));
  }

  async function addRule(book: SalesPriceListInput, amount = "100") {
    const { id } = await article();
    return success<SalesPriceRuleRevision>(call("POST", `${path}/rules/publish`, ruleInput(id, book, amount)));
  }

  const bulk = (ids: string[], operation: object) => ({
    kind: "bulk", scope: "rules", selection: { ruleIds: ids }, operation, on: "2026-12-19",
  });

  it("governs a frozen query selection, separates roles, and appends exactly three Sales revisions", async () => {
    const book = listInput("EUR", false);
    await success(call("POST", `${path}/lists/publish`, book));
    const first = await addRule(book, "10.11");
    const second = await addRule(book, "20");
    const third = await addRule(book, "80");
    const input = {
      kind: "bulk", scope: "rules", selection: { query: { listId: book.listId, archived: "false" } },
      operation: { kind: "percent", basisPoints: 1000 }, on: "2026-12-19",
    };
    const before = await changePreview(input, "editor");
    expect(before.rows.map((row) => row.after).sort()).toEqual(["11.12", "22.00", "88.00"]);
    const draft = await stage(input, "editor");
    expect(draft.phase).toBe("pending");
    await failure(call("GET", `${changes}/${draft.id}`, undefined, "viewer"), 403);
    await failure(call("GET", `${changes}/${draft.id}`, undefined, "owner", separateProject), 404);
    await failure(call("POST", `${changes}/${draft.id}/decision`, {
      fingerprint: draft.fingerprint, decision: "approve", reason: "Synthetic unauthorized approver",
    }, "editor"), 403);
    const appendedAfterStage = await addRule(book, "50");
    await approve(draft);
    const command = { requestId: randomUUID(), fingerprint: draft.fingerprint, expectedVersion: draft.version };
    await failure(call("POST", `${changes}/${draft.id}/run`, command, "editor"), 403);
    const concurrent = await Promise.all([
      success(call("POST", `${changes}/${draft.id}/run`, command)),
      success(call("POST", `${changes}/${draft.id}/run`, command)),
    ]);
    expect(concurrent[0]).toEqual(concurrent[1]);
    expect(concurrent[0]).toMatchObject({ phase: "completed", cursor: 3, total: 3 });
    await failure(call("POST", `${changes}/${draft.id}/run`, { ...command, acceptWarnings: true }), 409, "RETRY_CONFLICT");
    const stored = await changeDetail(draft.id);
    expect(stored.results).toHaveLength(3);
    for (const [rule, expected] of [[first, "11.120000"], [second, "22.000000"], [third, "88.000000"]] as const) {
      expect(await success(call("GET", `${path}/rules/${rule.ruleId}/history`))).toMatchObject({
        items: [{ version: 2, value: { net: expected } }, { id: rule.id, version: 1 }],
      });
    }
    expect(await success(call("GET", `${path}/rules/${appendedAfterStage.ruleId}/history`))).toMatchObject({ total: 1 });
  });

  it("blocks native floors and stale approval or commit before writing any live price", async () => {
    const book = listInput("EUR", false);
    await success(call("POST", `${path}/lists/publish`, book));
    const sale = await addRule(book);
    const floor = {
      ...ruleInput(sale.articleId!, book, "70"), scope: "standard", listId: null,
      value: { kind: "floor", net: "70", convert: false },
    } satisfies SalesPriceRuleInput;
    await success(call("POST", `${path}/rules/publish`, floor));
    const rejected = await changePreview(bulk([sale.ruleId], { kind: "adjustment", net: "-35" }));
    expect(rejected).toMatchObject({ stageable: false, rows: [{ status: "blocked", after: "65.00" }] });
    const input = bulk([sale.ruleId], { kind: "absolute", net: "95" });
    const draft = await stage(input);
    await approve(draft);
    const concurrent = { ...ruleInput(sale.articleId!, book, "105"), ruleId: sale.ruleId, expectedVersion: 1 };
    const revision = await success<SalesPriceRuleRevision>(call("POST", `${path}/rules/publish`, concurrent));
    expect(await success(call("POST", `${changes}/${draft.id}/run`, {
      requestId: randomUUID(), expectedVersion: draft.version, fingerprint: draft.fingerprint,
    }))).toMatchObject({ phase: "blocked", cursor: 0, total: 1 });
    expect(await success(call("GET", `${path}/rules/${sale.ruleId}/history`))).toMatchObject({
      total: 2, items: [{ id: revision.id, value: { net: "105.000000" } }, { id: sale.id }],
    });
  });

  it("round-trips bounded Sales list and rule CSV, preserving tiers and rejecting invalid rows", async () => {
    const book = { ...listInput("EUR", false), name: "=2+2, Café" };
    await success(call("POST", `${path}/lists/publish`, book));
    const { id } = await article();
    const rule = ruleInput(id, book, "120");
    rule.value = {
      kind: "price", net: "120", campaign: true, combinable: true, convert: false,
      tiers: [{ minimum: "10", net: "109.9" }],
      quantityDiscounts: [{ minimum: "20", basisPoints: 500 }],
    };
    rule.validUntil = "2027-01-31";
    await success(call("POST", `${path}/rules/publish`, rule));
    const exportPath = `${path}/price-change-export`;
    const { csv } = await success<{ csv: string }>(call("POST", exportPath, {
      scope: "rules", selection: { ruleIds: [rule.ruleId] },
    }));
    expect(csv).toContain('"\'=2+2, Café"');
    expect((await changePreview({ kind: "csv", document: csv })).rows.map((entry) => entry.status)).toEqual(["unchanged", "unchanged"]);
    const edited = csv.replace('"120.000000"', '"121.25"');
    const changed = await stage({ kind: "csv", document: edited });
    await approve(changed);
    await success(call("POST", `${changes}/${changed.id}/run`, {
      requestId: randomUUID(), fingerprint: changed.fingerprint, expectedVersion: changed.version,
    }));
    expect(await success(call("GET", `${path}/rules/${rule.ruleId}/history`))).toMatchObject({ items: [{
      version: 2, validUntil: "2027-01-31",
      value: { net: "121.250000", tiers: [{ minimum: "10", net: "109.9" }], quantityDiscounts: [{ minimum: "20", basisPoints: 500 }] },
    }, { version: 1 }] });
    expect((await changePreview({ kind: "csv", document: edited })).rows.map(({ status }) => status)).toEqual(["unchanged", "unchanged"]);
    const encodedFormula = csv.replace('"\'=2+2, Café"', '"=2+2, Café"');
    expect(await changePreview({ kind: "csv", document: encodedFormula })).toMatchObject({
      stageable: false, errors: expect.arrayContaining([expect.objectContaining({ code: "PRICE_CSV_FORMULA_TEXT" })]),
    });
    const badScope = csv.replace(id, randomUUID());
    expect(await changePreview({ kind: "csv", document: badScope })).toMatchObject({
      stageable: false, errors: expect.arrayContaining([expect.objectContaining({ code: "PRICE_CSV_UNKNOWN_ARTICLE" })]),
    });
    const invalidAmount = csv.replace('"120.000000"', '"120,00"');
    expect(await changePreview({ kind: "csv", document: invalidAmount })).toMatchObject({
      stageable: false, errors: expect.arrayContaining([expect.objectContaining({ code: "PRICE_CSV_INVALID_ROW" })]),
    });
    const duplicate = csv + csv.trimEnd().split("\r\n").at(-1) + "\r\n";
    expect(await changePreview({ kind: "csv", document: duplicate })).toMatchObject({ stageable: false });
    await failure(call("POST", exportPath, { scope: "conditions", selection: { query: {} } }, "editor"), 403);
  });

  it("commits bounded chunks with idempotent resume and an explicit pause", async () => {
    const book = listInput("CHF", false);
    await success(call("POST", `${path}/lists/publish`, book));
    const selected = [];
    for (const size of [20, 6]) {
      const entries = [];
      for (let index = 0; index < size; index++) {
        const { id } = await article();
        entries.push(ruleInput(id, book, "100"));
      }
      const { previewHash } = await success<{ previewHash: string }>(
        call("POST", `${path}/rules/bulk-preview`, { entries }),
      );
      await success(call("POST", `${path}/rules/bulk-publish`, { entries, previewHash }));
      selected.push(...entries);
    }
    const input = bulk(selected.map(({ ruleId }) => ruleId), { kind: "percent", basisPoints: 1000 });
    const draft = await stage(input);
    await approve(draft);
    const batch = { requestId: randomUUID(), fingerprint: draft.fingerprint, expectedVersion: draft.version };
    const first = await success<{ version: number }>(call("POST", `${changes}/${draft.id}/run`, batch));
    expect(first).toMatchObject({ total: 26, cursor: 25, phase: "partial" });
    const paused = await success<{ version: number }>(call("POST", `${changes}/${draft.id}/pause`, {
      expectedVersion: first.version, reason: "Explicit stop between native transactions",
    }));
    expect(paused).toMatchObject({ cursor: 25, phase: "paused" });
    expect(await success(call("POST", `${changes}/${draft.id}/run`, batch))).toEqual(first);
    const continued = { ...batch, expectedVersion: paused.version, requestId: randomUUID() };
    expect(await success(call("POST", `${changes}/${draft.id}/run`, continued))).toMatchObject({
      phase: "completed", cursor: 26, total: 26,
    });
    expect((await changeDetail(draft.id)).results).toHaveLength(26);
  });

  it("requires explicit warning acknowledgment for a margin-governed bulk revision", async () => {
    vi.stubEnv("ORBIT_INTERNAL_PURCHASING_WORKSPACE_ID", workspaceId);
    await scoped(workspaceId, projectId, (tx) => tx.projectModule.upsert({
      where: { workspaceId_projectId_moduleId: { workspaceId, projectId, moduleId: "purchasing" } },
      create: { workspaceId, projectId, moduleId: "purchasing", enabled: true, moduleVersion: "1.0.0" },
      update: { enabled: true },
    }));
    const book = listInput("EUR", false);
    await success(call("POST", `${path}/lists/publish`, book));
    const sale = await addRule(book);
    const endpoint = `${path}/articles/${sale.articleId}/calculation`;
    await success(call("POST", `/purchasing/articles/${sale.articleId}/cost-basis/manual`, {
      requestId: randomUUID(), expectedVersion: 0, currency: "EUR", unitCode: "piece",
      effectiveOn: validFrom, net: "40", reason: "Synthetic approved purchase cost",
    }));
    await success(call("POST", `${endpoint}/policy`, {
      currency: "EUR", mode: "warn", minimumMarginBasisPoints: 2500, costBasis: "manual",
      expectedVersion: null, requestId: randomUUID(), reason: "Synthetic minimum margin policy",
    }));
    const input = bulk([sale.ruleId], { kind: "absolute", net: "50" });
    expect(await changePreview(input)).toMatchObject({ stageable: true, rows: [{ status: "warning", after: "50.00" }] });
    const draft = await stage(input);
    await approve(draft);
    const run = { expectedVersion: draft.version, fingerprint: draft.fingerprint, requestId: randomUUID() };
    await failure(call("POST", `${changes}/${draft.id}/run`, run), 409, "PRICE_CHANGE_WARNING_CONFIRMATION_REQUIRED");
    expect(await success(call("POST", `${changes}/${draft.id}/run`, { ...run, acceptWarnings: true }))).toMatchObject({
      phase: "completed", cursor: 1,
    });
    expect(await changeDetail(draft.id)).toMatchObject({
      phase: "completed", results: [{ version: 2 }],
    });
    await scoped(workspaceId, projectId, (tx) => tx.projectModule.update({
      where: { workspaceId_projectId_moduleId: { workspaceId, projectId, moduleId: "purchasing" } },
      data: { enabled: false },
    }));
    try {
      await failure(call("GET", `${changes}/${draft.id}`), 404);
    } finally {
      await scoped(workspaceId, projectId, (tx) => tx.projectModule.update({
        where: { workspaceId_projectId_moduleId: { workspaceId, projectId, moduleId: "purchasing" } },
        data: { enabled: true },
      }));
    }
  });

  it("reviews a new CSV list and its rows together, then archives and restores a native rule", async () => {
    const source = listInput("EUR", false);
    await success(call("POST", `${path}/lists/publish`, source));
    const recorded = await addRule(source, "29.87");
    const { csv } = await success<{ csv: string }>(call("POST", `${path}/price-change-export`, {
      scope: "rules", selection: { ruleIds: [recorded.ruleId] },
    }));
    const [header, list, rule] = readPriceCsv(csv);
    const target = randomUUID();
    const ruleId = randomUUID();
    const code = `CSV-${randomUUID().slice(0, 8).toUpperCase()}`;
    function replace(row: string[], key: string, value: string) {
      row[header!.indexOf(key)] = value;
    }
    replace(list!, "id", target);
    replace(list!, "list_code", code);
    replace(list!, "expected_version", "");
    replace(rule!, "list_id", target);
    replace(rule!, "list_code", code);
    replace(rule!, "id", ruleId);
    replace(rule!, "expected_version", "");
    const input = { kind: "csv", document: writePriceCsv([header!, rule!, list!]) };
    const draft = await stage(input);
    await failure(call("GET", `${path}/lists/${target}/history`), 404);
    await approve(draft);
    await success(call("POST", `${changes}/${draft.id}/run`, {
      expectedVersion: draft.version, fingerprint: draft.fingerprint, requestId: randomUUID(),
    }));
    expect(await success(call("GET", `${path}/rules/${ruleId}/history`))).toMatchObject({
      total: 1, items: [{ ruleId, listId: target, version: 1, value: { net: "29.870000" } }],
    });
    for (const [kind, archived] of [["archive", true], ["restore", false]] as const) {
      const command = await stage(bulk([ruleId], { kind }));
      await approve(command);
      await success(call("POST", `${changes}/${command.id}/run`, {
        expectedVersion: command.version, fingerprint: command.fingerprint, requestId: randomUUID(),
      }));
      const history = await success<{ total: number; items: SalesPriceRuleRevision[] }>(
        call("GET", `${path}/rules/${ruleId}/history`),
      );
      expect(history.total).toBe(archived ? 2 : 3);
      expect(history.items[0]).toMatchObject({ archived, version: archived ? 2 : 3, value: { net: "29.870000" } });
    }
  });
});
