import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped, scopedRead } from "../../../packages/db/src/index.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import {
  postIssuedDocument,
  postSalesInvoiceCorrection,
  readIssuedInvoiceSettlements,
  readSalesCustomerFinanceMetrics,
} from "../src/modules/finance/contract.ts";
import { createCounterparty } from "../src/modules/finance/counterparties.ts";
import { setManualRate } from "../src/modules/finance/fx.ts";
import {
  bookingInput,
  createInvoice,
  voidInvoice,
} from "../src/modules/finance/invoices.ts";
import { recordPayment, voidPayment } from "../src/modules/finance/payments.ts";
import { applyFinanceTemplate } from "../src/modules/finance/setup.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { createPackageProject } from "./support/package-project.ts";

const enabled = Boolean(
  process.env.TEST_DATABASE_URL && process.env.TEST_AUTH_DATABASE_URL,
);
const day = "2026-01-15";

async function postSyntheticCustomer(scope: Scope) {
  return scoped(scope.workspaceId, scope.projectId, async (tx) => {
    const { workspaceId, projectId, userId } = scope;
    const tenant = { workspaceId, projectId };
    await tx.projectModule.create({
      data: {
        ...tenant,
        moduleId: "finance",
        enabled: true,
        moduleVersion: "1.0.0",
        settings: { baseCurrency: "EUR" },
      },
    });
    await applyFinanceTemplate(tx, scope);
    await setManualRate(tx, scope, {
      date: day,
      currency: "USD",
      perEur: "1.1",
    });
    const partner = await createCounterparty(tx, scope, {
      name: "Synthetic sales customer",
    });
    const other = await createCounterparty(tx, scope, {
      name: "Other synthetic customer",
    });
    const income = await tx.financeCategory.findFirstOrThrow({
      where: { ...tenant, kind: "income", archivedAt: null },
    });
    const bank = await tx.financeAccount.findFirstOrThrow({
      where: { ...tenant, code: "1000" },
    });
    const issuer = await tx.financeIssuerRelease.create({
      data: {
        ...tenant,
        id: randomUUID(),
        profileVersion: 1,
        snapshot: {},
        approvedBy: userId,
      },
    });
    const pdf = Buffer.from("%PDF-1.4\n% synthetic retained document");
    const sha256 = createHash("sha256").update(pdf).digest("hex");
    const companyIds = new Map(
      await Promise.all(
        [partner, other].map(async (customer) => {
          const company = await tx.crmCompany.create({
            data: {
              ...tenant,
              id: randomUUID(),
              externalKey: randomUUID(),
              name: customer.name,
              counterpartyId: customer.id,
            },
          });
          return [customer.id, company.id] as const;
        }),
      ),
    );
    const bill = (
      currency: string,
      counterpartyId: string,
      net: string,
      tax: string,
    ) =>
      bookingInput.parse({
        kind: "invoice",
        direction: "receivable",
        issueDate: day,
        counterpartyId,
        currency,
        lines: [
          {
            description: "Synthetic lines",
            amount: net,
            tax,
            categoryId: income.id,
            allocation: [],
          },
        ],
      });
    const issue = async (document: ReturnType<typeof bill>, legacy = false) => {
      const id = randomUUID();
      const number = `fixture-${id}`;
      // Retain a historical Delivery-backed Sales source to exercise both
      // generations of Finance posting references with native ledger writes.
      const offer = await tx.financeSaleOffer.create({
        data: {
          ...tenant,
          id: randomUUID(),
          externalKey: randomUUID(),
          companyId: companyIds.get(document.counterpartyId!)!,
          revision: 1,
          snapshot: {},
        },
      });
      const order = await tx.financeSaleOrder.create({
        data: {
          ...tenant,
          id: randomUUID(),
          externalKey: randomUUID(),
          offerId: offer.id,
        },
      });
      const delivery = await tx.financeDelivery.create({
        data: {
          ...tenant,
          id: randomUUID(),
          externalKey: randomUUID(),
          requestHash: sha256,
          orderId: order.id,
          deliveredOn: new Date(day),
          lines: [],
        },
      });
      const { invoiceId } = legacy
        ? await createInvoice(tx, scope, { ...document, number })
        : await postIssuedDocument(tx, scope, {
            sourceModule: "sales",
            sourceDocumentId: id,
            document: { ...document, number },
          });
      await tx.financeIssuedInvoice.create({
        data: {
          ...tenant,
          id,
          deliveryId: delivery.id,
          invoiceId,
          issuerReleaseId: issuer.id,
          number,
          snapshot: {
            currency: document.currency,
            recipient: { name: partner.name },
          },
          pdf,
          sha256,
        },
      });
      return { id, invoiceId };
    };
    const pay = (invoiceId: string, currency: string, amountMicros: bigint) =>
      recordPayment(tx, scope, {
        direction: "incoming",
        accountId: bank.id,
        date: day,
        currency,
        amountMicros,
        allocations: [{ invoiceId, amountMicros }],
      });

    // EUR remains partly paid. Both retained references to the handoff point
    // to the same Finance invoice. Reversing a payment removes only its effect.
    const euro = await issue(bill("EUR", partner.id, "100.00", "19.00"));
    await pay(euro.invoiceId, "EUR", 40_000_000n);
    const reversed = await pay(euro.invoiceId, "EUR", 7_000_000n);
    await voidPayment(tx, scope, reversed.paymentId, {
      reason: "Synthetic reversal",
    });

    // The older retained Sales reference without a separate handoff remains a
    // Finance source. A single commercial correction creates two credit notes.
    const usd = await issue(bill("USD", partner.id, "100.00", "0.00"), true);
    await pay(usd.invoiceId, "USD", 60_000_000n);
    const correctionId = randomUUID();
    const number = `credit-${correctionId}`;
    const item = {
      originalPosition: 0,
      description: "Synthetic correction",
      netMicros: 50_000_000n,
      taxMicros: 0n,
      categoryId: income.id,
    };
    const posting = await postSalesInvoiceCorrection(tx, scope, {
      salesInvoiceId: usd.id,
      correctionId,
      number,
      issueDate: day,
      lines: [item],
    });
    await tx.salesInvoiceCorrection.create({
      data: {
        ...tenant,
        id: correctionId,
        requestId: randomUUID(),
        requestHash: sha256,
        originalInvoiceId: usd.id,
        number,
        issueDate: new Date(day),
        currency: "USD",
        kind: "value",
        taxTreatment: "original_tax",
        reason: "Synthetic posted correction",
        lines: [{ description: item.description }],
        netMicros: item.netMicros,
        taxMicros: item.taxMicros,
        createdBy: userId,
        ...posting,
      },
    });

    // The second partner has a generic applied note and its own reversed note.
    const otherInvoice = await issue(bill("EUR", other.id, "400.00", "0.00"));
    const credit = {
      ...bill("EUR", other.id, "20.00", "0.00"),
      kind: "credit_note" as const,
      creditsInvoiceId: otherInvoice.invoiceId,
    };
    await createInvoice(tx, scope, credit);
    const voidedCredit = await createInvoice(tx, scope, credit);
    await voidInvoice(tx, scope, voidedCredit.invoiceId, {
      version: 1,
      reason: "Synthetic voided note",
    });
    // Reversed invoices and Finance-only documents cannot enter Sales metrics.
    const voided = await issue(bill("EUR", partner.id, "900.00", "0.00"));
    await voidInvoice(tx, scope, voided.invoiceId, {
      version: 1,
      reason: "Synthetic voided invoice",
    });
    await createInvoice(tx, scope, bill("EUR", partner.id, "500.00", "0.00"));
    await createInvoice(tx, scope, {
      ...bill("USD", partner.id, "10.00", "0.00"),
      kind: "credit_note",
    });
    return { partnerId: partner.id, otherId: other.id, euro, posting };
  });
}

describe.skipIf(!enabled)("AP08.32 customer Finance metrics", () => {
  let project: Awaited<ReturnType<typeof createPackageProject>>;
  let foreign: Awaited<ReturnType<typeof createPackageProject>>;
  let data: Awaited<ReturnType<typeof postSyntheticCustomer>>;
  let foreignData: Awaited<ReturnType<typeof postSyntheticCustomer>>;

  const read = (scope: Scope, partnerId = data.partnerId) =>
    scopedRead(scope.workspaceId, scope.projectId, (tx) =>
      readSalesCustomerFinanceMetrics(tx, scope, partnerId),
    );

  beforeAll(async () => {
    vi.stubEnv("ORBIT_FINANCE", "true");
    vi.stubEnv("ORBIT_MODULES", "true");
    vi.stubEnv("ORBIT_MODULE_ROLES", "true");
    vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "internal");
    [project, foreign] = await Promise.all([
      createPackageProject({ name: "Synthetic AP08.32 customer metrics" }),
      createPackageProject({ name: "Synthetic AP08.32 foreign metrics" }),
    ]);
    [data, foreignData] = await Promise.all([
      postSyntheticCustomer(project.owner),
      postSyntheticCustomer(foreign.owner),
    ]);
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await Promise.all([project?.cleanup(), foreign?.cleanup()]);
  });

  it("counts posted Sales documents once and separates net revenue from open amounts per currency", async () => {
    expect(data.posting).toMatchObject({
      appliedAmountMicros: 40_000_000n,
      customerCreditAmountMicros: 10_000_000n,
    });
    expect(await read(project.editor)).toEqual([
      {
        currency: "EUR",
        bookedRevenueNetMicros: "100000000",
        openReceivableMicros: "79000000",
      },
      {
        currency: "USD",
        bookedRevenueNetMicros: "50000000",
        openReceivableMicros: "0",
      },
    ]);
  });

  it("keeps booked turnover when a native open balance is unavailable in one currency", async () => {
    const { workspaceId, projectId } = foreign.owner;
    const { invoiceId } = foreignData.euro;
    // Simulate a retained invoice whose gross amount no longer matches its
    // immutable counter line. Native Finance cannot verify its open balance.
    await scoped(workspaceId, projectId, (tx) =>
      tx.financeInvoice.update({
        where: { id: invoiceId },
        data: { taxMicros: 20_000_000n, totalMicros: 120_000_000n },
      }),
    );
    const native = await scopedRead(workspaceId, projectId, (tx) =>
      readIssuedInvoiceSettlements(tx, foreign.owner, [invoiceId]),
    );
    expect(native.has(invoiceId)).toBe(false);
    expect(await read(foreign.owner, foreignData.partnerId)).toEqual([
      { currency: "EUR", bookedRevenueNetMicros: "100000000" },
      {
        currency: "USD",
        bookedRevenueNetMicros: "50000000",
        openReceivableMicros: "0",
      },
    ]);
  });

  it("matches the scoped Finance customer and excludes another project or organization", async () => {
    expect(await read(project.owner, data.otherId)).toEqual([
      {
        currency: "EUR",
        bookedRevenueNetMicros: "380000000",
        openReceivableMicros: "380000000",
      },
    ]);
    expect(await read(project.owner, foreignData.partnerId)).toEqual([]);
    expect(await read(foreign.owner)).toEqual([]);
    const outsideScope = {
      ...project.owner,
      workspaceId: foreign.owner.workspaceId,
      projectId: foreign.owner.projectId,
    };
    expect(await read(outsideScope, foreignData.partnerId)).toBeNull();
  });

  it("suppresses the entire projection after Finance role, module or entitlement loss", async () => {
    expect(await read(project.viewer)).toBeNull();
    const member = {
      projectId: project.owner.projectId,
      userId: project.editor.userId,
      moduleId: "finance",
    };
    await authDb.projectMemberModuleRole.create({
      data: { ...member, workspaceId: project.owner.workspaceId, role: "none" },
    });
    try {
      expect(await read({ ...project.editor, role: "owner" })).toBeNull();
    } finally {
      await authDb.projectMemberModuleRole.delete({
        where: { projectId_userId_moduleId: member },
      });
    }

    vi.stubEnv("ORBIT_FINANCE", "false");
    try {
      expect(await read(project.owner)).toBeNull();
    } finally {
      vi.stubEnv("ORBIT_FINANCE", "true");
    }
    const grant = defaultEntitlements();
    setEntitlementsResolver(() => ({
      ...grant,
      modulesAllowed: new Set(
        [...grant.modulesAllowed!].filter((module) => module !== "finance"),
      ),
    }));
    try {
      expect(await read(project.owner)).toBeNull();
    } finally {
      setEntitlementsResolver();
    }
  });
});
