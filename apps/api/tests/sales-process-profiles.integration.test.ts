import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import { salesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft.ts";
import { salesOrderReleasePreviewView } from "../../../packages/schemas/src/sales-order-release.ts";
import {
  salesOrderProcessProfile,
  salesProcessChangePreview,
  salesProcessSettingsView,
  type SalesProcessKind,
} from "../../../packages/schemas/src/sales-process-profiles.ts";
import { salesRecordView } from "../../../packages/schemas/src/sales-record.ts";
import { financeAdvanceReceiptView } from "../../../packages/schemas/src/sales-order-advance.ts";
import { orderReviewView } from "../../../packages/schemas/src/sales-order-review.ts";
import { salesShippingReadinessView } from "../../../packages/schemas/src/sales-shipping-readiness.ts";
import { createStockItem, moveStock } from "../src/modules/inventory/contract.ts";
import { buildServer } from "../src/server.ts";
import { acceptOffer, createOffer } from "../src/modules/sales/service.ts";
import { prepareOrderDraftProposal } from "../src/modules/sales/order-drafts.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

const today = new Date().toISOString().slice(0, 10);
type Actor = "owner" | "editor" | "viewer" | "outsider";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.33 native versioned Sales process profiles",
  () => {
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let app: Awaited<ReturnType<typeof buildServer>>;
    let customerId: string;
    const cookies = new Map<Actor, string>();

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_CRM: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_SALES: "true",
        ORBIT_FINANCE: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      }))
        vi.stubEnv(key, value);
      app = await buildServer();
      fixture = await shippingFixture();
      vi.stubEnv("ORBIT_F06_ADVANCES_PROJECT_ID", fixture.projectId);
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
              number: 933,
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
          remoteAddress: `198.18.92.${120 + index}`,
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
      method: "GET" | "POST" | "PUT" | "PATCH",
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

    async function okay(response: ReturnType<typeof call>) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(200);
      return result.json();
    }

    async function denied(
      response: ReturnType<typeof call>,
      status: number,
      code?: string,
    ) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(status);
      if (code) expect(result.json()).toMatchObject({ error: { code } });
    }

    const settingsPath = "/sales/process-profiles";
    const orderPath = (id: string) => `/sales/orders/${id}`;
    const settings = async (actor: Actor = "owner") =>
      salesProcessSettingsView.parse(
        await okay(call("GET", settingsPath, undefined, actor)),
      );
    const profileSettings = (
      current: Awaited<ReturnType<typeof settings>>,
      defaultKind: SalesProcessKind,
      labels: Partial<Record<SalesProcessKind, string>> = {},
    ) => ({
      expectedVersion: current.version,
      defaultKind,
      profiles: current.profiles.map(({ kind, label, enabled }) => ({
        kind,
        label: labels[kind] ?? label,
        enabled,
      })),
    });

    async function changeDefault(
      defaultKind: SalesProcessKind,
      labels?: Partial<Record<SalesProcessKind, string>>,
    ) {
      const current = await settings();
      return salesProcessSettingsView.parse(
        await okay(
          call(
            "PUT",
            settingsPath,
            profileSettings(current, defaultKind, labels),
          ),
        ),
      );
    }

    function draftContent(service = false) {
      return {
        customerId,
        currency: "EUR" as const,
        address: {
          street: "1 Synthetic Street",
          postalCode: "00000",
          city: "Test City",
          countryCode: "DE",
        },
        lines: [
          {
            id: randomUUID(),
            description: service
              ? "Synthetic consulting service"
              : "Synthetic goods",
            quantity: service ? 1 : 2,
            unit: service ? ("hour" as const) : ("piece" as const),
            unitNet: service ? "40.00" : "500.00",
            taxBasisPoints: 1900,
            ...(service ? {} : { itemId: fixture.itemId }),
          },
        ],
      };
    }

    async function draft(kind?: SalesProcessKind, service = false) {
      return salesOrderDraftView.parse(
        await okay(
          call("POST", "/sales/order-drafts", {
            ...draftContent(service),
            id: randomUUID(),
            ...(kind && { processProfileKind: kind }),
          }),
        ),
      );
    }

    async function release(id: string) {
      const review = salesOrderReleasePreviewView.parse(
        await okay(call("GET", orderPath(id) + "/release-preview")),
      );
      const result = await okay(
        call("POST", orderPath(id) + "/release", {
          expectedVersion: review.expectedVersion,
          approvalHash: review.approvalHash,
          confirmed: true,
        }),
      );
      return { result, review };
    }

    async function record(id: string) {
      return salesRecordView.parse(
        await okay(call("GET", `/sales/records/order/${id}`)),
      );
    }

    it("reserves reviewed local prepayment goods once and only enables shipment after Finance allocates the advance", async () => {
      vi.stubEnv("ORBIT_SALES_ORDER_REVIEW", "true");
      vi.stubEnv("ORBIT_LOGISTICS", "true");
      try {
        const { itemId, shippingMethodId } = await fixture.run(async (tx, scope) => {
          const tenant = { workspaceId: scope.workspaceId, projectId: scope.projectId };
          const item = await createStockItem(tx, scope, {
            sku: `WF05-ADVANCE-${randomUUID()}`, variant: "Synthetic reviewed goods",
            unit: "piece", location: "Test warehouse",
          });
          await moveStock(tx, scope, item.id, {
            kind: "receipt", externalKey: randomUUID(), delta: 2, reason: "Synthetic reviewed stock",
          });
          const sender = await tx.logisticsSenderProfile.create({ data: {
            ...tenant, id: randomUUID(), code: "WF05-SENDER", name: "Synthetic advance sender",
            address: {
              name: "Synthetic advance sender", street: "1 Test Lane",
              postalCode: "10115", city: "Berlin", country: "DE",
            },
          } });
          const carrier = await tx.logisticsCarrier.create({ data: {
            ...tenant, id: randomUUID(), code: "WF05-CARRIER", name: "Synthetic advance carrier",
          } });
          const account = await tx.logisticsCarrierAccount.create({ data: {
            ...tenant, id: randomUUID(), code: "WF05-ACCOUNT", name: "Synthetic advance account",
            carrierId: carrier.id, environment: "manual", productCodes: ["standard"],
            capabilities: { tracking: false, pdfLabel: false, insurance: false },
          } });
          const method = await tx.logisticsShippingMethod.create({ data: {
            ...tenant, id: randomUUID(), code: "WF05-METHOD", name: "Synthetic advance delivery",
            type: "standard", senderProfileId: sender.id, accountId: account.id, productCode: "standard",
          } });
          return { itemId: item.id, shippingMethodId: method.id };
        });
        const content = draftContent();
        const created = salesOrderDraftView.parse(await okay(call("POST", "/sales/order-drafts", {
          ...content,
          id: randomUUID(),
          processProfileKind: "prepayment",
          terms: { shippingAddress: "billing", shippingMethodId },
          lines: [{ ...content.lines[0], itemId }],
        })));
        const submitted = orderReviewView.parse(await okay(call("POST", "/sales/order-reviews/submit", {
          orderId: created.id, expectedVersion: created.version,
        })));
        const releasePath = `/sales/order-reviews/${submitted.id}/release`;
        const command = { expectedVersion: submitted.version, reason: "Synthetic reviewed advance" };
        const released = orderReviewView.parse(await okay(call("POST", releasePath, command)));
        expect(released).toMatchObject({ status: "released", readyAfterRelease: false });
        expect(await okay(call("POST", releasePath, command))).toEqual(released);

        const readinessPath = orderPath(created.id) + "/shipping-readiness";
        const held = salesShippingReadinessView.parse(await okay(call("GET", readinessPath)));
        expect(held.state).toBe("blocked");
        expect(held.reasons).toContain("PAYMENT_REQUIRED");
        const native = await record(created.id);
        expect(native.orderAdvance).toMatchObject({
          status: "held", request: { required: "357.00", currency: "EUR" },
        });

        const requestId = native.orderAdvance!.request!.id;
        const receipt = financeAdvanceReceiptView.parse(await okay(call("POST", `/order-advances/${requestId}/receipts`, {
          sourceReference: `TEST-F06-${randomUUID()}`, amount: "357.00", valueDate: today, currency: "EUR",
        })));
        await okay(call("POST", `/order-advances/${requestId}/receipts/${receipt.id}/actions`, {
          kind: "allocate", requestKey: randomUUID(),
        }));
        const ready = salesShippingReadinessView.parse(await okay(call("GET", readinessPath)));
        expect(ready.state).toBe("ready");
        expect(ready.lines[0]?.ready).toBe(2);

        expect(await fixture.run(async (tx) => ({
          requests: await tx.salesAdvanceRequest.count({ where: { orderId: created.id } }),
          reservations: await tx.financeStockMovement.count({ where: { itemId, reason: created.id, kind: "reservation" } }),
        }))).toEqual({ requests: 1, reservations: 1 });
      } finally {
        vi.stubEnv("ORBIT_SALES_ORDER_REVIEW", "false");
        vi.stubEnv("ORBIT_LOGISTICS", "false");
      }
    });

    it("freezes the project revision and uses AP08.23 for the 357 EUR release condition", async () => {
      const initial = await settings();
      expect(initial).toMatchObject({
        version: 0,
        defaultKind: "b2b",
        canManage: true,
      });
      expect(await settings("editor")).toMatchObject({ canManage: false });
      await denied(call("GET", settingsPath, undefined, "viewer"), 403);
      await denied(call("GET", settingsPath, undefined, "outsider"), 404);
      await denied(
        call(
          "PUT",
          settingsPath,
          profileSettings(initial, "prepayment"),
          "editor",
        ),
        403,
      );

      const firstRevision = await changeDefault("prepayment", {
        prepayment: "F06 pilot revision one",
      });
      await denied(
        call("PUT", settingsPath, profileSettings(initial, "b2b")),
        409,
        "SALES_PROCESS_SETTINGS_CONFLICT",
      );
      const protectedDraft = await draft();
      expect(protectedDraft.processProfile).toMatchObject({
        kind: "prepayment",
        source: "project_default",
        configurationVersion: firstRevision.version,
        label: "F06 pilot revision one",
        advanceRequired: "357.00",
        canChange: true,
      });
      const revised = await changeDefault("b2b", {
        prepayment: "F06 renamed for future drafts",
      });
      expect(await draft()).toMatchObject({
        processProfile: { kind: "b2b", configurationVersion: revised.version },
      });
      const { result, review } = await release(protectedDraft.id);
      expect(review.processProfile).toMatchObject({
        kind: "prepayment",
        configurationVersion: firstRevision.version,
        label: "F06 pilot revision one",
      });
      const status = await record(protectedDraft.id);
      expect(status).toMatchObject({
        processProfile: {
          kind: "prepayment",
          configurationVersion: firstRevision.version,
          canChange: false,
        },
        orderAdvance: {
          request: { required: "357.00", currency: "EUR" },
          effective: "0.00",
          status: "held",
        },
      });
      await denied(
        call("POST", orderPath(protectedDraft.id) + "/advance-request", {
          expectedVersion: result.version,
          required: "100.00",
        }),
        409,
        "SALES_PROCESS_PREPAYMENT_AMOUNT_FIXED",
      );
      const requestId = status.orderAdvance!.request!.id;
      const receiptPath = `/order-advances/${requestId}/receipts`;
      async function receive(amount: string) {
        const receipt = await okay(
          call("POST", receiptPath, {
            sourceReference: `F06-AP33-${randomUUID()}`,
            amount,
            currency: "EUR",
            valueDate: today,
          }),
        );
        await okay(
          call("POST", `${receiptPath}/${receipt.id}/actions`, {
            kind: "allocate",
            requestKey: randomUUID(),
          }),
        );
        return receipt.id as string;
      }

      const path = orderPath(protectedDraft.id) + "/delivery-assistant";
      const selection = {
        deliveredOn: today,
        lines: [{ lineId: result.lines[0].id, quantity: 1 }],
      };
      const proposed = await okay(call("POST", path + "/preview", selection));
      const delivery = {
        ...selection,
        approvalHash: proposed.approvalHash,
        confirmed: true,
        externalKey: randomUUID(),
      };
      await receive("100.00");
      expect((await record(protectedDraft.id)).orderAdvance).toMatchObject({
        effective: "100.00",
        status: "held",
      });
      await denied(
        call("POST", path + "/book", delivery),
        409,
        "SALES_ADVANCE_HELD",
      );
      const second = await receive("257.00");
      expect((await record(protectedDraft.id)).orderAdvance).toMatchObject({
        effective: "357.00",
        status: "satisfied",
      });
      vi.stubEnv("ORBIT_INVENTORY", "false");
      try {
        expect((await record(protectedDraft.id)).orderAdvance).toMatchObject({
          status: "unavailable",
        });
      } finally {
        vi.stubEnv("ORBIT_INVENTORY", "true");
      }
      await denied(call("POST", path + "/book", delivery, "viewer"), 403);
      const committed = await okay(call("POST", path + "/book", delivery));
      await okay(
        call("POST", `${receiptPath}/${second}/actions`, {
          kind: "reverse",
          requestKey: randomUUID(),
          valueDate: today,
          reversalReference: `F06-REV-${randomUUID()}`,
        }),
      );
      const remainder = await okay(call("POST", path + "/preview", selection));
      await denied(
        call("POST", path + "/book", {
          ...delivery,
          approvalHash: remainder.approvalHash,
          externalKey: randomUUID(),
        }),
        409,
        "SALES_ADVANCE_HELD",
      );
      expect(await okay(call("POST", path + "/book", delivery))).toEqual(
        committed,
      );
    });

    it("requires a fresh explicit draft switch and rejects settings that attempt to remove native checks", async () => {
      const initial = await settings();
      const unsafe = {
        ...profileSettings(initial, "b2b"),
        skipStockChecks: true,
      };
      await denied(call("PUT", settingsPath, unsafe), 400);
      expect((await settings()).version).toBe(initial.version);
      const created = await draft("b2b");
      const path = orderPath(created.id) + "/process-profile";
      const request = { expectedVersion: created.version, kind: "prepayment" };
      const approval = salesProcessChangePreview.parse(
        await okay(call("POST", path + "/preview", request)),
      );
      expect(approval.target).toMatchObject({
        kind: "prepayment",
        source: "explicit",
      });
      await changeDefault("b2b", {
        prepayment: "Reviewed new F06 configuration",
      });
      await denied(
        call("POST", path + "/apply", {
          ...request,
          approvalHash: approval.approvalHash,
          confirmed: true,
        }),
        409,
      );
      const refreshed = salesProcessChangePreview.parse(
        await okay(call("POST", path + "/preview", request)),
      );
      const applied = salesOrderProcessProfile.parse(
        await okay(
          call("POST", path + "/apply", {
            ...request,
            approvalHash: refreshed.approvalHash,
            confirmed: true,
          }),
        ),
      );
      expect(applied).toMatchObject({
        kind: "prepayment",
        label: "Reviewed new F06 configuration",
      });
      expect(
        (await okay(call("GET", `/sales/order-drafts/${created.id}`)))
          .processProfile,
      ).toEqual(applied);
      await denied(
        call("PATCH", `/sales/order-drafts/${created.id}`, {
          expectedVersion: created.version,
          lines: created.lines,
        }),
        409,
      );
      await denied(
        call("POST", path + "/preview", {
          expectedVersion: created.version + 1,
          kind: "direct_sale",
        }),
        409,
      );
      await release(created.id);
      await denied(
        call("POST", path + "/preview", {
          expectedVersion: created.version + 2,
          kind: "b2b",
        }),
        409,
      );
    });

    it("preserves old drafts, isolates project settings and hides unavailable F06 profiles", async () => {
      const legacy = await fixture.run(async (tx, scope) => {
        const content = draftContent(true);
        const { snapshot } = await prepareOrderDraftProposal(
          tx,
          scope,
          content,
        );
        return tx.financeSaleOrder.create({
          data: {
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
            id: randomUUID(),
            externalKey: `DRAFT-${randomUUID().toUpperCase()}`,
            status: "draft",
            draftPartnerId: (
              await tx.salesCustomerProfile.findUniqueOrThrow({
                where: { id: customerId },
              })
            ).partnerId,
            draftRequestId: randomUUID(),
            draftRequestHash: "0".repeat(64),
            draftSnapshot: snapshot,
          },
        });
      });
      expect(
        (await okay(call("GET", `/sales/order-drafts/${legacy.id}`)))
          .processProfile,
      ).toBeUndefined();
      await changeDefault("prepayment");
      expect(
        (await okay(call("GET", `/sales/order-drafts/${legacy.id}`)))
          .processProfile,
      ).toBeUndefined();
      expect((await release(legacy.id)).review.processProfile).toBeUndefined();
      expect((await record(legacy.id)).processProfile).toBeUndefined();
      const other = salesProcessSettingsView.parse(
        await okay(
          call("GET", settingsPath, undefined, "owner", fixture.otherProjectId),
        ),
      );
      expect(other).toMatchObject({
        version: 0,
        defaultKind: "b2b",
        profiles: expect.arrayContaining([
          expect.objectContaining({ kind: "prepayment", available: false }),
        ]),
      });
      await denied(
        call(
          "PUT",
          settingsPath,
          profileSettings(other, "prepayment"),
          "owner",
          fixture.otherProjectId,
        ),
        409,
      );
      await changeDefault("b2b");
    });

    it("releases and bills native service without Inventory, and preserves the AP08.21a Direct Sale lane", async () => {
      vi.stubEnv("ORBIT_INVENTORY", "false");
      try {
        expect((await settings()).profiles).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ kind: "service", available: true }),
            expect.objectContaining({ kind: "prepayment", available: false }),
          ]),
        );
        const manualGoods = draftContent(true);
        await denied(
          call("POST", "/sales/order-drafts", {
            ...manualGoods,
            id: randomUUID(),
            processProfileKind: "service",
            lines: manualGoods.lines.map((line) => ({
              ...line,
              unit: "piece",
            })),
          }),
          409,
          "SALES_PROCESS_SERVICE_ORDER_INELIGIBLE",
        );
        const service = await draft("service", true);
        const { review, result } = await release(service.id);
        expect(review).toMatchObject({
          processProfile: { kind: "service" },
          destination: { kind: "service" },
        });
        await denied(
          call("PUT", orderPath(service.id) + "/destination", {
            expectedVersion: result.version,
            destination: { kind: "pickup", country: "DE" },
          }),
          409,
          "SALES_PROCESS_SERVICE_ORDER_INELIGIBLE",
        );
        const proof = await okay(
          call("POST", orderPath(service.id) + "/service-proofs", {
            requestId: randomUUID(),
            lineId: result.lines[0].id,
            performedOn: today,
            quantity: 1,
          }),
        );
        const invoice = await okay(
          call("POST", "/sales/invoice-drafts", {
            requestId: randomUUID(),
            serviceProofId: proof.id,
            currency: "EUR",
            lines: [{ lineId: result.lines[0].id, quantity: 1 }],
          }),
        );
        expect(invoice).toMatchObject({
          serviceProof: { id: proof.id },
          totals: { gross: "47.60" },
        });
      } finally {
        vi.stubEnv("ORBIT_INVENTORY", "true");
      }

      const configured = await changeDefault("direct_sale");
      expect(await draft()).toMatchObject({
        immediateSale: true,
        processProfile: {
          kind: "direct_sale",
          source: "project_default",
          configurationVersion: configured.version,
        },
      });
      await changeDefault("b2b");
      const immediate = await draft("direct_sale");
      expect(immediate).toMatchObject({
        immediateSale: true,
        processProfile: { kind: "direct_sale", source: "explicit" },
      });
      await denied(
        call("GET", orderPath(immediate.id) + "/release-preview"),
        409,
      );
      const command = {
        expectedVersion: immediate.version,
        soldOn: today,
        confirmed: true,
        requestId: randomUUID(),
      };
      const booked = await okay(
        call("POST", orderPath(immediate.id) + "/immediate-sale", command),
      );
      expect(booked).toMatchObject({
        orderId: immediate.id,
        status: "invoicing",
      });
      expect(
        await okay(
          call("POST", orderPath(immediate.id) + "/immediate-sale", command),
        ),
      ).toEqual(booked);
      expect((await record(immediate.id)).processProfile).toMatchObject({
        kind: "direct_sale",
        canChange: false,
      });
    });

    it("applies an explicit reviewed profile to the native accepted-offer conversion", async () => {
      const offer = await fixture.run(async (tx, scope) => {
        const template = fixture.offerInput;
        const created = await createOffer(tx, scope, {
          ...template,
          externalKey: randomUUID(),
          snapshot: {
            ...template.snapshot,
            destination: { kind: "delivery", country: "DE" },
            lines: [{ ...template.snapshot.lines[0]!, unitNet: "500.00" }],
          },
        });
        await acceptOffer(tx, scope, created.id);
        return created;
      });
      const path = `/sales/offers/${offer.id}/order`;
      const opened = await okay(
        call("POST", path, { processProfileKind: "prepayment" }),
      );
      expect(await record(opened.id)).toMatchObject({
        processProfile: {
          kind: "prepayment",
          source: "explicit",
          canChange: false,
        },
        orderAdvance: { status: "held", request: { required: "357.00" } },
      });
      const retry = await okay(
        call("POST", path, {
          confirmed: true,
          processProfileKind: "prepayment",
        }),
      );
      expect(retry.id).toBe(opened.id);
      expect(
        await fixture.run((tx) =>
          tx.salesAdvanceRequest.count({ where: { orderId: opened.id } }),
        ),
      ).toBe(1);
    });
  },
);
