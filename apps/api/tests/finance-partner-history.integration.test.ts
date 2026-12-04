import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import {
  financePartnerHistoryView,
  type FinancePartnerHistory,
} from "../../../packages/schemas/src/finance-partner-history.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { makeAuth } from "../src/auth.ts";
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
import { buildServer } from "../src/server.ts";

const actors = ["owner", "editor", "viewer"] as const;
type Actor = (typeof actors)[number];
const privateMarker = "synthetic restricted booking and payment content";

const describeWithDb = describe.skipIf(
  !process.env.TEST_DATABASE_URL || !process.env.TEST_AUTH_DATABASE_URL,
);

describeWithDb("AP02 Finance history by partner", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  const people = new Map<Actor, { id: string; cookie: string }>();
  const workspaces: string[] = [];
  let workspaceId: string;
  let primary: string;
  let sibling: string;
  let foreign: string;
  let disabled: string;
  let partnerId: string;
  let otherPartnerId: string;
  let siblingPartnerId: string;
  let foreignPartnerId: string;
  let invoiceA: string;
  let invoiceB: string;
  let appliedCredit: string;
  let standaloneCredit: string;
  let receipt: string;
  let voidDocument: string;

  function history(
    query: string,
    {
      actor = "owner",
      projectId = primary,
      id = partnerId,
    }: { actor?: Actor; projectId?: string; id?: string } = {},
  ) {
    return app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/finance/partners/${id}/history?${query}`,
      headers: {
        origin: process.env.APP_ORIGIN!,
        cookie: people.get(actor)!.cookie,
      },
    });
  }

  async function success(
    response: ReturnType<typeof history> | Awaited<ReturnType<typeof history>>,
  ): Promise<FinancePartnerHistory> {
    const result = await response;
    expect(result.statusCode, result.body).toBe(200);
    expect(result.headers["cache-control"]).toBe("private, no-store");
    return financePartnerHistoryView.parse(result.json());
  }

  function party(ws: string, projectId: string, name: string) {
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
      const email = `ap02-finance-history-${randomUUID()}@example.invalid`;
      const password = randomBytes(24).toString("base64url");
      const { user } = await makeAuth().api.signUpEmail({
        body: { email, password, name: `Finance history fixture ${actor}` },
      });
      const result = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        remoteAddress: `198.18.96.${index + 30}`,
        headers: { origin: process.env.APP_ORIGIN! },
        payload: { email, password },
      });
      expect(result.statusCode).toBe(200);
      const cookies = result.headers["set-cookie"];
      people.set(actor, {
        id: user.id,
        cookie: (Array.isArray(cookies) ? cookies : [cookies])
          .map((cookie) => cookie!.split(";")[0])
          .join("; "),
      });
    }
    const workspace = await authDb.workspace.create({
      data: {
        name: "Finance history fixtures",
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

    primary = await project("Finance history", true);
    sibling = await project("Sibling history", true);
    disabled = await project("Disabled history", false);
    const outsider = await authDb.workspace.create({
      data: {
        name: "Foreign history",
        projects: { create: { name: "Foreign financial project" } },
      },
      include: { projects: true },
    });
    workspaces.push(outsider.id);
    foreign = outsider.projects[0]!.id;

    partnerId = (await party(workspaceId, primary, "Archived customer")).id;
    otherPartnerId = (await party(workspaceId, primary, "Unrelated customer"))
      .id;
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
      const revenue = await tx.financeCategory.findFirstOrThrow({
        where: { projectId: primary, kind: "income" },
      });
      const expense = await tx.financeCategory.findFirstOrThrow({
        where: { projectId: primary, kind: "expense" },
      });
      const bank = await tx.financeAccount.findFirstOrThrow({
        where: { projectId: primary, code: "1000" },
      });
      const book = async (
        number: string,
        amount: string,
        overrides: Record<string, unknown> = {},
      ) =>
        (
          await createInvoice(
            tx,
            scope,
            bookingInput.parse({
              kind: "invoice",
              direction: "receivable",
              counterpartyId: partnerId,
              number,
              issueDate: "2026-03-01",
              dueDate: "2026-03-31",
              currency: "USD",
              lines: [
                {
                  description: privateMarker,
                  amount,
                  tax: "0",
                  categoryId: revenue.id,
                  allocation: [],
                },
              ],
              ...overrides,
            }),
          )
        ).invoiceId;
      invoiceA = await book("USD-INVOICE-A", "119");
      invoiceB = await book("USD-INVOICE-B", "80");
      appliedCredit = await book("USD-CREDIT-APPLIED", "10", {
        kind: "credit_note",
        creditsInvoiceId: invoiceA,
        issueDate: "2026-03-04",
      });
      standaloneCredit = await book("USD-CREDIT-OPEN", "12", {
        kind: "credit_note",
        issueDate: "2026-03-05",
      });
      await book("EUR-INVOICE", "31.52", {
        direction: "payable",
        currency: "EUR",
        rateOverride: "1.100000",
        lines: [
          {
            description: privateMarker,
            amount: "31.52",
            tax: "0",
            categoryId: expense.id,
            allocation: [],
          },
        ],
      });
      await book("USDC-INVOICE", "1.234567", { currency: "USDC" });
      await book("UNRELATED-INVOICE", "101", {
        counterpartyId: otherPartnerId,
      });
      receipt = await book("USD-RECEIPT", "8", {
        kind: "receipt",
        issueDate: "2026-03-06",
        paid: { accountId: bank.id },
      });
      voidDocument = await book("USD-VOID-INVOICE", "5", {
        issueDate: "2026-03-07",
      });
      await voidInvoice(tx, scope, voidDocument, {
        version: 1,
        reason: privateMarker,
      });

      const payment = {
        date: "2026-03-10",
        direction: "incoming" as const,
        accountId: bank.id,
        currency: "USD",
        reference: privateMarker,
      };
      await recordPayment(tx, scope, {
        ...payment,
        amountMicros: 55_000_000n,
        allocations: [
          { invoiceId: invoiceA, amountMicros: 40_000_000n },
          { invoiceId: invoiceB, amountMicros: 15_000_000n },
        ],
      });
      const reversed = await recordPayment(tx, scope, {
        ...payment,
        date: "2026-03-11",
        amountMicros: 5_000_000n,
        allocations: [{ invoiceId: invoiceA, amountMicros: 5_000_000n }],
      });
      await voidPayment(tx, scope, reversed.paymentId, {
        version: 1,
        reason: privateMarker,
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

  it("uses the current Finance balance and keeps currencies and credit types separate", async () => {
    const result = await history("kind=document", { actor: "editor" });
    const data = await success(result);
    expect(data.items).toHaveLength(8);
    expect(data.next).toBeNull();
    expect(data.items.find(({ id }) => id === invoiceA)).toStrictEqual({
      id: invoiceA,
      kind: "document",
      date: "2026-03-01",
      number: "USD-INVOICE-A",
      dueDate: "2026-03-31",
      documentKind: "invoice",
      direction: "receivable",
      currency: "USD",
      totalMicros: "119000000",
      openAmountMicros: "69000000",
      status: "partially_paid",
      creditedInvoiceId: null,
    });
    expect(data.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: invoiceB, openAmountMicros: "65000000" }),
        expect.objectContaining({
          id: appliedCredit,
          documentKind: "credit_note",
          creditedInvoiceId: invoiceA,
          status: "paid",
          openAmountMicros: "0",
        }),
        expect.objectContaining({
          id: standaloneCredit,
          documentKind: "credit_note",
          creditedInvoiceId: null,
          status: "open",
          openAmountMicros: "12000000",
        }),
        expect.objectContaining({
          number: "EUR-INVOICE",
          direction: "payable",
          currency: "EUR",
          openAmountMicros: "31520000",
        }),
        expect.objectContaining({
          number: "USDC-INVOICE",
          currency: "USDC",
          openAmountMicros: "1234567",
        }),
        expect.objectContaining({
          id: receipt,
          status: "paid",
          openAmountMicros: "0",
        }),
        expect.objectContaining({
          id: voidDocument,
          status: "void",
          openAmountMicros: null,
        }),
      ]),
    );
    expect(result.body).not.toContain(privateMarker);
    expect(result.body).not.toContain("UNRELATED-INVOICE");

    const open = await success(history("kind=open_item"));
    expect(open.items).toHaveLength(5);
    for (const id of [receipt, appliedCredit, voidDocument])
      expect(open.items.map((row) => row.id)).not.toContain(id);
    expect(
      open.items.every(
        (item) =>
          item.kind === "document" &&
          ["open", "partially_paid"].includes(item.status) &&
          item.openAmountMicros !== null &&
          BigInt(item.openAmountMicros) > 0n,
      ),
    ).toBe(true);
    const earlierDateOnly = await success(
      history("kind=document&from=2026-03-01&through=2026-03-01"),
    );
    expect(earlierDateOnly.items).toHaveLength(4);
    expect(
      earlierDateOnly.items.find(({ id }) => id === invoiceA),
    ).toMatchObject({ openAmountMicros: "69000000" });
  });

  it("pages tied document and payment dates by stable unique identifiers", async () => {
    const dates = "from=2026-03-01&through=2026-03-01";
    const first = await success(history(`kind=document&limit=2&${dates}`));
    expect(first.items).toHaveLength(2);
    expect(first.next).toEqual({ date: "2026-03-01", id: first.items[1]!.id });
    const second = await success(
      history(
        `kind=document&limit=2&${dates}&afterDate=${first.next!.date}&afterId=${first.next!.id}`,
      ),
    );
    expect(second.next).toBeNull();
    expect(
      new Set([...first.items, ...second.items].map(({ id }) => id)).size,
    ).toBe(4);

    const paymentDate = "from=2026-03-10&through=2026-03-10";
    const paymentFirst = await success(
      history(`kind=payment&limit=1&${paymentDate}`),
    );
    expect(paymentFirst.next).toEqual({
      date: "2026-03-10",
      id: paymentFirst.items[0]!.id,
    });
    const paymentSecond = await success(
      history(
        `kind=payment&limit=1&${paymentDate}&afterDate=${paymentFirst.next!.date}&afterId=${paymentFirst.next!.id}`,
      ),
    );
    expect(paymentSecond.next).toBeNull();
    expect(paymentFirst.items[0]!.id).not.toBe(paymentSecond.items[0]!.id);
    expect([...paymentFirst.items, ...paymentSecond.items]).toEqual(
      expect.arrayContaining([
        {
          kind: "payment",
          id: expect.any(String),
          date: "2026-03-10",
          direction: "incoming",
          status: "posted",
          currency: "USD",
          amountMicros: "40000000",
          invoiceId: invoiceA,
          invoiceNumber: "USD-INVOICE-A",
        },
        {
          kind: "payment",
          id: expect.any(String),
          date: "2026-03-10",
          direction: "incoming",
          status: "posted",
          currency: "USD",
          amountMicros: "15000000",
          invoiceId: invoiceB,
          invoiceNumber: "USD-INVOICE-B",
        },
      ]),
    );
    const voided = await success(history("kind=payment&from=2026-03-11"));
    expect(voided.items).toEqual([
      expect.objectContaining({
        amountMicros: "5000000",
        invoiceId: invoiceA,
        status: "void",
      }),
    ]);
  });

  it("keeps all ids, permissions and module state scoped", async () => {
    for (const kind of ["open_item", "document", "payment"]) {
      expect(
        (await history(`kind=${kind}`, { actor: "viewer" })).statusCode,
      ).toBe(403);
      for (const id of [siblingPartnerId, foreignPartnerId, randomUUID()]) {
        const denied = await history(`kind=${kind}`, { id });
        expect(denied.statusCode).toBe(404);
        expect(denied.json()).toMatchObject({
          error: { code: "PARTNER_NOT_FOUND" },
        });
      }
    }
    expect(
      (await success(history("kind=payment", { id: otherPartnerId }))).items,
    ).toEqual([]);
    expect(
      (await history("kind=payment", { projectId: foreign })).statusCode,
    ).toBe(404);
    const off = await history("kind=document", { projectId: disabled });
    expect(off.statusCode).toBe(404);
    expect(off.json()).toMatchObject({ error: { code: "MODULE_DISABLED" } });
    for (const input of [
      "kind=payment&limit=101",
      "kind=payment&from=2026-03-31&through=2026-03-01",
      "kind=document&afterDate=2026-03-01",
      "kind=document&from=2026-02-31",
    ])
      expect((await history(input)).statusCode).toBe(400);

    const membership = {
      projectId: primary,
      userId: people.get("editor")!.id,
      moduleId: "finance",
    };
    await authDb.projectMemberModuleRole.create({
      data: { ...membership, workspaceId, role: "viewer" },
    });
    try {
      expect(
        (await history("kind=payment", { actor: "editor" })).statusCode,
      ).toBe(403);
      const native = await app.inject({
        method: "GET",
        url: `/api/projects/${primary}/finance/invoices/${invoiceA}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: people.get("editor")!.cookie,
        },
      });
      expect(native.statusCode).toBe(403);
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
      expect((await history("kind=document")).statusCode).toBe(403);
    } finally {
      setEntitlementsResolver();
    }
  });
  it("allocates separate immutable Finance party numbers and preserves the ledger", async () => {
    const { id: first } = await party(
      workspaceId,
      primary,
      "Accounting party A",
    );
    const { id: second } = await party(
      workspaceId,
      primary,
      "Accounting party B",
    );
    const { id: legacy } = await party(
      workspaceId,
      primary,
      "Accounting party C",
    );
    const request = (
      method: "GET" | "POST",
      id: string,
      payload?: object,
      actor: Actor = "owner",
      projectId = primary,
    ) =>
      app.inject({
        method,
        url: `/api/projects/${projectId}/finance/partners/${id}/accounting-numbers`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: people.get(actor)!.cookie,
        },
        payload,
      });
    const accounts = () =>
      scoped(workspaceId, primary, async (tx) => ({
        invoices: await tx.financeInvoice.count({
          where: { projectId: primary },
        }),
        entries: await tx.financeJournalEntry.count({
          where: { projectId: primary },
        }),
        payments: await tx.financePayment.count({
          where: { projectId: primary },
        }),
      }));
    const before = await accounts();

    expect((await request("GET", first, undefined, "editor")).json()).toEqual({
      debtor: null,
      creditor: null,
    });
    expect(
      (await request("POST", first, { kind: "debtor" }, "editor")).statusCode,
    ).toBe(403);
    expect((await request("GET", first, undefined, "viewer")).statusCode).toBe(
      403,
    );
    expect((await request("GET", siblingPartnerId)).statusCode).toBe(404);
    expect((await request("GET", foreignPartnerId)).statusCode).toBe(404);
    expect(
      (await request("GET", first, undefined, "owner", disabled)).statusCode,
    ).toBe(404);
    expect(
      (await request("POST", first, { kind: "debtor", code: "?" })).statusCode,
    ).toBe(400);

    const migrated = await request("POST", legacy, {
      kind: "debtor",
      code: "d-000042",
    });
    expect(migrated.statusCode, migrated.body).toBe(200);
    expect(migrated.json()).toEqual({ debtor: "D-000042", creditor: null });

    const assigned = await Promise.all(
      [first, second].map((id) => request("POST", id, { kind: "debtor" })),
    );
    expect(assigned.map((response) => response.statusCode)).toEqual([200, 200]);
    expect(assigned.map((response) => response.json().debtor).sort()).toEqual([
      "D-000043",
      "D-000044",
    ]);
    const firstNumber = assigned[0]!.json().debtor;
    expect(
      (await request("POST", first, { kind: "debtor" })).json().debtor,
    ).toBe(firstNumber);
    expect(
      (await request("POST", first, { kind: "debtor", code: "NEW-IDENTIFIER" }))
        .statusCode,
    ).toBe(409);
    expect(
      (
        await request("POST", second, { kind: "creditor", code: "000012" })
      ).json().creditor,
    ).toBe("000012");
    expect(
      (await request("POST", first, { kind: "creditor", code: "000012" }))
        .statusCode,
    ).toBe(409);
    expect((await request("POST", first, { kind: "creditor" })).json()).toEqual(
      { debtor: firstNumber, creditor: "C-000001" },
    );
    const read = await request("GET", first, undefined, "editor");
    expect(read.headers["cache-control"]).toBe("private, no-store");
    expect(read.json()).toEqual({ debtor: firstNumber, creditor: "C-000001" });

    const events = await scoped(workspaceId, primary, (tx) =>
      tx.auditEvent.findMany({
        where: { resourceId: first, action: "finance.party_number.assigned" },
        select: { metadata: true },
      }),
    );
    expect(events.map(({ metadata }) => metadata)).toEqual(
      expect.arrayContaining([{ kind: "debtor" }, { kind: "creditor" }]),
    );
    expect(events).toHaveLength(2);
    expect(await accounts()).toEqual(before);
  });
});
