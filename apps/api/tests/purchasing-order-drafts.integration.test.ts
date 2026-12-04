import { randomBytes, randomUUID } from "node:crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import type { z } from "zod";
import type { orderDraft } from "../../../packages/schemas/src/purchasing-order-drafts.ts";
import type { PurchaseOrder } from "../../../packages/schemas/src/purchasing-orders.ts";
import type {
  DeliveryTerm,
  DeliveryTermPage,
  SupplierDeliveryTermView,
} from "../../../packages/schemas/src/purchasing-delivery-terms.ts";
import type {
  SupplierPaymentMethodOptionsView,
  SupplierPaymentTermOptionsView,
} from "../../../packages/schemas/src/purchasing-payment-terms.ts";
import type {
  SourcePrice,
  Supplier,
} from "../../../packages/schemas/src/purchasing.ts";
import { makeAuth } from "../src/auth.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { buildServer } from "../src/server.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "Purchasing sourced order drafts",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let workspaceId: string;
    let projectId: string;
    let otherProjectId: string;
    const accounts = new Map<string, { id: string; cookie: string }>();
    let requestAddress = 0;

    beforeEach(() => {
      requestAddress += 1;
    });

    function request(
      method: "GET" | "POST" | "PATCH" | "PUT",
      path: string,
      payload?: object,
      actor = "owner",
      project = projectId,
    ) {
      return app.inject({
        method,
        remoteAddress: `198.18.96.${requestAddress}`,
        url: `/api/projects/${project}${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: accounts.get(actor)!.cookie,
        },
        ...(payload ? { payload } : {}),
      });
    }
    async function success<T>(
      response: ReturnType<typeof request>,
    ): Promise<T> {
      const result = await response;
      expect(result.statusCode, result.body).toBe(200);
      return result.json<T>();
    }
    async function failure(
      response: ReturnType<typeof request>,
      status: number,
      code: string,
    ) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(status);
      expect(result.json()).toMatchObject({ error: { code } });
    }

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_PURCHASING: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_FINANCE: "true",
        ORBIT_CRM: "false",
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }))
        vi.stubEnv(key, value);
      const grant = defaultEntitlements();
      setEntitlementsResolver((id) =>
        id === workspaceId
          ? {
              ...grant,
              modulesAllowed: new Set([...grant.modulesAllowed!, "purchasing"]),
              license: {
                ...grant.license!,
                modules: { ...grant.license!.modules, purchasing: "active" },
              },
            }
          : grant,
      );
      app = await buildServer();
      for (const [index, role] of ["owner", "editor", "viewer"].entries()) {
        const email = `ap02-purchase-draft-${randomUUID()}@example.invalid`;
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: { email, password, name: `Synthetic purchase draft ${role}` },
        });
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${index + 15}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(response.statusCode).toBe(200);
        const cookies = response.headers["set-cookie"];
        accounts.set(role, {
          id: user.id,
          cookie: (Array.isArray(cookies) ? cookies : [cookies])
            .map((v) => v!.split(";")[0])
            .join("; "),
        });
      }
      workspaceId = (
        await authDb.workspace.create({
          data: {
            name: "Synthetic purchase-draft organization",
            members: {
              create: [...accounts].map(([role, { id }]) => ({
                userId: id,
                role,
              })),
            },
          },
        })
      ).id;
      async function createProject(name: string) {
        const { id } = await authDb.project.create({
          data: {
            workspaceId,
            name,
            members: {
              create: ["editor", "viewer"].map((role) => ({
                userId: accounts.get(role)!.id,
                role,
              })),
            },
          },
        });
        await scoped(workspaceId, id, (tx) =>
          tx.projectModule.createMany({
            data: ["purchasing", "inventory", "finance"].map((moduleId) => ({
              workspaceId,
              projectId: id,
              moduleId,
              moduleVersion: "1.0.0",
              enabled: true,
            })),
          }),
        );
        return id;
      }
      projectId = await createProject("Order draft pilot");
      otherProjectId = await createProject("Sibling order drafts");
      await authDb.projectMemberModuleRole.create({
        data: {
          workspaceId,
          projectId,
          moduleId: "finance",
          userId: accounts.get("editor")!.id,
          role: "none",
        },
      });
    });

    afterAll(async () => {
      await app?.close();
      if (workspaceId)
        await authDb.workspace.deleteMany({ where: { id: workspaceId } });
      await authDb.user.deleteMany({
        where: { id: { in: [...accounts.values()].map(({ id }) => id) } },
      });
      setEntitlementsResolver();
      vi.unstubAllEnvs();
    });

    it("creates a scoped idempotent draft from real price, unit, term and localized description snapshots", async () => {
      const supplierIdentity = await scoped(workspaceId, projectId, (tx) =>
        tx.financeCounterparty.create({
          data: {
            id: randomUUID(),
            workspaceId,
            projectId,
            name: "Synthetic supplier",
            normalizedName: "synthetic supplier",
          },
        }),
      );
      const { id: supplierId } = await success<{ id: string }>(
        request("POST", "/purchasing/suppliers", {
          partnerId: supplierIdentity.id,
        }),
      );
      const { id: articleId } = await success<{ id: string }>(
        request("POST", "/inventory/articles", {
          sku: "AP02-DRAFT-1",
          name: "Synthetic component",
          baseUnitCode: "piece",
          activate: true,
          content: [
            {
              locale: "en",
              fields: { purchaseDescription: "Purchase-only wording A" },
            },
          ],
        }),
      );
      const { id: sourceId, version } = await success<{
        id: string;
        version: number;
      }>(
        request("POST", `/purchasing/suppliers/${supplierId}/sources`, {
          articleId,
          supplierSku: "000DRAFT01",
        }),
      );
      const pricePath = `/purchasing/suppliers/${supplierId}/sources/${sourceId}/prices`;
      const price = await success<SourcePrice>(
        request("POST", pricePath, {
          version,
          currency: "EUR",
          unitCode: "piece",
          net: "12.345",
          validFrom: "2026-01-01",
        }),
      );
      const { id: paymentTermId } = await success<{ id: string }>(
        request("POST", "/finance/payment-conditions", {
          code: "AP02-DRAFT",
          kind: "term",
          name: "Draft net 30",
          dueDays: 30,
          discount: null,
          validFrom: null,
          validUntil: null,
        }),
      );
      const input = {
        requestId: randomUUID(),
        supplierId,
        currency: "EUR",
        priceOn: "2026-12-01",
        language: "en",
        paymentTermId,
        lines: [
          {
            sourceId,
            expectedSourceVersion: price.sourceVersion,
            expectedPriceId: price.id,
            unitCode: "piece",
            quantity: "2.5",
          },
        ],
      };
      const draftPath = "/purchasing/order-drafts";
      type Draft = { id: string; supplierId: string; lines: unknown[] };
      const [draft, replay] = await Promise.all([
        success<Draft>(request("POST", draftPath, input)),
        success<Draft>(request("POST", draftPath, input)),
      ]);
      expect(replay).toEqual(draft);
      expect(draft).toMatchObject({
        supplierId,
        contentLanguage: "en",
        paymentTerm: { id: paymentTermId, name: "Draft net 30", dueDays: 30 },
        lines: [
          {
            articleId,
            sourceId,
            articleSku: "AP02-DRAFT-1",
            supplierSku: "000DRAFT01",
            quantity: "2.500000",
            description: "Purchase-only wording A",
            price,
          },
        ],
      });
      expect(draft).not.toHaveProperty("requestHash");
      const { items, total } = await success<{ items: Draft[]; total: number }>(
        request(
          "GET",
          `${draftPath}?articleId=${articleId}&supplierId=${supplierId}&pageSize=1`,
        ),
      );
      expect(items).toMatchObject([{ id: draft.id }]);
      expect(total).toBe(1);
      await failure(
        request(
          "GET",
          `${draftPath}/${draft.id}`,
          undefined,
          "owner",
          otherProjectId,
        ),
        404,
        "NOT_FOUND",
      );
      await failure(
        request("GET", `${draftPath}/${draft.id}`, undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        request("POST", draftPath, {
          ...input,
          lines: [{ ...input.lines[0], quantity: "3" }],
        }),
        409,
        "RETRY_CONFLICT",
      );
      await success(
        request("POST", pricePath, {
          version: price.sourceVersion,
          currency: "EUR",
          unitCode: "piece",
          net: "22",
          validFrom: "2026-01-01",
        }),
      );
      await failure(
        request("POST", draftPath, { ...input, requestId: randomUUID() }),
        409,
        "VERSION_CONFLICT",
      );
      expect(await success(request("GET", `${draftPath}/${draft.id}`))).toEqual(
        draft,
      );
      const sideEffects = await scoped(workspaceId, projectId, async (tx) => ({
        stock: await tx.financeStockMovement.count({ where: { projectId } }),
        invoices: await tx.financeInvoice.count({ where: { projectId } }),
        drafts: await tx.purchasingOrderDraft.count({ where: { projectId } }),
      }));
      expect(sideEffects).toEqual({ stock: 0, invoices: 0, drafts: 1 });
    });

    it("enforces order quantities, compares and freezes discounts and tier prices and rejects a superseded draft", async () => {
      const identity = await scoped(workspaceId, projectId, (tx) =>
        tx.financeCounterparty.create({
          data: {
            id: randomUUID(),
            workspaceId,
            projectId,
            name: "Synthetic tier supplier",
            normalizedName: "synthetic tier supplier",
          },
        }),
      );
      const { id: supplierId } = await success<{ id: string }>(
        request("POST", "/purchasing/suppliers", { partnerId: identity.id }),
      );
      const article = await success<{ id: string; version: number }>(
        request("POST", "/inventory/articles", {
          sku: "AP02-DRAFT-TIERS",
          name: "Synthetic tier component",
          baseUnitCode: "piece",
          location: "Tier fixture bay",
          activate: true,
        }),
      );
      const unitCode = "draft-tier-carton";
      await success(
        request("POST", "/inventory/units", {
          code: unitCode,
          label: "Draft tier carton",
          dimension: "package",
        }),
      );
      await success(
        request("PATCH", `/inventory/articles/${article.id}`, {
          version: article.version,
          units: [
            { unitCode, roles: ["purchase"], numerator: "6", denominator: "1" },
          ],
        }),
      );
      const supplierPath = `/purchasing/suppliers/${supplierId}/sources`;
      const { id: sourceId, version } = await success<{
        id: string;
        version: number;
      }>(
        request("POST", supplierPath, {
          articleId: article.id,
          supplierSku: "000TIER02",
        }),
      );
      const pricePath = `${supplierPath}/${sourceId}/prices`;
      const pricing = {
        unitCode,
        currency: "EUR",
        net: "17.123456",
        validFrom: "2026-02-01",
        validUntil: "2026-12-01",
        conditions: {
          minOrderQuantity: "1.5",
          orderMultiple: "0.5",
          tiers: [
            { minQuantity: "2.5", net: "11.200001" },
            { minQuantity: "5", net: "9.000009" },
          ],
          discountTiers: [
            { minQuantity: "1.5", basisPoints: 500 },
            { minQuantity: "2", basisPoints: 1250 },
          ],
        },
      };
      const price = await success<SourcePrice>(
        request("POST", pricePath, { ...pricing, version }),
      );
      const path = "/purchasing/order-drafts";
      const goodRequestId = randomUUID();
      const draftInput = (
        quantity: string,
        priceOn = "2026-12-01",
        requestId = randomUUID(),
      ) => ({
        requestId,
        supplierId,
        currency: "EUR",
        priceOn,
        lines: [
          {
            sourceId,
            expectedSourceVersion: price.sourceVersion,
            expectedPriceId: price.id,
            unitCode,
            quantity,
          },
        ],
      });

      await failure(
        request("POST", path, draftInput("1", undefined, goodRequestId)),
        422,
        "PURCHASE_MINIMUM_QUANTITY",
      );
      await failure(
        request("POST", path, draftInput("2.25")),
        422,
        "PURCHASE_ORDER_MULTIPLE",
      );
      await failure(
        request("POST", path, draftInput("2.5", "2026-12-02")),
        409,
        "SOURCE_PRICE_CHANGED",
      );

      const boundaryInput = draftInput("2.5", undefined, goodRequestId);
      type Draft = {
        id: string;
        lines: Array<{ quantity: string; price: SourcePrice }>;
      };
      const boundary = await success<Draft>(
        request("POST", path, boundaryInput),
      );
      const discountInput = draftInput("2");
      const discounted = await success<Draft>(
        request("POST", path, discountInput),
      );
      const stale = await success<Draft>(
        request("POST", path, draftInput("1.5")),
      );
      expect(boundary.lines).toMatchObject([
        {
          quantity: "2.500000",
          price: {
            id: price.id,
            net: "11.200001",
            appliedTierMinimum: "2.500000",
            validUntil: pricing.validUntil,
            conditions: {
              minOrderQuantity: "1.500000",
              orderMultiple: "0.500000",
            },
          },
        },
      ]);
      expect(
        boundary.lines[0]!.price.appliedDiscountBasisPoints,
      ).toBeUndefined();
      expect(discounted.lines[0]!.price).toMatchObject({
        net: "14.983024",
        appliedDiscountMinimum: "2.000000",
        appliedDiscountBasisPoints: 1250,
      });
      expect(stale.lines[0]!.price).toMatchObject({
        appliedDiscountMinimum: "1.500000",
        appliedDiscountBasisPoints: 500,
      });
      const compared = await success(
        request(
          "GET",
          `/purchasing/articles/${article.id}/price-comparison?quantity=12&currency=EUR&asOf=2026-12-01`,
        ),
      );
      expect(compared).toMatchObject({
        items: [
          {
            sourceId,
            quote: {
              unitCode,
              orderQuantity: "2.000000",
              unitNet: "14.983024",
              totalNet: "29.966048",
              appliedDiscountMinimum: "2.000000",
              appliedDiscountBasisPoints: 1250,
            },
          },
        ],
      });

      const approval = {
        requestId: randomUUID(),
        shipTo: {
          name: "Synthetic tier consignee",
          street: "7 Fixture Road",
          postalCode: "10115",
          city: "Berlin",
          country: "DE",
        },
      };
      const issue = `${path}/${boundary.id}/issue`;
      const order = await success<PurchaseOrder>(
        request("POST", issue, approval),
      );
      expect(order.lines).toMatchObject([
        {
          orderedBaseQuantity: 15,
          price: boundary.lines[0]!.price,
        },
      ]);

      const discountIssue = `${path}/${discounted.id}/issue`;
      const discountApproval = { ...approval, requestId: randomUUID() };
      const discountOrder = await success<PurchaseOrder>(
        request("POST", discountIssue, discountApproval),
      );
      expect(discountOrder.lines).toMatchObject([
        {
          orderedBaseQuantity: 12,
          price: discounted.lines[0]!.price,
        },
      ]);

      const setBlock = (blocked: boolean) =>
        scoped(workspaceId, projectId, (tx) =>
          tx.financeCounterparty.updateMany({
            where: { workspaceId, projectId, id: identity.id },
            data: {
              blockedAt: blocked ? new Date() : null,
              version: { increment: 1 },
            },
          }),
        );
      await setBlock(true);
      try {
        await failure(
          request("POST", path, draftInput("2.5")),
          409,
          "PARTNER_BLOCKED",
        );
        await failure(
          request("GET", `${path}/${stale.id}/issue-amounts`),
          409,
          "PARTNER_BLOCKED",
        );
        await failure(
          request("POST", `${path}/${stale.id}/issue`, {
            ...approval,
            requestId: randomUUID(),
          }),
          409,
          "PARTNER_BLOCKED",
        );
        expect(await success(request("POST", path, boundaryInput))).toEqual(
          boundary,
        );
        expect(await success(request("POST", issue, approval))).toEqual(order);
        expect(
          await success(request("GET", `/purchasing/orders/${order.id}`)),
        ).toEqual(order);
      } finally {
        await setBlock(false);
      }
      await success(
        request("POST", pricePath, {
          ...pricing,
          version: price.sourceVersion,
          conditions: { ...pricing.conditions, minOrderQuantity: "3" },
        }),
      );
      await failure(
        request("POST", `${path}/${stale.id}/issue`, {
          ...approval,
          requestId: randomUUID(),
        }),
        409,
        "SOURCE_PRICE_CHANGED",
      );
      expect(await success(request("POST", path, boundaryInput))).toEqual(
        boundary,
      );
      expect(await success(request("POST", issue, approval))).toEqual(order);
      expect(
        await success(request("POST", discountIssue, discountApproval)),
      ).toEqual(discountOrder);
      expect(
        await success(request("GET", `/purchasing/orders/${discountOrder.id}`)),
      ).toEqual(discountOrder);
      expect(
        await success(request("GET", `/purchasing/orders/${order.id}`)),
      ).toEqual(order);
      expect(await success(request("GET", `${path}/${stale.id}`))).toEqual(
        stale,
      );
      const persisted = await scoped(workspaceId, projectId, async (tx) => ({
        drafts: await tx.purchasingOrderDraft.count({ where: { supplierId } }),
        orders: await tx.purchasingOrder.count({ where: { supplierId } }),
      }));
      expect(persisted).toEqual({ drafts: 3, orders: 2 });
    });

    it("inherits the supplier currency, honors manual selections and preserves draft history", async () => {
      const suppliers = "/purchasing/suppliers";
      const drafts = "/purchasing/order-drafts";
      const identity = await scoped(workspaceId, projectId, (tx) =>
        tx.financeCounterparty.create({
          data: {
            id: randomUUID(),
            workspaceId,
            projectId,
            name: "Synthetic currency supplier",
            normalizedName: "synthetic currency supplier",
          },
        }),
      );
      const registration = { partnerId: identity.id };
      await failure(
        request("POST", suppliers, {
          ...registration,
          defaultPurchaseCurrency: "ZZZ",
        }),
        422,
        "CURRENCY_UNSUPPORTED",
      );
      const supplier = await success<Supplier>(
        request("POST", suppliers, {
          ...registration,
          defaultPurchaseCurrency: " chf ",
        }),
      );
      expect(supplier.defaultPurchaseCurrency).toBe("CHF");
      const supplierPath = `${suppliers}/${supplier.id}`;
      expect(
        await success<Supplier>(
          request("GET", supplierPath, undefined, "viewer"),
        ),
      ).toMatchObject({ defaultPurchaseCurrency: "CHF" });
      await failure(
        request("PATCH", supplierPath, {
          version: supplier.version,
          defaultPurchaseCurrency: "ZZZ",
        }),
        422,
        "CURRENCY_UNSUPPORTED",
      );
      await failure(
        request(
          "PATCH",
          supplierPath,
          { version: supplier.version, defaultPurchaseCurrency: "EUR" },
          "viewer",
        ),
        403,
        "FORBIDDEN",
      );
      await failure(
        request(
          "PATCH",
          supplierPath,
          { version: supplier.version, defaultPurchaseCurrency: "EUR" },
          "owner",
          otherProjectId,
        ),
        404,
        "NOT_FOUND",
      );

      const { id: articleId } = await success<{ id: string }>(
        request("POST", "/inventory/articles", {
          sku: "AP02-DRAFT-CURRENCY",
          name: "Synthetic currency component",
          baseUnitCode: "piece",
          location: "Currency fixture bay",
          activate: true,
        }),
      );
      const source = await success<{ id: string; version: number }>(
        request("POST", `${supplierPath}/sources`, {
          articleId,
          supplierSku: "CH-0001",
        }),
      );
      const sourcePath = `${supplierPath}/sources/${source.id}`;
      const options = `${sourcePath}/price-options`;
      expect(await success(request("GET", options))).toMatchObject({
        defaultPurchaseCurrency: "CHF",
        currencies: expect.arrayContaining(["CHF", "EUR"]),
      });
      await failure(
        request("GET", options, undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        request("GET", options, undefined, "owner", otherProjectId),
        404,
        "NOT_FOUND",
      );

      const basePrice = { unitCode: "piece", validFrom: "2026-01-01" };
      const chf = await success<SourcePrice>(
        request("POST", `${sourcePath}/prices`, {
          ...basePrice,
          version: source.version,
          currency: "CHF",
          net: "12.123456",
        }),
      );
      const eur = await success<SourcePrice>(
        request("POST", `${sourcePath}/prices`, {
          ...basePrice,
          version: chf.sourceVersion,
          currency: "EUR",
          net: "19.654321",
        }),
      );
      const draftInput = (price: SourcePrice) => ({
        requestId: randomUUID(),
        supplierId: supplier.id,
        priceOn: "2026-12-01",
        lines: [
          {
            sourceId: source.id,
            expectedSourceVersion: eur.sourceVersion,
            expectedPriceId: price.id,
            unitCode: "piece",
            quantity: "1.25",
          },
        ],
      });
      const automatic = { ...draftInput(chf), expectedDefaultCurrency: "CHF" };
      type Draft = z.output<typeof orderDraft>;
      await failure(
        request("POST", drafts, automatic, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        request("POST", drafts, automatic, "owner", otherProjectId),
        404,
        "NOT_FOUND",
      );
      const [inherited, duplicate] = await Promise.all([
        success<Draft>(request("POST", drafts, automatic)),
        success<Draft>(request("POST", drafts, automatic)),
      ]);
      expect(inherited).toMatchObject({
        currency: "CHF",
        defaultCurrencySupplierVersion: supplier.version,
        lines: [{ price: { id: chf.id, currency: "CHF", net: "12.123456" } }],
      });
      expect(duplicate).toEqual(inherited);
      await failure(
        request("POST", drafts, { ...draftInput(chf), currency: "EUR" }),
        409,
        "SOURCE_PRICE_CHANGED",
      );
      await failure(
        request("POST", drafts, { ...draftInput(chf), currency: "ZZZ" }),
        422,
        "CURRENCY_UNSUPPORTED",
      );
      const manualInput = {
        ...draftInput(eur),
        currency: " eur ",
        expectedDefaultCurrency: "GBP",
      };
      const manual = await success<Draft>(request("POST", drafts, manualInput));
      expect(manual).toMatchObject({
        currency: "EUR",
        lines: [{ price: { id: eur.id, currency: "EUR", net: "19.654321" } }],
      });
      expect(manual).not.toHaveProperty("defaultCurrencySupplierVersion");

      const changed = await success<Supplier>(
        request("PATCH", supplierPath, {
          version: supplier.version,
          defaultPurchaseCurrency: "EUR",
        }),
      );
      expect(changed.defaultPurchaseCurrency).toBe("EUR");
      expect(await success(request("GET", options))).toMatchObject({
        defaultPurchaseCurrency: "EUR",
      });
      await failure(
        request("POST", drafts, {
          ...draftInput(chf),
          expectedDefaultCurrency: "CHF",
        }),
        409,
        "PURCHASE_DEFAULT_CURRENCY_CHANGED",
      );
      const current = await success<Draft>(
        request("POST", drafts, draftInput(eur)),
      );
      expect(current).toMatchObject({
        currency: "EUR",
        defaultCurrencySupplierVersion: changed.version,
        lines: [{ price: { id: eur.id } }],
      });

      const cleared = await success<Supplier>(
        request("PATCH", supplierPath, {
          version: changed.version,
          defaultPurchaseCurrency: null,
        }),
      );
      expect(cleared.defaultPurchaseCurrency).toBeNull();
      expect(await success(request("GET", options))).toMatchObject({
        defaultPurchaseCurrency: null,
      });
      await failure(
        request("POST", drafts, {
          ...draftInput(eur),
          expectedDefaultCurrency: "EUR",
        }),
        409,
        "PURCHASE_DEFAULT_CURRENCY_CHANGED",
      );
      await failure(
        request("POST", drafts, draftInput(eur)),
        422,
        "PURCHASE_CURRENCY_REQUIRED",
      );
      expect(
        await success(request("GET", `${drafts}/${inherited.id}`)),
      ).toEqual(inherited);
      expect(await success(request("POST", drafts, automatic))).toEqual(
        inherited,
      );
      expect(await success(request("POST", drafts, manualInput))).toEqual(
        manual,
      );
      await failure(
        request("POST", drafts, { ...automatic, currency: "CHF" }),
        409,
        "RETRY_CONFLICT",
      );
      expect(
        await scoped(workspaceId, projectId, (tx) =>
          tx.purchasingOrderDraft.count({ where: { supplierId: supplier.id } }),
        ),
      ).toBe(3);
    });
    it("inherits and pins a scoped Finance payment term with explicit overrides", async () => {
      const suppliers = "/purchasing/suppliers";
      const drafts = "/purchasing/order-drafts";
      const conditions = "/finance/payment-conditions";
      const termFields = {
        kind: "term",
        dueDays: 30,
        discount: { days: 10, basisPoints: 200 },
        validFrom: null,
        validUntil: null,
      };
      const createTerm = (
        code: string,
        extra: object = {},
        project = projectId,
      ) =>
        success<{ id: string; version: number }>(
          request(
            "POST",
            conditions,
            { ...termFields, code, name: code, ...extra },
            "owner",
            project,
          ),
        );
      const original = await createTerm("DRAFT-DEFAULT-TERM");
      const replacement = await createTerm("DRAFT-DEFAULT-ALTERNATE");
      const priceOn = "2026-12-01";
      const dated = await createTerm("DRAFT-DATED-TERM", {
        dueDays: 14,
        discount: null,
        validFrom: priceOn,
        validUntil: priceOn,
      });
      const foreign = await createTerm(
        "DRAFT-FOREIGN-TERM",
        {},
        otherProjectId,
      );
      const method = await success<{ id: string }>(
        request("POST", conditions, {
          kind: "method",
          code: "DRAFT-DEFAULT-METHOD",
          name: "Synthetic transfer method",
          validFrom: null,
          validUntil: null,
        }),
      );
      const supplierName = "Synthetic payment term supplier";
      const supplier = await success<Supplier>(
        request(
          "POST",
          suppliers,
          { partnerName: supplierName, defaultPaymentTermId: original.id },
          "editor",
        ),
      );
      const supplierPath = `${suppliers}/${supplier.id}`;
      const options = `${supplierPath}/payment-term-options`;
      expect(supplier.defaultPaymentTermId).toBe(original.id);
      await failure(
        request("GET", `${conditions}?kind=term`, undefined, "editor"),
        404,
        "MODULE_NOT_AVAILABLE",
      );
      await failure(
        request("GET", options, undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        request("GET", options, undefined, "owner", otherProjectId),
        404,
        "NOT_FOUND",
      );
      await failure(
        request(
          "PATCH",
          supplierPath,
          { version: supplier.version, defaultPaymentTermId: replacement.id },
          "viewer",
        ),
        403,
        "FORBIDDEN",
      );
      await failure(
        request(
          "PATCH",
          supplierPath,
          { version: supplier.version, defaultPaymentTermId: method.id },
          "editor",
        ),
        422,
        "PAYMENT_CONDITION_KIND_MISMATCH",
      );
      await failure(
        request(
          "PATCH",
          supplierPath,
          { version: supplier.version, defaultPaymentTermId: foreign.id },
          "editor",
        ),
        404,
        "NOT_FOUND",
      );
      expect(
        await success<SupplierPaymentTermOptionsView>(
          request(
            "GET",
            `${options}?on=${priceOn}&q=DRAFT-DATED&currentId=${foreign.id}`,
            undefined,
            "editor",
          ),
        ),
      ).toEqual({
        defaultPaymentTermId: original.id,
        payment: {
          items: [
            {
              id: dated.id,
              code: "DRAFT-DATED-TERM",
              name: "DRAFT-DATED-TERM",
            },
          ],
          current: null,
          hasMore: false,
        },
      });
      expect(
        await success<SupplierPaymentTermOptionsView>(
          request(
            "GET",
            `${options}?on=2026-12-02&q=DRAFT-DATED`,
            undefined,
            "editor",
          ),
        ),
      ).toEqual({
        defaultPaymentTermId: original.id,
        payment: {
          items: [],
          current: {
            id: original.id,
            code: "DRAFT-DEFAULT-TERM",
            name: "DRAFT-DEFAULT-TERM",
          },
          hasMore: false,
        },
      });

      const { id: articleId } = await success<{ id: string }>(
        request("POST", "/inventory/articles", {
          sku: "AP02-DRAFT-PAYMENT-TERM",
          name: "Synthetic payment term component",
          baseUnitCode: "piece",
          location: "Payment term fixture bay",
          activate: true,
        }),
      );
      const source = await success<{ id: string; version: number }>(
        request("POST", `${supplierPath}/sources`, {
          articleId,
          supplierSku: "TERM-001",
        }),
      );
      const price = await success<SourcePrice>(
        request("POST", `${supplierPath}/sources/${source.id}/prices`, {
          version: source.version,
          unitCode: "piece",
          currency: "EUR",
          net: "12.123456",
          validFrom: "2026-01-01",
        }),
      );
      const input = {
        supplierId: supplier.id,
        currency: "EUR",
        priceOn,
        lines: [
          {
            sourceId: source.id,
            expectedSourceVersion: price.sourceVersion,
            expectedPriceId: price.id,
            unitCode: "piece",
            quantity: "1",
          },
        ],
      };
      type Draft = z.output<typeof orderDraft>;
      const create = (override: object) =>
        request(
          "POST",
          drafts,
          { ...input, requestId: randomUUID(), ...override },
          "editor",
        );
      const automatic = {
        ...input,
        requestId: randomUUID(),
        expectedDefaultPaymentTermId: original.id,
      };
      const inherited = await success<Draft>(
        request("POST", drafts, automatic, "editor"),
      );
      expect(inherited.paymentTerm).toEqual({
        id: original.id,
        name: "DRAFT-DEFAULT-TERM",
        dueDays: 30,
        discount: { days: 10, basisPoints: 200 },
        version: original.version,
        supplierVersion: supplier.version,
      });
      const manuallySelected = await success<Draft>(
        create({
          paymentTermId: dated.id,
          expectedDefaultPaymentTermId: foreign.id,
        }),
      );
      expect(manuallySelected.paymentTerm).toEqual({
        id: dated.id,
        name: "DRAFT-DATED-TERM",
        dueDays: 14,
        discount: null,
        version: dated.version,
      });
      await failure(
        create({ paymentTermId: dated.id, priceOn: "2026-12-02" }),
        409,
        "PAYMENT_CONDITION_UNAVAILABLE",
      );
      await failure(create({ paymentTermId: foreign.id }), 404, "NOT_FOUND");
      expect(
        (await success<Draft>(create({ paymentTermId: null }))).paymentTerm,
      ).toBeNull();

      const changed = await success<Supplier>(
        request(
          "PATCH",
          supplierPath,
          { version: supplier.version, defaultPaymentTermId: replacement.id },
          "editor",
        ),
      );
      for (const expected of [original.id, null]) {
        await failure(
          create({ expectedDefaultPaymentTermId: expected }),
          409,
          "PURCHASE_DEFAULT_PAYMENT_TERM_CHANGED",
        );
      }
      const pending = await success<Draft>(
        create({ expectedDefaultPaymentTermId: replacement.id }),
      );
      expect(pending.paymentTerm).toMatchObject({
        id: replacement.id,
        supplierVersion: changed.version,
      });
      const issue = {
        requestId: randomUUID(),
        shipTo: {
          name: "Synthetic term consignee",
          street: "7 Fixture Road",
          postalCode: "10115",
          city: "Berlin",
          country: "DE",
        },
      };
      const issued = await success<PurchaseOrder>(
        request("POST", `${drafts}/${inherited.id}/issue`, issue),
      );
      expect(issued.paymentTerm).toEqual(inherited.paymentTerm);
      await success(
        request("PATCH", `${conditions}/${replacement.id}`, {
          ...termFields,
          version: replacement.version,
          dueDays: 31,
          name: "Revised alternate term",
        }),
      );
      await failure(
        request("POST", `${drafts}/${pending.id}/issue`, {
          ...issue,
          requestId: randomUUID(),
        }),
        409,
        "PAYMENT_CONDITION_CHANGED",
      );

      const setFinanceEnabled = (enabled: boolean) =>
        scoped(workspaceId, projectId, (tx) =>
          tx.projectModule.updateMany({
            where: { projectId, moduleId: "finance" },
            data: { enabled },
          }),
        );
      await setFinanceEnabled(false);
      try {
        expect(await success(request("GET", options))).toEqual({
          defaultPaymentTermId: replacement.id,
          payment: null,
        });
        expect(
          await success(request("POST", drafts, automatic, "editor")),
        ).toEqual(inherited);
        expect(
          await success(
            request("GET", `${drafts}/${pending.id}`, undefined, "editor"),
          ),
        ).toEqual(pending);
        expect(
          await success(request("GET", `/purchasing/orders/${issued.id}`)),
        ).toEqual(issued);
        expect(
          await success(
            request("POST", `${drafts}/${inherited.id}/issue`, issue),
          ),
        ).toEqual(issued);
        await failure(create({}), 404, "FINANCE_DISABLED");
        await failure(
          create({ paymentTermId: original.id }),
          404,
          "FINANCE_DISABLED",
        );
        expect(
          (await success<Draft>(create({ paymentTermId: null }))).paymentTerm,
        ).toBeNull();
        await failure(
          request(
            "PATCH",
            supplierPath,
            { version: changed.version, defaultPaymentTermId: original.id },
            "editor",
          ),
          404,
          "FINANCE_DISABLED",
        );
        const updated = await success<Supplier>(
          request(
            "PATCH",
            supplierPath,
            {
              version: changed.version,
              ownCustomerNumber: "NO-FINANCE",
              defaultPaymentTermId: replacement.id,
            },
            "editor",
          ),
        );
        expect(updated.defaultPaymentTermId).toBe(replacement.id);
        const cleared = await success<Supplier>(
          request(
            "PATCH",
            supplierPath,
            { version: updated.version, defaultPaymentTermId: null },
            "editor",
          ),
        );
        expect(cleared.defaultPaymentTermId).toBeNull();
        await failure(
          create({ expectedDefaultPaymentTermId: replacement.id }),
          409,
          "PURCHASE_DEFAULT_PAYMENT_TERM_CHANGED",
        );
        expect(
          (await success<Draft>(create({ expectedDefaultPaymentTermId: null })))
            .paymentTerm,
        ).toBeNull();
      } finally {
        await setFinanceEnabled(true);
      }
    });
    it("inherits and pins a scoped Finance payment method with explicit overrides", async () => {
      type Draft = z.output<typeof orderDraft>;
      const suppliers = "/purchasing/suppliers";
      const drafts = "/purchasing/order-drafts";
      const conditions = "/finance/payment-conditions";
      const priceOn = "2026-12-01";
      const methodFields = {
        kind: "method",
        validFrom: null,
        validUntil: null,
      };
      const createMethod = (
        code: string,
        extra: object = {},
        project = projectId,
      ) =>
        success<{ id: string; version: number }>(
          request(
            "POST",
            conditions,
            { ...methodFields, code, name: code, ...extra },
            "owner",
            project,
          ),
        );
      const original = await createMethod("METHOD-SUPPLIER-DEFAULT");
      const alternate = await createMethod("METHOD-MANUAL-FOR-DATE", {
        validFrom: priceOn,
        validUntil: priceOn,
      });
      const replacement = await createMethod("METHOD-SUPPLIER-REPLACEMENT");
      const foreign = await createMethod(
        "METHOD-SUPPLIER-FOREIGN",
        {},
        otherProjectId,
      );
      const term = await success<{ id: string }>(
        request("POST", conditions, {
          kind: "term",
          code: "METHOD-TEST-NET-30",
          name: "Synthetic net 30",
          dueDays: 30,
          discount: null,
          validFrom: null,
          validUntil: null,
        }),
      );
      const supplier = await success<Supplier>(
        request(
          "POST",
          suppliers,
          {
            partnerName: "Synthetic payment method supplier",
            defaultPaymentMethodId: original.id,
          },
          "editor",
        ),
      );
      const supplierPath = `${suppliers}/${supplier.id}`;
      const options = `${supplierPath}/payment-method-options`;
      const setDefault = (
        version: number,
        defaultPaymentMethodId: string | null,
      ) =>
        request(
          "PATCH",
          supplierPath,
          { version, defaultPaymentMethodId },
          "editor",
        );
      expect(supplier.defaultPaymentMethodId).toBe(original.id);
      await failure(
        request("GET", `${conditions}?kind=method`, undefined, "editor"),
        404,
        "MODULE_NOT_AVAILABLE",
      );
      await failure(
        request("GET", options, undefined, "viewer"),
        403,
        "FORBIDDEN",
      );
      await failure(
        request("GET", options, undefined, "owner", otherProjectId),
        404,
        "NOT_FOUND",
      );
      await failure(
        setDefault(supplier.version, term.id),
        422,
        "PAYMENT_CONDITION_KIND_MISMATCH",
      );
      await failure(setDefault(supplier.version, foreign.id), 404, "NOT_FOUND");

      const matched = await success<SupplierPaymentMethodOptionsView>(
        request(
          "GET",
          `${options}?on=${priceOn}&q=METHOD-MANUAL`,
          undefined,
          "editor",
        ),
      );
      expect(matched).toEqual({
        defaultPaymentMethodId: original.id,
        payment: {
          items: [
            {
              id: alternate.id,
              code: "METHOD-MANUAL-FOR-DATE",
              name: "METHOD-MANUAL-FOR-DATE",
            },
          ],
          current: {
            id: original.id,
            code: "METHOD-SUPPLIER-DEFAULT",
            name: "METHOD-SUPPLIER-DEFAULT",
          },
          hasMore: false,
        },
      });
      expect(
        await success<SupplierPaymentMethodOptionsView>(
          request(
            "GET",
            `${options}?on=2026-12-02&q=METHOD-MANUAL&currentId=${foreign.id}`,
            undefined,
            "editor",
          ),
        ),
      ).toEqual({
        defaultPaymentMethodId: original.id,
        payment: { items: [], current: null, hasMore: false },
      });

      const { id: articleId } = await success<{ id: string }>(
        request("POST", "/inventory/articles", {
          sku: "AP02-DRAFT-PAYMENT-METHOD",
          name: "Synthetic payment method component",
          baseUnitCode: "piece",
          location: "Payment method fixture bay",
          activate: true,
        }),
      );
      const source = await success<{ id: string; version: number }>(
        request("POST", `${supplierPath}/sources`, {
          articleId,
          supplierSku: "METHOD-001",
        }),
      );
      const price = await success<SourcePrice>(
        request("POST", `${supplierPath}/sources/${source.id}/prices`, {
          version: source.version,
          unitCode: "piece",
          currency: "EUR",
          net: "12.123456",
          validFrom: "2026-01-01",
        }),
      );
      const input = {
        supplierId: supplier.id,
        currency: "EUR",
        priceOn,
        lines: [
          {
            sourceId: source.id,
            expectedSourceVersion: price.sourceVersion,
            expectedPriceId: price.id,
            unitCode: "piece",
            quantity: "1",
          },
        ],
      };
      const create = (override: object) =>
        request(
          "POST",
          drafts,
          { ...input, requestId: randomUUID(), ...override },
          "editor",
        );
      const automatic = {
        ...input,
        requestId: randomUUID(),
        paymentTermId: term.id,
        expectedDefaultPaymentMethodId: original.id,
      };
      const inherited = await success<Draft>(
        request("POST", drafts, automatic, "editor"),
      );
      expect(inherited.paymentMethod).toEqual({
        id: original.id,
        code: "METHOD-SUPPLIER-DEFAULT",
        name: "METHOD-SUPPLIER-DEFAULT",
        version: original.version,
        supplierVersion: supplier.version,
      });
      expect(inherited.paymentTerm).toMatchObject({ id: term.id, dueDays: 30 });
      const manual = await success<Draft>(
        create({
          paymentMethodId: alternate.id,
          expectedDefaultPaymentMethodId: foreign.id,
        }),
      );
      expect(manual.paymentMethod).toEqual({
        id: alternate.id,
        code: "METHOD-MANUAL-FOR-DATE",
        name: "METHOD-MANUAL-FOR-DATE",
        version: alternate.version,
      });
      await failure(
        create({ paymentMethodId: alternate.id, priceOn: "2026-12-02" }),
        409,
        "PAYMENT_CONDITION_UNAVAILABLE",
      );
      await failure(
        create({ paymentMethodId: term.id }),
        422,
        "PAYMENT_CONDITION_KIND_MISMATCH",
      );
      expect(
        await success<Draft>(create({ paymentMethodId: null })),
      ).not.toHaveProperty("paymentMethod");

      const changed = await success<Supplier>(
        setDefault(supplier.version, replacement.id),
      );
      for (const expected of [original.id, null]) {
        await failure(
          create({ expectedDefaultPaymentMethodId: expected }),
          409,
          "PURCHASE_DEFAULT_PAYMENT_METHOD_CHANGED",
        );
      }
      const issue = {
        requestId: randomUUID(),
        shipTo: {
          name: "Synthetic method consignee",
          street: "7 Fixture Road",
          postalCode: "10115",
          city: "Berlin",
          country: "DE",
        },
      };
      const issuePath = `${drafts}/${inherited.id}/issue`;
      const issued = await success<PurchaseOrder>(
        request("POST", issuePath, issue),
      );
      expect(issued.paymentMethod).toEqual(inherited.paymentMethod);
      expect(issued.paymentTerm).toEqual(inherited.paymentTerm);
      await success(
        request("PATCH", `${conditions}/${alternate.id}`, {
          ...methodFields,
          version: alternate.version,
          name: "Revised manual method",
        }),
      );
      await failure(
        request("POST", `${drafts}/${manual.id}/issue`, {
          ...issue,
          requestId: randomUUID(),
        }),
        409,
        "PAYMENT_CONDITION_CHANGED",
      );

      const setFinanceEnabled = (enabled: boolean) =>
        scoped(workspaceId, projectId, (tx) =>
          tx.projectModule.updateMany({
            where: { projectId, moduleId: "finance" },
            data: { enabled },
          }),
        );
      await setFinanceEnabled(false);
      try {
        expect(await success(request("GET", options))).toEqual({
          defaultPaymentMethodId: replacement.id,
          payment: null,
        });
        expect(
          await success(request("POST", drafts, automatic, "editor")),
        ).toEqual(inherited);
        expect(
          await success(request("GET", `/purchasing/orders/${issued.id}`)),
        ).toEqual(issued);
        expect(await success(request("POST", issuePath, issue))).toEqual(
          issued,
        );
        await failure(create({}), 404, "FINANCE_DISABLED");
        expect(
          await success<Draft>(create({ paymentMethodId: null })),
        ).not.toHaveProperty("paymentMethod");
        const cleared = await success<Supplier>(
          setDefault(changed.version, null),
        );
        expect(cleared.defaultPaymentMethodId).toBeNull();
        await failure(
          create({ expectedDefaultPaymentMethodId: replacement.id }),
          409,
          "PURCHASE_DEFAULT_PAYMENT_METHOD_CHANGED",
        );
        expect(
          await success<Draft>(
            create({ expectedDefaultPaymentMethodId: null }),
          ),
        ).not.toHaveProperty("paymentMethod");
      } finally {
        await setFinanceEnabled(true);
      }
    });

    it("inherits native delivery terms, supports explicit alternatives and pins the reviewed revision through release", async () => {
      const templates = "/purchasing/delivery-terms";
      const drafts = "/purchasing/order-drafts";
      type Draft = z.output<typeof orderDraft>;
      const identity = await scoped(workspaceId, projectId, (tx) =>
        tx.financeCounterparty.create({
          data: {
            id: randomUUID(),
            workspaceId,
            projectId,
            name: "Synthetic delivery supplier",
            normalizedName: "synthetic delivery supplier",
          },
        }),
      );
      const vendor = await success<Supplier>(
        request("POST", "/purchasing/suppliers", { partnerId: identity.id }),
      );
      const supplierPath = `/purchasing/suppliers/${vendor.id}`;
      const defaultPath = supplierPath + "/delivery-term";

      const receiving = {
        code: "bay-3",
        name: "Receiving bay",
        terms: "Deliver to bay 3. Include the purchase order number.",
      };
      await failure(
        request("POST", templates, receiving, "editor"),
        403,
        "FORBIDDEN",
      );
      const original = await success<DeliveryTerm>(
        request("POST", templates, receiving),
      );
      expect(original).toMatchObject({
        code: "BAY-3",
        version: 1,
        active: true,
      });
      await failure(
        request("POST", templates, receiving),
        409,
        "DELIVERY_TERM_CODE_TAKEN",
      );
      const concurrent = await Promise.all(
        [1, 2].map(() =>
          request("POST", templates, {
            code: "CONCURRENT",
            name: "Receiving office",
            terms: "Report to the receiving office.",
          }),
        ),
      );
      expect(concurrent.map((response) => response.statusCode).sort()).toEqual([
        200, 409,
      ]);
      expect(
        concurrent.find((response) => response.statusCode === 409)?.json(),
      ).toMatchObject({ error: { code: "DELIVERY_TERM_CODE_TAKEN" } });
      const alt = await success<DeliveryTerm>(
        request("POST", templates, {
          code: "PICKUP",
          name: "Warehouse pickup",
          terms: "Pack for collection at the counter.",
        }),
      );
      const foreign = await success<DeliveryTerm>(
        request(
          "POST",
          templates,
          { ...receiving, terms: "Elsewhere only" },
          "owner",
          otherProjectId,
        ),
      );
      const list = await success<DeliveryTermPage>(
        request("GET", templates + "?q=bay", undefined, "viewer"),
      );
      expect(list.items).toEqual([original]);
      await failure(
        request(
          "PUT",
          defaultPath,
          { supplierVersion: vendor.version, termId: original.id },
          "editor",
        ),
        403,
        "FORBIDDEN",
      );
      await failure(
        request("PUT", defaultPath, {
          supplierVersion: vendor.version,
          termId: foreign.id,
        }),
        409,
        "PURCHASE_DELIVERY_TERM_UNAVAILABLE",
      );
      const assigned = await success<SupplierDeliveryTermView>(
        request("PUT", defaultPath, {
          supplierVersion: vendor.version,
          termId: original.id,
        }),
      );
      expect(assigned.defaultTerm).toEqual(original);
      expect(assigned.supplierVersion).toBe(vendor.version + 1);
      await failure(
        request("PUT", defaultPath, {
          supplierVersion: vendor.version,
          termId: alt.id,
        }),
        409,
        "VERSION_CONFLICT",
      );

      const article = await success<{ id: string }>(
        request("POST", "/inventory/articles", {
          sku: "AP02-DRAFT-DELIVERY-TERMS",
          name: "Synthetic delivery item",
          baseUnitCode: "piece",
          location: "Fixture delivery bay",
          activate: true,
        }),
      );
      const source = await success<{ id: string; version: number }>(
        request("POST", supplierPath + "/sources", {
          articleId: article.id,
          supplierSku: "DELIVERY-001",
        }),
      );
      const price = await success<SourcePrice>(
        request("POST", `${supplierPath}/sources/${source.id}/prices`, {
          version: source.version,
          unitCode: "piece",
          currency: "EUR",
          net: "9.50",
          validFrom: "2026-01-01",
        }),
      );
      const input = {
        requestId: randomUUID(),
        supplierId: vendor.id,
        currency: "EUR",
        priceOn: "2026-12-01",
        expectedDeliveryTerm: { id: original.id, version: 1 },
        lines: [
          {
            sourceId: source.id,
            expectedSourceVersion: price.sourceVersion,
            expectedPriceId: price.id,
            unitCode: "piece",
            quantity: "1",
          },
        ],
      };
      const save = (override: object) =>
        request(
          "POST",
          drafts,
          { ...input, requestId: randomUUID(), ...override },
          "editor",
        );
      const inherited = await success<Draft>(
        request("POST", drafts, input, "editor"),
      );
      expect(inherited.deliveryTerm).toEqual({
        id: original.id,
        code: original.code,
        name: original.name,
        terms: original.terms,
        version: 1,
      });
      const manual = await success<Draft>(
        save({
          deliveryTermId: alt.id,
          expectedDeliveryTerm: { id: alt.id, version: alt.version },
        }),
      );
      expect(manual.deliveryTerm).toMatchObject({
        id: alt.id,
        terms: alt.terms,
      });
      expect(
        await success<Draft>(
          save({ deliveryTermId: null, expectedDeliveryTerm: null }),
        ),
      ).not.toHaveProperty("deliveryTerm");
      await failure(
        save({
          deliveryTermId: foreign.id,
          expectedDeliveryTerm: { id: foreign.id, version: foreign.version },
        }),
        409,
        "PURCHASE_DELIVERY_TERM_UNAVAILABLE",
      );
      await failure(
        save({ expectedDeliveryTerm: { id: alt.id, version: alt.version } }),
        409,
        "PURCHASE_DELIVERY_TERM_CHANGED",
      );

      const updated = await success<DeliveryTerm>(
        request("PATCH", `${templates}/${original.id}`, {
          name: original.name,
          terms: "Changed after the draft was saved.",
          active: true,
          version: original.version,
        }),
      );
      expect(updated.version).toBe(2);
      await failure(save({}), 409, "PURCHASE_DELIVERY_TERM_CHANGED");
      const latest = await success<Draft>(
        save({ expectedDeliveryTerm: { id: original.id, version: 2 } }),
      );
      expect(latest.deliveryTerm).toMatchObject({
        terms: updated.terms,
        version: 2,
      });
      await success(
        request("PATCH", `${templates}/${original.id}`, {
          name: updated.name,
          terms: updated.terms,
          active: false,
          version: updated.version,
        }),
      );
      await failure(save({}), 409, "PURCHASE_DELIVERY_TERM_UNAVAILABLE");
      expect(await success(request("POST", drafts, input, "editor"))).toEqual(
        inherited,
      );
      expect(
        (await success<SupplierDeliveryTermView>(request("GET", defaultPath)))
          .defaultTerm,
      ).toMatchObject({ id: original.id, active: false });

      const finance = (enabled: boolean) =>
        scoped(workspaceId, projectId, (tx) =>
          tx.projectModule.updateMany({
            where: { projectId, moduleId: "finance" },
            data: { enabled },
          }),
        );
      await finance(false);
      try {
        const issue = {
          requestId: randomUUID(),
          shipTo: {
            name: "Synthetic delivery consignee",
            street: "1 Fixture Road",
            postalCode: "10115",
            city: "Berlin",
            country: "DE",
          },
        };
        const issuePath = `${drafts}/${inherited.id}/issue`;
        const issued = await success<PurchaseOrder>(
          request("POST", issuePath, issue),
        );
        expect(issued.deliveryTerm).toEqual(inherited.deliveryTerm);
        expect(await success(request("POST", issuePath, issue))).toEqual(
          issued,
        );
        expect(
          await success(request("GET", `/purchasing/orders/${issued.id}`)),
        ).toEqual(issued);
      } finally {
        await finance(true);
      }
    });
  },
);
