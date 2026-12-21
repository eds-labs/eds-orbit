import { postIssuedDocument } from "../src/modules/finance/contract.ts";
import {
  fulfilmentReference,
  handoffIssuedInvoice,
  listFulfilments,
  shipmentRegulatoryItems,
} from "../src/modules/sales/contract.ts";
import { createCounterparty } from "../src/modules/crm/contract.ts";
import { listSalesOrders } from "../src/modules/sales/order-list.ts";
import { listPartnerHistory } from "../src/modules/sales/partner-history.ts";
import { readSalesRecord } from "../src/modules/sales/record.ts";
import { changePartnerMaster } from "../src/modules/crm/partner-master.ts";
import { reconcilePaymentNotice } from "../src/modules/finance/payment-notices.ts";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { extractDocument } from "../../../packages/knowledge/src/extract.ts";
import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import {
  authDb,
  scoped,
  closeDatabase,
  type DbTx,
} from "../../../packages/db/src/index.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import { salesInvoiceListView } from "../../../packages/schemas/src/sales-invoice-list.ts";
import { makeAuth } from "../src/auth.ts";
import { buildServer } from "../src/server.ts";
import { CLIENT_IP_HEADER } from "../src/client-ip.ts";
import { saveCompanyData } from "../src/platform/management/company-data.ts";
import { emptyCompanyProfile } from "../../../packages/schemas/src/project-company-data.ts";
import { applyFinanceTemplate } from "../src/modules/finance/setup.ts";
import { createInvoice } from "../src/modules/finance/invoices.ts";
import { recordPayment } from "../src/modules/finance/payments.ts";
import { invoiceDetail } from "../src/modules/finance/queries.ts";
import { setManualRate } from "../src/modules/finance/fx.ts";
import * as sales from "../src/modules/finance/sales/service.ts";
import * as contracts from "../src/modules/finance/contracts.ts";
import * as hr from "../src/modules/work/operations/personnel.ts";
import * as equipment from "../src/modules/work/operations/equipment.ts";
import * as quality from "../src/modules/work/operations/quality.ts";
import { remindContracts } from "../src/modules/finance/contract-reminders.ts";
import { remindEquipment } from "../src/modules/work/operations/reminders.ts";
import { clientRecords } from "../src/modules/finance/client-records.ts";
import { updateTask } from "../src/modules/work/tasks.ts";
import { userActor } from "../src/modules/work/common.ts";
import { readWorkSettings } from "../src/modules/work/settings.ts";
import { DomainError } from "../src/shared.ts";
import {
  createStockHold,
  expireStockHolds,
} from "../src/modules/inventory/stock-holds.ts";
import { reservationStockPositions } from "../src/modules/inventory/contract.ts";
import { searchSaleArticles } from "../src/modules/inventory/sales-article-search.ts";
import { updateLocation } from "../src/modules/inventory/warehouses.ts";

const enabled = !!process.env.TEST_DATABASE_URL;
describe.skipIf(!enabled)(
  "EOP 36 synthetic sales and operations acceptance",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    const people: Record<string, string> = {},
      cookies: Record<string, string> = {};
    let workspaceId: string,
      projectId: string,
      otherProjectId: string,
      foreignWorkspace: string,
      foreignProject: string,
      companyId: string,
      partnerId: string,
      categoryId: string,
      bankId: string,
      issuerId: string,
      documentId: string;
    const scope = (who = "owner", project = projectId): Scope => ({
      workspaceId,
      projectId: project,
      userId: people[who]!,
      role: who === "owner" ? "owner" : who === "viewer" ? "viewer" : "editor",
    });
    const run = <T>(
      fn: (tx: DbTx, s: Scope) => Promise<T>,
      who = "owner",
      project = projectId,
    ) => scoped(workspaceId, project, (tx) => fn(tx, scope(who, project)));
    const call = (
      who: string,
      method: "GET" | "POST" | "PATCH",
      path: string,
      payload?: object,
      project = projectId,
    ) =>
      app.inject({
        method,
        url: `/api/projects/${project}${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies[who] ?? "",
          [CLIENT_IP_HEADER]: `198.18.${randomBytes(1)[0]}.${(randomBytes(1)[0]! % 254) + 1}`,
        },
        ...(payload ? { payload } : {}),
      });
    const bankOne = randomUUID(),
      bankTwo = randomUUID();
    const profile = {
      ...emptyCompanyProfile,
      legalName: "Synthetic Pilot LLC",
      legalForm: "LLC",
      address: {
        ...emptyCompanyProfile.address,
        street: "1 Sample Avenue",
        city: "Test City",
        country: "US",
      },
      taxNumber: "SYNTHETIC-TAX",
      bankAccounts: [
        {
          id: bankOne,
          holder: "Synthetic Pilot LLC",
          bank: "Pilot Bank",
          kind: "local" as const,
          accountNumber: "SYNTHETIC-SELECTED",
          routingCode: "111000000",
          bic: "",
          currency: "USD",
        },
        {
          id: bankTwo,
          holder: "Private reserve",
          bank: "Private Bank",
          kind: "local" as const,
          accountNumber: "DO-NOT-RELEASE",
          routingCode: "222000000",
          bic: "",
          currency: "USD",
        },
      ],
      defaultBankAccountId: bankOne,
    };
    beforeAll(async () => {
      Object.assign(process.env, {
        ORBIT_WORK: "true",
        ORBIT_ASSETS: "true",
        ORBIT_FINANCE: "true",
        ORBIT_NOTIFICATIONS: "true",
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      });
      app = await buildServer();
      for (const name of ["owner", "manager", "employee", "viewer"]) {
        const email = `${randomUUID()}@example.invalid`,
          password = randomBytes(24).toString("base64url");
        people[name] = (
          await makeAuth().api.signUpEmail({
            body: { email, password, name: `Synthetic ${name}` },
          })
        ).user.id;
        const res = await app.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          headers: {
            origin: process.env.APP_ORIGIN!,
            [CLIENT_IP_HEADER]: `198.19.${randomBytes(1)[0]}.12`,
          },
          payload: { email, password },
        });
        expect(res.statusCode, res.body).toBe(200);
        const set = res.headers["set-cookie"];
        cookies[name] = (Array.isArray(set) ? set : [set])
          .map((x) => x!.split(";")[0])
          .join("; ");
      }
      workspaceId = (
        await authDb.workspace.create({
          data: {
            name: "EOP36 synthetic",
            members: {
              create: Object.entries(people).map(([k, userId]) => ({
                userId,
                role: k === "owner" ? "owner" : "viewer",
              })),
            },
          },
        })
      ).id;
      projectId = (
        await authDb.project.create({
          data: { workspaceId, name: "EOP36 sample cases" },
        })
      ).id;
      otherProjectId = (
        await authDb.project.create({
          data: { workspaceId, name: "EOP36 other" },
        })
      ).id;
      foreignWorkspace = (
        await authDb.workspace.create({ data: { name: "EOP36 foreign" } })
      ).id;
      foreignProject = (
        await authDb.project.create({
          data: { workspaceId: foreignWorkspace, name: "Foreign" },
        })
      ).id;
      for (const [who, userId] of Object.entries(people))
        if (who !== "owner")
          await authDb.projectMember.create({
            data: {
              workspaceId,
              projectId,
              userId,
              role: who === "viewer" ? "viewer" : "editor",
            },
          });
      await run(async (tx, s) => {
        for (const moduleId of ["finance", "work", "assets"])
          await tx.projectModule.create({
            data: {
              workspaceId,
              projectId,
              moduleId,
              enabled: true,
              moduleVersion: "1.0.0",
              settings: moduleId === "finance" ? { baseCurrency: "EUR" } : {},
            },
          });
        await applyFinanceTemplate(tx, s);
        categoryId = (
          await tx.financeCategory.findFirstOrThrow({
            where: { projectId, kind: "income" },
          })
        ).id;
        bankId = (
          await tx.financeAccount.findFirstOrThrow({
            where: { projectId, code: "1000" },
          })
        ).id;
        partnerId = (
          await tx.financeCounterparty.create({
            data: {
              id: randomUUID(),
              workspaceId,
              projectId,
              name: "Synthetic customer",
              normalizedName: "synthetic customer",
            },
          })
        ).id;
        companyId = (
          await tx.crmCompany.create({
            data: {
              id: randomUUID(),
              workspaceId,
              projectId,
              name: "Synthetic customer",
              externalKey: "customer-1",
              counterpartyId: partnerId,
            },
          })
        ).id;
        await saveCompanyData(tx, s, { version: 0, profile });
        issuerId = (
          await sales.releaseIssuer(tx, s, {
            profileVersion: 1,
            confirmed: true,
            fields: ["legalName", "legalForm", "address", "taxNumber"],
            bankAccountIds: [bankOne],
            contact: "billing@example.invalid",
          })
        ).id;
        await setManualRate(tx, s, {
          date: "2026-11-30",
          currency: "USD",
          perEur: "1.25",
        });
        documentId = (
          await tx.clientDocument.create({
            data: {
              id: randomUUID(),
              workspaceId,
              projectId,
              companyId,
              title: "Synthetic contract and instruction",
              createdBy: s.userId,
            },
          })
        ).id;
        for (const number of [1, 2]) {
          const file = await tx.file.create({
            data: {
              id: randomUUID(),
              workspaceId,
              projectId,
              moduleId: "finance",
              key: `synthetic/${randomUUID()}`,
              mime: "text/plain",
              size: 12,
              sha256: String(number).repeat(64),
              encryption: "aes-256-gcm/v1",
              createdBy: s.userId,
            },
          });
          await tx.clientDocumentVersion.create({
            data: {
              id: randomUUID(),
              workspaceId,
              projectId,
              documentId,
              number,
              fileId: file.id,
              released: true,
            },
          });
        }
      });
    }, 60000);
    afterAll(async () => {
      await app?.close();
      if (workspaceId)
        await authDb.workspace.delete({ where: { id: workspaceId } });
      if (foreignWorkspace)
        await authDb.workspace.delete({ where: { id: foreignWorkspace } });
      await authDb.user.deleteMany({
        where: { id: { in: Object.values(people) } },
      });
      await closeDatabase();
    });
    it("pins a reviewed offer through purchase, order, delivery and invoice while native prices change", async () => {
      Object.assign(process.env, {
        ORBIT_SALES: "true",
        ORBIT_INVENTORY: "true",
        ORBIT_PURCHASING: "true",
        ORBIT_INTERNAL_PURCHASING_WORKSPACE_ID: workspaceId,
      });
      await run((tx) => tx.projectModule.createMany({
        data: ["sales", "inventory", "purchasing"].map((moduleId) => ({
          workspaceId, projectId, moduleId, moduleVersion: "1.0.0", enabled: true,
        })),
        skipDuplicates: true,
      }));
      const api = async (
        method: "GET" | "POST" | "PATCH",
        path: string,
        payload?: object,
      ) => {
        const response = await call("owner", method, path, payload);
        expect(response.statusCode, response.body).toBe(200);
        return response.json();
      };
      const f02IssuerId = await run(async (tx, s) => {
        const current = await tx.projectCompanyData.findFirstOrThrow({
          where: { projectId },
        });
        const german = await saveCompanyData(tx, s, {
          version: current.version,
          profile: {
            ...emptyCompanyProfile,
            legalName: "Synthetic F02 DE issuer",
            legalForm: "GmbH",
            address: {
              ...emptyCompanyProfile.address,
              street: "1 Musterstrasse",
              postalCode: "10115",
              city: "Berlin",
              country: "DE",
            },
            taxNumber: "SYNTHETIC-F02",
          },
        });
        const issuer = await sales.releaseIssuer(tx, s, {
          profileVersion: german.version,
          confirmed: true,
          fields: ["legalName", "legalForm", "address", "taxNumber"],
        });
        await saveCompanyData(tx, s, { version: german.version, profile });
        return issuer.id;
      });
      const article = await api("POST", "/inventory/articles", {
        sku: randomUUID(),
        name: "F02 packable article",
        baseUnitCode: "piece",
        location: "F02 shelf",
        activate: true,
      });
      const articlePath = `/inventory/articles/${article.id}`;
      const carton = (numerator: string) => ({
        unitCode: "carton",
        roles: ["sale", "packaging"],
        numerator,
        denominator: "1",
      });
      const configured = await api("PATCH", articlePath, {
        version: article.version,
        units: [carton("10")],
      });
      const item = await run(async (tx, s) => {
        const row = await tx.financeStockItem.findFirstOrThrow({
          where: { projectId, articleId: article.id },
        });
        await sales.moveStock(tx, s, row.id, {
          externalKey: randomUUID(),
          kind: "receipt",
          delta: 20,
          reason: "Synthetic opening stock",
        });
        return row;
      });
      const line = {
        id: randomUUID(),
        itemId: item.id,
        unitCode: "carton",
        quantity: "1.50",
        unitNet: "100.00",
        taxBasisPoints: 1900,
      };
      const frozenUnit = {
        unitCode: "carton",
        baseUnitCode: "piece",
        numerator: "10",
        denominator: "1",
        baseQuantity: 15,
      };
      const totals = (quantity: string, offerId?: string) => ({
        currency: "EUR",
        offerId,
        lines: [{ ...line, quantity }],
      });
      const base = "/finance/sales";
      expect(
        await api("POST", base + "/line-totals", totals("1.50")),
      ).toMatchObject({
        lines: [{ net: "150.00", unitSnapshot: frozenUnit }],
        totals: { net: "150.00", tax: "28.50", gross: "178.50" },
      });
      const offerInput = (quantity: string) => ({
        companyId,
        externalKey: randomUUID(),
        revision: 1,
        snapshot: {
          businessType: "B2B",
          currency: "EUR",
          recipient: {
            name: "Synthetic F02 buyer",
            address: "2 Musterstrasse, 10115 Berlin",
            country: "DE",
          },
          lines: [{ ...line, quantity, categoryId }],
        },
      });
      for (const [path, data] of [
        [base + "/line-totals", totals("0.15")],
        [base + "/offers", offerInput("0.15")],
      ] as const) {
        const rejected = await call("owner", "POST", path, data);
        expect(rejected.statusCode, rejected.body).toBe(422);
        expect(rejected.json()).toMatchObject({
          error: { code: "NONREPRESENTABLE_INTEGER_BASE_QUANTITY" },
        });
      }
      const supplier = await api("POST", "/purchasing/suppliers", {
        partnerName: "Synthetic T33 supplier",
      });
      const suppliers = `/purchasing/suppliers/${supplier.id}/sources`;
      const supplierSource = await api("POST", suppliers, {
        articleId: article.id, supplierSku: "T33-PIECES",
      });
      const supplierPrices = `${suppliers}/${supplierSource.id}/prices`;
      const firstCost = await api("POST", supplierPrices, {
        version: supplierSource.version, currency: "EUR", unitCode: "piece",
        net: "6.00", validFrom: "2026-01-01",
        conditions: { tiers: [{ minQuantity: "10", net: "5.00" }] },
      });
      const purchase = await api("POST", "/purchasing/order-drafts", {
        requestId: randomUUID(), supplierId: supplier.id, currency: "EUR",
        priceOn: "2026-11-30", language: "en",
        lines: [{
          sourceId: supplierSource.id, expectedSourceVersion: firstCost.sourceVersion,
          expectedPriceId: firstCost.id, unitCode: "piece", quantity: "10",
        }],
      });
      expect(purchase.lines).toMatchObject([{
        price: { id: firstCost.id, net: "5.000000", appliedTierMinimum: "10.000000" },
      }]);
      const issued = await api("POST", `/purchasing/order-drafts/${purchase.id}/issue`, {
        requestId: randomUUID(), shipTo: {
          name: "Synthetic fixture warehouse", street: "1 Sample Road",
          postalCode: "10115", city: "Berlin", country: "DE",
        },
      });
      await api("POST", supplierPrices, {
        version: firstCost.sourceVersion, currency: "EUR", unitCode: "piece",
        net: "7.00", validFrom: "2026-11-30",
      });
      const retainedPurchase = await api("GET", `/purchasing/orders/${issued.id}`);
      expect(retainedPurchase.lines).toEqual(issued.lines);
      await api("POST", `/purchasing/orders/${issued.id}/receipts`, {
        requestId: randomUUID(),
        lines: [{ orderLineId: issued.lines[0].id, stockPositionId: item.id, quantity: "10" }],
      });
      expect(await run((tx) =>
        tx.financeStockItem.findUniqueOrThrow({ where: { id: item.id } }),
      )).toMatchObject({ onHand: 30 });

      const listId = randomUUID();
      await api("POST", "/sales/pricing/lists/publish", {
        validFrom: "2026-01-01", validUntil: null, archived: false,
        listId, requestId: randomUUID(), expectedVersion: null,
        code: "T33-STANDARD", name: "Synthetic T33 sale prices", currency: "EUR", standard: true,
      });
      const standard = {
        validFrom: "2026-01-01", validUntil: null, archived: false,
        ruleId: randomUUID(), requestId: randomUUID(), expectedVersion: null,
        articleId: article.id, customerId: null, groupId: null, listId,
        unitCode: "carton", currency: "EUR", scope: "list", priority: 0,
        value: { kind: "price", net: "100", combinable: false, convert: false, campaign: false },
      };
      await api("POST", "/sales/pricing/rules/publish", standard);
      const review = () => api("POST", base + "/offers/price-preview", {
        companyId, currency: "EUR",
        lines: [{ id: line.id, itemId: line.itemId, unitCode: line.unitCode, quantity: line.quantity, taxBasisPoints: 1900 }],
      });
      const before = (await review()).lines[0];
      expect(before).toMatchObject({ status: "resolved", source: "price_book", unitNet: "100.00" });
      const source = offerInput("1.50");
      const offer = await api("POST", base + "/offers", {
        ...source,
        snapshot: {
          ...source.snapshot,
          lines: source.snapshot.lines.map((value) => ({
            ...value, pricing: { fingerprint: before.fingerprint },
          })),
        },
      });
      expect(await run((tx) => tx.salesOfferPriceEvidence.findFirst({
        where: { workspaceId, projectId, offerId: offer.id },
      }))).toMatchObject({ evidence: { [line.id]: {
        applied: { fingerprint: before.fingerprint, unitNet: "100.00" },
        snapshot: { rule: { version: 1 } },
      } } });
      await api("POST", "/sales/pricing/rules/publish", {
        ...standard, expectedVersion: 1, requestId: randomUUID(),
        value: { ...standard.value, net: "109.00" },
      });
      expect((await review()).lines[0]).toMatchObject({ status: "resolved", unitNet: "109.00" });
      expect(offer.snapshot.lines[0]).toMatchObject({
        quantity: "1.5",
        unit: "carton",
        unitSnapshot: frozenUnit,
      });
      await api("PATCH", articlePath, {
        version: configured.version,
        units: [carton("20")],
      });
      expect(
        await api("POST", base + "/line-totals", totals("1.5", offer.id)),
      ).toMatchObject({
        lines: [{ net: "150.00", unitSnapshot: frozenUnit }],
      });
      const offerPath = `${base}/offers/${offer.id}`;
      await api("POST", offerPath + "/accept");
      const order = await api("POST", offerPath + "/order");
      const orderPath = `${base}/orders/${order.id}`;
      const lineId = order.lines[0].id;
      expect(order.lines[0]).toMatchObject({
        quantity: "1.5",
        unitSnapshot: frozenUnit,
      });
      const reserve = (quantity: string, externalKey: string) => ({
        externalKey,
        lines: [{ lineId, quantity }],
      });
      const reservationKey = randomUUID();
      await api(
        "POST",
        orderPath + "/reserve",
        reserve("1.50", reservationKey),
      );
      await api("POST", orderPath + "/reserve", reserve("1.5", reservationKey));
      const invalid = await call("owner", "POST", orderPath + "/deliver", {
        ...reserve("0.15", randomUUID()),
        deliveredOn: "2026-11-30",
      });
      expect(invalid.statusCode, invalid.body).toBe(422);
      expect(invalid.json()).toMatchObject({
        error: { code: "NONREPRESENTABLE_INTEGER_BASE_QUANTITY" },
      });
      const deliver = (quantity: string, externalKey: string) =>
        api("POST", orderPath + "/deliver", {
          ...reserve(quantity, externalKey),
          deliveredOn: "2026-11-30",
        });
      const deliveryKey = randomUUID();
      const first = await deliver("0.50", deliveryKey);
      expect((await deliver("0.5", deliveryKey)).id).toBe(first.id);
      expect(first.lines).toEqual([{ lineId, quantity: "0.5" }]);
      await run(async (tx, s) => {
        expect(await fulfilmentReference(tx, s, first.id)).toMatchObject({
          shippable: [{ lineId, quantity: 5 }],
        });
        expect(
          await shipmentRegulatoryItems(tx, s, first.id, [
            { lineId, quantity: 5 },
          ]),
        ).toMatchObject({
          items: [{ articleId: article.id, quantity: "5", unit: "piece" }],
        });
      });
      expect((await api("GET", orderPath)).lines[0]).toMatchObject({
        quantity: "1.5",
        delivered: "0.5",
        reserved: 1,
        outstanding: 1,
      });
      expect(
        await run((tx) =>
          tx.financeStockItem.findUniqueOrThrow({ where: { id: item.id } }),
        ),
      ).toMatchObject({ onHand: 25, reserved: 10 });
      const issue = (deliveryId: string) =>
        api("POST", `${base}/deliveries/${deliveryId}/issue`, {
          issuerReleaseId: f02IssuerId,
          issueDate: "2026-11-30",
          dueDate: "2026-12-30",
          confirmed: true,
        });
      const firstInvoice = await issue(first.id);
      expect((await issue(first.id)).id).toBe(firstInvoice.id);
      expect(firstInvoice.snapshot).toMatchObject({
        currency: "EUR",
        issuer: { address: { country: "DE" } },
        recipient: { country: "DE" },
        total: "59.50",
        lines: [
          {
            lineId,
            quantity: "0.5",
            unitCode: "carton",
            amount: "50.00",
            tax: "9.50",
            unitSnapshot: { ...frozenUnit, baseQuantity: 5 },
          },
        ],
      });
      expect(firstInvoice.invoiceId).toBeTruthy();
      const pdf = await call(
        "owner",
        "GET",
        `${base}/invoices/${firstInvoice.id}/pdf`,
      );
      expect(pdf.statusCode, pdf.body).toBe(200);
      expect(pdf.body).toContain("0.5 carton x 100.00");
      const second = await deliver("1", randomUUID());
      const secondInvoice = await issue(second.id);
      expect(secondInvoice.snapshot).toMatchObject({
        total: "119.00",
        lines: [
          {
            quantity: 1,
            amount: "100.00",
            tax: "19.00",
            unitSnapshot: { ...frozenUnit, baseQuantity: 10 },
          },
        ],
      });
      expect((await api("GET", orderPath)).lines[0]).toMatchObject({
        delivered: "1.5",
        reserved: 0,
        outstanding: 0,
      });
      expect(
        await run((tx) =>
          tx.financeStockItem.findUniqueOrThrow({ where: { id: item.id } }),
        ),
      ).toMatchObject({ onHand: 15, reserved: 0 });
      const movements = await run((tx) =>
        tx.financeStockMovement.findMany({
          where: { itemId: item.id },
          select: { delta: true, reservedDelta: true },
        }),
      );
      expect(movements).toHaveLength(5);
      expect(movements).toEqual(
        expect.arrayContaining([
          { delta: 20, reservedDelta: 0 },
          { delta: 10, reservedDelta: 0 },
          { delta: 0, reservedDelta: 15 },
          { delta: -5, reservedDelta: -5 },
          { delta: -10, reservedDelta: -10 },
        ]),
      );
    });

    it("invoices 1.5 service hours without inventory or a reservation", async () => {
      const created = await run(async (tx, s) => {
        const offer = await sales.createOffer(tx, s, {
          companyId,
          externalKey: randomUUID(),
          revision: 1,
          snapshot: {
            businessType: "B2B",
            currency: "EUR",
            recipient: {
              name: "Synthetic buyer",
              address: "2 Test Road",
              country: "US",
            },
            lines: [
              {
                description: "Synthetic consulting",
                unitCode: "h",
                quantity: "1.5",
                unitNet: "80.00",
                taxBasisPoints: 1900,
                categoryId,
              },
            ],
          },
        });
        await sales.acceptOffer(tx, s, offer.id);
        return sales.createOrder(tx, s, offer.id);
      });
      const line = created.lines[0]!;
      expect(line).toMatchObject({
        itemId: null,
        quantity: "1.5",
        reserved: 0,
        unitSnapshot: {
          unitCode: "h",
          baseUnitCode: "h",
          numerator: "1",
          denominator: "1",
          baseQuantity: null,
        },
      });
      const complete = await run((tx, s) =>
        sales.deliver(tx, s, created.id, {
          externalKey: randomUUID(),
          deliveredOn: "2026-11-30",
          lines: [{ lineId: line.id, quantity: "1.5" }],
        }),
      );
      expect(complete.lines).toEqual([{ lineId: line.id, quantity: "1.5" }]);
      const invoice = await run((tx, s) =>
        sales.issueDelivery(tx, s, complete.id, {
          issuerReleaseId: issuerId,
          issueDate: "2026-11-30",
          dueDate: "2026-12-30",
          confirmed: true,
        }),
      );
      expect(invoice.finance).toMatchObject({ totalMicros: 142_800_000n });
      expect(invoice.snapshot).toMatchObject({
        total: "142.80",
        lines: [
          {
            quantity: "1.5",
            unitCode: "h",
            amount: "120.00",
            tax: "22.80",
            unitSnapshot: { baseQuantity: null },
          },
        ],
      });
    });

    it("issues zero-rounded fractional lines without creating a zero receivable", async () => {
      await run(async (tx, s) => {
        const offer = await sales.createOffer(tx, s, {
          companyId,
          externalKey: randomUUID(),
          revision: 1,
          snapshot: {
            businessType: "B2B",
            currency: "EUR",
            recipient: {
              name: "Synthetic buyer",
              address: "2 Test Road",
              country: "US",
            },
            lines: [
              {
                description: "Small service unit",
                unitCode: "h",
                quantity: "0.2",
                unitNet: "0.01",
                taxBasisPoints: 1900,
              },
              {
                description: "Main service unit",
                unitCode: "h",
                quantity: 1,
                unitNet: "1.00",
                taxBasisPoints: 0,
                categoryId,
              },
            ],
          },
        });
        await sales.acceptOffer(tx, s, offer.id);
        const order = await sales.createOrder(tx, s, offer.id);
        const [small, main] = order.lines;
        const complete = async (includeMain: boolean) => {
          const delivery = await sales.deliver(tx, s, order.id, {
            externalKey: randomUUID(),
            deliveredOn: "2026-11-30",
            lines: [
              { lineId: small!.id, quantity: "0.1" },
              ...(includeMain ? [{ lineId: main!.id, quantity: 1 }] : []),
            ],
          });
          return sales.issueDelivery(tx, s, delivery.id, {
            issuerReleaseId: issuerId,
            issueDate: "2026-11-30",
            dueDate: "2026-12-30",
            confirmed: true,
          });
        };
        const zero = await complete(false);
        expect(zero).toMatchObject({
          invoiceId: null,
          finance: null,
          accountingStatus: "not_required",
          snapshot: {
            total: "0.00",
            lines: [{ quantity: "0.1", amount: "0.00", tax: "0.00" }],
          },
        });
        const paymentState = async () => {
          const orders = await listSalesOrders(tx, s, { q: order.externalKey });
          return orders.items.find(({ id }) => id === order.id)?.paymentStatus;
        };
        expect(await paymentState()).toBe("not_required");
        expect((await readSalesRecord(tx, s, "invoice", zero.id)).settlement).toEqual({
          status: "not_required",
          canRecordPayment: false,
        });
        const mixed = await complete(true);
        expect(mixed.accountingStatus).toBe("posted");
        expect(await paymentState()).toBe("open");
        expect(mixed.finance).toMatchObject({ totalMicros: 1_000_000n });
        expect(mixed.finance!.lines).toHaveLength(1);
        expect(mixed.snapshot).toMatchObject({
          total: "1.00",
          lines: [
            { quantity: "0.1", amount: "0.00" },
            { quantity: 1, amount: "1.00" },
          ],
        });
        expect(
          await tx.financeDocumentHandoff.count({
            where: { sourceDocumentId: zero.id },
          }),
        ).toBe(0);
      });
    });

    async function order(
      currency: "EUR" | "USD" = "EUR",
      businessType: "B2B" | "B2C" = "B2B",
      quantity = 5,
      stock = 5,
      location = "Shelf A",
    ) {
      return run(async (tx, s) => {
        const item = await sales.createStockItem(tx, s, {
          sku: randomUUID(),
          variant: "Pilot unit",
          unit: "piece",
          location,
        });
        await sales.moveStock(tx, s, item.id, {
          externalKey: randomUUID(),
          kind: "receipt",
          delta: stock,
          reason: "Synthetic receipt",
        });
        const offer = await sales.createOffer(tx, s, {
          companyId,
          externalKey: randomUUID(),
          revision: 1,
          snapshot: {
            businessType,
            currency,
            recipient: {
              name: "Synthetic customer",
              address: "2 Original Street",
              country: "US",
            },
            lines: [
              {
                itemId: item.id,
                quantity,
                unitNet: "100.00",
                taxBasisPoints: 1900,
                categoryId,
                description: "Synthetic unit",
              },
            ],
          },
        });
        await sales.acceptOffer(tx, s, offer.id);
        return sales.createOrder(tx, s, offer.id);
      });
    }
    it.each([
      ["EUR", "B2B"],
      ["USD", "B2C"],
    ] as const)(
      "five accepted, three delivered, two open; one %s %s receivable under concurrent retry",
      async (c, b) => {
        const o = await order(c, b);
        const line = o.lines[0]!;
        await run((tx, s) =>
          sales.reserve(tx, s, o.id, {
            externalKey: `reserve-${o.id}`,
            lines: [{ lineId: line.id, quantity: 5 }],
          }),
        );
        const delivery = await run((tx, s) =>
          sales.deliver(tx, s, o.id, {
            externalKey: `shipment-${o.id}`,
            deliveredOn: "2026-11-30",
            lines: [{ lineId: line.id, quantity: 3 }],
          }),
        );
        const input = {
          issuerReleaseId: issuerId,
          issueDate: "2026-11-30",
          dueDate: "2026-12-30",
          confirmed: true,
        };
        const result = await Promise.all([
          run((tx, s) => sales.issueDelivery(tx, s, delivery.id, input)),
          run((tx, s) => sales.issueDelivery(tx, s, delivery.id, input)),
        ]);
        expect(result[0].id).toBe(result[1].id);
        expect(result[0].invoiceId).not.toBeNull();
        expect(result[0].finance).not.toBeNull();
        expect(result[0].finance!.totalMicros).toBe(357000000n);
        expect(result[0].finance!.lines).toHaveLength(1);
        expect((result[0].snapshot as any).lines[0].quantity).toBe(3);
        expect(
          (await run((tx, s) => sales.orderView(tx, s, o.id))).lines[0],
        ).toMatchObject({
          quantity: 5,
          delivered: 3,
          reserved: 2,
          outstanding: 2,
        });
        expect(
          await run((tx) =>
            tx.financeIssuedInvoice.count({
              where: { projectId, deliveryId: delivery.id },
            }),
          ),
        ).toBe(1);
        const snapshot = JSON.stringify(result[0].snapshot);
        expect(snapshot).not.toContain("DO-NOT-RELEASE");
        expect(snapshot).toContain("SYNTHETIC-SELECTED");
        await run(async (tx, s) => {
          await recordPayment(tx, s, {
            direction: "incoming",
            accountId: bankId,
            date: "2026-11-30",
            currency: c,
            amountMicros: 100000000n,
            allocations: [
              { invoiceId: result[0].invoiceId!, amountMicros: 100000000n },
            ],
          });
          await createInvoice(tx, s, {
            kind: "credit_note",
            direction: "receivable",
            counterpartyId: partnerId,
            creditsInvoiceId: result[0].invoiceId!,
            issueDate: "2026-11-30",
            currency: c,
            lines: [
              {
                description: "Synthetic credit",
                amount: "50.00",
                tax: "9.50",
                categoryId,
                allocation: [],
              },
            ],
          });
          const v = await sales.issuedView(tx, s, result[0].id);
          expect(v.finance!.openAmountMicros).toBe(197500000n);
          expect(
            (await invoiceDetail(tx, s, result[0].invoiceId!)).openAmountMicros,
          ).toBe(v.finance!.openAmountMicros);
          await tx.crmCompany.update({
            where: { id: companyId },
            data: { name: "Changed customer name" },
          });
          const profileRow = await tx.projectCompanyData.findFirstOrThrow({
            where: { projectId },
          });
          await saveCompanyData(tx, s, {
            version: profileRow.version,
            profile: {
              ...profile,
              address: { ...profile.address, street: "99 Changed Address" },
            },
          });
          expect(
            JSON.stringify(
              (await sales.issuedView(tx, s, result[0].id)).snapshot,
            ),
          ).toBe(snapshot);
        });
        const response = await call(
          "owner",
          "GET",
          `/finance/sales/invoices/${result[0].id}/pdf`,
        );
        expect(response.statusCode).toBe(200);
        expect(response.rawPayload.subarray(0, 8).toString()).toBe("%PDF-1.4");
        const replay = await run((tx, s) =>
          sales.issueDelivery(tx, s, delivery.id, input),
        );
        expect(replay.number).toBe(result[0].number);
        expect(replay.invoiceId).toBe(result[0].invoiceId);
        expect(replay.sha256).toBe(
          createHash("sha256").update(response.rawPayload).digest("hex"),
        );
        expect(JSON.stringify(replay.snapshot)).toBe(snapshot);
        const record = await call(
          "owner",
          "GET",
          `/finance/sales/records/invoice/${replay.id}`,
        );
        expect(record.statusCode, record.body).toBe(200);
        expect(record.json()).toMatchObject({
          reference: replay.number,
          customerName: "Synthetic customer",
          source: { kind: "delivery", id: delivery.id },
          invoiceSourceState: "verified",
          invoiceAllocations: [
            {
              invoiceLineId: line.id,
              orderId: o.id,
              orderLineId: line.id,
              deliveryId: delivery.id,
              orderRevision: delivery.orderRevision,
              quantity: 3,
              amount: (replay.snapshot as any).lines[0].amount,
              tax: (replay.snapshot as any).lines[0].tax,
            },
          ],
          lines: [{ id: line.id, position: 1 }],
        });

        await expect(
          run((tx) =>
            tx.financeIssuedInvoice.update({
              where: { id: result[0].id },
              data: { number: "MUTATED" },
            }),
          ),
        ).rejects.toThrow();
      },
    );
    async function finishDelivery(sale: Awaited<ReturnType<typeof order>>) {
      const line = sale.lines[0]!;
      await run((tx, s) =>
        sales.reserve(tx, s, sale.id, {
          externalKey: randomUUID(),
          lines: [{ lineId: line.id, quantity: line.outstanding }],
        }),
      );
      return run((tx, s) =>
        sales.deliver(tx, s, sale.id, {
          externalKey: randomUUID(),
          deliveredOn: "2026-12-01",
          lines: [{ lineId: line.id, quantity: line.outstanding }],
        }),
      );
    }
    it("reads a source-linked partial invoice across orders without turning it into a legacy full invoice", async () => {
      const firstOrder = await order("EUR", "B2B", 2, 2);
      const secondOrder = await order("EUR", "B2B", 2, 2);
      const first = await finishDelivery(firstOrder);
      const second = await finishDelivery(secondOrder);
      const positionId = randomUUID();
      const invoiceId = randomUUID();
      const pdf = Buffer.from(
        "%PDF-1.4\nSynthetic retained allocation fixture\n",
      );
      const sha256 = createHash("sha256").update(pdf).digest("hex");
      const sourceUnit = firstOrder.lines[0]!.unitSnapshot?.unitCode ?? null;
      const number = "INV-PARTIAL-SOURCE-" + randomUUID();
      const snapshot = {
        number,
        currency: "EUR",
        recipient: { name: "Synthetic customer" },
        issueDate: "2026-12-01",
        dueDate: "2026-12-31",
        total: "238.00",
        lines: [
          {
            positionId,
            description: "Two source positions",
            quantity: 2,
            unitNet: "100.00",
            taxBasisPoints: 1900,
            ...(sourceUnit ? { unitCode: sourceUnit } : {}),
            amount: "200.00",
            tax: "38.00",
            categoryId: null,
          },
        ],
      };
      await run(async (tx) => {
        await tx.financeIssuedInvoice.create({
          data: {
            workspaceId,
            projectId,
            id: invoiceId,
            issuerReleaseId: issuerId,
            deliveryId: null,
            number,
            snapshot,
            pdf,
            sha256,
          },
        });
        await tx.salesInvoiceAllocation.createMany({
          data: (
            [
              [firstOrder, first],
              [secondOrder, second],
            ] as const
          ).map(([sale, delivery]) => ({
            workspaceId,
            projectId,
            invoiceId,
            invoiceLineId: positionId,
            orderId: sale.id,
            orderLineId: sale.lines[0]!.id,
            deliveryId: delivery.id,
            orderRevision: delivery.orderRevision,
            quantity: "1",
            unitCode: sourceUnit,
            amount: "100.00",
            tax: "19.00",
          })),
        });
      });
      const invoicePath = `/finance/sales/records/invoice/${invoiceId}`;
      const invoice = await call("owner", "GET", invoicePath);
      expect(invoice.statusCode, invoice.body).toBe(200);
      expect(invoice.json()).toMatchObject({
        reference: number,
        invoiceSourceState: "verified",
        lines: [{ id: positionId, position: 1, quantity: 2 }],
      });
      expect(invoice.json().source).toBeUndefined();
      expect(invoice.json().invoiceAllocations).toHaveLength(2);
      for (const [sale, delivery] of [
        [firstOrder, first],
        [secondOrder, second],
      ] as const) {
        expect(invoice.json().invoiceAllocations).toContainEqual(
          expect.objectContaining({
            invoiceLineId: positionId,
            orderId: sale.id,
            orderLineId: sale.lines[0]!.id,
            orderRevision: delivery.orderRevision,
            deliveryId: delivery.id,
            quantity: 1,
            amount: "100.00",
            tax: "19.00",
          }),
        );
        for (const path of [
          `/finance/sales/records/order/${sale.id}`,
          `/finance/sales/records/delivery/${delivery.id}`,
        ]) {
          const linked = await call("owner", "GET", path);
          expect(linked.statusCode, linked.body).toBe(200);
          expect(
            linked
              .json()
              .relatedDocuments.filter(
                ({ kind }: { kind: string }) => kind === "invoice",
              ),
          ).toMatchObject([{ id: invoiceId, reference: number }]);
        }
        const worklist = await run((tx, s) =>
          listSalesOrders(tx, s, {
            q: sale.externalKey,
            workGroup: "awaiting_invoice",
          }),
        );
        expect(worklist.items).toMatchObject([
          { id: sale.id, invoiceStatus: "partially_issued" },
        ]);
        const response = await call(
          "owner",
          "POST",
          `/finance/sales/deliveries/${delivery.id}/issue`,
          {
            issuerReleaseId: issuerId,
            issueDate: snapshot.issueDate,
            dueDate: snapshot.dueDate,
            confirmed: true,
          },
        );
        expect(response.statusCode, response.body).toBe(409);
        expect(response.json()).toMatchObject({
          error: { code: "DELIVERY_INVOICE_ALLOCATION_CONFLICT" },
        });
      }
      const query = new URLSearchParams({
        q: firstOrder.externalKey,
        sourceStatus: "verified",
        pageSize: "1",
      });
      const invoiceList = "/finance/sales/invoices";
      const listed = await call("owner", "GET", `${invoiceList}?${query}`);
      expect(listed.statusCode, listed.body).toBe(200);
      expect(salesInvoiceListView.parse(listed.json())).toMatchObject({
        total: 1,
        page: 1,
        items: [
          {
            id: invoiceId,
            reference: number,
            sourceStatus: "verified",
            orderReferences: expect.arrayContaining([
              firstOrder.externalKey,
              secondOrder.externalKey,
            ]),
            deliveryReferences: expect.arrayContaining([
              first.externalKey,
              second.externalKey,
            ]),
          },
        ],
      });
      const next = await call("owner", "GET", `${invoiceList}?${query}&page=2`);
      expect(next.statusCode, next.body).toBe(200);
      expect(salesInvoiceListView.parse(next.json())).toEqual({
        total: 1,
        items: [],
        page: 2,
        pageSize: 1,
      });
      const otherList = await call(
        "owner",
        "GET",
        `${invoiceList}?${query}`,
        undefined,
        otherProjectId,
      );
      expect([200, 404]).toContain(otherList.statusCode);
      if (otherList.statusCode === 200)
        expect(salesInvoiceListView.parse(otherList.json())).toMatchObject({
          total: 0,
          items: [],
        });
      const outsider = await call(
        "viewer",
        "GET",
        `${invoiceList}?${query}`,
        undefined,
        foreignProject,
      );
      expect(outsider.statusCode).toBe(404);
      const foreign = await call(
        "owner",
        "GET",
        invoicePath,
        undefined,
        otherProjectId,
      );
      expect(foreign.statusCode).toBe(404);
      const history = await run((tx, s) =>
        listPartnerHistory(tx, s, partnerId, { kind: "invoice" }),
      );
      expect(history.items.filter(({ id }) => id === invoiceId)).toHaveLength(
        1,
      );
      const handoff = { categories: { [positionId]: categoryId } };
      const [posted, replay] = await Promise.all([
        run((tx, s) => handoffIssuedInvoice(tx, s, invoiceId, handoff)),
        run((tx, s) => handoffIssuedInvoice(tx, s, invoiceId, handoff)),
      ]);
      expect(posted.invoiceId).toBeTruthy();
      expect(replay.invoiceId).toBe(posted.invoiceId);
      expect(posted.finance).toMatchObject({ totalMicros: 238000000n });
      expect(posted.snapshot).toEqual(snapshot);
      expect(posted.sha256).toBe(sha256);
      const download = await call(
        "owner",
        "GET",
        `/finance/sales/invoices/${invoiceId}/pdf`,
      );
      expect(download.statusCode).toBe(200);
      expect(download.rawPayload).toEqual(pdf);
    });
    it("retains a historical invoice with no verified source and blocks a new Finance posting", async () => {
      const sale = await order("EUR", "B2B", 1, 1);
      const delivery = await finishDelivery(sale);
      const id = randomUUID();
      const number = "INV-UNCERTAIN-" + randomUUID();
      const pdf = Buffer.from("%PDF-1.4\nSynthetic retained legacy fixture\n");
      const sha256 = createHash("sha256").update(pdf).digest("hex");
      const snapshot = {
        currency: "EUR",
        issueDate: "2026-12-01",
        dueDate: "2026-12-31",
        total: "119.00",
        lines: [
          {
            lineId: randomUUID(),
            description: "Historical line without a source match",
            quantity: 1,
            unitNet: "100.00",
            taxBasisPoints: 1900,
            amount: "100.00",
            tax: "19.00",
            categoryId,
          },
        ],
      };
      await run((tx) =>
        tx.financeIssuedInvoice.create({
          data: {
            workspaceId,
            projectId,
            id,
            issuerReleaseId: issuerId,
            deliveryId: delivery.id,
            number,
            snapshot,
            pdf,
            sha256,
          },
        }),
      );
      const record = await call(
        "owner",
        "GET",
        `/finance/sales/records/invoice/${id}`,
      );
      expect(record.statusCode, record.body).toBe(200);
      expect(record.json()).toMatchObject({
        reference: number,
        invoiceSourceState: "legacy_unverified",
        invoiceAllocations: [],
        source: { id: delivery.id, kind: "delivery" },
      });
      const replay = await run((tx, s) =>
        sales.issueDelivery(tx, s, delivery.id, {
          issuerReleaseId: issuerId,
          issueDate: snapshot.issueDate,
          dueDate: snapshot.dueDate,
          confirmed: true,
        }),
      );
      expect({
        id: replay.id,
        number: replay.number,
        sha256: replay.sha256,
        snapshot: replay.snapshot,
      }).toEqual({ id, number, sha256, snapshot });
      await expect(
        run((tx, s) => handoffIssuedInvoice(tx, s, id, {})),
      ).rejects.toMatchObject({
        status: 409,
        code: "INVOICE_SOURCE_UNVERIFIED",
      });
      expect(
        await run((tx) =>
          tx.financeDocumentHandoff.count({ where: { sourceDocumentId: id } }),
        ),
      ).toBe(0);
    });
    it("gives the last stock unit to only one competing order; movements explain inventory", async () => {
      const o = await order("EUR", "B2B", 1, 1);
      const second = await run(async (tx, s) => {
        const offer = await sales.createOffer(tx, s, {
          companyId,
          externalKey: randomUUID(),
          revision: 1,
          snapshot: {
            businessType: "B2B",
            currency: "EUR",
            recipient: {
              name: "Buyer 2",
              address: "Other street",
              country: "US",
            },
            lines: [
              {
                itemId: o.lines[0]!.itemId,
                quantity: 1,
                unitNet: "100",
                taxBasisPoints: 1900,
                categoryId,
                description: "Last unit",
              },
            ],
          },
        });
        await sales.acceptOffer(tx, s, offer.id);
        return sales.createOrder(tx, s, offer.id);
      });
      const results = await Promise.allSettled(
        [o, second].map((x) =>
          run((tx, s) =>
            sales.reserve(tx, s, x.id, {
              externalKey: x.id,
              lines: [{ lineId: x.lines[0]!.id, quantity: 1 }],
            }),
          ),
        ),
      );
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      await run(async (tx, s) => {
        const itemId = o.lines[0]!.itemId!;
        await sales.moveStock(tx, s, itemId, {
          externalKey: randomUUID(),
          kind: "return",
          delta: 2,
          reason: "Returned units",
        });
        await sales.moveStock(tx, s, itemId, {
          externalKey: randomUUID(),
          kind: "adjustment",
          delta: -1,
          reason: "Count correction",
        });
        const row = await tx.financeStockItem.findUniqueOrThrow({
          where: { id: itemId },
        });
        const moves = await tx.financeStockMovement.findMany({
          where: { itemId, projectId },
        });
        expect(moves.reduce((a, m) => a + m.delta, 0)).toBe(row.onHand);
        expect(row.onHand - row.reserved).toBe(1);
      });
    });
    it("competes with a standalone reservation for the last unit and expires only the standalone obligation", async () => {
      const o = await order("EUR", "B2B", 1, 1);
      const line = o.lines[0]!;
      const itemId = line.itemId!;
      const before = new Date();
      const expiresAt = new Date(+before + 60_000);
      const nativeRequest = {
        externalKey: randomUUID(),
        lines: [{ lineId: line.id, quantity: 1 }],
      };
      const standaloneRequest = {
        externalKey: randomUUID(),
        kind: "reservation" as const,
        quantity: 1,
        reference: "Synthetic dispatch hold",
        expiresAt: expiresAt.toISOString(),
      };
      const [native, standalone] = await Promise.allSettled([
        run((tx, s) => sales.reserve(tx, s, o.id, nativeRequest)),
        run((tx, s) => createStockHold(tx, s, itemId, standaloneRequest, before)),
      ]);
      expect([native, standalone].filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect([native, standalone].find((r) => r.status === "rejected")).toMatchObject({
        reason: { code: "STOCK_UNAVAILABLE" },
      });

      await run(async (tx, s) => {
        await expireStockHolds(tx, s, expiresAt);
        const stock = await tx.financeStockItem.findUniqueOrThrow({ where: { id: itemId } });
        const salesOrder = await sales.orderView(tx, s, o.id);
        const committed = native.status === "fulfilled" ? 1 : 0;
        expect(stock).toMatchObject({ onHand: 1, reserved: committed, blocked: 0 });
        expect(salesOrder.lines[0]?.reserved).toBe(committed);
        const movements = await tx.financeStockMovement.findMany({ where: { itemId } });
        expect(movements.reduce((total, row) => total + row.reservedDelta, 0)).toBe(committed);
      });
    });

    it("serializes standalone expiry against Sales delivery without releasing Sales commitments", async () => {
      const o = await order("EUR", "B2B", 5, 5);
      const line = o.lines[0]!;
      const itemId = line.itemId!;
      const before = new Date();
      const expiresAt = new Date(+before + 60_000);
      await run(async (tx, s) => {
        await sales.reserve(tx, s, o.id, {
          externalKey: randomUUID(),
          lines: [{ lineId: line.id, quantity: 2 }],
        });
        await createStockHold(tx, s, itemId, {
          externalKey: randomUUID(), kind: "block", quantity: 1, reference: "Synthetic quarantine",
        }, before);
        await createStockHold(tx, s, itemId, {
          externalKey: randomUUID(), kind: "reservation", quantity: 2, reference: "Synthetic short hold",
          expiresAt: expiresAt.toISOString(),
        }, before);
        const stock = await reservationStockPositions(tx, s, [itemId]);
        expect(stock.positions[0]).toMatchObject({ available: 0, reserved: 4, blocked: 1 });
        const search = await searchSaleArticles(tx, s, {
          q: stock.positions[0]!.sku, page: 1, pageSize: 10,
        });
        expect(search.items).toEqual([expect.objectContaining({ available: 0 })]);
      });
      const [, delivery] = await Promise.all([
        run((tx, s) => expireStockHolds(tx, s, expiresAt)),
        run((tx, s) => sales.deliver(tx, s, o.id, {
          externalKey: randomUUID(), deliveredOn: "2026-11-30",
          lines: [{ lineId: line.id, quantity: 2 }],
        })),
      ]);
      expect(delivery).toMatchObject({ orderId: o.id, lines: [{ lineId: line.id, quantity: 2 }] });

      await run(async (tx, s) => {
        const { positions } = await reservationStockPositions(tx, s, [itemId]);
        expect(positions[0]).toMatchObject({ onHand: 3, available: 2, reserved: 0, blocked: 1 });
        const salesOrder = await sales.orderView(tx, s, o.id);
        expect(salesOrder.lines[0]).toMatchObject({ delivered: 2, reserved: 0 });
        const movements = await tx.financeStockMovement.findMany({ where: { itemId } });
        expect(movements.filter(({ kind }) => kind === "hold_expired")).toHaveLength(1);
      });
    });

    it("shows physical stock but prevents a new Sales booking in a non-reservable bin", async () => {
      const o = await order("EUR", "B2B", 2, 2, `AP04 flags ${randomUUID()}`);
      const line = o.lines[0]!;
      const itemId = line.itemId!;
      const location = await run(async (tx, s) => {
        const row = await tx.financeStockItem.findUniqueOrThrow({ where: { id: itemId } });
        const bin = await tx.inventoryStockLocation.findUniqueOrThrow({
          where: { id: row.stockLocationId! },
        });
        await updateLocation(tx, s, bin.id, { version: bin.version, reservationEnabled: false });
        const { positions } = await reservationStockPositions(tx, s, [itemId]);
        expect(positions[0]).toMatchObject({ onHand: 2, available: 0, reservationEligible: false });
        return bin.id;
      });
      const request = {
        externalKey: randomUUID(),
        lines: [{ lineId: line.id, quantity: 1 }],
      };
      await expect(run((tx, s) => sales.reserve(tx, s, o.id, request))).rejects.toMatchObject({ status: 409 });

      await run(async (tx, s) => {
        const bin = await tx.inventoryStockLocation.findUniqueOrThrow({ where: { id: location } });
        await updateLocation(tx, s, location, { version: bin.version, reservationEnabled: true });
        await sales.reserve(tx, s, o.id, request);
        const { positions } = await reservationStockPositions(tx, s, [itemId]);
        expect(positions[0]).toMatchObject({ onHand: 2, available: 1, reserved: 1 });
      });
    });

    it("protects company data, finance, disabled modules and cross-project IDs", async () => {
      expect((await call("viewer", "GET", "/finance/sales")).statusCode).toBe(
        403,
      );
      expect(
        (
          await call("employee", "POST", "/finance/sales/issuer-releases", {
            profileVersion: 1,
            confirmed: true,
            fields: ["legalName", "address"],
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await call(
            "owner",
            "GET",
            "/finance/sales",
            undefined,
            otherProjectId,
          )
        ).statusCode,
      ).toBe(404);
      expect((await call("", "GET", "/finance/sales")).statusCode).toBe(401);
      await run(async (tx, s) => {
        const items = await tx.financeIssuedInvoice.findMany({
          where: { projectId },
        });
        const foreign = { ...s, projectId: otherProjectId };
        await expect(
          sales.issuedView(tx, foreign, items[0]!.id),
        ).rejects.toMatchObject({ status: 404 });
      });
    });
    it("night shift, break, DST and approved correction are separate from project time and HR ownership", async () => {
      expect(
        hr.shiftMinutes({
          startsAt: "2026-10-24T22:00:00+02:00",
          endsAt: "2026-10-25T06:00:00+01:00",
          breaks: [
            {
              startsAt: "2026-10-25T01:00:00+02:00",
              endsAt: "2026-10-25T01:30:00+02:00",
            },
          ],
        }),
      ).toBe(510);
      expect(
        hr.shiftMinutes({
          startsAt: "2026-03-28T22:00:00+01:00",
          endsAt: "2026-03-29T06:00:00+02:00",
          breaks: [
            {
              startsAt: "2026-03-29T01:00:00+01:00",
              endsAt: "2026-03-29T01:30:00+01:00",
            },
          ],
        }),
      ).toBe(390);
      await run((tx, s) =>
        hr.grantHr(tx, s, {
          userId: people.manager,
          active: true,
          confirmed: true,
        }),
      );
      await run(
        (tx, s) =>
          hr.createEmployee(tx, s, {
            userId: people.employee,
            managerId: people.manager,
            timeZone: "Europe/Berlin",
            scheduledMinutes: 480,
            personnel: {
              displayName: "Synthetic employee",
              notes: "PRIVATE PERSONNEL",
            },
          }),
        "manager",
      );
      const shift = {
        startsAt: "2026-11-29T22:00:00+01:00",
        endsAt: "2026-11-30T06:00:00+01:00",
        breaks: [
          {
            startsAt: "2026-11-30T02:00:00+01:00",
            endsAt: "2026-11-30T02:30:00+01:00",
          },
        ],
      };
      const entry = await run(
        (tx, s) => hr.recordAttendance(tx, s, shift),
        "employee",
      );
      expect(entry.minutes).toBe(450);
      const correction = await run(
        (tx, s) =>
          hr.requestCorrection(tx, s, entry.id, {
            expectedVersion: 1,
            shift: { ...shift, endsAt: "2026-11-30T06:30:00+01:00" },
            reason: "Forgot last thirty minutes",
          }),
        "employee",
      );
      await expect(
        run(
          (tx, s) =>
            hr.decideCorrection(tx, s, correction.id, { approve: true }),
          "employee",
        ),
      ).rejects.toMatchObject({ code: "HR_APPROVER_REQUIRED" });
      const decision = await run(
        (tx, s) => hr.decideCorrection(tx, s, correction.id, { approve: true }),
        "manager",
      );
      expect(decision.decidedBy).toBe(people.manager);
      expect(decision.before).toMatchObject({ minutes: 450 });
      expect(decision.after).toMatchObject({ minutes: 480 });
      const own = await run(hr.personnelOverview, "employee");
      expect(own.attendance[0]).toMatchObject({
        minutes: 480,
        scheduledMinutes: 480,
        overtimeMinutes: 0,
      });
      const hidden = await call("owner", "GET", "/work/personnel");
      expect(hidden.statusCode, hidden.body).toBe(200);
      expect(hidden.json()).toMatchObject({
        admin: false,
        employees: [],
        attendance: [],
        corrections: [],
      });
      expect(hidden.body).not.toContain("PRIVATE PERSONNEL");
      const absence = await run(
        (tx, s) =>
          hr.requestAbsence(tx, s, {
            startsOn: "2026-12-10",
            endsOn: "2026-12-11",
            reason: "Private reason",
            shareAvailability: false,
          }),
        "employee",
      );
      await run(
        (tx, s) => hr.decideAbsence(tx, s, absence.id, { approve: true }),
        "manager",
      );
      expect(
        await run((tx) => tx.workTimeEntry.count({ where: { projectId } })),
      ).toBe(0);
      expect(
        await run((tx) => tx.workEmployee.count({ where: { projectId } })),
      ).toBe(0);
    });
    it("replaces a contract deadline, retains document versions and deduplicates seats and billing periods", async () => {
      const c = await run((tx, s) =>
        contracts.createContract(tx, s, {
          companyId,
          kind: "supplier",
          title: "Synthetic annual license",
          responsibleId: people.owner,
          readerIds: [people.owner],
        }),
      );
      const revision = (
        version: number,
        documentNumber: number,
        deadlineLocal: string,
      ) =>
        run((tx, s) =>
          contracts.approveContractRevision(tx, s, c.id, {
            version,
            documentId,
            documentNumber,
            wording: `Notice clause revision ${documentNumber}`,
            deadlineLocal,
            timeZone: "Europe/Berlin",
            confirmed: true,
          }),
        );
      const one = await revision(1, 1, "2026-12-01T09:00");
      const two = await revision(2, 2, "2026-12-02T09:00");
      const wider = await run((tx, s) =>
        contracts.createContract(tx, s, {
          companyId,
          kind: "supplier",
          title: "Attempted wider audience",
          responsibleId: people.owner,
          readerIds: [people.owner, people.employee],
        }),
      );
      await expect(
        run((tx, s) =>
          contracts.approveContractRevision(tx, s, wider.id, {
            version: 1,
            documentId,
            documentNumber: 1,
            wording: "Must not broaden the existing document audience",
            deadlineLocal: "2027-01-01T09:00",
            timeZone: "Europe/Berlin",
            confirmed: true,
          }),
        ),
      ).rejects.toMatchObject({ code: "DOCUMENT_AUDIENCE_CONFLICT" });
      await run(async (tx, s) => {
        await remindContracts(tx, s, new Date("2026-12-01T08:00:00Z"));
        expect(
          (
            await tx.financeContractRevision.findUniqueOrThrow({
              where: { id: one.id },
            })
          ).reminderState,
        ).toBe("superseded");
        expect(
          (
            await tx.financeContractRevision.findUniqueOrThrow({
              where: { id: two.id },
            })
          ).reminderState,
        ).toBe("pending");
        await remindContracts(tx, s, new Date("2026-12-02T08:00:00Z"));
        await remindContracts(tx, s, new Date("2026-12-02T08:00:00Z"));
        expect(
          (
            await tx.financeContractRevision.findUniqueOrThrow({
              where: { id: two.id },
            })
          ).reminderState,
        ).toBe("sent");
      });
      expect(
        (await call("employee", "GET", `/finance/contracts/${c.id}`))
          .statusCode,
      ).toBe(404);
      expect((await run(clientRecords, "employee")).documents).toHaveLength(0);
      const sub = await run((tx, s) =>
        contracts.createSubscription(tx, s, {
          contractId: c.id,
          revisionId: two.id,
          direction: "sale",
          product: "Synthetic licensed product",
          currency: "EUR",
          unitNet: "10.00",
          taxBasisPoints: 1900,
          categoryId,
          seatLimit: 10,
          intervalMonths: 1,
          startsOn: "2026-11-01",
        }),
      );
      const seatResults = await Promise.allSettled(
        Array.from({ length: 11 }, (_, i) =>
          run((tx, s) =>
            contracts.assignSeat(tx, s, sub.id, {
              holderId: `license-user-${i}`,
            }),
          ),
        ),
      );
      expect(seatResults.filter((x) => x.status === "fulfilled")).toHaveLength(
        10,
      );
      const seat = (
        seatResults.find(
          (x) => x.status === "fulfilled",
        ) as PromiseFulfilledResult<any>
      ).value;
      await run((tx, s) => contracts.returnSeat(tx, s, sub.id, seat.id));
      await run((tx, s) =>
        contracts.assignSeat(tx, s, sub.id, { holderId: "replacement" }),
      );
      const periods = await Promise.all([
        run((tx, s) =>
          contracts.draftPeriod(tx, s, sub.id, { period: "2026-11" }),
        ),
        run((tx, s) =>
          contracts.draftPeriod(tx, s, sub.id, { period: "2026-11" }),
        ),
      ]);
      expect(periods[0].id).toBe(periods[1].id);
      expect(periods[0].snapshot).toMatchObject({
        quantity: 10,
        net: "100.00",
        revisionId: two.id,
      });
      await run(async (tx, s) => {
        const invoice = await tx.financeInvoice.findFirstOrThrow({
          where: {
            projectId,
            direction: "receivable",
            kind: "invoice",
            currency: "EUR",
          },
        });
        const modules = await tx.projectModule.findMany({
          where: { projectId },
          orderBy: { moduleId: "asc" },
        });
        const notice = {
          sourceKey: "synthetic-provider:payment-1",
          invoiceId: invoice.id,
          accountId: bankId,
          amount: "10.00",
          occurredOn: "2026-11-30",
          confirmed: true,
        };
        const first = await reconcilePaymentNotice(tx, s, sub.id, notice);
        const count = await tx.financePayment.count({ where: { projectId } });
        const delayed = await reconcilePaymentNotice(tx, s, sub.id, notice);
        expect(delayed.paymentId).toBe(first.paymentId);
        expect(await tx.financePayment.count({ where: { projectId } })).toBe(
          count,
        );
        expect(
          await tx.projectModule.findMany({
            where: { projectId },
            orderBy: { moduleId: "asc" },
          }),
        ).toEqual(modules);
      });
    });
    it("issues, transfers and returns one equipment item with historical holders and one maintenance notice", async () => {
      const device = await run((tx, s) =>
        equipment.createEquipment(tx, s, {
          inventoryNumber: "LAPTOP-001",
          serialNumber: "SYNTHETIC-SERIAL",
          assetType: "Laptop",
          location: "Store",
          maintenanceAt: "2026-12-01T09:00:00Z",
        }),
      );
      const registered = (await run((tx, s) =>
        equipment.equipmentView(tx, s, device.id),
      )).asOf;
      if (!registered) throw new Error("Missing equipment registration event");
      const timeAfter = (previous: Date) =>
        vi.waitFor(
          () => {
            const now = new Date();
            expect(now.getTime()).toBeGreaterThan(previous.getTime());
            return now;
          },
          { interval: 1 },
        );
      const issueAt = await timeAfter(registered.at);
      const issue = {
        externalKey: "issue-laptop",
        expectedVersion: 1,
        kind: "issue",
        holderId: people.employee,
        location: "Office",
        at: issueAt.toISOString(),
      };
      await expect(
        run((tx, s) =>
          equipment.equipmentEvent(tx, s, device.id, {
            ...issue,
            at: registered.at.toISOString(),
          }),
        ),
      ).rejects.toMatchObject({ code: "EQUIPMENT_EVENT_INVALID" });
      const issued = await Promise.allSettled([
        run((tx, s) => equipment.equipmentEvent(tx, s, device.id, issue)),
        run((tx, s) =>
          equipment.equipmentEvent(tx, s, device.id, {
            ...issue,
            externalKey: "other-issue",
            holderId: people.manager,
          }),
        ),
      ]);
      expect(
        issued
          .map((result) =>
            result.status === "fulfilled"
              ? result.status
              : result.reason instanceof DomainError
                ? result.reason.code
                : String(
                    result.reason?.code ?? result.reason?.name ?? "unknown",
                  ),
          )
          .sort(),
      ).toEqual(["VERSION_CONFLICT", "fulfilled"]);
      const transferAt = await timeAfter(issueAt);
      await run((tx, s) =>
        equipment.equipmentEvent(tx, s, device.id, {
          externalKey: "transfer-laptop",
          expectedVersion: 2,
          kind: "transfer",
          holderId: people.manager,
          location: "Workshop",
          at: transferAt.toISOString(),
        }),
      );
      const returnAt = await timeAfter(transferAt);
      await run((tx, s) =>
        equipment.equipmentEvent(tx, s, device.id, {
          externalKey: "return-laptop",
          expectedVersion: 3,
          kind: "return",
          holderId: null,
          location: "Store",
          at: returnAt.toISOString(),
        }),
      );
      const historical = await run((tx, s) =>
        equipment.equipmentView(tx, s, device.id, transferAt.toISOString()),
      );
      expect(historical.asOf?.holderId).toBe(people.manager);
      const current = await run((tx, s) =>
        equipment.equipmentView(tx, s, device.id),
      );
      expect(current.holderId).toBeNull();
      expect(current.events).toHaveLength(4);
      expect(
        (
          await run((tx, s) =>
            equipment.createEquipment(tx, s, {
              inventoryNumber: "LAPTOP-001",
              serialNumber: "SYNTHETIC-SERIAL",
              assetType: "Laptop",
              location: "Store",
            }),
          )
        ).id,
      ).toBe(device.id);
      await run(async (tx, s) => {
        await remindEquipment(tx, s, new Date("2026-12-01T10:00:00Z"));
        await remindEquipment(tx, s, new Date("2026-12-01T10:00:00Z"));
        expect(
          (
            await tx.workEquipment.findUniqueOrThrow({
              where: { id: device.id },
            })
          ).remindedAt,
        ).not.toBeNull();
      });
      expect(
        (await call("", "GET", `/work/equipment/${device.id}`)).statusCode,
      ).toBe(401);
    });
    it("pins the instruction revision and separates one corrective Work task from independent effectiveness review", async () => {
      const release = (documentNumber: number) =>
        run((tx, s) =>
          quality.releaseInstruction(tx, s, {
            instructionKey: "device-issue",
            title: "Device issue",
            text: `Approved wording ${documentNumber}`,
            steps: [{ key: "inspection", label: "Inspect housing" }],
            documentId,
            documentNumber,
            validFrom: "2026-01-01T00:00:00Z",
            confirmed: true,
          }),
        );
      const r1 = await release(1);
      const check = await run((tx, s) =>
        quality.startCheck(tx, s, { instructionKey: "device-issue" }),
      );
      const r2 = await release(2);
      const next = await run((tx, s) =>
        quality.startCheck(tx, s, { instructionKey: "device-issue" }),
      );
      expect(check.revisionId).toBe(r1.id);
      expect(next.revisionId).toBe(r2.id);
      const input = {
        expectedVersion: 1,
        confirmed: true,
        results: [
          {
            stepKey: "inspection",
            passed: false,
            evidence: "Scratch observed",
            cause: "Packaging damage",
            actionTitle: "Replace protective packaging",
            assigneeUserId: people.owner,
            dueDate: "2026-12-05",
          },
        ],
      };
      const completed = await run((tx, s) =>
        quality.submitCheck(tx, s, check.id, input),
      );
      const retry = await run((tx, s) =>
        quality.submitCheck(tx, s, check.id, input),
      );
      expect(completed.measures[0]!.id).toBe(retry.measures[0]!.id);
      expect(completed.measures).toHaveLength(1);
      const measure = completed.measures[0]!;
      await expect(
        run(
          (tx, s) =>
            quality.confirmEffectiveness(tx, s, measure.id, {
              evidence: "Too early",
              confirmed: true,
            }),
          "manager",
        ),
      ).rejects.toMatchObject({ code: "MEASURE_NOT_COMPLETED" });
      await run(async (tx, s) => {
        const task = await tx.workTask.findUniqueOrThrow({
          where: { id: measure.taskId! },
        });
        const settings = (await readWorkSettings(tx, s)).settings;
        const done = settings.workflow.statuses.find(
          (x) => x.category === "done",
        )!;
        await updateTask(
          tx,
          s,
          task.id,
          { expectedVersion: task.version, status: done.key },
          userActor(s),
        );
        await quality.completeMeasure(tx, s, measure.id);
      });
      const verified = await run(
        (tx, s) =>
          quality.confirmEffectiveness(tx, s, measure.id, {
            evidence: "Second sample passed after packaging replacement",
            confirmed: true,
          }),
        "manager",
      );
      expect(verified.completedBy).toBe(people.owner);
      expect(verified.effectivenessBy).toBe(people.manager);
    });
    it("isolates every new relational table from another project and organization, and keeps snapshot grants append-only", async () => {
      const names = [
        "FinancePaymentNotice",
        "FinanceIssuerRelease",
        "FinanceSaleOffer",
        "FinanceStockItem",
        "FinanceSaleOrder",
        "FinanceSaleLine",
        "FinanceStockMovement",
        "FinanceDelivery",
        "FinanceIssuedInvoice",
        "FinanceContract",
        "FinanceContractRevision",
        "FinanceSubscription",
        "FinanceLicenseSeat",
        "FinanceSubscriptionPeriod",
        "WorkHrGrant",
        "WorkEmployee",
        "WorkAttendance",
        "WorkTimeCorrection",
        "WorkAbsence",
        "WorkEquipment",
        "WorkEquipmentEvent",
        "WorkInstructionRevision",
        "WorkQualityCheck",
        "WorkQualityMeasure",
      ];
      for (const name of names) {
        await run(async (tx) => {
          const grants = await tx.$queryRaw<
            Array<{ canRead: boolean; canDelete: boolean }>
          >`SELECT has_table_privilege(current_user, ${'"' + name + '"'}, 'SELECT') AS "canRead", has_table_privilege(current_user, ${'"' + name + '"'}, 'DELETE') AS "canDelete"`;
          expect(grants[0], name).toEqual({ canRead: true, canDelete: false });
        });
        const own = await run(async (tx, s) => {
          await hr.hrContext(tx, { ...s, userId: people.manager! });
          return tx.$queryRawUnsafe<Array<{ n: bigint }>>(
            `SELECT count(*) n FROM "${name}"`,
          );
        });
        expect(Number(own[0]!.n), name).toBeGreaterThan(0);
        for (const [w, p] of [
          [workspaceId, otherProjectId],
          [foreignWorkspace, foreignProject],
        ]) {
          const other = await scoped(w!, p!, (tx) =>
            tx.$queryRawUnsafe<Array<{ n: bigint }>>(
              `SELECT count(*) n FROM "${name}" WHERE "projectId"=$1::uuid`,
              projectId,
            ),
          );
          expect(Number(other[0]!.n), name).toBe(0);
        }
      }
    });

    it("runs service Sales without Inventory, CRM UI or Finance and hands off once after Finance activation", async () => {
      const flags = [
        "ORBIT_FINANCE",
        "ORBIT_CRM",
        "ORBIT_SALES",
        "ORBIT_INVENTORY",
      ] as const;
      const saved = Object.fromEntries(flags.map((k) => [k, process.env[k]]));
      try {
        Object.assign(process.env, {
          ORBIT_FINANCE: "false",
          ORBIT_CRM: "false",
          ORBIT_SALES: "true",
          ORBIT_INVENTORY: "false",
        });
        const issued = await run(async (tx, s) => {
          const offer = await sales.createOffer(tx, s, {
            companyId,
            externalKey: randomUUID(),
            revision: 1,
            snapshot: {
              businessType: "B2B",
              currency: "EUR",
              recipient: {
                name: "Service customer",
                address: "Synthetic street",
                country: profile.address.country,
              },
              lines: [
                {
                  itemId: null,
                  categoryId: null,
                  quantity: 1,
                  unitNet: "25.00",
                  taxBasisPoints: 1900,
                  description: "Service",
                },
              ],
            },
          });
          await sales.acceptOffer(tx, s, offer.id);
          const order = await sales.createOrder(tx, s, offer.id);
          const delivery = await sales.deliver(tx, s, order.id, {
            externalKey: randomUUID(),
            deliveredOn: "2026-12-01",
            lines: [{ lineId: order.lines[0]!.id, quantity: 1 }],
          });
          const invoice = await sales.issueDelivery(tx, s, delivery.id, {
            issuerReleaseId: issuerId,
            issueDate: "2026-12-01",
            dueDate: "2026-12-31",
            confirmed: true,
          });
          expect(invoice.invoiceId).toBeNull();
          expect(invoice.finance).toBeNull();
          expect(invoice.accountingStatus).toBe("pending");
          expect(
            await tx.financeDocumentHandoff.count({
              where: { sourceDocumentId: invoice.id },
            }),
          ).toBe(0);
          return { invoice, lineId: order.lines[0]!.id };
        });
        process.env.ORBIT_FINANCE = "true";
        const results = await Promise.all([
          run((tx, s) =>
            handoffIssuedInvoice(tx, s, issued.invoice.id, {
              categories: { [issued.lineId]: categoryId },
            }),
          ),
          run((tx, s) =>
            handoffIssuedInvoice(tx, s, issued.invoice.id, {
              categories: { [issued.lineId]: categoryId },
            }),
          ),
        ]);
        expect(results[0]!.invoiceId).toBe(results[1]!.invoiceId);
        expect(results[0]!.invoiceId).not.toBeNull();
        expect(results[0]!.snapshot).toEqual(issued.invoice.snapshot);
        await run(async (tx) => {
          expect(
            await tx.financeDocumentHandoff.count({
              where: { sourceDocumentId: issued.invoice.id },
            }),
          ).toBe(1);
        });
      } finally {
        for (const key of flags) {
          if (saved[key] === undefined) delete process.env[key];
          else process.env[key] = saved[key];
        }
      }
    });
    it("keeps independent CRM partner roles and Inventory writes available without Finance or Sales", async () => {
      const flags = [
        "ORBIT_FINANCE",
        "ORBIT_CRM",
        "ORBIT_SALES",
        "ORBIT_INVENTORY",
      ] as const;
      const saved = Object.fromEntries(flags.map((k) => [k, process.env[k]]));
      try {
        Object.assign(process.env, {
          ORBIT_FINANCE: "false",
          ORBIT_CRM: "true",
          ORBIT_SALES: "false",
          ORBIT_INVENTORY: "true",
        });
        await run(async (tx, s) => {
          const partner = await createCounterparty(tx, s, {
            name: "Independent partner " + randomUUID(),
            roles: ["customer", "supplier"],
          });
          expect(partner.roles).toEqual(["customer", "supplier"]);
          const item = await sales.createStockItem(tx, s, {
            sku: randomUUID(),
            variant: "Independent stock",
            unit: "piece",
            location: "local",
          });
          await sales.moveStock(tx, s, item.id, {
            externalKey: randomUUID(),
            kind: "receipt",
            delta: 4,
            reason: "Opening stock",
          });
          expect(
            (
              await tx.financeStockItem.findUniqueOrThrow({
                where: { id: item.id },
              })
            ).onHand,
          ).toBe(4);
        });
      } finally {
        for (const key of flags) {
          if (saved[key] === undefined) delete process.env[key];
          else process.env[key] = saved[key];
        }
      }
    });
    it("idempotently posts sales invoices and credits and rejects changed replay content", async () => {
      await run(async (tx, s) => {
        const document = {
          kind: "invoice",
          direction: "receivable",
          counterpartyId: partnerId,
          number: "CONTRACT-" + randomUUID(),
          issueDate: "2026-12-01",
          currency: "EUR",
          lines: [
            {
              description: "Contract handoff",
              amount: "10.00",
              tax: "1.90",
              categoryId,
              allocation: [],
            },
          ],
        };
        const sourceDocumentId = randomUUID();
        const first = await postIssuedDocument(tx, s, {
          sourceModule: "sales",
          sourceDocumentId,
          document,
        });
        const again = await postIssuedDocument(tx, s, {
          sourceModule: "sales",
          sourceDocumentId,
          document,
        });
        expect(again.invoiceId).toBe(first.invoiceId);
        await expect(
          postIssuedDocument(tx, s, {
            sourceModule: "sales",
            sourceDocumentId,
            document: { ...document, number: "changed" },
          }),
        ).rejects.toMatchObject({ code: "FINANCE_HANDOFF_CONFLICT" });
        const credit = {
          ...document,
          kind: "credit_note",
          number: "CREDIT-" + randomUUID(),
          creditsInvoiceId: first.invoiceId,
        };
        const creditId = randomUUID();
        const c = await postIssuedDocument(tx, s, {
          sourceModule: "sales",
          sourceDocumentId: creditId,
          document: credit,
        });
        expect(
          (
            await postIssuedDocument(tx, s, {
              sourceModule: "sales",
              sourceDocumentId: creditId,
              document: credit,
            })
          ).invoiceId,
        ).toBe(c.invoiceId);
        expect(
          (await invoiceDetail(tx, s, first.invoiceId)).openAmountMicros,
        ).toBe(0n);
      });
    });
    it("keeps Finance partner references usable without CRM management and restricts the common identity creation", async () => {
      const previous = process.env.ORBIT_CRM;
      process.env.ORBIT_CRM = "false";
      try {
        expect(
          (await call("owner", "GET", "/finance/partner-references"))
            .statusCode,
        ).toBe(200);
        const created = await call(
          "owner",
          "POST",
          "/finance/partner-references",
          { name: "Finance identity " + randomUUID() },
        );
        expect(created.statusCode).toBe(200);
        expect(created.json().id).toBeTruthy();
        expect(
          (
            await call("owner", "POST", "/finance/partner-references", {
              name: "Restricted",
              roles: ["supplier"],
            })
          ).statusCode,
        ).toBe(400);
        expect(
          (
            await call("viewer", "POST", "/finance/partner-references", {
              name: "Denied",
            })
          ).statusCode,
        ).toBe(403);
        expect((await call("owner", "GET", "/crm/clients")).statusCode).toBe(
          404,
        );
      } finally {
        if (previous === undefined) delete process.env.ORBIT_CRM;
        else process.env.ORBIT_CRM = previous;
      }
    });
    it("creates approved Contracts and manages subscriptions and seats with Finance and CRM management disabled", async () => {
      const previous = {
        ORBIT_FINANCE: process.env.ORBIT_FINANCE,
        ORBIT_CRM: process.env.ORBIT_CRM,
        ORBIT_CONTRACTS: process.env.ORBIT_CONTRACTS,
      };
      Object.assign(process.env, {
        ORBIT_FINANCE: "false",
        ORBIT_CRM: "false",
        ORBIT_CONTRACTS: "true",
      });
      try {
        await run(async (tx, s) => {
          const contract = await contracts.createContract(tx, s, {
            companyId,
            kind: "supplier",
            title: "Independent vendor contract",
            responsibleId: s.userId,
            readerIds: [s.userId],
          });
          const revision = await contracts.approveContractRevision(
            tx,
            s,
            contract.id,
            {
              version: 1,
              wording: "Approved standalone contract terms",
              deadlineLocal: "2027-01-01T09:00",
              timeZone: "Europe/Berlin",
              confirmed: true,
            },
          );
          expect(revision.documentId).toBeNull();
          await expect(
            contracts.approveContractRevision(tx, s, contract.id, {
              version: 2,
              documentId,
              documentNumber: 1,
              wording: "Source attachment still requires CRM",
              deadlineLocal: "2027-01-01T09:00",
              timeZone: "Europe/Berlin",
              confirmed: true,
            }),
          ).rejects.toMatchObject({ status: 404 });
          const sub = await contracts.createSubscription(tx, s, {
            contractId: contract.id,
            revisionId: revision.id,
            direction: "purchase",
            product: "Managed vendor license",
            currency: "EUR",
            unitNet: "3.00",
            taxBasisPoints: 1900,
            categoryId: null,
            seatLimit: 2,
            intervalMonths: 1,
            startsOn: "2026-12-01",
          });
          expect(sub.categoryId).toBeNull();
          const seat = await contracts.assignSeat(tx, s, sub.id, {
            holderId: "independent-seat",
          });
          expect(
            (
              await contracts.assignSeat(tx, s, sub.id, {
                holderId: "independent-seat",
              })
            ).id,
          ).toBe(seat.id);
          expect(
            (await contracts.contractOverview(tx, s)).contracts.some(
              (row) => row.id === contract.id,
            ),
          ).toBe(true);
        });
      } finally {
        for (const [key, value] of Object.entries(previous)) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    });
    it("does not inherit a calling module writer role for Finance or Inventory mutations", async () => {
      await run(async (tx, s) => {
        const elevatedSource = {
          ...s,
          role: "editor" as const,
          moduleRoles: { sales: "editor" as const },
        };
        await expect(
          postIssuedDocument(tx, elevatedSource, {
            sourceModule: "sales",
            sourceDocumentId: randomUUID(),
            document: {},
          }),
        ).rejects.toMatchObject({ status: 403 });
        await expect(listFulfilments(tx, elevatedSource)).rejects.toMatchObject(
          { status: 403 },
        );
        await expect(
          sales.createStockItem(tx, elevatedSource, {
            sku: randomUUID(),
            variant: "Denied",
            unit: "piece",
            location: "local",
          }),
        ).rejects.toMatchObject({ status: 403 });
      }, "viewer");
    });
    it("blocks quote and manual stock writes but fulfils a previously accepted stock order", async () => {
      const o = await order("EUR", "B2B", 2, 4);
      const line = o.lines[0]!;
      const itemId = line.itemId!;
      const previous = await run((tx) =>
        tx.financeSaleOffer.findUniqueOrThrow({ where: { id: o.offerId } }),
      );
      const request = {
        companyId,
        revision: 1,
        externalKey: randomUUID(),
        snapshot: previous.snapshot,
      };
      const draft = await run((tx, s) => sales.createOffer(tx, s, request));
      const waiting = await run(async (tx, s) => {
        const item = await sales.createStockItem(tx, s, {
          sku: randomUUID(),
          variant: "Committed zero-stock item",
          unit: "piece",
          location: "Waiting shelf",
        });
        const { articleId } = await tx.financeStockItem.findUniqueOrThrow({
          where: { id: item.id },
        });
        const snapshot = sales.offerSnapshot.parse(request.snapshot);
        const accepted = await sales.createOffer(tx, s, {
          ...request,
          externalKey: randomUUID(),
          snapshot: {
            ...snapshot,
            lines: [{ ...snapshot.lines[0]!, itemId: item.id.toUpperCase() }],
          },
        });
        return {
          offer: await sales.acceptOffer(tx, s, accepted.id),
          item,
          articleId,
        };
      });
      const waitingPath = "/inventory/articles/" + waiting.articleId;
      const preview = await call(
        "owner",
        "GET",
        waitingPath + "/lifecycle-impact?target=archived",
      );
      expect(preview.statusCode, preview.body).toBe(200);
      expect(preview.json()).toMatchObject({
        allowed: false,
        blockers: ["ARTICLE_LIFECYCLE_IMPACT"],
        impact: {
          openOrders: 0,
          pendingAcceptedOffers: 1,
          nonzeroPositions: 0,
        },
      });
      const version = preview.json().version;
      const archive = await call("owner", "POST", waitingPath + "/lifecycle", {
        version,
        target: "archived",
      });
      expect(archive.statusCode, archive.body).toBe(409);
      expect(archive.json()).toMatchObject({
        error: { code: "ARTICLE_LIFECYCLE_IMPACT" },
      });
      const untrack = await call("owner", "PATCH", waitingPath, {
        version,
        master: { stockMode: "none" },
      });
      expect(untrack.statusCode, untrack.body).toBe(409);
      expect(untrack.json()).toMatchObject({
        error: { code: "ARTICLE_STOCK_MODE_IN_USE" },
      });
      const deactivate = await call(
        "owner",
        "POST",
        waitingPath + "/lifecycle",
        {
          version,
          target: "inactive",
        },
      );
      expect(deactivate.statusCode, deactivate.body).toBe(200);
      expect(deactivate.json()).toMatchObject({
        master: { lifecycle: "inactive" },
      });
      const { articleId } = await run((tx) =>
        tx.financeStockItem.findUniqueOrThrow({ where: { id: itemId } }),
      );
      const snapshot = sales.offerSnapshot.parse(request.snapshot);
      const masterOffer = await run((tx, s) =>
        sales.createOffer(tx, s, {
          ...request,
          externalKey: randomUUID(),
          snapshot: {
            ...snapshot,
            lines: [{ ...snapshot.lines[0]!, itemId: null, articleId }],
          },
        }),
      );
      expect(sales.offerSnapshot.parse(masterOffer.snapshot).lines[0])
        .toMatchObject({ itemId: null, articleId });
      await run(async (tx) => {
        const { articleId } = await tx.financeStockItem.findUniqueOrThrow({
          where: { id: itemId },
        });
        await tx.inventoryArticle.update({
          where: { id: articleId },
          data: { salesEnabled: false },
        });
      });
      await expect(
        run((tx, s) =>
          sales.createOffer(tx, s, { ...request, externalKey: randomUUID() }),
        ),
      ).rejects.toMatchObject({ code: "ARTICLE_SALE_DISABLED" });
      await expect(
        run((tx, s) => sales.acceptOffer(tx, s, draft.id)),
      ).rejects.toMatchObject({ code: "ARTICLE_SALE_DISABLED" });
      const overview = await run((tx, s) => sales.salesOverview(tx, s));
      expect(overview.items.some((item) => item.id === itemId)).toBe(false);
      await run(async (tx) => {
        const { articleId } = await tx.financeStockItem.findUniqueOrThrow({
          where: { id: itemId },
        });
        await tx.inventoryArticle.update({
          where: { id: articleId },
          data: { lifecycle: "inactive" },
        });
      });
      await expect(
        run((tx, s) =>
          sales.moveStock(tx, s, itemId, {
            externalKey: randomUUID(),
            kind: "receipt",
            delta: 1,
            reason: "New receipt after deactivation",
          }),
        ),
      ).rejects.toMatchObject({ code: "ARTICLE_NOT_OPERATIONAL" });
      const replay = await run((tx, s) =>
        sales.createOffer(tx, s, {
          ...request,
          externalKey: previous.externalKey,
        }),
      );
      expect(replay.id).toBe(previous.id);
      expect(replay.snapshot).toEqual(previous.snapshot);
      await run(async (tx, s) => {
        expect((await sales.acceptOffer(tx, s, previous.id)).id).toBe(
          previous.id,
        );
        expect((await sales.createOrder(tx, s, previous.id)).id).toBe(o.id);
        const convertedAfterDeactivation = await sales.createOrder(
          tx,
          s,
          waiting.offer.id,
        );
        expect(convertedAfterDeactivation.lines[0]).toMatchObject({
          itemId: waiting.item.id,
        });
        await sales.cancelRemainder(tx, s, convertedAfterDeactivation.id);
        await sales.reserve(tx, s, o.id, {
          externalKey: randomUUID(),
          lines: [{ lineId: line.id, quantity: 2 }],
        });
        const delivered = await sales.deliver(tx, s, o.id, {
          externalKey: randomUUID(),
          deliveredOn: "2026-11-30",
          lines: [{ lineId: line.id, quantity: 1 }],
        });
        const closed = await sales.cancelRemainder(tx, s, o.id);
        expect(closed.lines[0]).toMatchObject({
          delivered: 1,
          canceled: 1,
          reserved: 0,
        });
        const invoice = await sales.issueDelivery(tx, s, delivered.id, {
          issuerReleaseId: issuerId,
          issueDate: "2026-11-30",
          dueDate: "2026-12-30",
          confirmed: true,
        });
        expect(invoice.snapshot).toMatchObject({
          lines: [{ description: "Synthetic unit", taxBasisPoints: 1900 }],
        });
      });
    });

    it("invoices a service article using its scoped ID and explicit snapshotted tax without stock", async () => {
      const article = await run(async (tx) => {
        const tax = await tx.erpTaxClass.create({
          data: {
            id: randomUUID(),
            workspaceId,
            projectId,
            code: "SERVICE_CLASS",
            name: "Synthetic category for services",
          },
        });
        return tx.inventoryArticle.create({
          data: {
            id: randomUUID(),
            workspaceId,
            projectId,
            sku: randomUUID(),
            name: "Synthetic consulting",
            unit: "hour",
            articleType: "service",
            stockMode: "none",
            lifecycle: "active",
            releasedAt: new Date(),
            taxClassId: tax.id,
          },
        });
      });
      const source = {
        companyId,
        revision: 1,
        externalKey: randomUUID(),
        snapshot: {
          businessType: "B2B",
          currency: "EUR",
          recipient: {
            name: "Synthetic buyer",
            address: "2 Test Road",
            country: "US",
          },
          lines: [
            {
              articleId: article.id,
              quantity: 2,
              unitNet: "30",
              taxBasisPoints: 700,
              categoryId,
              description: "Consulting completed",
            },
          ],
        },
      };
      const catalog = await run((tx, s) => sales.salesOverview(tx, s));
      expect(catalog.nonstockArticles).toContainEqual({
        id: article.id,
        sku: article.sku,
        name: article.name,
        unit: article.unit,
        baseUnitCode: "h",
        units: [
          {
            unitCode: "h",
            baseUnitCode: "h",
            numerator: "1",
            denominator: "1",
          },
        ],
      });
      const created = await run(async (tx, s) => {
        const offer = await sales.createOffer(tx, s, source);
        await sales.acceptOffer(tx, s, offer.id);
        return sales.createOrder(tx, s, offer.id);
      });
      const line = created.lines[0]!;
      expect(line).toMatchObject({ articleId: article.id, itemId: null });
      await expect(
        run((tx, s) =>
          sales.reserve(tx, s, created.id, {
            externalKey: randomUUID(),
            lines: [{ lineId: line.id, quantity: 1 }],
          }),
        ),
      ).rejects.toMatchObject({ code: "SERVICE_RESERVATION_NOT_REQUIRED" });
      await run(async (tx, s) => {
        await tx.inventoryArticle.update({
          where: { id: article.id },
          data: {
            lifecycle: "inactive",
            taxClassId: null,
            name: "Renamed after acceptance",
          },
        });
        const completion = await sales.deliver(tx, s, created.id, {
          externalKey: randomUUID(),
          deliveredOn: "2026-11-30",
          lines: [{ lineId: line.id, quantity: 2 }],
        });
        const invoice = await sales.issueDelivery(tx, s, completion.id, {
          issuerReleaseId: issuerId,
          issueDate: "2026-11-30",
          dueDate: "2026-12-30",
          confirmed: true,
        });
        expect(invoice.snapshot).toMatchObject({
          lines: [
            {
              articleId: article.id,
              description: "Consulting completed",
              taxBasisPoints: 700,
            },
          ],
        });
        expect(
          await tx.financeStockItem.count({ where: { articleId: article.id } }),
        ).toBe(0);
        expect(
          (await listFulfilments(tx, s)).some(({ id }) => id === completion.id),
        ).toBe(false);
      });
    });

    it("keeps a revised offer's manually discounted unit price through partial invoice issuance", async () => {
      const fixture = await run(async (tx) => {
        const { id } = await tx.erpTaxClass.create({
          data: {
            id: randomUUID(),
            workspaceId,
            projectId,
            code: "DISCOUNT_PREVIEW",
            name: "Synthetic preview tax",
          },
        });
        return tx.inventoryArticle.create({
          data: {
            id: randomUUID(),
            workspaceId,
            projectId,
            sku: randomUUID(),
            name: "Discounted consulting",
            unit: "hour",
            stockMode: "none",
            articleType: "service",
            lifecycle: "active",
            releasedAt: new Date(),
            taxClassId: id,
          },
        });
      });
      const line = {
        id: randomUUID(),
        articleId: fixture.id,
        quantity: 3,
        unit: "hour",
        unitNet: "3.33",
        categoryId,
        taxBasisPoints: 1900,
      };
      const offer = {
        companyId,
        externalKey: randomUUID(),
        revision: 1,
        snapshot: {
          businessType: "B2B",
          currency: "USD",
          recipient: {
            name: "Synthetic buyer",
            address: "2 Test Road",
            country: "US",
          },
          lines: [
            {
              ...line,
              priceSource: "manual",
              discountBasisPoints: 5000,
              articleName: "Pinned consulting name",
              salesDescription: "Pinned legal text",
              localizedTexts: { de: { articleName: "Eingefrorene Beratung" } },
            },
          ],
        },
      };
      const quote = await call("owner", "POST", "/finance/sales/line-totals", {
        currency: "USD",
        lines: [
          {
            unitNet: "3.33",
            quantity: 2,
            taxBasisPoints: 1900,
            discountBasisPoints: 5000,
          },
        ],
      });
      expect(quote.statusCode, quote.body).toBe(200);
      expect(quote.json().lines[0]).toEqual({
        effectiveUnitNet: "1.66",
        discount: "3.34",
        net: "3.32",
        tax: "0.63",
        gross: "3.95",
      });
      await run(async (tx, s) => {
        await sales.createOffer(tx, s, offer);
        const revised = await sales.createOffer(tx, s, {
          ...offer,
          revision: 2,
          snapshot: { ...offer.snapshot, lines: [line] },
        });
        expect(revised.snapshot).toMatchObject({
          lines: [
            {
              id: line.id,
              unitNet: "3.33",
              effectiveUnitNet: "1.66",
              priceSource: "manual",
              discountBasisPoints: 5000,
              articleName: "Pinned consulting name",
              salesDescription: "Pinned legal text",
              localizedTexts: { de: { articleName: "Eingefrorene Beratung" } },
            },
          ],
        });
        await sales.acceptOffer(tx, s, revised.id);
        const order = await sales.createOrder(tx, s, revised.id);
        expect(order.lines[0]).toMatchObject({
          unitNet: "1.66",
          quantity: 3,
          taxBasisPoints: 1900,
        });
        const delivery = await sales.deliver(tx, s, order.id, {
          externalKey: randomUUID(),
          deliveredOn: "2026-11-30",
          lines: [{ lineId: order.lines[0]!.id, quantity: 2 }],
        });
        const invoice = await sales.issueDelivery(tx, s, delivery.id, {
          issuerReleaseId: issuerId,
          issueDate: "2026-11-30",
          dueDate: "2026-12-30",
          confirmed: true,
        });
        expect(invoice.snapshot).toMatchObject({
          total: "3.95",
          lines: [
            {
              unitNet: "1.66",
              amount: "3.32",
              tax: "0.63",
              salesDescription: "Pinned legal text",
            },
          ],
        });
      });
    });

    it("resolves scoped Sales defaults, accepts document overrides and preserves the exact offer and invoice text", async () => {
      const previousSettings = await authDb.project.findUniqueOrThrow({
        where: { id: projectId },
        select: { language: true, contentLanguages: true },
      });
      const frenchName = "Œuvre synthétique";
      const frenchDescription =
        "Intervention sur place. ".repeat(26).trim() + "\nContrôle final (€).";
      const storedDescription =
        "Description négociée.\nLivraison convenue dès la signature.";
      const storedName = "Œuvre pour le devis";
      await authDb.project.update({
        where: { id: projectId },
        data: { language: "de", contentLanguages: ["de", "fr", "fr-CA"] },
      });
      try {
        const { itemId, articleId } = await run(async (tx, scope) => {
          const item = await sales.createStockItem(tx, scope, {
            sku: randomUUID(),
            variant: "Kanonischer Name",
            unit: "piece",
            location: "Sales fixture",
          });
          await sales.moveStock(tx, scope, item.id, {
            externalKey: randomUUID(),
            kind: "receipt",
            delta: 1,
            reason: "Synthetic receipt",
          });
          const { articleId } = await tx.financeStockItem.findUniqueOrThrow({
            where: { id: item.id },
          });
          await tx.inventoryArticleContent.createMany({
            data: [
              {
                workspaceId,
                projectId,
                articleId,
                locale: "de",
                salesDescription: "Standardverkaufstext",
              },
              {
                workspaceId,
                projectId,
                articleId,
                locale: "fr",
                name: frenchName,
                salesDescription: frenchDescription,
                shortDescription: "PUBLIC-OTHER-TEXT",
                purchaseDescription: "PROCUREMENT-OTHER-TEXT",
                internalDescription: "PRIVATE-OTHER-TEXT",
              },
              {
                workspaceId,
                projectId,
                articleId,
                locale: "fr-CA",
                salesDescription: "",
              },
            ],
          });
          return { itemId: item.id, articleId };
        });
        const previewPath = `/finance/sales/offer-text?itemId=${itemId}`;
        const preview = await call(
          "owner",
          "GET",
          `${previewPath}&contentLanguage=fr`,
        );
        expect(preview.statusCode, preview.body).toBe(200);
        expect(preview.json()).toEqual({
          contentLanguage: "fr",
          articleName: frenchName,
          description: frenchDescription,
        });
        const projectDefault = await call("owner", "GET", previewPath);
        expect(projectDefault.json()).toEqual({
          contentLanguage: "de",
          articleName: "Kanonischer Name",
          description: "Standardverkaufstext",
        });
        const explicitEmpty = await call(
          "owner",
          "GET",
          `${previewPath}&contentLanguage=fr-CA`,
        );
        expect(explicitEmpty.json()).toEqual({
          contentLanguage: "fr-CA",
          articleName: "Kanonischer Name",
          description: "",
        });
        expect(
          (await call("owner", "GET", `${previewPath}&contentLanguage=es`))
            .statusCode,
        ).toBe(400);
        expect(
          (await call("viewer", "GET", `${previewPath}&contentLanguage=fr`))
            .statusCode,
        ).toBe(403);
        expect(
          (await call("owner", "GET", previewPath, undefined, otherProjectId))
            .statusCode,
        ).toBe(404);

        const line = {
          itemId,
          quantity: 1,
          unitNet: "30.00",
          taxBasisPoints: 1900,
          categoryId,
        };
        const request = {
          companyId,
          externalKey: randomUUID(),
          revision: 1,
          snapshot: {
            businessType: "B2B",
            currency: "EUR",
            contentLanguage: "fr",
            recipient: {
              name: "Acheteur synthétique",
              address: "2 rue du Test",
              country: profile.address.country,
            },
            lines: [line],
          },
        };
        const draft = await call(
          "owner",
          "POST",
          "/finance/sales/offers",
          request,
        );
        expect(draft.statusCode, draft.body).toBe(200);
        expect(draft.json()).toMatchObject({
          snapshot: {
            contentLanguage: "fr",
            lines: [
              {
                articleName: frenchName,
                salesDescription: frenchDescription,
                description: frenchName,
              },
            ],
          },
        });
        expect(draft.json()).not.toHaveProperty("requestHash");
        const unsupportedRequest = {
          ...request,
          externalKey: randomUUID(),
          snapshot: {
            ...request.snapshot,
            lines: [{ ...line, salesDescription: "製品の設置" }],
          },
        };
        const unsupported = await call(
          "owner",
          "POST",
          "/finance/sales/offers",
          unsupportedRequest,
        );
        expect(unsupported.statusCode, unsupported.body).toBe(200);
        expect(unsupported.json().snapshot.lines[0].salesDescription).toBe(
          "製品の設置",
        );
        const denied = await call(
          "owner",
          "POST",
          `/finance/sales/offers/${unsupported.json().id}/accept`,
          {},
        );
        expect(denied.statusCode, denied.body).toBe(422);
        expect(denied.json()).toMatchObject({
          error: { code: "OFFER_TEXT_PDF_UNSUPPORTED" },
        });
        const remainingDraft = await run((tx) =>
          tx.financeSaleOffer.findUniqueOrThrow({
            where: { id: unsupported.json().id },
          }),
        );
        expect(remainingDraft.acceptedAt).toBeNull();
        const corrected = await call("owner", "POST", "/finance/sales/offers", {
          ...unsupportedRequest,
          revision: 2,
          snapshot: {
            ...request.snapshot,
            lines: [{ ...line, salesDescription: "Installation du produit" }],
          },
        });
        expect(corrected.statusCode, corrected.body).toBe(200);
        const correctedAcceptance = await call(
          "owner",
          "POST",
          `/finance/sales/offers/${corrected.json().id}/accept`,
          {},
        );
        expect(correctedAcceptance.statusCode, correctedAcceptance.body).toBe(
          200,
        );

        const editedRequest = {
          ...request,
          revision: 2,
          snapshot: {
            ...request.snapshot,
            lines: [
              {
                ...line,
                articleName: storedName,
                salesDescription: storedDescription,
              },
            ],
          },
        };
        const edited = await call(
          "owner",
          "POST",
          "/finance/sales/offers",
          editedRequest,
        );
        expect(edited.statusCode, edited.body).toBe(200);
        expect(edited.json().snapshot).toMatchObject({
          contentLanguage: "fr",
          lines: [
            { articleName: storedName, salesDescription: storedDescription },
          ],
        });
        const editedOfferId = edited.json().id;
        await run(async (tx) => {
          await tx.inventoryArticle.update({
            where: { id: articleId },
            data: { name: "Neuer Artikelname" },
          });
          await tx.inventoryArticleContent.update({
            where: {
              projectId_articleId_locale: {
                projectId,
                articleId,
                locale: "fr",
              },
            },
            data: {
              name: "Nouvel intitulé",
              salesDescription: "Nouveau texte",
            },
          });
        });
        const retry = await call(
          "owner",
          "POST",
          "/finance/sales/offers",
          request,
        );
        expect(retry.statusCode, retry.body).toBe(200);
        expect(retry.json().snapshot).toEqual(draft.json().snapshot);
        const conflict = await call("owner", "POST", "/finance/sales/offers", {
          ...request,
          snapshot: { ...request.snapshot, contentLanguage: "de" },
        });
        expect(conflict.statusCode).toBe(409);
        expect(conflict.json()).toMatchObject({
          error: { code: "RETRY_CONFLICT" },
        });

        expect(
          (
            await call(
              "owner",
              "POST",
              `/finance/sales/offers/${editedOfferId}/accept`,
              {},
            )
          ).statusCode,
        ).toBe(200);
        const orderResponse = await call(
          "owner",
          "POST",
          `/finance/sales/offers/${editedOfferId}/order`,
          {},
        );
        expect(orderResponse.statusCode, orderResponse.body).toBe(200);
        const order = orderResponse.json();
        expect(order.lines).toMatchObject([
          {
            articleName: storedName,
            salesDescription: storedDescription,
            itemId,
          },
        ]);
        const invoice = await run(async (tx, scope) => {
          await sales.reserve(tx, scope, order.id, {
            externalKey: randomUUID(),
            lines: [{ lineId: order.lines[0].id, quantity: 1 }],
          });
          const delivery = await sales.deliver(tx, scope, order.id, {
            externalKey: randomUUID(),
            deliveredOn: "2026-11-30",
            lines: [{ lineId: order.lines[0].id, quantity: 1 }],
          });
          return sales.issueDelivery(tx, scope, delivery.id, {
            issuerReleaseId: issuerId,
            issueDate: "2026-11-30",
            dueDate: "2026-12-30",
            confirmed: true,
          });
        });
        expect(invoice.snapshot).toMatchObject({
          contentLanguage: "fr",
          lines: [
            { articleName: storedName, salesDescription: storedDescription },
          ],
        });
        expect(invoice.finance).not.toBeNull();
        const pdf = await call(
          "owner",
          "GET",
          `/finance/sales/invoices/${invoice.id}/pdf`,
        );
        expect(pdf.statusCode, pdf.body).toBe(200);
        expect(pdf.rawPayload.includes(Buffer.from("/Lang (fr)"))).toBe(true);
        const extracted = await extractDocument(
          pdf.rawPayload,
          "application/pdf",
        );
        expect(extracted.text).toContain(storedName);
        expect(extracted.text).toContain(storedDescription);
        expect(extracted.text).not.toContain("Nouveau texte");

        const groupId = await run(async (tx) => {
          const base = { workspaceId, projectId };
          const axisGroup = await tx.inventoryAttributeGroup.create({
            data: {
              ...base,
              id: randomUUID(),
              code: "SAL_INHERIT",
              name: "Sales synthetic axes",
            },
          });
          const axis = await tx.inventoryAttributeDefinition.create({
            data: {
              ...base,
              id: randomUUID(),
              groupId: axisGroup.id,
              code: "SAL_AXIS",
              name: "Sales synthetic axis",
              kind: "single",
              variantAxis: true,
            },
          });
          const option = await tx.inventoryAttributeOption.create({
            data: {
              ...base,
              id: randomUUID(),
              definitionId: axis.id,
              code: "STANDARD",
              name: "Standard",
            },
          });
          await tx.inventoryUnit.upsert({
            where: { projectId_code: { projectId, code: "piece" } },
            create: {
              ...base,
              code: "piece",
              label: "Piece",
              dimension: "count",
              factorNumerator: "1",
              factorDenominator: "1",
            },
            update: {},
          });
          const parent = await tx.inventoryVariantGroup.create({
            data: {
              ...base,
              id: randomUUID(),
              code: "SAL_VARIANT",
              name: "Sales synthetic group",
              baseUnitCode: "piece",
              axisIds: [axis.id],
            },
          });
          await tx.inventoryVariant.create({
            data: {
              ...base,
              articleId,
              groupId: parent.id,
              optionIds: [option.id],
            },
          });
          await tx.inventoryArticleContent.update({
            where: {
              projectId_articleId_locale: {
                projectId,
                articleId,
                locale: "fr",
              },
            },
            data: { name: null, salesDescription: null },
          });
          await tx.inventoryVariantGroupContent.create({
            data: {
              ...base,
              groupId: parent.id,
              locale: "fr",
              name: "Connecteur partagé",
              salesDescription: "Première description familiale",
            },
          });
          return parent.id;
        });
        const inheritedRequest = { ...request, externalKey: randomUUID() };
        const beforeGroupEdit = await call(
          "owner",
          "POST",
          "/finance/sales/offers",
          inheritedRequest,
        );
        expect(beforeGroupEdit.statusCode, beforeGroupEdit.body).toBe(200);
        expect(beforeGroupEdit.json().snapshot).toMatchObject({
          lines: [
            {
              articleName: "Connecteur partagé",
              salesDescription: "Première description familiale",
            },
          ],
        });
        await run((tx) =>
          tx.inventoryVariantGroupContent.update({
            where: {
              projectId_groupId_locale: { projectId, groupId, locale: "fr" },
            },
            data: {
              salesDescription: "Description familiale révisée",
              version: { increment: 1 },
            },
          }),
        );
        const afterGroupEdit = await call(
          "owner",
          "POST",
          "/finance/sales/offers",
          {
            ...inheritedRequest,
            externalKey: randomUUID(),
          },
        );
        expect(afterGroupEdit.statusCode, afterGroupEdit.body).toBe(200);
        expect(afterGroupEdit.json().snapshot.lines[0]).toMatchObject({
          salesDescription: "Description familiale révisée",
        });
        const inheritedReplay = await call(
          "owner",
          "POST",
          "/finance/sales/offers",
          inheritedRequest,
        );
        expect(inheritedReplay.statusCode, inheritedReplay.body).toBe(200);
        expect(inheritedReplay.json().snapshot).toEqual(
          beforeGroupEdit.json().snapshot,
        );
      } finally {
        await authDb.project.update({
          where: { id: projectId },
          data: previousSettings,
        });
      }
    });

    it("replays a pre-localization offer without rewriting its historical snapshot", async () => {
      const id = randomUUID();
      const request = {
        companyId,
        externalKey: randomUUID(),
        revision: 1,
        snapshot: {
          businessType: "B2B",
          currency: "EUR",
          recipient: {
            name: "Historical buyer",
            address: "2 Original Road",
            country: "US",
          },
          lines: [
            {
              quantity: 1,
              unitNet: "30",
              taxBasisPoints: 0,
              description: "Historical draft line",
            },
          ],
        },
      };
      await run((tx) =>
        tx.financeSaleOffer.create({
          data: { ...request, id, workspaceId, projectId },
        }),
      );
      const response = await call(
        "owner",
        "POST",
        "/finance/sales/offers",
        request,
      );
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toMatchObject({ id });
      expect(response.json().snapshot).toEqual(request.snapshot);
      const stored = await run((tx) =>
        tx.financeSaleOffer.findUniqueOrThrow({ where: { id } }),
      );
      expect(stored.snapshot).toEqual(request.snapshot);
      expect(stored.requestHash).toBeNull();
    });

    it("freezes canonical customer billing and shipping selections in native Sales documents", async () => {
      const companyId = randomUUID();
      const otherPartnerId = partnerId;
      const testPartnerId = randomUUID();
      const mainId = randomUUID();
      const billingId = randomUUID();
      const shippingId = randomUUID();
      const otherBillingId = randomUUID();
      const tenant = { workspaceId, projectId };
      await run(async (tx) => {
        await tx.financeCounterparty.create({
          data: {
            ...tenant,
            id: testPartnerId,
            name: "Synthetic document addresses",
            normalizedName: "synthetic document addresses",
            roles: ["customer"],
          },
        });
        await tx.crmCompany.create({
          data: {
            ...tenant,
            id: companyId,
            counterpartyId: testPartnerId,
            name: "Synthetic document addresses",
            externalKey: randomUUID(),
          },
        });
        const base = {
          ...tenant,
          partnerId: testPartnerId,
          audience: "crm",
          city: "Ottawa",
          countryCode: "CA",
          postalCode: "K1A 0B1",
          isDefault: true,
        };
        await tx.businessPartnerAddress.createMany({
          data: [
            {
              ...base,
              id: mainId,
              kind: "main",
              street: "Original Main Street",
              houseNumber: "10",
            },
            {
              ...base,
              id: billingId,
              kind: "billing",
              street: "Original Billing Avenue",
              extra: "Suite 301",
              isDefault: false,
            },
            {
              ...base,
              id: shippingId,
              kind: "shipping",
              street: "Original Shipping Lane",
              region: "Ontario",
            },
            {
              ...base,
              id: randomUUID(),
              kind: "returns",
              street: "Hidden Return Address",
            },
            {
              ...base,
              id: randomUUID(),
              audience: "inventory",
              kind: "shipping",
              street: "Hidden Inventory Address",
            },
            {
              ...base,
              id: otherBillingId,
              partnerId: otherPartnerId,
              kind: "billing",
              street: "Other Partner",
              isDefault: false,
            },
          ],
        });
      });
      const base = "/finance/sales";
      const directoryUrl = `${base}/offer-addresses?companyId=${companyId}`;
      const choices = await call("owner", "GET", directoryUrl);
      expect(choices.statusCode, choices.body).toBe(200);
      expect(choices.headers["cache-control"]).toContain("no-store");
      expect(
        choices
          .json()
          .items.map(({ id }: { id: string }) => id)
          .sort(),
      ).toEqual([mainId, billingId, shippingId].sort());
      const { version } = choices.json();
      expect((await call("viewer", "GET", directoryUrl)).statusCode).toBe(403);
      expect(
        (await call("owner", "GET", directoryUrl, undefined, otherProjectId))
          .statusCode,
      ).toBe(404);

      const draft = {
        companyId,
        revision: 1,
        externalKey: randomUUID(),
        snapshot: {
          businessType: "B2B",
          currency: "EUR",
          lines: [
            {
              quantity: 1,
              unitNet: "1.00",
              taxBasisPoints: 0,
              description: "Synthetic service",
            },
          ],
        },
      };
      const submit = (body: object) =>
        call("owner", "POST", `${base}/offers`, body);
      for (const id of [shippingId, otherBillingId]) {
        const denied = await submit({
          ...draft,
          addressSelection: { version, billing: id },
        });
        expect(denied.statusCode, denied.body).toBe(422);
      }
      const wrongCountry = await submit({
        ...draft,
        addressSelection: { version, billing: "default", shipping: "default" },
        snapshot: {
          ...draft.snapshot,
          destination: { kind: "delivery", country: "DE" },
        },
      });
      expect(wrongCountry.statusCode, wrongCountry.body).toBe(409);

      const originalRequest = {
        ...draft,
        addressSelection: { version, billing: "default", shipping: "default" },
      };
      const original = await submit(originalRequest);
      expect(original.statusCode, original.body).toBe(200);
      expect(original.json().snapshot).toMatchObject({
        recipient: {
          name: "Synthetic document addresses",
          address: "Original Main Street 10\nK1A 0B1 Ottawa",
          country: "CA",
        },
        documentAddresses: {
          billing: { id: mainId },
          shipping: { id: shippingId },
        },
        destination: { kind: "delivery", country: "CA" },
      });
      const alternate = await submit({
        ...draft,
        externalKey: randomUUID(),
        addressSelection: { version, billing: billingId, shipping: null },
      });
      expect(alternate.statusCode, alternate.body).toBe(200);
      expect(alternate.json().snapshot.recipient.address).toContain(
        "Original Billing Avenue\nSuite 301",
      );
      expect(
        alternate.json().snapshot.documentAddresses.shipping,
      ).toBeUndefined();

      await run(async (tx) => {
        await tx.financeCounterparty.updateMany({
          where: { ...tenant, id: testPartnerId },
          data: { version: { increment: 1 } },
        });
        await tx.businessPartnerAddress.updateMany({
          where: {
            ...tenant,
            partnerId: testPartnerId,
            id: { in: [mainId, shippingId] },
          },
          data: { street: "Current changed address" },
        });
      });
      const stale = await submit({
        ...originalRequest,
        externalKey: randomUUID(),
      });
      expect(stale.statusCode, stale.body).toBe(409);
      const replay = await submit(originalRequest);
      expect(replay.statusCode, replay.body).toBe(200);
      expect(replay.json()).toEqual(original.json());
      const next = await submit({ ...draft, revision: 2 });
      expect(next.statusCode, next.body).toBe(200);
      expect(next.json().snapshot).toEqual(original.json().snapshot);

      const offerId = next.json().id as string;
      expect(
        (await call("owner", "POST", `${base}/offers/${offerId}/accept`))
          .statusCode,
      ).toBe(200);
      const ordered = await call(
        "owner",
        "POST",
        `${base}/offers/${offerId}/order`,
      );
      expect(ordered.statusCode, ordered.body).toBe(200);
      const order = ordered.json();
      expect(order.documentAddresses.shipping.street).toBe(
        "Original Shipping Lane",
      );
      const delivery = await run((tx, s) =>
        sales.deliver(tx, s, order.id, {
          externalKey: randomUUID(),
          deliveredOn: "2026-11-30",
          lines: [{ lineId: order.lines[0].id, quantity: 1 }],
        }),
      );
      const deliveryRecord = await call(
        "owner",
        "GET",
        `${base}/records/delivery/${delivery.id}`,
      );
      expect(deliveryRecord.statusCode, deliveryRecord.body).toBe(200);
      expect(deliveryRecord.json().documentAddresses).toMatchObject({
        shipping: { street: "Original Shipping Lane" },
      });
      expect(deliveryRecord.json().documentAddresses.billing).toBeUndefined();

      const issue = {
        issuerReleaseId: issuerId,
        issueDate: "2026-11-30",
        dueDate: "2026-12-30",
        confirmed: true,
      };
      await expect(
        run((tx, s) => sales.issueDelivery(tx, s, delivery.id, issue)),
      ).rejects.toMatchObject({ code: "SALES_TAX_CROSS_BORDER_REVIEW_REQUIRED" });

      const canadianIssuer = await run(async (tx, s) => {
        const current = await tx.projectCompanyData.findFirstOrThrow({
          where: { projectId },
        });
        const canadian = await saveCompanyData(tx, s, {
          version: current.version,
          profile: {
            ...emptyCompanyProfile,
            legalName: "Synthetic Canadian issuer",
            legalForm: "Ltd.",
            address: {
              ...emptyCompanyProfile.address,
              street: "1 Synthetic Issuer Avenue",
              postalCode: "K1A 0B1",
              city: "Ottawa",
              country: "CA",
            },
            taxNumber: "SYNTHETIC-CA",
          },
        });
        const issuer = await sales.releaseIssuer(tx, s, {
          profileVersion: canadian.version,
          confirmed: true,
          fields: ["legalName", "legalForm", "address", "taxNumber"],
        });
        await saveCompanyData(tx, s, { version: canadian.version, profile });
        return issuer;
      });
      const invoice = await run((tx, s) =>
        sales.issueDelivery(tx, s, delivery.id, {
          ...issue,
          issuerReleaseId: canadianIssuer.id,
        }),
      );
      const invoiceRecord = await call(
        "owner",
        "GET",
        `${base}/records/invoice/${invoice.id}`,
      );
      expect(invoiceRecord.json().documentAddresses).toMatchObject({
        billing: { street: "Original Main Street" },
      });
      const pdf = await call(
        "owner",
        "GET",
        `${base}/invoices/${invoice.id}/pdf`,
      );
      expect(pdf.statusCode, pdf.body).toBe(200);
      expect(
        pdf.rawPayload.includes(Buffer.from("Original Main Street 10")),
      ).toBe(true);
      expect(
        pdf.rawPayload.includes(Buffer.from("Current changed address")),
      ).toBe(false);
    });

    it("denies the legacy Sales API when the Sales module is disabled even while Finance is enabled", async () => {
      await run((tx) =>
        tx.projectModule.upsert({
          where: {
            workspaceId_projectId_moduleId: {
              workspaceId,
              projectId,
              moduleId: "sales",
            },
          },
          create: {
            workspaceId,
            projectId,
            moduleId: "sales",
            enabled: false,
            moduleVersion: "2.0.0",
            settings: {},
          },
          update: { enabled: false },
        }),
      );
      try {
        expect((await call("owner", "GET", "/finance/sales")).statusCode).toBe(
          404,
        );
      } finally {
        await run((tx) =>
          tx.projectModule.update({
            where: {
              workspaceId_projectId_moduleId: {
                workspaceId,
                projectId,
                moduleId: "sales",
              },
            },
            data: { enabled: true },
          }),
        );
      }
    });
    it("blocks new offers and unaccepted commitments while retaining accepted Sales history", async () => {
      const current = await order("EUR", "B2B", 2, 4);
      const original = await run((tx) =>
        tx.financeSaleOffer.findUniqueOrThrow({
          where: { id: current.offerId },
        }),
      );
      const offer = {
        companyId,
        revision: 1,
        externalKey: randomUUID(),
        snapshot: original.snapshot,
      };
      const drafts = await run(async (tx, scope) => {
        const pending = await sales.createOffer(tx, scope, offer);
        const accepted = await sales.createOffer(tx, scope, {
          ...offer,
          externalKey: randomUUID(),
        });
        await sales.acceptOffer(tx, scope, accepted.id);
        return { pending, accepted };
      });
      const setBlock = (blocked: boolean) =>
        run(async (tx, scope) => {
          const { version } = await tx.financeCounterparty.findUniqueOrThrow({
            where: { id: partnerId },
          });
          return changePartnerMaster(tx, scope, partnerId, {
            version,
            operation: "update_identity",
            blocked,
          });
        });
      await setBlock(true);
      try {
        expect(
          await run((tx, scope) => sales.createOffer(tx, scope, offer)),
        ).toMatchObject({
          id: drafts.pending.id,
        });
        for (const payload of [
          { ...offer, externalKey: randomUUID() },
          { ...offer, revision: 2 },
        ]) {
          const result = await call(
            "owner",
            "POST",
            "/finance/sales/offers",
            payload,
          );
          expect(result.statusCode, result.body).toBe(409);
          expect(result.json()).toMatchObject({
            error: { code: "PARTNER_BLOCKED" },
          });
        }
        const attempt = await call(
          "owner",
          "POST",
          `/finance/sales/offers/${drafts.pending.id}/accept`,
        );
        expect(attempt.statusCode, attempt.body).toBe(409);
        expect(attempt.json()).toMatchObject({
          error: { code: "PARTNER_BLOCKED" },
        });

        const replay = await run((tx, scope) =>
          sales.acceptOffer(tx, scope, drafts.accepted.id),
        );
        expect(replay.acceptedAt).toBeInstanceOf(Date);
        expect(
          await run((tx, scope) =>
            sales.createOrder(tx, scope, drafts.accepted.id),
          ),
        ).toMatchObject({
          offerId: drafts.accepted.id,
        });
        expect(
          await run((tx, scope) => sales.createOrder(tx, scope, original.id)),
        ).toMatchObject({
          id: current.id,
        });
        expect(
          await run((tx, scope) => sales.orderView(tx, scope, current.id)),
        ).toMatchObject({
          id: current.id,
        });
      } finally {
        await setBlock(false);
      }
      expect(
        await run((tx, scope) =>
          sales.acceptOffer(tx, scope, drafts.pending.id),
        ),
      ).toMatchObject({
        id: drafts.pending.id,
        acceptedAt: expect.any(Date),
      });
    });
  },
);
