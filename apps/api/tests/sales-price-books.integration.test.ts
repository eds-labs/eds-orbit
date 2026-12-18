import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import type {
  SalesPriceListInput,
  SalesPriceListRevision,
  SalesPriceRuleInput,
  SalesPriceRuleRevision,
} from "../../../packages/schemas/src/sales-pricing.ts";
import { makeAuth } from "../src/auth.ts";
import { loadPricingCandidates } from "../src/modules/sales/pricing-store.ts";
import { buildServer } from "../src/server.ts";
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
  const accounts = new Map<User, { id: string; cookie: string }>();

  function call(
    method: "GET" | "POST" | "PUT",
    path: string,
    payload?: object,
    user: User = "owner",
    project = projectId,
  ) {
    return app.inject({
      method,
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
});
