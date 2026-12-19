import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped, scopedRead } from "../../../packages/db/src/index.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import type {
  SalesPriceListInput,
  SalesPriceRuleInput,
} from "../../../packages/schemas/src/sales-pricing.ts";
import { makeAuth } from "../src/auth.ts";
import { buildServer } from "../src/server.ts";
import {
  COMMERCE_PRICING_READ,
  createApiKey,
  revokeApiKey,
} from "../src/platform/api-keys/keys.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { SALES_COMMERCE_PRICE_CHANGED } from "../src/modules/sales/commerce-pricing-events.ts";
import {
  publishPriceList,
  publishPriceRule,
} from "../src/modules/sales/pricing-store.ts";
import * as contributions from "../src/platform/modules/contributions.ts";

const enabled = Boolean(
  process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL,
);
const BASE = "/api/v1/sales/commerce-pricing";
const ON = "2026-12-19";
const EFFECTIVE = {
  validFrom: "2026-01-01",
  validUntil: null,
  archived: false,
} as const;

describe.skipIf(!enabled)(
  "Commerce v1 pricing delivery and committed pricing events",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let ownerId: string;
    let project: Scope;
    let foreign: Scope;
    let articleId: string;
    let foreignArticleId: string;
    const channelId = randomUUID();
    const foreignChannelId = randomUUID();
    const standard = list("STANDARD", true);
    const partner = list("PARTNER", false);
    const privateList = list("PRIVATE", false);
    const foreignList = list("FOREIGN", false);
    let neutralToken: string;
    let selectedToken: string;
    let channelToken: string;
    let wrongScopeToken: string;
    let partnerRule: SalesPriceRuleInput;
    let selectedRevision: string;
    let channelRevision: string;
    let channelAvailable = true;

    function list(code: string, standard: boolean): SalesPriceListInput {
      return {
        ...EFFECTIVE,
        code,
        name: "Synthetic " + code,
        currency: "EUR",
        standard,
        listId: randomUUID(),
        requestId: randomUUID(),
        expectedVersion: null,
      };
    }
    function rule(
      listId: string,
      id: string,
      net: string,
      selectedChannel?: string,
    ): SalesPriceRuleInput {
      return {
        ...EFFECTIVE,
        ruleId: randomUUID(),
        requestId: randomUUID(),
        expectedVersion: null,
        scope: "list",
        articleId: id,
        listId,
        currency: "EUR",
        unitCode: "piece",
        customerId: null,
        groupId: null,
        priority: 0,
        value: {
          kind: "price",
          net,
          campaign: false,
          combinable: false,
          convert: false,
          ...(selectedChannel && { channelId: selectedChannel }),
        },
      };
    }
    const inProject = <T>(scope: Scope, fn: Parameters<typeof scoped<T>>[2]) =>
      scoped(scope.workspaceId, scope.projectId, fn);
    const call = (path: string, token?: string, payload?: object) =>
      app.inject({
        method: payload ? "POST" : "GET",
        remoteAddress: "198.18.96.179",
        url: BASE + path,
        headers: token ? { authorization: `Bearer ${token}` } : {},
        ...(payload && { payload }),
      });
    const quote = (token?: string, input: object = {}) =>
      call("/quote", token, {
        articleId,
        on: ON,
        quantity: "1",
        currency: "EUR",
        unit: "piece",
        ...input,
      });
    const lists = (token?: string, extras = "") =>
      call(`/lists?on=${ON}&currency=EUR${extras}`, token);
    const events = (scope: Scope) =>
      scopedRead(scope.workspaceId, scope.projectId, (tx) =>
        tx.domainEvent.findMany({
          where: { type: SALES_COMMERCE_PRICE_CHANGED },
          orderBy: { createdAt: "asc" },
        }),
      );

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_API_V1: "true",
        ORBIT_MODULES: "true",
        ORBIT_SALES: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_CMS: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }))
        vi.stubEnv(key, value);
      vi.spyOn(
        contributions,
        "registeredCommerceSalesChannels",
      ).mockReturnValue(async (_tx, scope, ids) => {
        const owned =
          scope.projectId === project.projectId ? channelId : foreignChannelId;
        return new Set(
          channelAvailable ? ids.filter((id) => id === owned) : [],
        );
      });
      app = await buildServer();
      const email = `commerce-${randomUUID()}@example.invalid`;
      const password = randomBytes(24).toString("base64url");
      const { user } = await makeAuth().api.signUpEmail({
        body: { email, password, name: "Synthetic Commerce Owner" },
      });
      ownerId = user.id;
      const origin = process.env.APP_ORIGIN!;
      const signIn = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        headers: { origin },
        payload: { email, password },
      });
      expect(signIn.statusCode).toBe(200);
      const cookies = signIn.headers["set-cookie"];
      const cookie = (Array.isArray(cookies) ? cookies : [cookies])
        .map((value) => value!.split(";")[0])
        .join("; ");
      async function setup() {
        const { id: workspaceId } = await authDb.workspace.create({
          data: {
            name: "Synthetic pricing handoff",
            members: { create: [{ userId: ownerId, role: "owner" }] },
          },
        });
        const { id: projectId } = await authDb.project.create({
          data: { workspaceId, name: "Synthetic commerce prices" },
        });
        const scope = {
          projectId,
          workspaceId,
          userId: ownerId,
          role: "owner",
        } as const;
        await inProject(scope, (tx) =>
          tx.projectModule.createMany({
            data: ["sales", "inventory"].map((moduleId) => ({
              moduleId,
              moduleVersion: "1.0.0",
              workspaceId,
              projectId,
              enabled: true,
            })),
          }),
        );
        const article = await app.inject({
          method: "POST",
          url: `/api/projects/${projectId}/inventory/articles`,
          headers: { origin, cookie },
          payload: {
            sku: "COMMERCE-FIXTURE",
            name: "Synthetic item",
            baseUnitCode: "piece",
            activate: true,
          },
        });
        expect(article.statusCode, article.body).toBe(200);
        return { scope, id: article.json<{ id: string }>().id };
      }
      const primary = await setup();
      project = primary.scope;
      articleId = primary.id;
      const other = await setup();
      foreign = other.scope;
      foreignArticleId = other.id;
      await inProject(foreign, async (tx) => {
        await publishPriceList(tx, foreign, foreignList);
        await publishPriceRule(
          tx,
          foreign,
          rule(foreignList.listId, foreignArticleId, "15.00"),
          false,
        );
      });
      await inProject(project, async (tx) => {
        for (const input of [standard, partner, privateList])
          await publishPriceList(tx, project, input);
        await publishPriceRule(
          tx,
          project,
          rule(standard.listId, articleId, "100.00"),
          false,
        );
        partnerRule = rule(partner.listId, articleId, "75.00");
        selectedRevision = (
          await publishPriceRule(tx, project, partnerRule, false)
        ).id;
        channelRevision = (
          await publishPriceRule(
            tx,
            project,
            rule(standard.listId, articleId, "80.00", channelId),
            false,
          )
        ).id;
      });
      const create = async (filter = {}) =>
        (
          await createApiKey(project, {
            name: "Synthetic delivery",
            scopes: [COMMERCE_PRICING_READ],
            resourceFilter: filter,
          })
        ).token;
      neutralToken = await create();
      selectedToken = await create({
        salesPriceListIds: [partner.listId, foreignList.listId],
      });
      channelToken = await create({
        salesChannelIds: [channelId, foreignChannelId],
      });
      wrongScopeToken = (
        await createApiKey(project, {
          name: "Other",
          scopes: ["cms:delivery.read"],
        })
      ).token;
    });

    afterAll(async () => {
      await app?.close();
      await authDb.workspace.deleteMany({
        where: {
          id: {
            in: [project?.workspaceId, foreign?.workspaceId].filter(Boolean),
          },
        },
      });
      if (ownerId) await authDb.user.deleteMany({ where: { id: ownerId } });
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    });

    it("uses a separate key scope, projects only granted lists, and binds pagination to date and currency", async () => {
      expect((await lists()).statusCode).toBe(401);
      expect((await lists(wrongScopeToken)).statusCode).toBe(403);
      const open = await lists(neutralToken);
      expect(open.statusCode, open.body).toBe(200);
      expect(
        open.json().items.map(({ listId }: { listId: string }) => listId),
      ).toEqual([standard.listId]);
      const first = await lists(selectedToken, "&limit=1");
      expect(first.headers["cache-control"]).toBe("private, no-store");
      const second = await lists(
        selectedToken,
        `&cursor=${first.json().nextCursor}`,
      );
      expect(second.statusCode, second.body).toBe(200);
      expect(
        [...first.json().items, ...second.json().items].map(
          ({ listId }) => listId,
        ),
      ).toEqual([standard.listId, partner.listId].sort());
      expect(
        (
          await call(
            `/lists?on=2026-12-20&currency=EUR&cursor=${first.json().nextCursor}`,
            selectedToken,
          )
        ).statusCode,
      ).toBe(400);
      expect(
        (await call("/lists?on=2025-12-31&currency=EUR", selectedToken)).json()
          .items,
      ).toEqual([]);
    });

    it("resolves native list and channel prices without disclosing costs, roles or customer context", async () => {
      const standardQuote = await quote(neutralToken, {
        listId: standard.listId,
      });
      expect(standardQuote.statusCode, standardQuote.body).toBe(200);
      expect(standardQuote.json()).toMatchObject({
        status: "resolved",
        unitNet: "100.00",
      });
      const listQuote = await quote(selectedToken, { listId: partner.listId });
      expect(listQuote.statusCode, listQuote.body).toBe(200);
      expect(listQuote.json()).toEqual({
        articleId,
        listId: partner.listId,
        on: ON,
        currency: "EUR",
        quantity: "1.000000",
        status: "resolved",
        unit: "piece",
        unitNet: "75.00",
        source: {
          kind: "price_book",
          rule: { id: selectedRevision, version: 1 },
          list: expect.any(Object),
          derivation: [],
        },
        validity: { validFrom: EFFECTIVE.validFrom, validUntil: null },
      });
      const channelQuote = await quote(channelToken, { channelId });
      expect(channelQuote.statusCode, channelQuote.body).toBe(200);
      expect(channelQuote.json()).toMatchObject({
        channelId,
        unitNet: "80.00",
        source: { rule: { id: channelRevision } },
      });
      expect((await quote(neutralToken, { channelId })).statusCode).toBe(404);
      expect((await quote(channelToken)).statusCode).toBe(404);
      expect(
        (await quote(channelToken, { channelId: foreignChannelId })).statusCode,
      ).toBe(404);
      expect(
        (await quote(neutralToken, { listId: privateList.listId })).statusCode,
      ).toBe(404);
      const foreignBook = await quote(selectedToken, {
        listId: foreignList.listId,
      });
      expect(foreignBook.json()).toMatchObject({
        status: "unresolved",
        reason: "SALES_PRICE_LIST_NOT_AVAILABLE",
      });
      const foreignItem = await quote(neutralToken, {
        articleId: foreignArticleId,
      });
      expect(foreignItem.json()).toMatchObject({
        status: "not_available",
        reason: "ARTICLE_UNAVAILABLE",
      });
      expect(
        (await quote(neutralToken, { partnerId: randomUUID() })).statusCode,
      ).toBe(400);
      expect(
        (await quote(neutralToken, { unit: "carton" })).json().status,
      ).toBe("not_available");
    });

    it("rechecks entitlement, module state, registered channels and key revocation", async () => {
      channelAvailable = false;
      expect((await quote(channelToken, { channelId })).statusCode).toBe(404);
      await inProject(project, (tx) =>
        tx.projectModule.updateMany({
          where: { moduleId: "sales" },
          data: { enabled: false },
        }),
      );
      expect((await lists(neutralToken)).statusCode).toBe(404);
      await inProject(project, (tx) =>
        tx.projectModule.updateMany({
          where: { moduleId: "sales" },
          data: { enabled: true },
        }),
      );
      setEntitlementsResolver(() => {
        const rights = defaultEntitlements();
        return {
          ...rights,
          modulesAllowed: new Set(
            [...rights.modulesAllowed!].filter((id) => id !== "sales"),
          ),
        };
      });
      try {
        expect((await quote(neutralToken)).statusCode).toBe(403);
      } finally {
        setEntitlementsResolver();
      }
      const key = await createApiKey(project, {
        name: "Revocable",
        scopes: [COMMERCE_PRICING_READ],
      });
      await revokeApiKey(project, key.id);
      expect((await quote(key.token)).statusCode).toBe(401);
    });

    it("commits one scoped event per native revision, skips replays and rolls back failed writes", async () => {
      const starting = await events(project);
      expect(starting).toHaveLength(6);
      expect((await events(foreign)).length).toBe(2);
      const input = {
        ...partnerRule,
        expectedVersion: 1,
        requestId: randomUUID(),
        value: {
          ...partnerRule.value,
          net: "76.00",
        } as SalesPriceRuleInput["value"],
      };
      await expect(
        inProject(project, async (tx) => {
          await publishPriceRule(tx, project, input, false);
          expect(await events(project)).toHaveLength(starting.length);
          throw new Error("test rollback");
        }),
      ).rejects.toThrow("test rollback");
      expect(await events(project)).toHaveLength(starting.length);
      const next = await inProject(project, (tx) =>
        publishPriceRule(tx, project, input, false),
      );
      const replay = await inProject(project, (tx) =>
        publishPriceRule(tx, project, input, false),
      );
      expect(replay.id).toBe(next.id);
      const after = await events(project);
      expect(after).toHaveLength(starting.length + 1);
      expect(
        after.find(
          ({ subjectId, data }) =>
            subjectId === partnerRule.ruleId &&
            (data as { version: number }).version === 2,
        ),
      ).toMatchObject({
        projectId: project.projectId,
        workspaceId: project.workspaceId,
        version: 1,
        data: {
          kind: "rule",
          revisionId: next.id,
          listId: partner.listId,
          articleId,
          version: 2,
        },
      });
      expect(
        (await quote(selectedToken, { listId: partner.listId })).json().unitNet,
      ).toBe("76.00");
      expect((await events(foreign)).length).toBe(2);
    });
  },
);
