import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import { emptyCompanyProfile } from "../../../packages/schemas/src/project-company-data.ts";
import { salesInvoiceDraftView } from "../../../packages/schemas/src/sales-invoice-draft.ts";
import {
  salesInvoiceIssuePreview,
  salesInvoiceIssueReceipt,
} from "../../../packages/schemas/src/sales-invoice-issue.ts";
import { releaseIssuer } from "../src/modules/sales/service.ts";
import { saveCompanyData } from "../src/platform/management/company-data.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

type Actor = "owner" | "editor" | "viewer" | "outsider";
type Milestone = { id: string; version: number };
type Acceptance = {
  id: string;
  version: number;
  milestoneId: string;
  milestoneVersion: number;
  status: "approved" | "revoked";
};
type AcceptanceView = {
  active: boolean;
  canManage: boolean;
  state: "missing" | "approved" | "revoked" | "stale";
  acceptance: Acceptance | null;
};
type Billing = {
  acceptance: Acceptance;
  status: "available" | "linked" | "invoiced" | "unavailable";
  serviceProofId?: string;
};
type BillingView = { active: boolean; items: Billing[] };

const date = new Date();
const today = date.toISOString().slice(0, 10);
date.setUTCDate(date.getUTCDate() - 10);
const start = date.toISOString().slice(0, 10);
const sales = "/finance/sales";
const drafts = sales + "/invoice-drafts";
const acceptancePath = (id: string) =>
  `/work/milestones/${id}/billing-acceptance`;
const billingPath = (id: string) => `${sales}/orders/${id}/milestone-billing`;

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.44 accepted Work milestone billing",
  () => {
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let app: Awaited<ReturnType<typeof buildServer>>;
    let issuerReleaseId: string;
    let customerId: string;
    const cookies = new Map<Actor, string>();

    beforeAll(async () => {
      Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_ADMINISTRATION: "true",
        ORBIT_FINANCE: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_SALES: "true",
        ORBIT_WORK: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }).forEach(([key, value]) => vi.stubEnv(key, value));
      app = await buildServer();
      fixture = await shippingFixture();
      vi.stubEnv("ORBIT_INVENTORY", "false");
      vi.stubEnv("ORBIT_SALES_MILESTONE_PILOT_PROJECT_ID", fixture.projectId);
      for (const projectId of [fixture.projectId, fixture.otherProjectId]) {
        await fixture.run(
          (tx, scope) =>
            tx.projectModule.createMany({
              data: ["work", "sales"].map((moduleId) => ({
                workspaceId: scope.workspaceId,
                projectId: scope.projectId,
                moduleId,
                moduleVersion: "1.0.0",
                enabled: true,
              })),
              skipDuplicates: true,
            }),
          "owner",
          projectId,
        );
      }
      customerId = await fixture.run(async (tx, scope) => {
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
              number: 944,
            },
          })
        ).id;
      });
      issuerReleaseId = await fixture.run(async (tx, scope) => {
        await saveCompanyData(tx, scope, {
          version: 0,
          profile: {
            ...emptyCompanyProfile,
            legalName: "Synthetic milestone issuer",
            address: {
              ...emptyCompanyProfile.address,
              street: "1 Synthetic Street",
              city: "Berlin",
              country: "DE",
            },
          },
        });
        return (
          await releaseIssuer(tx, scope, {
            profileVersion: 1,
            confirmed: true,
            fields: ["legalName", "address"],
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
          remoteAddress: `198.18.92.${170 + index}`,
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
        url: `/api/projects/${projectId}${path}`,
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
      return result;
    }

    async function order(description: string) {
      const draft = await okay<{ id: string; version: number }>(
        call("POST", sales + "/order-drafts", {
          id: randomUUID(),
          customerId,
          processProfileKind: "service",
          currency: "EUR",
          address: {
            street: "1 Synthetic Milestone Lane",
            postalCode: "10115",
            city: "Berlin",
            countryCode: "DE",
          },
          lines: [
            {
              id: randomUUID(),
              description,
              unit: "hour",
              quantity: "1.5",
              unitNet: "60.00",
              taxBasisPoints: 1900,
            },
          ],
        }),
      );
      const path = `${sales}/orders/${draft.id}`;
      const { approvalHash } = await okay<{ approvalHash: string }>(
        call("GET", path + "/release-preview?destinationKind=service"),
      );
      const record = await okay<{ id: string; lines: [{ id: string }] }>(
        call("POST", path + "/release", {
          expectedVersion: draft.version,
          destinationKind: "service",
          approvalHash,
          confirmed: true,
        }),
      );
      return { id: record.id, lineId: record.lines[0].id };
    }

    async function planningMilestone(title: string, reached = true) {
      const initiative = await okay<{ id: string }>(
        call("POST", "/work/initiatives", {
          title: "Synthetic initiative " + randomUUID().slice(0, 8),
        }),
      );
      const milestone = await okay<Milestone>(
        call("POST", `/work/initiatives/${initiative.id}/milestones`, {
          title,
        }),
      );
      return reached
        ? okay<Milestone>(
            call("PATCH", `/work/milestones/${milestone.id}`, {
              expectedVersion: milestone.version,
              status: "reached",
            }),
          )
        : milestone;
    }

    function approval(
      milestone: Milestone,
      orderId: string,
      expectedVersion = 0,
    ) {
      return {
        expectedVersion,
        milestoneVersion: milestone.version,
        orderId,
        netAmount: "90.00",
        currency: "EUR",
        serviceFrom: start,
        serviceTo: today,
        confirmed: true,
      };
    }

    function workStatus(id: string) {
      return okay<AcceptanceView>(call("GET", acceptancePath(id)));
    }

    function orderSources(id: string, actor: Actor = "owner") {
      return okay<BillingView>(call("GET", billingPath(id), undefined, actor));
    }

    function link(
      orderId: string,
      milestoneId: string,
      acceptanceVersion: number,
    ) {
      return call("POST", billingPath(orderId), {
        milestoneId,
        acceptanceVersion,
        confirmed: true,
      });
    }

    function openDraft(
      serviceProofId: string,
      lineId: string,
      quantity = "1.5",
      requestId = randomUUID(),
    ) {
      return call("POST", drafts, {
        serviceProofId,
        requestId,
        currency: "EUR",
        lines: [{ lineId, quantity }],
      });
    }

    const draftPath = (id: string) => `${drafts}/${id}`;
    const issueInput = (expectedVersion: number) => ({
      issuerReleaseId,
      expectedVersion,
      issueDate: today,
      dueDate: today,
    });

    async function review(draft: { id: string; version: number }) {
      const input = issueInput(draft.version);
      const preview = salesInvoiceIssuePreview.parse(
        await okay(call("POST", draftPath(draft.id) + "/issue-preview", input)),
      );
      return {
        preview,
        booking: {
          ...input,
          approvalHash: preview.approvalHash,
          confirmed: true,
          requestId: randomUUID(),
        },
      };
    }

    function effects() {
      return fixture.run(async (tx, s) => {
        const where = { workspaceId: s.workspaceId, projectId: s.projectId };
        return {
          stock: await tx.financeStockMovement.count({ where }),
          deliveries: await tx.financeDelivery.count({ where }),
          proofs: await tx.salesServiceProof.count({ where }),
          issued: await tx.financeIssuedInvoice.count({ where }),
          allocations: await tx.salesInvoiceAllocation.count({ where }),
        };
      });
    }

    it("requires commercial acceptance and independent Work rights, then invoices the approved amount once", async () => {
      const source = await order("Synthetic milestone consultation");
      const open = await planningMilestone(
        "Synthetic milestone acceptance",
        false,
      );
      const input = approval(open, source.id);

      const initial = await workStatus(open.id);
      expect(initial).toMatchObject({
        active: true,
        canManage: true,
        state: "missing",
        acceptance: null,
      });
      expect((await orderSources(source.id)).items).toEqual([]);
      await denied(call("POST", acceptancePath(open.id), input), [409, 422]);
      await denied(link(source.id, open.id, 1), [404, 409]);

      const reached = await okay<Milestone>(
        call("PATCH", `/work/milestones/${open.id}`, {
          expectedVersion: open.version,
          status: "reached",
        }),
      );
      expect((await orderSources(source.id)).items).toEqual([]);
      const approved = approval(reached, source.id);
      await denied(
        call("POST", acceptancePath(reached.id), approved, "editor"),
        [403, 404],
      );
      await denied(
        call("POST", acceptancePath(reached.id), approved, "outsider"),
        [403, 404],
      );
      await denied(
        call(
          "POST",
          acceptancePath(reached.id),
          approved,
          "owner",
          fixture.otherProjectId,
        ),
        [403, 404],
      );
      await denied(
        call("POST", acceptancePath(reached.id), {
          ...approved,
          milestoneVersion: reached.version - 1,
        }),
        [409],
      );

      await okay(call("POST", acceptancePath(reached.id), approved));
      const first = (await workStatus(reached.id)).acceptance!;
      expect(first).toMatchObject({
        milestoneId: reached.id,
        milestoneVersion: reached.version,
        version: 1,
        title: "Synthetic milestone acceptance",
        orderId: source.id,
        netAmount: "90.00",
        currency: "EUR",
        serviceFrom: start,
        serviceTo: today,
        status: "approved",
        approvedBy: fixture.people.owner!.id,
      });
      expect((await orderSources(source.id)).items).toEqual([
        expect.objectContaining({ status: "available", acceptance: first }),
      ]);

      const editorId = fixture.people.editor!.id;
      const membership = `/members/${editorId}`;
      await okay(
        call("PUT", membership, {
          role: "editor",
          moduleRoles: { work: "none" },
        }),
      );
      try {
        await denied(
          call("GET", billingPath(source.id), undefined, "editor"),
          [403, 404],
        );
        expect(
          await okay(
            call(
              "GET",
              sales + `/records/order/${source.id}`,
              undefined,
              "editor",
            ),
          ),
        ).toMatchObject({ id: source.id });
        await denied(
          call(
            "POST",
            billingPath(source.id),
            {
              milestoneId: reached.id,
              acceptanceVersion: first.version,
              confirmed: true,
            },
            "editor",
          ),
          [403, 404],
        );
      } finally {
        await okay(
          call("PUT", membership, {
            role: "editor",
            moduleRoles: { work: null },
          }),
        );
      }

      const before = await effects();
      const links = await Promise.all([
        okay<Billing>(link(source.id, reached.id, first.version)),
        okay<Billing>(link(source.id, reached.id, first.version)),
      ]);
      expect(links[0]).toEqual(links[1]);
      expect(links[0]).toMatchObject({ status: "linked", acceptance: first });
      const proof = links[0]!.serviceProofId!;
      expect(proof).toMatch(/^[a-f0-9-]{36}$/u);
      await denied(openDraft(proof, source.lineId, "1"), [409, 422]);
      const [draft, competing] = await Promise.all([
        okay(openDraft(proof, source.lineId)).then(salesInvoiceDraftView.parse),
        okay(openDraft(proof, source.lineId)).then(salesInvoiceDraftView.parse),
      ]);
      expect(competing).toEqual(draft);
      expect(draft).toMatchObject({
        serviceProof: { id: proof },
        totals: { net: "90.00", tax: "17.10", gross: "107.10" },
      });
      const projection = await okay<{ item: Billing }>(
        call("GET", draftPath(draft.id) + "/milestone-billing"),
      );
      expect(projection.item.acceptance).toEqual(first);

      const { preview, booking } = await review(draft);
      expect(preview.totals).toMatchObject({
        net: "90.00",
        tax: "17.10",
        gross: "107.10",
      });
      const issuePath = draftPath(draft.id) + "/issue";
      const bookings = [booking, { ...booking, requestId: randomUUID() }];
      const race = await Promise.all(
        bookings.map((request) => call("POST", issuePath, request)),
      );
      expect(race.map(({ statusCode }) => statusCode).sort()).toEqual([
        200, 409,
      ]);
      const winner = race[0]!.statusCode === 200 ? 0 : 1;
      const receipt = salesInvoiceIssueReceipt.parse(race[winner]!.json());
      expect(await okay(call("POST", issuePath, bookings[winner]))).toEqual(
        receipt,
      );

      const after = await effects();
      expect(after).toEqual({
        ...before,
        proofs: before.proofs + 1,
        issued: before.issued + 1,
        allocations: before.allocations + 1,
      });
      expect((await orderSources(source.id)).items).toEqual([
        expect.objectContaining({ status: "invoiced", serviceProofId: proof }),
      ]);
      await denied(openDraft(proof, source.lineId), [409, 422]);

      const pdfBefore = await call(
        "GET",
        `${sales}/invoices/${receipt.id}/pdf`,
      );
      expect(pdfBefore.statusCode).toBe(200);
      expect(
        createHash("sha256").update(pdfBefore.rawPayload).digest("hex"),
      ).toBe(receipt.sha256);
      const storedBefore = await fixture.run((tx) =>
        tx.financeIssuedInvoice.findUniqueOrThrow({
          where: { id: receipt.id },
          select: { snapshot: true, sha256: true },
        }),
      );
      expect(storedBefore.snapshot).toMatchObject({
        totals: { net: "90.00", gross: "107.10" },
        milestoneBilling: first,
      });
      await okay(
        call("POST", acceptancePath(reached.id) + "/revoke", {
          expectedVersion: first.version,
          reason: "Synthetic post-issue correction required",
          confirmed: true,
        }),
      );
      const invoicePath = `${sales}/invoices/${receipt.id}`;
      expect(
        await okay(
          call("POST", invoicePath + "/accounting", {
            categories: { [source.lineId]: fixture.categoryId },
          }),
        ),
      ).toMatchObject({ accountingStatus: "posted" });
      expect(
        await okay(call("GET", invoicePath + "/corrections")),
      ).toMatchObject({
        originalInvoiceId: receipt.id,
        canBook: true,
        lines: [
          {
            availableQuantity: "1.5",
            availableNetMicros: "90000000",
          },
        ],
      });
      const pdfAfter = await call("GET", `${sales}/invoices/${receipt.id}/pdf`);
      expect(pdfAfter.rawPayload).toEqual(pdfBefore.rawPayload);
      const storedAfter = await fixture.run((tx) =>
        tx.financeIssuedInvoice.findUniqueOrThrow({
          where: { id: receipt.id },
          select: { snapshot: true, sha256: true },
        }),
      );
      expect(storedAfter).toEqual(storedBefore);
      expect(await effects()).toEqual(after);
    });

    it("blocks draft creation and issuance after Work withdrawal or planning revision drift", async () => {
      const source = await order("Synthetic revocation service");
      const milestone = await planningMilestone("Synthetic revoked milestone");
      await okay(
        call(
          "POST",
          acceptancePath(milestone.id),
          approval(milestone, source.id),
        ),
      );
      const accepted = (await workStatus(milestone.id)).acceptance!;
      const linked = await okay<Billing>(
        link(source.id, milestone.id, accepted.version),
      );
      const proof = linked.serviceProofId!;
      const draft = salesInvoiceDraftView.parse(
        await okay(openDraft(proof, source.lineId)),
      );
      const { booking } = await review(draft);
      const before = await effects();

      const editorId = fixture.people.editor!.id;
      const member = `/members/${editorId}`;
      await okay(
        call("PUT", member, { role: "editor", moduleRoles: { work: "none" } }),
      );
      try {
        await denied(
          call(
            "GET",
            sales + `/service-proofs/${proof}/invoice-draft-context`,
            undefined,
            "editor",
          ),
          [403, 404],
        );
        await denied(
          call(
            "POST",
            draftPath(draft.id) + "/issue-preview",
            issueInput(draft.version),
            "editor",
          ),
          [403, 404],
        );
      } finally {
        await okay(
          call("PUT", member, { role: "editor", moduleRoles: { work: null } }),
        );
      }

      const revised = await okay<Milestone>(
        call("PATCH", `/work/milestones/${milestone.id}`, {
          expectedVersion: milestone.version,
          title: "Synthetic revised planning milestone",
        }),
      );
      expect((await workStatus(milestone.id)).state).toBe("stale");
      await denied(
        call("POST", draftPath(draft.id) + "/issue", booking),
        [409],
      );
      await denied(openDraft(proof, source.lineId), [409, 422]);
      await denied(link(source.id, milestone.id, accepted.version), [409]);
      expect(await effects()).toEqual(before);

      await okay(
        call(
          "POST",
          acceptancePath(milestone.id),
          approval(revised, source.id, accepted.version),
        ),
      );
      const newer = (await workStatus(milestone.id)).acceptance!;
      expect(newer.version).toBeGreaterThan(accepted.version);
      const rebound = await okay<Billing>(
        link(source.id, milestone.id, newer.version),
      );
      expect(rebound).toMatchObject({
        serviceProofId: proof,
        acceptance: newer,
      });
      await denied(
        call("POST", draftPath(draft.id) + "/issue", booking),
        [409],
      );
      await okay(
        call("POST", draftPath(draft.id) + "/discard", {
          expectedVersion: draft.version,
        }),
      );
      const replacement = salesInvoiceDraftView.parse(
        await okay(openDraft(proof, source.lineId)),
      );
      expect(replacement.id).not.toBe(draft.id);
      const replacementReview = await review(replacement);
      await okay(
        call("POST", acceptancePath(milestone.id) + "/revoke", {
          expectedVersion: newer.version,
          reason: "Synthetic withdrawal before issue",
          confirmed: true,
        }),
      );
      expect((await workStatus(milestone.id)).state).toBe("revoked");
      await denied(
        call(
          "POST",
          draftPath(replacement.id) + "/issue",
          replacementReview.booking,
        ),
        [409],
      );
      await denied(
        call(
          "POST",
          draftPath(draft.id) + "/issue-preview",
          issueInput(draft.version),
        ),
        [409],
      );
      await denied(
        call("POST", draftPath(draft.id) + "/issue", booking),
        [409],
      );
      await denied(openDraft(proof, source.lineId), [409, 422]);
      expect(await effects()).toEqual(before);
    });
  },
);
