import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import {
  bookConsolidatedDelivery,
  previewConsolidatedDelivery,
} from "../src/modules/sales/consolidated-delivery.ts";
import { readSalesDocumentOutput } from "../src/modules/sales/document-output.ts";
import { issueOrderConfirmation } from "../src/modules/sales/order-confirmations.ts";
import {
  acceptOffer,
  advanceOffer,
  createOffer,
  createOrder,
  deliver,
  issueDelivery,
  reserve,
} from "../src/modules/sales/service.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP08.36 native Sales document output",
  () => {
    let fixture: Awaited<ReturnType<typeof shippingFixture>>;
    beforeAll(async () => {
      vi.stubEnv("ORBIT_MODULES", "true");
      vi.stubEnv("ORBIT_FINANCE", "true");
      vi.stubEnv("ORBIT_SALES", "true");
      vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "internal");
      vi.stubEnv("EXECUTION_MODE", "test");
      vi.stubEnv("ENABLE_EXTERNAL_WRITES", "false");
      fixture = await shippingFixture();
      await authDb.project.update({
        where: { id: fixture.projectId },
        data: { language: "de", contentLanguages: ["de", "en"] },
      });
    });

    afterAll(async () => {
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

    it("keeps all four outputs stable after master-data changes and uses the original archives", async () => {
      const offer = await fixture.run((tx, s) =>
        createOffer(tx, s, {
          ...fixture.offerInput,
          lifecycle: "draft",
          snapshot: {
            ...fixture.offerInput.snapshot,
            contentLanguage: "de",
            recipient: {
              name: "Historischer Käufer",
              address: "Musterstraße 8\n12345 Berlin",
              country: "DE",
            },
            lines: fixture.offerInput.snapshot.lines.map((line) => ({
              ...line,
              id: randomUUID(),
              articleName: "Historisches Gerät",
              salesDescription: "Freigegebene Beschreibung",
            })),
          },
          deliverySelection: {
            deliveryTerms: "Frei Empfänger",
            dispatchInstructions: "Interne Packanweisung bleibt privat",
          },
        }),
      );
      await expect(
        fixture.run((tx, s) =>
          readSalesDocumentOutput(tx, s, "offer", offer.id),
        ),
      ).rejects.toMatchObject({ status: 409, code: "OFFER_NOT_RELEASED" });

      const { confirmation, delivery, invoice } = await fixture.run(
        async (tx, s) => {
          await advanceOffer(tx, s, offer.id, { confirmed: true }, "release");
          await acceptOffer(tx, s, offer.id, { confirmed: true });
          const order = await createOrder(tx, s, offer.id);
          const issuerReleaseId = randomUUID();
          await tx.financeIssuerRelease.create({
            data: {
              id: issuerReleaseId,
              workspaceId: s.workspaceId,
              projectId: s.projectId,
              snapshot: {
                legalName: "Historischer Aussteller",
                address: {
                  street: "Alte Allee 4",
                  postalCode: "12345",
                  city: "Berlin",
                  country: "DE",
                },
                bankAccounts: [],
              },
              profileVersion: 1,
              approvedBy: s.userId,
            },
          });
          const confirmation = await issueOrderConfirmation(tx, s, order.id, {
            expectedRevision: 1,
            issuerReleaseId,
            confirmed: true,
          });
          const lines = [{ lineId: order.lines[0]!.id, quantity: 1 }];
          await reserve(tx, s, order.id, {
            externalKey: "output-reservation",
            lines,
          });
          const delivery = await deliver(tx, s, order.id, {
            externalKey: "output-delivery",
            deliveredOn: "2026-12-10",
            lines,
          });
          const invoice = await issueDelivery(tx, s, delivery.id, {
            issuerReleaseId,
            issueDate: "2026-12-11",
            dueDate: "2026-12-30",
            confirmed: true,
          });
          return { confirmation, delivery, invoice };
        },
      );
      const inputs = [
        ["offer", offer.id],
        ["confirmation", confirmation.id],
        ["delivery", delivery.id],
        ["invoice", invoice.id],
      ] as const;
      const outputs = () =>
        fixture.run(async (tx, s) => {
          const values = [];
          for (const [kind, id] of inputs) {
            values.push(await readSalesDocumentOutput(tx, s, kind, id));
          }
          return values;
        });

      const [offerOutput, confirmationOutput, deliveryOutput, invoiceOutput] =
        await outputs();
      expect(offerOutput).toMatchObject({
        reference: offer.externalKey,
        revision: 1,
        recipient: "Historischer Käufer",
        language: "de",
        filename: offer.externalKey + "-v1.pdf",
      });
      expect(offerOutput!.bytes.toString("latin1")).toContain(
        "Freigegebene Beschreibung",
      );
      expect(offerOutput!.bytes.toString("latin1")).not.toContain(
        "Interne Packanweisung",
      );
      expect(deliveryOutput!.bytes.toString("latin1")).toContain(
        "Lieferschein " + delivery.externalKey,
      );
      expect(deliveryOutput!.bytes.toString("latin1")).toContain(
        "Menge: 1 piece",
      );
      expect(deliveryOutput!.bytes.toString("latin1")).not.toContain(
        "20.00 EUR",
      );
      expect(confirmationOutput!.sha256).toBe(confirmation.sha256);
      const archivedInvoice = await fixture.run((tx) =>
        tx.financeIssuedInvoice.findUniqueOrThrow({
          where: { id: invoice.id },
        }),
      );
      expect(invoiceOutput!.sha256).toBe(archivedInvoice.sha256);
      expect(invoiceOutput!.bytes).toEqual(Buffer.from(archivedInvoice.pdf));

      await authDb.project.update({
        where: { id: fixture.projectId },
        data: { language: "en" },
      });
      await fixture.run(async (tx) => {
        const company = await tx.crmCompany.update({
          where: { id: fixture.offerInput.companyId },
          data: { name: "Neuer Kundenstamm" },
        });
        await tx.financeCounterparty.update({
          where: { id: company.counterpartyId! },
          data: {
            name: "Neuer Kundenstamm",
            normalizedName: "neuer kundenstamm",
          },
        });
      });

      expect(await outputs()).toEqual([
        offerOutput,
        confirmationOutput,
        deliveryOutput,
        invoiceOutput,
      ]);
      await expect(
        fixture.run(
          (tx, s) => readSalesDocumentOutput(tx, s, "delivery", delivery.id),
          "owner",
          fixture.otherProjectId,
        ),
      ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
    });

    it("renders a consolidated delivery from both frozen order sources", async () => {
      const { result, orderReferences } = await fixture.run(async (tx, s) => {
        const orders = [];
        for (const [suffix, title] of [
          ["a", "First frozen position"],
          ["b", "Second frozen position"],
        ]) {
          const offer = await createOffer(tx, s, {
            ...fixture.offerInput,
            externalKey: "output-grouped-" + suffix,
            snapshot: {
              ...fixture.offerInput.snapshot,
              contentLanguage: "en",
              recipient: {
                ...fixture.offerInput.snapshot.recipient,
                address: "1 Test Street\n00000 Test City",
              },
              destination: { kind: "delivery", country: "DE" },
              lines: fixture.offerInput.snapshot.lines.map((line) => ({
                ...line,
                id: randomUUID(),
                articleName: title,
              })),
            },
          });
          await acceptOffer(tx, s, offer.id);
          orders.push(await createOrder(tx, s, offer.id));
        }
        const input = {
          deliveredOn: new Date().toISOString().slice(0, 10),
          sources: orders.map((order) => ({
            orderId: order.id,
            lines: [{ lineId: order.lines[0]!.id, quantity: 1 }],
          })),
        };
        const preview = await previewConsolidatedDelivery(tx, s, input);
        const booking = await bookConsolidatedDelivery(tx, s, {
          ...input,
          externalKey: randomUUID(),
          approvalHash: preview.approvalHash,
          confirmed: true,
        });
        return {
          result: await readSalesDocumentOutput(tx, s, "delivery", booking.id),
          orderReferences: orders.map(({ externalKey }) => externalKey),
        };
      });
      expect(result.revision).toBeNull();
      const pdf = result.bytes.toString("latin1");
      expect(pdf).toContain("First frozen position");
      expect(pdf).toContain("Second frozen position");
      for (const reference of orderReferences) {
        expect(pdf).toContain(reference);
      }
    });
  },
);
