import { randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import type {
  RelationKind,
  RelationTarget,
  RelationView,
} from "../../../packages/schemas/src/inventory-relations.ts";
import { makeAuth } from "../src/auth.ts";
import { buildServer } from "../src/server.ts";

type Method = "GET" | "POST" | "PATCH" | "PUT";
type Article = {
  id: string;
  sku: string;
  version: number;
  positions: { id: string }[];
};
type Link = {
  kind: RelationKind;
  targetId: string;
  active: boolean;
  note: string | null;
};
const relation = (
  kind: RelationKind,
  targetId: string,
  note: string | null = null,
): Link => ({ kind, targetId, active: true, note });
const out = (id: string) => `/articles/${id}/relations`;
const groupPath = (id: string) => `/variant-groups/${id}/relations`;

function edit(view: RelationView, entries: Link[], overrides?: object) {
  return {
    version: view.version,
    groupVersion: view.groupVersion,
    entries,
    replaceKinds: view.replaceKinds,
    exclusions: view.exclusions,
    ...overrides,
  };
}

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP01.6b scoped Inventory article relations",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let workspaceId: string;
    let project: string;
    let other: string;
    const accounts = new Map<string, { id: string; cookie: string }>();
    let requestNo = 0;
    const call = (
      method: Method,
      path: string,
      payload?: object,
      who = "owner",
      projectId = project,
    ) => {
      const request = requestNo++;
      return app.inject({
        method,
        url: `/api/projects/${projectId}/inventory${path}`,
        remoteAddress: [
          198,
          19,
          Math.floor(request / 250),
          (request % 250) + 1,
        ].join("."),
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: accounts.get(who)!.cookie,
        },
        ...(payload ? { payload } : {}),
      });
    };
    async function ok<T>(request: ReturnType<typeof call>) {
      const response = await request;
      expect(response.statusCode, response.body).toBe(200);
      return response.json<T>();
    }
    async function fails(
      request: ReturnType<typeof call>,
      status: number,
      code: string,
    ) {
      const response = await request;
      expect(response.statusCode, response.body).toBe(status);
      expect(response.json()).toMatchObject({ error: { code } });
    }
    const create = (sku: string, inputs: object = {}, projectId = project) =>
      ok<Article>(
        call(
          "POST",
          "/articles",
          {
            sku,
            name: sku,
            baseUnitCode: "piece",
            activate: true,
            ...inputs,
          },
          "owner",
          projectId,
        ),
      );
    const read = (path: string) => ok<RelationView>(call("GET", path));
    const save = (path: string, entries: Link[], overrides?: object) =>
      read(path).then((view) =>
        ok<RelationView>(call("PUT", path, edit(view, entries, overrides))),
      );

    beforeAll(async () => {
      Object.assign(process.env, {
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        ORBIT_FINANCE: "false",
        ORBIT_CRM: "false",
        ORBIT_SALES: "false",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      });
      app = await buildServer();
      for (const [index, role] of ["owner", "viewer"].entries()) {
        const email = `relations-${randomUUID()}@example.invalid`;
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: { email, password, name: role },
        });
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.92.${index + 10}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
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
      const workspace = await authDb.workspace.create({
        data: {
          name: "Synthetic article-relations workspace",
          members: {
            create: [...accounts].map(([role, user]) => ({
              userId: user.id,
              role,
            })),
          },
        },
      });
      workspaceId = workspace.id;
      async function addProject() {
        const p = await authDb.project.create({
          data: {
            workspaceId,
            name: "Article relations fixture",
            timezone: "Europe/Berlin",
            members: {
              create: [{ userId: accounts.get("viewer")!.id, role: "viewer" }],
            },
          },
        });
        await scoped(workspaceId, p.id, (tx) =>
          tx.projectModule.create({
            data: {
              workspaceId,
              projectId: p.id,
              moduleId: "inventory",
              moduleVersion: "1.0.0",
              enabled: true,
            },
          }),
        );
        return p.id;
      }
      project = await addProject();
      other = await addProject();
    });

    afterAll(async () => {
      await app?.close();
      if (workspaceId)
        await authDb.workspace.deleteMany({ where: { id: workspaceId } });
      await authDb.user.deleteMany({
        where: { id: { in: [...accounts.values()].map(({ id }) => id) } },
      });
    });

    it("keeps direction, reciprocal alternatives, compatibility and the existing successor contract distinct", async () => {
      const [a, b, c] = await Promise.all([
        create("LINK-ALPHA"),
        create("LINK-BETA"),
        create("LINK-GAMMA"),
      ]);
      const initial = await save(out(a.id), [
        relation("accessory", b.id, "Internal fixture"),
        relation("cross_sell", b.id),
        relation("spare_part", b.id),
        relation("alternative", b.id),
        relation("up_sell", c.id),
        relation("compatible", b.id),
      ]);
      expect(initial.items).toHaveLength(5);
      expect(
        initial.items.filter((item) => item.target.id === b.id),
      ).toHaveLength(4);
      const accessory = initial.own.find((row) => row.kind === "accessory")!;
      expect(
        (await read(`${out(b.id)}?direction=incoming&kind=accessory`)).items,
      ).toMatchObject([
        {
          id: accessory.id,
          kind: "accessory",
          sourceId: a.id,
          target: { id: a.id },
        },
      ]);
      expect((await read(`${out(b.id)}?kind=alternative`)).items).toEqual([]);
      await save(out(b.id), [
        relation("compatible", a.id),
        relation("compatible", c.id),
        relation("alternative", a.id),
      ]);
      expect((await read(`${out(b.id)}?kind=alternative`)).items).toMatchObject(
        [{ target: { id: a.id } }],
      );
      const reverse = await read(`${out(b.id)}?direction=compatibility`);
      const compatId = initial.own.find((row) => row.kind === "compatible")!.id;
      expect(reverse.items).toMatchObject([
        { id: compatId, target: { id: a.id } },
        { target: { id: c.id } },
      ]);
      expect(
        (await read(`${out(c.id)}?direction=compatibility`)).items,
      ).toMatchObject([{ target: { id: b.id } }]);
      expect(
        (await read(`${out(a.id)}?direction=compatibility`)).items,
      ).toMatchObject([{ target: { id: b.id } }]);
      const version = (await read(out(a.id))).version;
      await ok(
        call("PATCH", `/articles/${a.id}`, {
          version,
          master: { successorArticleId: b.id },
        }),
      );
      expect((await read(`${out(a.id)}?kind=successor`)).items).toMatchObject([
        { origin: "successor", target: { id: b.id } },
      ]);
      const bVersion = (await read(out(b.id))).version;
      await fails(
        call("PATCH", `/articles/${b.id}`, {
          version: bVersion,
          master: { successorArticleId: a.id },
        }),
        409,
        "ARTICLE_SUCCESSOR_CYCLE",
      );
      const paged = await Promise.all(
        [1, 2, 3].map((page) =>
          read(
            `${out(b.id)}?direction=incoming&pageSize=2&page=${page}&q=ALPHA`,
          ),
        ),
      );
      expect(paged.map((view) => view.total)).toEqual([5, 5, 5]);
      expect(
        new Set(paged.flatMap((view) => view.items.map((row) => row.kind)))
          .size,
      ).toBe(5);
      const archived = await ok<Article>(call("GET", `/articles/${c.id}`));
      await ok(
        call("POST", `/articles/${c.id}/lifecycle`, {
          version: archived.version,
          target: "archived",
        }),
      );
      expect((await read(`${out(a.id)}?kind=up_sell`)).items).toMatchObject([
        {
          target: {
            id: c.id,
            lifecycle: "archived",
            saleBlocked: "ARTICLE_NOT_OPERATIONAL",
          },
        },
      ]);
    });

    it("resolves live group defaults with typed exclusions, explicit replacement, provenance and self suppression", async () => {
      const axisGroup = await ok<Article>(
        call("POST", "/attribute-groups", {
          code: "REL-AXES",
          name: "Relation fixture axes",
        }),
      );
      const axis = await ok<Article>(
        call("POST", "/attributes", {
          groupId: axisGroup.id,
          code: "REL-MODEL",
          name: "Model",
          kind: "single",
          variantAxis: true,
        }),
      );
      const optionIds: string[] = [];
      for (const code of ["ONE", "TWO", "THREE"])
        optionIds.push(
          (
            await ok<Article>(
              call("POST", `/attributes/${axis.id}/options`, {
                code,
                name: code,
              }),
            )
          ).id,
        );
      const { group } = await ok<{ group: Article }>(
        call("POST", "/variant-groups", {
          code: "REL-FAMILY",
          name: "Relation family",
          baseUnitCode: "piece",
          axisIds: [axis.id],
        }),
      );
      const apply = (optionIds: string[], version: number, skus: string[]) =>
        ok<{ variants: { articleId: string }[] }>(
          call("POST", `/variant-groups/${group.id}/apply`, {
            activate: true,
            version,
            variants: optionIds.map((id, i) => ({
              optionIds: [id],
              sku: skus[i],
            })),
          }),
        );
      const { variants } = await apply(optionIds.slice(0, 2), group.version, [
        "REL-ONE",
        "REL-TWO",
      ]);
      const [a, b] = variants.map((row) => row.articleId) as [string, string];
      const target = await create("REL-ACCESSORY");
      const concrete = await create("REL-CONCRETE");
      const general = [
        relation("accessory", target.id, "Group text"),
        relation("cross_sell", target.id),
        relation("up_sell", a),
      ];
      const preGroup = await read(out(a));
      const groupVersion = await save(groupPath(group.id), general);
      await fails(
        call("PUT", out(a), edit(preGroup, [])),
        409,
        "INVENTORY_RELATION_VERSION_CONFLICT",
      );
      const view = await read(out(a));
      expect(view.suppressedSelfKinds).toEqual(["up_sell"]);
      expect(view.items).toMatchObject([
        { kind: "accessory", origin: "group", target: { id: target.id } },
        { kind: "cross_sell" },
      ]);
      expect((await read(`${out(b)}?kind=up_sell`)).items).toMatchObject([
        { origin: "group", target: { id: a } },
      ]);
      const invalid = edit(groupVersion, [relation("spare_part", target.id)]);
      await fails(
        call("PUT", groupPath(group.id), invalid),
        422,
        "INVENTORY_RELATION_GROUP_KIND",
      );
      const exclusion = [{ kind: "accessory", targetId: target.id }];
      const own = [
        relation("accessory", target.id, "Own text"),
        relation("spare_part", concrete.id),
        relation("alternative", concrete.id),
        relation("compatible", concrete.id),
      ];
      expect(
        (await save(out(a), own, { exclusions: exclusion })).items[0],
      ).toMatchObject({ origin: "own", note: "Own text" });
      const rules = await save(out(a), own.slice(1));
      expect(rules.items.map((row) => row.kind)).toEqual([
        "alternative",
        "cross_sell",
        "spare_part",
      ]);
      expect(
        (await read(`${out(target.id)}?direction=incoming&kind=accessory`))
          .items,
      ).toMatchObject([{ sourceId: b }]);
      const linkId = groupVersion.own.find(
        (row) => row.kind === "accessory",
      )!.id;
      await save(groupPath(group.id), general.slice(1));
      const restored = await save(groupPath(group.id), [
        relation("accessory", target.id, "Recreated text"),
        ...general.slice(1),
      ]);
      expect(restored.own.find((row) => row.kind === "accessory")!.id).toBe(
        linkId,
      );
      expect((await read(out(a))).exclusions).toEqual(exclusion);
      expect((await read(`${out(a)}?kind=accessory`)).items).toEqual([]);
      await save(out(a), own.slice(1), {
        exclusions: [],
        replaceKinds: ["accessory"],
      });
      expect((await read(`${out(a)}?kind=accessory`)).items).toEqual([]);
      await save(out(a), own.slice(1), { replaceKinds: [] });
      expect((await read(`${out(a)}?kind=accessory`)).items).toMatchObject([
        { origin: "group", note: "Recreated text" },
      ]);
      const third = await apply(
        optionIds.slice(2),
        (await read(groupPath(group.id))).version,
        ["REL-THREE"],
      );
      const newId = third.variants[0]!.articleId;
      expect((await read(out(newId))).items.map((row) => row.kind)).toEqual([
        "accessory",
        "cross_sell",
        "up_sell",
      ]);
      expect((await read(`${out(newId)}?direction=compatibility`)).total).toBe(
        0,
      );
    });

    it("serializes concurrent pair edits and rejects duplicates and cross-project batches atomically", async () => {
      const [a, b, foreign] = await Promise.all([
        create("RACE-A"),
        create("RACE-B"),
        create("RACE-FOREIGN", {}, other),
      ]);
      const before = await Promise.all([read(out(a.id)), read(out(b.id))]);
      const attempts = await Promise.all([
        call(
          "PUT",
          out(a.id),
          edit(before[0]!, [relation("compatible", b.id)]),
        ),
        call(
          "PUT",
          out(b.id),
          edit(before[1]!, [relation("compatible", a.id)]),
        ),
      ]);
      expect(attempts.map(({ statusCode }) => statusCode).sort()).toEqual([
        200, 409,
      ]);
      const [aLinks, bLinks] = await Promise.all([
        read(`${out(a.id)}?direction=compatibility`),
        read(`${out(b.id)}?direction=compatibility`),
      ]);
      expect(aLinks.items[0]?.id).toBe(bLinks.items[0]?.id);
      await fails(
        call(
          "PUT",
          out(a.id),
          edit(aLinks, [
            relation("accessory", b.id),
            relation("accessory", b.id),
          ]),
        ),
        422,
        "INVENTORY_RELATION_DUPLICATE",
      );
      await fails(
        call(
          "PUT",
          out(a.id),
          edit(aLinks, [
            relation("accessory", b.id),
            relation("alternative", foreign.id),
          ]),
        ),
        404,
        "NOT_FOUND",
      );
      await fails(
        call("PUT", out(a.id), edit(aLinks, [relation("accessory", a.id)])),
        422,
        "INVENTORY_RELATION_SELF",
      );
      expect((await read(`${out(a.id)}?direction=compatibility`)).version).toBe(
        aLinks.version,
      );
      expect((await read(`${out(a.id)}?kind=accessory`)).total).toBe(0);
      await fails(call("GET", out(foreign.id)), 404, "NOT_FOUND");
      await fails(
        call("GET", out(a.id), undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      const results = await ok<{ items: RelationTarget[]; total: number }>(
        call("GET", "/relation-targets?q=RACE-FOREIGN"),
      );
      expect(results).toMatchObject({ items: [], total: 0 });
      const [low, high] = [a.id, b.id].sort();
      const pair = {
        id: randomUUID(),
        workspaceId,
        projectId: project,
        sourceArticleId: low,
        targetArticleId: high,
        kind: "compatible",
        createdBy: accounts.get("owner")!.id,
        updatedBy: accounts.get("owner")!.id,
      };
      await expect(
        scoped(workspaceId, project, (tx) =>
          tx.inventoryArticleRelation.create({ data: pair }),
        ),
      ).rejects.toMatchObject({ code: "P2002" });
      await expect(
        scoped(workspaceId, project, (tx) =>
          tx.inventoryArticleRelation.create({
            data: { ...pair, sourceArticleId: high, targetArticleId: low },
          }),
        ),
      ).rejects.toThrow();
      expect(
        await scoped(workspaceId, other, (tx) =>
          tx.inventoryArticleRelation.count({
            where: { id: aLinks.items[0]!.id },
          }),
        ),
      ).toBe(0);
    });

    it("reads authorized location balances without writing stock or losing stable archive identities", async () => {
      const [source, target] = await Promise.all([
        create("SNAPSHOT-SOURCE"),
        create("SNAPSHOT-TARGET", { location: "LINK-WAREHOUSE" }),
      ]);
      await ok(
        call("POST", `/items/${target.positions[0]!.id}/movements`, {
          externalKey: randomUUID(),
          kind: "receipt",
          delta: 9,
          reason: "Synthetic relation fixture",
        }),
      );
      const state = () =>
        scoped(workspaceId, project, async (tx) => ({
          positions: await tx.financeStockItem.findMany({
            where: { projectId: project },
            orderBy: { id: "asc" },
          }),
          movements: await tx.financeStockMovement.findMany({
            where: { projectId: project },
            orderBy: { id: "asc" },
          }),
          sets: await tx.inventorySetComponent.findMany({
            where: { projectId: project },
          }),
        }));
      const before = await state();
      const saved = await save(out(source.id), [
        relation("accessory", target.id),
      ]);
      expect(saved.items[0]?.target.available).toBeNull();
      expect(
        (await read(`${out(source.id)}?location=LINK-WAREHOUSE`)).items[0]
          ?.target.available,
      ).toBe(9);
      const archived = await save(out(source.id), []);
      expect(archived.items).toEqual([]);
      expect(archived.own).toMatchObject([
        { id: saved.own[0]!.id, active: false },
      ]);
      expect(
        (await save(out(source.id), [relation("accessory", target.id)])).own,
      ).toMatchObject([{ id: saved.own[0]!.id, active: true }]);
      expect(await state()).toEqual(before);
    });

    it.skipIf(!process.env.ORBIT_AP016B_RELATION_BENCHMARK)(
      "measures stable authorized paging over representative relationship lists",
      async () => {
        const source = await create("PAGING-SOURCE");
        const fixture = Array.from({ length: 64 }, (_, i) => ({
          id: randomUUID(),
          workspaceId,
          projectId: project,
          name: `Paged target ${i}`,
          sku: `PAGED-${i}`,
          unit: "piece",
          baseUnitCode: "piece",
        }));
        await scoped(workspaceId, project, (tx) =>
          tx.inventoryArticle.createMany({ data: fixture }),
        );
        await save(
          out(source.id),
          fixture.flatMap((article, i) => [
            relation("accessory", article.id),
            ...(i % 4 === 0 ? [relation("cross_sell", article.id)] : []),
          ]),
        );
        const timings: number[] = [];
        for (let iteration = 0; iteration < 3; iteration++) {
          const seen = new Set<string>();
          for (let page = 1; page <= 4; page++) {
            const start = performance.now();
            const result = await read(
              `${out(source.id)}?kind=accessory&pageSize=16&page=${page}&q=Paged target`,
            );
            timings.push(performance.now() - start);
            expect(result.total).toBe(64);
            for (const item of result.items) seen.add(item.target.id);
          }
          expect(seen).toEqual(new Set(fixture.map(({ id }) => id)));
        }
        timings.sort((a, b) => a - b);
        writeFileSync(
          process.env.ORBIT_AP016B_RELATION_BENCHMARK!,
          JSON.stringify(
            {
              targets: 64,
              relations: 80,
              sampleCount: 12,
              pageSize: 16,
              medianMs: (timings[5]! + timings[6]!) / 2,
              maxMs: timings.at(-1),
            },
            null,
            2,
          ),
        );
      },
      30_000,
    );
  },
);
