import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import {
  salesOrderDraftView,
  type SalesOrderDraftInput,
} from "../../../packages/schemas/src/sales-order-draft.ts";
import { nextSweepAt, sweepProject } from "../src/platform/jobs/scheduler.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

type Actor = "owner" | "editor" | "viewer" | "outsider";
type Receipt = {
  templateVersion: number;
  orderId: string;
  period: string;
  createdAt: string;
  mode: string;
};
type Template = { id: string; version: number; periods: Receipt[] };
type Preview = { approvalHash: string };

const drafts = "/sales/order-drafts";
const templates = "/sales/recurring-orders";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.43 recurring Sales order drafts",
  () => {
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let app: Awaited<ReturnType<typeof buildServer>>;
    let customerId: string;
    const cookies = new Map<Actor, string>();

    beforeAll(async () => {
      Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_CRM: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_SALES: "true",
        ORBIT_FINANCE: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }).forEach(([key, value]) => vi.stubEnv(key, value));

      app = await buildServer();
      fixture = await shippingFixture();
      vi.stubEnv("ORBIT_SALES_RECURRING_PILOT_PROJECT_ID", fixture.projectId);
      customerId = await fixture.run(async (tx, scope) => {
        const { workspaceId, projectId } = scope;
        await tx.projectModule.upsert({
          where: {
            workspaceId_projectId_moduleId: {
              workspaceId,
              projectId,
              moduleId: "sales",
            },
          },
          create: {
            workspaceId,
            projectId,
            moduleId: "sales",
            moduleVersion: "1.0.0",
            enabled: true,
          },
          update: { enabled: true },
        });
        const company = await tx.crmCompany.findUniqueOrThrow({
          where: { id: fixture.companies.customerA!.id },
        });
        return (
          await tx.salesCustomerProfile.create({
            data: {
              workspaceId: scope.workspaceId,
              projectId: scope.projectId,
              id: randomUUID(),
              partnerId: company.counterpartyId!,
              number: 943,
            },
          })
        ).id;
      });
      for (const [index, actor] of (
        ["owner", "editor", "viewer", "outsider"] as const
      ).entries()) {
        const { email, password } = fixture.people[actor]!;
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.92.${150 + index}`,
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
      method: "GET" | "POST" | "PATCH" | "PUT",
      path: string,
      payload?: object,
      actor: Actor = "owner",
      projectId = fixture.projectId,
    ) {
      return app.inject({
        method,
        url: `/api/projects/${projectId}/finance${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies.get(actor)!,
        },
        payload,
      });
    }

    async function okay<T>(request: ReturnType<typeof call>): Promise<T> {
      const result = await request;
      expect(result.statusCode, result.body).toBe(200);
      return result.json() as T;
    }

    async function denied(
      request: ReturnType<typeof call>,
      statuses: number[],
    ) {
      const result = await request;
      expect(statuses, result.body).toContain(result.statusCode);
    }

    function sweep(at: string) {
      return fixture.run((tx, scope) =>
        sweepProject(tx, { ...scope, userId: "worker" }, new Date(at)),
      );
    }

    function nextTick(at: string) {
      return fixture.run((tx, scope) =>
        nextSweepAt(tx, { ...scope, userId: "worker" }, new Date(at)),
      );
    }

    async function source(description = "Synthetic monthly advisory service") {
      const input: SalesOrderDraftInput = {
        id: randomUUID(),
        customerId,
        currency: "EUR",
        processProfileKind: "service",
        address: {
          street: "1 Synthetic Street",
          postalCode: "10115",
          city: "Berlin",
          countryCode: "DE",
        },
        lines: [
          {
            id: randomUUID(),
            description,
            quantity: 2,
            unit: "hour",
            unitNet: "30.00",
            taxBasisPoints: 1900,
          },
        ],
      };
      return salesOrderDraftView.parse(await okay(call("POST", drafts, input)));
    }

    async function readDraft(id: string) {
      return salesOrderDraftView.parse(
        await okay(call("GET", `${drafts}/${id}`)),
      );
    }

    function approveInput(
      copiedDraft: { id: string; version: number },
      startsOn: string,
      endsOn: string,
      edit?: { id: string; expectedVersion: number },
    ) {
      return {
        id: edit?.id ?? randomUUID(),
        expectedVersion: edit?.expectedVersion ?? 0,
        title: "Synthetic monthly template",
        sourceDraftId: copiedDraft.id,
        sourceDraftVersion: copiedDraft.version,
        startsOn,
        endsOn,
        confirmed: true,
      };
    }

    async function readTemplate(id: string) {
      const { active, items } = await okay<{
        active: boolean;
        items: Template[];
      }>(call("GET", templates));
      expect(active).toBe(true);
      const item = items.find((entry) => entry.id === id);
      expect(item).toBeDefined();
      return item!;
    }

    async function effects() {
      return fixture.run(async (tx, { workspaceId, projectId }) => ({
        orders: await tx.financeSaleOrder.count({
          where: { workspaceId, projectId },
        }),
        deliveries: await tx.financeDelivery.count({
          where: { workspaceId, projectId },
        }),
        movements: await tx.financeStockMovement.count({
          where: { workspaceId, projectId },
        }),
        invoices: await tx.financeIssuedInvoice.count({
          where: { workspaceId, projectId },
        }),
      }));
    }

    it("creates one native draft on the local due date, preserving template revisions and prior drafts", async () => {
      const initial = await source();
      const details = approveInput(initial, "2027-02-01", "2027-10-31");
      const first = await okay<Template>(call("POST", templates, details));
      const changedSource = await okay<{ version: number }>(
        call("PATCH", `${drafts}/${initial.id}`, {
          expectedVersion: initial.version,
          address: { ...initial.address, street: "7 Synthetic changed source" },
        }),
      );
      expect(changedSource.version).toBeGreaterThan(initial.version);

      expect(await nextTick("2027-02-01T10:00:00Z")).toEqual(
        new Date("2027-02-28T08:00:00Z"),
      );
      await sweep("2027-02-28T07:59:59Z");
      expect((await readTemplate(first.id)).periods).toEqual([]);

      const before = await effects();
      await Promise.all([
        sweep("2027-02-28T08:00:00Z"),
        sweep("2027-02-28T08:01:00Z"),
      ]);
      await sweep("2027-02-28T08:02:00Z");
      const [february] = (await readTemplate(first.id)).periods;
      expect(february).toMatchObject({
        period: "2027-02",
        templateVersion: first.version,
      });
      expect((await readTemplate(first.id)).periods).toHaveLength(1);
      expect(await effects()).toEqual({ ...before, orders: before.orders + 1 });
      const februaryDraft = await readDraft(february!.orderId);
      expect(februaryDraft).toMatchObject({
        status: "draft",
        currency: "EUR",
        address: { street: initial.address.street },
        lines: [
          {
            description: initial.lines[0]!.description,
            quantity: 2,
            unitNet: "30.00",
          },
        ],
        processProfile: { kind: "service" },
      });

      const replacement = await source("Synthetic revised March service");
      const revised = await okay<Template>(
        call(
          "POST",
          templates,
          approveInput(replacement, "2027-02-01", "2027-10-31", {
            id: first.id,
            expectedVersion: first.version,
          }),
        ),
      );
      expect(revised.version).toBeGreaterThan(first.version);
      await sweep("2027-02-28T09:00:00Z");
      expect((await readTemplate(first.id)).periods).toEqual([february]);
      expect(await readDraft(february!.orderId)).toEqual(februaryDraft);

      expect(await nextTick("2027-03-01T00:00:00Z")).toEqual(
        new Date("2027-03-31T07:00:00Z"),
      );
      await sweep("2027-03-31T06:59:59Z");
      expect((await readTemplate(first.id)).periods).toHaveLength(1);
      await sweep("2027-03-31T07:00:00Z");
      expect(await nextTick("2027-10-01T00:00:00Z")).toEqual(
        new Date("2027-10-31T08:00:00Z"),
      );
      await sweep("2027-10-31T07:59:59Z");
      expect((await readTemplate(first.id)).periods).toHaveLength(2);
      await sweep("2027-10-31T08:00:00Z");
      const periods = (await readTemplate(first.id)).periods;
      expect(periods.map(({ period }) => period).sort()).toEqual([
        "2027-02",
        "2027-03",
        "2027-10",
      ]);
      const march = periods.find(({ period }) => period === "2027-03")!;
      expect(march.templateVersion).toBe(revised.version);
      expect((await readDraft(march.orderId)).lines[0]!.description).toBe(
        replacement.lines[0]!.description,
      );
      expect(await readDraft(february!.orderId)).toEqual(februaryDraft);
      await sweep("2027-11-30T08:00:00Z");
      expect((await readTemplate(first.id)).periods).toHaveLength(3);
    });

    it("stops a paused template, paused project, disabled Sales and withdrawn execution authority", async () => {
      const original = await source();
      const details = approveInput(original, "2028-01-01", "2028-06-30");
      const created = await okay<Template>(call("POST", templates, details));
      const state = `${templates}/${created.id}/state`;
      const paused = await okay<Template>(
        call("POST", state, {
          expectedVersion: created.version,
          status: "paused",
        }),
      );
      await sweep("2028-01-31T08:00:00Z");
      expect((await readTemplate(created.id)).periods).toEqual([]);
      await okay(
        call("POST", state, {
          expectedVersion: paused.version,
          status: "active",
        }),
      );

      await authDb.project.update({
        where: { id: fixture.projectId },
        data: { paused: true },
      });
      try {
        expect(await sweep("2028-02-29T08:00:00Z")).toEqual({
          queued: 0,
        });
      } finally {
        await authDb.project.update({
          where: { id: fixture.projectId },
          data: { paused: false },
        });
      }
      expect((await readTemplate(created.id)).periods).toEqual([]);

      const actorId = fixture.people.owner!.id;
      await authDb.user.update({
        where: { id: actorId },
        data: { banned: true },
      });
      try {
        await sweep("2028-03-31T07:00:00Z");
      } finally {
        await authDb.user.update({
          where: { id: actorId },
          data: { banned: false },
        });
      }
      expect((await readTemplate(created.id)).periods).toEqual([]);

      const setSales = (enabled: boolean) =>
        fixture.run((tx, { workspaceId, projectId }) =>
          tx.projectModule.updateMany({
            where: { workspaceId, projectId, moduleId: "sales" },
            data: { enabled },
          }),
        );
      await setSales(false);
      try {
        await sweep("2028-04-30T07:00:00Z");
      } finally {
        await setSales(true);
      }
      expect((await readTemplate(created.id)).periods).toEqual([]);
      const active = await readTemplate(created.id);
      await okay(
        call("POST", state, {
          expectedVersion: active.version,
          status: "withdrawn",
        }),
      );
      await sweep("2028-05-31T07:00:00Z");
      expect((await readTemplate(created.id)).periods).toEqual([]);
    });

    it("binds manual backfill to the reviewed revision, denies foreign/write scopes and replays one receipt", async () => {
      const original = await source();
      const details = approveInput(original, "2024-01-01", "2099-12-31");
      await denied(call("POST", templates, details, "editor"), [403, 404]);
      await denied(call("POST", templates, details, "viewer"), [403, 404]);
      await denied(call("POST", templates, details, "outsider"), [403, 404]);
      await denied(
        call("POST", templates, details, "owner", fixture.otherProjectId),
        [403, 404],
      );
      const first = await okay<Template>(call("POST", templates, details));
      const base = `${templates}/${first.id}`;
      const period = "2024-01";
      const initial = { expectedVersion: first.version, period };
      const reviewed = await okay<Preview>(
        call("POST", base + "/backfill-preview", initial),
      );
      expect(reviewed.approvalHash).toMatch(/^[a-f0-9]{64}$/u);
      expect(reviewed).toMatchObject({
        templateId: first.id,
        period,
        currency: "EUR",
        scheduledAt: "2024-01-31T08:00:00.000Z",
        lines: [{ description: original.lines[0]!.description, quantity: 2 }],
        totals: { net: "60.00", tax: "11.40", gross: "71.40" },
      });
      expect((await readTemplate(first.id)).periods).toEqual([]);

      const replacement = await source("Synthetic edited service");
      const revised = await okay<Template>(
        call(
          "POST",
          templates,
          approveInput(replacement, details.startsOn, details.endsOn, {
            id: first.id,
            expectedVersion: first.version,
          }),
        ),
      );
      await denied(
        call("POST", base + "/backfill", {
          ...initial,
          approvalHash: reviewed.approvalHash,
          confirmed: true,
        }),
        [409],
      );

      const current = { expectedVersion: revised.version, period };
      const preview = await okay<Preview>(
        call("POST", base + "/backfill-preview", current),
      );
      expect(preview.approvalHash).not.toBe(reviewed.approvalHash);
      const confirmation = {
        ...current,
        approvalHash: preview.approvalHash,
        confirmed: true,
      };
      await denied(
        call("POST", base + "/backfill", {
          ...confirmation,
          approvalHash: "0".repeat(64),
        }),
        [409],
      );
      const receipt = await okay<Receipt>(
        call("POST", base + "/backfill", confirmation),
      );
      expect(receipt).toMatchObject({
        period,
        templateVersion: revised.version,
      });
      const generated = await readDraft(receipt.orderId);
      const edited = await okay<{ version: number }>(
        call("PATCH", `${drafts}/${generated.id}`, {
          expectedVersion: generated.version,
          address: {
            ...generated.address,
            street: "9 Synthetic edited address",
          },
        }),
      );
      expect(edited.version).toBeGreaterThan(generated.version);
      expect(
        await okay(call("POST", base + "/backfill", confirmation)),
      ).toEqual(receipt);
      expect((await readTemplate(first.id)).periods).toEqual([receipt]);
      expect((await readDraft(receipt.orderId)).lines[0]!.description).toBe(
        replacement.lines[0]!.description,
      );

      expect((await readDraft(receipt.orderId)).address.street).toBe(
        "9 Synthetic edited address",
      );
      const exported = await app.inject({
        method: "GET",
        url: `/api/projects/${fixture.projectId}/export`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies.get("owner")!,
        },
      });
      expect(exported.statusCode, exported.body).toBe(200);
      const entities = exported.json<{ entities: Array<{ kind: string }> }>()
        .entities;
      const kinds = entities.map(({ kind }) => kind);
      expect(kinds).not.toContain("sales_recurring_template");
      expect(kinds).not.toContain("sales_recurring_period");

      vi.stubEnv(
        "ORBIT_SALES_RECURRING_PILOT_PROJECT_ID",
        fixture.otherProjectId,
      );
      try {
        expect(await okay(call("GET", templates))).toEqual({
          active: false,
          items: [],
        });
        await denied(
          call("POST", base + "/backfill", confirmation),
          [403, 404],
        );
      } finally {
        vi.stubEnv("ORBIT_SALES_RECURRING_PILOT_PROJECT_ID", fixture.projectId);
      }
    });
  },
);
