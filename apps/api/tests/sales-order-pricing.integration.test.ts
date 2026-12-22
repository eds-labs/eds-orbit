import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import type {
  OrderDraftPricePreviewView,
  SalesOrderDraftInput,
  SalesOrderDraftView,
} from "../../../packages/schemas/src/sales-order-draft.ts";
import type { SalesPriceRuleInput } from "../../../packages/schemas/src/sales-pricing.ts";
import { makeAuth } from "../src/auth.ts";
import { buildServer } from "../src/server.ts";

const roles = ["owner", "editor", "viewer"] as const;
type Role = (typeof roles)[number];
const drafts = "/finance/sales/order-drafts";
const rootPricing = "/sales/pricing";
const address = {
  street: "Synthetic Pricing Road",
  postalCode: "10115",
  city: "Berlin",
  countryCode: "DE",
};

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08-UX.13 existing AP03 order pricing",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let workspaceId: string;
    let projectId: string;
    let otherProjectId: string;
    const accounts = new Map<Role, { id: string; cookie: string }>();

    function request(
      method: "GET" | "POST" | "PATCH",
      path: string,
      payload?: object,
      role: Role = "owner",
      project = projectId,
    ) {
      return app.inject({
        method,
        url: `/api/projects/${project}${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: accounts.get(role)!.cookie,
        },
        ...(payload && { payload }),
      });
    }
    async function success<T>(response: ReturnType<typeof request>) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(200);
      return result.json<T>();
    }
    async function rejects(
      response: ReturnType<typeof request>,
      status: number,
      code: string,
    ) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(status);
      expect(result.json()).toMatchObject({ error: { code } });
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
      for (const [index, role] of roles.entries()) {
        const email = `ap08-order-price-${randomUUID()}@example.invalid`;
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: { email, password, name: `Synthetic order pricing ${role}` },
        });
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${index + 113}`,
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
      workspaceId = (
        await authDb.workspace.create({
          data: {
            name: "Synthetic order pricing",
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
              create: (["editor", "viewer"] as const).map((role) => ({
                userId: accounts.get(role)!.id,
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
      projectId = await project("Native AP03 order draft");
      otherProjectId = await project("Other order pricing scope");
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

    function newArticle() {
      return success<{ id: string }>(
        request("POST", "/inventory/articles", {
          sku: `ORDER-PRICE-${randomUUID().slice(0, 9)}`,
          name: "Synthetic service component",
          master: { articleType: "service" },
          baseUnitCode: "piece",
          activate: true,
        }),
      );
    }

    function newCustomer(name: string, groupId?: string) {
      return success<{ id: string }>(
        request("POST", "/sales/customers", {
          partnerName: name,
          ...(groupId && { groupId }),
        }),
      );
    }

    function rule(
      articleId: string,
      target: { customerId: string } | { groupId: string },
      net: string,
      tiers?: { minimum: string; net: string }[],
    ): SalesPriceRuleInput {
      return {
        scope: "customerId" in target ? "customer" : "group",
        customerId: "customerId" in target ? target.customerId : null,
        groupId: "groupId" in target ? target.groupId : null,
        articleId,
        listId: null,
        priority: 0,
        unitCode: "piece",
        currency: "EUR",
        ruleId: randomUUID(),
        requestId: randomUUID(),
        expectedVersion: null,
        validFrom: "2026-01-01",
        validUntil: null,
        archived: false,
        value: {
          kind: "price",
          net,
          campaign: false,
          combinable: false,
          convert: false,
          ...(tiers && { tiers }),
        },
      };
    }

    function draft(
      customerId: string,
      articleId: string,
    ): SalesOrderDraftInput {
      return {
        id: randomUUID(),
        customerId,
        currency: "EUR",
        address,
        lines: [
          {
            id: randomUUID(),
            articleId,
            unit: "piece",
            unitCode: "piece",
            description: "Synthetic service",
            quantity: "2.5",
            unitNet: "70.00",
            taxBasisPoints: 1900,
          },
        ],
      };
    }

    async function quote(
      input: SalesOrderDraftInput,
      options: {
        role?: Role;
        manualUnitNet?: string;
        discountBasisPoints?: number;
      } = {},
    ) {
      const { id, articleId, unit, unitCode, quantity, taxBasisPoints } =
        input.lines[0]!;
      const preview = await success<OrderDraftPricePreviewView>(
        request(
          "POST",
          `${drafts}/price-preview`,
          {
            customerId: input.customerId,
            currency: input.currency,
            lines: [
              {
                id,
                articleId,
                unit,
                unitCode,
                quantity,
                taxBasisPoints,
                ...(options.manualUnitNet && {
                  manualUnitNet: options.manualUnitNet,
                }),
                ...(options.discountBasisPoints && {
                  discountBasisPoints: options.discountBasisPoints,
                }),
              },
            ],
          },
          options.role,
        ),
      );
      return preview.lines[0]!;
    }

    it("resolves customer and group scope across exact decimal tiers and preserves frozen native totals", async () => {
      const { id: articleId } = await newArticle();
      const { id: groupId } = await success<{ id: string }>(
        request("POST", "/sales/customer-groups", {
          code: "UX13-PRICE",
          name: "UX13 pricing group",
        }),
      );
      const { id: customerId } = await newCustomer(
        "UX13 individual quote",
        groupId,
      );
      const { id: other } = await newCustomer("UX13 group quote", groupId);
      const group = rule(articleId, { groupId }, "96.00");
      const personal = rule(articleId, { customerId }, "83.00", [
        { minimum: "2.5", net: "70.00" },
      ]);
      await success(
        request("POST", `${rootPricing}/conditions/publish`, group),
      );
      await success(
        request("POST", `${rootPricing}/conditions/publish`, personal),
      );
      const order = draft(customerId, articleId);
      expect(await quote({ ...order, customerId: other })).toMatchObject({
        status: "resolved",
        scope: "group",
        unitNet: "96.00",
        tier: null,
      });
      expect(
        await quote({
          ...order,
          lines: [{ ...order.lines[0]!, quantity: "2.499999" }],
        }),
      ).toMatchObject({
        status: "resolved",
        scope: "customer",
        unitNet: "83.00",
        tier: null,
      });
      const reviewed = await quote(order, { role: "editor" });
      expect(reviewed).toMatchObject({
        status: "resolved",
        scope: "customer",
        source: "price_book",
        tier: "2.5",
        unitNet: "70.00",
      });
      if (reviewed.status !== "resolved")
        throw new Error("Expected a reviewed price");
      await rejects(
        request("POST", drafts, order, "editor"),
        409,
        "ORDER_PRICE_QUOTE_REQUIRED",
      );
      const priced = {
        ...order,
        lines: [
          {
            ...order.lines[0]!,
            pricing: { fingerprint: reviewed.fingerprint },
          },
        ],
      };
      await rejects(
        request(
          "POST",
          drafts,
          { ...priced, lines: [{ ...priced.lines[0]!, quantity: "3" }] },
          "editor",
        ),
        409,
        "ORDER_PRICE_VERSION_CONFLICT",
      );
      const saved = await success<SalesOrderDraftView>(
        request("POST", drafts, priced, "editor"),
      );
      expect(saved).toMatchObject({
        lines: [
          {
            appliedPrice: {
              fingerprint: reviewed.fingerprint,
              scope: "customer",
              tier: "2.5",
              unitNet: "70.00",
            },
          },
        ],
        amounts: { totals: { net: "175.00", tax: "33.25", gross: "208.25" } },
      });
      expect(saved.lines[0]).not.toHaveProperty("priceEvidence");
      const revised = {
        ...personal,
        requestId: randomUUID(),
        expectedVersion: 1,
        value: {
          ...personal.value,
          kind: "price" as const,
          net: "85.00",
          combinable: false,
          campaign: false,
          convert: false,
          tiers: [{ minimum: "2.5", net: "74.00" }],
        },
      };
      await success(
        request("POST", `${rootPricing}/conditions/publish`, revised),
      );
      expect(await quote(order)).toMatchObject({
        status: "resolved",
        unitNet: "74.00",
      });
      await rejects(
        request("POST", drafts, { ...priced, id: randomUUID() }, "editor"),
        409,
        "ORDER_PRICE_VERSION_CONFLICT",
      );
      expect(await success(request("POST", drafts, priced, "editor"))).toEqual(
        saved,
      );
      const modified = await success<SalesOrderDraftView>(
        request(
          "PATCH",
          `${drafts}/${saved.id}`,
          {
            expectedVersion: saved.version,
            lines: [
              { ...saved.lines[0]!, description: "Revised description only" },
            ],
          },
          "editor",
        ),
      );
      expect(modified.lines[0]?.appliedPrice).toEqual(
        saved.lines[0]?.appliedPrice,
      );
      expect(modified.amounts).toEqual(saved.amounts);
      const row = await scoped(workspaceId, projectId, (tx) =>
        tx.financeSaleOrder.findUnique({
          where: { id: saved.id },
          select: { draftSnapshot: true },
        }),
      );
      expect(row?.draftSnapshot).toMatchObject({
        lines: [
          {
            priceEvidence: { snapshot: { floor: null, rule: { version: 1 } } },
          },
        ],
      });
      const releasePath = `/finance/sales/orders/${saved.id}/release`;
      const preview = await success<{ approvalHash: string }>(
        request("GET", `${releasePath}-preview?destinationKind=service`),
      );
      const released = await success<Record<string, unknown>>(
        request("POST", releasePath, {
          approvalHash: preview.approvalHash,
          expectedVersion: modified.version,
          destinationKind: "service",
          confirmed: true,
        }),
      );
      expect(released).toMatchObject({ status: "open" });
      expect(released).not.toHaveProperty("priceProvenance");
      const native = await scoped(workspaceId, projectId, (tx) =>
        tx.financeSaleOrder.findUnique({
          where: { id: saved.id },
          select: { releaseSnapshot: true },
        }),
      );
      expect(native?.releaseSnapshot).toMatchObject({
        priceProvenance: [
          {
            lineId: saved.lines[0]!.id,
            evidence: { snapshot: { rule: { version: 1 } } },
          },
        ],
        amounts: { totals: { gross: "208.25" } },
      });
      const orderPath = `/finance/sales/orders/${saved.id}`;
      const current = await success<{ version: number; lines: { id: string }[] }>(
        request("GET", orderPath),
      );
      const lineId = current.lines[0]!.id;
      await rejects(
        request("POST", `${orderPath}/revisions/save`, {
          expectedVersion: current.version,
          externalKey: randomUUID(),
          lines: [{ lineId, unitNet: "71.00" }],
        }, "editor"),
        409,
        "ORDER_PRICE_QUOTE_REQUIRED",
      );
      await rejects(
        request("POST", `${orderPath}/revisions/preview`, {
          kind: "amendment",
          expectedVersion: current.version,
          reason: "Synthetic quantity-tier amendment",
          lines: [{ lineId, openQuantity: 2 }],
        }, "editor"),
        409,
        "ORDER_PRICE_QUOTE_REQUIRED",
      );
      const amendment = await success(
        request("POST", `${orderPath}/revisions/save`, {
          expectedVersion: current.version,
          externalKey: randomUUID(),
          lines: [{ lineId, openQuantity: 2 }],
        }, "editor"),
      );
      expect(amendment).toMatchObject({
        beforeTotals: { net: "175.00", tax: "33.25", gross: "208.25" },
        afterTotals: { net: "170.00", tax: "32.30", gross: "202.30" },
        lines: [{ lineId, before: { unitNet: "70.00" }, after: { unitNet: "85.00" } }],
      });
      const unchangedRelease = await scoped(workspaceId, projectId, (tx) =>
        tx.financeSaleOrder.findUnique({
          where: { id: saved.id },
          select: { releaseSnapshot: true },
        }),
      );
      expect(unchangedRelease).toEqual(native);
      await rejects(
        request(
          "POST",
          `${drafts}/price-preview`,
          {
            customerId,
            currency: "EUR",
            lines: [
              {
                id: randomUUID(),
                articleId,
                unit: "piece",
                quantity: 1,
                taxBasisPoints: 1900,
              },
            ],
          },
          "owner",
          otherProjectId,
        ),
        404,
        "NOT_FOUND",
      );
    });

    it("allows owner-reviewed manual price and discount without exposing approval data or allowing an editor override", async () => {
      const { id: articleId } = await newArticle();
      const { id: customerId } = await newCustomer(
        "UX13 manual approval customer",
      );
      await success(
        request(
          "POST",
          `${rootPricing}/conditions/publish`,
          rule(articleId, { customerId }, "90.00"),
        ),
      );
      const order = draft(customerId, articleId);
      expect(
        await quote(order, {
          role: "editor",
          manualUnitNet: "80.00",
          discountBasisPoints: 500,
        }),
      ).toMatchObject({
        status: "approval_required",
        reason: "ORDER_PRICE_OVERRIDE_REQUIRED",
      });
      const reviewed = await quote(order, {
        manualUnitNet: "80.00",
        discountBasisPoints: 500,
      });
      expect(reviewed).toMatchObject({
        status: "resolved",
        source: "manual",
        unitNet: "80.00",
        requiresOverride: true,
      });
      if (reviewed.status !== "resolved")
        throw new Error("Expected a reviewed override");
      const priced = {
        ...order,
        lines: [
          {
            ...order.lines[0]!,
            unitNet: "80.00",
            discountBasisPoints: 500,
            pricing: {
              fingerprint: reviewed.fingerprint,
              source: "manual" as const,
              overrideReason: "Agreed fixed project price",
            },
          },
        ],
      };
      await rejects(
        request("POST", drafts, priced, "editor"),
        403,
        "ORDER_PRICE_OVERRIDE_FORBIDDEN",
      );
      const saved = await success<SalesOrderDraftView>(
        request("POST", drafts, priced),
      );
      expect(saved.amounts.totals).toMatchObject({
        net: "190.00",
        tax: "36.10",
        gross: "226.10",
        discount: "10.00",
      });
      expect(JSON.stringify(saved)).not.toContain("Agreed fixed project price");
      await rejects(
        request("POST", drafts, {
          ...priced,
          id: randomUUID(),
          lines: [{ ...priced.lines[0]!, discountBasisPoints: 501 }],
        }),
        409,
        "ORDER_PRICE_VERSION_CONFLICT",
      );
      expect(saved.lines[0]).toHaveProperty("priceSource", "manual");
      const automatic = await quote(order, { role: "editor" });
      if (automatic.status !== "resolved")
        throw new Error("Expected price book price");
      const adopted = await success<SalesOrderDraftView>(
        request(
          "PATCH",
          `${drafts}/${saved.id}`,
          {
            expectedVersion: saved.version,
            lines: [
              {
                ...saved.lines[0]!,
                unitNet: automatic.unitNet,
                discountBasisPoints: 0,
                pricing: {
                  fingerprint: automatic.fingerprint,
                  source: "price_book",
                },
              },
            ],
          },
          "editor",
        ),
      );
      expect(adopted.lines[0]).toMatchObject({
        appliedPrice: { source: "price_book", unitNet: "90.00" },
      });
      expect(adopted.lines[0]).not.toHaveProperty("priceSource");
    });
  },
);
