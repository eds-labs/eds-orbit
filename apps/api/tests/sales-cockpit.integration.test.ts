import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
import { salesCockpitView } from "../../../packages/schemas/src/sales-cockpit.ts";
import { emptyCompanyProfile } from "../../../packages/schemas/src/project-company-data.ts";
import { saveCompanyData } from "../src/platform/management/company-data.ts";
import { recordPayment } from "../src/modules/finance/payments.ts";
import {
  createStockItem,
  moveStock,
} from "../src/modules/inventory/contract.ts";
import {
  bookBacklogAllocation,
  previewBacklogAllocation,
} from "../src/modules/sales/backlog-allocation.ts";
import { readSalesCockpit } from "../src/modules/sales/cockpit.ts";
import { createInvoiceDraft } from "../src/modules/sales/invoice-drafts.ts";
import {
  issueInvoiceDraft,
  previewInvoiceIssue,
} from "../src/modules/sales/invoice-issuance.ts";
import {
  acceptOffer,
  advanceOffer,
  createOffer,
  createOrder,
  deliver,
  handoffIssuedInvoice,
  releaseIssuer,
  reserve,
} from "../src/modules/sales/service.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)("AP08.31 Sales cockpit", () => {
  let fixture: Awaited<ReturnType<typeof shippingFixture>>;

  beforeAll(async () => {
    for (const [key, value] of Object.entries({
      ORBIT_MODULES: "true",
      ORBIT_MODULE_ROLES: "true",
      ORBIT_FINANCE: "true",
      ORBIT_INVENTORY: "true",
      ORBIT_SALES: "true",
      ORBIT_ENTITLEMENT_MODE: "internal",
      EXECUTION_MODE: "test",
      ENABLE_EXTERNAL_WRITES: "false",
    }))
      vi.stubEnv(key, value);
    fixture = await shippingFixture();
  });

  afterAll(async () => {
    if (fixture) {
      await authDb.workspace.deleteMany({ where: { id: fixture.workspaceId } });
      await authDb.user.deleteMany({
        where: {
          id: { in: Object.values(fixture.people).map(({ id }) => id) },
        },
      });
    }
    vi.unstubAllEnvs();
  });

  const day = () => new Date().toISOString().slice(0, 10);

  async function cockpit(query: object, actor = "owner", project?: string) {
    return salesCockpitView.parse(
      await fixture.run(
        (tx, s) => readSalesCockpit(tx, s, query),
        actor,
        project,
      ),
    );
  }

  it("counts the current offer and follows its actual active Sales customer assignment", async () => {
    const reference = `Cockpit offer ${randomUUID()}`;
    const { older, current } = await fixture.run(async (tx, s) => {
      const companyId = fixture.companies.customerA!.id;
      const { counterpartyId } = await tx.crmCompany.findFirstOrThrow({
        where: { id: companyId, projectId: s.projectId },
        select: { counterpartyId: true },
      });
      await tx.salesCustomerProfile.create({
        data: {
          id: randomUUID(),
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          partnerId: counterpartyId,
          number: 31,
          assignedEmployeeUserId: fixture.people.editor!.id,
        },
      });
      const base = {
        ...fixture.offerInput,
        externalKey: reference,
        lifecycle: "draft",
      };
      const older = await createOffer(tx, s, base);
      await advanceOffer(tx, s, older.id, { confirmed: true }, "release");
      const current = await createOffer(tx, s, {
        ...base,
        previousOfferId: older.id,
        revision: 2,
        validThrough: day(),
      });
      return { older, current };
    });
    expect((await cockpit({ q: reference })).total).toBe(0);
    await fixture.run((tx, s) =>
      advanceOffer(tx, s, current.id, { confirmed: true }, "release"),
    );
    const match = await cockpit({
      q: reference,
      kind: "offer_follow_up",
      pageSize: 1,
    });
    expect(match).toMatchObject({
      total: 1,
      counts: { offer_follow_up: 1 },
      items: [
        {
          id: `offer_follow_up:${current.id}`,
          cause: "offer_waiting",
          reference,
          owner: { team: "sales", person: "Synthetic editor" },
          dueOn: day(),
          action: { kind: "offer", id: current.id },
        },
      ],
    });
    expect(JSON.stringify(match)).not.toContain(older.id);
    expect(
      await cockpit({ q: reference }, "owner", fixture.otherProjectId),
    ).toMatchObject({ items: [], total: 0 });
    await fixture.run((tx, s) =>
      acceptOffer(tx, s, current.id, { confirmed: true }),
    );
    expect(await cockpit({ q: reference })).toMatchObject({
      items: [],
      total: 0,
      counts: { offer_follow_up: 0 },
    });
  });

  it("shows distinct tasks on the same order and follows actual stock arrival and allocation", async () => {
    const customerName = `Cockpit stock customer ${randomUUID()}`;
    const { order, article } = await fixture.run(async (tx, s) => {
      const inputs = await Promise.all(
        ["Ready", "Later"].map((variant) =>
          createStockItem(tx, s, {
            sku: randomUUID(),
            variant: `Cockpit ${variant}`,
            unit: "piece",
            location: "AP08.31",
          }),
        ),
      );
      const base = fixture.offerInput;
      const offer = await createOffer(tx, s, {
        ...base,
        externalKey: randomUUID(),
        snapshot: {
          ...base.snapshot,
          recipient: { ...base.snapshot.recipient, name: customerName },
          lines: inputs.map(({ id }, index) => ({
            ...base.snapshot.lines[0]!,
            itemId: id,
            quantity: 3,
            description: index === 0 ? "Arriving parts" : "Missing parts",
          })),
        },
      });
      await acceptOffer(tx, s, offer.id);
      return {
        order: await createOrder(tx, s, offer.id),
        article: inputs[0]!.id,
      };
    });
    const query = { q: order.externalKey };
    expect(await cockpit(query)).toMatchObject({
      total: 2,
      counts: { order_clarification: 2, delivery_available: 0 },
      items: expect.arrayContaining(
        order.lines.map(({ id: lineId }) =>
          expect.objectContaining({
            customerName,
            action: { kind: "order", id: order.id, lineId },
          }),
        ),
      ),
    });
    await fixture.run((tx, s) =>
      moveStock(tx, s, article, {
        externalKey: randomUUID(),
        kind: "receipt",
        delta: 3,
        reason: "Synthetic warehouse receipt",
      }),
    );
    const first = await cockpit({
      ...query,
      kind: "delivery_available",
      pageSize: 1,
    });
    const lineId = order.lines[0]!.id;
    expect(first).toMatchObject({
      total: 1,
      counts: { delivery_available: 1, order_clarification: 1 },
      items: [
        {
          cause: "stock_available",
          customerName,
          quantity: { value: 3, unit: "piece" },
          action: { kind: "allocate", id: order.id, lineId },
        },
      ],
    });
    expect(
      await cockpit({
        ...query,
        kind: "delivery_available",
        pageSize: 1,
        page: 2,
      }),
    ).toMatchObject({ items: [], total: 1, counts: first.counts, page: 2 });
    const customerQuery = { q: customerName.toLowerCase() };
    expect(
      await cockpit({ ...customerQuery, team: "warehouse", pageSize: 1 }),
    ).toMatchObject({
      total: 1,
      counts: { delivery_available: 1, order_clarification: 0 },
      items: first.items,
    });
    expect(
      await cockpit({
        ...customerQuery,
        team: "sales",
        kind: "delivery_available",
      }),
    ).toMatchObject({
      total: 0,
      counts: { delivery_available: 0, order_clarification: 1 },
      items: [],
    });
    expect(
      await cockpit(customerQuery, "owner", fixture.otherProjectId),
    ).toMatchObject({ items: [], total: 0 });
    const lines = [{ orderId: order.id, lineId }];
    const { approvalHash } = await fixture.run((tx, s) =>
      previewBacklogAllocation(tx, s, { lines }),
    );
    await fixture.run((tx, s) =>
      bookBacklogAllocation(tx, s, {
        lines,
        approvalHash,
        externalKey: randomUUID(),
      }),
    );
    expect(await cockpit(query)).toMatchObject({
      total: 1,
      counts: { delivery_available: 0, order_clarification: 1 },
      items: [
        {
          cause: "stock_shortage",
          customerName,
          action: { kind: "order", id: order.id, lineId: order.lines[1]!.id },
        },
      ],
    });
  });

  it("reconciles an invoiceable delivery and projects only authorized real Finance balances", async () => {
    const { draft, delivery, pending } = await fixture.run(async (tx, s) => {
      const offer = await createOffer(tx, s, {
        ...fixture.offerInput,
        externalKey: randomUUID(),
      });
      await acceptOffer(tx, s, offer.id);
      const order = await createOrder(tx, s, offer.id);
      const lineId = order.lines[0]!.id;
      const lines = [{ lineId, quantity: 2 }];
      await reserve(tx, s, order.id, { externalKey: randomUUID(), lines });
      const book = () =>
        deliver(tx, s, order.id, {
          externalKey: randomUUID(),
          deliveredOn: day(),
          lines: [{ lineId, quantity: 1 }],
        });
      const delivery = await book();
      const pending = await book();
      const draft = await createInvoiceDraft(tx, s, {
        deliveryId: delivery.id,
        requestId: randomUUID(),
        currency: "EUR",
        lines: [{ lineId, quantity: 1 }],
      });
      return { draft, delivery, pending };
    });
    const draftTask = {
      cause: "delivery_unbilled",
      action: { kind: "invoice_draft", id: delivery.id },
    };
    expect(
      await cockpit({ q: delivery.externalKey, kind: "billing_open" }),
    ).toMatchObject({ total: 1, items: [draftTask] });

    const issued = await fixture.run(async (tx, s) => {
      await saveCompanyData(tx, s, {
        version: 0,
        profile: {
          ...emptyCompanyProfile,
          legalName: "Synthetic AP08.31 issuer",
          address: {
            ...emptyCompanyProfile.address,
            street: "1 Test Street",
            city: "Test",
            country: "DE",
          },
        },
      });
      const issuer = await releaseIssuer(tx, s, {
        profileVersion: 1,
        confirmed: true,
        fields: ["legalName", "address"],
      });
      const fields = {
        issuerReleaseId: issuer.id,
        expectedVersion: draft.version,
        issueDate: day(),
        dueDate: day(),
      };
      const { approvalHash } = await previewInvoiceIssue(
        tx,
        s,
        draft.id,
        fields,
      );
      return issueInvoiceDraft(tx, s, draft.id, {
        ...fields,
        approvalHash,
        confirmed: true,
        requestId: randomUUID(),
      });
    });
    expect(
      (await cockpit({ q: delivery.externalKey, kind: "billing_open" })).items,
    ).toEqual([]);
    const { invoiceId } = await fixture.run((tx, s) =>
      handoffIssuedInvoice(tx, s, issued.id, {}),
    );
    if (!invoiceId) throw new Error("Missing synthetic Finance receivable");
    await fixture.run(async (tx, s) => {
      const bank = await tx.financeAccount.findFirstOrThrow({
        where: { projectId: s.projectId, code: "1000" },
      });
      await recordPayment(tx, s, {
        direction: "incoming",
        accountId: bank.id,
        date: day(),
        currency: "EUR",
        amountMicros: 10_000_000n,
        allocations: [{ invoiceId, amountMicros: 10_000_000n }],
      });
    });

    const data = await cockpit({ kind: "billing_open" }, "editor");
    expect(data).toMatchObject({
      total: 2,
      counts: { billing_open: 2 },
      items: expect.arrayContaining([
        expect.objectContaining({
          cause: "receivable_partially_paid",
          reference: issued.number,
          action: { kind: "finance_invoice", id: invoiceId },
        }),
        expect.objectContaining({
          cause: "delivery_unbilled",
          action: { kind: "invoice_draft", id: pending.id },
        }),
      ]),
    });
    for (const [team, cause] of [
      ["sales", "delivery_unbilled"],
      ["finance", "receivable_partially_paid"],
    ]) {
      expect(
        await cockpit({ team, kind: "billing_open", pageSize: 1 }, "editor"),
      ).toMatchObject({
        total: 1,
        counts: { billing_open: 1 },
        items: [{ cause, owner: { team } }],
      });
    }
    const deny = {
      projectId: fixture.projectId,
      userId: fixture.people.editor!.id,
      moduleId: "finance",
    };
    await authDb.projectMemberModuleRole.create({
      data: { ...deny, workspaceId: fixture.workspaceId, role: "none" },
    });
    try {
      const hidden = await cockpit({ kind: "billing_open" }, "editor");
      expect(hidden).toMatchObject({
        total: 1,
        counts: { billing_open: 1 },
        items: [
          {
            cause: "delivery_unbilled",
            action: { kind: "invoice_draft", id: pending.id },
          },
        ],
      });
      expect(JSON.stringify(hidden)).not.toContain(invoiceId);
      expect(JSON.stringify(hidden)).not.toContain(issued.number);
      const financeSearch = await cockpit(
        { q: issued.number, kind: "billing_open" },
        "editor",
      );
      expect(financeSearch).toMatchObject({ items: [], total: 0 });
      expect(financeSearch.counts.billing_open).toBeUndefined();
    } finally {
      await authDb.projectMemberModuleRole.delete({
        where: { projectId_userId_moduleId: deny },
      });
    }
  });
  it("serves the authorized snapshot while the native project writer holds its transaction lock", async () => {
    const app = await buildServer();
    try {
      const { email, password } = fixture.people.owner!;
      const session = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        remoteAddress: "198.18.96.212",
        headers: { origin: process.env.APP_ORIGIN! },
        payload: { email, password },
      });
      expect(session.statusCode).toBe(200);
      const cookies = session.headers["set-cookie"];
      const cookie = (Array.isArray(cookies) ? cookies : [cookies])
        .map((value) => value!.split(";")[0])
        .join("; ");

      let release = () => {};
      const gate = new Promise<void>((done) => {
        release = done;
      });
      let acquired = () => {};
      const locked = new Promise<void>((started) => {
        acquired = started;
      });
      const writer = fixture.run(async () => {
        acquired();
        await gate;
      });
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          locked,
          writer.then(() => {
            throw new Error("Writer exited before reading the cockpit");
          }),
        ]);
        const response = await Promise.race([
          app.inject({
            method: "GET",
            url: `/api/projects/${fixture.projectId}/finance/sales/cockpit`,
            remoteAddress: "198.18.96.212",
            headers: { cookie, origin: process.env.APP_ORIGIN! },
          }),
          new Promise<never>((_, reject) => {
            timeout = setTimeout(
              () =>
                reject(new Error("Cockpit waited for the project writer lock")),
              5000,
            );
          }),
        ]);
        expect(response.statusCode, response.body).toBe(200);
        expect(response.headers["cache-control"]).toBe("private, no-store");
        expect(salesCockpitView.safeParse(response.json()).success).toBe(true);
      } finally {
        clearTimeout(timeout);
        release();
        await writer;
      }
    } finally {
      await app.close();
    }
  });
});
