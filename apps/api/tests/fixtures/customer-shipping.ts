import { randomUUID, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import {
  authDb,
  scoped,
  type DbTx,
} from "../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../packages/schemas/src/index.ts";
import { makeAuth } from "../../src/auth.ts";
import { applyFinanceTemplate } from "../../src/modules/finance/setup.ts";
import * as sales from "../../src/modules/finance/sales/service.ts";
import type {
  ShippingCarrier,
  CarrierBooking,
  CarrierVoidRequest,
  CarrierVoidResult,
} from "../../src/modules/finance/shipping/carrier.ts";
import type { ShipmentInput } from "../../../../packages/schemas/src/customer-shipping.ts";

/** One printable page, clearly marked as a simulation; no usable carrier barcode. */
function fixtureLabelPdf(trackingNumber: string) {
  const stream = `BT /F1 14 Tf 24 250 Td (TEST LABEL - NOT FOR SHIPPING) Tj 0 -30 Td (${trackingNumber}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 340 300] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((o) => String(o).padStart(10, "0") + " 00000 n \n")
    .join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}

/** A durable synthetic provider ledger, deliberately outside Orbit transactions. */
export class FixtureCarrier implements ShippingCarrier {
  id = "fixture-carrier";
  idempotentBooking = true as const;
  loseNextResponse = false;
  unknownLookup = false;
  loseNextVoidResponse = false;
  unknownVoidLookup = false;
  constructor(readonly ledger: string) {
    if (!existsSync(ledger))
      writeFileSync(ledger, JSON.stringify({ attempts: 0, records: {} }), {
        mode: 0o600,
      });
  }
  data(): {
    attempts: number;
    records: Record<string, Omit<CarrierBooking, "labelPdf"> & { pdf: string }>;
    voids?: Record<string, CarrierVoidRequest>;
  } {
    return JSON.parse(readFileSync(this.ledger, "utf8"));
  }
  private booking(
    row: ReturnType<FixtureCarrier["data"]>["records"][string],
  ): CarrierBooking {
    const { pdf, ...result } = row;
    return { ...result, labelPdf: Buffer.from(pdf, "base64") };
  }
  async lookup(reference: string) {
    if (this.unknownLookup) return { status: "unknown" as const };
    const row = this.data().records[reference];
    return row
      ? { status: "found" as const, booking: this.booking(row) }
      : { status: "absent" as const };
  }
  async book(
    reference: string,
    _input: Pick<ShipmentInput, "service" | "parcel">,
  ) {
    const d = this.data();
    d.attempts++;
    d.records[reference] ??= {
      reference,
      bookingId: randomUUID(),
      trackingNumber: `TEST-${Object.keys(d.records).length + 1}`,
      costMinor: 499,
      currency: "EUR",
      pdf: fixtureLabelPdf(
        `TEST-${Object.keys(d.records).length + 1}`,
      ).toString("base64"),
    };
    writeFileSync(this.ledger, JSON.stringify(d), { mode: 0o600 });
    if (this.loseNextResponse) {
      this.loseNextResponse = false;
      throw new Error("Synthetic response lost after booking");
    }
    return this.booking(d.records[reference]!);
  }
  async void(request: CarrierVoidRequest): Promise<CarrierVoidResult> {
    const ledger = this.data();
    const booking = ledger.records[request.providerReference];
    if (booking?.bookingId !== request.bookingId) return { status: "unknown" };
    const voids = (ledger.voids ??= {});
    const previous = voids[request.bookingId];
    if (previous) {
      return {
        status:
          previous.requestId === request.requestId ? "confirmed" : "unknown",
      };
    }
    voids[request.bookingId] = request;
    writeFileSync(this.ledger, JSON.stringify(ledger), { mode: 0o600 });
    if (this.loseNextVoidResponse) {
      this.loseNextVoidResponse = false;
      throw new Error("Synthetic response lost after void");
    }
    return { status: "confirmed" };
  }

  async lookupVoid(request: CarrierVoidRequest): Promise<CarrierVoidResult> {
    if (this.unknownVoidLookup) return { status: "unknown" };
    const { records, voids } = this.data();
    if (records[request.providerReference]?.bookingId !== request.bookingId)
      return { status: "unknown" };
    const previous = voids?.[request.bookingId];
    if (!previous) return { status: "absent" };
    return {
      status:
        previous.requestId === request.requestId ? "confirmed" : "unknown",
    };
  }

  async track(id: string) {
    if (this.data().voids?.[id]) return [];
    const t = "2026-11-29T12:00:00.000Z";
    return [
      { externalKey: "transit-1", state: "in_transit" as const, occurredAt: t },
      {
        externalKey: "delivery-1",
        state: "delivered" as const,
        occurredAt: "2026-11-29T13:00:00.000Z",
      },
      {
        externalKey: "delivery-1",
        state: "delivered" as const,
        occurredAt: "2026-11-29T13:00:00.000Z",
      },
      {
        externalKey: "late-transit",
        state: "in_transit" as const,
        occurredAt: t,
      },
      {
        externalKey: "delivery-equivalent",
        state: "delivered" as const,
        occurredAt: "2026-11-29T13:00:00.000Z",
      },
    ];
  }
}
export async function shippingFixture() {
  const people: Record<
    string,
    { id: string; email: string; password: string }
  > = {};
  for (const name of [
    "owner",
    "editor",
    "viewer",
    "customerA",
    "customerB",
    "outsider",
  ]) {
    const email = `${randomUUID()}@example.invalid`,
      password = randomBytes(24).toString("base64url");
    const result = await makeAuth().api.signUpEmail({
      body: { email, password, name: `Synthetic ${name}` },
    });
    people[name] = { id: result.user.id, email, password };
  }
  const workspaceId = (
    await authDb.workspace.create({
      data: {
        name: "EOP37 synthetic",
        members: {
          create: ["owner", "editor", "viewer"].map((name) => ({
            userId: people[name]!.id,
            role: name === "owner" ? "owner" : "viewer",
          })),
        },
      },
    })
  ).id;
  const projectId = (
    await authDb.project.create({
      data: { workspaceId, name: "Customer shipping pilot" },
    })
  ).id;
  const otherProjectId = (
    await authDb.project.create({
      data: { workspaceId, name: "Other project" },
    })
  ).id;
  for (const name of ["editor", "viewer"])
    await authDb.projectMember.create({
      data: { workspaceId, projectId, userId: people[name]!.id, role: name },
    });
  const scope = (who = "owner", project = projectId): Scope => ({
    workspaceId,
    projectId: project,
    userId: people[who]!.id,
    role: who === "owner" ? "owner" : who === "editor" ? "editor" : "viewer",
  });
  const run = <T>(
    fn: (tx: DbTx, s: Scope) => Promise<T>,
    who = "owner",
    project = projectId,
  ) => scoped(workspaceId, project, (tx) => fn(tx, scope(who, project)));
  const companies: Record<string, { id: string; contactId: string }> = {};
  let categoryId = "",
    itemId = "";
  for (const project of [projectId, otherProjectId])
    await run(
      async (tx, s) => {
        await tx.projectModule.create({
          data: {
            workspaceId,
            projectId: project,
            moduleId: "finance",
            enabled: true,
            moduleVersion: "1.0.0",
            settings: { baseCurrency: "EUR" },
          },
        });
        await applyFinanceTemplate(tx, s);
        if (project !== projectId) return;
        categoryId = (
          await tx.financeCategory.findFirstOrThrow({
            where: { projectId, kind: "income" },
          })
        ).id;
        for (const name of ["customerA", "customerB"]) {
          const counterpartyId = (
            await tx.financeCounterparty.create({
              data: {
                ...sales.ids(s),
                name: `Synthetic ${name}`,
                normalizedName: `synthetic ${name}`,
              },
            })
          ).id;
          const company = await tx.crmCompany.create({
            data: {
              ...sales.ids(s),
              name: `Synthetic company ${name}`,
              externalKey: name,
              counterpartyId,
            },
          });
          const contact = await tx.crmContact.create({
            data: {
              ...sales.ids(s),
              companyId: company.id,
              name: `Synthetic contact ${name}`,
              email: people[name]!.email,
            },
          });
          companies[name] = { id: company.id, contactId: contact.id };
        }
        const item = await sales.createStockItem(tx, s, {
          sku: "EOP37-DEVICE",
          variant: "Synthetic device",
          unit: "piece",
          location: "Test warehouse",
        });
        itemId = item.id;
        await sales.moveStock(tx, s, item.id, {
          externalKey: "receipt",
          kind: "receipt",
          delta: 5,
          reason: "Synthetic receipt",
        });
      },
      "owner",
      project,
    );
  const snapshot = {
    businessType: "B2B" as const,
    currency: "EUR",
    recipient: {
      name: "Synthetic company A",
      address: "1 Test Street",
      country: "DE",
    },
    lines: [
      {
        itemId,
        quantity: 2,
        unitNet: "20.00",
        taxBasisPoints: 1900,
        categoryId,
        description: "Synthetic device",
      },
    ],
  };
  const offerInput = {
    companyId: companies.customerA!.id,
    externalKey: "synthetic-shop-order-37",
    revision: 1,
    snapshot,
  };
  // Test-only ingress: #28 is deferred. Exercise #22 without adding a shop API.
  const replayShopMessage = () =>
    run(async (tx, s) => {
      const offer = await sales.createOffer(tx, s, offerInput);
      await sales.acceptOffer(tx, s, offer.id);
      const order = await sales.createOrder(tx, s, offer.id);
      await sales.reserve(tx, s, order.id, {
        externalKey: "synthetic-shop-reservation-37",
        lines: [{ lineId: order.lines[0]!.id, quantity: 2 }],
      });
      return order;
    });
  const address = {
    name: "Synthetic sender",
    street: "1 Test Street",
    postalCode: "00000",
    city: "Test City",
    country: "DE",
  };
  const parcel = {
    sender: address,
    recipient: { ...address, name: "Synthetic recipient" },
    weightGrams: 500,
    lengthMm: 200,
    widthMm: 100,
    heightMm: 50,
  };
  return {
    workspaceId,
    projectId,
    otherProjectId,
    people,
    scope,
    run,
    companies,
    categoryId,
    itemId,
    offerInput,
    replayShopMessage,
    parcel,
  };
}
