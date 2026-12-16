import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import { salesRecordView } from "../../../packages/schemas/src/sales-record.ts";
import { representativeAssignmentResult } from "../../../packages/schemas/src/representatives.ts";
import { salesOrderReleasePreviewView } from "../../../packages/schemas/src/sales-order-release.ts";
import { recordPayment } from "../src/modules/finance/payments.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

const roleNames = ["owner", "editor", "viewer"] as const;
type Role = (typeof roleNames)[number];

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.40 order representative history and native events",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let partnerId: string;
    let customerId: string;
    let issuerId: string;
    let firstRepresentative: string;
    let nextRepresentative: string;
    let bankId: string;
    const cookies = new Map<Role, string>();
    const today = new Date().toISOString().slice(0, 10);

    function allowRepresentatives(allowed: boolean) {
      setEntitlementsResolver(() => {
        const base = defaultEntitlements();
        return {
          ...base,
          modulesAllowed: new Set([
            ...base.modulesAllowed!,
            ...(allowed ? ["representatives"] : []),
          ]),
        };
      });
    }

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_CRM: "true",
        ORBIT_FINANCE: "true",
        ORBIT_SALES: "true",
        ORBIT_REPRESENTATIVES: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      })) {
        vi.stubEnv(key, value);
      }
      allowRepresentatives(true);
      app = await buildServer();
      fixture = await shippingFixture();
      await fixture.run(async (tx, scope) => {
        const project = {
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
        };
        await tx.projectModule.createMany({
          data: ["crm", "representatives"].map((moduleId) => ({
            ...project,
            moduleId,
            enabled: true,
            moduleVersion: "1.0.0",
          })),
          skipDuplicates: true,
        });
        const company = await tx.crmCompany.findUniqueOrThrow({
          where: { id: fixture.companies.customerA!.id },
        });
        partnerId = company.counterpartyId!;
        const customer = await tx.salesCustomerProfile.create({
          data: { ...project, id: randomUUID(), partnerId, number: 913 },
        });
        customerId = customer.id;
        const representatives = [];
        for (const name of [
          "Synthetic representative Alpha",
          "Synthetic representative Beta",
        ]) {
          representatives.push(
            await tx.financeCounterparty.create({
              data: {
                ...project,
                id: randomUUID(),
                name,
                normalizedName: name.toLowerCase(),
              },
            }),
          );
        }
        [firstRepresentative, nextRepresentative] = representatives.map(
          ({ id }) => id,
        );
        issuerId = (
          await tx.financeIssuerRelease.create({
            data: {
              ...project,
              id: randomUUID(),
              profileVersion: 1,
              approvedBy: scope.userId,
              snapshot: {
                legalName: "Synthetic representative test issuer",
                address: {
                  street: "Test district 1",
                  postalCode: "10115",
                  city: "Berlin",
                  country: "DE",
                },
              },
            },
          })
        ).id;
        bankId = (
          await tx.financeAccount.findFirstOrThrow({
            where: { ...project, code: "1000" },
            select: { id: true },
          })
        ).id;
      });
      for (const [index, actor] of roleNames.entries()) {
        const { email, password } = fixture.people[actor]!;
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${90 + index}`,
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
      try {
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
      } finally {
        vi.unstubAllEnvs();
        setEntitlementsResolver();
      }
    });

    function request(
      path: string,
      method: "GET" | "POST" = "GET",
      payload?: object,
      actor: Role = "owner",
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

    async function okay<T = Record<string, unknown>>(
      response: ReturnType<typeof request>,
    ): Promise<T> {
      const result = await response;
      expect(result.statusCode, result.body).toBe(200);
      return result.json();
    }

    const orderRecord = (id: string, actor?: Role) =>
      request(`/finance/sales/records/order/${id}`, "GET", undefined, actor);

    async function currentRevision() {
      const current = representativeAssignmentResult.parse(
        await okay(
          request(`/representatives/customers/${partnerId}/assignment`),
        ),
      );
      return current.status === "assigned"
        ? current.assignment.revision
        : current.revision;
    }

    function assign(
      representativeId: string,
      expectedRevision: number,
      ruleVersion: number,
    ) {
      return okay(
        request(`/representatives/customers/${partnerId}/assignment`, "POST", {
          expectedRevision,
          assignment: {
            representativeId,
            ruleKey: "sales.standard",
            ruleVersion,
          },
        }),
      );
    }

    async function setRepresentatives(enabled: boolean) {
      await fixture.run((tx) =>
        tx.projectModule.update({
          where: {
            workspaceId_projectId_moduleId: {
              workspaceId: fixture.workspaceId,
              projectId: fixture.projectId,
              moduleId: "representatives",
            },
          },
          data: { enabled },
        }),
      );
    }

    async function releaseDraft() {
      const order = await okay<{ id: string }>(
        request("/finance/sales/order-drafts", "POST", {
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
              description: "Synthetic assigned position",
              itemId: fixture.itemId,
              quantity: 1,
              unit: "piece",
              unitNet: "30.00",
              taxBasisPoints: 1900,
            },
          ],
        }),
      );
      const path = `/finance/sales/orders/${order.id}`;
      const preview = await okay(request(path + "/release-preview"));
      expect(preview).not.toHaveProperty("representative");
      expect(JSON.stringify(preview)).not.toContain("sales.standard");
      const { expectedVersion, approvalHash } =
        salesOrderReleasePreviewView.parse(preview);
      const release = { expectedVersion, approvalHash, confirmed: true };
      const result = await okay<{ id: string; lines: { id: string }[] }>(
        request(path + "/release", "POST", release),
      );
      expect(result).not.toHaveProperty("releaseSnapshot");
      expect(JSON.stringify(result)).not.toContain("sales.standard");
      return { result, path, release };
    }

    const receipts = (orderId: string) =>
      fixture.run((tx) =>
        tx.representativeEventReceipt.findMany({
          where: { orderId },
          orderBy: { kind: "asc" },
        }),
      );

    it("keeps the original representative and rule after reassignment with only an authorized Sales projection", async () => {
      const revision = await currentRevision();
      await assign(firstRepresentative, revision, 1);
      const { result: order, path, release } = await releaseDraft();
      await assign(nextRepresentative, revision + 1, 2);
      await okay(request(path + "/release", "POST", release));
      const assigned = {
        status: "assigned",
        representativeId: firstRepresentative,
        representativeName: "Synthetic representative Alpha",
        ruleKey: "sales.standard",
        ruleVersion: 1,
      };
      expect(
        salesRecordView.parse(await okay(orderRecord(order.id)))
          .representativeReference,
      ).toEqual(assigned);
      expect(await okay(orderRecord(order.id, "editor"))).toHaveProperty(
        "representativeReference",
        assigned,
      );
      await authDb.projectMemberModuleRole.create({
        data: {
          workspaceId: fixture.workspaceId,
          projectId: fixture.projectId,
          userId: fixture.people.editor!.id,
          moduleId: "representatives",
          role: "none",
        },
      });
      const redacted = await okay(orderRecord(order.id, "editor"));
      expect(redacted.id).toBe(order.id);
      expect(redacted).not.toHaveProperty("representativeReference");
      expect(JSON.stringify(redacted)).not.toContain("sales.standard");
      allowRepresentatives(false);
      try {
        expect(await okay(orderRecord(order.id))).not.toHaveProperty(
          "representativeReference",
        );
      } finally {
        allowRepresentatives(true);
      }
      const outOfProject = await request(
        `/finance/sales/records/order/${order.id}`,
        "GET",
        undefined,
        "owner",
        fixture.otherProjectId,
      );
      expect(outOfProject.statusCode).toBe(404);

      const lineId = order.lines[0]!.id;
      await okay(
        request(path + "/reserve", "POST", {
          externalKey: randomUUID(),
          lines: [{ lineId, quantity: 1 }],
        }),
      );
      const delivery = await okay<{ id: string }>(
        request(path + "/deliver", "POST", {
          externalKey: randomUUID(),
          deliveredOn: today,
          lines: [{ lineId, quantity: 1 }],
        }),
      );
      const issue = {
        issuerReleaseId: issuerId,
        issueDate: today,
        dueDate: today,
        confirmed: true,
      };
      const invoicePath = `/finance/sales/deliveries/${delivery.id}/issue`;
      const invoice = await okay<{ id: string }>(
        request(invoicePath, "POST", issue),
      );
      expect(await okay(request(invoicePath, "POST", issue))).toHaveProperty(
        "id",
        invoice.id,
      );
      expect(await receipts(order.id)).toMatchObject([
        { kind: "invoice_issued", sourceId: invoice.id, releaseVersion: 2 },
      ]);
    });

    it("retains offer history while AP07 is off and hands off native payment and correction against the accepted issue", async () => {
      await assign(nextRepresentative, await currentRevision(), 2);
      const order = await fixture.replayShopMessage();
      const original = {
        status: "assigned",
        representativeId: nextRepresentative,
        representativeName: "Synthetic representative Beta",
        ruleKey: "sales.standard",
        ruleVersion: 2,
      };
      expect(await okay(orderRecord(order.id))).toHaveProperty(
        "representativeReference",
        original,
      );
      await setRepresentatives(false);
      expect(await okay(orderRecord(order.id))).toHaveProperty(
        "representativeReference",
        original,
      );

      const delivery = await okay<{ id: string }>(
        request(`/finance/sales/orders/${order.id}/deliver`, "POST", {
          externalKey: randomUUID(),
          deliveredOn: today,
          lines: [{ lineId: order.lines[0]!.id, quantity: 1 }],
        }),
      );
      const invoice = await okay<{ id: string; invoiceId: string }>(
        request(`/finance/sales/deliveries/${delivery.id}/issue`, "POST", {
          issuerReleaseId: issuerId,
          issueDate: today,
          dueDate: today,
          confirmed: true,
        }),
      );
      expect(invoice.invoiceId).toBeTruthy();
      expect(await receipts(order.id)).toEqual([]);
      await setRepresentatives(true);
      const { paymentId } = await fixture.run((tx, scope) =>
        recordPayment(tx, scope, {
          direction: "incoming",
          accountId: bankId,
          date: today,
          currency: "EUR",
          amountMicros: 5_000_000n,
          allocations: [
            { invoiceId: invoice.invoiceId, amountMicros: 5_000_000n },
          ],
        }),
      );
      const paymentAllocation = await fixture.run((tx) =>
        tx.financePaymentAllocation.findFirstOrThrow({
          where: { projectId: fixture.projectId, paymentId },
          select: { id: true },
        }),
      );

      const record = salesRecordView.parse(
        await okay(request(`/finance/sales/records/invoice/${invoice.id}`)),
      );
      const positionId = record.invoiceAllocations![0]!.invoiceLineId;
      const correction = {
        kind: "value",
        issueDate: today,
        reason: "Synthetic AP08.40 correction",
        taxTreatment: "original_tax",
        lines: [{ positionId, netAmount: "1.00" }],
      };
      const path = `/finance/sales/invoices/${invoice.id}/corrections`;
      const preview = await okay<{ approvalHash: string }>(
        request(path + "/preview", "POST", correction),
      );
      const booking = {
        ...correction,
        approvalHash: preview.approvalHash,
        requestId: randomUUID(),
        confirmed: true,
      };
      const corrected = await okay<{ id: string }>(
        request(path, "POST", booking),
      );
      expect(await okay(request(path, "POST", booking))).toHaveProperty(
        "id",
        corrected.id,
      );
      expect(await receipts(order.id)).toMatchObject([
        {
          kind: "invoice_corrected",
          sourceId: corrected.id,
          originalSourceId: invoice.id,
          releaseVersion: 1,
        },
        {
          kind: "invoice_issued",
          sourceId: invoice.id,
          originalSourceId: null,
          releaseVersion: 1,
        },
        {
          kind: "payment_recorded",
          sourceId: paymentAllocation.id,
          originalSourceId: invoice.id,
          releaseVersion: 1,
        },
      ]);
      const history = await receipts(order.id);
      expect(
        new Set(history.map(({ assignmentRevisionId }) => assignmentRevisionId))
          .size,
      ).toBe(1);
    });

    it("publishes one receipt per frozen order on native consolidated draft issuance and exact replay", async () => {
      const sources = [];
      for (const [representativeId, ruleVersion] of [
        [firstRepresentative, 3],
        [nextRepresentative, 4],
      ] as const) {
        const assignment = representativeAssignmentResult.parse(
          await assign(representativeId, await currentRevision(), ruleVersion),
        );
        if (assignment.status !== "assigned")
          throw new Error("Missing test assignment");
        const { result: order, path } = await releaseDraft();
        const lineId = order.lines[0]!.id;
        await okay(
          request(path + "/reserve", "POST", {
            externalKey: randomUUID(),
            lines: [{ lineId, quantity: 1 }],
          }),
        );
        const delivery = await okay<{ id: string }>(
          request(path + "/deliver", "POST", {
            externalKey: randomUUID(),
            deliveredOn: today,
            lines: [{ lineId, quantity: 1 }],
          }),
        );
        sources.push({
          orderId: order.id,
          assignmentRevisionId: assignment.assignment.id,
          deliveryId: delivery.id,
          lineId,
        });
      }

      const path = "/finance/sales/invoice-drafts";
      const draft = await okay<{ id: string; version: number }>(
        request(path, "POST", {
          deliveryId: sources[0]!.deliveryId,
          deliveryIds: sources.map(({ deliveryId }) => deliveryId),
          requestId: randomUUID(),
          currency: "EUR",
          lines: sources.map(({ deliveryId, lineId }) => ({
            deliveryId,
            lineId,
            quantity: 1,
          })),
        }),
      );
      const issue = {
        issuerReleaseId: issuerId,
        issueDate: today,
        dueDate: today,
        expectedVersion: draft.version,
      };
      const { approvalHash } = await okay<{ approvalHash: string }>(
        request(`${path}/${draft.id}/issue-preview`, "POST", issue),
      );
      const booking = {
        ...issue,
        approvalHash,
        confirmed: true,
        requestId: randomUUID(),
      };
      const issuePath = `${path}/${draft.id}/issue`;
      const invoice = await okay<{ id: string }>(
        request(issuePath, "POST", booking),
      );
      expect(await okay(request(issuePath, "POST", booking))).toHaveProperty(
        "id",
        invoice.id,
      );
      for (const { orderId, assignmentRevisionId } of sources) {
        expect(await receipts(orderId)).toMatchObject([
          {
            kind: "invoice_issued",
            sourceId: invoice.id,
            assignmentRevisionId,
            releaseVersion: 2,
          },
        ]);
      }
    });
  },
);
