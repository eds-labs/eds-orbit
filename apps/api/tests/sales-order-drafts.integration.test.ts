import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import {
  salesOrderDraftView,
  type SalesOrderDraftInput,
} from "../../../packages/schemas/src/sales-order-draft.ts";
import { makeAuth } from "../src/auth.ts";
import { buildServer } from "../src/server.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.04 direct Sales order drafts",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    const users = new Map<"owner" | "viewer", { id: string; cookie: string }>();
    const workspaces: string[] = [];
    let workspaceId: string;
    let projectId: string;
    let sibling: string;
    let outsider: string;
    let primaryCustomer: string;
    let siblingCustomer: string;
    let salesEntitled = true;
    let inventoryEntitled = false;
    const draftPath = "/finance/sales/order-drafts";

    function request(
      method: "GET" | "POST" | "PATCH" | "PUT",
      path: string,
      payload?: object,
      options: { as?: "owner" | "viewer"; project?: string } = {},
    ) {
      return app.inject({
        method,
        url: `/api/projects/${options.project ?? projectId}${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: users.get(options.as ?? "owner")!.cookie,
        },
        payload,
      });
    }

    async function readDraft(id: string) {
      const result = await request("GET", `${draftPath}/${id}`);
      expect(result.statusCode, result.body).toBe(200);
      expect(result.headers["cache-control"]).toBe("private, no-store");
      return salesOrderDraftView.parse(result.json());
    }

    function draft(customerId = primaryCustomer): SalesOrderDraftInput {
      return {
        id: randomUUID(),
        customerId,
        currency: "EUR",
        address: {
          street: "Synthetic Example Street",
          houseNumber: "16a",
          extra: "Test Suite",
          postalCode: "10115",
          city: "Berlin",
          countryCode: "DE",
        },
        lines: [
          {
            id: randomUUID(),
            description: "Synthetic technical consultation",
            quantity: 3,
            unit: "hour",
            unitNet: "30.00",
            taxBasisPoints: 1900,
          },
        ],
      };
    }

    async function create(input: SalesOrderDraftInput) {
      const result = await request("POST", draftPath, input);
      expect(result.statusCode, result.body).toBe(200);
      expect(result.headers["cache-control"]).toBe("private, no-store");
      expect(result.json()).toEqual(salesOrderDraftView.parse(result.json()));
      return salesOrderDraftView.parse(result.json());
    }

    beforeAll(async () => {
      Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_SALES: "true",
        ORBIT_CRM: "false",
        ORBIT_FINANCE: "false",
        ORBIT_INVENTORY: "false",
        ORBIT_ENTITLEMENT_MODE: "licensed",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }).forEach(([key, value]) => vi.stubEnv(key, value));
      app = await buildServer();
      setEntitlementsResolver(() => ({
        ...defaultEntitlements(),
        modulesAllowed: new Set([
          ...(salesEntitled ? ["sales"] : []),
          ...(inventoryEntitled ? ["inventory"] : []),
        ]),
      }));
      for (const [index, person] of (["owner", "viewer"] as const).entries()) {
        const email = `ap08-draft-${randomUUID()}@example.invalid`;
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: { email, password, name: `Synthetic draft ${person}` },
        });
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${index + 10}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(response.statusCode).toBe(200);
        const headers = response.headers["set-cookie"];
        users.set(person, {
          id: user.id,
          cookie: (Array.isArray(headers) ? headers : [headers])
            .map((entry) => entry!.split(";")[0])
            .join("; "),
        });
      }
      const workspace = await authDb.workspace.create({
        data: {
          name: "Synthetic AP08 Sales drafts",
          members: {
            create: [...users].map(([person, { id }]) => ({
              userId: id,
              role: person,
            })),
          },
        },
      });
      workspaceId = workspace.id;
      workspaces.push(workspaceId);
      await authDb.organizationModule.upsert({
        where: { workspaceId_moduleId: { workspaceId, moduleId: "sales" } },
        create: {
          workspaceId,
          moduleId: "sales",
          enabled: true,
          changedBy: users.get("owner")!.id,
        },
        update: { enabled: true },
      });

      async function seedProject(name: string) {
        const { id } = await authDb.project.create({
          data: {
            workspaceId,
            name,
            members: {
              create: { userId: users.get("viewer")!.id, role: "viewer" },
            },
          },
        });
        const tenant = { workspaceId, projectId: id };
        const customer = await scoped(workspaceId, id, async (tx) => {
          await tx.projectModule.create({
            data: {
              ...tenant,
              moduleId: "sales",
              moduleVersion: "1.0.0",
              enabled: true,
            },
          });
          const partner = await tx.financeCounterparty.create({
            data: {
              ...tenant,
              id: randomUUID(),
              name: `Synthetic ${name} customer`,
              normalizedName: `synthetic ${name.toLowerCase()} customer`,
              roles: ["customer"],
            },
          });
          return tx.salesCustomerProfile.create({
            data: {
              ...tenant,
              id: randomUUID(),
              partnerId: partner.id,
              number: 1,
            },
          });
        });
        return { id, customerId: customer.id };
      }
      ({ id: projectId, customerId: primaryCustomer } =
        await seedProject("Primary"));
      ({ id: sibling, customerId: siblingCustomer } =
        await seedProject("Sibling"));
      const foreign = await authDb.workspace.create({
        data: {
          name: "Synthetic unrelated",
          projects: { create: { name: "Foreign" } },
        },
        include: { projects: true },
      });
      workspaces.push(foreign.id);
      outsider = foreign.projects[0]!.id;
    });

    afterAll(async () => {
      setEntitlementsResolver();
      await app?.close();
      await authDb.workspace.deleteMany({ where: { id: { in: workspaces } } });
      await authDb.user.deleteMany({
        where: { id: { in: [...users.values()].map(({ id }) => id) } },
      });
      vi.unstubAllEnvs();
    });

    it("persists one native editable draft without an offer, operational lines or stock and Finance effects", async () => {
      const input = draft();
      const created = await create(input);
      const { id: _requestId, ...editable } = input;
      expect(created).toMatchObject({
        ...editable,
        reference: `DRAFT-${created.id.toUpperCase()}`,
        draftReference: `ENT-${created.createdAt.slice(0, 4)}-000001`,
        status: "draft",
        version: 1,
        customerName: "Synthetic Primary customer",
      });
      expect(await readDraft(created.id)).toEqual(created);

      const stored = await scoped(workspaceId, projectId, async (tx) => ({
        row: await tx.financeSaleOrder.findFirstOrThrow({
          where: { workspaceId, projectId, id: created.id },
        }),
        offerCount: await tx.financeSaleOffer.count({
          where: { workspaceId, projectId },
        }),
        lineCount: await tx.financeSaleLine.count({
          where: { workspaceId, projectId, orderId: created.id },
        }),
        stockCount: await tx.financeStockMovement.count({
          where: { workspaceId, projectId },
        }),
        deliveries: await tx.financeDelivery.count({
          where: { workspaceId, projectId, orderId: created.id },
        }),
        invoices: await tx.financeIssuedInvoice.count({
          where: { workspaceId, projectId },
        }),
      }));
      expect(stored).toMatchObject({
        row: {
          offerId: null,
          draftPartnerId: expect.any(String),
          directFulfillment: false,
          externalKey: created.reference,
          draftReference: created.draftReference,
        },
        offerCount: 0,
        lineCount: 0,
        stockCount: 0,
        deliveries: 0,
        invoices: 0,
      });
      for (const response of [
        await request("GET", `/finance/sales/orders/${created.id}`),
        await request("GET", `/finance/sales/orders/${created.id}/operations`),
        await request("POST", `/finance/sales/orders/${created.id}/reserve`, {
          externalKey: "synthetic-reservation",
          lines: [{ lineId: input.lines[0]!.id, quantity: 1 }],
        }),
        await request("POST", `/finance/sales/orders/${created.id}/deliver`, {
          externalKey: "synthetic-delivery",
          deliveredOn: "2026-12-11",
          lines: [{ lineId: input.lines[0]!.id, quantity: 1 }],
        }),
        await request("POST", `/finance/sales/orders/${created.id}/cancel`, {}),
        await request(
          "PUT",
          `/finance/sales/orders/${created.id}/destination`,
          {
            expectedVersion: 1,
            destination: { country: "DE", kind: "ship" },
          },
        ),
      ]) {
        expect(response.statusCode, response.body).toBe(409);
        expect(response.body).toContain("SALES_ORDER_DRAFT_NOT_RELEASED");
      }
      const partnerId = stored.row.draftPartnerId!;
      const list = await request(
        "GET",
        `/finance/sales/orders?orderStatus=draft&workGroup=clarification&customerId=${partnerId}&q=${encodeURIComponent(input.lines[0]!.description)}`,
      );
      expect(list.statusCode, list.body).toBe(200);
      expect(list.json()).toMatchObject({
        total: 1,
        counts: { all: 1, open: 0, closed: 0, draft: 1 },
        groupCounts: {
          clarification: 1,
          awaiting_delivery: 0,
          partially_delivered: 0,
          awaiting_invoice: 0,
        },
        items: [
          {
            id: created.id,
            orderNumber: created.reference,
            draftReference: created.draftReference,
            customerName: created.customerName,
            orderStatus: "draft",
            releaseStatus: "not_released",
            source: "order_draft",
            clarification: "release_missing",
            orderValue: { amount: "90.00", currency: "EUR", basis: "net" },
            availability: "unavailable",
            fulfillment: null,
          },
        ],
      });
      const record = await request(
        "GET",
        `/finance/sales/records/order/${created.id}`,
      );
      expect(record.statusCode, record.body).toBe(200);
      expect(record.json()).toMatchObject({
        state: "draft",
        reference: created.reference,
        draftReference: created.draftReference,
        revision: 1,
        draftAddress: created.address,
        currency: created.currency,
        orderTotals: { currency: "EUR", net: "90.00", tax: "17.10", gross: "107.10" },
        lines: [{ ...created.lines[0], position: 1 }],
      });
      expect(record.json()).not.toHaveProperty("source");
      for (const reference of [
        created.draftReference!.toLowerCase(),
        created.reference,
      ]) {
        const path = `/finance/sales/orders?q=${encodeURIComponent(reference)}`;
        const [matching, siblingList, outsiderList, viewerList] = await Promise.all([
          request("GET", path),
          request("GET", path, undefined, { project: sibling }),
          request("GET", path, undefined, { project: outsider }),
          request("GET", path, undefined, { as: "viewer" }),
        ]);
        expect(matching.statusCode, matching.body).toBe(200);
        expect(matching.json()).toMatchObject({
          total: 1,
          items: [{ id: created.id, draftReference: created.draftReference }],
        });
        expect(siblingList.statusCode, siblingList.body).toBe(200);
        expect(siblingList.json()).toMatchObject({ total: 0, items: [] });
        expect(outsiderList.statusCode).toBe(404);
        expect(viewerList.statusCode).toBe(403);
        const history = await request(
          "GET",
          `/finance/sales/partners/${partnerId}/history?kind=order&q=${encodeURIComponent(reference)}`,
        );
        expect(history.statusCode, history.body).toBe(200);
        expect(history.json().items).toMatchObject([
          {
            id: created.id,
            reference: created.reference,
            draftReference: created.draftReference,
          },
        ]);
      }
      const history = await request(
        "GET",
        `/finance/sales/partners/${partnerId}/history?kind=order`,
      );
      expect(history.statusCode, history.body).toBe(200);
      expect(history.json()).toEqual({
        items: [
          {
            id: created.id,
            reference: created.reference,
            draftReference: created.draftReference,
            createdAt: created.createdAt,
            state: "draft",
            revision: 1,
          },
        ],
        next: null,
      });
      const legacyOverview = await request("GET", "/finance/sales");
      expect(legacyOverview.statusCode, legacyOverview.body).toBe(200);
      expect(legacyOverview.json().orders).toEqual([]);
      expect(await readDraft(created.id)).toEqual(created);
    });

    it("quotes the exact editable price, tax and discount with Sales alone and saves the same order totals", async () => {
      const route = "/finance/sales/line-totals";
      const input = draft();
      const lines = [
        {
          ...input.lines[0]!,
          unitNet: "3.33",
          discountBasisPoints: 5000,
          priceSource: "manual" as const,
        },
        {
          ...input.lines[0]!,
          id: randomUUID(),
          quantity: 1,
          unitNet: "0.01",
          taxBasisPoints: 0,
        },
      ];
      const requestMoney = (lines: typeof input.lines) => ({
        currency: input.currency,
        lines: lines.map(
          ({ quantity, unitNet, discountBasisPoints, taxBasisPoints }) => ({
            quantity,
            unitNet,
            discountBasisPoints,
            taxBasisPoints,
          }),
        ),
      });
      const quote = await request("POST", route, requestMoney(lines));
      expect(quote.statusCode, quote.body).toBe(200);
      expect(quote.headers["cache-control"]).toBe("private, no-store");
      expect(quote.json()).toEqual({
        currency: "EUR",
        lines: [
          {
            effectiveUnitNet: "1.66",
            discount: "5.01",
            net: "4.98",
            tax: "0.95",
            gross: "5.93",
          },
          {
            effectiveUnitNet: "0.01",
            discount: "0.00",
            net: "0.01",
            tax: "0.00",
            gross: "0.01",
          },
        ],
        totals: { discount: "5.01", net: "4.99", tax: "0.95", gross: "5.94" },
      });
      const saved = await create({ ...input, lines });
      expect(saved.amounts).toEqual(quote.json());
      expect(saved.lines[0]).toMatchObject({
        unitNet: "3.33",
        priceSource: "manual",
        discountBasisPoints: 5000,
      });
      const refused = await request("PATCH", `${draftPath}/${saved.id}`, {
        expectedVersion: saved.version,
        lines: [{ ...lines[0], effectiveUnitNet: "0.01" }],
      });
      expect(refused.statusCode, refused.body).toBe(400);
      expect(await readDraft(saved.id)).toEqual(saved);
      expect(
        (
          await request(
            "POST",
            route,
            requestMoney([{ ...lines[0]!, discountBasisPoints: 10000 }]),
          )
        ).statusCode,
      ).toBe(422);
      expect(
        (
          await request(
            "POST",
            route,
            requestMoney([{ ...lines[0]!, quantity: 0 }]),
          )
        ).statusCode,
      ).toBe(400);
      expect(
        (await request("POST", route, requestMoney(lines), { as: "viewer" }))
          .statusCode,
      ).toBe(403);
      const catalog = await request("GET", "/finance/sales/line-catalog");
      expect(catalog.statusCode, catalog.body).toBe(200);
      expect(catalog.json()).toEqual({
        availability: "unavailable",
        items: [],
        stockArticles: [],
        nonstockArticles: [],
        setArticles: [],
      });
    });

    it("keeps fractions and frozen catalog factors exact in draft, preview and save", async () => {
      vi.stubEnv("ORBIT_INVENTORY", "true");
      inventoryEntitled = true;
      const tenant = { workspaceId, projectId };
      try {
        await authDb.organizationModule.create({
          data: {
            workspaceId,
            moduleId: "inventory",
            enabled: true,
            changedBy: users.get("owner")!.id,
          },
        });
        const item = await scoped(workspaceId, projectId, async (tx) => {
          await tx.projectModule.create({
            data: {
              ...tenant,
              moduleId: "inventory",
              moduleVersion: "1.0.0",
              enabled: true,
            },
          });
          await tx.inventoryUnit.createMany({
            data: [
              {
                ...tenant,
                code: "piece",
                label: "Piece",
                dimension: "count",
                factorNumerator: "1",
                factorDenominator: "1",
              },
              {
                ...tenant,
                code: "carton",
                label: "Carton",
                dimension: "package",
              },
              {
                ...tenant,
                code: "pallet",
                label: "Pallet",
                dimension: "package",
              },
            ],
          });
          const article = await tx.inventoryArticle.create({
            data: {
              ...tenant,
              id: randomUUID(),
              sku: "AP08-07-TRACKED",
              name: "Synthetic sale packs",
              unit: "piece",
              baseUnitCode: "piece",
              releasedAt: new Date(),
            },
          });
          await tx.inventoryArticleUnit.createMany({
            data: [
              {
                ...tenant,
                articleId: article.id,
                unitCode: "carton",
                numerator: "10",
                denominator: "1",
                roles: ["sale"],
              },
              {
                ...tenant,
                articleId: article.id,
                unitCode: "pallet",
                numerator: "100",
                denominator: "1",
                roles: ["purchase"],
              },
            ],
          });
          return tx.financeStockItem.create({
            data: {
              ...tenant,
              id: randomUUID(),
              articleId: article.id,
              sku: article.sku,
              variant: article.name,
              unit: article.unit,
              location: "synthetic",
            },
          });
        });
        const boxFactor = {
          unitCode: "carton",
          baseUnitCode: "piece",
          numerator: "10",
          denominator: "1",
        };
        const catalog = await request("GET", "/finance/sales/line-catalog");
        expect(catalog.statusCode, catalog.body).toBe(200);
        expect(catalog.json().items).toEqual([
          expect.objectContaining({
            id: item.id,
            baseUnitCode: "piece",
            units: [
              {
                unitCode: "piece",
                baseUnitCode: "piece",
                numerator: "1",
                denominator: "1",
              },
              boxFactor,
            ],
          }),
        ]);

        const input = draft();
        const pack = {
          ...input.lines[0]!,
          itemId: item.id,
          unit: "carton",
          unitCode: "carton",
          quantity: "1.500000",
          unitNet: "100.00",
          taxBasisPoints: 0,
        };
        const service = {
          ...input.lines[0]!,
          id: randomUUID(),
          quantity: "1.5",
          unitNet: "0.01",
          taxBasisPoints: 0,
        };
        const lineTotals = (line: typeof pack) => ({
          id: line.id,
          itemId: line.itemId,
          unit: line.unit,
          unitCode: line.unitCode,
          quantity: line.quantity,
          unitNet: line.unitNet,
          taxBasisPoints: line.taxBasisPoints,
        });
        const code = "/finance/sales/line-totals";
        const preview = await request("POST", code, {
          currency: "EUR",
          lines: [lineTotals(pack)],
        });
        expect(preview.statusCode, preview.body).toBe(200);
        expect(preview.json().lines[0]).toMatchObject({
          net: "150.00",
          unitSnapshot: { ...boxFactor, baseQuantity: 15 },
        });
        const reviewedPack = await request("POST", `${draftPath}/price-preview`, {
          customerId: input.customerId,
          currency: "EUR",
          lines: [{
            id: pack.id,
            itemId: pack.itemId,
            unitCode: pack.unitCode,
            quantity: pack.quantity,
            taxBasisPoints: 0,
            manualUnitNet: pack.unitNet,
          }],
        });
        expect(reviewedPack.statusCode, reviewedPack.body).toBe(200);
        expect(reviewedPack.json().lines[0]).toMatchObject({
          status: "resolved",
          unitNet: "100.00",
          referenceNet: { unit: "piece", net: "10.00" },
        });
        const rejected = await request("POST", draftPath, {
          ...input,
          lines: [{ ...pack, quantity: "0.15" }],
        });
        expect(rejected.statusCode, rejected.body).toBe(422);
        expect(rejected.body).toContain(
          "NONREPRESENTABLE_INTEGER_BASE_QUANTITY",
        );
        const purchaseOnly = await request("POST", draftPath, {
          ...input,
          lines: [{ ...pack, unit: "pallet", unitCode: "pallet" }],
        });
        expect(purchaseOnly.statusCode, purchaseOnly.body).toBe(422);
        expect(purchaseOnly.body).toContain("SALES_LINE_UNIT_MISMATCH");
        const stored = await create({ ...input, lines: [pack, service] });
        expect(stored.lines).toMatchObject([
          { quantity: "1.5", unitSnapshot: { ...boxFactor, baseQuantity: 15 } },
          {
            quantity: "1.5",
            unitSnapshot: { unitCode: "hour", baseQuantity: null },
          },
        ]);
        expect(stored.amounts.lines.map(({ net }) => net)).toEqual([
          "150.00",
          "0.02",
        ]);
        const replay = await create({
          ...input,
          lines: [{ ...pack, quantity: "1.5" }, service],
        });
        expect(replay).toEqual(stored);
        const path = `${draftPath}/${stored.id}`;
        const echo = await request("PATCH", path, {
          expectedVersion: 1,
          lines: stored.lines,
        });
        expect(echo.statusCode, echo.body).toBe(200);
        expect(echo.json()).toEqual(stored);
        const createWithEcho = await request("POST", draftPath, {
          ...input,
          lines: stored.lines,
        });
        expect(createWithEcho.statusCode, createWithEcho.body).toBe(400);
        const storedPack = stored.lines[0]!;
        for (const invalid of [
          { ...storedPack, unitSnapshot: { ...boxFactor, baseQuantity: 150 } },
          { ...storedPack, id: randomUUID() },
          { ...storedPack, itemId: null },
          { ...storedPack, unitCode: "piece" },
        ]) {
          const injected = await request("PATCH", path, {
            expectedVersion: 1,
            lines: [invalid, service],
          });
          expect(injected.statusCode, injected.body).toBe(422);
          expect(injected.body).toContain("SALES_LINE_UNIT_SNAPSHOT_INVALID");
        }
        const foreignSource = await request("PATCH", path, {
          expectedVersion: 1,
          lines: [{ ...storedPack, itemId: randomUUID() }, service],
        });
        expect(foreignSource.statusCode, foreignSource.body).toBe(404);
        expect(await readDraft(stored.id)).toEqual(stored);

        await scoped(workspaceId, projectId, (tx) =>
          tx.inventoryArticleUnit.updateMany({
            where: { ...tenant, articleId: item.articleId, unitCode: "carton" },
            data: { numerator: "20" },
          }),
        );
        const patchLine = { ...pack, quantity: "2.5" };
        const frozenPreview = await request("POST", code, {
          orderId: stored.id,
          currency: "EUR",
          lines: [lineTotals(patchLine)],
        });
        expect(frozenPreview.statusCode, frozenPreview.body).toBe(200);
        expect(frozenPreview.json().lines[0].unitSnapshot).toEqual({
          ...boxFactor,
          baseQuantity: 25,
        });
        const wrongUnit = await request("PATCH", path, {
          expectedVersion: 1,
          lines: [{ ...patchLine, unit: "hours" }, service],
        });
        expect(wrongUnit.statusCode, wrongUnit.body).toBe(422);
        expect(wrongUnit.body).toContain("SALES_LINE_UNIT_MISMATCH");
        const patched = await request("PATCH", path, {
          expectedVersion: 1,
          lines: [{ ...storedPack, quantity: patchLine.quantity }, service],
        });
        expect(patched.statusCode, patched.body).toBe(200);
        expect((await readDraft(stored.id)).lines[0]).toMatchObject({
          quantity: "2.5",
          unitSnapshot: { ...boxFactor, baseQuantity: 25 },
        });
        const fresh = await create({
          ...input,
          id: randomUUID(),
          lines: [pack],
        });
        expect(fresh.lines[0]?.unitSnapshot).toEqual({
          ...boxFactor,
          numerator: "20",
          baseQuantity: 30,
        });
      } finally {
        inventoryEntitled = false;
        vi.stubEnv("ORBIT_INVENTORY", "false");
      }
    });

    it("replays concurrent creates once and keeps create keys independent across projects", async () => {
      const input = draft();
      const [first, second] = await Promise.all([create(input), create(input)]);
      expect(first).toEqual(second);
      const conflict = await request("POST", draftPath, {
        ...input,
        lines: [{ ...input.lines[0]!, quantity: 10 }],
      });
      expect(conflict.statusCode).toBe(409);
      expect(conflict.body).toContain("RETRY_CONFLICT");
      const distinct = await Promise.all([create(draft()), create(draft())]);
      const number = (reference: string) => BigInt(reference.split("-").at(-1)!);
      const firstNumber = number(first.draftReference!);
      expect(
        distinct.map(({ draftReference }) => number(draftReference!)),
      ).toEqual(expect.arrayContaining([firstNumber + 1n, firstNumber + 2n]));
      expect(new Set([first.id, ...distinct.map(({ id }) => id)]).size).toBe(3);

      const sorted = await request(
        "GET",
        "/finance/sales/orders?orderStatus=draft&sort=orderNumber&direction=desc&pageSize=3",
      );
      expect(sorted.statusCode, sorted.body).toBe(200);
      expect(
        sorted.json().items.map(({ draftReference }: { draftReference: string }) =>
          number(draftReference),
        ),
      ).toEqual([firstNumber + 2n, firstNumber + 1n, firstNumber]);

      const other = await request(
        "POST",
        draftPath,
        { ...input, customerId: siblingCustomer },
        { project: sibling },
      );
      expect(other.statusCode, other.body).toBe(200);
      const siblingDraft = salesOrderDraftView.parse(other.json());
      expect(siblingDraft.id).not.toBe(first.id);
      expect(siblingDraft.customerId).toBe(siblingCustomer);
      expect(siblingDraft.draftReference).toBe(
        `ENT-${siblingDraft.createdAt.slice(0, 4)}-000001`,
      );
      const siblingSearch = await request(
        "GET",
        `/finance/sales/orders?q=${encodeURIComponent(siblingDraft.draftReference!)}`,
        undefined,
        { project: sibling },
      );
      expect(siblingSearch.statusCode, siblingSearch.body).toBe(200);
      expect(siblingSearch.json()).toMatchObject({
        total: 1,
        items: [{ id: siblingDraft.id, draftReference: siblingDraft.draftReference }],
      });
    });

    it("applies sparse compare-and-swap updates and preserves the winning snapshot", async () => {
      const input = draft();
      const initial = await create(input);
      const path = `${draftPath}/${initial.id}`;
      const patches = await Promise.all([
        request("PATCH", path, {
          expectedVersion: 1,
          address: { ...input.address, city: "Hamburg", postalCode: "20095" },
        }),
        request("PATCH", path, {
          expectedVersion: 1,
          lines: [{ ...input.lines[0]!, quantity: 4 }],
        }),
      ]);
      expect(patches.map(({ statusCode }) => statusCode).sort()).toEqual([
        200, 409,
      ]);
      const success = salesOrderDraftView.parse(
        patches.find(({ statusCode }) => statusCode === 200)!.json(),
      );
      expect(
        patches.find(({ statusCode }) => statusCode === 409)?.body,
      ).toContain("SALES_ORDER_DRAFT_CONFLICT");
      expect(success).toMatchObject({
        version: 2,
        id: initial.id,
        draftReference: initial.draftReference,
        customerId: initial.customerId,
        currency: initial.currency,
      });
      expect(success.lines[0]?.id).toBe(initial.lines[0]?.id);
      expect(await readDraft(initial.id)).toEqual(success);

      const stale = await request("PATCH", path, {
        expectedVersion: 1,
        currency: "CHF",
      });
      expect(stale.statusCode).toBe(409);
      const noOp = await request("PATCH", path, {
        expectedVersion: 2,
        currency: "EUR",
      });
      expect(noOp.statusCode, noOp.body).toBe(200);
      expect(noOp.json()).toEqual(success);
    });

    it("returns an empty shipping-method collection as a stable object", async () => {
      const result = await request("GET", "/finance/sales/shipping-method-options");
      expect(result.statusCode, result.body).toBe(200);
      expect(result.headers["cache-control"]).toBe("private, no-store");
      expect(result.json()).toEqual({ items: [] });
    });

    it("stores, validates and clears the customer's purchase references", async () => {
      const initial = await create({
        ...draft(),
        customerReferences: {
          yourReference: "MB / 17",
          customerPurchaseOrderNumber: "PO-00219",
        },
      });
      const path = `${draftPath}/${initial.id}`;
      expect((await readDraft(initial.id)).customerReferences).toEqual(initial.customerReferences);

      const invalid = await request("PATCH", path, {
        expectedVersion: initial.version,
        customerReferences: { customerPurchaseOrderNumber: "X".repeat(161) },
      });
      expect(invalid.statusCode).toBe(400);

      const cleared = await request("PATCH", path, {
        expectedVersion: initial.version,
        customerReferences: null,
      });
      expect(cleared.statusCode, cleared.body).toBe(200);
      expect((await readDraft(initial.id)).customerReferences).toBeUndefined();
    });

    it("keeps empty defaults scoped and resolves same-as-billing from the saved draft", async () => {
      const defaultsPath = (id: string) => `${draftPath}/customer-defaults/${id}`;
      const empty = await request("GET", defaultsPath(primaryCustomer));
      expect(empty.statusCode, empty.body).toBe(200);
      expect(empty.json()).toEqual({ terms: { contentLanguage: expect.any(String) } });
      const foreign = await request("GET", defaultsPath(siblingCustomer));
      expect(foreign.statusCode).toBe(404);
      expect(foreign.json()).toMatchObject({ error: { code: "NOT_FOUND" } });

      const created = await create({ ...draft(), terms: { shippingAddress: "billing" } });
      const address = { ...created.address, city: "Potsdam" };
      const changed = await request("PATCH", `${draftPath}/${created.id}`, {
        expectedVersion: created.version, address,
      });
      expect(changed.statusCode, changed.body).toBe(200);
      expect(changed.json()).toMatchObject({ address, terms: { shippingAddress: "billing" } });
      const path = `/finance/sales/records/order/${created.id}`;
      const updated = await request("GET", path);
      expect(updated.statusCode, updated.body).toBe(200);
      expect(updated.json()).toMatchObject({ documentAddresses: { billing: address, shipping: address } });
      const customer = await scoped(workspaceId, projectId, async (tx) => {
        const tenant = { workspaceId, projectId };
        const partner = await tx.financeCounterparty.create({ data: {
          ...tenant, id: randomUUID(), name: "Different synthetic customer",
          normalizedName: "different synthetic customer", roles: ["customer"],
        } });
        return tx.salesCustomerProfile.create({ data: {
          ...tenant, id: randomUUID(), partnerId: partner.id, number: 9132,
        } });
      });
      const switched = await request("PATCH", `${draftPath}/${created.id}`, {
        expectedVersion: changed.json().version, customerId: customer.id,
      });
      expect(switched.statusCode, switched.body).toBe(200);
      expect(switched.json()).toMatchObject({
        customerId: customer.id, address, terms: { shippingAddress: "billing" },
      });
      const cleared = await request("PATCH", `${draftPath}/${created.id}`, {
        expectedVersion: switched.json().version,
        terms: { shippingAddress: null, contentLanguage: null },
      });
      expect(cleared.statusCode, cleared.body).toBe(200);
      expect(cleared.json()).toMatchObject({ terms: { shippingAddress: null } });
      const shown = await request("GET", path);
      expect(shown.statusCode, shown.body).toBe(200);
      expect(shown.json().documentAddresses).toMatchObject({ billing: address });
      expect(shown.json().documentAddresses).not.toHaveProperty("shipping");
    });

    it("enforces draft shape and same-project partner binding under the app database role", async () => {
      const created = await create(draft());
      const { partnerId } = await scoped(workspaceId, sibling, (tx) =>
        tx.salesCustomerProfile.findFirstOrThrow({
          where: { workspaceId, projectId: sibling, id: siblingCustomer },
          select: { partnerId: true },
        }),
      );
      const where = { workspaceId, projectId, id: created.id };
      await expect(
        scoped(workspaceId, projectId, (tx) =>
          tx.financeSaleOrder.updateMany({ where, data: { status: "open" } }),
        ),
      ).rejects.toThrow(/finance_sale_order_draft_shape_check/);
      await expect(
        scoped(workspaceId, projectId, (tx) =>
          tx.financeSaleOrder.updateMany({
            where,
            data: { draftPartnerId: partnerId },
          }),
        ),
      ).rejects.toThrow("ForeignKeyConstraintViolation");
      expect(await readDraft(created.id)).toEqual(created);
    });

    it("rejects foreign customer bindings, protected keys, invalid money and out-of-scope writes", async () => {
      const input = draft();
      const created = await create(input);
      const path = `${draftPath}/${created.id}`;
      expect(
        (await request("POST", draftPath, draft(siblingCustomer))).statusCode,
      ).toBe(404);
      expect(
        (
          await request("PATCH", path, {
            expectedVersion: 1,
            customerId: siblingCustomer,
          })
        ).statusCode,
      ).toBe(404);
      expect(
        (await request("PATCH", path, { expectedVersion: 1, status: "open" }))
          .statusCode,
      ).toBe(400);
      expect(
        (
          await request("POST", draftPath, {
            ...draft(),
            offerId: randomUUID(),
          })
        ).statusCode,
      ).toBe(400);
      const price = await request("POST", draftPath, {
        ...draft(),
        lines: [{ ...input.lines[0]!, unitNet: "-1.0" }],
      });
      expect(price.statusCode, price.body).toBe(422);
      expect(price.body).toContain("PRICE_INVALID");
      expect(
        (
          await request("POST", draftPath, {
            ...draft(),
            lines: [input.lines[0], input.lines[0]],
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await request(
            "PATCH",
            path,
            { expectedVersion: 1, currency: "USD" },
            { as: "viewer" },
          )
        ).statusCode,
      ).toBe(403);
      expect(
        (await request("GET", path, undefined, { project: sibling }))
          .statusCode,
      ).toBe(404);
      expect(
        (await request("GET", path, undefined, { project: outsider }))
          .statusCode,
      ).toBe(404);

      salesEntitled = false;
      try {
        expect(
          (
            await request("PATCH", path, {
              expectedVersion: 1,
              currency: "USD",
            })
          ).statusCode,
        ).toBe(403);
      } finally {
        salesEntitled = true;
      }
      expect(await readDraft(created.id)).toEqual(created);
    });
  },
);
