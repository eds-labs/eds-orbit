import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import {
  customerReplacement,
  customerReplacementContext,
  customerReplacementPreview,
  type CustomerReplacementProposal,
} from "../../../packages/schemas/src/customer-return-replacement.ts";
import { emptyCompanyProfile } from "../../../packages/schemas/src/project-company-data.ts";
import { createInvoice, voidInvoice } from "../src/modules/finance/invoices.ts";
import {
  createStockItem,
  moveStock,
} from "../src/modules/inventory/contract.ts";
import { setShippingCarrierForTests } from "../src/modules/logistics/carrier.ts";
import {
  createShipment,
  bookShipment,
} from "../src/modules/logistics/service.ts";
import * as sales from "../src/modules/sales/service.ts";
import {
  bookSalesInvoiceCorrection,
  previewSalesInvoiceCorrection,
} from "../src/modules/sales/invoice-corrections.ts";
import { CLIENT_IP_HEADER } from "../src/client-ip.ts";
import { saveCompanyData } from "../src/platform/management/company-data.ts";
import { buildServer } from "../src/server.ts";
import {
  FixtureCarrier,
  shippingFixture,
} from "./fixtures/customer-shipping.ts";

const today = new Date().toISOString().slice(0, 10);
type Actor = "owner" | "editor" | "viewer";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.28 inspected returns to authorized independent replacement orders",
  () => {
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let app: Awaited<ReturnType<typeof buildServer>>;
    let carrier: FixtureCarrier;
    let issuerReleaseId: string;
    const cookies = new Map<Actor, string>();
    const directory = mkdtempSync(join(tmpdir(), "orbit-ap08-replacement-"));

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_FINANCE: "true",
        ORBIT_SALES: "true",
        ORBIT_CUSTOMER_PORTAL: "true",
        ORBIT_FILES: "true",
        FILES_BACKEND: "database",
        FILES_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      })) {
        vi.stubEnv(key, value);
      }
      app = await buildServer();
      fixture = await shippingFixture();
      carrier = new FixtureCarrier(join(directory, "carrier.json"));
      setShippingCarrierForTests(carrier);
      issuerReleaseId = await fixture.run(async (tx, scope) => {
        await saveCompanyData(tx, scope, {
          version: 0,
          profile: {
            ...emptyCompanyProfile,
            legalName: "Synthetic replacement issuer",
            address: {
              ...emptyCompanyProfile.address,
              street: "1 Synthetic Street",
              city: "Test City",
              country: "DE",
            },
          },
        });
        return (
          await sales.releaseIssuer(tx, scope, {
            profileVersion: 1,
            confirmed: true,
            fields: ["legalName", "address"],
          })
        ).id;
      });
      for (const [index, actor] of (
        ["owner", "editor", "viewer"] as const
      ).entries()) {
        const { email, password } = fixture.people[actor]!;
        const result = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${220 + index}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(result.statusCode, result.body).toBe(200);
        const headers = result.headers["set-cookie"];
        cookies.set(
          actor,
          (Array.isArray(headers) ? headers : [headers])
            .map((value) => value!.split(";")[0])
            .join("; "),
        );
      }
    }, 60_000);

    afterAll(async () => {
      setShippingCarrierForTests(null);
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
      rmSync(directory, { recursive: true, force: true });
    });

    function call(
      method: "GET" | "POST",
      path: string,
      data?: object,
      actor: Actor = "owner",
      projectId = fixture.projectId,
    ) {
      return app.inject({
        method,
        url: `/api/projects/${projectId}/finance${path}`,
        headers: {
          [CLIENT_IP_HEADER]: `198.18.${randomBytes(1)[0]}.${(randomBytes(1)[0]! % 254) + 1}`,
          origin: process.env.APP_ORIGIN!,
          cookie: cookies.get(actor)!,
        },
        ...(data === undefined ? {} : { payload: data }),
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

    async function inspected(ordered = 1) {
      const key = "ap08-replacement-" + randomUUID();
      const original = await fixture.run(async (tx, scope) => {
        const stock = await createStockItem(tx, scope, {
          sku: key,
          variant: "Synthetic partial replacement stock",
          unit: "piece",
          location: "Test warehouse",
        });
        await moveStock(tx, scope, stock.id, {
          externalKey: key + "-receipt",
          kind: "receipt",
          delta: ordered,
          reason: "Synthetic owned stock",
        });
        const offer = await sales.createOffer(tx, scope, {
          ...fixture.offerInput,
          externalKey: key + "-offer",
          snapshot: {
            ...fixture.offerInput.snapshot,
            lines: [
              {
                ...fixture.offerInput.snapshot.lines[0]!,
                itemId: stock.id,
                quantity: ordered,
              },
            ],
          },
        });
        await sales.acceptOffer(tx, scope, offer.id);
        const order = await sales.createOrder(tx, scope, offer.id);
        const lineId = order.lines[0]!.id;
        const lines = [{ lineId, quantity: ordered }];
        await sales.reserve(tx, scope, order.id, {
          externalKey: key + "-reserve",
          lines,
        });
        const delivery = await sales.deliver(tx, scope, order.id, {
          externalKey: key + "-delivery",
          deliveredOn: today,
          lines,
        });
        const invoice = await sales.issueDelivery(tx, scope, delivery.id, {
          issuerReleaseId,
          issueDate: today,
          dueDate: today,
          confirmed: true,
        });
        const shipment = await createShipment(tx, scope, {
          externalKey: key + "-shipment",
          deliveryId: delivery.id,
          carrier: carrier.id,
          service: "test-parcel",
          parcel: fixture.parcel,
          lines,
        });
        return { order, stock, delivery, invoice, shipment, lineId, lines };
      });
      expect(
        (await bookShipment(fixture.scope(), original.shipment.id))
          .bookingState,
      ).toBe("booked");
      expect(original.invoice.invoiceId).not.toBeNull();

      const returned = await okay(
        call("POST", "/returns", {
          originShipmentId: original.shipment.id,
          externalKey: key + "-return",
          reason: "Synthetic failed returned goods",
          customerMessage: "Synthetic need review",
          lines: original.lines.map((line) => ({
            ...line,
            reason: "Synthetic device defect",
            handling: "replacement_requested",
          })),
        }),
      );
      const record = `/returns/${returned.id}`;
      const receipt = await okay(
        call("POST", record + "/receipts", {
          requestId: randomUUID(),
          confirmed: true,
          lines: original.lines,
        }),
      );
      const inspection = await okay(
        call("POST", record + "/dispositions", {
          requestId: randomUUID(),
          confirmed: true,
          lines: original.lines.map((line) => ({
            ...line,
            receiptId: receipt.id,
            result: "defective",
            decision: "keep_blocked",
            reason: "Synthetic defect confirmed",
          })),
        }),
      );
      const path = record + "/replacements";
      const context = customerReplacementContext.parse(
        await okay(call("GET", path)),
      );
      const eligible = context.eligible[0]!;
      expect(eligible).toMatchObject({
        lineId: original.lineId,
        inspectedQuantity: ordered,
        availableQuantity: ordered,
        inspectionResult: "defective",
        inspectedAt: inspection.decidedAt,
      });
      expect(context).toMatchObject({ canApprove: true, canCombine: true });
      const proposal = (
        resolution: CustomerReplacementProposal["resolution"] = "replacement_only",
      ) => ({
        dispositionLineId: eligible.dispositionLineId,
        quantity: 1,
        reason: "Synthetic explicit replacement approval",
        resolution,
      });
      const correction = {
        kind: "quantity",
        taxTreatment: "original_tax",
        issueDate: today,
        reason: "Synthetic line correction",
        lines: [{ positionId: original.lineId, quantity: "1" }],
      };
      return { original, path, record, proposal, correction };
    }

    async function review(path: string, proposal: CustomerReplacementProposal) {
      const preview = customerReplacementPreview.parse(
        await okay(call("POST", path + "/preview", proposal)),
      );
      return {
        preview,
        input: {
          ...proposal,
          requestId: randomUUID(),
          approvalHash: preview.approvalHash,
          confirmed: true,
        },
      };
    }

    async function setRole(moduleId: "sales" | "finance", role: "none") {
      const userId = fixture.people.editor!.id;
      await authDb.projectMemberModuleRole.upsert({
        where: {
          projectId_userId_moduleId: {
            projectId: fixture.projectId,
            userId,
            moduleId,
          },
        },
        create: {
          workspaceId: fixture.workspaceId,
          projectId: fixture.projectId,
          userId,
          moduleId,
          role,
        },
        update: { role },
      });
    }

    async function restoreRole(moduleId: "sales" | "finance") {
      await authDb.projectMemberModuleRole.deleteMany({
        where: {
          projectId: fixture.projectId,
          userId: fixture.people.editor!.id,
          moduleId,
        },
      });
    }

    function linkCredit(
      tx: Parameters<typeof createInvoice>[0],
      scope: Parameters<typeof createInvoice>[1],
      counterpartyId: string,
      invoiceId: string,
    ) {
      return createInvoice(tx, scope, {
        kind: "credit_note",
        direction: "receivable",
        counterpartyId,
        issueDate: today,
        currency: "EUR",
        creditsInvoiceId: invoiceId,
        lines: [
          {
            description: "Synthetic manually linked credit",
            amount: "1.00",
            tax: "0.19",
            categoryId: fixture.categoryId,
            allocation: [],
          },
        ],
      });
    }

    it.each(["missing handover", "cancelled"] as const)(
      "rejects an inspected managed replacement origin with %s",
      async (state) => {
        const { original, path, proposal } = await inspected();
        const { input } = await review(path, proposal());
        await fixture.run((tx) =>
          tx.financeShipment.update({
            where: { id: original.shipment.id },
            data: {
              bookingId: null,
              bookingState: "managed_dispatched",
              handedOverAt: state === "cancelled" ? new Date() : null,
              ...(state === "cancelled" && {
                cancellationState: "cancelled",
                cancellation: { reason: "Synthetic cancellation before replacement" },
              }),
            },
          }),
        );

        await denied(
          call("POST", path + "/preview", proposal()),
          409,
          "RETURN_REPLACEMENT_INSPECTION_REQUIRED",
        );
        await denied(
          call("POST", path, input),
          409,
          "RETURN_REPLACEMENT_INSPECTION_REQUIRED",
        );
        const context = customerReplacementContext.parse(
          await okay(call("GET", path)),
        );
        expect(context.approvals).toEqual([]);
      },
    );

    it("books exactly one independent nonbillable obligation, visibly short, and preserves the original and exclusive financial resolution", async () => {
      const { original, record, path, proposal, correction } =
        await inspected();
      const invoiceId = original.invoice.invoiceId!;
      const issuedBefore = await fixture.run(async (tx) => ({
        order: await tx.financeSaleOrder.findUniqueOrThrow({
          where: { id: original.order.id },
        }),
        line: await tx.financeSaleLine.findUniqueOrThrow({
          where: { id: original.lineId },
        }),
        delivery: await tx.financeDelivery.findUniqueOrThrow({
          where: { id: original.delivery.id },
        }),
        invoice: await tx.financeIssuedInvoice.findUniqueOrThrow({
          where: { id: original.invoice.id },
        }),
        posting: await tx.financeInvoice.findUniqueOrThrow({
          where: { id: invoiceId },
        }),
        stock: await tx.financeStockItem.findUniqueOrThrow({
          where: { id: original.stock.id },
        }),
      }));
      await denied(
        call("POST", path + "/preview", { ...proposal(), quantity: 2 }),
        409,
        "RETURN_REPLACEMENT_QUANTITY_EXCEEDED",
      );
      await denied(call("POST", path + "/preview", proposal(), "viewer"), 403);
      await denied(
        call("GET", path, undefined, "owner", fixture.otherProjectId),
        404,
      );
      await setRole("sales", "none");
      try {
        expect(
          await okay(call("GET", path, undefined, "editor")),
        ).toMatchObject({
          canApprove: false,
          approvals: [],
        });
        await denied(
          call("POST", path + "/preview", proposal(), "editor"),
          404,
          "MODULE_NOT_AVAILABLE",
        );
      } finally {
        await restoreRole("sales");
      }

      const { input, preview } = await review(path, proposal());
      expect(preview).toMatchObject({
        originalOrderId: original.order.id,
        financialConflict: false,
      });
      await denied(
        call("POST", path, { ...input, approvalHash: "0".repeat(64) }),
        409,
        "RETURN_REPLACEMENT_APPROVAL_CONFLICT",
      );
      const candidates = [input, { ...input, requestId: randomUUID() }];
      const competing = await Promise.all(
        candidates.map((candidate) => call("POST", path, candidate)),
      );
      expect(competing.map(({ statusCode }) => statusCode).sort()).toEqual([
        200, 409,
      ]);
      const approval = customerReplacement.parse(
        competing.find(({ statusCode }) => statusCode === 200)!.json(),
      );
      const winningInput =
        candidates[
          competing.findIndex(({ statusCode }) => statusCode === 200)
        ]!;
      expect(approval).toMatchObject({
        originalOrderId: original.order.id,
        originalDeliveryId: original.delivery.id,
        originalOrderLineId: original.lineId,
        quantity: 1,
        resolution: "replacement_only",
        fulfillment: null,
      });
      expect(approval.replacementOrderId).not.toBe(original.order.id);
      expect(
        await okay(
          call("GET", `/sales/orders?q=${approval.replacementOrderId}`),
        ),
      ).toMatchObject({
        items: [{ id: approval.replacementOrderId, source: "replacement" }],
      });
      expect(await okay(call("POST", path, winningInput))).toEqual(approval);
      await denied(
        call("POST", path, { ...input, requestId: randomUUID() }),
        409,
        "RETURN_REPLACEMENT_QUANTITY_EXCEEDED",
      );

      const current = customerReplacementContext.parse(
        await okay(call("GET", path)),
      );
      expect(current.approvals).toHaveLength(1);
      expect(current.approvals[0]!.fulfillment).toMatchObject({
        orderedQuantity: 1,
        reservedQuantity: 0,
        deliveredQuantity: 0,
        openQuantity: 1,
        shortageQuantity: 1,
        deliveries: [],
      });
      expect((await okay(call("GET", record))).replacement).toEqual(current);

      await denied(
        call(
          "POST",
          `/sales/invoices/${original.invoice.id}/corrections/preview`,
          correction,
        ),
        409,
        "RETURN_REPLACEMENT_CORRECTION_CONFLICT",
      );
      await expect(
        fixture.run((tx, scope) =>
          linkCredit(
            tx,
            scope,
            issuedBefore.posting.counterpartyId!,
            invoiceId,
          ),
        ),
      ).rejects.toMatchObject({
        code: "RETURN_REPLACEMENT_CORRECTION_CONFLICT",
      });
      await expect(
        fixture.run((tx, scope) =>
          voidInvoice(tx, scope, invoiceId, {
            version: issuedBefore.posting.version,
            reason: "Synthetic manual void on protected source",
          }),
        ),
      ).rejects.toMatchObject({
        code: "RETURN_REPLACEMENT_CORRECTION_CONFLICT",
      });
      await fixture.run(async (tx) => {
        expect(
          await tx.financeSaleOrder.findUniqueOrThrow({
            where: { id: original.order.id },
          }),
        ).toEqual(issuedBefore.order);
        expect(
          await tx.financeSaleLine.findUniqueOrThrow({
            where: { id: original.lineId },
          }),
        ).toEqual(issuedBefore.line);
        expect(
          await tx.financeDelivery.findUniqueOrThrow({
            where: { id: original.delivery.id },
          }),
        ).toEqual(issuedBefore.delivery);
        expect(
          await tx.financeIssuedInvoice.findUniqueOrThrow({
            where: { id: original.invoice.id },
          }),
        ).toEqual(issuedBefore.invoice);
        expect(
          await tx.financeInvoice.findUniqueOrThrow({
            where: { id: invoiceId },
          }),
        ).toEqual(issuedBefore.posting);
        expect(
          await tx.financeStockItem.findUniqueOrThrow({
            where: { id: original.stock.id },
          }),
        ).toEqual(issuedBefore.stock);
      });

      const shipped = await fixture.run(async (tx, scope) => {
        await moveStock(tx, scope, original.stock.id, {
          externalKey: randomUUID(),
          kind: "receipt",
          delta: 1,
          reason: "Synthetic standard resupply for approved obligation",
        });
        const lines = [
          { lineId: approval.replacementOrderLineId, quantity: 1 },
        ];
        await sales.reserve(tx, scope, approval.replacementOrderId, {
          externalKey: randomUUID(),
          lines,
        });
        return sales.deliver(tx, scope, approval.replacementOrderId, {
          externalKey: randomUUID(),
          deliveredOn: today,
          lines,
        });
      });
      const fulfilled = customerReplacementContext.parse(
        await okay(call("GET", path)),
      );
      expect(fulfilled.approvals[0]!.fulfillment).toMatchObject({
        deliveredQuantity: 1,
        reservedQuantity: 0,
        openQuantity: 0,
        shortageQuantity: 0,
        deliveries: [{ id: shipped.id, reference: shipped.externalKey }],
      });
      expect(await okay(call("POST", path, winningInput))).toEqual(approval);
      await expect(
        fixture.run((tx, scope) =>
          sales.issueDelivery(tx, scope, shipped.id, {
            issuerReleaseId,
            issueDate: today,
            dueDate: today,
            confirmed: true,
          }),
        ),
      ).rejects.toMatchObject({ code: "SALES_REPLACEMENT_NOT_INVOICEABLE" });

      const paid = await fixture.run(async (tx, scope) => {
        await moveStock(tx, scope, original.stock.id, {
          externalKey: randomUUID(),
          kind: "receipt",
          delta: 1,
          reason: "Synthetic supply for a separate paid order",
        });
        const offer = await sales.createOffer(tx, scope, {
          ...fixture.offerInput,
          externalKey: randomUUID(),
          snapshot: {
            ...fixture.offerInput.snapshot,
            lines: [
              {
                ...fixture.offerInput.snapshot.lines[0]!,
                itemId: original.stock.id,
                quantity: 1,
                unitNet: "30.00",
              },
            ],
          },
        });
        await sales.acceptOffer(tx, scope, offer.id);
        const order = await sales.createOrder(tx, scope, offer.id);
        const lines = [{ lineId: order.lines[0]!.id, quantity: 1 }];
        await sales.reserve(tx, scope, order.id, {
          externalKey: randomUUID(),
          lines,
        });
        const delivery = await sales.deliver(tx, scope, order.id, {
          externalKey: randomUUID(),
          deliveredOn: today,
          lines,
        });
        const issued = await sales.issueDelivery(tx, scope, delivery.id, {
          issuerReleaseId,
          issueDate: today,
          dueDate: today,
          confirmed: true,
        });
        return { order, issued };
      });
      expect(paid.order.id).not.toBe(approval.replacementOrderId);
      expect(paid.order.noChargeReplacement).toBe(false);
      expect(paid.issued).toMatchObject({
        invoiceId: expect.any(String),
        snapshot: { total: "35.70" },
      });
    });

    it("requires a Finance-authorized explicit combined resolution after an attributed correction", async () => {
      const { original, path, proposal, correction } = await inspected(2);
      const licensed = await fixture.run((tx, scope) =>
        previewSalesInvoiceCorrection(
          tx,
          scope,
          original.invoice.id,
          correction,
        ),
      );
      await fixture.run((tx, scope) =>
        bookSalesInvoiceCorrection(tx, scope, original.invoice.id, {
          ...correction,
          approvalHash: licensed.approvalHash,
          requestId: randomUUID(),
          confirmed: true,
        }),
      );
      const isolated = await review(path, proposal());
      expect(isolated.preview.financialConflict).toBe(true);
      await denied(
        call("POST", path, isolated.input),
        409,
        "RETURN_REPLACEMENT_CORRECTION_CONFLICT",
      );
      const combined = proposal("replacement_and_correction");
      await setRole("finance", "none");
      try {
        expect(
          await okay(call("GET", path, undefined, "editor")),
        ).toMatchObject({
          canApprove: true,
          canCombine: false,
        });
        await denied(call("POST", path + "/preview", combined, "editor"), 403);
      } finally {
        await restoreRole("finance");
      }
      const accepted = await review(path, combined);
      expect(accepted.preview.financialConflict).toBe(true);
      expect(await okay(call("POST", path, accepted.input))).toMatchObject({
        resolution: "replacement_and_correction",
        quantity: 1,
      });
      const followup = await fixture.run((tx, scope) =>
        previewSalesInvoiceCorrection(
          tx,
          scope,
          original.invoice.id,
          correction,
        ),
      );
      await fixture.run((tx, scope) =>
        bookSalesInvoiceCorrection(tx, scope, original.invoice.id, {
          ...correction,
          approvalHash: followup.approvalHash,
          requestId: randomUUID(),
          confirmed: true,
        }),
      );
      await denied(
        call("POST", path + "/preview", proposal()),
        409,
        "RETURN_REPLACEMENT_RESOLUTION_CONFLICT",
      );
    });

    it("requires a combined decision when an existing generic linked credit has no exact position attribution", async () => {
      const { original, path, proposal } = await inspected();
      await fixture.run(async (tx, scope) => {
        const invoiceId = original.invoice.invoiceId!;
        const { counterpartyId } = await tx.financeInvoice.findUniqueOrThrow({
          where: { id: invoiceId },
        });
        await linkCredit(tx, scope, counterpartyId!, invoiceId);
      });
      const exclusive = await review(path, proposal());
      expect(exclusive.preview.financialConflict).toBe(true);
      await denied(
        call("POST", path, exclusive.input),
        409,
        "RETURN_REPLACEMENT_CORRECTION_CONFLICT",
      );
      const combined = await review(
        path,
        proposal("replacement_and_correction"),
      );
      expect(await okay(call("POST", path, combined.input))).toMatchObject({
        resolution: "replacement_and_correction",
      });
    });
  },
);
