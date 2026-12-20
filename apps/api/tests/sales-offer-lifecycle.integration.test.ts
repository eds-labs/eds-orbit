import { readOrderSource } from "../src/modules/sales/operations-context.ts";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import { buildServer } from "../src/server.ts";
import { offerProvider } from "../src/modules/sales/customer-objects.ts";
import { acceptOffer, releaseIssuer } from "../src/modules/sales/service.ts";
import { emptyCompanyProfile } from "../../../packages/schemas/src/project-company-data.ts";
import { saveCompanyData } from "../src/platform/management/company-data.ts";
import type { OrderDraftPricePreviewView } from "../../../packages/schemas/src/sales-order-draft.ts";
import type { SalesPriceRuleInput } from "../../../packages/schemas/src/sales-pricing.ts";
import { offerLifecycleStatus } from "../src/modules/sales/offer-lifecycle.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.08 Offer lifecycle",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    const actors = ["owner", "viewer", "outsider"] as const;
    const cookies = new Map<(typeof actors)[number], string>();
    const confirm = { confirmed: true };
    const validity = (offset: number) => {
      const now = new Date();
      now.setUTCDate(now.getUTCDate() + offset);
      return now.toISOString().slice(0, 10);
    };

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_FINANCE: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_SALES: "true",
        ORBIT_CUSTOMER_PORTAL: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }))
        vi.stubEnv(key, value);
      app = await buildServer();
      fixture = await shippingFixture();
      for (const [index, actor] of actors.entries()) {
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${51 + index}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: {
            email: fixture.people[actor]!.email,
            password: fixture.people[actor]!.password,
          },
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

    type Actor = (typeof actors)[number];
    function post(
      path: string,
      payload?: object,
      options: { actor?: Actor; projectId?: string } = {},
    ) {
      return app.inject({
        method: "POST",
        url: `/api/projects/${options.projectId ?? fixture.projectId}/finance/sales/offers${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies.get(options.actor ?? "owner")!,
        },
        payload,
      });
    }
    function input() {
      return {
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
          destination: { kind: "delivery", country: "DE" },
          lines: [
            {
              id: randomUUID(),
              itemId: fixture.itemId,
              quantity: 2,
              unitNet: "100.00",
              taxBasisPoints: 1900,
            },
            {
              description: "Synthetic service",
              unit: "hour",
              quantity: "1.5",
              unitNet: "40.00",
              taxBasisPoints: 1900,
            },
          ],
        },
      };
    }

    async function okay<T>(request: ReturnType<typeof post>): Promise<T> {
      const response = await request;
      expect(response.statusCode, response.body).toBe(200);
      return response.json();
    }
    async function denied(
      request: ReturnType<typeof post>,
      code: string,
      status = 409,
    ) {
      const response = await request;
      expect(response.statusCode, response.body).toBe(status);
      expect(response.json()).toMatchObject({ error: { code } });
    }
    type Offer = {
      id: string;
      revision: number;
      managedLifecycle: boolean;
      validThrough: string | null;
      releasedAt: string | null;
      rejectedAt: string | null;
      acceptedAt: string | null;
      snapshot: {
        lines: { id: string; articleName?: string }[];
        recipient: object;
        paymentConditions?: object;
        amounts?: object;
      };
    };
    type Order = { id: string; lines: { sourceOfferLineId: string }[] };

    it("freezes jurisdiction VAT through the Sales draft and offer-to-order lifecycle", async () => {
      const rateId = randomUUID();
      const taxClassId = randomUUID();
      const original = await fixture.run(async (tx, scope) => {
        const { workspaceId, projectId } = scope;
        const { articleId } = await tx.financeStockItem.findUniqueOrThrow({
          where: { id: fixture.itemId },
        });
        const article = await tx.inventoryArticle.findUniqueOrThrow({
          where: { id: articleId }, select: { taxClassId: true },
        });
        await tx.erpTaxClass.create({
          data: { id: taxClassId, workspaceId, projectId, code: "AP08-COUNTRY-VAT", name: "Synthetic country VAT" },
        });
        await tx.erpTaxClassRate.create({
          data: {
            id: rateId, workspaceId, projectId, taxClassId, countryCode: "AT",
            basisPoints: 2000, effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
          },
        });
        await tx.inventoryArticle.update({ where: { id: articleId }, data: { taxClassId } });
        return { articleId, taxClassId: article.taxClassId };
      });
      try {
        const base = input();
        const taxContext = { countryCode: "AT", on: "2026-12-20" };
        const position = { ...base.snapshot.lines[0]!, quantity: 1, taxBasisPoints: 0 };
        const draft = await okay<Offer>(post("", {
          ...base,
          snapshot: { ...base.snapshot, lines: [position], taxContext },
        }));
        const evidence = { rateId, classId: taxClassId, basisPoints: 2000, status: "resolved" };
        expect(draft.snapshot).toMatchObject({
          taxContext,
          lines: [{ taxBasisPoints: 2000, taxEvidence: evidence }],
          amounts: { totals: { gross: "120.00" } },
        });
        await okay(post(`/${draft.id}/release`, confirm));
        await fixture.run((tx, { workspaceId, projectId }) => tx.erpTaxClassRate.create({
          data: {
            id: randomUUID(), workspaceId, projectId, taxClassId, countryCode: "AT",
            basisPoints: 2100, effectiveFrom: new Date("2026-12-01T00:00:00.000Z"),
          },
        }));
        await okay(post(`/${draft.id}/accept`, confirm));
        const order = await okay<Order>(post(`/${draft.id}/order`));
        expect(order.lines).toMatchObject([{ taxBasisPoints: 2000 }]);
        const source = await fixture.run((tx, scope) => readOrderSource(tx, scope, order.id));
        expect(source.snapshot).toMatchObject({
          taxContext, lines: [{ taxBasisPoints: 2000, taxEvidence: evidence }],
        });
        const { id: _lineId, ...legacyLine } = position;
        const legacy = await okay<Offer>(post("", {
          ...input(),
          lifecycle: undefined,
          snapshot: { ...base.snapshot, lines: [legacyLine], taxContext },
        }));
        const generatedId = legacy.snapshot.lines[0]?.id;
        expect(generatedId).toMatch(/^[a-f0-9-]{36}$/u);
        await okay(post(`/${legacy.id}/accept`));
        const legacyOrder = await okay<Order>(post(`/${legacy.id}/order`));
        expect(legacyOrder.lines).toMatchObject([{ sourceOfferLineId: generatedId, taxBasisPoints: 2100 }]);
      } finally {
        await fixture.run((tx) => tx.inventoryArticle.update({
          where: { id: original.articleId }, data: { taxClassId: original.taxClassId },
        }));
      }
    });

    it("releases and accepts only the current revision, then converts it once with frozen sources", async () => {
      const termId = randomUUID();
      await fixture.run((tx, s) =>
        tx.financePaymentCondition.create({
          data: {
            id: termId,
            workspaceId: s.workspaceId,
            projectId: s.projectId,
            kind: "term",
            code: "AP08-30",
            name: "Synthetic net 30",
            dueDays: 30,
          },
        }),
      );
      const base = {
        ...input(),
        validThrough: validity(5),
        paymentConditions: { termId },
      };
      const first = await okay<Offer>(post("", base));
      expect(first).toMatchObject({
        managedLifecycle: true,
        releasedAt: null,
        acceptedAt: null,
        snapshot: {
          amounts: { totals: { net: "260.00", tax: "49.40", gross: "309.40" } },
        },
      });
      expect(await okay(post("", base))).toEqual(first);
      expect((await post(`/${first.id}/accept`)).statusCode).toBe(400);
      await denied(post(`/${first.id}/accept`, confirm), "OFFER_NOT_RELEASED");
      await denied(post(`/${first.id}/reject`, confirm), "OFFER_NOT_RELEASED");
      await denied(post(`/${first.id}/order`), "OFFER_NOT_ACCEPTED");
      expect(
        await fixture.run((tx, s) => offerProvider.list(tx, s)),
      ).not.toContainEqual(expect.objectContaining({ id: first.id }));

      await expect(
        fixture.run((tx, s) =>
          offerProvider.resolve(tx, s, base.companyId, first.id, s.userId),
        ),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      const revision = {
        ...base,
        revision: 2,
        previousOfferId: first.id,
        snapshot: {
          ...base.snapshot,
          recipient: { ...base.snapshot.recipient, address: "2 Test Street" },
          lines: base.snapshot.lines.map((line, index) =>
            index === 0 ? { ...line, unitNet: "120.00" } : line,
          ),
        },
      };
      await denied(
        post("", { ...revision, previousOfferId: randomUUID() }),
        "OFFER_REVISION_CONFLICT",
      );
      const latest = await okay<Offer>(post("", revision));
      const legacyOverview = await app.inject({
        method: "GET",
        url: `/api/projects/${fixture.projectId}/finance/sales`,
        headers: { cookie: cookies.get("owner")! },
      });
      expect(legacyOverview.statusCode, legacyOverview.body).toBe(200);
      expect(legacyOverview.json().offers).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: first.id,
            status: "superseded",
            isCurrentRevision: false,
          }),
          expect.objectContaining({
            id: latest.id,
            status: "draft",
            isCurrentRevision: true,
          }),
        ]),
      );
      await denied(post(`/${first.id}/release`, confirm), "OFFER_SUPERSEDED");
      await denied(post(`/${first.id}/accept`, confirm), "OFFER_SUPERSEDED");
      const {
        lifecycle: _workflow,
        previousOfferId: _source,
        validThrough: _date,
        ...oldClient
      } = revision;
      await denied(
        post("", { ...oldClient, revision: 3 }),
        "OFFER_WORKFLOW_REQUIRED",
      );

      const [released, releaseReplay] = await Promise.all([
        okay<Offer>(post(`/${latest.id}/release`, confirm)),
        okay<Offer>(post(`/${latest.id}/release`, confirm)),
      ]);
      expect(released.releasedAt).toBeTruthy();
      expect(releaseReplay).toEqual(released);
      expect(released.snapshot).toEqual(latest.snapshot);
      expect(
        await fixture.run((tx, s) => offerProvider.list(tx, s)),
      ).toContainEqual(expect.objectContaining({ id: latest.id }));
      const [accepted, replay] = await Promise.all([
        okay<Offer>(post(`/${latest.id}/accept`, confirm)),
        okay<Offer>(post(`/${latest.id}/accept`, confirm)),
      ]);
      expect(accepted.acceptedAt).toBeTruthy();
      expect(accepted).toEqual(replay);
      await denied(
        post(`/${latest.id}/reject`, confirm),
        "OFFER_ALREADY_ACCEPTED",
      );
      await denied(
        post("", { ...revision, revision: 3, previousOfferId: latest.id }),
        "OFFER_ALREADY_ACCEPTED",
      );

      await fixture.run(async (tx) => {
        await tx.financePaymentCondition.update({
          where: { id: termId },
          data: { name: "Changed net 5", dueDays: 5, version: 2 },
        });
        const { articleId } = await tx.financeStockItem.findUniqueOrThrow({
          where: { id: fixture.itemId },
        });
        await tx.inventoryArticle.update({
          where: { id: articleId },
          data: { name: "Changed stock label" },
        });
      });

      const [order, retry] = await Promise.all([
        okay<Order>(post(`/${latest.id}/order`)),
        okay<Order>(post(`/${latest.id}/order`)),
      ]);
      expect(order).toEqual(retry);
      expect(order).toMatchObject({
        offerId: latest.id,
        offerRevision: 2,
        recipient: accepted.snapshot.recipient,
        paymentConditions: {
          term: {
            id: termId,
            name: "Synthetic net 30",
            version: 1,
            dueDays: 30,
          },
        },
        lines: [
          {
            sourceOfferLineId: accepted.snapshot.lines[0]!.id,
            unitNet: "120.00",
            articleName: accepted.snapshot.lines[0]!.articleName,
          },
          {
            sourceOfferLineId: accepted.snapshot.lines[1]!.id,
            unitNet: "40.00",
            quantity: "1.5",
          },
        ],
      });
      await fixture.run(async (tx) => {
        expect(
          await tx.financeSaleOrder.count({
            where: { externalKey: base.externalKey },
          }),
        ).toBe(1);
        const retained = await tx.financeSaleOffer.findMany({
          where: { externalKey: base.externalKey },
          orderBy: { revision: "asc" },
          select: { snapshot: true, acceptedAt: true },
        });
        expect(retained.map(({ snapshot }) => snapshot)).toEqual([
          first.snapshot,
          accepted.snapshot,
        ]);
        expect(retained[0]!.acceptedAt).toBeNull();
        const actions = await tx.auditEvent.findMany({
          where: {
            resourceId: latest.id,
            action: { in: ["sales.offer.released", "sales.offer.accepted"] },
          },
          select: { action: true },
        });
        expect(actions.map(({ action }) => action).sort()).toEqual([
          "sales.offer.accepted",
          "sales.offer.released",
        ]);
      });
      await expect(
        fixture.run((tx) =>
          tx.financeSaleOffer.update({
            where: { id: latest.id },
            data: { snapshot: {} },
          }),
        ),
      ).rejects.toThrow("permission denied for table FinanceSaleOffer");
      await expect(
        fixture.run((tx) =>
          tx.financeSaleLine.updateMany({
            where: { orderId: order.id },
            data: { sourceOfferLineId: randomUUID() },
          }),
        ),
      ).rejects.toThrow("SALE_SOURCE_OFFER_LINE_IMMUTABLE");
    });

    it("distinguishes rejection, expiry and legacy release at the native transition boundary", async () => {
      const base = { ...input(), validThrough: validity(0) };
      const draft = await okay<Offer>(post("", base));
      const released = await okay<Offer>(post(`/${draft.id}/release`, confirm));
      const saved = await fixture.run((tx) =>
        tx.financeSaleOffer.findUniqueOrThrow({ where: { id: draft.id } }),
      );
      expect(
        offerLifecycleStatus(
          saved,
          false,
          new Date(`${validity(0)}T23:59:59Z`),
        ),
      ).toBe("released");
      expect(
        offerLifecycleStatus(
          saved,
          false,
          new Date(`${validity(1)}T00:00:00Z`),
        ),
      ).toBe("expired");
      vi.setSystemTime(new Date(`${validity(1)}T00:00:00Z`));
      try {
        await expect(
          fixture.run((tx, s) => acceptOffer(tx, s, draft.id, confirm)),
        ).rejects.toMatchObject({ code: "OFFER_EXPIRED" });
      } finally {
        vi.useRealTimers();
      }
      const rejected = await okay<Offer>(post(`/${draft.id}/reject`, confirm));
      expect(rejected).toMatchObject({ releasedAt: released.releasedAt });
      expect(rejected.rejectedAt).toBeTruthy();
      expect(await okay(post(`/${draft.id}/reject`, confirm))).toEqual(
        rejected,
      );
      await denied(post(`/${draft.id}/accept`, confirm), "OFFER_REJECTED");
      const followup = await okay<Offer>(
        post("", {
          ...base,
          validThrough: null,
          revision: 2,
          previousOfferId: draft.id,
        }),
      );
      expect(followup.validThrough).toBeNull();

      expect(
        (await post("", { ...input(), validThrough: "0000-02-29" })).statusCode,
      ).toBe(400);
      const expired = await okay<Offer>(
        post("", { ...input(), validThrough: validity(-1) }),
      );
      await denied(post(`/${expired.id}/release`, confirm), "OFFER_EXPIRED");

      const { lifecycle: _lifecycle, ...legacy } = input();
      const legacyOffer = await okay<Offer>(post("", legacy));
      expect(legacyOffer).toMatchObject({
        managedLifecycle: false,
        releasedAt: null,
      });
      expect(
        (await okay<Offer>(post(`/${legacyOffer.id}/accept`))).acceptedAt,
      ).toBeTruthy();
    });

    it("keeps transitions under Sales write scope and verifies current article eligibility", async () => {
      const draft = await okay<Offer>(post("", input()));
      for (const action of ["release", "accept", "reject", "order"]) {
        expect(
          (await post(`/${draft.id}/${action}`, confirm, { actor: "viewer" }))
            .statusCode,
        ).toBe(403);
        expect(
          (await post(`/${draft.id}/${action}`, confirm, { actor: "outsider" }))
            .statusCode,
        ).toBe(404);
        expect(
          (
            await post(`/${draft.id}/${action}`, confirm, {
              projectId: fixture.otherProjectId,
            })
          ).statusCode,
        ).toBe(404);
      }

      const { articleId } = await fixture.run((tx) =>
        tx.financeStockItem.findUniqueOrThrow({
          where: { id: fixture.itemId },
        }),
      );
      await fixture.run((tx) =>
        tx.inventoryArticle.update({
          where: { id: articleId },
          data: { salesEnabled: false },
        }),
      );
      try {
        await denied(
          post(`/${draft.id}/release`, confirm),
          "ARTICLE_SALE_DISABLED",
        );
        const row = await fixture.run((tx) =>
          tx.financeSaleOffer.findUniqueOrThrow({ where: { id: draft.id } }),
        );
        expect(row.releasedAt).toBeNull();
      } finally {
        await fixture.run((tx) =>
          tx.inventoryArticle.update({
            where: { id: articleId },
            data: { salesEnabled: true },
          }),
        );
      }
    });

    it("reviews a published formula for offers and freezes its order, delivery and invoice amounts", async () => {
      const api = `/api/projects/${fixture.projectId}`;
      const sales = `${api}/finance/sales`;
      const books = `${api}/sales/pricing`;
      const day = validity(0);
      async function send<T>(url: string, payload: object) {
        return okay<T>(app.inject({
          method: "POST", url, payload,
          headers: { origin: process.env.APP_ORIGIN!, cookie: cookies.get("owner")! },
        }));
      }
      await fixture.run(async (tx, scope) => {
        await tx.projectModule.upsert({
          where: { workspaceId_projectId_moduleId: { workspaceId: scope.workspaceId, projectId: scope.projectId, moduleId: "inventory" } },
          create: { workspaceId: scope.workspaceId, projectId: scope.projectId, moduleId: "inventory", enabled: true, moduleVersion: "1.0.0" },
          update: { enabled: true },
        });
        await saveCompanyData(tx, scope, {
          version: 0,
          profile: { ...emptyCompanyProfile, legalName: "Synthetic Seller", address: { ...emptyCompanyProfile.address, street: "1 Test Lane", city: "Test", country: "DE" } },
        });
      });
      const { id: issuerReleaseId } = await fixture.run((tx, scope) => releaseIssuer(tx, scope, {
        profileVersion: 1, confirmed: true, fields: ["legalName", "address"],
      }));
      const item = await send<{ id: string; positions: { id: string }[] }>(`${api}/inventory/articles`, {
        sku: "PR03-PINNED-DEVICE", name: "Synthetic priced device", baseUnitCode: "piece", location: "PR03 warehouse", activate: true,
      });
      await send(`${api}/inventory/items/${item.positions[0]!.id}/movements`, {
        externalKey: randomUUID(), kind: "receipt", delta: 5, reason: "Synthetic fixture receipt",
      });
      const interval = { validFrom: "2020-01-01", validUntil: null, archived: false };
      async function list(code: string, standard: boolean) {
        return send<{ listId: string }>(`${books}/lists/publish`, {
          ...interval, listId: randomUUID(), expectedVersion: null, requestId: randomUUID(),
          code, name: code, currency: "EUR", standard,
        });
      }
      const target = await list("PR03-STD", true);
      const reference = await list("PR03-REF", false);
      const lineRule: SalesPriceRuleInput = {
        ...interval,
        ruleId: randomUUID(),
        requestId: randomUUID(),
        expectedVersion: null,
        scope: "list",
        articleId: item.id,
        unitCode: "piece",
        currency: "EUR",
        customerId: null,
        groupId: null,
        listId: reference.listId,
        priority: 0,
        value: { kind: "price", net: "100", combinable: true, campaign: false, convert: true },
      };
      await send(`${books}/rules/publish`, lineRule);
      const formula = await send<{ draftId: string; version: number }>(`${books}/drafts`, {
        draftId: randomUUID(), expectedVersion: null, requestId: randomUUID(), archived: false, reason: "Synthetic partner terms",
        value: { kind: "derivation", listId: target.listId, referenceListId: reference.listId, validFrom: interval.validFrom, validUntil: null, adjustment: { type: "percent", basisPoints: -1500 } },
      });
      const selection = { expectedVersion: null, reason: "Release reviewed pricing", entries: [{ draftId: formula.draftId, expectedDraftVersion: formula.version, active: true }] };
      const { fingerprint } = await send<{ fingerprint: string }>(`${books}/publications/preview`, selection);
      await send(`${books}/publications`, { ...selection, fingerprint, requestId: randomUUID() });

      const base = input();
      const quoteLine = { id: randomUUID(), articleId: item.id, quantity: 2, unitCode: "piece", taxBasisPoints: 1900 };
      const preview = await okay<OrderDraftPricePreviewView>(post("/price-preview", {
        companyId: base.companyId, currency: "EUR", lines: [quoteLine],
      }));
      const quote = preview.lines[0]!;
      expect(quote).toMatchObject({ status: "resolved", unitNet: "85.00", source: "price_book" });
      if (quote.status !== "resolved") throw new Error("Expected available formula pricing");
      const commercial = {
        ...base,
        snapshot: { ...base.snapshot, lines: [{ ...quoteLine, unitNet: quote.unitNet }] },
      };
      const { lifecycle: _workflow, ...legacy } = commercial;
      await denied(post("", legacy), "ORDER_PRICE_QUOTE_REQUIRED");
      const reviewed = {
        ...commercial,
        snapshot: { ...commercial.snapshot, lines: [{ ...commercial.snapshot.lines[0], pricing: { fingerprint: quote.fingerprint, source: "price_book" } }] },
      };
      const first = await okay<Offer>(post("", reviewed));
      expect(first.snapshot).toMatchObject({ lines: [{ id: quoteLine.id, unitNet: "85.00" }] });
      expect(first.snapshot.lines[0]).not.toHaveProperty("pricing");
      const { value } = lineRule;
      if (value.kind !== "price") throw new Error("Expected price fixture");
      await send(`${books}/rules/publish`, { ...lineRule, requestId: randomUUID(), expectedVersion: 1, value: { ...value, net: "120" } });
      expect(await okay(post("", reviewed))).toEqual(first);
      await denied(post("", { ...reviewed, externalKey: randomUUID() }), "ORDER_PRICE_VERSION_CONFLICT");
      const amended = await okay<Offer>(post("", {
        ...commercial, previousOfferId: first.id, revision: 2,
        snapshot: { ...commercial.snapshot, lines: [{ ...commercial.snapshot.lines[0], salesDescription: "Revised text at retained terms" }] },
      }));
      expect(amended.snapshot).toMatchObject({ lines: [{ unitNet: "85.00" }] });
      await fixture.run(async (tx) => {
        const evidence = await tx.salesOfferPriceEvidence.findMany({ where: { offerId: { in: [first.id, amended.id] } } });
        expect(evidence).toHaveLength(2);
        expect(evidence[0]!.evidence).toEqual(evidence[1]!.evidence);
        expect(evidence[0]!.evidence).toMatchObject({
          [quoteLine.id]: {
            applied: { unitNet: "85.00", tier: null },
            snapshot: { policy: "orbit-sales-pricing-v2" },
          },
        });
        expect(evidence[0]!.evidence).not.toHaveProperty([quoteLine.id, "applied", "scope"]);
      });
      await okay(post(`/${amended.id}/release`, confirm));
      await okay(post(`/${amended.id}/accept`, confirm));
      const order = await okay<{ id: string; lines: { id: string }[] }>(post(`/${amended.id}/order`, {}));
      const orderLineId = order.lines[0]!.id;
      await send(`${sales}/orders/${order.id}/reserve`, { externalKey: randomUUID(), lines: [{ lineId: orderLineId, quantity: 2 }] });
      const { id: deliveryId } = await send<{ id: string }>(`${sales}/orders/${order.id}/deliver`, {
        externalKey: randomUUID(), deliveredOn: day, lines: [{ lineId: orderLineId, quantity: 2 }],
      });
      const invoice = await send<{ snapshot: unknown }>(`${sales}/deliveries/${deliveryId}/issue`, { issuerReleaseId, issueDate: day, dueDate: day, confirmed: true });
      expect(invoice.snapshot).toMatchObject({ lines: [{ unitNet: "85.00", quantity: 2 }] });
      expect(JSON.stringify(invoice.snapshot)).not.toContain(formula.draftId);

      const carton = { ...quoteLine, id: randomUUID(), quantity: 1, unitCode: "carton" };
      async function reviewCarton(expectedNet: string) {
        const response = await okay<OrderDraftPricePreviewView>(post("/price-preview", {
          companyId: base.companyId, currency: "EUR", lines: [carton],
        }));
        const decision = response.lines[0]!;
        expect(decision).toMatchObject({
          status: "resolved", unitNet: expectedNet, referenceNet: { unit: "piece", net: "102.00" },
        });
        if (decision.status !== "resolved") throw new Error("Expected reviewed carton pricing");
        return { ...carton, unitNet: decision.unitNet, pricing: { fingerprint: decision.fingerprint, source: "price_book" } };
      }
      await fixture.run(async (tx, { workspaceId, projectId }) => {
        await tx.inventoryUnit.upsert({
          where: { projectId_code: { projectId, code: "carton" } },
          create: { workspaceId, projectId, code: "carton", dimension: "package", label: "Carton" },
          update: {},
        });
        await tx.inventoryArticleUnit.create({
          data: { workspaceId, projectId, articleId: item.id, unitCode: "carton", numerator: "10", denominator: "1", roles: ["sale"] },
        });
      });
      const packed = { ...commercial, externalKey: randomUUID() };
      const manualPack = { ...carton, unitNet: "1020.00", discountBasisPoints: 500 };
      const manualQuote = await okay<OrderDraftPricePreviewView>(post("/price-preview", {
        companyId: base.companyId,
        currency: "EUR",
        lines: [{ ...carton, manualUnitNet: manualPack.unitNet, discountBasisPoints: 500 }],
      }));
      const decision = manualQuote.lines[0]!;
      expect(decision).toMatchObject({ status: "resolved", source: "manual", requiresOverride: true });
      if (decision.status !== "resolved") throw new Error("Expected approved carton price");
      const originalPack = await okay<Offer>(post("", {
        ...packed,
        snapshot: {
          ...packed.snapshot,
          lines: [{
            ...manualPack,
            pricing: {
              fingerprint: decision.fingerprint,
              source: "manual",
              overrideReason: "Synthetic approved carton discount",
            },
          }],
        },
      }));
      await fixture.run((tx, { projectId }) => tx.inventoryArticleUnit.update({
        where: { projectId_articleId_unitCode: { projectId, articleId: item.id, unitCode: "carton" } },
        data: { numerator: "12" },
      }));
      const textOnly = await okay<Offer>(post("", {
        ...packed, previousOfferId: originalPack.id, revision: 2,
        snapshot: { ...packed.snapshot, lines: [{ ...carton, unitNet: "1020.00", salesDescription: "New carton description" }] },
      }));
      expect(textOnly.snapshot.lines[0]).toMatchObject({
        unitNet: "1020.00", discountBasisPoints: 500, effectiveUnitNet: "969.00", priceSource: "manual",
        unitSnapshot: { numerator: "10", baseQuantity: 10 },
      });
      const newPack = await okay<Offer>(post("", {
        ...packed, previousOfferId: textOnly.id, revision: 3,
        snapshot: { ...packed.snapshot, lines: [await reviewCarton("1224.00")] },
      }));
      expect(newPack.snapshot.lines[0]).toMatchObject({
        unitNet: "1224.00", unitSnapshot: { numerator: "12", baseQuantity: 12 },
      });
      expect(newPack.snapshot.lines[0]).not.toHaveProperty("discountBasisPoints");
    }, 60_000);
  },
);
