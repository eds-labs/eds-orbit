import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import {
  salesDiscountApprovalPreviewView,
  salesDiscountApprovalView,
  type SalesDiscountApproval,
  type SalesDiscountSource,
} from "../../../packages/schemas/src/sales-discount-approval.ts";
import { salesOrderDraftView, type SalesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft.ts";
import { salesOrderReleasePreviewView } from "../../../packages/schemas/src/sales-order-release.ts";
import type { SalesProcessKind } from "../../../packages/schemas/src/sales-process-profiles.ts";
import { buildServer } from "../src/server.ts";
import { acceptOffer, createOffer } from "../src/modules/sales/service.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

type Actor = "owner" | "editor" | "viewer" | "outsider";
const rulePath = "/finance/sales/discount-approval-rule";
const approvalPath = "/finance/sales/discount-approvals";
const draftPath = "/finance/sales/order-drafts";
const orderPath = (id: string) => `/finance/sales/orders/${id}`;
const today = new Date().toISOString().slice(0, 10);

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.34 native Sales discount approval",
  () => {
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let app: Awaited<ReturnType<typeof buildServer>>;
    let customerId: string;
    const cookies = new Map<Actor, string>();

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_CRM: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_SALES: "true",
        ORBIT_FINANCE: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }))
        vi.stubEnv(key, value);
      app = await buildServer();
      fixture = await shippingFixture();
      customerId = await fixture.run(async (tx, scope) => {
        const company = await tx.crmCompany.findUniqueOrThrow({
          where: { id: fixture.companies.customerA!.id },
        });
        const customer = await tx.salesCustomerProfile.create({
          data: {
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
            id: randomUUID(),
            partnerId: company.counterpartyId!,
            number: 934,
          },
        });
        return customer.id;
      });
      for (const [index, actor] of (
        ["owner", "editor", "viewer", "outsider"] as const
      ).entries()) {
        const { email, password } = fixture.people[actor]!;
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.92.${160 + index}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(response.statusCode).toBe(200);
        const headers = response.headers["set-cookie"];
        cookies.set(
          actor,
          (Array.isArray(headers) ? headers : [headers])
            .map((value) => value!.split(";")[0])
            .join("; "),
        );
      }
    });

    afterAll(async () => {
      await app?.close();
      if (fixture) {
        await authDb.workspace.deleteMany({
          where: { id: fixture.workspaceId },
        });
        await authDb.user.deleteMany({
          where: {
            id: { in: Object.values(fixture.people).map(({ id }) => id) },
          },
        });
      }
      vi.unstubAllEnvs();
    });

    function call(
      method: "GET" | "POST" | "PUT" | "PATCH",
      path: string,
      payload?: object,
      actor: Actor = "owner",
      projectId = fixture.projectId,
    ) {
      return app.inject({
        method,
        url: `/api/projects/${projectId}${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies.get(actor)!,
        },
        payload,
      });
    }

    async function okay(response: ReturnType<typeof call>) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(200);
      return result.json();
    }

    async function denied(
      response: ReturnType<typeof call>,
      status: number,
      code?: string,
    ) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(status);
      if (code) expect(result.json()).toMatchObject({ error: { code } });
    }

    async function configure(thresholdBasisPoints: number | null) {
      const current = await okay(call("GET", rulePath));
      return okay(
        call("PUT", rulePath, {
          expectedVersion: current.version,
          thresholdBasisPoints,
        }),
      );
    }

    async function draft(
      discountBasisPoints?: number,
      kind: SalesProcessKind = "service",
    ) {
      return salesOrderDraftView.parse(
        await okay(
          call(
            "POST",
            draftPath,
            {
              id: randomUUID(),
              customerId,
              currency: "EUR",
              processProfileKind: kind,
              address: {
                street: "1 Synthetic Street",
                postalCode: "00000",
                city: "Test City",
                countryCode: "DE",
              },
              lines: [
                {
                  id: randomUUID(),
                  description: "Synthetic commercial line",
                  quantity: 1,
                  unit: kind === "service" ? "hour" : "piece",
                  unitNet: "100.00",
                  taxBasisPoints: 1900,
                  ...(kind !== "service" && { itemId: fixture.itemId }),
                  discountBasisPoints,
                },
              ],
            },
            "editor",
          ),
        ),
      );
    }

    async function review(id: string) {
      const result = salesOrderReleasePreviewView.parse(
        await okay(
          call("GET", `${orderPath(id)}/release-preview`, undefined, "editor"),
        ),
      );
      return {
        expectedVersion: result.expectedVersion,
        approvalHash: result.approvalHash,
        confirmed: true,
      };
    }

    function release(id: string, input: Awaited<ReturnType<typeof review>>) {
      return call("POST", `${orderPath(id)}/release`, input, "editor");
    }

    function saveAndRelease(order: SalesOrderDraftView, requestId = randomUUID()) {
      return call("POST", `${draftPath}/save-and-release`, {
        requestId,
        draftId: order.id,
        patch: { expectedVersion: order.version },
      }, "editor");
    }

    async function request(
      source: SalesDiscountSource,
      actor: Actor = "editor",
    ) {
      return salesDiscountApprovalView.parse(
        await okay(call("POST", approvalPath, source, actor)),
      );
    }

    async function approval(source: SalesDiscountSource) {
      return salesDiscountApprovalPreviewView.parse(
        await okay(call("POST", `${approvalPath}/preview`, source, "editor")),
      ).approval;
    }

    function decide(
      request: SalesDiscountApproval,
      decision: "approve" | "reject",
      reason?: string,
      actor: Actor = "owner",
      projectId?: string,
    ) {
      const { id, version, packageHash } = request.request!;
      return call(
        "POST",
        `/action-requests/${id}/decide`,
        { version, packageHash, decision, reason },
        actor,
        projectId,
      );
    }

    const selector = (order: {
      id: string;
      version: number;
    }): SalesDiscountSource => ({
      kind: "draft_release",
      id: order.id,
      version: order.version,
    });

    it("defaults to disabled, scopes and versions Sales-owner settings, and applies a strict explicit limit", async () => {
      expect(await okay(call("GET", rulePath))).toEqual({
        version: 0,
        thresholdBasisPoints: null,
        canManage: true,
      });
      const disabled = await draft(1500);
      expect(await approval(selector(disabled))).toBeNull();
      await okay(release(disabled.id, await review(disabled.id)));
      expect(
        await okay(call("GET", rulePath, undefined, "editor")),
      ).toMatchObject({ canManage: false });
      await denied(
        call(
          "PUT",
          rulePath,
          { expectedVersion: 0, thresholdBasisPoints: 1000 },
          "editor",
        ),
        403,
      );
      expect(await configure(1000)).toEqual({
        version: 1,
        thresholdBasisPoints: 1000,
        canManage: true,
      });
      await denied(
        call("PUT", rulePath, {
          expectedVersion: 0,
          thresholdBasisPoints: 2000,
        }),
        409,
        "SALES_DISCOUNT_RULE_VERSION_CONFLICT",
      );
      expect(
        await okay(
          call("GET", rulePath, undefined, "owner", fixture.otherProjectId),
        ),
      ).toMatchObject({ version: 0, thresholdBasisPoints: null });
      for (const discount of [undefined, 1000]) {
        const ordinary = await draft(discount);
        expect(await approval(selector(ordinary))).toBeNull();
        await okay(release(ordinary.id, await review(ordinary.id)));
      }
    });

    it("uses one ActionRequest for concurrent submissions and records protected rejection without releasing the order", async () => {
      const order = await draft(1500);
      const source = selector(order);
      const input = await review(order.id);
      expect(await approval(source)).toMatchObject({
        status: "required",
        request: null,
        lines: [{ discountBasisPoints: 1500 }],
      });
      await denied(
        release(order.id, input),
        409,
        "SALES_DISCOUNT_APPROVAL_REQUIRED",
      );
      await denied(
        saveAndRelease(order),
        409,
        "SALES_DISCOUNT_APPROVAL_REQUIRED",
      );
      await denied(call("POST", approvalPath, source, "viewer"), 403);
      await denied(
        call("POST", approvalPath, source, "outsider"),
        404,
        "NOT_FOUND",
      );
      const [first, second] = await Promise.all([
        request(source),
        request(source, "owner"),
      ]);
      expect(first).toMatchObject({
        status: "pending",
        canRequest: false,
        request: { canDecide: false },
      });
      expect(second.request?.id).toBe(first.request?.id);
      await denied(
        call("GET", `${draftPath}/${order.id}`, undefined, "viewer"),
        403,
      );
      const draftRecord = await okay(
        call("GET", `${draftPath}/${order.id}`, undefined, "editor"),
      );
      expect(draftRecord.discountApproval).toMatchObject({
        status: "pending",
        request: { id: first.request?.id, canDecide: false },
      });
      const tasks = await okay(
        call(
          "GET",
          "/finance/sales/cockpit?kind=discount_approval",
          undefined,
          "editor",
        ),
      );
      expect(tasks.items).toContainEqual(
        expect.objectContaining({
          cause: "discount_approval_pending",
          action: { kind: "order", id: order.id },
        }),
      );
      const exactInbox = `/action-requests?request=${first.request!.id}`;
      const newer = Array.from({ length: 50 }, () => randomUUID());
      await fixture.run((tx, scope) =>
        tx.entity.createMany({
          data: newer.map((id) => ({
            id,
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
            kind: "action_requests",
            createdAt: new Date(Date.now() + 60_000),
            data: { actionType: "synthetic.previous.type", status: "pending" },
          })),
        }),
      );
      try {
        expect(await okay(call("GET", "/action-requests"))).toEqual({
          items: [],
        });
        const exact = await okay(call("GET", exactInbox));
        expect(exact.items).toMatchObject([
          {
            id: first.request?.id,
            requiresReason: true,
            authorizationOnly: true,
            summary: { operation: { destinationKind: "service" } },
          },
        ]);
        expect(
          await okay(call("GET", exactInbox, undefined, "editor")),
        ).toEqual({ items: [] });
        expect(
          await okay(
            call("GET", exactInbox, undefined, "owner", fixture.otherProjectId),
          ),
        ).toEqual({ items: [] });
      } finally {
        await fixture.run((tx) =>
          tx.entity.deleteMany({ where: { id: { in: newer } } }),
        );
      }
      await denied(
        decide(first, "approve", "Acting without Sales-owner right", "editor"),
        403,
      );
      await denied(
        decide(
          first,
          "approve",
          "Cross-project request",
          "owner",
          fixture.otherProjectId,
        ),
        404,
      );
      await denied(
        decide(first, "reject"),
        422,
        "ACTION_DECISION_REASON_REQUIRED",
      );
      expect(
        await okay(
          decide(first, "reject", "Synthetic rejection for margin review"),
        ),
      ).toMatchObject({ status: "rejected" });
      expect(await request(source)).toMatchObject({
        status: "rejected",
        request: {
          id: first.request?.id,
          reason: "Synthetic rejection for margin review",
        },
      });
      await denied(
        release(order.id, input),
        409,
        "SALES_DISCOUNT_APPROVAL_REQUIRED",
      );
      expect(await okay(call("GET", `${draftPath}/${order.id}`))).toMatchObject(
        { status: "draft" },
      );
    });

    it("invalidates an approved price or quantity and only consumes the exact current approval on native release", async () => {
      let order = await draft(1600);
      const first = await request(selector(order));
      await denied(
        decide(first, "approve"),
        422,
        "ACTION_DECISION_REASON_REQUIRED",
      );
      expect(
        await okay(
          decide(first, "approve", "Approved for the first synthetic price"),
        ),
      ).toMatchObject({ status: "approved" });
      expect(await okay(call("GET", `${draftPath}/${order.id}`))).toMatchObject(
        { status: "draft" },
      );
      const changeLine = async (delta: {
        unitNet?: string;
        quantity?: number;
      }) =>
        salesOrderDraftView.parse(
          await okay(
            call(
              "PATCH",
              `${draftPath}/${order.id}`,
              {
                expectedVersion: order.version,
                lines: [{ ...order.lines[0], ...delta }],
              },
              "editor",
            ),
          ),
        );
      order = await changeLine({ unitNet: "110.00" });
      expect(await approval(selector(order))).toMatchObject({
        status: "stale",
        canRequest: true,
      });
      await denied(
        release(order.id, await review(order.id)),
        409,
        "SALES_DISCOUNT_APPROVAL_REQUIRED",
      );
      const second = await request(selector(order));
      expect(second.request?.id).not.toBe(first.request?.id);
      const inboxIds = async () => {
        const { items } = await okay(call("GET", "/action-requests"));
        return items.map(({ id }: { id: string }) => id);
      };
      expect(await inboxIds()).toContain(second.request?.id);
      order = await changeLine({ quantity: 2 });
      expect(await inboxIds()).not.toContain(second.request?.id);
      expect(
        await okay(
          call("GET", `/action-requests?request=${second.request!.id}`),
        ),
      ).toEqual({ items: [] });
      await denied(
        decide(second, "reject", "Cannot decide for the previous quantity"),
        409,
        "SALES_DISCOUNT_APPROVAL_STALE",
      );
      const changed = await request(selector(order));
      const oldRule = await configure(1200);
      expect(await approval(selector(order))).toMatchObject({
        status: "stale",
        ruleVersion: oldRule.version,
      });
      await denied(
        decide(changed, "approve", "Cannot decide for the previous rule"),
        409,
        "SALES_DISCOUNT_APPROVAL_STALE",
      );
      const current = await request(selector(order));
      expect(
        await okay(
          decide(current, "approve", "Current price and quantity reviewed"),
        ),
      ).toMatchObject({ status: "approved" });
      expect(await approval(selector(order))).toMatchObject({
        status: "approved",
        request: { reason: "Current price and quantity reviewed" },
      });
      const requestId = randomUUID();
      const released = await okay(saveAndRelease(order, requestId));
      expect(released).toEqual({ id: order.id });
      expect(await okay(saveAndRelease(order, requestId))).toEqual(released);
      const row = await fixture.run((tx) =>
        tx.entity.findUniqueOrThrow({ where: { id: current.request!.id } }),
      );
      expect(row.data).toMatchObject({
        status: "consumed",
        decision: { reason: "Current price and quantity reviewed" },
      });
    });

    it("revalidates Sales source authority before a protected decision", async () => {
      const order = await draft(1500);
      const pending = await request(selector(order));
      const userId = fixture.people.editor!.id;
      const key = { projectId: fixture.projectId, userId, moduleId: "sales" };
      await authDb.projectMemberModuleRole.create({
        data: { ...key, workspaceId: fixture.workspaceId, role: "none" },
      });
      try {
        await denied(
          decide(pending, "approve", "Source rights have been removed"),
          409,
          "SALES_DISCOUNT_APPROVAL_STALE",
        );
        await denied(
          call("POST", approvalPath, selector(order), "editor"),
          404,
          "MODULE_NOT_AVAILABLE",
        );
      } finally {
        await authDb.projectMemberModuleRole.delete({
          where: { projectId_userId_moduleId: key },
        });
      }
      const current = await request(selector(order), "owner");
      expect(current.request?.id).toBe(pending.request?.id);
    });

    it("binds accepted-offer conversion and immediate booking to different native approvals", async () => {
      const offer = await fixture.run(async (tx, scope) => {
        const tenant = {
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
        };
        const tax = await tx.erpTaxClass.create({
          data: {
            ...tenant,
            id: randomUUID(),
            code: "AP0834_SERVICE",
            name: "Synthetic service",
          },
        });
        const article = await tx.inventoryArticle.create({
          data: {
            ...tenant,
            id: randomUUID(),
            sku: randomUUID(),
            name: "Synthetic discount review service",
            unit: "hour",
            articleType: "service",
            stockMode: "none",
            lifecycle: "active",
            releasedAt: new Date(),
            taxClassId: tax.id,
          },
        });
        const template = fixture.offerInput;
        const created = await createOffer(tx, scope, {
          ...template,
          externalKey: randomUUID(),
          snapshot: {
            ...template.snapshot,
            destination: { kind: "service", country: "DE" },
            lines: [
              {
                ...template.snapshot.lines[0]!,
                itemId: null,
                articleId: article.id,
                unit: "hour",
                discountBasisPoints: 1800,
              },
            ],
          },
        });
        return acceptOffer(tx, scope, created.id);
      });
      const inventoryChecks = () =>
        fixture.run((tx) =>
          tx.inventoryProductOperationCheck.count({
            where: { referenceId: offer.id, action: "order" },
          }),
        );
      const convert = `/finance/sales/offers/${offer.id}/order`;
      const offerSource = {
        kind: "offer_order",
        id: offer.id,
        version: offer.revision,
      } as const;
      await denied(
        call("POST", convert, undefined, "editor"),
        409,
        "SALES_DISCOUNT_APPROVAL_REQUIRED",
      );
      expect(await approval(offerSource)).toMatchObject({ status: "required" });
      const offerRequest = await request(offerSource);
      const inbox = await okay(call("GET", "/action-requests"));
      expect(inbox.items).toContainEqual(
        expect.objectContaining({ id: offerRequest.request?.id }),
      );
      expect(await inventoryChecks()).toBe(0);
      await okay(
        decide(offerRequest, "approve", "Reviewed the accepted offer"),
      );
      expect(await inventoryChecks()).toBe(0);
      const order = await okay(call("POST", convert, undefined, "editor"));
      expect(
        await okay(call("POST", convert, undefined, "editor")),
      ).toMatchObject({ id: order.id });
      expect(await inventoryChecks()).toBe(1);

      const immediate = await draft(2000, "direct_sale");
      const bookPath = `${orderPath(immediate.id)}/immediate-sale`;
      const booking = {
        expectedVersion: immediate.version,
        soldOn: today,
        confirmed: true,
        requestId: randomUUID(),
      };
      await denied(
        call("POST", bookPath, booking, "editor"),
        409,
        "SALES_DISCOUNT_APPROVAL_REQUIRED",
      );
      const immediateRequest = await request({
        kind: "immediate_sale",
        id: immediate.id,
        version: immediate.version,
        soldOn: today,
      });
      expect(immediateRequest.request?.id).not.toBe(offerRequest.request?.id);
      await okay(
        decide(immediateRequest, "approve", "Reviewed today's direct sale"),
      );
      const yesterday = new Date(Date.now() - 86_400_000)
        .toISOString()
        .slice(0, 10);
      await denied(
        call("POST", bookPath, { ...booking, soldOn: yesterday }, "editor"),
        409,
        "SALES_DISCOUNT_APPROVAL_REQUIRED",
      );
      const booked = await okay(call("POST", bookPath, booking, "editor"));
      expect(booked).toMatchObject({
        orderId: immediate.id,
        status: "invoicing",
      });
      expect(await okay(call("POST", bookPath, booking, "editor"))).toEqual(
        booked,
      );
    });
  },
);
