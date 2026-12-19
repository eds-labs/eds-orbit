import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import {
  salesCostProposalPage,
  salesCostWatchView,
} from "../../../packages/schemas/src/sales-cost-proposals.ts";
import { makeAuth } from "../src/auth.ts";
import { buildServer } from "../src/server.ts";
import { salesPricingScheduler } from "../src/modules/sales/cost-proposal-scheduler.ts";

const day = "2026-01-01";
const path = "/sales/pricing/cost-proposals";
const listId = randomUUID();
const roles = ["owner", "editor"] as const;
type Role = (typeof roles)[number];

describe.skipIf(
  !process.env.TEST_DATABASE_URL || !process.env.TEST_AUTH_DATABASE_URL,
)("PR05 cost proposals", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let workspaceId: string;
  let projectId: string;
  let sibling: string;
  const accounts = new Map<Role, { id: string; cookie: string }>();

  beforeAll(async () => {
    vi.stubEnv("ORBIT_MODULES", "true");
    vi.stubEnv("ORBIT_MODULE_ROLES", "true");
    vi.stubEnv("ORBIT_INVENTORY", "true");
    vi.stubEnv("ORBIT_SALES", "true");
    vi.stubEnv("ORBIT_PURCHASING", "true");
    vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "internal");
    vi.stubEnv("EXECUTION_MODE", "test");
    vi.stubEnv("ENABLE_EXTERNAL_WRITES", "false");
    app = await buildServer();
    for (const [index, role] of roles.entries()) {
      const credentials = {
        email: `pr05-${randomUUID()}@example.invalid`,
        password: randomBytes(24).toString("base64url"),
        name: `Synthetic cost proposal ${role}`,
      };
      const { user } = await makeAuth().api.signUpEmail({ body: credentials });
      const response = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        remoteAddress: `198.18.96.${index + 10}`,
        headers: { origin: process.env.APP_ORIGIN! },
        payload: credentials,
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
          name: "Synthetic cost change tests",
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
          timezone: "UTC",
          members: {
            create: [{ userId: accounts.get("editor")!.id, role: "editor" }],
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
    projectId = await project("Cost proposals");
    sibling = await project("Isolated project");
    await success(
      call("POST", "/sales/pricing/lists/publish", {
        listId,
        requestId: randomUUID(),
        expectedVersion: null,
        archived: false,
        code: "PR05-COST-TEST",
        name: "Synthetic sales prices",
        currency: "EUR",
        standard: true,
        validFrom: day,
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
    method: "GET" | "POST" | "PUT",
    route: string,
    payload?: object,
    who: Role = "owner",
    project = projectId,
  ) {
    return app.inject({
      method,
      url: `/api/projects/${project}${route}`,
      remoteAddress: `198.18.97.${who === "owner" ? 11 : 12}`,
      headers: {
        origin: process.env.APP_ORIGIN!,
        cookie: accounts.get(who)!.cookie,
      },
      ...(payload && { payload }),
    });
  }

  async function success<T>(request: ReturnType<typeof call>) {
    const result = await request;
    expect(result.statusCode, result.body).toBe(200);
    return result.json<T>();
  }

  async function article(
    options: { set?: boolean; project?: string; taxClassId?: string } = {},
  ) {
    return (
      await success<{ id: string }>(
        call(
          "POST",
          "/inventory/articles",
          {
            sku: randomUUID(),
            name: "Synthetic offer article",
            baseUnitCode: "piece",
            activate: !options.set,
            master: {
              ...(options.set && { articleType: "bundle" }),
              ...(options.taxClassId && { taxClassId: options.taxClassId }),
            },
          },
          "owner",
          options.project,
        ),
      )
    ).id;
  }

  function manual(id: string, net: string, expectedVersion = 0) {
    return success(
      call("POST", `/purchasing/articles/${id}/cost-basis/manual`, {
        requestId: randomUUID(),
        expectedVersion,
        currency: "EUR",
        unitCode: "piece",
        effectiveOn: day,
        net,
        reason: "Synthetic accepted purchase cost",
      }),
    );
  }

  function price(
    articleId: string | null,
    net: string,
    variantGroupId?: string,
  ) {
    return success<{ id: string; ruleId: string }>(
      call("POST", "/sales/pricing/rules/publish", {
        ruleId: randomUUID(),
        expectedVersion: null,
        requestId: randomUUID(),
        archived: false,
        scope: "list",
        articleId,
        ...(variantGroupId && { variantGroupId }),
        unitCode: "piece",
        currency: "EUR",
        priority: 0,
        listId,
        customerId: null,
        groupId: null,
        validFrom: day,
        validUntil: null,
        value: {
          kind: "price",
          net,
          campaign: false,
          combinable: true,
          convert: false,
        },
      }),
    );
  }

  function definition(articleId: string) {
    return {
      articleId,
      listId,
      currency: "EUR",
      unit: "piece",
      enabled: true,
      expectedVersion: null,
      reason: "Review material cost changes",
      requestId: randomUUID(),
      settings: {
        quantity: "1",
        costBasis: "manual",
        strategy: { kind: "targetMargin", basisPoints: 2000 },
        rounding: "none",
      },
    };
  }

  async function watch(articleId: string) {
    return salesCostWatchView.parse(
      await success(call("POST", `${path}/watches`, definition(articleId))),
    );
  }

  async function history(id: string) {
    return salesCostProposalPage.parse(
      await success(call("GET", `${path}?watchId=${id}`)),
    ).items;
  }

  it("detects an authoritative 40 to 50 cost change, deduplicates rechecks, and leaves the active price untouched", async () => {
    const id = await article();
    await manual(id, "40");
    const originalRule = await price(id, "55");
    const payload = definition(id);
    const configured = salesCostWatchView.parse(
      await success(call("POST", `${path}/watches`, payload)),
    );
    expect(
      await success(call("POST", `${path}/watches`, payload)),
    ).toMatchObject({ id: configured.id, version: 1 });
    expect(
      (
        await call("POST", `${path}/watches`, {
          ...payload,
          reason: "Changed replay",
        })
      ).statusCode,
    ).toBe(409);
    expect(await history(configured.id)).toEqual([]);

    await manual(id, "50", 1);
    const at = new Date(Date.parse(configured.nextCheckAt!) + 100);
    const sweep = () =>
      scoped(workspaceId, projectId, (tx) =>
        salesPricingScheduler.sweep(
          tx,
          { workspaceId, projectId, userId: "worker", role: "owner" },
          at,
        ),
      );
    const results = await Promise.all([sweep(), sweep()]);
    expect(results.map(({ queued }) => queued).sort()).toEqual([0, 1]);
    expect(await history(configured.id)).toMatchObject([
      {
        previousCost: { status: "available", net: "40.000000" },
        cost: { status: "available", net: "50.000000" },
        previousNet: "55.00",
        deltaNet: "7.500000",
        source: "own",
        sourceRuleId: originalRule.ruleId,
        sourceRuleVersion: 1,
        proposal: { status: "ready", net: "62.50", unroundedNet: "62.500000" },
      },
    ]);
    const invisibleRows = await scoped(workspaceId, sibling, async (tx) => ({
      watch: await tx.salesCostWatch.findFirst({
        where: { id: configured.id },
      }),
      proposals: await tx.salesCostProposal.findMany({
        where: { watchId: configured.id },
      }),
    }));
    expect(invisibleRows).toEqual({ watch: null, proposals: [] });
    const [grants] = await scoped(
      workspaceId,
      projectId,
      (tx) =>
        tx.$queryRaw<{ append: boolean; update: boolean; remove: boolean }[]>`
        SELECT has_table_privilege(current_user, '"SalesCostProposal"', 'INSERT') AS append,
               has_table_privilege(current_user, '"SalesCostProposal"', 'UPDATE') AS update,
               has_table_privilege(current_user, '"SalesCostProposal"', 'DELETE') AS remove
      `,
    );
    expect(grants).toEqual({ append: true, update: false, remove: false });
    const quote = await success(
      call("POST", "/sales/pricing/quote", {
        articleId: id,
        currency: "EUR",
        quantity: "1",
        unit: "piece",
        on: day,
      }),
    );
    expect(quote).toMatchObject({ unitNet: "55.00" });
    expect(
      await success(
        call("GET", `/sales/pricing/rules/${originalRule.ruleId}/history`),
      ),
    ).toMatchObject({
      items: [{ id: originalRule.id, version: 1 }],
    });
    const roleDenied = await call(
      "GET",
      `${path}?watchId=${configured.id}`,
      undefined,
      "editor",
    );
    expect(roleDenied.statusCode).toBe(403);
    expect(roleDenied.body).not.toContain("62.50");
    expect(
      (
        await call(
          "GET",
          `${path}?watchId=${configured.id}`,
          undefined,
          "owner",
          sibling,
        )
      ).statusCode,
    ).toBe(404);

    await scoped(workspaceId, projectId, (tx) =>
      tx.projectModule.updateMany({
        where: { workspaceId, projectId, moduleId: "purchasing" },
        data: { enabled: false },
      }),
    );
    try {
      expect(
        (await call("GET", `${path}?watchId=${configured.id}`)).statusCode,
      ).toBe(404);
    } finally {
      await scoped(workspaceId, projectId, (tx) =>
        tx.projectModule.updateMany({
          where: { workspaceId, projectId, moduleId: "purchasing" },
          data: { enabled: true },
        }),
      );
    }
  });

  it("uses a component cost change for the same published set and leaves incomplete costs unavailable", async () => {
    const taxClass = await success<{ id: string }>(
      call("POST", "/inventory/tax-classes", {
        code: "PR05-SET",
        name: "Synthetic set tax class",
      }),
    );
    const part = await article({ taxClassId: taxClass.id });
    const kit = await article({ set: true, taxClassId: taxClass.id });
    const articlePath = `/inventory/articles/${kit}`;
    const draft = await success<{
      versions: { status: string; revision: number }[];
    }>(
      call("PUT", `${articlePath}/bom`, {
        description: null,
        validUntil: null,
        components: [
          { articleId: part, quantity: "2", unitCode: "piece", note: null },
        ],
      }),
    );
    await success(
      call("POST", `${articlePath}/bom/activate`, {
        version: draft.versions.find(({ status }) => status === "draft")!
          .revision,
      }),
    );
    const detail = await success<{ version: number }>(call("GET", articlePath));
    await success(
      call("POST", `${articlePath}/lifecycle`, {
        target: "active",
        version: detail.version,
      }),
    );
    await price(kit, "53");
    const configured = await watch(kit);
    const checkPath = `${path}/watches/${configured.id}/check`;
    expect(configured.lastIssue).toBe("incomplete_components");
    await manual(part, "20");
    expect(await success(call("POST", checkPath, {}))).toMatchObject({
      proposal: null,
    });
    await manual(part, "25", 1);
    expect(await success(call("POST", checkPath, {}))).toMatchObject({
      proposal: {
        set: {
          version: 1,
          components: [
            { articleId: part, quantityPerSet: 2, lineCostNet: "50.000000" },
          ],
        },
        proposal: { net: "62.50" },
      },
    });
    expect(await success(call("POST", checkPath, {}))).toMatchObject({
      proposal: null,
    });
    expect(await history(configured.id)).toHaveLength(1);
  });

  it("identifies inherited variant price provenance without sharing parent purchase costs", async () => {
    const taxonomy = await success<{ id: string }>(
      call("POST", "/inventory/attribute-groups", {
        code: "PR05_COST",
        name: "Cost variant attributes",
      }),
    );
    const axis = await success<{ id: string }>(
      call("POST", "/inventory/attributes", {
        code: "PR05_COST_AXIS",
        name: "Cost variant axis",
        groupId: taxonomy.id,
        kind: "single",
        variantAxis: true,
      }),
    );
    const choice = await success<{ id: string }>(
      call("POST", `/inventory/attributes/${axis.id}/options`, {
        code: "A",
        name: "Variant A",
      }),
    );
    const { group } = await success<{ group: { id: string; version: number } }>(
      call("POST", "/inventory/variant-groups", {
        code: "PR05_COST_VARIANTS",
        name: "Cost variants",
        baseUnitCode: "piece",
        axisIds: [axis.id],
      }),
    );
    const result = await success<{ variants: { articleId: string }[] }>(
      call("POST", `/inventory/variant-groups/${group.id}/apply`, {
        version: group.version,
        activate: true,
        variants: [{ sku: "PR05-COST-VARIANT-A", optionIds: [choice.id] }],
      }),
    );
    const child = result.variants[0]!.articleId;
    await price(null, "55", group.id);
    await success(
      call("POST", `/sales/pricing/articles/${child}/variant-policy`, {
        requestId: randomUUID(),
        currency: "EUR",
        listId,
        kind: "price",
        mode: "inherit",
        validFrom: day,
        expectedVersion: null,
        reason: "Use group pricing for this variant",
      }),
    );
    await manual(child, "40");
    const configured = await watch(child);
    await manual(child, "50", 1);
    expect(
      await success(call("POST", `${path}/watches/${configured.id}/check`, {})),
    ).toMatchObject({
      proposal: {
        articleId: child,
        source: "inherited",
        previousNet: "55.00",
        proposal: { net: "62.50" },
      },
    });
    expect(await history(configured.id)).toHaveLength(1);
  });
});
