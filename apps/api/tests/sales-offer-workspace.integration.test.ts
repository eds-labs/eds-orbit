import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import { salesOfferListView } from "../../../packages/schemas/src/sales-offer-list.ts";
import { CLIENT_IP_HEADER } from "../src/client-ip.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

const privateText = "synthetic note excluded from the offer list";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.08 offer workspace reads",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    const cookies = new Map<string, string>();
    const historical = randomUUID();
    const current = randomUUID();
    let requests = 0;
    const path = (projectId = fixture.projectId) =>
      `/api/projects/${projectId}/finance/sales/offers`;
    const call = (url: string, who = "owner") =>
      app.inject({
        method: "GET",
        url,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies.get(who) ?? "",
          [CLIENT_IP_HEADER]: `198.18.168.${++requests}`,
        },
      });

    beforeAll(async () => {
      for (const [name, value] of Object.entries({
        ORBIT_FINANCE: "true",
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }))
        vi.stubEnv(name, value);
      app = await buildServer();
      fixture = await shippingFixture();
      for (const who of ["owner", "editor", "viewer", "outsider"]) {
        const account = fixture.people[who]!;
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          headers: {
            origin: process.env.APP_ORIGIN!,
            [CLIENT_IP_HEADER]: `198.18.168.${++requests}`,
          },
          payload: { email: account.email, password: account.password },
        });
        expect(response.statusCode).toBe(200);
        const header = response.headers["set-cookie"];
        cookies.set(
          who,
          (Array.isArray(header) ? header : [header])
            .map((part) => part!.split(";")[0])
            .join("; "),
        );
      }
      await authDb.projectMemberModuleRole.create({
        data: {
          workspaceId: fixture.workspaceId,
          projectId: fixture.projectId,
          userId: fixture.people.editor!.id,
          moduleId: "finance",
          role: "none",
        },
      });
      await fixture.run(async (tx, scope) => {
        const companyId = fixture.companies.customerA!.id;
        const createdAt = new Date("2026-01-03T08:00:00Z");
        const phase = {
          managedLifecycle: true,
          releasedAt: createdAt,
          releasedBy: scope.userId,
        };
        const stored = {
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
          companyId,
          revision: 1,
          createdAt,
          snapshot: {
            businessType: "B2B",
            currency: "EUR",
            recipient: {
              name: "Synthetic historical customer",
              address: privateText,
              country: "DE",
            },
            lines: [
              {
                quantity: "1.5",
                unitNet: "100.00",
                taxBasisPoints: 1900,
                description: "Synthetic service",
                unit: "hour",
              },
            ],
          },
        };
        await tx.financeSaleOffer.createMany({
          data: [
            {
              ...stored,
              ...phase,
              id: historical,
              externalKey: "AP08_A%-linked",
            },
            {
              ...stored,
              id: current,
              externalKey: "AP08_A%-linked",
              revision: 2,
              managedLifecycle: true,
            },
            {
              ...stored,
              ...phase,
              id: randomUUID(),
              externalKey: "AP08_A%-expired",
              validThrough: new Date("2026-01-04T00:00:00Z"),
            },
            {
              ...stored,
              ...phase,
              id: randomUUID(),
              externalKey: "AP08_A%-reject",
              rejectedAt: createdAt,
              rejectedBy: scope.userId,
            },
            {
              ...stored,
              ...phase,
              id: randomUUID(),
              externalKey: "AP08_A%-accepted",
              acceptedAt: createdAt,
              acceptedBy: scope.userId,
            },
            { ...stored, id: randomUUID(), externalKey: "AP08_A%-legacy" },
            {
              ...stored,
              id: randomUUID(),
              externalKey: "AP08_A%-invalid",
              snapshot: { recipient: { name: { hidden: privateText } } },
            },
            { ...stored, id: randomUUID(), externalKey: "AP08XA-sentinel" },
          ],
        });
      });
    });
    afterAll(async () => {
      await app?.close();
      if (fixture) {
        await authDb.workspace.delete({ where: { id: fixture.workspaceId } });
        await authDb.user.deleteMany({
          where: {
            id: { in: Object.values(fixture.people).map(({ id }) => id) },
          },
        });
      }
      vi.unstubAllEnvs();
    });

    it("applies literal search, filters, counts and stable ordering before paging", async () => {
      const filter = new URLSearchParams({
        q: "AP08_A%",
        sort: "reference",
        direction: "asc",
        pageSize: "2",
      });
      const first = await call(`${path()}?${filter}`, "editor");
      expect(first.statusCode).toBe(200);
      expect(first.headers["cache-control"]).toBe("private, no-store");
      expect(first.body).not.toContain(privateText);
      const list = salesOfferListView.parse(first.json());
      expect(list).toMatchObject({
        total: 7,
        page: 1,
        pageSize: 2,
        counts: {
          all: 7,
          draft: 1,
          released: 2,
          accepted: 1,
          rejected: 1,
          expired: 1,
          superseded: 1,
        },
        items: [
          { reference: "AP08_A%-accepted" },
          { reference: "AP08_A%-expired", validThrough: "2026-01-04" },
        ],
      });
      filter.set("page", "2");
      const second = salesOfferListView.parse(
        (await call(`${path()}?${filter}`)).json(),
      );
      expect(
        second.items.map(({ reference, customerName }) => [
          reference,
          customerName,
        ]),
      ).toEqual([
        ["AP08_A%-invalid", null],
        ["AP08_A%-legacy", "Synthetic historical customer"],
      ]);
      filter.set("status", "draft");
      const empty = salesOfferListView.parse(
        (await call(`${path()}?${filter}`)).json(),
      );
      expect(empty).toMatchObject({ total: 1, counts: list.counts, items: [] });
      filter.set("page", "1");
      const draft = salesOfferListView.parse(
        (await call(`${path()}?${filter}`)).json(),
      );
      expect(draft.items).toMatchObject([{ id: current, status: "draft" }]);
      expect((await call(`${path()}?sort=snapshot`)).statusCode).toBe(400);
    });

    it("reads replaced and current revisions under current record permission", async () => {
      const get = await call(`${path()}/${historical}`, "editor");
      expect(get.statusCode, get.body).toBe(200);
      expect(get.json()).toMatchObject({
        id: historical,
        status: "superseded",
        releasedAt: "2026-01-03T08:00:00.000Z",
        orderId: null,
        deliveryDetails: null,
        amounts: { totals: { net: "150.00", tax: "28.50", gross: "178.50" } },
        revisions: [
          { id: current, status: "draft" },
          { id: historical, status: "superseded" },
        ],
      });
      expect((await call(`${path()}/${historical}`, "viewer")).statusCode).toBe(
        403,
      );
      expect(get.json()).not.toHaveProperty("requestHash");
      expect(get.json()).not.toHaveProperty("setSnapshots");
      expect(
        (await call(`${path(fixture.otherProjectId)}/${historical}`))
          .statusCode,
      ).toBe(404);
      expect(
        (await call(`${path()}/${historical}`, "outsider")).statusCode,
      ).toBe(404);
    });
  },
);
