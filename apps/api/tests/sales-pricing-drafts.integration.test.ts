import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, db, scoped } from "../../../packages/db/src/index.ts";
import type {
  SalesPriceListInput,
  SalesPriceRuleInput,
  SalesPriceRuleRevision,
} from "../../../packages/schemas/src/sales-pricing.ts";
import { makeAuth } from "../src/auth.ts";
import type {
  SalesPricingDraftInput,
  SalesPricingDraftRevision,
  SalesPricingDraftValue,
} from "../../../packages/schemas/src/sales-pricing-drafts.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { buildServer } from "../src/server.ts";

const users = ["owner", "editor", "viewer"] as const;
type User = (typeof users)[number];
const validFrom = "2026-01-01";
const validity = { validFrom, validUntil: null, archived: false } as const;

describe.skipIf(
  !process.env.TEST_DATABASE_URL || !process.env.TEST_AUTH_DATABASE_URL,
)("PR01 Sales draft pricing", () => {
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
        email: `pr01-drafts-${randomUUID()}@example.invalid`,
        password: randomBytes(24).toString("base64url"),
        name: `Synthetic pricing ${role}`,
      };
      const { user } = await makeAuth().api.signUpEmail({ body: payload });
      const response = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        remoteAddress: `198.18.98.${i + 94}`,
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
          name: "Synthetic PR01 pricing",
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
    projectId = await project("PR01 pricing");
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
          sku: `PR01-${randomUUID().slice(0, 9).toUpperCase()}`,
          name: "Synthetic price book article",
          baseUnitCode: "piece",
          activate: true,
        },
        "owner",
        project,
      ),
    );
  }
  const drafts = `${path}/drafts`;
  const day = "2026-07-01";
  type Revision = SalesPricingDraftRevision;
  type Derivation = Extract<SalesPricingDraftValue, { kind: "derivation" }>;
  type Matrix = Extract<SalesPricingDraftValue, { kind: "matrix" }>;
  const draftInput = (
    value: SalesPricingDraftValue,
  ): SalesPricingDraftInput => ({
    draftId: randomUUID(),
    requestId: randomUUID(),
    expectedVersion: null,
    reason: "Synthetic PR01 acceptance",
    archived: false,
    value,
  });
  const save = (
    input: SalesPricingDraftInput,
    user: User = "owner",
    project = projectId,
  ) => call("POST", drafts, input, user, project);
  async function list(
    currency: SalesPriceListInput["currency"] = "CHF",
    project = projectId,
  ) {
    const input = listInput(currency, false);
    await success(
      call("POST", `${path}/lists/publish`, input, "owner", project),
    );
    return input;
  }
  function formula(
    target: SalesPriceListInput,
    reference: SalesPriceListInput,
    adjustment?: Derivation["adjustment"],
  ): Derivation {
    return {
      kind: "derivation",
      listId: target.listId,
      referenceListId: reference.listId,
      validFrom,
      validUntil: null,
      adjustment: adjustment ?? { type: "percent", basisPoints: -1500 },
    };
  }
  function derive(
    value: Derivation,
    articleId: string,
    context: {
      on?: string;
      quantity?: string;
      unitCode?: string;
      draftId?: string;
    } = {},
  ) {
    return call(
      "POST",
      `${drafts}/preview`,
      {
        value,
        articleId,
        on: day,
        quantity: "1",
        unitCode: "piece",
        ...context,
      },
      "editor",
    );
  }
  async function discountGroups() {
    const customer = await success<Revision>(
      save(
        draftInput({
          kind: "customerDiscountGroup",
          code: `PREMIUM_${randomUUID().slice(0, 8)}`,
          name: "Premium",
        }),
      ),
    );
    const accessory = await success<Revision>(
      save(
        draftInput({
          kind: "articleDiscountGroup",
          code: `ACCESSORIES_${randomUUID().slice(0, 8)}`,
          name: "Accessories",
        }),
      ),
    );
    const spare = await success<Revision>(
      save(
        draftInput({
          kind: "articleDiscountGroup",
          code: `SPARES_${randomUUID().slice(0, 8)}`,
          name: "Spare parts",
        }),
      ),
    );
    return { customer, accessory, spare };
  }

  it("previews dated derivations, tiers, a target fixed override, exact signed changes and allowed units", async () => {
    const [base, partner, reseller, alternateCurrency, secondBase] =
      await Promise.all([list(), list(), list(), list("GBP"), list()]);
    const { id } = await article();
    const baseRule = ruleInput(id, base, "100");
    if (baseRule.value.kind !== "price")
      throw new Error("Expected fixed fixture");
    const published = await success<SalesPriceRuleRevision>(
      call("POST", `${path}/rules/publish`, {
        ...baseRule,
        value: { ...baseRule.value, tiers: [{ minimum: "10", net: "80" }] },
      }),
    );
    const fixed = await success<SalesPriceRuleRevision>(
      call("POST", `${path}/rules/publish`, ruleInput(id, reseller, "75")),
    );
    const value = formula(partner, base);
    const partnerDraft = await success<Revision>(
      save(draftInput(value), "editor"),
    );
    const preview = await success<Record<string, unknown>>(
      derive(value, id, { draftId: partnerDraft.draftId }),
    );
    expect(preview).toMatchObject({
      net: "85.00",
      currency: "CHF",
      source: "derived",
      revisions: expect.arrayContaining([{ id: published.id, version: 1 }]),
    });
    expect(
      await success(
        derive(value, id, { draftId: partnerDraft.draftId, quantity: "10" }),
      ),
    ).toMatchObject({ net: "68.00" });
    expect(await success(derive(formula(reseller, base), id))).toMatchObject({
      net: "75.00",
      source: "fixed",
      revisions: expect.arrayContaining([{ id: fixed.id, version: 1 }]),
    });
    const adjustments = [
      { adjustment: { type: "percent", basisPoints: 1000 }, net: "110.00" },
      { adjustment: { type: "fixed", net: "-5" }, net: "95.00" },
      { adjustment: { type: "fixed", net: "5" }, net: "105.00" },
    ] as const;
    for (const { adjustment, net } of adjustments)
      expect(
        await success(
          derive(formula(partner, base, adjustment), id, {
            draftId: partnerDraft.draftId,
          }),
        ),
      ).toMatchObject({ net });
    const chained = formula(secondBase, partner, { type: "fixed", net: "5" });
    expect(await success(derive(chained, id))).toMatchObject({
      net: "90.00",
      revisions: expect.arrayContaining([{ id: partnerDraft.id, version: 1 }]),
    });
    await failure(derive(formula(alternateCurrency, base), id), 422);
    await failure(
      derive(value, id, { draftId: partnerDraft.draftId, unitCode: "carton" }),
      422,
      "SALES_PRICE_UNIT_NOT_AVAILABLE",
    );
    await failure(
      derive(formula(secondBase, base, { type: "fixed", net: "-100" }), id),
      422,
      "SALES_PRICING_DRAFT_PRICE_OUT_OF_RANGE",
    );
    const dated = {
      ...formula(secondBase, base),
      validFrom: "2026-07-01",
      validUntil: "2026-07-02",
    };
    await failure(derive(dated, id, { on: "2026-06-30" }), 422);
    expect(await success(derive(dated, id))).toMatchObject({ net: "85.00" });
    expect(
      await success(derive(dated, id, { on: "2026-07-02" })),
    ).toMatchObject({ net: "85.00" });
    await failure(derive(dated, id, { on: "2026-07-03" }), 422);
    const archivedArticle = await article();
    await scoped(workspaceId, projectId, (tx) =>
      tx.inventoryArticle.updateMany({
        where: { workspaceId, projectId, id: archivedArticle.id },
        data: { lifecycle: "archived" },
      }),
    );
    await failure(
      derive(value, archivedArticle.id, { draftId: partnerDraft.draftId }),
      404,
    );
  });

  it("keeps price assignments, customer group and discount memberships independent with an explicit zero", async () => {
    const nativePriceList = await list();
    const { id: articleId } = await article();
    const { id: groupId } = await success<{ id: string }>(
      call("POST", "/sales/customer-groups", {
        code: "RESELLER",
        name: "Reseller",
      }),
    );
    const { id: customerId, partnerId } = await success<{
      id: string;
      partnerId: string;
    }>(
      call("POST", "/sales/customers", {
        partnerName: "Reseller with individual price list",
        groupId,
      }),
    );
    const fixed = ruleInput(articleId, nativePriceList, "75");
    if (fixed.value.kind !== "price") throw new Error("Expected fixed fixture");
    await success(
      call("POST", `${path}/rules/publish`, {
        ...fixed,
        value: {
          ...fixed.value,
          combinable: true,
          quantityDiscounts: [{ minimum: "1", basisPoints: 100 }],
        },
      }),
    );
    await success(
      call("POST", `${path}/conditions/publish`, {
        ...fixed,
        ruleId: randomUUID(),
        requestId: randomUUID(),
        scope: "customer",
        customerId,
        articleId: null,
        unitCode: null,
        value: { kind: "assignment", exclusive: true },
      }),
    );
    await success(
      call("POST", `${path}/conditions/publish`, {
        ...fixed,
        ruleId: randomUUID(),
        requestId: randomUUID(),
        scope: "customer",
        customerId,
        articleId: null,
        unitCode: null,
        listId: null,
        value: {
          kind: "discount",
          discount: { type: "percent", basisPoints: 0 },
        },
      }),
    );
    const { customer, accessory, spare } = await discountGroups();
    const member = draftInput({
      kind: "customerDiscountMembership",
      customerId,
      groupId: customer.draftId,
    });
    const item = draftInput({
      kind: "articleDiscountMembership",
      articleId,
      groupId: accessory.draftId,
    });
    await success(save(member));
    await success(save(item));
    await failure(
      save(
        draftInput({
          ...item.value,
          groupId: spare.draftId,
        } as typeof item.value),
      ),
      409,
    );
    expect(
      await success(call("GET", `/sales/customers/${customerId}`)),
    ).toMatchObject({ groupId });
    const matrix: Matrix = {
      kind: "matrix",
      customerGroupId: customer.draftId,
      articleGroupId: accessory.draftId,
      currency: "CHF",
      unitCode: "piece",
      validFrom,
      validUntil: null,
      priority: 0,
      combinable: false,
      discount: { type: "percent", basisPoints: 500 },
    };
    const accessoryRule = await success<Revision>(save(draftInput(matrix)));
    const spareRule: Matrix = {
      ...matrix,
      articleGroupId: spare.draftId,
      discount: { type: "percent", basisPoints: 0 },
    };
    const spareRevision = await success<Revision>(save(draftInput(spareRule)));
    const simulate = (
      value: Matrix,
      draftId?: string,
      additional: Record<string, unknown> = {},
    ) =>
      call("POST", `${drafts}/preview`, {
        value,
        draftId,
        on: day,
        currency: "CHF",
        unitCode: "piece",
        baseNet: "75",
        baseCombinable: true,
        ...additional,
      });
    expect(
      await success(simulate(matrix, accessoryRule.draftId)),
    ).toMatchObject({ net: "71.25", source: "matrix" });
    expect(
      await success(
        simulate(matrix, accessoryRule.draftId, { baseCombinable: false }),
      ),
    ).toMatchObject({ net: "75.00" });
    expect(
      await success(simulate(spareRule, spareRevision.draftId)),
    ).toMatchObject({ net: "75.00", source: "matrix" });
    expect(
      await success(
        simulate(matrix, accessoryRule.draftId, {
          individualDiscount: { type: "percent", basisPoints: 800 },
        }),
      ),
    ).toMatchObject({ net: "69.00", source: "individual" });
    expect(
      await success(
        simulate(matrix, accessoryRule.draftId, {
          individualDiscount: { type: "percent", basisPoints: 0 },
        }),
      ),
    ).toMatchObject({ net: "75.00", source: "individual" });
    expect(
      await success(
        simulate(
          { ...matrix, discount: { type: "fixed", net: "5" } },
          accessoryRule.draftId,
        ),
      ),
    ).toMatchObject({ net: "70.00" });
    await failure(
      simulate(matrix, accessoryRule.draftId, { unitCode: "carton" }),
      422,
    );
    await failure(
      simulate(matrix, accessoryRule.draftId, { currency: "EUR" }),
      422,
    );
    await failure(save(draftInput(matrix)), 409);
    await failure(
      save(draftInput({ ...matrix, articleGroupId: randomUUID() })),
      404,
    );

    const operational = await success(
      call(
        "POST",
        `${path}/quote`,
        {
          articleId,
          partnerId,
          quantity: "1",
          currency: "CHF",
          on: day,
        },
        "editor",
      ),
    );
    expect(operational).toMatchObject({ status: "resolved", unitNet: "75.00" });
    // Draft DTOs are rejected by the existing operational publication contracts.
    await failure(
      call("POST", `${path}/rules/publish`, draftInput(matrix)),
      400,
    );
  });

  it("rejects self, indirect and overlapping derivations and keeps historical revisions replayable", async () => {
    const [a, b, c, foreign] = await Promise.all([
      list(),
      list(),
      list(),
      list("CHF", separateProject),
    ]);
    const aToB = draftInput(formula(a, b));
    const aRevision = await success<Revision>(save(aToB));
    await success(save(draftInput(formula(b, c))));
    await failure(save(draftInput(formula(c, a))), 409);
    await failure(save(draftInput(formula(c, c))), 409);
    await failure(save(draftInput(formula(c, foreign))), 404);
    await failure(save(draftInput(formula(a, c))), 409);
    expect(await success(save(aToB))).toEqual(aRevision);
    await failure(
      save({ ...aToB, reason: "Conflicting replay" }),
      409,
      "RETRY_CONFLICT",
    );

    const edit = {
      ...aToB,
      requestId: randomUUID(),
      expectedVersion: 1,
      reason: "Revised discount",
    };
    const race = await Promise.all([
      save(edit),
      save({ ...edit, requestId: randomUUID() }),
    ]);
    expect(race.map(({ statusCode }) => statusCode).sort()).toEqual([200, 409]);
    await failure(
      save({ ...edit, requestId: randomUUID() }),
      409,
      "VERSION_CONFLICT",
    );
    const historyUrl = `${drafts}/${aToB.draftId}/history`;
    const history = await success<{ items: Revision[] }>(
      call("GET", historyUrl),
    );
    expect(
      history.items.map(({ version, reason }) => [version, reason]),
    ).toEqual([
      [2, edit.reason],
      [1, aToB.reason],
    ]);
    const [same, replay] = await Promise.all([
      save({
        ...edit,
        archived: true,
        expectedVersion: 2,
        requestId: aRevision.id,
      }),
      save({
        ...edit,
        archived: true,
        expectedVersion: 2,
        requestId: aRevision.id,
      }),
    ]);
    expect([same.statusCode, replay.statusCode]).toEqual([200, 200]);
    expect(same.json()).toEqual(replay.json());
    const active = await success<{ total: number }>(
      call("GET", `${drafts}?kind=derivation&subjectId=${a.listId}`),
    );
    expect(active.total).toBe(0);
    const archived = await success<{ total: number }>(
      call(
        "GET",
        `${drafts}?kind=derivation&subjectId=${a.listId}&archived=true`,
      ),
    );
    expect(archived.total).toBe(1);
    await success(
      call("POST", `${path}/lists/publish`, {
        ...c,
        archived: true,
        expectedVersion: 1,
        requestId: randomUUID(),
      }),
    );
    await failure(save(draftInput(formula(a, c))), 404);
  });

  it("enforces role, disabled module, project scope and forced RLS on rows and history", async () => {
    const { customer, accessory } = await discountGroups();
    const protectedPath = `${drafts}/${customer.draftId}/history`;
    const articlePath = `${drafts}/${accessory.draftId}/history`;
    await failure(call("GET", protectedPath, undefined, "editor"), 404);
    await success(call("GET", articlePath, undefined, "editor"));
    await failure(
      call("GET", `${drafts}?kind=articleDiscountGroup`, undefined, "viewer"),
      403,
    );
    await failure(
      call("GET", protectedPath, undefined, "owner", separateProject),
      404,
    );
    await failure(
      save(
        draftInput({
          kind: "customerDiscountGroup",
          code: "RESTRICTED",
          name: "Restricted",
        }),
        "editor",
      ),
      403,
    );
    const visible = await success<{ items: Revision[] }>(
      call("GET", drafts, undefined, "editor"),
    );
    expect(
      visible.items.every(
        ({ value }) =>
          ![
            "customerDiscountGroup",
            "customerDiscountMembership",
            "matrix",
          ].includes(value.kind),
      ),
    ).toBe(true);
    const unscoped = await db.$queryRaw<
      { count: bigint }[]
    >`SELECT COUNT(*) AS count FROM "SalesPricingDraftRevision"`;
    expect(unscoped[0]?.count).toBe(0n);
    const foreign = await scoped(workspaceId, separateProject, (tx) =>
      tx.salesPricingDraftRevision.findMany({
        where: { draftId: accessory.draftId },
      }),
    );
    expect(foreign).toEqual([]);

    await scoped(workspaceId, separateProject, (tx) =>
      tx.projectModule.updateMany({
        where: { workspaceId, projectId: separateProject, moduleId: "sales" },
        data: { enabled: false },
      }),
    );
    await failure(
      call("GET", drafts, undefined, "owner", separateProject),
      404,
    );
    const grants = defaultEntitlements();
    const modulesAllowed = new Set(grants.modulesAllowed);
    modulesAllowed.delete("sales");
    setEntitlementsResolver(() => ({ ...grants, modulesAllowed }));
    try {
      await failure(
        call("GET", articlePath),
        403,
        "MODULE_ENTITLEMENT_REQUIRED",
      );
      await failure(
        save(
          draftInput({
            kind: "articleDiscountGroup",
            code: "UNLICENSED",
            name: "Unlicensed",
          }),
        ),
        403,
        "MODULE_ENTITLEMENT_REQUIRED",
      );
    } finally {
      setEntitlementsResolver();
    }
  });
});
