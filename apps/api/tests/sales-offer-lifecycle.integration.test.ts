import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import { buildServer } from "../src/server.ts";
import { offerProvider } from "../src/modules/sales/customer-objects.ts";
import { acceptOffer } from "../src/modules/sales/service.ts";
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
  },
);
