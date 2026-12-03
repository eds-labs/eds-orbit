import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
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
            snapshot: { address: privateText },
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
    const delivery = await tx.financeDelivery.create({
      data: {
        ...tenant,
        id: randomUUID(),
        orderId: order.id,
        externalKey: `${name}-delivery`,
        requestHash: privateText,
        lines: [],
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
        snapshot: { bank: privateText },
        pdf: Buffer.from(privateText),
        sha256: "synthetic",
      },
    });
    return { partner, offers, order, delivery, invoice };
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

    beforeAll(async () => {
      Object.assign(process.env, {
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_SALES: "true",
        ORBIT_CRM: "false",
        ORBIT_FINANCE: "false",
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
      await seedHistory(workspaceId, project, "unrelated");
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
            },
          ],
          next: null,
        });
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
      } finally {
        setEntitlementsResolver();
      }
    });
  },
);
