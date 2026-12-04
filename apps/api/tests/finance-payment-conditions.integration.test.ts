import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { makeAuth } from "../src/auth.ts";
import { buildServer } from "../src/server.ts";
import { resolvePaymentCondition } from "../src/modules/finance/contract.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";

const actors = ["owner", "editor", "viewer"] as const;
type Actor = (typeof actors)[number];
const method = {
  kind: "method",
  code: "transfer",
  name: "Bank transfer",
  validFrom: null,
  validUntil: null,
};
const term = {
  kind: "term",
  code: "NET30",
  name: "Net 30",
  validFrom: "2028-02-01",
  validUntil: "2028-03-01",
  dueDays: 30,
  discount: { days: 0, basisPoints: 150 },
};

describe.skipIf(
  !process.env.TEST_DATABASE_URL || !process.env.TEST_AUTH_DATABASE_URL,
)("AP02.4 payment conditions", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  const people = new Map<Actor, { id: string; cookie: string }>();
  const workspaces: string[] = [];
  let workspaceId: string;
  let primary: string;
  let sibling: string;
  let disabled: string;
  let foreign: string;
  let foreignMethodId: string;

  function request(
    actor: Actor,
    httpMethod: "GET" | "POST" | "PATCH" | "DELETE",
    suffix = "",
    payload?: object,
    projectId = primary,
  ) {
    return app.inject({
      method: httpMethod,
      url: `/api/projects/${projectId}/finance/payment-conditions${suffix}`,
      headers: {
        origin: process.env.APP_ORIGIN!,
        cookie: people.get(actor)!.cookie,
      },
      ...(payload ? { payload } : {}),
    });
  }
  function reference(
    projectId: string,
    id: string,
    kind: "method" | "term",
    on: string,
  ) {
    const scope: Scope = {
      workspaceId,
      projectId,
      userId: people.get("owner")!.id,
      role: "owner",
    };
    return scoped(workspaceId, projectId, (tx) =>
      resolvePaymentCondition(tx, scope, { id, kind, on }),
    );
  }

  beforeAll(async () => {
    Object.assign(process.env, {
      ORBIT_MODULES: "true",
      ORBIT_MODULE_ROLES: "true",
      ORBIT_FINANCE: "true",
      ORBIT_SALES: "true",
      ORBIT_CRM: "false",
      ORBIT_ENTITLEMENT_MODE: "internal",
      EXECUTION_MODE: "test",
      ENABLE_EXTERNAL_WRITES: "false",
    });
    app = await buildServer();
    for (const [index, actor] of actors.entries()) {
      const email = `finance-terms-${randomUUID()}@example.invalid`;
      const password = randomBytes(24).toString("base64url");
      const { user } = await makeAuth().api.signUpEmail({
        body: { email, password, name: `Synthetic finance ${actor}` },
      });
      const response = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        remoteAddress: `198.18.96.${index + 20}`,
        headers: { origin: process.env.APP_ORIGIN! },
        payload: { email, password },
      });
      expect(response.statusCode).toBe(200);
      const set = response.headers["set-cookie"];
      people.set(actor, {
        id: user.id,
        cookie: (Array.isArray(set) ? set : [set])
          .map((value) => value!.split(";")[0])
          .join("; "),
      });
    }
    const workspace = await authDb.workspace.create({
      data: {
        name: "Synthetic payment definitions",
        members: {
          create: [...people].map(([role, { id }]) => ({
            userId: id,
            role: role === "owner" ? "owner" : "viewer",
          })),
        },
      },
    });
    workspaceId = workspace.id;
    workspaces.push(workspaceId);
    async function project(
      name: string,
      enabled: boolean,
      workspace = workspaceId,
    ) {
      const { id } = await authDb.project.create({
        data: {
          workspaceId: workspace,
          name,
          ...(workspace === workspaceId
            ? {
                members: {
                  create: (["editor", "viewer"] as const).map((role) => ({
                    userId: people.get(role)!.id,
                    role,
                  })),
                },
              }
            : {}),
        },
      });
      await scoped(workspace, id, (tx) =>
        tx.projectModule.create({
          data: {
            workspaceId: workspace,
            projectId: id,
            moduleId: "finance",
            moduleVersion: "1.0.0",
            enabled,
          },
        }),
      );
      return id;
    }
    primary = await project("Payment methods", true);
    sibling = await project("Other definitions", true);
    disabled = await project("Finance disabled", false);
    const other = await authDb.workspace.create({
      data: { name: "Other workspace" },
    });
    workspaces.push(other.id);
    foreign = await project("Foreign definitions", true, other.id);
    foreignMethodId = randomUUID();
    await scoped(other.id, foreign, (tx) =>
      tx.financePaymentCondition.create({
        data: {
          workspaceId: other.id,
          projectId: foreign,
          id: foreignMethodId,
          kind: "method",
          code: "FOREIGN",
          name: "Foreign method",
        },
      }),
    );
  });

  afterAll(async () => {
    setEntitlementsResolver();
    await app?.close();
    await authDb.workspace.deleteMany({ where: { id: { in: workspaces } } });
    await authDb.user.deleteMany({
      where: { id: { in: [...people.values()].map(({ id }) => id) } },
    });
  });

  it("authorizes Finance reads and reserves mutations for an owner", async () => {
    expect((await request("editor", "GET", "?kind=method")).statusCode).toBe(
      200,
    );
    expect((await request("viewer", "GET", "?kind=method")).statusCode).toBe(
      403,
    );
    expect((await request("editor", "POST", "", method)).statusCode).toBe(403);
    expect(
      (await request("owner", "GET", "?kind=method", undefined, disabled))
        .statusCode,
    ).toBe(404);
    expect(
      (await request("owner", "GET", "?kind=method", undefined, foreign))
        .statusCode,
    ).toBe(404);
    setEntitlementsResolver(() => ({
      ...defaultEntitlements(),
      modulesAllowed: new Set(["marketing"]),
    }));
    try {
      expect((await request("owner", "GET", "?kind=method")).statusCode).toBe(
        403,
      );
    } finally {
      setEntitlementsResolver();
    }
  });

  it("validates strict method and term data before writes", async () => {
    for (const bad of [
      { ...method, code: "invalid code" },
      { ...method, dueDays: 2 },
      { ...term, validFrom: "2028-02-30" },
      { ...term, validUntil: "2028-01-31" },
      { ...term, dueDays: 1.5 },
      { ...term, dueDays: 366 },
      { ...term, discount: { days: 31, basisPoints: 200 } },
      { ...term, discount: { days: 1, basisPoints: 0 } },
      { ...term, discount: { days: 1, basisPoints: 10001 } },
      { ...term, discount: { days: 1 } },
      { ...term, workspaceId },
    ])
      expect((await request("owner", "POST", "", bad)).statusCode).toBe(400);
    expect(
      (
        await request("owner", "POST", "", {
          ...term,
          code: "PAY_NOW",
          dueDays: 0,
          discount: null,
        })
      ).statusCode,
    ).toBe(200);
  });

  it("keeps codes unique and supports scoped persistence with no hard delete", async () => {
    const [created, duplicate] = (
      await Promise.all([
        request("owner", "POST", "", method),
        request("owner", "POST", "", method),
      ])
    ).sort((a, b) => a.statusCode - b.statusCode);
    expect(created!.statusCode).toBe(200);
    const { id } = created!.json();
    expect(created!.json()).toMatchObject({
      kind: "method",
      code: "TRANSFER",
      version: 1,
    });
    expect(created!.json()).not.toHaveProperty("workspaceId");
    expect(duplicate!.statusCode).toBe(409);
    expect(
      (await request("owner", "POST", "", method, sibling)).statusCode,
    ).toBe(200);
    expect(
      (
        await request(
          "owner",
          "PATCH",
          `/${id}`,
          {
            kind: "method",
            name: "Sibling replacement",
            version: 1,
            validFrom: null,
            validUntil: null,
          },
          sibling,
        )
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await request("owner", "POST", `/${foreignMethodId}/archive`, {
          version: 1,
        })
      ).statusCode,
    ).toBe(404);
    expect((await request("owner", "DELETE", `/${id}`)).statusCode).toBe(404);
    const [row, foreignRows] = await scoped(
      workspaceId,
      primary,
      async (tx) => [
        await tx.financePaymentCondition.findUnique({ where: { id } }),
        await tx.financePaymentCondition.findMany({
          where: { id: foreignMethodId },
        }),
      ],
    );
    expect(row?.code).toBe("TRANSFER");
    expect(foreignRows).toEqual([]);
  });

  it("resolves inclusive UTC calendar dates, returns scoped snapshots, and retains versions after archive", async () => {
    const created = await request("owner", "POST", "", term);
    expect(created.statusCode).toBe(200);
    const { id } = created.json();
    const snapshot = await reference(primary, id, "term", "2028-02-29");
    expect(snapshot).toMatchObject({
      name: "Net 30",
      version: 1,
      dueOn: "2028-03-30",
      discountUntil: "2028-02-29",
    });
    await expect(
      reference(primary, id, "term", "2028-02-01"),
    ).resolves.toMatchObject({ dueOn: "2028-03-02" });
    await expect(
      reference(primary, id, "term", "2028-03-01"),
    ).resolves.toMatchObject({ dueOn: "2028-03-31" });
    await expect(
      reference(primary, id, "term", "2028-03-02"),
    ).rejects.toMatchObject({ code: "PAYMENT_CONDITION_UNAVAILABLE" });
    await expect(
      reference(primary, id, "method", "2028-02-29"),
    ).rejects.toMatchObject({ code: "PAYMENT_CONDITION_KIND_MISMATCH" });
    await expect(
      reference(sibling, id, "term", "2028-02-29"),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      reference(disabled, id, "term", "2028-02-29"),
    ).rejects.toMatchObject({ status: 404 });
    const { code: _, ...fields } = term;
    const save = await request("owner", "PATCH", `/${id}`, {
      ...fields,
      version: 1,
      dueDays: 10,
    });
    expect(save.statusCode).toBe(200);
    expect(save.json()).toMatchObject({ version: 2, dueDays: 10 });
    const stale = await request("owner", "PATCH", `/${id}`, {
      ...fields,
      version: 1,
      dueDays: 15,
    });
    expect(stale.statusCode).toBe(409);
    const archive = await request("owner", "POST", `/${id}/archive`, {
      version: 2,
    });
    expect(archive.statusCode).toBe(200);
    expect(archive.json()).toMatchObject({
      version: 3,
      archivedAt: expect.any(String),
    });
    expect(
      (await request("owner", "GET", "?kind=term")).json().items,
    ).not.toContainEqual(expect.objectContaining({ id }));
    expect(
      (await request("owner", "GET", "?kind=term&includeArchived=true")).json()
        .items,
    ).toContainEqual(expect.objectContaining({ id, version: 3 }));
    expect((await request("owner", "POST", "", term)).statusCode).toBe(409);
    await expect(
      reference(primary, id, "term", "2028-02-29"),
    ).rejects.toMatchObject({ code: "PAYMENT_CONDITION_UNAVAILABLE" });
    expect(snapshot).toMatchObject({ version: 1, dueOn: "2028-03-30" });
  });

  it("freezes explicit Sales revisions and derives due dates without live Finance reads at issue", async () => {
    const tenant = { workspaceId, projectId: sibling };
    const { company, issuer } = await scoped(
      workspaceId,
      sibling,
      async (tx) => {
        await tx.projectModule.create({
          data: {
            ...tenant,
            moduleId: "sales",
            moduleVersion: "2.0.0",
            enabled: true,
          },
        });
        const partner = await tx.financeCounterparty.create({
          data: {
            ...tenant,
            id: randomUUID(),
            name: "Synthetic terms customer",
            normalizedName: "synthetic terms customer",
            roles: ["customer"],
          },
        });
        const company = await tx.crmCompany.create({
          data: {
            ...tenant,
            id: randomUUID(),
            externalKey: "synthetic-terms-customer",
            name: partner.name,
            counterpartyId: partner.id,
          },
        });
        const issuer = await tx.financeIssuerRelease.create({
          data: {
            ...tenant,
            id: randomUUID(),
            profileVersion: 1,
            snapshot: { legalName: "Synthetic issuer" },
            approvedBy: people.get("owner")!.id,
          },
        });
        return { company, issuer };
      },
    );
    const localMethod = await request(
      "owner",
      "POST",
      "",
      { ...method, code: "SALESMETHOD" },
      sibling,
    );
    expect(localMethod.statusCode).toBe(200);
    const methodId = localMethod.json().id;
    const openTerm = {
      ...term,
      code: "SALESTERMS",
      validFrom: null,
      validUntil: null,
    };
    const defined = await request("owner", "POST", "", openTerm, sibling);
    expect(defined.statusCode).toBe(200);
    const termId = defined.json().id;
    const plan = [
      { days: 0, basisPoints: 3333 },
      { days: 15, basisPoints: 3333 },
      { days: 30, basisPoints: 3334 },
    ];
    const installmentTerm = {
      ...openTerm,
      code: "INSTALLMENT-TERMS",
      discount: null,
      installments: plan,
    };
    const installed = await request(
      "owner",
      "POST",
      "",
      installmentTerm,
      sibling,
    );
    expect(installed.statusCode, installed.body).toBe(200);
    const installmentTermId = installed.json().id;
    for (const bad of [
      {
        installments: [
          { days: 0, basisPoints: 5000 },
          { days: 30, basisPoints: 4999 },
        ],
      },
      {
        installments: [
          { days: 30, basisPoints: 5000 },
          { days: 30, basisPoints: 5000 },
        ],
      },
      { dueDays: 29 },
      { discount: { days: 5, basisPoints: 100 } },
    ]) {
      expect(
        (
          await request(
            "owner",
            "POST",
            "",
            { ...installmentTerm, ...bad, code: "BAD-PLAN" },
            sibling,
          )
        ).statusCode,
      ).toBe(400);
    }
    const {
      code: _installmentCode,
      installments: _plan,
      ...legacyFields
    } = installmentTerm;
    const legacyUpdate = await request(
      "owner",
      "PATCH",
      `/${installmentTermId}`,
      { ...legacyFields, name: "Installments renamed", version: 1 },
      sibling,
    );
    expect(legacyUpdate.statusCode, legacyUpdate.body).toBe(200);
    expect(legacyUpdate.json().installments).toEqual(plan);
    const sales = (suffix: string, payload: object) =>
      app.inject({
        method: "POST",
        url: `/api/projects/${sibling}/finance/sales/${suffix}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: people.get("editor")!.cookie,
        },
        payload,
      });
    const offer = {
      companyId: company.id,
      externalKey: "synthetic-ap02-terms",
      revision: 1,
      snapshot: {
        businessType: "B2B",
        currency: "EUR",
        recipient: {
          name: company.name,
          address: "1 Example Road",
          country: "DE",
        },
        lines: [
          {
            quantity: 3,
            unitNet: "12.00",
            description: "Synthetic manual service",
            taxBasisPoints: 1900,
          },
        ],
      },
    };
    expect(
      (
        await sales("offers", {
          ...offer,
          paymentConditions: { methodId: foreignMethodId },
        })
      ).statusCode,
    ).toBe(404);
    const input = { ...offer, paymentConditions: { methodId, termId } };
    const draft = await sales("offers", input);
    expect(draft.statusCode).toBe(200);
    expect(draft.json().snapshot.paymentConditions).toMatchObject({
      method: { id: methodId, version: 1 },
      term: { id: termId, version: 1, dueDays: 30 },
    });
    const { code: _, ...fields } = openTerm;
    expect(
      (
        await request(
          "owner",
          "PATCH",
          `/${termId}`,
          { ...fields, version: 1, dueDays: 5 },
          sibling,
        )
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await request(
          "owner",
          "POST",
          `/${termId}/archive`,
          { version: 2 },
          sibling,
        )
      ).statusCode,
    ).toBe(200);
    const installmentsOffer = await sales("offers", {
      ...offer,
      externalKey: "synthetic-ap02-installments",
      paymentConditions: { termId: installmentTermId },
    });
    expect(installmentsOffer.statusCode, installmentsOffer.body).toBe(200);
    expect(
      installmentsOffer.json().snapshot.paymentConditions.term.installments,
    ).toEqual(plan);
    const planUpdated = await request(
      "owner",
      "PATCH",
      `/${installmentTermId}`,
      {
        ...legacyFields,
        version: 2,
        installments: [
          { days: 10, basisPoints: 5000 },
          { days: 30, basisPoints: 5000 },
        ],
      },
      sibling,
    );
    expect(planUpdated.statusCode, planUpdated.body).toBe(200);
    const planOfferId = installmentsOffer.json().id;
    expect((await sales(`offers/${planOfferId}/accept`, {})).statusCode).toBe(
      200,
    );
    const planOrder = await sales(`offers/${planOfferId}/order`, {});
    expect(planOrder.statusCode).toBe(200);
    const planDelivery = await sales(`orders/${planOrder.json().id}/deliver`, {
      externalKey: "installment-invoice",
      deliveredOn: "2028-02-29",
      lines: [{ lineId: planOrder.json().lines[0].id, quantity: 1 }],
    });
    expect(planDelivery.statusCode).toBe(200);

    const replay = await sales("offers", input);
    expect(replay.statusCode).toBe(200);
    expect(replay.json().id).toBe(draft.json().id);
    expect(
      (await sales("offers", { ...input, paymentConditions: { termId } }))
        .statusCode,
    ).toBe(409);
    const next = await sales("offers", { ...offer, revision: 2 });
    expect(next.statusCode).toBe(200);
    expect(next.json().snapshot.paymentConditions.term).toMatchObject({
      version: 1,
      dueDays: 30,
    });
    const revisionId = next.json().id;
    expect((await sales(`offers/${revisionId}/accept`, {})).statusCode).toBe(
      200,
    );
    const order = await sales(`offers/${revisionId}/order`, {});
    expect(order.statusCode).toBe(200);
    const {
      id: orderId,
      lines: [{ id: lineId }],
    } = order.json();
    await scoped(workspaceId, sibling, (tx) =>
      tx.projectModule.updateMany({
        where: { projectId: sibling, moduleId: "finance" },
        data: { enabled: false },
      }),
    );
    try {
      expect(
        (
          await sales("offers", {
            ...input,
            externalKey: "synthetic-ap02-terms-unavailable",
          })
        ).statusCode,
      ).toBe(404);
      async function deliver(externalKey: string) {
        const delivered = await sales(`orders/${orderId}/deliver`, {
          externalKey,
          deliveredOn: "2028-02-29",
          lines: [{ lineId, quantity: 1 }],
        });
        expect(delivered.statusCode).toBe(200);
        return `deliveries/${delivered.json().id}/issue`;
      }
      const first = await deliver("local-term-due-date");
      const issue = {
        issuerReleaseId: issuer.id,
        issueDate: "2028-02-29",
        confirmed: true,
      };
      const planPath = `deliveries/${planDelivery.json().id}/issue`;
      const mismatched = await sales(planPath, {
        ...issue,
        dueDate: "2028-03-29",
      });
      expect(mismatched.statusCode, mismatched.body).toBe(409);
      const issuedPlan = await sales(planPath, issue);
      expect(issuedPlan.statusCode, issuedPlan.body).toBe(200);
      const schedule = [
        { dueOn: "2028-02-29", amount: "4.75" },
        { dueOn: "2028-03-15", amount: "4.76" },
        { dueOn: "2028-03-30", amount: "4.77" },
      ];
      expect(issuedPlan.json().snapshot.installments).toEqual(schedule);
      expect(
        issuedPlan.json().snapshot.paymentConditions.term.installments,
      ).toEqual(plan);
      expect((await sales(planPath, issue)).json().id).toBe(
        issuedPlan.json().id,
      );
      const issued = await sales(first, issue);
      expect(issued.statusCode).toBe(200);
      expect(issued.json().snapshot).toMatchObject({
        dueDate: "2028-03-30",
        dueDateSource: "term",
        discountUntil: "2028-02-29",
        paymentConditions: { term: { version: 1 }, method: { version: 1 } },
      });
      const invoiceId = issued.json().id;
      function readSales(suffix: string, actor: Actor = "editor") {
        return app.inject({
          method: "GET",
          url: `/api/projects/${sibling}/finance/sales/${suffix}`,
          headers: { cookie: people.get(actor)!.cookie },
        });
      }
      for (const [kind, id] of [
        ["offer", revisionId],
        ["order", orderId],
        ["invoice", invoiceId],
      ]) {
        const document = await readSales(`records/${kind}/${id}`);
        expect(document.statusCode).toBe(200);
        expect(document.headers["cache-control"]).toBe("private, no-store");
        expect(document.json().earlyPaymentDiscount).toEqual({
          days: 0,
          basisPoints: 150,
          ...(kind === "invoice" ? { until: "2028-02-29" } : {}),
        });
      }
      const planRead = await readSales(
        `records/invoice/${issuedPlan.json().id}`,
      );
      expect(planRead.json().installments).toEqual(schedule);
      const planPdf = await readSales(`invoices/${issuedPlan.json().id}/pdf`);
      expect(planPdf.statusCode).toBe(200);
      expect(planPdf.rawPayload.toString("latin1")).toContain(
        "Installment 1: 4.75 EUR / 2028-02-29",
      );
      const denied = await readSales(`records/invoice/${invoiceId}`, "viewer");
      expect(denied.statusCode).toBe(403);
      const pdf = await readSales(`invoices/${invoiceId}/pdf`);
      expect(pdf.statusCode).toBe(200);
      expect(pdf.headers["content-type"]).toBe("application/pdf");
      expect(pdf.rawPayload.toString("latin1")).toContain(
        "Early-payment discount 1.5% until 2028-02-29",
      );
      expect((await sales(first, issue)).json().id).toBe(invoiceId);
      expect(
        (await sales(first, { ...issue, dueDate: "2028-03-30" })).statusCode,
      ).toBe(409);
      const override = await sales(await deliver("local-explicit-due-date"), {
        ...issue,
        dueDate: "2028-03-20",
      });
      expect(override.statusCode).toBe(200);
      expect(override.json().snapshot).toMatchObject({
        dueDate: "2028-03-20",
        dueDateSource: "explicit",
        paymentConditions: { term: { version: 1, dueDays: 30 } },
      });
    } finally {
      await scoped(workspaceId, sibling, (tx) =>
        tx.projectModule.updateMany({
          where: { projectId: sibling, moduleId: "finance" },
          data: { enabled: true },
        }),
      );
    }
  });

  it("uses scoped customer defaults and explicit overrides before freezing the accepted offer", async () => {
    const tenant = { workspaceId, projectId: primary };
    const { partner, company, issuer } = await scoped(
      workspaceId,
      primary,
      async (tx) => {
        await tx.projectModule.create({
          data: {
            ...tenant,
            moduleId: "sales",
            moduleVersion: "2.0.0",
            enabled: true,
          },
        });
        const partner = await tx.financeCounterparty.create({
          data: {
            ...tenant,
            id: randomUUID(),
            name: "Synthetic default customer",
            normalizedName: "synthetic default customer",
            roles: ["customer", "supplier"],
          },
        });
        const company = await tx.crmCompany.create({
          data: {
            ...tenant,
            id: randomUUID(),
            externalKey: "synthetic-default-company",
            name: partner.name,
            counterpartyId: partner.id,
          },
        });
        const issuer = await tx.financeIssuerRelease.create({
          data: {
            ...tenant,
            id: randomUUID(),
            profileVersion: 1,
            snapshot: { legalName: "Synthetic default issuer" },
            approvedBy: people.get("owner")!.id,
          },
        });
        return { partner, company, issuer };
      },
    );
    await authDb.projectMemberModuleRole.create({
      data: {
        ...tenant,
        moduleId: "finance",
        userId: people.get("editor")!.id,
        role: "none",
      },
    });
    const definedMethod = await request("owner", "POST", "", {
      ...method,
      code: "DEFAULTMETHOD",
      name: "Customer default transfer",
    });
    const openTerm = {
      ...term,
      code: "DEFAULTTERMS",
      validFrom: null,
      validUntil: null,
    };
    const definedTerm = await request("owner", "POST", "", openTerm);
    expect(definedMethod.statusCode).toBe(200);
    expect(definedTerm.statusCode).toBe(200);
    const methodId = definedMethod.json().id;
    const termId = definedTerm.json().id;
    const future = await request("owner", "POST", "", {
      ...method,
      code: "DEFAULTFUTURE",
      validFrom: "2099-01-01",
    });
    expect(future.statusCode).toBe(200);
    const ctx = (
      httpMethod: "GET" | "POST" | "PATCH",
      path: string,
      payload?: object,
      actor: Actor = "editor",
    ) =>
      app.inject({
        method: httpMethod,
        url: `/api/projects/${primary}/${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: people.get(actor)!.cookie,
        },
        ...(payload ? { payload } : {}),
      });
    const sales = (suffix: string, payload: object) =>
      ctx("POST", `finance/sales/${suffix}`, payload);
    expect((await request("editor", "GET", "?kind=method")).statusCode).toBe(
      404,
    );
    const options = await ctx(
      "GET",
      `sales/customer-condition-options?kind=method&q=DEFAULT&currentId=${foreignMethodId}`,
    );
    expect(options.statusCode).toBe(200);
    expect(options.headers["cache-control"]).toBe("private, no-store");
    expect(options.json()).toMatchObject({
      currencies: expect.arrayContaining(["CHF"]),
      payment: {
        current: null,
        items: [
          {
            id: methodId,
            code: "DEFAULTMETHOD",
            name: "Customer default transfer",
          },
        ],
      },
    });
    expect(
      (
        await ctx(
          "GET",
          "sales/customer-condition-options?kind=method",
          undefined,
          "viewer",
        )
      ).statusCode,
    ).toBe(403);
    const created = await ctx("POST", "sales/customers", {
      partnerId: partner.id,
      defaultCurrency: "CHF",
      defaultPaymentMethodId: methodId,
      defaultPaymentTermId: termId,
    });
    expect(created.statusCode).toBe(200);
    const customerId = created.json().id;
    const update = (payload: object) =>
      ctx("PATCH", `sales/customers/${customerId}`, payload);
    const expectedDefaults = {
      defaultCurrency: "CHF",
      defaultPaymentMethodId: methodId,
      defaultPaymentTermId: termId,
    };
    expect(created.json()).toMatchObject(expectedDefaults);
    const defaults = await ctx(
      "GET",
      `sales/offer-defaults?companyId=${company.id}`,
    );
    expect(defaults.statusCode).toBe(200);
    expect(defaults.json()).toEqual(expectedDefaults);
    expect(
      (await update({ version: 1, defaultPaymentMethodId: foreignMethodId }))
        .statusCode,
    ).toBe(404);
    expect(
      (await update({ version: 1, defaultPaymentTermId: methodId })).statusCode,
    ).toBe(422);
    const draftInput = {
      companyId: company.id,
      externalKey: "synthetic-profile-default-offer",
      revision: 1,
      snapshot: {
        businessType: "B2B",
        recipient: {
          name: company.name,
          address: "1 Example Road",
          country: "DE",
        },
        lines: [
          {
            quantity: 1,
            unitNet: "12.00",
            description: "Synthetic service",
            taxBasisPoints: 1900,
          },
        ],
      },
    };
    const first = await sales("offers", draftInput);
    expect(first.statusCode).toBe(200);
    expect(first.json().snapshot).toMatchObject({
      currency: "CHF",
      paymentConditions: {
        method: { id: methodId, version: 1 },
        term: {
          id: termId,
          version: 1,
          dueDays: 30,
          discount: { days: 0, basisPoints: 150 },
        },
      },
    });
    const explicit = await sales("offers", {
      ...draftInput,
      externalKey: "synthetic-profile-override-offer",
      snapshot: { ...draftInput.snapshot, currency: "USD" },
      paymentConditions: { methodId },
    });
    expect(explicit.statusCode).toBe(200);
    expect(explicit.json().snapshot).toMatchObject({
      currency: "USD",
      paymentConditions: { method: { id: methodId } },
    });
    expect(explicit.json().snapshot.paymentConditions).not.toHaveProperty(
      "term",
    );
    expect(
      (await update({ version: 1, defaultCurrency: "GBP" })).statusCode,
    ).toBe(200);
    const { code: _, ...fields } = openTerm;
    expect(
      (
        await request("owner", "PATCH", `/${termId}`, {
          ...fields,
          version: 1,
          dueDays: 5,
        })
      ).statusCode,
    ).toBe(200);
    const newOffer = await sales("offers", {
      ...draftInput,
      externalKey: "synthetic-profile-new-default-offer",
    });
    expect(newOffer.statusCode).toBe(200);
    expect(newOffer.json().snapshot).toMatchObject({
      currency: "GBP",
      paymentConditions: { term: { id: termId, version: 2, dueDays: 5 } },
    });
    expect((await sales("offers", draftInput)).json().snapshot).toEqual(
      first.json().snapshot,
    );
    expect(
      (await request("owner", "POST", `/${termId}/archive`, { version: 2 }))
        .statusCode,
    ).toBe(200);
    const archivedOptions = await ctx(
      "GET",
      `sales/customer-condition-options?kind=term&currentId=${termId}`,
    );
    expect(archivedOptions.statusCode).toBe(200);
    expect(archivedOptions.json().payment.current).toBeNull();
    expect(archivedOptions.json().payment.items).not.toContainEqual(
      expect.objectContaining({ id: termId }),
    );
    expect(
      (
        await sales("offers", {
          ...draftInput,
          externalKey: "synthetic-profile-archived-condition",
        })
      ).statusCode,
    ).toBe(409);

    const changeFinance = (enabled: boolean) =>
      scoped(workspaceId, primary, (tx) =>
        tx.projectModule.updateMany({
          where: { projectId: primary, moduleId: "finance" },
          data: { enabled },
        }),
      );
    await changeFinance(false);
    try {
      expect(
        (await ctx("GET", "sales/customer-condition-options?kind=term")).json()
          .payment,
      ).toBeNull();
      const revision = await sales("offers", { ...draftInput, revision: 2 });
      expect(revision.statusCode).toBe(200);
      expect(revision.json().snapshot).toEqual(first.json().snapshot);
      const offerId = revision.json().id;
      expect((await sales(`offers/${offerId}/accept`, {})).statusCode).toBe(
        200,
      );
      const order = await sales(`offers/${offerId}/order`, {});
      expect(order.statusCode).toBe(200);
      const delivery = await sales(`orders/${order.json().id}/deliver`, {
        externalKey: "default-offer-delivery",
        deliveredOn: "2028-02-29",
        lines: [{ lineId: order.json().lines[0].id, quantity: 1 }],
      });
      expect(delivery.statusCode).toBe(200);
      const invoice = await sales(`deliveries/${delivery.json().id}/issue`, {
        issuerReleaseId: issuer.id,
        issueDate: "2028-02-29",
        confirmed: true,
      });
      expect(invoice.statusCode).toBe(200);
      expect(invoice.json().snapshot).toMatchObject({
        currency: "CHF",
        dueDate: "2028-03-30",
        discountUntil: "2028-02-29",
        paymentConditions: { term: { version: 1 }, method: { version: 1 } },
      });
      const noConditions = await sales("offers", {
        ...draftInput,
        externalKey: "synthetic-profile-clear-offer",
        paymentConditions: null,
      });
      expect(noConditions.statusCode).toBe(200);
      expect(noConditions.json().snapshot.currency).toBe("GBP");
      expect(noConditions.json().snapshot).not.toHaveProperty(
        "paymentConditions",
      );
      expect(
        (
          await update({
            version: 2,
            defaultPaymentMethodId: null,
            defaultPaymentTermId: null,
          })
        ).statusCode,
      ).toBe(200);
    } finally {
      await changeFinance(true);
    }
  });

  it("paginates ordered definitions after applying kind and scope", async () => {
    await scoped(workspaceId, sibling, (tx) =>
      tx.financePaymentCondition.createMany({
        data: Array.from({ length: 28 }, (_, n) => ({
          id: randomUUID(),
          workspaceId,
          projectId: sibling,
          kind: "method",
          code: `PAGE${String(n).padStart(2, "0")}`,
          name: "Synthetic definition",
        })),
      }),
    );
    const first = (
      await request("owner", "GET", "?kind=method", undefined, sibling)
    ).json();
    const rest = (
      await request(
        "owner",
        "GET",
        `?kind=method&after=${first.next}`,
        undefined,
        sibling,
      )
    ).json();
    expect(first.items).toHaveLength(25);
    expect(rest.items.length).toBeGreaterThanOrEqual(3);
    expect(rest.next).toBeNull();
    const allCodes = [...first.items, ...rest.items].map(({ code }) => code);
    expect(allCodes).toEqual([...new Set(allCodes)].sort());
  });
});
