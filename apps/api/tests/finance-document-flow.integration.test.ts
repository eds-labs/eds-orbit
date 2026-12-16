import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { readIssuedDocumentFlowPayments } from "../src/modules/finance/contract.ts";
import { createCounterparty } from "../src/modules/finance/counterparties.ts";
import {
  bookingInput,
  createInvoice,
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
const empty = { payments: [], partial: false };
const issueDate = "2026-12-01";

async function postPayments(scope: Scope) {
  return scoped(scope.workspaceId, scope.projectId, async (tx) => {
    const { workspaceId, projectId } = scope;
    await tx.projectModule.create({
      data: {
        workspaceId,
        projectId,
        moduleId: "finance",
        enabled: true,
        moduleVersion: "1.0.0",
      },
    });
    await applyFinanceTemplate(tx, scope);
    const counterparty = await createCounterparty(tx, scope, {
      name: "Synthetic document flow customer",
    });
    const category = await tx.financeCategory.findFirstOrThrow({
      where: { workspaceId, projectId, kind: "income" },
    });
    const bank = await tx.financeAccount.findFirstOrThrow({
      where: { workspaceId, projectId, code: "1000" },
    });
    const book = (kind: "invoice" | "credit_note") =>
      createInvoice(
        tx,
        scope,
        bookingInput.parse({
          kind,
          direction: "receivable",
          counterpartyId: counterparty.id,
          issueDate,
          currency: "USD",
          lines: [
            {
              description: "Synthetic invoiced services",
              amount: "100.00",
              tax: "0.00",
              categoryId: category.id,
              allocation: [],
            },
          ],
        }),
      );
    const first = await book("invoice");
    const second = await book("invoice");
    const credit = await book("credit_note");
    const firstPart = { invoiceId: first.invoiceId, amountMicros: 10_000_000n };
    const secondPart = {
      invoiceId: second.invoiceId,
      amountMicros: 20_000_000n,
    };
    const payment = await recordPayment(tx, scope, {
      direction: "incoming",
      accountId: bank.id,
      date: "2026-12-03",
      currency: "USD",
      amountMicros: firstPart.amountMicros + secondPart.amountMicros,
      allocations: [firstPart, secondPart],
      reference: "Synthetic private bank reference",
    });
    const refund = await recordPayment(tx, scope, {
      direction: "outgoing",
      accountId: bank.id,
      date: "2026-12-04",
      currency: "USD",
      amountMicros: 5_000_000n,
      allocations: [{ invoiceId: credit.invoiceId, amountMicros: 5_000_000n }],
    });
    const reversed = await recordPayment(tx, scope, {
      direction: "incoming",
      accountId: bank.id,
      date: "2026-12-02",
      currency: "USD",
      amountMicros: firstPart.amountMicros,
      allocations: [firstPart],
    });
    await voidPayment(tx, scope, reversed.paymentId, {
      reason: "Synthetic reversal",
    });
    const journal = await tx.financeJournalEntry.findUniqueOrThrow({
      where: { id: payment.entryId },
      select: { number: true },
    });
    return {
      invoice: first.invoiceId,
      otherInvoice: second.invoiceId,
      credit: credit.invoiceId,
      payment,
      refund,
      reversed,
      journalNumber: journal.number,
    };
  });
}

describe.skipIf(!enabled)("AP08.30 Finance document flow sources", () => {
  let project: Awaited<ReturnType<typeof createPackageProject>>;
  let foreign: Awaited<ReturnType<typeof createPackageProject>>;
  let finance: Awaited<ReturnType<typeof postPayments>>;
  let foreignFinance: Awaited<ReturnType<typeof postPayments>>;

  const read = (scope: Scope, ids: string[], limit?: number) =>
    scoped(scope.workspaceId, scope.projectId, (tx) =>
      readIssuedDocumentFlowPayments(tx, scope, ids, limit),
    );

  beforeAll(async () => {
    vi.stubEnv("ORBIT_FINANCE", "true");
    vi.stubEnv("ORBIT_MODULE_ROLES", "true");
    vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "internal");
    [project, foreign] = await Promise.all([
      createPackageProject({ name: "Synthetic Finance flow" }),
      createPackageProject({ name: "Synthetic Finance flow foreign" }),
    ]);
    [finance, foreignFinance] = await Promise.all([
      postPayments(project.owner),
      postPayments(foreign.owner),
    ]);
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await Promise.all([project?.cleanup(), foreign?.cleanup()]);
  });

  it("uses actual allocations, native journal identities, and recorded reversal states", async () => {
    const result = await read(project.editor, [
      finance.invoice,
      finance.otherInvoice,
      finance.credit,
      finance.invoice,
    ]);
    expect(result.partial).toBe(false);
    expect(result.payments).toHaveLength(4);
    expect(result.payments[0]).toMatchObject({
      financeInvoiceId: finance.credit,
      ...finance.refund,
      state: "posted",
      amountMicros: "5000000",
    });
    expect(
      result.payments.filter(
        (row) => row.paymentId === finance.payment.paymentId,
      ),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          financeInvoiceId: finance.invoice,
          ...finance.payment,
          state: "posted",
          reference: finance.journalNumber,
          documentDate: "2026-12-03",
          amountMicros: "10000000",
          currency: "USD",
        }),
        expect.objectContaining({
          financeInvoiceId: finance.otherInvoice,
          ...finance.payment,
          amountMicros: "20000000",
        }),
      ]),
    );
    expect(result.payments[3]).toMatchObject({
      financeInvoiceId: finance.invoice,
      ...finance.reversed,
      state: "voided",
    });
    expect(JSON.stringify(result)).not.toContain(
      "Synthetic private bank reference",
    );
  });

  it("bounds returned allocations and excludes unrelated and cross-organization records", async () => {
    const result = await read(
      project.owner,
      [finance.invoice, foreignFinance.invoice, randomUUID()],
      1,
    );
    expect(result).toEqual({
      payments: [
        expect.objectContaining({
          ...finance.payment,
          amountMicros: "10000000",
        }),
      ],
      partial: true,
    });
    expect(await read(project.owner, [foreignFinance.invoice])).toEqual(empty);
    expect(await read(foreign.owner, [finance.invoice])).toEqual(empty);
  });

  it("removes results without a partial indicator after current read rights are lost", async () => {
    const ids = [finance.invoice, finance.otherInvoice];
    expect(await read(project.viewer, ids, 1)).toEqual(empty);
    const staleActor = { ...project.editor, role: "owner" as const };
    const membership = {
      projectId: project.owner.projectId,
      userId: project.editor.userId,
      moduleId: "finance",
    };
    await authDb.projectMemberModuleRole.create({
      data: {
        ...membership,
        workspaceId: project.owner.workspaceId,
        role: "none",
      },
    });
    try {
      expect(await read(staleActor, ids, 1)).toEqual(empty);
    } finally {
      await authDb.projectMemberModuleRole.delete({
        where: { projectId_userId_moduleId: membership },
      });
    }
  });

  it("removes results when installation, project, organization, or entitlement gates are closed", async () => {
    const owner = project.owner;
    const ids = [finance.invoice];
    expect((await read(owner, ids)).payments).toHaveLength(2);
    vi.stubEnv("ORBIT_FINANCE", "false");
    try {
      expect(await read(owner, ids, 1)).toEqual(empty);
    } finally {
      vi.stubEnv("ORBIT_FINANCE", "true");
    }
    const changeActivation = (enabled: boolean) =>
      scoped(owner.workspaceId, owner.projectId, (tx) =>
        tx.projectModule.updateMany({
          where: {
            workspaceId: owner.workspaceId,
            projectId: owner.projectId,
            moduleId: "finance",
          },
          data: { enabled },
        }),
      );
    await changeActivation(false);
    try {
      expect(await read(owner, ids, 1)).toEqual(empty);
    } finally {
      await changeActivation(true);
    }
    const organization = {
      workspaceId: owner.workspaceId,
      moduleId: "finance",
    };
    await authDb.organizationModule.create({
      data: { ...organization, enabled: false },
    });
    try {
      expect(await read(owner, ids, 1)).toEqual(empty);
    } finally {
      await authDb.organizationModule.update({
        where: { workspaceId_moduleId: organization },
        data: { enabled: true },
      });
    }
    const grant = defaultEntitlements();
    setEntitlementsResolver(() => ({
      ...grant,
      modulesAllowed: new Set(
        [...grant.modulesAllowed!].filter((module) => module !== "finance"),
      ),
    }));
    try {
      expect(await read(owner, ids, 1)).toEqual(empty);
    } finally {
      setEntitlementsResolver();
    }
  });
});
