import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, scoped, type DbTx } from "../../../packages/db/src/index.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import type {
  CountryRestrictions,
  ProductOperationInput,
  Recall,
} from "../../../packages/schemas/src/inventory-regulatory.ts";
import { productOperationInput } from "../../../packages/schemas/src/inventory-regulatory.ts";
import { makeAuth } from "../src/auth.ts";
import { buildServer } from "../src/server.ts";
import {
  assessProductOperation,
  assertProductOperation,
} from "../src/modules/inventory/contract.ts";

type Role = "owner" | "viewer";
type Method = "GET" | "POST" | "PUT";
type Article = { id: string; sku: string; version: number };
describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP01.7b Inventory policy and recall on PostgreSQL",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let workspaceId: string;
    let project: string;
    let neighbor: string;
    const accounts = new Map<Role, { id: string; cookie: string }>();
    let requestNo = 0;
    function call(
      method: Method,
      path: string,
      payload?: object,
      role: Role = "owner",
      projectId = project,
    ) {
      requestNo++;
      return app.inject({
        method,
        url: `/api/projects/${projectId}/inventory${path}`,
        remoteAddress: [
          198,
          20,
          Math.floor(requestNo / 250),
          (requestNo % 250) + 1,
        ].join("."),
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: accounts.get(role)!.cookie,
        },
        ...(payload ? { payload } : {}),
      });
    }
    async function ok<T>(work: ReturnType<typeof call>) {
      const response = await work;
      expect(response.statusCode, response.body).toBe(200);
      return response.json<T>();
    }
    const create = (sku: string, projectId = project) =>
      ok<Article>(
        call(
          "POST",
          "/articles",
          { sku, name: sku, baseUnitCode: "piece" },
          "owner",
          projectId,
        ),
      );
    const owner = (): Scope => ({
      workspaceId,
      projectId: project,
      userId: accounts.get("owner")!.id,
      role: "owner",
    });
    const run = <T>(fn: (tx: DbTx) => Promise<T>) =>
      scoped(workspaceId, project, fn);
    const operation = (
      article: Article,
      destinationCountry: string | null,
      action: ProductOperationInput["action"] = "dispatch",
    ): ProductOperationInput => ({
      action,
      items: [{ articleId: article.id, quantity: "1", unit: "piece" }],
      destinationCountry,
      reference: { kind: "fixture", id: randomUUID() },
    });
    const assess = (input: ProductOperationInput) =>
      run((tx) => assessProductOperation(tx, owner(), input));
    const rulesAt = (article: Article) =>
      `/articles/${article.id}/restrictions`;
    const reason = {
      startAt: null,
      endAt: null,
      source: null,
      reason: "Synthetic approved policy",
      actions: ["dispatch", "reserve"],
    };
    beforeAll(async () => {
      Object.assign(process.env, {
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_CRM: "false",
        ORBIT_FINANCE: "false",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      });
      app = await buildServer();
      for (const role of ["owner", "viewer"] as const) {
        const email = `safety-${randomUUID()}@example.invalid`;
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: { email, password, name: role },
        });
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: role === "owner" ? "198.18.92.10" : "198.18.92.11",
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(response.statusCode).toBe(200);
        const cookies = response.headers["set-cookie"];
        accounts.set(role, {
          id: user.id,
          cookie: (Array.isArray(cookies) ? cookies : [cookies])
            .map((entry) => entry!.split(";")[0])
            .join("; "),
        });
      }
      const workspace = await authDb.workspace.create({
        data: {
          name: "Synthetic safety workspace",
          members: {
            create: [...accounts].map(([role, { id }]) => ({
              userId: id,
              role,
            })),
          },
        },
      });
      workspaceId = workspace.id;
      async function addProject(name: string) {
        const { id } = await authDb.project.create({
          data: {
            workspaceId,
            name,
            language: "en",
            contentLanguages: ["en", "de", "fr"],
            members: {
              create: { userId: accounts.get("viewer")!.id, role: "viewer" },
            },
          },
        });
        await scoped(workspaceId, id, (tx) =>
          tx.projectModule.create({
            data: {
              workspaceId,
              projectId: id,
              moduleId: "inventory",
              moduleVersion: "1.0.0",
              enabled: true,
            },
          }),
        );
        return id;
      }
      project = await addProject("Safety project");
      neighbor = await addProject("Neighboring safety project");
    });

    afterAll(async () => {
      await app?.close();
      if (workspaceId)
        await authDb.workspace.delete({ where: { id: workspaceId } });
      await authDb.user.deleteMany({
        where: { id: { in: [...accounts.values()].map(({ id }) => id) } },
      });
    });

    it("checks all matching rules using destination, appends revisions and records only successful binding operations", async () => {
      const article = await create("RULE-DISPATCH");
      const blank = await assess(operation(article, null));
      expect(blank).toMatchObject({ decision: "allowed", configured: false });
      const rule = await ok<CountryRestrictions>(
        call("PUT", rulesAt(article), {
          version: article.version,
          rules: [
            { ...reason, mode: "unrestricted", countries: [] },
            { ...reason, mode: "allow", countries: ["DE", "FR"] },
            { ...reason, mode: "allow", countries: ["DE", "AT"] },
            { ...reason, mode: "deny", countries: ["FR", "AT"] },
          ],
        }),
      );
      expect(rule.activeRuleIds).toHaveLength(4);
      expect((await assess(operation(article, null))).decision).toBe(
        "incomplete",
      );
      const blocked = await assess(operation(article, "FR"));
      expect(blocked.decision).toBe("blocked");
      expect(
        blocked.issues.filter(
          ({ code }) => code === "PRODUCT_COUNTRY_RESTRICTED",
        ),
      ).toHaveLength(2);
      expect(
        (await assess(operation(article, "FR", "return_transport"))).decision,
      ).toBe("allowed");
      expect((await assess(operation(article, "FR", "label"))).decision).toBe(
        "blocked",
      );
      const request = operation(article, "DE");
      const allowed = await run((tx) =>
        assertProductOperation(tx, owner(), request),
      );
      expect(allowed).toMatchObject({
        decision: "allowed",
        configured: true,
        destinationCountry: "DE",
      });
      const evidence = await run((tx) =>
        tx.inventoryProductOperationCheck.findFirst({
          where: { referenceId: request.reference.id },
        }),
      );
      expect(evidence?.assessment).toMatchObject({
        destinationCountry: "DE",
        decision: "allowed",
      });
      expect(evidence?.assessment).toMatchObject({
        revisions: expect.arrayContaining([
          expect.objectContaining({ id: rule.rules[0]!.id, revision: "1" }),
        ]),
      });
      const invalid = await call("PUT", rulesAt(article), {
        version: rule.version,
        rules: [{ ...reason, mode: "allow", countries: [] }],
      });
      expect(invalid.statusCode).toBe(400);
      const raced = await Promise.all(
        ["DE", "AT"].map((country) =>
          call("PUT", rulesAt(article), {
            version: rule.version,
            rules: [
              {
                ...reason,
                id: rule.rules[0]!.id,
                mode: "deny",
                countries: [country],
              },
            ],
          }),
        ),
      );
      expect(raced.map((r) => r.statusCode).sort()).toEqual([200, 409]);
      const updated = raced
        .find((r) => r.statusCode === 200)!
        .json<CountryRestrictions>();
      expect(updated.rules).toMatchObject([
        { id: rule.rules[0]!.id, revision: 2 },
      ]);
      expect(
        await run((tx) =>
          tx.inventoryCountryRuleRevision.count({
            where: { articleId: article.id },
          }),
        ),
      ).toBe(8);
      expect(
        (
          await run((tx) =>
            tx.inventoryProductOperationCheck.findFirst({
              where: { referenceId: request.reference.id },
            }),
          )
        )?.assessment,
      ).toEqual(evidence?.assessment);
    });

    it("keeps overlapping recall holds independent of case closure and exposes only authorized domain traces", async () => {
      const article = await create("RECALL-STATE");
      const unrelated = await create("RECALL-UNRELATED");
      const foreign = await create("RECALL-FOREIGN", neighbor);
      const draft = {
        title: "Fixture recall",
        reason: "Synthetic evidence",
        source: null,
        effectiveAt: new Date(Date.now() - 1500).toISOString(),
        articleIds: [article.id],
      };
      const bad = await call("POST", "/recalls", {
        ...draft,
        articleIds: [article.id, foreign.id],
      });
      expect(bad.statusCode).toBe(404);
      const a = await ok<Recall>(call("POST", "/recalls", draft));
      const b = await ok<Recall>(
        call("POST", "/recalls", { ...draft, title: "Independent recall" }),
      );
      const transition = (row: Recall, action: string, note: string) =>
        ok<Recall>(
          call("POST", `/recalls/${row.id}/${action}`, {
            revision: row.revision,
            reason: note,
          }),
        );
      expect((await assess(operation(article, "DE"))).decision).toBe("allowed");
      const [opened, second] = await Promise.all([
        transition(a, "activate", "First hold"),
        transition(b, "activate", "Second hold"),
      ]);
      expect((await assess(operation(article, "DE"))).issues).toHaveLength(2);
      expect((await assess(operation(unrelated, "DE"))).decision).toBe(
        "allowed",
      );
      expect(
        (await assess(operation(article, null, "return_transport"))).decision,
      ).toBe("allowed");
      const closed = await transition(
        opened,
        "close",
        "Administrative completion",
      );
      expect(closed).toMatchObject({
        status: "closed",
        active: true,
        hold: true,
      });
      await transition(closed, "lift", "Reviewed release");
      expect((await assess(operation(article, "DE"))).issues).toEqual([
        {
          code: "PRODUCT_RECALL_HOLD",
          articleId: article.id,
          sourceId: second.id,
        },
      ]);
      await transition(second, "lift", "Independent release");
      expect((await assess(operation(article, "DE"))).decision).toBe("allowed");
      const trace = await ok<{
        scope: string;
        providers: { status: string; items: unknown[] }[];
      }>(call("GET", `/recalls/${a.id}/impact`));
      expect(trace.scope).toBe("article_only");
      expect(
        trace.providers.map(({ status, items }) => [status, items]),
      ).toEqual([
        ["unavailable", []],
        ["unavailable", []],
      ]);
      expect(
        (await call("GET", `/recalls/${a.id}`, undefined, "viewer")).statusCode,
      ).toBe(403);
      expect(
        (await call("GET", `/recalls/${a.id}`, undefined, "owner", neighbor))
          .statusCode,
      ).toBe(404);
    });

    it("serializes an effective hold with an outbound action using the server clock", async () => {
      const article = await create("RECALL-RACE");
      const recall = await ok<Recall>(
        call("POST", "/recalls", {
          title: "Delayed hold",
          reason: "Synthetic evidence",
          source: null,
          effectiveAt: new Date(Date.now() + 700).toISOString(),
          articleIds: [article.id],
        }),
      );
      await ok<Recall>(
        call("POST", `/recalls/${recall.id}/activate`, {
          revision: recall.revision,
          reason: "Scheduled activation",
        }),
      );
      const input = operation(article, "DE", "reserve");
      expect(
        productOperationInput.safeParse({
          ...input,
          asOf: "2000-01-01T00:00:00Z",
        }).success,
      ).toBe(false);
      const future = Date.parse(recall.effectiveAt);
      await new Promise((resolve) =>
        setTimeout(resolve, Math.max(0, future - Date.now() + 25)),
      );
      await expect(
        run((tx) => assertProductOperation(tx, owner(), input)),
      ).rejects.toMatchObject({ code: "PRODUCT_OPERATION_BLOCKED" });
      expect(
        await run((tx) =>
          tx.inventoryProductOperationCheck.count({
            where: { referenceId: input.reference.id },
          }),
        ),
      ).toBe(0);
    });
  },
);
