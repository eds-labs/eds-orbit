import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import { salesImmediateSaleView } from "../../../packages/schemas/src/sales-immediate-sale.ts";
import { salesInvoiceDraftView } from "../../../packages/schemas/src/sales-invoice-draft.ts";
import {
  salesInvoiceIssuePreview,
  salesInvoiceIssueReceipt,
} from "../../../packages/schemas/src/sales-invoice-issue.ts";
import { salesOrderDraftView } from "../../../packages/schemas/src/sales-order-draft.ts";
import { moveStock } from "../src/modules/inventory/contract.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

const soldOn = new Date().toISOString().slice(0, 10);
const actorNames = ["owner", "viewer"] as const;
type Actor = (typeof actorNames)[number];

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.21a immediate sale through the shared order and invoice workflow",
  () => {
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    let app: Awaited<ReturnType<typeof buildServer>>;
    let customerId: string;
    let issuerId: string;
    const cookies = new Map<Actor, string>();

    beforeAll(async () => {
      for (const [key, value] of Object.entries({
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        ORBIT_FINANCE: "true",
        ORBIT_CRM: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_SALES: "true",
        ORBIT_ENTITLEMENT_MODE: "internal",
      }))
        vi.stubEnv(key, value);
      app = await buildServer();
      fixture = await shippingFixture();
      await fixture.run(async (tx, s) => {
        const scope = { workspaceId: s.workspaceId, projectId: s.projectId };
        const company = await tx.crmCompany.findUniqueOrThrow({
          where: { id: fixture.companies.customerA!.id },
        });
        const partnerId = company.counterpartyId!;
        const customer = await tx.salesCustomerProfile.upsert({
          where: {
            projectId_partnerId: {
              projectId: s.projectId,
              partnerId,
            },
          },
          create: {
            ...scope,
            id: randomUUID(),
            partnerId,
            number: 921,
          },
          update: {},
        });
        customerId = customer.id;
        issuerId = (
          await tx.financeIssuerRelease.create({
            data: {
              ...scope,
              id: randomUUID(),
              profileVersion: 1,
              approvedBy: s.userId,
              snapshot: {
                legalName: "Synthetic front-desk issuer",
                address: {
                  street: "1 Synthetic Street",
                  city: "Berlin",
                  postalCode: "10115",
                  country: "DE",
                },
              },
            },
          })
        ).id;
      });
      for (const [index, actor] of actorNames.entries()) {
        const { email, password } = fixture.people[actor]!;
        const response = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          remoteAddress: `198.18.96.${151 + index}`,
          headers: { origin: process.env.APP_ORIGIN! },
          payload: { email, password },
        });
        expect(response.statusCode, response.body).toBe(200);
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
      method: "GET" | "POST" | "PATCH",
      path: string,
      data?: object,
      actor: Actor = "owner",
      projectId = fixture.projectId,
    ) {
      return app.inject({
        method,
        url: `/api/projects/${projectId}/finance/sales${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies.get(actor)!,
        },
        payload: data,
      });
    }

    async function okay(response: ReturnType<typeof call>) {
      const result = await response;
      expect(result.statusCode, result.body).toBe(200);
      return result.json();
    }

    function line(
      description: string,
      quantity: number | string,
      unit: string,
      itemId?: string,
    ) {
      return {
        id: randomUUID(),
        description,
        quantity,
        unit,
        unitNet: "30.00",
        taxBasisPoints: 1900,
        ...(itemId && { itemId }),
      };
    }

    async function create(lines: ReturnType<typeof line>[]) {
      return salesOrderDraftView.parse(
        await okay(
          call("POST", "/order-drafts", {
            id: randomUUID(),
            customerId,
            currency: "EUR",
            immediateSale: true,
            address: {
              street: "21 Sale Lane",
              postalCode: "10115",
              city: "Berlin",
              countryCode: "DE",
            },
            lines,
          }),
        ),
      );
    }

    const orderPath = (orderId: string) => `/orders/${orderId}/immediate-sale`;
    const booking = (expectedVersion: number) => ({
      expectedVersion,
      soldOn,
      confirmed: true,
      requestId: randomUUID(),
    });
    async function invoice(id: string) {
      const path = `/invoice-drafts/${id}`;
      const draft = salesInvoiceDraftView.parse(await okay(call("GET", path)));
      const input = {
        expectedVersion: draft.version,
        issuerReleaseId: issuerId,
        issueDate: soldOn,
        dueDate: soldOn,
      };
      const preview = salesInvoiceIssuePreview.parse(
        await okay(call("POST", path + "/issue-preview", input)),
      );
      const approval = {
        ...input,
        confirmed: true,
        requestId: randomUUID(),
        approvalHash: preview.approvalHash,
      };
      const first = salesInvoiceIssueReceipt.parse(
        await okay(call("POST", path + "/issue", approval)),
      );
      expect(await okay(call("POST", path + "/issue", approval))).toEqual(
        first,
      );
      return { draft, first, preview };
    }

    const stock = () =>
      fixture.run((tx) =>
        tx.financeStockItem.findUniqueOrThrow({
          where: { id: fixture.itemId },
        }),
      );

    it("books stock and proof exactly once, resumes invoicing, and retains each source on one invoice", async () => {
      const initial = await stock();
      const saved = await create([
        line("Tracked pickup items", 2, "piece", fixture.itemId),
        line("Consultation", "1.5", "hour"),
      ]);
      expect(saved.immediateSale).toBe(true);
      expect(saved.draftReference).toMatch(/^ENT-[0-9]{4}-[0-9]{6,}$/u);
      const recordPath = `/records/order/${saved.id}`;
      expect(await okay(call("GET", recordPath))).toMatchObject({
        state: "draft",
        reference: saved.reference,
        draftReference: saved.draftReference,
      });
      const path = orderPath(saved.id);
      expect(await okay(call("GET", path))).toMatchObject({
        orderId: saved.id,
        status: "draft",
      });
      expect((await call("GET", path, undefined, "viewer")).statusCode).toBe(
        403,
      );
      expect(
        (await call("GET", `/orders/${saved.id}/release-preview`)).statusCode,
      ).toBe(409);
      expect(
        (await call("GET", path, undefined, "owner", fixture.otherProjectId))
          .statusCode,
      ).toBe(404);
      const approved = booking(saved.version);
      const [a, b] = await Promise.all([
        call("POST", path, approved),
        call("POST", path, approved),
      ]);
      const sale = salesImmediateSaleView.parse(await okay(Promise.resolve(a)));
      expect(await okay(Promise.resolve(b))).toEqual(sale);
      expect(await okay(call("GET", path))).toEqual(sale);
      expect(sale.status).toBe("invoicing");
      const bookedOrder = await okay(call("GET", recordPath));
      expect(bookedOrder.reference).toBe(`ORD-${saved.id.toUpperCase()}`);
      expect(bookedOrder).not.toHaveProperty("draftReference");
      expect(sale.deliveryId).toBeTruthy();
      expect((await stock()).onHand).toBe(initial.onHand - 2);
      expect((await stock()).reserved).toBe(initial.reserved);
      expect(
        (await call("POST", path, { ...approved, soldOn: "2020-01-01" }))
          .statusCode,
      ).toBe(409);

      const draftPath = `/invoice-drafts/${sale.invoiceDraftId}`;
      const unavailableIssuer = await call(
        "POST",
        draftPath + "/issue-preview",
        {
          expectedVersion: 1,
          issuerReleaseId: randomUUID(),
          issueDate: soldOn,
          dueDate: soldOn,
        },
      );
      expect(unavailableIssuer.statusCode).toBe(409);
      expect(await okay(call("GET", path))).toEqual(sale);
      expect((await stock()).onHand).toBe(initial.onHand - 2);
      expect(
        (await call("POST", draftPath + "/discard", { expectedVersion: 1 }))
          .statusCode,
      ).toBe(409);
      const { draft, first, preview } = await invoice(sale.invoiceDraftId!);
      expect(draft.immediateSale).toMatchObject({
        id: sale.saleId,
        orderId: saved.id,
        soldOn,
      });
      expect(preview.totals).toEqual({
        net: "105.00",
        tax: "19.95",
        gross: "124.95",
      });
      expect(draft.lines).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ quantity: 2, deliveryId: sale.deliveryId }),
          expect.objectContaining({
            quantity: "1.5",
            serviceProofId: expect.any(String),
          }),
        ]),
      );
      const issued = await okay(call("GET", path));
      expect(issued).toMatchObject({
        status: "issued",
        issuedInvoiceId: first.id,
      });
      expect(await okay(call("POST", path, approved))).toEqual(issued);
      expect((await stock()).onHand).toBe(initial.onHand - 2);
      const pdf = await call("GET", `/invoices/${first.id}/pdf`);
      expect(pdf.statusCode, pdf.body).toBe(200);
      expect(createHash("sha256").update(pdf.rawPayload).digest("hex")).toBe(
        first.sha256,
      );
      const record = await okay(call("GET", `/records/invoice/${first.id}`));
      expect(record.invoiceAllocations).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            orderId: saved.id,
            orderRevision: expect.any(Number),
            deliveryId: sale.deliveryId,
            quantity: 2,
          }),
          expect.objectContaining({
            orderId: saved.id,
            orderRevision: expect.any(Number),
            deliveryId: null,
            serviceProofId: expect.any(String),
            quantity: "1.5",
          }),
        ]),
      );
      expect(
        (
          await call(
            "GET",
            `/deliveries/${sale.deliveryId}/invoice-draft-context`,
          )
        ).statusCode,
      ).toBe(409);
      await fixture.run(async (tx) => {
        expect(
          await tx.salesImmediateSale.count({ where: { orderId: saved.id } }),
        ).toBe(1);
        expect(
          await tx.financeDelivery.count({ where: { orderId: saved.id } }),
        ).toBe(1);
        expect(
          await tx.salesServiceProof.count({ where: { orderId: saved.id } }),
        ).toBe(1);
        expect(
          await tx.salesInvoiceAllocation.count({
            where: { invoiceId: first.id },
          }),
        ).toBe(2);
      });
    });

    it("rolls back unavailable tracked stock and resumes the same draft after replenishment", async () => {
      const initial = await stock();
      const saved = await create([
        line(
          "Tracked good above current availability",
          initial.onHand + 1,
          "piece",
          fixture.itemId,
        ),
      ]);
      const approved = booking(saved.version);
      const path = orderPath(saved.id);
      const failure = await call("POST", path, approved);
      expect([409, 422]).toContain(failure.statusCode);
      expect(await okay(call("GET", path))).toMatchObject({ status: "draft" });
      expect((await stock()).onHand).toBe(initial.onHand);
      await fixture.run(async (tx) => {
        expect(
          await tx.financeDelivery.count({ where: { orderId: saved.id } }),
        ).toBe(0);
        expect(
          await tx.financeSaleLine.count({ where: { orderId: saved.id } }),
        ).toBe(0);
        expect(
          await tx.salesImmediateSale.count({ where: { orderId: saved.id } }),
        ).toBe(0);
      });
      vi.stubEnv("ORBIT_INVENTORY", "false");
      try {
        expect(
          (await call("POST", path, approved)).statusCode,
        ).toBeGreaterThanOrEqual(400);
        expect(await okay(call("GET", path))).toMatchObject({
          status: "draft",
        });
      } finally {
        vi.stubEnv("ORBIT_INVENTORY", "true");
      }
      await fixture.run((tx, s) =>
        moveStock(tx, s, fixture.itemId, {
          externalKey: randomUUID(),
          kind: "receipt",
          delta: 4,
          reason: "Synthetic arrival for the retained direct sale",
        }),
      );
      const booked = salesImmediateSaleView.parse(
        await okay(call("POST", path, approved)),
      );
      expect(booked.status).toBe("invoicing");
      expect((await stock()).onHand).toBe(3);
      await invoice(booked.invoiceDraftId!);
    });

    it.each([
      { scenario: "service alone", hasBrochure: false, gross: "53.55" },
      {
        scenario: "service and stock-free goods together",
        hasBrochure: true,
        gross: "89.25",
      },
    ])(
      "issues $scenario while Inventory and Finance are disabled",
      async ({ hasBrochure, gross }) => {
        vi.stubEnv("ORBIT_INVENTORY", "false");
        vi.stubEnv("ORBIT_FINANCE", "false");
        try {
          const movementsBefore = await fixture.run((tx) =>
            tx.financeStockMovement.count(),
          );
          const lines = [line("Local service", "1.5", "hour")];
          if (hasBrochure) lines.push(line("Stock-free brochure", 1, "piece"));
          const saved = await create(lines);
          const path = orderPath(saved.id);
          const approved = booking(saved.version);
          const sale = salesImmediateSaleView.parse(
            await okay(call("POST", path, approved)),
          );
          expect(sale.deliveryId).toBeUndefined();
          expect(sale.status).toBe("invoicing");
          const { draft, first } = await invoice(sale.invoiceDraftId!);
          expect(
            draft.lines.every(
              ({ serviceProofId, deliveryId }) => serviceProofId && !deliveryId,
            ),
          ).toBe(true);
          expect(draft.lines).toEqual(
            expect.arrayContaining([
              expect.objectContaining({ quantity: "1.5" }),
            ]),
          );
          expect(draft.totals.gross).toBe(gross);
          expect(await okay(call("POST", path, approved))).toMatchObject({
            status: "issued",
            issuedInvoiceId: first.id,
          });
          await fixture.run(async (tx) => {
            expect(
              await tx.financeDelivery.count({ where: { orderId: saved.id } }),
            ).toBe(0);
            expect(
              await tx.salesServiceProof.count({
                where: { orderId: saved.id },
              }),
            ).toBe(lines.length);
            expect(await tx.financeStockMovement.count()).toBe(movementsBefore);
            expect(
              await tx.financeDocumentHandoff.count({
                where: { sourceDocumentId: first.id },
              }),
            ).toBe(0);
          });
        } finally {
          vi.stubEnv("ORBIT_INVENTORY", "true");
          vi.stubEnv("ORBIT_FINANCE", "true");
        }
      },
    );
  },
);
