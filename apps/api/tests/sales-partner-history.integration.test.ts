import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import {
  partnerHistoryView,
  salesPartnerMetricsView,
} from "../../../packages/schemas/src/sales-partner-history.ts";
import { salesRecordView } from "../../../packages/schemas/src/sales-record.ts";
import { makeAuth } from "../src/auth.ts";
import { buildServer } from "../src/server.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";

const createdAt = new Date("2026-11-20T13:13:00.090Z");
const privateText = "synthetic private address and accounting content";
const missingId = randomUUID();
const people = ["owner", "viewer"] as const;
type Person = (typeof people)[number];

async function seedHistory(
  workspaceId: string,
  projectId: string,
  name: string,
  wrongOrderLineId?: string,
) {
  return scoped(workspaceId, projectId, async (tx) => {
    const tenant = { workspaceId, projectId };
    const partner = await tx.financeCounterparty.create({
      data: {
        ...tenant,
        id: randomUUID(),
        name,
        normalizedName: name.toLowerCase(),
        taxId: privateText,
        roles: ["customer"],
      },
    });
    const company = await tx.crmCompany.create({
      data: {
        ...tenant,
        id: randomUUID(),
        externalKey: `${name}-company`,
        name,
        counterpartyId: partner.id,
      },
    });
    const offers = [];
    for (const revision of [1, 2]) {
      offers.push(
        await tx.financeSaleOffer.create({
          data: {
            ...tenant,
            id: randomUUID(),
            companyId: company.id,
            createdAt,
            externalKey: `${name}-offer`,
            revision,
            snapshot: {
              recipient: { address: privateText },
              currency: "EUR",
              lines: [
                {
                  description: `${name} positions`,
                  quantity: 8,
                  unitNet: "1.25",
                },
              ],
            },
            acceptedAt: revision === 2 ? createdAt : null,
          },
        }),
      );
    }
    const order = await tx.financeSaleOrder.create({
      data: {
        ...tenant,
        id: randomUUID(),
        offerId: offers[1]!.id,
        externalKey: `${name}-order`,
        createdAt,
      },
    });
    const line = await tx.financeSaleLine.create({
      data: {
        ...tenant,
        id: randomUUID(),
        orderId: order.id,
        position: 0,
        description: `${name} positions`,
        quantity: 8,
        reserved: 2,
        delivered: 3,
        canceled: 1,
        taxBasisPoints: 0,
        unitNet: "1.25",
      },
    });
    const delivery = await tx.financeDelivery.create({
      data: {
        ...tenant,
        id: randomUUID(),
        orderId: order.id,
        externalKey: `${name}-delivery`,
        requestHash: privateText,
        lines: [
          { lineId: line.id, quantity: wrongOrderLineId ? 2 : 3 },
          ...(wrongOrderLineId
            ? [{ lineId: wrongOrderLineId, quantity: 3 }]
            : []),
        ],
        createdAt,
        deliveredOn: createdAt,
      },
    });
    const issuer = await tx.financeIssuerRelease.create({
      data: {
        ...tenant,
        id: randomUUID(),
        profileVersion: 1,
        snapshot: { bank: privateText },
        approvedBy: privateText,
      },
    });
    const invoice = await tx.financeIssuedInvoice.create({
      data: {
        ...tenant,
        id: randomUUID(),
        number: `${name}-invoice`,
        createdAt,
        issuerReleaseId: issuer.id,
        deliveryId: delivery.id,
        snapshot: {
          issuer: { bank: privateText },
          currency: "EUR",
          total: "3.75",
          issueDate: "2026-11-21",
          dueDate: "2026-12-21",
          lines: [
            { description: `${name} positions`, quantity: 3, unitNet: "1.25" },
          ],
        },
        pdf: wrongOrderLineId ? Buffer.alloc(0) : Buffer.from(privateText),
        sha256: "synthetic",
      },
    });
    return { partner, company, offers, order, line, delivery, invoice };
  });
}

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP02 Sales history by partner",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    const users = new Map<Person, { id: string; cookie: string }>();
    const workspaces: string[] = [];
    let workspaceId: string;
    let project: string;
    let disabled: string;
    let foreign: string;
    let primary: Awaited<ReturnType<typeof seedHistory>>;
    let unrelated: Awaited<ReturnType<typeof seedHistory>>;
    let otherProject: Awaited<ReturnType<typeof seedHistory>>;
    let foreignPartner: Awaited<ReturnType<typeof seedHistory>>;

    function request(
      id: string,
      query: string,
      actor: Person = "owner",
      projectId = project,
    ) {
      return app.inject({
        method: "GET",
        url: `/api/projects/${projectId}/finance/sales/partners/${id}/history?${query}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: users.get(actor)!.cookie,
        },
      });
    }

    function record(
      kind: string,
      id: string,
      actor: Person = "owner",
      projectId = project,
    ) {
      return app.inject({
        method: "GET",
        url: `/api/projects/${projectId}/finance/sales/records/${kind}/${id}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: users.get(actor)!.cookie,
        },
      });
    }

    async function read(kind: string, id: string) {
      const result = await record(kind, id);
      expect(result.statusCode, result.body).toBe(200);
      expect(result.headers["cache-control"]).toBe("private, no-store");
      expect(result.body).not.toContain(privateText);
      const data = salesRecordView.parse(result.json());
      expect(data).toMatchObject({
        kind,
        id,
        createdAt: createdAt.toISOString(),
      });
      return data;
    }

    beforeAll(async () => {
      Object.assign(process.env, {
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_SALES: "true",
        ORBIT_CRM: "false",
        ORBIT_FINANCE: "false",
        ORBIT_COMMERCE: "false",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      });
      app = await buildServer();
      for (const [index, person] of people.entries()) {
        const email = `ap02-history-${randomUUID()}@example.invalid`;
        const password = randomBytes(24).toString("base64url");
        const { user } = await makeAuth().api.signUpEmail({
          body: { email, password, name: `Synthetic Sales ${person}` },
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
          name: "Synthetic Sales history",
          members: {
            create: [...users].map(([role, { id }]) => ({ userId: id, role })),
          },
        },
      });
      workspaceId = workspace.id;
      workspaces.push(workspaceId);
      async function createProject(name: string, enabled: boolean) {
        const { id } = await authDb.project.create({
          data: {
            workspaceId,
            name,
            members: {
              create: { userId: users.get("viewer")!.id, role: "viewer" },
            },
          },
        });
        await scoped(workspaceId, id, (tx) =>
          tx.projectModule.create({
            data: {
              workspaceId,
              projectId: id,
              moduleId: "sales",
              moduleVersion: "2.0.0",
              enabled,
            },
          }),
        );
        return id;
      }
      project = await createProject("History", true);
      const sibling = await createProject("Sibling", true);
      disabled = await createProject("Sales disabled", false);
      const outsider = await authDb.workspace.create({
        data: {
          name: "Foreign synthetic history",
          projects: { create: { name: "Foreign" } },
        },
        include: { projects: true },
      });
      workspaces.push(outsider.id);
      foreign = outsider.projects[0]!.id;
      primary = await seedHistory(workspaceId, project, "primary");
      unrelated = await seedHistory(
        workspaceId,
        project,
        "unrelated",
        primary.line.id,
      );
      otherProject = await seedHistory(workspaceId, sibling, "sibling");
      foreignPartner = await seedHistory(outsider.id, foreign, "foreign");
    });

    afterAll(async () => {
      await app?.close();
      await authDb.workspace.deleteMany({ where: { id: { in: workspaces } } });
      await authDb.user.deleteMany({
        where: { id: { in: [...users.values()].map(({ id }) => id) } },
      });
    });

    it("returns Sales-only metadata with CRM and Finance disabled", async () => {
      for (const kind of ["order", "delivery", "invoice"] as const) {
        const result = await request(primary.partner.id, `kind=${kind}`);
        expect(result.statusCode, result.body).toBe(200);
        expect(result.headers["cache-control"]).toBe("private, no-store");
        expect(result.json()).toEqual({
          items: [
            {
              id: primary[kind].id,
              reference: `primary-${kind}`,
              createdAt: createdAt.toISOString(),
              state: kind === "order" ? "open" : null,
              revision: null,
              ...(kind === "invoice" && {
                settlement: { status: "not_posted", canRecordPayment: false },
              }),
            },
          ],
          next: null,
        });
      }
    });

    it("keeps native records readable without granting Commerce filters", async () => {
      const history = await request(primary.partner.id, "kind=all");
      expect(history.statusCode, history.body).toBe(200);
      const orders = partnerHistoryView
        .parse(history.json())
        .items.filter(({ kind }) => kind === "order");
      expect(orders).toHaveLength(1);
      expect(orders[0]).toMatchObject({ id: primary.order.id });
      expect(orders[0]).not.toHaveProperty("origin");
      expect(orders[0]).not.toHaveProperty("commerce");
      expect(await read("order", primary.order.id)).not.toHaveProperty(
        "commerce",
      );

      for (const filter of [
        "origin=shop",
        "origin=orbit",
        `channelId=${randomUUID()}`,
        "externalOrderNumber=synthetic-order",
      ]) {
        const denied = await request(primary.partner.id, `kind=all&${filter}`);
        expect(denied.statusCode, denied.body).toBe(403);
      }
    });

    it("paginates before projection even when offer timestamps tie", async () => {
      const id = primary.partner.id;
      const first = await request(id, "kind=offer&limit=1");
      expect(first.statusCode, first.body).toBe(200);
      const { items, next } = first.json();
      expect(items).toHaveLength(1);
      expect(next).toEqual({
        id: items[0].id,
        createdAt: createdAt.toISOString(),
      });
      const query = new URLSearchParams({
        kind: "offer",
        limit: "1",
        afterId: next.id,
        afterCreatedAt: next.createdAt,
      });
      const second = await request(id, query.toString());
      expect(second.statusCode, second.body).toBe(200);
      const final = second.json();
      expect(final.items).toHaveLength(1);
      expect(final.next).toBeNull();
      expect(new Set([items[0].id, final.items[0].id])).toEqual(
        new Set(primary.offers.map(({ id }) => id)),
      );
      expect(first.body + second.body).not.toContain(privateText);
      expect((await request(id, "kind=order&limit=101")).statusCode).toBe(400);
      expect(
        (await request(id, `kind=offer&afterId=${next.id}`)).statusCode,
      ).toBe(400);
    });

    it("opens exact native Sales sources and retains historical details after the partner is blocked", async () => {
      await scoped(workspaceId, project, (tx) =>
        tx.financeCounterparty.update({
          where: { id: primary.partner.id },
          data: { blockedAt: createdAt },
        }),
      );
      try {
        expect(
          (await request(primary.partner.id, "kind=order")).json().items,
        ).toHaveLength(1);
        const firstOffer = await read("offer", primary.offers[0]!.id);
        expect(firstOffer.revision).toBe(1);
        expect(firstOffer.state).toBeUndefined();
        expect(firstOffer.lines).toEqual([
          { description: "primary positions", quantity: 8, unitNet: "1.25" },
        ]);
        expect(await read("offer", primary.offers[1]!.id)).toMatchObject({
          revision: 2,
          state: "accepted",
        });
        const order = await read("order", primary.order.id);
        expect(order).not.toHaveProperty("customerName");
        expect(order).toMatchObject({
          state: "open",
          currency: "EUR",
          source: {
            kind: "offer",
            id: primary.offers[1]!.id,
            reference: "primary-offer",
          },
          lines: [
            {
              id: primary.line.id,
              position: 1,
              quantity: 8,
              reserved: 2,
              delivered: 3,
              canceled: 1,
              outstanding: 4,
            },
          ],
        });
        expect(order.relatedDocuments).toEqual([
          {
            kind: "delivery",
            id: primary.delivery.id,
            reference: "primary-delivery",
            documentDate: "2026-11-20",
          },
          {
            kind: "invoice",
            id: primary.invoice.id,
            reference: "primary-invoice",
            documentDate: "2026-11-21",
            settlement: { status: "not_posted", canRecordPayment: false },
          },
        ]);
        expect(await read("delivery", primary.delivery.id)).toMatchObject({
          documentDate: "2026-11-20",
          source: {
            kind: "order",
            id: primary.order.id,
            reference: "primary-order",
          },
          lines: [{ description: "primary positions", quantity: 3 }],
        });
        expect(await read("invoice", primary.invoice.id)).toMatchObject({
          documentDate: "2026-11-21",
          dueDate: "2026-12-21",
          currency: "EUR",
          total: "3.75",
          pdfAvailable: true,
          source: {
            kind: "delivery",
            id: primary.delivery.id,
            reference: "primary-delivery",
          },
          lines: [{ quantity: 3, unitNet: "1.25" }],
        });
      } finally {
        await scoped(workspaceId, project, (tx) =>
          tx.financeCounterparty.update({
            where: { id: primary.partner.id },
            data: { blockedAt: null },
          }),
        );
      }
    });

    it("keeps a native delivery on its own order and reports a missing invoice PDF", async () => {
      const delivery = await read("delivery", unrelated.delivery.id);
      expect(delivery.lines).toEqual([
        {
          id: unrelated.line.id,
          position: unrelated.line.position + 1,
          description: "unrelated positions",
          quantity: 2,
        },
      ]);
      const invoice = await read("invoice", unrelated.invoice.id);
      expect(invoice.pdfAvailable).toBe(false);
      expect(invoice).not.toHaveProperty("pdf");
    });

    it("rejects foreign, missing, unlicensed, disabled, or revoked native records", async () => {
      expect((await record("order", otherProject.order.id)).statusCode).toBe(
        404,
      );
      expect(
        (await record("invoice", foreignPartner.invoice.id)).statusCode,
      ).toBe(404);
      expect(
        (await record("invoice", foreignPartner.invoice.id, "owner", foreign))
          .statusCode,
      ).toBe(404);
      expect(
        (await record("delivery", primary.delivery.id, "owner", disabled))
          .statusCode,
      ).toBe(404);
      expect((await record("offer", primary.order.id)).statusCode).toBe(404);
      expect((await record("offer", missingId)).statusCode).toBe(404);
      expect((await record("order", missingId)).statusCode).toBe(404);
      expect((await record("offer", "invalid")).statusCode).toBe(400);
      expect((await record("credit_note", missingId)).statusCode).toBe(400);

      const member = {
        projectId: project,
        userId: users.get("viewer")!.id,
        moduleId: "sales",
      };
      await authDb.projectMemberModuleRole.create({
        data: { ...member, workspaceId, role: "editor" },
      });
      try {
        expect(
          (await record("invoice", primary.invoice.id, "viewer")).statusCode,
        ).toBe(200);
        await authDb.projectMemberModuleRole.update({
          where: { projectId_userId_moduleId: member },
          data: { role: "viewer" },
        });
        const revoked = await record("invoice", primary.invoice.id, "viewer");
        expect(revoked.statusCode).toBe(403);
        expect(revoked.body).not.toContain("primary-invoice");
        expect(revoked.body).not.toContain("pdfAvailable");
        const revokedOrder = await record("order", primary.order.id, "viewer");
        expect(revokedOrder.statusCode).toBe(403);
        expect(revokedOrder.body).not.toContain("relatedDocuments");
      } finally {
        await authDb.projectMemberModuleRole.delete({
          where: { projectId_userId_moduleId: member },
        });
      }
    });

    it("AP08.32 pages mixed native documents and filters the displayed date and public line fields", async () => {
      async function list(params: URLSearchParams) {
        const response = await request(primary.partner.id, params.toString());
        expect(response.statusCode, response.body).toBe(200);
        expect(response.body).not.toContain(privateText);
        return partnerHistoryView.parse(response.json());
      }
      const params = new URLSearchParams({
        kind: "all",
        q: "positions",
        limit: "1",
      });
      const result = [];
      for (let page = 0; page < 5; page++) {
        const { items, next } = await list(params);
        expect(items).toHaveLength(1);
        result.push(items[0]);
        if (!next) break;
        params.set("afterCreatedAt", next.createdAt);
        params.set("afterId", next.id);
        expect(next.kind).toBeDefined();
        params.set("afterKind", next.kind!);
      }
      expect(result.map((row) => row?.kind).sort()).toEqual([
        "delivery",
        "invoice",
        "offer",
        "offer",
        "order",
      ]);
      expect(new Set(result.map((row) => row?.id)).size).toBe(5);
      const onIssueDay = await list(
        new URLSearchParams({
          kind: "all",
          from: "2026-11-21",
          to: "2026-11-21",
        }),
      );
      expect(onIssueDay.items).toMatchObject([
        {
          kind: "invoice",
          id: primary.invoice.id,
          documentDate: "2026-11-21",
        },
      ]);
      const detailed = await list(
        new URLSearchParams({ kind: "delivery", details: "1" }),
      );
      expect(detailed.items).toMatchObject([
        {
          id: primary.delivery.id,
          kind: "delivery",
          documentDate: "2026-11-20",
        },
      ]);
      for (const q of ["unrelated", "%", privateText]) {
        expect(
          (await list(new URLSearchParams({ kind: "all", q }))).items,
        ).toHaveLength(0);
      }
      const noCorrections = await list(
        new URLSearchParams({ kind: "correction" }),
      );
      expect(noCorrections).toEqual({ items: [], next: null });
    });

    it("AP08.32 counts effective order commitments once per currency across a collective invoice", async () => {
      const current = await seedHistory(workspaceId, project, "mixed-volume");
      const { addedOrder, delivery, invoice } = await scoped(
        workspaceId,
        project,
        async (tx) => {
          const tenant = { workspaceId, projectId: project };
          async function addSource(
            currency: string,
            quantity: number,
            unitNet: string,
            taxBasisPoints: number,
          ) {
            const order = await tx.financeSaleOrder.create({
              data: {
                ...tenant,
                id: randomUUID(),
                externalKey: `mixed-volume-${currency}`,
                createdAt,
                status: "open",
                draftRequestId: randomUUID(),
                draftRequestHash: "0".repeat(64),
                releaseCompanyId: current.company.id,
                releasedAt: createdAt,
                releasedBy: users.get("owner")!.id,
                releaseVersion: 2,
                version: 2,
                releaseSnapshot: { currency },
              },
            });
            const line = await tx.financeSaleLine.create({
              data: {
                ...tenant,
                id: randomUUID(),
                orderId: order.id,
                position: 0,
                description: `Synthetic ${currency} commitment`,
                quantity,
                taxBasisPoints,
                unitNet,
                delivered: currency === "EUR" ? 1 : 0,
              },
            });
            return { order, line };
          }
          const { order: secondOrder, line: secondLine } = await addSource(
            "EUR",
            1,
            "1.25",
            0,
          );
          const { order: addedOrder } = await addSource(
            "USD",
            2,
            "12.50",
            2000,
          );
          const delivery = await tx.financeDelivery.create({
            data: {
              ...tenant,
              id: randomUUID(),
              orderId: current.order.id,
              externalKey: "mixed-volume-grouped-delivery",
              requestHash: privateText,
              createdAt,
              deliveredOn: createdAt,
              lines: [
                {
                  orderId: current.order.id,
                  lineId: current.line.id,
                  quantity: 1,
                },
                {
                  orderId: secondOrder.id,
                  orderRevision: secondOrder.releaseVersion,
                  lineId: secondLine.id,
                  quantity: 1,
                },
              ],
            },
          });
          await tx.salesDeliverySource.createMany({
            data: [current.order, secondOrder].map((order) => ({
              ...tenant,
              deliveryId: delivery.id,
              orderId: order.id,
              orderReference: order.externalKey,
              orderRevision: order.releaseVersion,
            })),
          });
          const positions = [
            { order: current.order, line: current.line },
            { order: secondOrder, line: secondLine },
          ].map(({ order, line }) => ({
            positionId: randomUUID(),
            orderId: order.id,
            orderRevision: order.releaseVersion,
            lineId: line.id,
            deliveryId: delivery.id,
            quantity: 1,
            amount: "1.25",
            tax: "0.00",
          }));
          const invoice = await tx.financeIssuedInvoice.create({
            data: {
              ...tenant,
              id: randomUUID(),
              issuerReleaseId: current.invoice.issuerReleaseId,
              number: "mixed-volume-grouped-invoice",
              createdAt,
              snapshot: { currency: "EUR", total: "2.50", lines: positions },
              pdf: Buffer.from("synthetic grouped invoice PDF"),
              sha256: "synthetic",
            },
          });
          await tx.salesInvoiceAllocation.createMany({
            data: positions.map(({ positionId, lineId, ...source }) => ({
              ...tenant,
              ...source,
              invoiceId: invoice.id,
              invoiceLineId: positionId,
              orderLineId: lineId,
            })),
          });
          return { addedOrder, delivery, invoice };
        },
      );
      const response = await request(current.partner.id, "kind=all");
      expect(response.statusCode, response.body).toBe(200);
      const { items } = partnerHistoryView.parse(response.json());
      expect(items.filter(({ id }) => id === invoice.id)).toMatchObject([
        { kind: "invoice" },
      ]);
      expect(items.filter(({ id }) => id === delivery.id)).toMatchObject([
        { kind: "delivery" },
      ]);
      expect(items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: addedOrder.id, kind: "order" }),
        ]),
      );

      const totals = await app.inject({
        method: "GET",
        url: `/api/projects/${project}/finance/sales/partners/${current.partner.id}/metrics`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: users.get("owner")!.cookie,
        },
      });
      expect(totals.statusCode, totals.body).toBe(200);
      expect(totals.headers["cache-control"]).toBe("private, no-store");
      expect(salesPartnerMetricsView.parse(totals.json())).toEqual({
        orderVolume: [
          { currency: "EUR", grossMicros: "10000000" },
          { currency: "USD", grossMicros: "30000000" },
        ],
      });
    });

    it("denies cross-project IDs, missing module roles, disabled projects, and missing entitlements", async () => {
      for (const id of [
        otherProject.partner.id,
        foreignPartner.partner.id,
        missingId,
      ]) {
        expect((await request(id, "kind=order")).statusCode).toBe(404);
      }
      expect(
        (await request(primary.partner.id, "kind=order", "owner", foreign))
          .statusCode,
      ).toBe(404);
      expect(
        (await request(primary.partner.id, "kind=order", "viewer")).statusCode,
      ).toBe(403);
      expect(
        (await request(primary.partner.id, "kind=order", "owner", disabled))
          .statusCode,
      ).toBe(404);
      const grant = defaultEntitlements();
      const { sales: _sales, ...others } = grant.license!.modules;
      setEntitlementsResolver(() => ({
        ...grant,
        modulesAllowed: new Set(
          [...grant.modulesAllowed!].filter((id) => id !== "sales"),
        ),
        license: { ...grant.license!, modules: others },
      }));
      try {
        expect(
          (await request(primary.partner.id, "kind=order")).statusCode,
        ).toBe(403);
        expect((await record("invoice", primary.invoice.id)).statusCode).toBe(
          403,
        );
      } finally {
        setEntitlementsResolver();
      }
    });
  },
);
