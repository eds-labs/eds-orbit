import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import type { SalesOrderConfirmation } from "../../../packages/schemas/src/sales-order-confirmation.ts";
import {
  salesOrderDraftCustomerDefaults,
  type SalesOrderDraftInput,
  type SalesOrderDraftView,
} from "../../../packages/schemas/src/sales-order-draft.ts";
import {
  salesOrderReleasePreviewView,
  type SalesOrderReleasePreview,
} from "../../../packages/schemas/src/sales-order-release.ts";
import { buildServer } from "../src/server.ts";
import { createStockItem, moveStock } from "../src/modules/inventory/contract.ts";
import { fulfilmentReference } from "../src/modules/sales/contract.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.09 explicit release of a native Sales draft",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let customerId: string;
    let partnerId: string;
    let termId: string;
    let issuerId: string;
    const actors = ["owner", "editor", "viewer", "outsider"] as const;
    const cookies = new Map<(typeof actors)[number], string>();

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_FINANCE: "true",
        ORBIT_SALES: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }))
        vi.stubEnv(key, value);
      app = await buildServer();
      fixture = await shippingFixture();
      await fixture.run(async (tx, s) => {
        const scope = { workspaceId: s.workspaceId, projectId: s.projectId };
        const company = await tx.crmCompany.findUniqueOrThrow({
          where: { id: fixture.companies.customerA!.id },
        });
        partnerId = company.counterpartyId!;
        const term = await tx.financePaymentCondition.create({
          data: {
            ...scope,
            id: randomUUID(),
            kind: "term",
            code: "AP08-RELEASE-NET-30",
            name: "Synthetic release net 30",
            dueDays: 30,
          },
        });
        termId = term.id;
        const customer = await tx.salesCustomerProfile.upsert({
          where: { projectId_partnerId: { projectId: s.projectId, partnerId } },
          create: {
            ...scope,
            id: randomUUID(),
            partnerId,
            number: 913,
            defaultPaymentTermId: term.id,
            deliveryTerms: "Synthetic loading-bay delivery",
          },
          update: {
            defaultPaymentTermId: term.id,
            deliveryTerms: "Synthetic loading-bay delivery",
          },
        });
        customerId = customer.id;
        const issuer = await tx.financeIssuerRelease.create({
          data: {
            ...scope,
            id: randomUUID(),
            profileVersion: 1,
            approvedBy: s.userId,
            snapshot: {
              legalName: "Synthetic issuer",
              address: {
                street: "Test district 1",
                postalCode: "10115",
                city: "Berlin",
                country: "DE",
              },
            },
          },
        });
        issuerId = issuer.id;
      });
      for (const [i, actor] of actors.entries()) {
        const { email, password } = fixture.people[actor]!;
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${65 + i}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(response.statusCode).toBe(200);
        const header = response.headers["set-cookie"];
        cookies.set(
          actor,
          (Array.isArray(header) ? header : [header])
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

    function post(
      path: string,
      payload: object | undefined,
      options: {
        actor?: (typeof actors)[number];
        projectId?: string;
        method?: "GET" | "POST" | "PATCH";
      } = {},
    ) {
      return app.inject({
        method: options.method ?? "POST",
        url: `/api/projects/${options.projectId ?? fixture.projectId}/finance/sales${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies.get(options.actor ?? "owner")!,
        },
        payload,
      });
    }

    async function okay<T>(request: ReturnType<typeof post>): Promise<T> {
      const result = await request;
      expect(result.statusCode, result.body).toBe(200);
      return result.json();
    }

    async function denied(
      request: ReturnType<typeof post>,
      code: string,
      status = 409,
    ) {
      const result = await request;
      expect(result.statusCode, result.body).toBe(status);
      expect(result.json()).toMatchObject({ error: { code } });
    }

    const rejectedRelease = {
      expectedVersion: 1,
      confirmed: true,
      approvalHash: "0".repeat(64),
    };

    async function preview(id: string) {
      const result = await post(`/orders/${id}/release-preview`, undefined, {
        method: "GET",
      });
      expect(result.statusCode, result.body).toBe(200);
      expect(result.headers["cache-control"]).toBe("private, no-store");
      return salesOrderReleasePreviewView.parse(result.json());
    }

    function approval(value: SalesOrderReleasePreview) {
      const { expectedVersion, approvalHash } = value;
      return { expectedVersion, approvalHash, confirmed: true };
    }
    function draft(item = true): SalesOrderDraftInput {
      return {
        id: randomUUID(),
        customerId,
        currency: "EUR",
        address: {
          street: "Synthetic delivery street",
          houseNumber: "16a",
          postalCode: "10115",
          city: "Berlin",
          countryCode: "DE",
        },
        lines: [
          {
            id: randomUUID(),
            description: item
              ? "Synthetic stock position"
              : "Synthetic service",
            quantity: item ? 2 : "1.5",
            unit: item ? "piece" : "hour",
            unitNet: "30.00",
            taxBasisPoints: 1900,
            ...(item && { itemId: fixture.itemId }),
          },
        ],
      };
    }

    type Order = {
      id: string;
      status: string;
      offerId: string | null;
      releaseVersion: number;
      lines: { id: string; sourceDraftLineId: string; reserved: number }[];
    };
    const saveAndRelease = "/order-drafts/save-and-release";

    async function releaseStock(available: number) {
      return fixture.run(async (tx, scope) => {
        const stock = await createStockItem(tx, scope, {
          sku: `RELEASE-${randomUUID()}`,
          variant: "Synthetic release stock",
          unit: "piece",
          location: "Test warehouse",
        });
        await moveStock(tx, scope, stock.id, {
          externalKey: randomUUID(),
          kind: "receipt",
          delta: available,
          reason: "Synthetic release stock receipt",
        });
        return stock.id;
      });
    }

    function stockDraft(itemId: string, quantity: number): SalesOrderDraftInput {
      const input = draft();
      return { ...input, lines: [{ ...input.lines[0]!, itemId, quantity }] };
    }

    it("atomically releases a new order and reserves the available portion exactly once", async () => {
      const itemId = await releaseStock(6);
      const input = { requestId: randomUUID(), draft: stockDraft(itemId, 10) };
      const [first, retry] = await Promise.all([
        okay<{ id: string }>(post(saveAndRelease, input)),
        okay<{ id: string }>(post(saveAndRelease, input)),
      ]);
      expect(first).toEqual(retry);
      expect(await okay(post(`/orders/${first.id}`, undefined, { method: "GET" }))).toMatchObject({
        status: "open",
        lines: [{ reserved: 6, outstanding: 10 }],
      });
      await fixture.run(async (tx) => {
        expect(await tx.financeStockItem.findUniqueOrThrow({ where: { id: itemId } }))
          .toMatchObject({ onHand: 6, reserved: 6 });
        expect(await tx.financeStockMovement.count({ where: { itemId, reservedDelta: { gt: 0 } } }))
          .toBe(1);
        expect(await tx.auditEvent.count({
          where: { action: "sales.order.released", resourceId: first.id },
        })).toBe(1);
      });

      const changed = await post(saveAndRelease, {
        ...input,
        draft: { ...input.draft, lines: [{ ...input.draft.lines[0]!, quantity: 11 }] },
      });
      expect(changed.statusCode).toBe(409);
      expect((await post(saveAndRelease, input, { actor: "viewer" })).statusCode).toBe(403);
      expect((await post(saveAndRelease, input, { actor: "outsider" })).statusCode).toBe(404);
      const other = await post(saveAndRelease, input, { projectId: fixture.otherProjectId });
      expect(other.statusCode).toBeGreaterThanOrEqual(400);
    });

    it("rolls back both a new draft and an existing draft patch when release validation fails", async () => {
      const itemId = await releaseStock(6);
      const draftInput = stockDraft(itemId, 10);
      await denied(post(saveAndRelease, {
        requestId: randomUUID(), draft: draftInput, destinationKind: "service",
      }), "ORDER_PHYSICAL_DESTINATION_REQUIRED");
      expect(await fixture.run((tx) =>
        tx.financeSaleOrder.count({ where: { draftRequestId: draftInput.id } }))).toBe(0);

      const saved = await okay<SalesOrderDraftView>(post("/order-drafts", draftInput));
      const request = {
        requestId: randomUUID(),
        draftId: saved.id,
        patch: { expectedVersion: saved.version, promisedDeliveryOn: "2027-01-20" },
      };
      await denied(post(saveAndRelease, {
        ...request, destinationKind: "service",
      }), "ORDER_PHYSICAL_DESTINATION_REQUIRED");
      const afterFailure = await okay<SalesOrderDraftView>(
        post(`/order-drafts/${saved.id}`, undefined, { method: "GET" }),
      );
      expect(afterFailure).toMatchObject({ status: "draft", version: saved.version });
      expect(afterFailure.promisedDeliveryOn).toBe(saved.promisedDeliveryOn);
      expect(await fixture.run((tx) =>
        tx.financeStockItem.findUniqueOrThrow({ where: { id: itemId } })))
        .toMatchObject({ onHand: 6, reserved: 0 });

      expect(await okay(post(saveAndRelease, request))).toEqual({ id: saved.id });
      expect(await okay(post(saveAndRelease, request))).toEqual({ id: saved.id });
      expect(await okay(post(`/orders/${saved.id}`, undefined, { method: "GET" })))
        .toMatchObject({ status: "open", lines: [{ reserved: 6 }] });
      expect(await fixture.run((tx) =>
        tx.financeSaleOrder.findUniqueOrThrow({ where: { id: saved.id } })))
        .toMatchObject({ releaseSnapshot: { promisedDeliveryOn: "2027-01-20" } });
    });

    it("serializes reservations by stock and enforces the Inventory write role", async () => {
      const itemId = await releaseStock(6);
      await authDb.projectMemberModuleRole.create({
        data: {
          workspaceId: fixture.workspaceId, projectId: fixture.projectId,
          userId: fixture.people.editor!.id, moduleId: "inventory", role: "viewer",
        },
      });
      const input = { requestId: randomUUID(), draft: stockDraft(itemId, 5) };
      const second = { requestId: randomUUID(), draft: stockDraft(itemId, 5) };
      try {
        const refused = await post(saveAndRelease, input, { actor: "editor" });
        expect(refused.statusCode, refused.body).toBe(403);
        expect(await fixture.run((tx) =>
          tx.financeSaleOrder.count({ where: { draftRequestId: input.draft.id } }))).toBe(0);
        expect(await fixture.run((tx) =>
          tx.financeStockItem.findUniqueOrThrow({ where: { id: itemId } })))
          .toMatchObject({ reserved: 0 });
      } finally {
        await authDb.projectMemberModuleRole.deleteMany({
          where: { projectId: fixture.projectId, userId: fixture.people.editor!.id, moduleId: "inventory" },
        });
      }
      const orders = await Promise.all([input, second].map((payload) =>
        okay<{ id: string }>(post(saveAndRelease, payload))));
      const quantities = await fixture.run(async (tx) => {
        const lines = await tx.financeSaleLine.findMany({
          where: { orderId: { in: orders.map(({ id }) => id) }, itemId },
          select: { reserved: true },
        });
        return lines.map(({ reserved }) => reserved.toNumber()).sort();
      });
      expect(quantities).toEqual([1, 5]);
    });

    it("resolves taxable jurisdiction on the server and blocks release until a missing rate is configured", async () => {
      const inventory = process.env.ORBIT_INVENTORY;
      vi.stubEnv("ORBIT_INVENTORY", "true");
      const taxClassId = randomUUID();
      const fixtureIds = await fixture.run(async (tx, { workspaceId, projectId }) => {
        const { articleId } = await tx.financeStockItem.findUniqueOrThrow({ where: { id: fixture.itemId } });
        const article = await tx.inventoryArticle.findUniqueOrThrow({ where: { id: articleId } });
        await tx.erpTaxClass.create({
          data: { id: taxClassId, workspaceId, projectId, code: "AP08-RELEASE-VAT", name: "Synthetic jurisdiction rates" },
        });
        await tx.erpTaxClassRate.create({
          data: {
            id: randomUUID(), taxClassId, workspaceId, projectId, countryCode: "DE",
            basisPoints: 1900, effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
          },
        });
        await tx.inventoryArticle.update({ where: { id: articleId }, data: { taxClassId } });
        return { articleId, previousClass: article.taxClassId, sku: article.sku };
      });
      try {
        const base = draft();
        const taxContext = { countryCode: "DE", on: "2026-12-20" };
        const position = { ...base.lines[0]!, quantity: 1, unitNet: "100.00", taxBasisPoints: 0 };
        const automatic = await okay(post("/tax-preview", {
          reference: { customerId },
          destination: { country: "DE" },
          lines: [{ id: position.id, itemId: position.itemId, taxBasisPoints: 0 }],
        }));
        expect(automatic).toMatchObject({
          taxContext: { automatic: true, countryCode: "DE", dispatchCountry: "DE", treatment: "taxable" },
          lines: [{ taxBasisPoints: 1900, taxEvidence: { status: "resolved", classId: taxClassId } }],
        });
        const saved = await okay<SalesOrderDraftView>(post("/order-drafts", { ...base, taxContext, lines: [position] }));
        expect(saved.amounts.totals.gross).toBe("119.00");
        expect(saved.lines[0]).toMatchObject({ taxBasisPoints: 1900, taxEvidence: { status: "resolved", classId: taxClassId } });
        const patchPath = `/order-drafts/${saved.id}`;
        const previewPath = `/orders/${saved.id}/release-preview`;
        const at = { ...taxContext, countryCode: "AT" };
        const missing = await okay<SalesOrderDraftView>(post(patchPath, {
          expectedVersion: saved.version, taxContext: at,
        }, { method: "PATCH" }));
        expect(missing.lines[0]?.taxEvidence).toMatchObject({ countryCode: "AT", status: "missing" });
        await denied(post(previewPath, undefined, { method: "GET" }), "SALES_TAX_RATE_MISSING", 422);
        const rateId = randomUUID();
        await fixture.run((tx, { workspaceId, projectId }) => tx.erpTaxClassRate.create({
          data: {
            id: rateId, taxClassId, workspaceId, projectId, countryCode: "AT",
            basisPoints: 2000, effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
          },
        }));
        await denied(post(previewPath, undefined, { method: "GET" }), "SALES_TAX_REVIEW_REQUIRED");
        const reviewed = await okay<SalesOrderDraftView>(post(patchPath, {
          expectedVersion: missing.version, lines: [position],
        }, { method: "PATCH" }));
        expect(reviewed.amounts.totals.gross).toBe("120.00");
        expect(reviewed.lines[0]?.taxEvidence).toMatchObject({ rateId });
        const released = await okay<Order>(post(`/orders/${saved.id}/release`, approval(await preview(saved.id))));
        expect(released.lines[0]).toMatchObject({ taxBasisPoints: 2000 });
        expect(await okay(post(`/records/order/${released.id}`, undefined, { method: "GET" })))
          .toMatchObject({ lines: [{ articleNumber: fixtureIds.sku }] });
        const original = await fixture.run((tx) =>
          tx.financeSaleOrder.findUniqueOrThrow({ where: { id: released.id }, select: { releaseSnapshot: true } }),
        );
        expect(original.releaseSnapshot).toMatchObject({
          taxContext: at, lines: [{ taxBasisPoints: 2000, taxEvidence: { rateId } }],
        });
      } finally {
        await fixture.run((tx) => tx.inventoryArticle.update({
          where: { id: fixtureIds.articleId }, data: { taxClassId: fixtureIds.previousClass },
        }));
        vi.stubEnv("ORBIT_INVENTORY", inventory);
      }
    });

    it("adopts scoped customer terms and freezes them until an explicit draft change", async () => {
      const billing = {
        street: "Synthetic Billing Street", city: "Berlin", postalCode: "10115", countryCode: "DE",
      };
      const shipping = {
        street: "Synthetic Shipping Avenue", city: "Vienna", postalCode: "1010", countryCode: "AT",
      };
      const [id, identityId, paymentId, billingId] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
      await fixture.run(async (tx, s) => {
        const tenant = { workspaceId: s.workspaceId, projectId: s.projectId };
        await tx.financeCounterparty.create({ data: {
          ...tenant, id: identityId, name: "Synthetic order terms recipient", normalizedName: "synthetic order terms recipient",
          roles: ["customer"],
        } });
        await tx.financePaymentCondition.create({ data: {
          ...tenant, id: paymentId, kind: "term", code: "AP08UX13NET30", name: "Synthetic Net 30", dueDays: 30,
        } });
        await tx.salesCustomerProfile.create({ data: {
          ...tenant, id, partnerId: identityId, number: 9213,
          defaultCurrency: "EUR", defaultPaymentTermId: paymentId,
          deliveryTerms: "Synthetic loading bay", dispatchInstructions: "Synthetic dispatch note",
        } });
        await tx.businessPartnerAddress.createMany({ data: [
          { ...tenant, id: billingId, partnerId: identityId, audience: "crm", kind: "billing", isDefault: true, ...billing },
          { ...tenant, id: randomUUID(), partnerId: identityId, audience: "crm", kind: "shipping", isDefault: true, ...shipping },
          { ...tenant, id: randomUUID(), partnerId: identityId, audience: "inventory", kind: "shipping", isDefault: true, ...shipping, street: "Hidden Inventory address" },
        ] });
      });

      const defaultsPath = `/order-drafts/customer-defaults/${id}`;
      const response = await post(defaultsPath, undefined, { method: "GET" });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      const defaults = salesOrderDraftCustomerDefaults.parse(response.json());
      expect(defaults).toMatchObject({
        address: billing, currency: "EUR",
        terms: {
          shippingAddress: shipping, paymentConditions: { term: { id: paymentId, dueDays: 30 } },
          deliveryDetails: { deliveryTerms: "Synthetic loading bay", dispatchInstructions: "Synthetic dispatch note" },
        },
      });
      expect(defaults.terms.contentLanguage).toBeDefined();
      expect((await post(defaultsPath, undefined, { method: "GET", actor: "viewer" })).statusCode).toBe(403);
      expect((await post(defaultsPath, undefined, { method: "GET", actor: "outsider" })).statusCode).toBe(404);
      await denied(post(`/order-drafts/customer-defaults/${randomUUID()}`, undefined, { method: "GET" }), "NOT_FOUND", 404);

      const created = await okay<SalesOrderDraftView>(post("/order-drafts", {
        ...draft(), customerId: id, address: defaults.address, currency: defaults.currency,
        terms: {
          contentLanguage: defaults.terms.contentLanguage, shippingAddress: defaults.terms.shippingAddress,
          paymentTermId: paymentId, deliveryDetails: defaults.terms.deliveryDetails,
        },
      }));
      const path = `/order-drafts/${created.id}`;
      expect(created.terms).toEqual(defaults.terms);
      await fixture.run(async (tx) => {
        await tx.businessPartnerAddress.update({ where: { id: billingId }, data: { street: "Changed master billing" } });
        await tx.financePaymentCondition.update({ where: { id: paymentId }, data: { dueDays: 45, version: 2 } });
      });
      const reopened = await okay<SalesOrderDraftView>(post(path, undefined, { method: "GET" }));
      expect(reopened.address).toEqual(billing);
      expect(reopened.terms).toEqual(defaults.terms);
      const echo = await okay<SalesOrderDraftView>(post(path, {
        expectedVersion: reopened.version, terms: { paymentTermId: paymentId },
      }, { method: "PATCH" }));
      expect(echo.version).toBe(reopened.version);
      expect(echo.terms?.paymentConditions?.term?.dueDays).toBe(30);
      await denied(post(path, {
        expectedVersion: echo.version, terms: { paymentTermId: randomUUID() },
      }, { method: "PATCH" }), "NOT_FOUND", 404);
      const refreshed = await okay<SalesOrderDraftView>(post(path, {
        expectedVersion: echo.version,
        terms: { refreshPaymentConditions: true, deliveryDetails: { deliveryTerms: "Manual order instructions" } },
      }, { method: "PATCH" }));
      expect(refreshed.version).toBe(echo.version + 1);
      expect(refreshed.terms).toMatchObject({
        shippingAddress: shipping,
        paymentConditions: { term: { dueDays: 45, version: 2 } },
        deliveryDetails: { deliveryTerms: "Manual order instructions", dispatchInstructions: "Synthetic dispatch note" },
      });
      const pickup = await okay<SalesOrderReleasePreview>(post(
        `/orders/${created.id}/release-preview?destinationKind=pickup`, undefined, { method: "GET" },
      ));
      expect(pickup).toMatchObject({
        destination: { kind: "pickup", country: "DE" }, documentAddresses: { billing },
      });
      expect(pickup.documentAddresses).not.toHaveProperty("shipping");
      const pinned = await preview(created.id);
      expect(pinned).toMatchObject({
        contentLanguage: defaults.terms.contentLanguage,
        destination: { kind: "delivery", country: "AT" },
        documentAddresses: { billing, shipping },
        paymentConditions: { term: { dueDays: 45 } },
        deliveryDetails: { deliveryTerms: "Manual order instructions" },
      });
      const released = await okay<Order>(post(`/orders/${created.id}/release`, approval(pinned)));
      expect(released.status).toBe("open");
      const record = await okay(post(`/records/order/${created.id}`, undefined, { method: "GET" }));
      expect(record).toMatchObject({
        documentAddresses: { billing, shipping },
        paymentConditions: { term: { dueDays: 45 } },
        deliveryDetails: { deliveryTerms: "Manual order instructions" },
      });
      const current = await okay(post(defaultsPath, undefined, { method: "GET" }));
      expect(current).toMatchObject({
        address: { street: "Changed master billing" },
        terms: { deliveryDetails: { deliveryTerms: "Synthetic loading bay" } },
      });
    });

    it("binds representative changes to direct approval and freezes accepted offer orders on insert", async () => {
      vi.stubEnv("ORBIT_REPRESENTATIVES", "true");
      setEntitlementsResolver(() => {
        const base = defaultEntitlements();
        return {
          ...base,
          modulesAllowed: new Set([...base.modulesAllowed!, "representatives"]),
          license: {
            ...base.license!,
            modules: { ...base.license!.modules, representatives: "active" },
          },
        };
      });
      const assign = (revision: number) =>
        fixture.run(async (tx, scope) => {
          const tenant = {
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
          };
          const representativeName = `Synthetic representative ${revision}`;
          const partner = await tx.financeCounterparty.create({
            data: {
              ...tenant,
              id: randomUUID(),
              name: representativeName,
              normalizedName: representativeName.toLowerCase(),
            },
          });
          const assignment = await tx.representativeAssignmentRevision.create({
            data: {
              ...tenant,
              id: randomUUID(),
              customerId: partnerId,
              revision,
              representativeId: partner.id,
              ruleKey: "AP08-40-TEST",
              ruleVersion: revision,
              effectiveAt: new Date(`2020-01-0${revision}T00:00:00Z`),
              recordedBy: scope.userId,
            },
          });
          return {
            status: "assigned",
            assignmentRevisionId: assignment.id,
            representativeId: partner.id,
            representativeName,
            revision,
            ruleKey: assignment.ruleKey,
            ruleVersion: assignment.ruleVersion,
          };
        });

      try {
        await fixture.run((tx, scope) =>
          tx.projectModule.create({
            data: {
              workspaceId: scope.workspaceId,
              projectId: scope.projectId,
              moduleId: "representatives",
              moduleVersion: "1.0.0",
              enabled: true,
            },
          }),
        );
        await assign(1);
        const saved = await okay<SalesOrderDraftView>(
          post("/order-drafts", draft(false)),
        );
        const releasePath = `/orders/${saved.id}/release`;
        const earlier = await preview(saved.id);
        const frozen = await assign(2);
        await denied(
          post(releasePath, approval(earlier)),
          "ORDER_RELEASE_APPROVAL_CHANGED",
        );
        const approved = approval(await preview(saved.id));
        const bound = await okay<Order>(post(releasePath, approved));
        expect(bound).not.toHaveProperty("releaseSnapshot");
        expect(bound).not.toHaveProperty("representative");
        expect(bound).not.toHaveProperty("offerRepresentativeSnapshot");

        const offer = await okay<{ id: string }>(
          post("/offers", {
            companyId: fixture.companies.customerA!.id,
            externalKey: randomUUID(),
            revision: 1,
            lifecycle: "draft",
            snapshot: {
              businessType: "B2B",
              currency: "EUR",
              recipient: {
                name: "Synthetic company A",
                address: "1 Test Street",
                country: "DE",
              },
              lines: [
                {
                  description: "Synthetic accepted service",
                  quantity: 1,
                  unit: "hour",
                  unitNet: "30.00",
                  taxBasisPoints: 1900,
                },
              ],
            },
          }),
        );
        const offerPath = `/offers/${offer.id}`;
        await okay(post(offerPath + "/release", { confirmed: true }));
        await okay(post(offerPath + "/accept", { confirmed: true }));
        const fromOffer = await okay<Order>(
          post(offerPath + "/order", undefined),
        );
        expect(fromOffer).not.toHaveProperty("offerRepresentativeSnapshot");

        await assign(3);
        expect((await okay<Order>(post(releasePath, approved))).id).toBe(
          bound.id,
        );
        expect(
          (await okay<Order>(post(offerPath + "/order", undefined))).id,
        ).toBe(fromOffer.id);
        await fixture.run(async (tx) => {
          const direct = await tx.financeSaleOrder.findUniqueOrThrow({
            where: { id: bound.id },
          });
          const accepted = await tx.financeSaleOrder.findUniqueOrThrow({
            where: { id: fromOffer.id },
          });
          expect(direct.releaseSnapshot).toMatchObject({
            representative: frozen,
          });
          expect(accepted.releaseSnapshot).toBeNull();
          expect(accepted.offerRepresentativeSnapshot).toEqual(frozen);
        });
        await expect(
          fixture.run((tx) =>
            tx.financeSaleOrder.update({
              where: { id: fromOffer.id },
              data: { offerRepresentativeSnapshot: { status: "unassigned" } },
            }),
          ),
        ).rejects.toThrow("SALE_ORDER_OFFER_REPRESENTATIVE_IMMUTABLE");
      } finally {
        setEntitlementsResolver();
        vi.stubEnv("ORBIT_REPRESENTATIVES", "false");
      }
    });

    it("releases once under parallel requests and proceeds through regular delivery and invoicing", async () => {
      const input = draft();
      const saved = await okay<SalesOrderDraftView>(
        post("/order-drafts", input),
      );
      const path = `/orders/${saved.id}`;
      expect(saved.draftReference).toMatch(/^ENT-[0-9]{4}-[0-9]{6,}$/u);
      const release = approval(await preview(saved.id));
      await fixture.run(async (tx) => {
        expect(
          await tx.financeSaleLine.count({ where: { orderId: saved.id } }),
        ).toBe(0);
        expect(
          await tx.inventoryProductOperationCheck.count({
            where: { referenceKind: "order", referenceId: saved.id },
          }),
        ).toBe(0);
      });
      const stockBefore = await fixture.run((tx) =>
        tx.financeStockItem.findUniqueOrThrow({
          where: { id: fixture.itemId },
        }),
      );
      await denied(
        post(path + "/release", { ...release, expectedVersion: 2 }),
        "SALES_ORDER_DRAFT_CONFLICT",
      );
      await denied(
        post(path + "/release", { ...release, destinationKind: "service" }),
        "ORDER_PHYSICAL_DESTINATION_REQUIRED",
      );
      expect(
        (await post(path + "/release", release, { actor: "viewer" }))
          .statusCode,
      ).toBe(403);
      expect(
        (await post(path + "/release", release, { actor: "outsider" }))
          .statusCode,
      ).toBe(404);
      expect(
        (
          await post(path + "/release", release, {
            projectId: fixture.otherProjectId,
          })
        ).statusCode,
      ).toBe(404);
      expect(
        (await post(path + "/release", { expectedVersion: 1, confirmed: true }))
          .statusCode,
      ).toBe(400);
      expect(
        (
          await post(path + "/release-preview", undefined, {
            method: "GET",
            actor: "viewer",
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await post(path + "/release-preview", undefined, {
            method: "GET",
            projectId: fixture.otherProjectId,
          })
        ).statusCode,
      ).toBe(404);

      const [first, repeated] = await Promise.all([
        okay<Order>(post(path + "/release", release)),
        okay<Order>(post(path + "/release", release)),
      ]);
      expect(first).toEqual(repeated);
      expect(first).toMatchObject({
        id: saved.id,
        status: "open",
        releaseVersion: 2,
        offerId: null,
        destination: { kind: "delivery", country: "DE" },
        lines: [{ sourceDraftLineId: input.lines[0]!.id, reserved: 0 }],
      });
      expect(first.lines[0]!.id).not.toBe(input.lines[0]!.id);
      await denied(
        post(path + "/release", { ...release, destinationKind: "pickup" }),
        "ORDER_RELEASE_RETRY_CONFLICT",
      );
      await denied(post("/order-drafts", input), "RETRY_CONFLICT");

      await fixture.run(async (tx, s) => {
        const row = await tx.financeSaleOrder.findUniqueOrThrow({
          where: { id: saved.id },
        });
        expect(row.draftReference).toBe(saved.draftReference);
        expect(row.releaseSnapshot).toMatchObject({
          partnerId,
          address: input.address,
          deliveryDetails: { deliveryTerms: "Synthetic loading-bay delivery" },
          paymentConditions: {
            term: { id: termId, name: "Synthetic release net 30", dueDays: 30 },
          },
          amounts: { totals: { gross: "71.40" } },
        });
        expect(
          await tx.financeSaleLine.count({ where: { orderId: saved.id } }),
        ).toBe(1);
        expect(
          await tx.financeStockItem.findUniqueOrThrow({
            where: { id: fixture.itemId },
          }),
        ).toEqual(stockBefore);
        expect(
          await tx.auditEvent.count({
            where: {
              action: "sales.order.released",
              resourceId: saved.id,
              projectId: s.projectId,
            },
          }),
        ).toBe(1);
        await tx.financeCounterparty.update({
          where: { id: partnerId },
          data: { name: "Synthetic renamed master" },
        });
        await tx.salesCustomerProfile.update({
          where: { id: customerId },
          data: {
            defaultPaymentTermId: null,
            deliveryTerms: "Synthetic changed master terms",
          },
        });
      });

      const read = (suffix: string) =>
        app.inject({
          method: "GET",
          url: `/api/projects/${fixture.projectId}/finance/sales${suffix}`,
          headers: { cookie: cookies.get("owner")! },
        });
      const listing = await read(`/orders?customerId=${partnerId}`);
      expect(listing.statusCode, listing.body).toBe(200);
      const officialReference = `ORD-${saved.id.toUpperCase()}`;
      expect(listing.json().items).toContainEqual(
        expect.objectContaining({
          id: saved.id,
          orderNumber: officialReference,
          orderStatus: "open",
          releaseStatus: "released",
        }),
      );
      for (const reference of [
        saved.draftReference!,
        saved.reference,
        officialReference,
      ]) {
        const found = await read(`/orders?q=${encodeURIComponent(reference)}`);
        expect(found.statusCode, found.body).toBe(200);
        expect(found.json()).toMatchObject({
          total: 1,
          items: [{ id: saved.id, orderNumber: officialReference, orderStatus: "open" }],
        });
        expect(found.json().items[0]).not.toHaveProperty("draftReference");
        const history = await read(
          `/partners/${partnerId}/history?kind=order&q=${encodeURIComponent(reference)}`,
        );
        expect(history.statusCode, history.body).toBe(200);
        expect(history.json().items).toMatchObject([
          { id: saved.id, reference: officialReference },
        ]);
        expect(history.json().items[0]).not.toHaveProperty("draftReference");
      }
      const record = await read(`/records/order/${saved.id}`);
      expect(record.statusCode, record.body).toBe(200);
      expect(record.json()).toMatchObject({ id: saved.id, reference: officialReference });
      expect(record.json()).not.toHaveProperty("draftReference");
      const history = await read(`/partners/${partnerId}/history?kind=order`);
      expect(history.statusCode, history.body).toBe(200);
      expect(history.json().items).toContainEqual(
        expect.objectContaining({ id: saved.id, state: "open", revision: 2 }),
      );

      const lineId = first.lines[0]!.id;
      const issue = {
        expectedRevision: first.releaseVersion,
        issuerReleaseId: issuerId,
        confirmed: true,
      };
      const archived = await okay<SalesOrderConfirmation>(
        post(path + "/confirmations", issue),
      );
      expect(archived.snapshot).toMatchObject({
        orderId: saved.id,
        orderRevision: 2,
        recipient: {
          name: saved.customerName,
          address: "Synthetic delivery street 16a\n10115 Berlin",
        },
        paymentConditions: { term: { id: termId, dueDays: 30 } },
        deliveryTerms: "Synthetic loading-bay delivery",
        lines: [{ lineId, sourceLineId: input.lines[0]!.id }],
        totals: { gross: "71.40" },
      });
      const pdfPath = `/order-confirmations/${archived.id}/pdf`;
      const pdf = await read(pdfPath);
      expect(pdf.statusCode, pdf.body).toBe(200);
      expect(pdf.rawPayload.toString("latin1")).toContain(
        "Synthetic release net 30",
      );
      await okay(
        post(path + "/reserve", {
          externalKey: randomUUID(),
          lines: [{ lineId, quantity: 1 }],
        }),
      );
      const today = new Date().toISOString().slice(0, 10);
      const delivery = await okay<{ id: string }>(
        post(path + "/deliver", {
          externalKey: randomUUID(),
          deliveredOn: today,
          lines: [{ lineId, quantity: 1 }],
        }),
      );
      await fixture.run(async (tx, s) => {
        expect(await fulfilmentReference(tx, s, delivery.id)).toMatchObject({
          companyId: fixture.companies.customerA!.id,
          shippable: [{ lineId, quantity: 1 }],
        });
      });
      const invoice = await okay<{ snapshot: unknown }>(
        post(`/deliveries/${delivery.id}/issue`, {
          issuerReleaseId: issuerId,
          issueDate: today,
          confirmed: true,
        }),
      );
      expect(invoice.snapshot).toMatchObject({
        orderId: saved.id,
        orderRevision: 2,
        recipient: {
          name: saved.customerName,
          address: "Synthetic delivery street 16a\n10115 Berlin",
        },
        paymentConditions: { term: { id: termId, dueDays: 30 } },
        total: "35.70",
      });
      expect(await okay(post(path + "/confirmations", issue))).toEqual(
        archived,
      );
      expect((await read(pdfPath)).rawPayload).toEqual(pdf.rawPayload);
      expect(await okay<Order>(post(path + "/release", release))).toMatchObject(
        {
          id: saved.id,
          releaseVersion: 2,
        },
      );
    });

    it("does not commit terms that changed after the approver reviewed the preview", async () => {
      await fixture.run((tx) =>
        tx.salesCustomerProfile.update({
          where: { id: customerId },
          data: {
            defaultPaymentTermId: null,
            deliveryTerms: "Synthetic reviewed release terms",
            version: { increment: 1 },
          },
        }),
      );
      const saved = await okay<SalesOrderDraftView>(
        post("/order-drafts", draft(false)),
      );
      const path = `/orders/${saved.id}/release`;
      const shown = await preview(saved.id);
      expect(shown.paymentConditions).toBeUndefined();
      expect(shown).toMatchObject({
        expectedVersion: 1,
        deliveryDetails: { deliveryTerms: "Synthetic reviewed release terms" },
      });
      await fixture.run((tx) =>
        tx.salesCustomerProfile.update({
          where: { id: customerId },
          data: {
            defaultPaymentTermId: termId,
            deliveryTerms: "Synthetic current release terms",
            version: { increment: 1 },
          },
        }),
      );
      await denied(
        post(path, approval(shown)),
        "ORDER_RELEASE_APPROVAL_CHANGED",
      );
      await fixture.run(async (tx) => {
        expect(
          await tx.financeSaleLine.count({ where: { orderId: saved.id } }),
        ).toBe(0);
        const row = await tx.financeSaleOrder.findUniqueOrThrow({
          where: { id: saved.id },
        });
        expect(row).toMatchObject({
          status: "draft",
          releaseVersion: null,
          releasedAt: null,
        });
      });

      const renewed = await preview(saved.id);
      expect(renewed.approvalHash).not.toBe(shown.approvalHash);
      expect(renewed).toMatchObject({
        expectedVersion: 1,
        paymentConditions: { term: { id: termId, dueDays: 30 } },
        deliveryDetails: { deliveryTerms: "Synthetic current release terms" },
      });
      await okay(post(path, approval(renewed)));
      await denied(post(path, approval(shown)), "ORDER_RELEASE_RETRY_CONFLICT");
      await fixture.run(async (tx) => {
        const row = await tx.financeSaleOrder.findUniqueOrThrow({
          where: { id: saved.id },
        });
        expect(row.releaseSnapshot).toMatchObject({
          approvalHash: renewed.approvalHash,
          paymentConditions: renewed.paymentConditions!,
          deliveryDetails: renewed.deliveryDetails!,
        });
      });
    });

    it("rejects archived customers, blocked partners and stock no longer eligible for Sale", async () => {
      const saved = await okay<SalesOrderDraftView>(
        post("/order-drafts", draft()),
      );
      const path = `/orders/${saved.id}/release`;
      await fixture.run((tx) =>
        tx.salesCustomerProfile.update({
          where: { id: customerId },
          data: { active: false },
        }),
      );
      await denied(post(path, rejectedRelease), "CUSTOMER_PROFILE_ARCHIVED");
      await fixture.run(async (tx) => {
        await tx.salesCustomerProfile.update({
          where: { id: customerId },
          data: { active: true },
        });
        await tx.financeCounterparty.update({
          where: { id: partnerId },
          data: { blockedAt: new Date() },
        });
      });
      await denied(post(path, rejectedRelease), "PARTNER_BLOCKED");
      await fixture.run(async (tx) => {
        const stock = await tx.financeStockItem.findUniqueOrThrow({
          where: { id: fixture.itemId },
        });
        await tx.financeCounterparty.update({
          where: { id: partnerId },
          data: { blockedAt: null },
        });
        await tx.inventoryArticle.update({
          where: { id: stock.articleId },
          data: { salesEnabled: false },
        });
      });
      await denied(post(path, rejectedRelease), "ARTICLE_SALE_DISABLED");
      await fixture.run(async (tx) => {
        const stock = await tx.financeStockItem.findUniqueOrThrow({
          where: { id: fixture.itemId },
        });
        await tx.inventoryArticle.update({
          where: { id: stock.articleId },
          data: { salesEnabled: true },
        });
        await tx.salesCustomerProfile.update({
          where: { id: customerId },
          data: { deliveryTerms: "東京" },
        });
      });
      await denied(
        post(path, rejectedRelease),
        "ORDER_TEXT_PDF_UNSUPPORTED",
        422,
      );
      await fixture.run((tx) =>
        tx.salesCustomerProfile.update({
          where: { id: customerId },
          data: { deliveryTerms: null },
        }),
      );
      await fixture.run(async (tx) => {
        expect(
          await tx.financeSaleLine.count({ where: { orderId: saved.id } }),
        ).toBe(0);
        const order = await tx.financeSaleOrder.findUniqueOrThrow({
          where: { id: saved.id },
        });
        expect(order).toMatchObject({
          status: "draft",
          releaseVersion: null,
          releasedAt: null,
        });
      });
    });

    it("keeps a reused draft line identity scoped to its two independent order positions", async () => {
      await authDb.organizationModule.upsert({
        where: {
          workspaceId_moduleId: {
            workspaceId: fixture.workspaceId,
            moduleId: "sales",
          },
        },
        create: {
          workspaceId: fixture.workspaceId,
          moduleId: "sales",
          enabled: true,
          changedBy: fixture.people.owner!.id,
        },
        update: { enabled: true },
      });
      const standaloneCustomer = await fixture.run(async (tx, s) => {
        const scope = { workspaceId: s.workspaceId, projectId: s.projectId };
        await tx.projectModule.upsert({
          where: {
            workspaceId_projectId_moduleId: { ...scope, moduleId: "sales" },
          },
          create: {
            ...scope,
            moduleId: "sales",
            moduleVersion: "1.0.0",
            enabled: true,
          },
          update: { enabled: true },
        });
        await tx.projectModule.updateMany({
          where: {
            ...scope,
            moduleId: { in: ["finance", "crm", "inventory"] },
          },
          data: { enabled: false },
        });
        const partner = await tx.financeCounterparty.create({
          data: {
            ...scope,
            id: randomUUID(),
            name: "Synthetic standalone customer",
            normalizedName: "synthetic standalone customer",
            roles: ["customer"],
          },
        });
        return tx.salesCustomerProfile.create({
          data: {
            ...scope,
            id: randomUUID(),
            partnerId: partner.id,
            number: 914,
          },
        });
      });
      const first = { ...draft(false), customerId: standaloneCustomer.id };
      const second = { ...first, id: randomUUID() };
      const a = await okay<SalesOrderDraftView>(post("/order-drafts", first));
      const b = await okay<SalesOrderDraftView>(post("/order-drafts", second));
      const [approvingA, approvingB] = await Promise.all([
        preview(a.id),
        preview(b.id),
      ]);
      await denied(
        post(`/orders/${b.id}/release`, approval(approvingA)),
        "ORDER_RELEASE_APPROVAL_CHANGED",
      );
      const [one, two] = await Promise.all([
        okay<Order>(post(`/orders/${a.id}/release`, approval(approvingA))),
        okay<Order>(post(`/orders/${b.id}/release`, approval(approvingB))),
      ]);
      expect(one).toMatchObject({ destination: { kind: "service" } });
      expect(one.lines[0]!.sourceDraftLineId).toBe(first.lines[0]!.id);
      expect(two.lines[0]!.sourceDraftLineId).toBe(first.lines[0]!.id);
      expect(one.lines[0]!.id).not.toBe(two.lines[0]!.id);
    });
  },
);
