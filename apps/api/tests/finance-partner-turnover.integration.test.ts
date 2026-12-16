import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped, type DbTx } from "../../../packages/db/src/index.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { makeAuth } from "../src/auth.ts";
import {
  archiveAccount,
  createAccount,
} from "../src/modules/finance/accounts.ts";
import { updateCategory } from "../src/modules/finance/categories.ts";
import {
  postIssuedDocument,
  postSalesInvoiceCorrection,
  readIssuedInvoiceSettlements,
  readSalesCorrectionOpenCredits,
  readSalesInvoiceCorrectionTarget,
} from "../src/modules/finance/contract.ts";
import { setManualRate } from "../src/modules/finance/fx.ts";
import {
  createInvoice,
  voidInvoice,
  type BookingInput,
} from "../src/modules/finance/invoices.ts";
import { recordPayment, voidPayment } from "../src/modules/finance/payments.ts";
import { invoiceDetail } from "../src/modules/finance/queries.ts";
import { applyFinanceTemplate } from "../src/modules/finance/setup.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { buildServer } from "../src/server.ts";

const actors = ["owner", "editor", "viewer"] as const;
type Actor = (typeof actors)[number];
const privateMarker = "synthetic restricted turnover posting";
const primaryPeriod = { from: "2025-01-01", through: "2025-01-04" };
const reversedIssueDay = "2024-06-01";
const zeroActivityDay = "2024-06-02";

async function issuedSalesInvoice(
  tx: DbTx,
  scope: Scope,
  companyId: string,
  number: string,
  snapshot = {
    issueDate: "2025-01-01",
    currency: "USD",
    net: "11.00",
    tax: "2.09",
    gross: "13.09",
  },
) {
  const tenant = { workspaceId: scope.workspaceId, projectId: scope.projectId };
  const offer = await tx.financeSaleOffer.create({
    data: {
      ...tenant,
      id: randomUUID(),
      companyId,
      revision: 1,
      externalKey: number,
      snapshot: { recipient: { name: privateMarker }, lines: [] },
    },
  });
  const order = await tx.financeSaleOrder.create({
    data: {
      ...tenant,
      id: randomUUID(),
      offerId: offer.id,
      externalKey: number,
    },
  });
  const delivery = await tx.financeDelivery.create({
    data: {
      ...tenant,
      id: randomUUID(),
      orderId: order.id,
      externalKey: number,
      requestHash: privateMarker,
      deliveredOn: new Date("2025-01-01"),
      lines: [],
    },
  });
  const issuer = await tx.financeIssuerRelease.create({
    data: {
      ...tenant,
      id: randomUUID(),
      profileVersion: 1,
      approvedBy: scope.userId,
      snapshot: { name: privateMarker },
    },
  });
  return tx.financeIssuedInvoice.create({
    data: {
      ...tenant,
      id: randomUUID(),
      number,
      deliveryId: delivery.id,
      issuerReleaseId: issuer.id,
      snapshot: { number, ...snapshot },
      pdf: readFileSync(
        new URL("./fixtures/finance/invoice.pdf", import.meta.url),
      ),
      sha256: privateMarker,
    },
  });
}

describe.skipIf(
  !process.env.TEST_DATABASE_URL || !process.env.TEST_AUTH_DATABASE_URL,
)("AP02 Finance turnover by partner", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let workspaceId: string;
  let primary: string;
  let sibling: string;
  let disabled: string;
  let foreign: string;
  let partnerId: string;
  let otherPartnerId: string;
  let emptyPartnerId: string;
  let siblingPartnerId: string;
  let foreignPartnerId: string;
  let reversalDay: string;
  const people = new Map<Actor, { id: string; cookie: string }>();
  const workspaces: string[] = [];

  function turnover(
    period: { from: string; through: string } | string = primaryPeriod,
    {
      actor = "owner",
      projectId = primary,
      id = partnerId,
    }: { actor?: Actor | "anonymous"; projectId?: string; id?: string } = {},
  ) {
    const query =
      typeof period === "string" ? period : new URLSearchParams(period);
    return app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/finance/partners/${id}/turnover?${query}`,
      headers: {
        origin: process.env.APP_ORIGIN!,
        ...(actor === "anonymous" ? {} : { cookie: people.get(actor)!.cookie }),
      },
    });
  }

  async function items(
    response: ReturnType<typeof turnover>,
    period: { from: string; through: string } = primaryPeriod,
  ) {
    const result = await response;
    expect(result.statusCode, result.body).toBe(200);
    expect(result.headers["cache-control"]).toBe("private, no-store");
    expect(result.body).not.toContain(privateMarker);
    const body = result.json();
    expect(body).toEqual({
      ...period,
      asOf: expect.any(String),
      items: expect.any(Array),
    });
    expect(new Date(body.asOf).toISOString()).toBe(body.asOf);
    return body.items;
  }

  async function party(ws: string, projectId: string, name: string) {
    return scoped(ws, projectId, (tx) =>
      tx.financeCounterparty.create({
        data: {
          id: randomUUID(),
          workspaceId: ws,
          projectId,
          name,
          normalizedName: name.toLowerCase(),
          taxId: privateMarker,
          emailDomains: ["private.example.invalid"],
        },
      }),
    );
  }

  beforeAll(async () => {
    for (const [key, value] of Object.entries({
      ORBIT_MODULES: "true",
      ORBIT_MODULE_ROLES: "true",
      ORBIT_FINANCE: "true",
      ORBIT_CRM: "false",
      ORBIT_SALES: "false",
      ORBIT_ENTITLEMENT_MODE: "internal",
      EXECUTION_MODE: "test",
      ENABLE_EXTERNAL_WRITES: "false",
    }))
      vi.stubEnv(key, value);

    app = await buildServer();
    for (const [index, actor] of actors.entries()) {
      const email = `ap02-turnover-${randomUUID()}@example.invalid`;
      const password = randomBytes(24).toString("base64url");
      const { user } = await makeAuth().api.signUpEmail({
        body: { email, password, name: `Turnover fixture ${actor}` },
      });
      const response = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        remoteAddress: `198.18.96.${index + 60}`,
        headers: { origin: process.env.APP_ORIGIN! },
        payload: { email, password },
      });
      expect(response.statusCode).toBe(200);
      const cookies = response.headers["set-cookie"];
      people.set(actor, {
        id: user.id,
        cookie: (Array.isArray(cookies) ? cookies : [cookies])
          .map((cookie) => cookie!.split(";")[0])
          .join("; "),
      });
    }
    const workspace = await authDb.workspace.create({
      data: {
        name: "Synthetic turnover workspace",
        members: {
          create: [...people].map(([actor, { id }]) => ({
            userId: id,
            role: actor === "owner" ? "owner" : "viewer",
          })),
        },
      },
    });
    workspaceId = workspace.id;
    workspaces.push(workspaceId);

    async function project(name: string, enabled: boolean) {
      const { id } = await authDb.project.create({
        data: {
          workspaceId,
          name,
          members: {
            create: (["editor", "viewer"] as const).map((role) => ({
              userId: people.get(role)!.id,
              role,
            })),
          },
        },
      });
      await scoped(workspaceId, id, (tx) =>
        tx.projectModule.create({
          data: {
            workspaceId,
            projectId: id,
            moduleId: "finance",
            moduleVersion: "1.0.0",
            enabled,
          },
        }),
      );
      return id;
    }

    primary = await project("Turnover project", true);
    sibling = await project("Sibling turnover", true);
    disabled = await project("Disabled turnover", false);
    const outsider = await authDb.workspace.create({
      data: {
        name: "Foreign turnover workspace",
        projects: { create: { name: "Foreign turnover project" } },
      },
      include: { projects: true },
    });
    workspaces.push(outsider.id);
    foreign = outsider.projects[0]!.id;

    partnerId = (await party(workspaceId, primary, "Archived customer")).id;
    otherPartnerId = (await party(workspaceId, primary, "Unrelated customer"))
      .id;
    emptyPartnerId = (
      await party(workspaceId, primary, "Customer without activity")
    ).id;
    siblingPartnerId = (await party(workspaceId, sibling, "Sibling customer"))
      .id;
    foreignPartnerId = (await party(outsider.id, foreign, "Foreign customer"))
      .id;
    const scope: Scope = {
      workspaceId,
      projectId: primary,
      userId: people.get("owner")!.id,
      role: "owner",
    };

    await scoped(workspaceId, primary, async (tx) => {
      await applyFinanceTemplate(tx, scope);
      const tenant = { workspaceId, projectId: primary };
      const [revenue, expense, bank] = await Promise.all([
        tx.financeCategory.findFirstOrThrow({
          where: { ...tenant, kind: "income" },
        }),
        tx.financeCategory.findFirstOrThrow({
          where: { ...tenant, kind: "expense" },
        }),
        tx.financeAccount.findFirstOrThrow({
          where: { ...tenant, code: "1000" },
        }),
      ]);
      function booking(
        number: string,
        amount: string,
        issueDate: string,
        overrides: Omit<Partial<BookingInput>, "lines"> & { tax?: string } = {},
      ): BookingInput {
        const { tax = "0", ...options } = overrides;
        return {
          kind: "invoice",
          direction: "receivable",
          counterpartyId: partnerId,
          number,
          currency: "USD",
          issueDate,
          ...options,
          lines: [
            {
              description: privateMarker,
              amount,
              tax,
              categoryId:
                options.direction === "payable" ? expense.id : revenue.id,
              allocation: [],
            },
          ],
        };
      }
      const book = (...input: Parameters<typeof booking>) =>
        createInvoice(tx, scope, booking(...input));

      const invoice = await book("USD-INVOICE", "100", "2025-01-01", {
        tax: "19",
      });
      await book("USD-APPLIED-CREDIT", "15", "2025-01-02", {
        kind: "credit_note",
        creditsInvoiceId: invoice.invoiceId,
        tax: "2.85",
      });
      await book("USD-STANDALONE-CREDIT", "5", "2025-01-04", {
        kind: "credit_note",
      });
      await book("USD-RECEIPT", "20", "2025-01-03", {
        kind: "receipt",
        paid: { accountId: bank.id },
        tax: "2",
      });
      await book("USD-PAYABLE", "999", "2025-01-02", { direction: "payable" });
      await book("USD-PAYABLE-CREDIT", "21", "2025-01-03", {
        direction: "payable",
        kind: "credit_note",
      });
      await book("USD-OTHER-PARTNER", "999", "2025-01-02", {
        counterpartyId: otherPartnerId,
      });
      await book("USD-BEFORE", "1000", "2024-12-31");
      await book("USD-AFTER", "1001", "2025-01-05");
      await book("EUR-INVOICE", "40.12", "2025-01-04", {
        currency: "EUR",
        rateOverride: "1.1",
      });
      await book("USDC-PRECISION", "9007199254.740997", "2025-01-03", {
        currency: "USDC",
      });
      await book("USDC-CREDIT", "0.010002", "2025-01-03", {
        kind: "credit_note",
        currency: "USDC",
      });

      const company = await tx.crmCompany.create({
        data: {
          ...tenant,
          id: randomUUID(),
          name: "Synthetic turnover company",
          counterpartyId: partnerId,
          externalKey: "turnover-company",
        },
      });
      const issued = await issuedSalesInvoice(
        tx,
        scope,
        company.id,
        "USD-HANDOFF",
      );
      await issuedSalesInvoice(tx, scope, company.id, "USD-PENDING-SALES");
      const handoff = {
        sourceModule: "sales" as const,
        sourceDocumentId: issued.id,
        document: booking(issued.number, "11", "2025-01-01", { tax: "2.09" }),
      };
      const first = await postIssuedDocument(tx, scope, handoff);
      const replay = await postIssuedDocument(tx, scope, handoff);
      expect(replay.invoiceId).toBe(first.invoiceId);
      await tx.financeIssuedInvoice.update({
        where: { id: issued.id },
        data: { invoiceId: first.invoiceId },
      });

      await tx.financeInvoice.create({
        data: {
          ...tenant,
          id: randomUUID(),
          counterpartyId: partnerId,
          number: "LEGACY-UNPOSTED",
          issueDate: new Date("2025-01-02"),
          currency: "USD",
          direction: "receivable",
          kind: "invoice",
          netMicros: 999_000_000n,
          taxMicros: 0n,
          totalMicros: 999_000_000n,
        },
      });

      const payment = {
        date: "2025-01-03",
        direction: "incoming" as const,
        accountId: bank.id,
        currency: "USD",
        reference: privateMarker,
      };
      await recordPayment(tx, scope, {
        ...payment,
        amountMicros: 30_000_000n,
        allocations: [
          { invoiceId: invoice.invoiceId, amountMicros: 30_000_000n },
        ],
      });
      const paymentToVoid = await recordPayment(tx, scope, {
        ...payment,
        amountMicros: 4_000_000n,
        allocations: [
          { invoiceId: invoice.invoiceId, amountMicros: 4_000_000n },
        ],
      });
      await voidPayment(tx, scope, paymentToVoid.paymentId, {
        reason: privateMarker,
      });

      const invoiceToVoid = await book(
        "USD-LATER-VOID",
        "40",
        reversedIssueDay,
        { tax: "8" },
      );
      const creditToVoid = await book(
        "USD-LATER-CREDIT-VOID",
        "7",
        reversedIssueDay,
        {
          kind: "credit_note",
          tax: "1.4",
        },
      );
      for (const original of [invoiceToVoid, creditToVoid]) {
        const reversal = await voidInvoice(tx, scope, original.invoiceId, {
          version: 1,
          reason: privateMarker,
        });
        const row = await tx.financeJournalEntry.findUniqueOrThrow({
          where: { id: reversal.reversalId },
          select: { entryDate: true },
        });
        reversalDay = row.entryDate.toISOString().slice(0, 10);
        expect(reversalDay > reversedIssueDay).toBe(true);
      }

      const zero = await book("USD-ZERO-INVOICE", "10", zeroActivityDay);
      await book("USD-ZERO-CREDIT", "10", zeroActivityDay, {
        kind: "credit_note",
        creditsInvoiceId: zero.invoiceId,
      });
      await tx.financeCounterparty.update({
        where: { id: partnerId },
        data: { blockedAt: new Date() },
      });
    });
  }, 30_000);

  afterAll(async () => {
    await app?.close();
    await authDb.workspace.deleteMany({ where: { id: { in: workspaces } } });
    await authDb.user.deleteMany({
      where: { id: { in: [...people.values()].map(({ id }) => id) } },
    });
    setEntitlementsResolver();
    vi.unstubAllEnvs();
  });

  it("uses only posted customer net values and keeps exact amounts separate by currency", async () => {
    expect(await items(turnover(primaryPeriod, { actor: "editor" }))).toEqual([
      {
        currency: "EUR",
        salesMicros: "40120000",
        creditMicros: "0",
        reversalMicros: "0",
        netMicros: "40120000",
      },
      {
        currency: "USD",
        salesMicros: "131000000",
        creditMicros: "20000000",
        reversalMicros: "0",
        netMicros: "111000000",
      },
      {
        currency: "USDC",
        salesMicros: "9007199254740997",
        creditMicros: "10002",
        reversalMicros: "0",
        netMicros: "9007199254730995",
      },
    ]);
    const other = await items(turnover(primaryPeriod, { id: otherPartnerId }));
    expect(other).toEqual([
      {
        currency: "USD",
        salesMicros: "999000000",
        creditMicros: "0",
        reversalMicros: "0",
        netMicros: "999000000",
      },
    ]);
  });

  it("includes the period boundaries and distinguishes empty periods from activity netting to zero", async () => {
    const first = { from: primaryPeriod.from, through: primaryPeriod.from };
    expect(await items(turnover(first), first)).toEqual([
      {
        currency: "USD",
        salesMicros: "111000000",
        creditMicros: "0",
        reversalMicros: "0",
        netMicros: "111000000",
      },
    ]);
    const creditDay = { from: "2025-01-02", through: "2025-01-02" };
    expect(await items(turnover(creditDay), creditDay)).toEqual([
      {
        currency: "USD",
        salesMicros: "0",
        creditMicros: "15000000",
        reversalMicros: "0",
        netMicros: "-15000000",
      },
    ]);
    const zero = { from: zeroActivityDay, through: zeroActivityDay };
    expect(await items(turnover(zero), zero)).toEqual([
      {
        currency: "USD",
        salesMicros: "10000000",
        creditMicros: "10000000",
        reversalMicros: "0",
        netMicros: "0",
      },
    ]);
    expect(
      await items(turnover(primaryPeriod, { id: emptyPartnerId })),
    ).toEqual([]);
  });

  it("recognizes invoice and credit reversals on their own posting day without restating the originals", async () => {
    const original = { from: reversedIssueDay, through: reversedIssueDay };
    expect(await items(turnover(original), original)).toEqual([
      {
        currency: "USD",
        salesMicros: "40000000",
        creditMicros: "7000000",
        reversalMicros: "0",
        netMicros: "33000000",
      },
    ]);
    const correction = { from: reversalDay, through: reversalDay };
    expect(await items(turnover(correction), correction)).toEqual([
      {
        currency: "USD",
        salesMicros: "0",
        creditMicros: "0",
        reversalMicros: "-33000000",
        netMicros: "-33000000",
      },
    ]);
  });

  it.each([
    { currency: "USD", payment: 1_190n, applied: 0n, surplus: 238n },
    { currency: "EUR", payment: 1_000n, applied: 190n, surplus: 48n },
  ])(
    "posts a Sales correction in $currency without rewriting the payment",
    async ({ currency, payment, applied, surplus }) => {
      const owner: Scope = {
        workspaceId,
        projectId: primary,
        userId: people.get("owner")!.id,
        role: "owner",
      };
      const customer = await party(
        workspaceId,
        primary,
        `AP08 correction ${currency}`,
      );
      const issueDate = "2025-02-01";
      const paymentDate = "2025-02-02";
      const correctionDate = "2025-02-03";
      const micros = 1_000_000n;
      await scoped(workspaceId, primary, async (tx) => {
        const tenant = { workspaceId, projectId: primary };
        const company = await tx.crmCompany.create({
          data: {
            ...tenant,
            id: randomUUID(),
            externalKey: `correction-fixture-${currency}`,
            name: customer.name,
            counterpartyId: customer.id,
          },
        });
        const issued = await issuedSalesInvoice(
          tx,
          owner,
          company.id,
          `CORR-INV-${currency}`,
          {
            issueDate,
            currency,
            net: "1000.00",
            tax: "190.00",
            gross: "1190.00",
          },
        );
        const category = await tx.financeCategory.findFirstOrThrow({
          where: { ...tenant, name: "Revenue" },
        });
        const bank = await tx.financeAccount.findFirstOrThrow({
          where: { ...tenant, code: "1000" },
        });
        const inv: BookingInput = {
          kind: "invoice",
          direction: "receivable",
          counterpartyId: customer.id,
          number: issued.number,
          issueDate,
          currency,
          lines: [
            {
              description: "Service",
              amount: "1000.00",
              tax: "190.00",
              categoryId: category.id,
              allocation: [],
            },
          ],
          ...(currency === "EUR" && { rateOverride: "1.1" }),
        };
        const original = await postIssuedDocument(tx, owner, {
          document: inv,
          sourceModule: "sales",
          sourceDocumentId: issued.id,
        });
        await tx.financeIssuedInvoice.update({
          where: { id: issued.id },
          data: { invoiceId: original.invoiceId },
        });
        const paymentRow = await recordPayment(tx, owner, {
          direction: "incoming",
          accountId: bank.id,
          date: paymentDate,
          currency,
          amountMicros: payment * micros,
          allocations: [
            { invoiceId: original.invoiceId, amountMicros: payment * micros },
          ],
          ...(currency === "EUR" && { rateOverride: "1.2" }),
        });
        if (currency === "EUR")
          await setManualRate(tx, owner, {
            date: correctionDate,
            currency: "USD",
            perEur: "1.3",
          });
        const correction = {
          salesInvoiceId: issued.id,
          correctionId: randomUUID(),
          number: `CORR-${currency}`,
          issueDate: correctionDate,
          lines: [
            {
              originalPosition: 0,
              description: "Service correction",
              netMicros: 200n * micros,
              taxMicros: 38n * micros,
              categoryId: category.id,
            },
          ],
        };
        const genericCredit: BookingInput = {
          ...inv,
          kind: "credit_note",
          creditsInvoiceId: original.invoiceId,
          issueDate: correctionDate,
          lines: [{ ...inv.lines[0]!, amount: "200.00", tax: "38.00" }],
        };
        expect(
          await readSalesInvoiceCorrectionTarget(tx, owner, issued.id),
        ).toMatchObject({
          openAmountMicros: applied * micros,
          earliestCorrectionDate: paymentDate,
        });
        await expect(
          createInvoice(tx, owner, genericCredit),
        ).rejects.toMatchObject({
          code: "CREDIT_EXCEEDS_OPEN",
        });
        await expect(
          postSalesInvoiceCorrection(tx, owner, {
            ...correction,
            issueDate,
          }),
        ).rejects.toMatchObject({ code: "SALES_CORRECTION_DATE_INVALID" });

        expect(
          await invoiceDetail(tx, owner, original.invoiceId),
        ).toMatchObject({
          salesCorrectionManaged: false,
        });
        if (currency === "EUR") {
          const newRevenue = await createAccount(tx, owner, {
            code: "4001",
            name: "Remapped synthetic revenue",
            type: "income",
          });
          await updateCategory(tx, owner, category.id, {
            accountId: newRevenue.id,
            version: category.version,
          });
          expect(
            await readSalesInvoiceCorrectionTarget(tx, owner, issued.id),
          ).toMatchObject({
            lines: [{ postingAvailable: true }],
          });
        }
        const posted = await postSalesInvoiceCorrection(tx, owner, correction);
        expect(posted).toMatchObject({
          financeInvoiceId: original.invoiceId,
          appliedAmountMicros: applied * micros,
          customerCreditAmountMicros: surplus * micros,
          appliedCreditInvoiceId: applied > 0n ? expect.any(String) : null,
          customerCreditInvoiceId: expect.any(String),
        });
        await tx.salesInvoiceCorrection.create({
          data: {
            ...tenant,
            ...posted,
            id: correction.correctionId,
            originalInvoiceId: issued.id,
            requestId: randomUUID(),
            requestHash: "a".repeat(64),
            issueDate: new Date(correctionDate),
            number: correction.number,
            currency,
            kind: "value",
            taxTreatment: "original_tax",
            reason: "Synthetic approved correction",
            lines: [{ netMicros: "200000000", taxMicros: "38000000" }],
            netMicros: 200n * micros,
            taxMicros: 38n * micros,
            createdBy: owner.userId,
          },
        });
        const credits = await tx.financeInvoice.findMany({
          where: {
            ...tenant,
            id: {
              in: [
                posted.appliedCreditInvoiceId,
                posted.customerCreditInvoiceId,
              ].filter((id): id is string => id !== null),
            },
          },
        });
        const categoryLines = await tx.financeJournalLine.findMany({
          where: {
            ...tenant,
            categoryId: category.id,
            entryId: {
              in: credits.flatMap(({ entryId }) => (entryId ? [entryId] : [])),
            },
          },
          select: { accountId: true },
        });
        expect(categoryLines).toHaveLength(credits.length);
        expect(
          categoryLines.every(
            ({ accountId }) => accountId === category.accountId,
          ),
        ).toBe(true);
        expect(credits.reduce((sum, row) => sum + row.netMicros, 0n)).toBe(
          200n * micros,
        );
        expect(credits.reduce((sum, row) => sum + row.taxMicros, 0n)).toBe(
          38n * micros,
        );
        const settlement = await readIssuedInvoiceSettlements(tx, owner, [
          original.invoiceId,
        ]);
        expect(settlement.get(original.invoiceId)).toMatchObject({
          status: "corrected",
          openAmountMicros: "0",
          payments: [
            {
              id: paymentRow.paymentId,
              amountMicros: String(payment * micros),
              voidedAt: null,
            },
          ],
        });
        const creditId = posted.customerCreditInvoiceId!;
        expect(
          (await readSalesCorrectionOpenCredits(tx, owner, [creditId])).get(
            creditId,
          ),
        ).toEqual({
          currency,
          openAmountMicros: surplus * micros,
        });
        expect(
          await tx.financePayment.count({
            where: { ...tenant, counterpartyId: customer.id },
          }),
        ).toBe(1);
        for (const id of [original.invoiceId, ...credits.map(({ id }) => id)])
          expect(await invoiceDetail(tx, owner, id)).toMatchObject({
            salesCorrectionManaged: true,
          });
        const credit = credits.find(({ id }) => id === creditId)!;
        expect(await invoiceDetail(tx, owner, credit.id)).toMatchObject({
          openAmountMicros: surplus * micros,
          refundPaymentLocked: true,
        });
        await expect(
          recordPayment(tx, owner, {
            direction: "outgoing",
            accountId: bank.id,
            date: correctionDate,
            currency,
            amountMicros: surplus * micros,
            allocations: [
              { invoiceId: credit.id, amountMicros: surplus * micros },
            ],
          }),
        ).rejects.toMatchObject({ code: "FINANCE_REFUND_PAYMENT_LOCKED" });
        await expect(
          voidInvoice(tx, owner, credit.id, {
            version: credit.version,
            reason: "Synthetic generic reversal",
          }),
        ).rejects.toMatchObject({ code: "FINANCE_SALES_CORRECTION_MANAGED" });

        if (currency === "EUR") {
          const receivables = await tx.financeAccount.findFirstOrThrow({
            where: { ...tenant, role: "receivables" },
          });
          const close = await tx.financeJournalEntry.findFirstOrThrow({
            where: {
              ...tenant,
              sourceType: "invoice_close",
              sourceId: original.invoiceId,
            },
          });
          const closeLine = await tx.financeJournalLine.findFirstOrThrow({
            where: { ...tenant, entryId: close.id, accountId: receivables.id },
          });
          expect(closeLine).toMatchObject({
            side: "debit",
            baseAmountMicros: 38n * micros,
          });
          const creditLine = await tx.financeJournalLine.findFirstOrThrow({
            where: {
              ...tenant,
              entryId: credit.entryId!,
              accountId: receivables.id,
            },
          });
          expect(creditLine).toMatchObject({
            side: "credit",
            baseAmountMicros: 62_400_000n,
          });
          await voidPayment(tx, owner, paymentRow.paymentId, {
            reason: "Synthetic payment reversal",
          });
          await expect(
            createInvoice(tx, owner, genericCredit),
          ).rejects.toMatchObject({
            code: "FINANCE_CREDIT_USE_SALES_CORRECTION",
          });
          await archiveAccount(tx, owner, category.accountId);
          expect(
            await readSalesInvoiceCorrectionTarget(tx, owner, issued.id),
          ).toMatchObject({
            lines: [{ postingAvailable: false }],
          });
          await expect(
            postSalesInvoiceCorrection(tx, owner, {
              ...correction,
              correctionId: randomUUID(),
              number: correction.number + "-ARCHIVED",
            }),
          ).rejects.toMatchObject({
            code: "SALES_CORRECTION_FINANCE_LINES_UNAVAILABLE",
          });
        }
      });
      const period = { from: issueDate, through: correctionDate };
      expect(
        await items(turnover(period, { id: customer.id }), period),
      ).toEqual([
        {
          currency,
          salesMicros: "1000000000",
          creditMicros: "200000000",
          reversalMicros: "0",
          netMicros: "800000000",
        },
      ]);
    },
  );

  it("validates the period and guards archived partner turnover with current Finance rights and scope", async () => {
    for (const query of [
      "",
      "from=2025-01-01",
      "from=2025-01-04&through=2025-01-01",
      "from=2025-02-29&through=2025-03-01",
      "from=2025-01-01&through=2025-01-04&baseCurrency=USD",
    ]) {
      const invalid = await turnover(query);
      expect(invalid.statusCode, invalid.body).toBe(400);
      expect(invalid.json()).toMatchObject({
        error: { code: "VALIDATION_FAILED" },
      });
    }
    expect(
      (await turnover(primaryPeriod, { actor: "anonymous" })).statusCode,
    ).toBe(401);
    expect(
      (await turnover(primaryPeriod, { actor: "viewer" })).statusCode,
    ).toBe(403);
    for (const id of [siblingPartnerId, foreignPartnerId, randomUUID()]) {
      const denied = await turnover(primaryPeriod, { id });
      expect(denied.statusCode, denied.body).toBe(404);
      expect(denied.json()).toMatchObject({
        error: { code: "PARTNER_NOT_FOUND" },
      });
    }
    expect(
      (await turnover(primaryPeriod, { projectId: foreign })).statusCode,
    ).toBe(404);
    const off = await turnover(primaryPeriod, { projectId: disabled });
    expect(off.statusCode).toBe(404);
    expect(off.json()).toMatchObject({ error: { code: "MODULE_DISABLED" } });

    const membership = {
      projectId: primary,
      userId: people.get("editor")!.id,
      moduleId: "finance",
    };
    await items(turnover(primaryPeriod, { actor: "editor" }));
    await authDb.projectMemberModuleRole.create({
      data: { ...membership, workspaceId, role: "viewer" },
    });
    try {
      expect(
        (await turnover(primaryPeriod, { actor: "editor" })).statusCode,
      ).toBe(403);
    } finally {
      await authDb.projectMemberModuleRole.delete({
        where: { projectId_userId_moduleId: membership },
      });
    }

    const grant = defaultEntitlements();
    const { finance: _finance, ...modules } = grant.license!.modules;
    setEntitlementsResolver(() => ({
      ...grant,
      modulesAllowed: new Set(
        [...grant.modulesAllowed!].filter((module) => module !== "finance"),
      ),
      license: { ...grant.license!, modules },
    }));
    try {
      expect((await turnover()).statusCode).toBe(403);
    } finally {
      setEntitlementsResolver();
    }
  });
});
