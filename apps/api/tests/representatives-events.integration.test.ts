import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import type { RepresentativeOrderEvent } from "../../../packages/schemas/src/representatives.ts";
import {
  postIssuedDocument,
  postSalesInvoiceCorrection,
} from "../src/modules/finance/contract.ts";
import { bookingInput } from "../src/modules/finance/invoices.ts";
import { recordPayment } from "../src/modules/finance/payments.ts";
import { applyFinanceTemplate } from "../src/modules/finance/setup.ts";
import { publishRepresentativeInvoiceEvent } from "../src/modules/sales/representative-events.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { registeredRepresentativesContract } from "../src/platform/modules/contributions.ts";
import { createIssuesProject } from "./support/issues-project.ts";

const enabled = Boolean(
  process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL,
);
const day = "2026-01-15";
const postedAt = new Date(`${day}T12:00:00.000Z`);
const modules = ["representatives", "sales", "finance"];

type Fixture = Awaited<ReturnType<typeof createIssuesProject>>;

function tenant(scope: Scope) {
  return { workspaceId: scope.workspaceId, projectId: scope.projectId };
}

async function seedNativeEvents(
  fixture: Fixture,
  { consolidated = false, freeze = false } = {},
) {
  const scope = fixture.owner;
  const project = tenant(scope);

  return fixture.run(async (tx) => {
    const customer = await tx.financeCounterparty.create({
      data: {
        ...project,
        id: randomUUID(),
        name: "Synthetic representative customer",
        normalizedName: "synthetic representative customer",
        roles: ["customer"],
      },
    });
    const representative = await tx.financeCounterparty.create({
      data: {
        ...project,
        id: randomUUID(),
        name: "Synthetic representative",
        normalizedName: "synthetic representative",
      },
    });
    const assignment = await tx.representativeAssignmentRevision.create({
      data: {
        ...project,
        id: randomUUID(),
        customerId: customer.id,
        revision: 1,
        representativeId: representative.id,
        ruleKey: "synthetic.rule",
        ruleVersion: 1,
        effectiveAt: new Date("2026-01-01T00:00:00.000Z"),
        recordedBy: scope.userId,
      },
    });
    const company = await tx.crmCompany.create({
      data: {
        ...project,
        id: randomUUID(),
        externalKey: randomUUID(),
        name: customer.name,
        counterpartyId: customer.id,
      },
    });
    const pdf = Buffer.from("%PDF-1.4\n% synthetic invoice");
    const sha256 = createHash("sha256").update(pdf).digest("hex");
    const releaseVersion = 2;
    async function createPosition() {
      const order = await tx.financeSaleOrder.create({
        data: {
          ...project,
          id: randomUUID(),
          externalKey: randomUUID(),
          draftRequestId: randomUUID(),
          draftRequestHash: sha256,
          releasedAt: postedAt,
          releasedBy: scope.userId,
          releaseVersion,
          version: releaseVersion,
          releaseCompanyId: company.id,
          releaseSnapshot: {
            partnerId: customer.id,
            ...(freeze && {
              representative: {
                status: "assigned",
                assignmentRevisionId: assignment.id,
                representativeId: representative.id,
                representativeName: representative.name,
                revision: assignment.revision,
                ruleKey: assignment.ruleKey!,
                ruleVersion: assignment.ruleVersion!,
              },
            }),
          },
        },
      });
      const line = await tx.financeSaleLine.create({
        data: {
          ...project,
          id: randomUUID(),
          orderId: order.id,
          position: 0,
          description: "Synthetic issued position",
          quantity: 1,
          taxBasisPoints: 0,
          unitNet: "100.00",
        },
      });
      return { order, line };
    }
    const position = await createPosition();
    const { order, line } = position;
    const second = consolidated ? await createPosition() : null;
    const positions = second ? [position, second] : [position];
    const issuer = await tx.financeIssuerRelease.create({
      data: {
        ...project,
        id: randomUUID(),
        profileVersion: 1,
        snapshot: {},
        approvedBy: scope.userId,
      },
    });
    const category = await tx.financeCategory.findFirstOrThrow({
      where: { ...project, kind: "income", archivedAt: null },
    });
    const bank = await tx.financeAccount.findFirstOrThrow({
      where: { ...project, code: "1000" },
    });
    const issuedInvoiceId = randomUUID();
    const number = `synthetic-${issuedInvoiceId}`;
    const { invoiceId: financeInvoiceId } = await postIssuedDocument(
      tx,
      scope,
      {
        sourceModule: "sales",
        sourceDocumentId: issuedInvoiceId,
        document: bookingInput.parse({
          kind: "invoice",
          direction: "receivable",
          issueDate: day,
          counterpartyId: customer.id,
          currency: "EUR",
          number,
          lines: positions.map(({ line }) => ({
            description: line.description,
            amount: "100.00",
            tax: "0.00",
            categoryId: category.id,
            allocation: [],
          })),
        }),
      },
    );
    await tx.financeIssuedInvoice.create({
      data: {
        ...project,
        id: issuedInvoiceId,
        invoiceId: financeInvoiceId,
        issuerReleaseId: issuer.id,
        number,
        snapshot: {
          currency: "EUR",
          total: second ? "200.00" : "100.00",
          lines: positions.map(({ line }) => ({
            positionId: line.id,
            quantity: 1,
            amount: "100.00",
            tax: "0.00",
            unitCode: "piece",
          })),
        },
        pdf,
        sha256,
      },
    });
    const allocations = await tx.salesInvoiceAllocation.createManyAndReturn({
      data: positions.map(({ order, line }) => ({
        ...project,
        invoiceId: issuedInvoiceId,
        invoiceLineId: line.id,
        orderId: order.id,
        orderLineId: line.id,
        orderRevision: releaseVersion,
        quantity: 1,
        unitCode: "piece",
        amount: "100.00",
        tax: "0.00",
      })),
    });
    const saleAllocation = allocations.find(
      ({ orderId }) => orderId === order.id,
    )!;
    const paymentMicros = 25_000_000n;
    const { paymentId } = await recordPayment(tx, scope, {
      direction: "incoming",
      accountId: bank.id,
      date: day,
      currency: "EUR",
      amountMicros: paymentMicros,
      allocations: [
        { invoiceId: financeInvoiceId, amountMicros: paymentMicros },
      ],
    });
    const paymentAllocation =
      await tx.financePaymentAllocation.findFirstOrThrow({
        where: { ...project, paymentId, invoiceId: financeInvoiceId },
      });
    const correctionId = randomUUID();
    const correctionNumber = `credit-${correctionId}`;
    const creditMicros = 10_000_000n;
    const posting = await postSalesInvoiceCorrection(tx, scope, {
      salesInvoiceId: issuedInvoiceId,
      correctionId,
      number: correctionNumber,
      issueDate: day,
      lines: [
        {
          originalPosition: 0,
          description: line.description,
          netMicros: creditMicros,
          taxMicros: 0n,
          categoryId: category.id,
        },
      ],
    });
    await tx.salesInvoiceCorrection.create({
      data: {
        ...project,
        ...posting,
        id: correctionId,
        requestId: randomUUID(),
        requestHash: sha256,
        originalInvoiceId: issuedInvoiceId,
        number: correctionNumber,
        issueDate: postedAt,
        currency: "EUR",
        kind: "value",
        taxTreatment: "original_tax",
        reason: "Synthetic credit against the issued position",
        lines: [
          {
            allocationId: saleAllocation.id,
            orderId: order.id,
            orderLineId: line.id,
            orderRevision: releaseVersion,
            positionId: line.id,
            description: line.description,
            netMicros: creditMicros.toString(),
            taxMicros: "0",
          },
        ],
        netMicros: creditMicros,
        taxMicros: 0n,
        createdBy: scope.userId,
      },
    });

    const common = {
      schemaVersion: 1,
      orderId: order.id,
      releaseVersion,
      assignmentRevisionId: assignment.id,
    } as const;

    return {
      financeInvoiceId,
      bankId: bank.id,
      secondOrderId: second?.order.id,
      invoice: {
        ...common,
        kind: "invoice_issued",
        sourceId: issuedInvoiceId,
      } as const,
      payment: {
        ...common,
        kind: "payment_recorded",
        sourceId: paymentAllocation.id,
        originalSourceId: issuedInvoiceId,
      } as const,
      correction: {
        ...common,
        kind: "invoice_corrected",
        sourceId: correctionId,
        originalSourceId: issuedInvoiceId,
      } as const,
    };
  });
}

function accept(scope: Scope, input: RepresentativeOrderEvent) {
  const contract = registeredRepresentativesContract();
  if (!contract) throw new Error("Missing registered Representatives contract");
  return scoped(scope.workspaceId, scope.projectId, (tx) =>
    contract.acceptRepresentativeEvent(tx, scope, input),
  );
}

describe.skipIf(!enabled)("AP07 Representatives native event receipts", () => {
  let home: Fixture;
  let foreign: Fixture;

  beforeAll(async () => {
    vi.stubEnv("ORBIT_MODULES", "true");
    vi.stubEnv("ORBIT_MODULE_ROLES", "true");
    vi.stubEnv("ORBIT_REPRESENTATIVES", "true");
    vi.stubEnv("ORBIT_FINANCE", "true");
    vi.stubEnv("ORBIT_SALES", "true");
    vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "internal");
    setEntitlementsResolver(() => {
      const current = defaultEntitlements();
      return {
        ...current,
        modulesAllowed: new Set([
          ...current.modulesAllowed!,
          "representatives",
        ]),
        license: current.license
          ? {
              ...current.license,
              modules: {
                ...current.license.modules,
                representatives: "active",
              },
            }
          : undefined,
      };
    });
    home = await createIssuesProject({ name: "Synthetic AP07 home", modules });
    foreign = await createIssuesProject({
      name: "Synthetic AP07 other workspace",
      modules,
    });
    await Promise.all(
      [home, foreign].map((project) =>
        project.run(async (tx) => {
          await tx.projectModule.update({
            where: {
              workspaceId_projectId_moduleId: {
                ...tenant(project.owner),
                moduleId: "finance",
              },
            },
            data: { settings: { baseCurrency: "EUR" } },
          });
          await applyFinanceTemplate(tx, project.owner);
        }),
      ),
    );
  });

  afterAll(async () => {
    try {
      await Promise.all([home?.cleanup(), foreign?.cleanup()]);
    } finally {
      vi.unstubAllEnvs();
      setEntitlementsResolver();
    }
  });

  it("retains one receipt for concurrent invoice delivery and replays its identity", async () => {
    const { invoice } = await seedNativeEvents(home);

    const attempts = await Promise.all([
      accept(home.owner, invoice),
      accept(home.owner, invoice),
    ]);
    expect(attempts.map(({ status }) => status).sort()).toEqual([
      "accepted",
      "replayed",
    ]);
    expect(attempts[0]!.receiptId).toBe(attempts[1]!.receiptId);
    expect(await accept(home.owner, invoice)).toEqual({
      status: "replayed",
      receiptId: attempts[0]!.receiptId,
    });
    await expect(
      accept(home.owner, {
        ...invoice,
        releaseVersion: invoice.releaseVersion + 1,
      }),
    ).rejects.toMatchObject({ status: 409 });

    expect(
      await home.run((tx) =>
        tx.representativeEventReceipt.count({
          where: { orderId: invoice.orderId, sourceId: invoice.sourceId },
        }),
      ),
    ).toBe(1);
  });

  it("resolves the assignment at release and rejects an older revision of the same customer", async () => {
    const { invoice, payment } = await seedNativeEvents(home);
    const contract = registeredRepresentativesContract()!;
    const { customerId, current, revoked } = await home.run(async (tx) => {
      const first = await tx.representativeAssignmentRevision.findUniqueOrThrow(
        {
          where: { id: invoice.assignmentRevisionId },
        },
      );
      const current = await tx.representativeAssignmentRevision.create({
        data: {
          ...first,
          id: randomUUID(),
          revision: 2,
          effectiveAt: new Date("2026-01-02T00:00:00.000Z"),
          ruleVersion: 2,
        },
      });
      const revoked = await tx.representativeAssignmentRevision.create({
        data: {
          ...first,
          id: randomUUID(),
          revision: 3,
          representativeId: null,
          ruleKey: null,
          ruleVersion: null,
          effectiveAt: new Date("2026-01-16T00:00:00.000Z"),
        },
      });
      return { customerId: first.customerId, current, revoked };
    });

    await expect(
      home.run((tx) =>
        contract.resolveAssignmentForRelease(
          tx,
          home.owner,
          customerId,
          postedAt,
        ),
      ),
    ).resolves.toMatchObject({
      status: "assigned",
      assignment: { id: current.id, ruleVersion: 2 },
    });
    await expect(
      home.run((tx) =>
        contract.resolveAssignmentForRelease(
          tx,
          home.owner,
          customerId,
          revoked.effectiveAt,
        ),
      ),
    ).resolves.toEqual({ status: "unassigned", revision: 3 });
    await expect(accept(home.owner, invoice)).rejects.toMatchObject({
      code: "REPRESENTATIVE_ASSIGNMENT_NOT_FOUND",
    });
    await expect(
      accept(home.owner, { ...invoice, assignmentRevisionId: current.id }),
    ).resolves.toMatchObject({ status: "accepted" });
    await expect(
      accept(home.owner, { ...payment, assignmentRevisionId: current.id }),
    ).resolves.toMatchObject({ status: "accepted" });
  });

  it("links later Finance and correction events to an accepted issuance", async () => {
    const { invoice, payment, correction } = await seedNativeEvents(home);
    await expect(accept(home.owner, payment)).rejects.toMatchObject({
      status: 409,
    });
    await expect(accept(home.owner, correction)).rejects.toMatchObject({
      status: 409,
    });
    await expect(accept(home.owner, invoice)).resolves.toMatchObject({
      status: "accepted",
    });
    for (const event of [payment, correction]) {
      const accepted = await accept(home.owner, event);
      expect(accepted.status).toBe("accepted");
      await expect(accept(home.owner, event)).resolves.toEqual({
        status: "replayed",
        receiptId: accepted.receiptId,
      });
    }
    const receipts = await home.run((tx) =>
      tx.representativeEventReceipt.findMany({
        where: { orderId: invoice.orderId },
        select: { kind: true, originalSourceId: true },
        orderBy: { kind: "asc" },
      }),
    );
    expect(receipts).toEqual([
      { kind: "invoice_corrected", originalSourceId: invoice.sourceId },
      { kind: "invoice_issued", originalSourceId: null },
      { kind: "payment_recorded", originalSourceId: invoice.sourceId },
    ]);
  });

  it("accepts one native consolidated source per affected order without conflating receipts", async () => {
    const { invoice, payment, secondOrderId } = await seedNativeEvents(home, {
      consolidated: true,
    });
    if (!secondOrderId) throw new Error("Missing consolidated source order");
    const orderId = secondOrderId;
    const first = await accept(home.owner, invoice);
    const second = await accept(home.owner, { ...invoice, orderId });
    expect(first.status).toBe("accepted");
    expect(second.status).toBe("accepted");
    expect(second.receiptId).not.toBe(first.receiptId);
    for (const id of [invoice.orderId, orderId]) {
      const event = { ...payment, orderId: id };
      const receipt = await accept(home.owner, event);
      expect(receipt.status).toBe("accepted");
      await expect(accept(home.owner, event)).resolves.toEqual({
        status: "replayed",
        receiptId: receipt.receiptId,
      });
    }
  });

  it("rejects foreign tenant IDs and an invoice or payment from another order", async () => {
    const local = await seedNativeEvents(home);
    const unrelated = await seedNativeEvents(home);
    await expect(accept(foreign.owner, local.invoice)).rejects.toMatchObject({
      status: 404,
    });
    await expect(
      accept(home.owner, {
        ...local.invoice,
        sourceId: unrelated.invoice.sourceId,
      }),
    ).rejects.toMatchObject({
      status: 404,
      code: "REPRESENTATIVE_EVENT_SOURCE_NOT_FOUND",
    });
    await expect(accept(home.owner, local.invoice)).resolves.toMatchObject({
      status: "accepted",
    });
    await expect(
      accept(home.owner, {
        ...local.payment,
        sourceId: unrelated.payment.sourceId,
      }),
    ).rejects.toMatchObject({
      status: 404,
      code: "REPRESENTATIVE_EVENT_SOURCE_NOT_FOUND",
    });
    expect(
      await foreign.run((tx) =>
        tx.representativeEventReceipt.count({
          where: { orderId: local.invoice.orderId },
        }),
      ),
    ).toBe(0);
  });

  it("recovers a missed issue per frozen order when a Finance-only actor books the next payment", async () => {
    await home.run((tx) =>
      tx.projectModule.update({
        where: {
          workspaceId_projectId_moduleId: {
            ...tenant(home.owner),
            moduleId: "representatives",
          },
        },
        data: { enabled: false },
      }),
    );
    const {
      invoice,
      payment: earlierPayment,
      secondOrderId,
      financeInvoiceId,
      bankId,
    } = await (async () => {
      try {
        const seeded = await seedNativeEvents(home, {
          consolidated: true,
          freeze: true,
        });
        await home.run(async (tx) => {
          await publishRepresentativeInvoiceEvent(
            tx,
            home.owner,
            "invoice_issued",
            seeded.invoice.sourceId,
          );
          expect(
            await tx.representativeEventReceipt.count({
              where: { orderId: seeded.invoice.orderId },
            }),
          ).toBe(0);
        });
        return seeded;
      } finally {
        await home.enable("representatives");
      }
    })();

    await home.run(async (tx) => {
      const first = await tx.representativeAssignmentRevision.findUniqueOrThrow(
        {
          where: { id: invoice.assignmentRevisionId },
        },
      );
      // A revision written after release can share its millisecond.
      await tx.representativeAssignmentRevision.create({
        data: {
          ...first,
          id: randomUUID(),
          revision: first.revision + 1,
          ruleVersion: 2,
          effectiveAt: postedAt,
        },
      });
    });

    const financeOnly: Scope = {
      ...home.viewer,
      moduleRoles: {
        finance: "editor",
        sales: "none",
        representatives: "none",
      },
    };
    const source = await home.run(async (tx) => {
      const { paymentId } = await recordPayment(tx, financeOnly, {
        direction: "incoming",
        accountId: bankId,
        date: day,
        currency: "EUR",
        amountMicros: 10_000_000n,
        allocations: [
          { invoiceId: financeInvoiceId, amountMicros: 10_000_000n },
        ],
      });
      return tx.financePaymentAllocation.findFirstOrThrow({
        where: {
          ...tenant(home.owner),
          paymentId,
          invoiceId: financeInvoiceId,
        },
        select: { id: true, invoiceId: true },
      });
    });
    const readReceipts = () =>
      home.run((tx) =>
        tx.representativeEventReceipt.findMany({
          where: { orderId: { in: [invoice.orderId, secondOrderId!] } },
          orderBy: [{ orderId: "asc" }, { kind: "asc" }],
        }),
      );
    const receipts = await readReceipts();
    expect(receipts).toHaveLength(4);
    for (const orderId of [invoice.orderId, secondOrderId]) {
      expect(
        receipts.filter((receipt) => receipt.orderId === orderId),
      ).toMatchObject([
        {
          kind: "invoice_issued",
          sourceId: invoice.sourceId,
          originalSourceId: null,
          assignmentRevisionId: invoice.assignmentRevisionId,
        },
        {
          kind: "payment_recorded",
          sourceId: source.id,
          originalSourceId: invoice.sourceId,
          assignmentRevisionId: invoice.assignmentRevisionId,
        },
      ]);
    }
    expect(
      receipts.some(({ sourceId }) => sourceId === earlierPayment.sourceId),
    ).toBe(false);

    await home.run((tx) =>
      registeredRepresentativesContract()!.acceptRepresentativeNativeEvents(
        tx,
        financeOnly,
        { kind: "payment_recorded", allocations: [source] },
      ),
    );
    expect(await readReceipts()).toEqual(receipts);
  });

  it("checks source permissions and availability on both initial events and replays", async () => {
    const { invoice } = await seedNativeEvents(home);
    await expect(accept(home.viewer, invoice)).rejects.toMatchObject({
      status: 403,
    });
    await expect(accept(home.owner, invoice)).resolves.toMatchObject({
      status: "accepted",
    });
    await expect(accept(home.viewer, invoice)).rejects.toMatchObject({
      status: 403,
    });
    const scope = tenant(home.owner);
    await home.run((tx) =>
      tx.projectModule.update({
        where: {
          workspaceId_projectId_moduleId: {
            ...scope,
            moduleId: "representatives",
          },
        },
        data: { enabled: false },
      }),
    );
    try {
      await expect(accept(home.owner, invoice)).rejects.toMatchObject({
        status: 404,
      });
    } finally {
      await home.enable("representatives");
    }
  });
});
