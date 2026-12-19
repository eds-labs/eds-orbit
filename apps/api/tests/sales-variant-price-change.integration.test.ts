import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped, scopedRead } from "../../../packages/db/src/index.ts";
import type { SalesPriceRuleInput } from "../../../packages/schemas/src/sales-pricing.ts";
import { makeAuth } from "../src/auth.ts";
import { reviewVariantGroupPriceChange } from "../src/modules/sales/price-change-variant-review.ts";
import { buildServer } from "../src/server.ts";

describe.skipIf(
  !process.env.TEST_DATABASE_URL || !process.env.TEST_AUTH_DATABASE_URL,
)("PR05 group price review", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let workspaceId: string;
  let projectId: string;
  let userId: string;
  let cookie: string;

  beforeAll(async () => {
    for (const [key, value] of Object.entries({
      ORBIT_MODULES: "true",
      ORBIT_MODULE_ROLES: "true",
      ORBIT_INVENTORY: "true",
      ORBIT_SALES: "true",
      ORBIT_PURCHASING: "true",
      ORBIT_ENTITLEMENT_MODE: "internal",
      EXECUTION_MODE: "test",
      ENABLE_EXTERNAL_WRITES: "false",
    }))
      vi.stubEnv(key, value);
    app = await buildServer();
    const identity = {
      email: `pr05-group-${randomUUID()}@example.invalid`,
      password: randomBytes(24).toString("base64url"),
      name: "Synthetic group reviewer",
    };
    const { user } = await makeAuth().api.signUpEmail({ body: identity });
    userId = user.id;
    workspaceId = (
      await authDb.workspace.create({
        data: {
          name: "Synthetic group price review",
          members: { create: { userId, role: "owner" } },
        },
      })
    ).id;
    vi.stubEnv("ORBIT_INTERNAL_PURCHASING_WORKSPACE_ID", workspaceId);
    projectId = (
      await authDb.project.create({
        data: { workspaceId, name: "Synthetic variant change scope" },
      })
    ).id;
    await scoped(workspaceId, projectId, (tx) =>
      tx.projectModule.createMany({
        data: ["inventory", "sales", "purchasing"].map((moduleId) => ({
          moduleId,
          moduleVersion: "1.0.0",
          workspaceId,
          projectId,
          enabled: true,
        })),
      }),
    );
    const signIn = await app.inject({
      method: "POST",
      url: "/api/auth/sign-in/email",
      remoteAddress: "198.18.96.117",
      headers: { origin: process.env.APP_ORIGIN! },
      payload: { email: identity.email, password: identity.password },
    });
    expect(signIn.statusCode).toBe(200);
    const cookies = signIn.headers["set-cookie"];
    cookie = (Array.isArray(cookies) ? cookies : [cookies])
      .map((entry) => entry!.split(";")[0])
      .join("; ");
  });
  afterAll(async () => {
    await app?.close();
    if (workspaceId)
      await authDb.workspace.deleteMany({ where: { id: workspaceId } });
    if (userId) await authDb.user.deleteMany({ where: { id: userId } });
    vi.unstubAllEnvs();
  });

  async function send<T = unknown>(path: string, payload: object) {
    const response = await app.inject({
      method: "POST",
      url: `/api/projects/${projectId}${path}`,
      headers: { origin: process.env.APP_ORIGIN!, cookie },
      payload,
    });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<T>();
  }

  it("reviews pending group rules at exact inherited breakpoints with scoped floor and configured margin", async () => {
    const taxonomy = await send<{ id: string }>("/inventory/attribute-groups", {
      code: "PR05_GROUP_PRICE",
      name: "Synthetic group attributes",
    });
    const axis = await send<{ id: string }>("/inventory/attributes", {
      code: "PR05_GROUP_AXIS",
      name: "Synthetic group axis",
      groupId: taxonomy.id,
      kind: "single",
      variantAxis: true,
    });
    const first = await send<{ id: string }>(
      `/inventory/attributes/${axis.id}/options`,
      { code: "A", name: "A" },
    );
    const second = await send<{ id: string }>(
      `/inventory/attributes/${axis.id}/options`,
      { code: "B", name: "B" },
    );
    const { group } = await send<{ group: { id: string; version: number } }>(
      "/inventory/variant-groups",
      {
        code: "PR05_GROUP",
        name: "Synthetic price group",
        baseUnitCode: "piece",
        axisIds: [axis.id],
      },
    );
    const { variants } = await send<{
      variants: { articleId: string; sku: string }[];
    }>(`/inventory/variant-groups/${group.id}/apply`, {
      version: group.version,
      activate: true,
      variants: [
        { sku: "PR05-GROUP-A", optionIds: [first.id] },
        { sku: "PR05-GROUP-B", optionIds: [second.id] },
      ],
    });
    const inheriting = variants.find(
      ({ sku }) => sku === "PR05-GROUP-A",
    )!.articleId;
    const independent = variants.find(
      ({ sku }) => sku === "PR05-GROUP-B",
    )!.articleId;
    const validFrom = "2026-01-01";
    const listId = randomUUID();
    const common = {
      validFrom,
      validUntil: null,
      archived: false,
      currency: "EUR",
      expectedVersion: null,
    } as const;
    const pricing = "/sales/pricing";
    await send(`${pricing}/lists/publish`, {
      ...common,
      listId,
      requestId: randomUUID(),
      code: "PR05-GROUP-LIST",
      name: "Synthetic group prices",
      standard: false,
    });
    for (const [id, mode] of [
      [inheriting, "inherit"],
      [independent, "override"],
    ] as const)
      await send(`${pricing}/articles/${id}/variant-policy`, {
        kind: "price",
        currency: "EUR",
        listId,
        mode,
        validFrom,
        expectedVersion: null,
        requestId: randomUUID(),
        reason: "Synthetic inheritance selection",
      });

    const rule = {
      ...common,
      ruleId: randomUUID(),
      requestId: randomUUID(),
      scope: "list",
      articleId: null,
      variantGroupId: group.id,
      listId,
      unitCode: "piece",
      customerId: null,
      groupId: null,
      priority: 0,
      value: {
        kind: "price",
        net: "100",
        combinable: true,
        campaign: false,
        convert: false,
      },
    } satisfies SalesPriceRuleInput;
    const floor = {
      ...common,
      ruleId: randomUUID(),
      requestId: randomUUID(),
      scope: "standard",
      articleId: inheriting,
      listId: null,
      unitCode: "piece",
      customerId: null,
      groupId: null,
      priority: 0,
      value: { kind: "floor", net: "60", convert: false },
    } satisfies SalesPriceRuleInput;
    await send(`${pricing}/rules/publish`, floor);
    await send(`${pricing}/rules/publish`, {
      ...floor,
      ruleId: randomUUID(),
      requestId: randomUUID(),
      articleId: independent,
      value: { ...floor.value, net: "150" },
    });
    const scope = { projectId, workspaceId, userId, role: "owner" } as const;
    const review = (input: SalesPriceRuleInput) =>
      scopedRead(
        workspaceId,
        projectId,
        (tx) => reviewVariantGroupPriceChange(tx, scope, input),
        undefined,
        { consistent: true },
      );
    const countRule = () =>
      scopedRead(workspaceId, projectId, (tx) =>
        tx.salesPriceRule.count({
          where: { projectId, workspaceId, id: rule.ruleId },
        }),
      );
    const floorRejected = await review({
      ...rule,
      value: { ...rule.value, tiers: [{ minimum: "10", net: "52" }] },
    });
    expect(floorRejected).toMatchObject({
      outcome: "blocked",
      reason: "PRICE_APPROVAL_REQUIRED",
      evidence: {
        inheritors: [{ articleId: inheriting }],
        reviewed: [
          {
            articleId: inheriting,
            terms: [
              { kind: "base", quantity: "1", floorOutcome: "met" },
              {
                kind: "breakpoint",
                quantity: "10",
                reason: "PRICE_APPROVAL_REQUIRED",
              },
            ],
          },
        ],
      },
    });
    expect(await countRule()).toBe(0);
    await send(`/purchasing/articles/${inheriting}/cost-basis/manual`, {
      currency: "EUR",
      unitCode: "piece",
      effectiveOn: validFrom,
      reason: "Synthetic reviewed purchasing cost",
      expectedVersion: 0,
      requestId: randomUUID(),
      net: "70",
    });
    await send(`${pricing}/articles/${inheriting}/calculation/policy`, {
      currency: "EUR",
      minimumMarginBasisPoints: 2000,
      costBasis: "manual",
      expectedVersion: null,
      requestId: randomUUID(),
      mode: "warn",
      reason: "Synthetic margin policy",
    });
    const marginWarning = await review({
      ...rule,
      value: { ...rule.value, tiers: [{ minimum: "10", net: "80" }] },
    });
    expect(marginWarning).toMatchObject({
      outcome: "warning",
      reason: "SALES_MARGIN_WARNING_CONFIRMATION_REQUIRED",
      requiresCalculation: true,
      evidence: {
        reviewed: [
          {
            articleId: inheriting,
            terms: [
              { kind: "base", margin: "pass" },
              { kind: "breakpoint", margin: "warning" },
            ],
          },
        ],
      },
    });
    expect(await countRule()).toBe(0);

    await send(`${pricing}/articles/${inheriting}/variant-policy`, {
      kind: "floor",
      currency: "EUR",
      listId: null,
      mode: "inherit",
      validFrom,
      expectedVersion: null,
      requestId: randomUUID(),
      reason: "Synthetic inherited floor selection",
    });
    expect(
      await review({
        ...floor,
        ruleId: randomUUID(),
        requestId: randomUUID(),
        articleId: null,
        variantGroupId: group.id,
      }),
    ).toMatchObject({
      outcome: "blocked",
      reason: "PRICE_CHANGE_VARIANT_FLOOR_NATIVE_REVIEW_REQUIRED",
      evidence: { inheritors: [{ articleId: inheriting }] },
    });
  });
});
