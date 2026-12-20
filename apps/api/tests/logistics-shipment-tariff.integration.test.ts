import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, closeDatabase } from "../../../packages/db/src/index.ts";
import type {
  ShippingTariffPreview,
  ShippingTariffSnapshot,
} from "../../../packages/schemas/src/logistics-tariff-shipment.ts";
import { CLIENT_IP_HEADER } from "../src/client-ip.ts";
import * as sales from "../src/modules/sales/service.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP04.09 native shipment tariff",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let f: Awaited<ReturnType<typeof shippingFixture>>;
    let method: { id: string; version: number };
    const cookie = new Map<string, string>();
    let requestNo = 0;
    const call = (
      method: "GET" | "POST" | "PATCH",
      path: string,
      payload?: object,
      who = "owner",
    ) =>
      app.inject({
        method,
        url: path.startsWith("/api/")
          ? path
          : `/api/projects/${f.projectId}/finance/shipping${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookie.get(who) || "",
          [CLIENT_IP_HEADER]: `198.18.39.${++requestNo}`,
        },
        ...(payload ? { payload } : {}),
      });
    const result = async <T>(request: ReturnType<typeof call>): Promise<T> => {
      const response = await request;
      expect(response.statusCode, response.body).toBe(200);
      return response.json();
    };
    const draft = async () => {
      const order = await f.replayShopMessage();
      const lineId = order.lines[0]!.id;
      const delivery = await f.run((tx, scope) =>
        sales.deliver(tx, scope, order.id, {
          externalKey: randomUUID(),
          deliveredOn: "2026-11-29",
          lines: [{ lineId, quantity: 1 }],
        }),
      );
      const { sender: _sender, ...parcel } = f.parcel;
      return {
        deliveryId: delivery.id,
        lines: [{ lineId, quantity: 1 }],
        parcel,
      };
    };
    const ruleFields = () => ({
      name: "Synthetic rate",
      methodId: method.id,
      zoneId: null,
      priority: 10,
      validFrom: "2026-01-01T00:00:00Z",
      validUntil: null,
      enabled: true,
      conditions: {},
      effect: {
        eligibility: "allow",
        price: { kind: "fixed", amount: "5.45", currency: "EUR" },
      },
    });
    const preview = (input: Awaited<ReturnType<typeof draft>>) =>
      result<ShippingTariffPreview>(call("POST", "/tariffs/preview", input));

    beforeAll(async () => {
      Object.assign(process.env, {
        ORBIT_FINANCE: "true",
        ORBIT_CRM: "true",
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
      });
      f = await shippingFixture();
      app = await buildServer();
      for (const who of ["owner", "editor"]) {
        const { email, password } = f.people[who]!;
        const response = await call("POST", "/api/auth/sign-in/email", {
          email,
          password,
        });
        expect(response.statusCode).toBe(200);
        const header = response.headers["set-cookie"];
        cookie.set(
          who,
          (Array.isArray(header) ? header : [header])
            .map((value) => value!.split(";")[0])
            .join("; "),
        );
      }
      const carrier = await result<{ id: string }>(
        call("POST", "/master/carriers", {
          code: "TARIFF-CARRIER",
          name: "Synthetic carrier",
          logoFileId: null,
          trackingUrlTemplate: null,
        }),
      );
      const account = await result<{ id: string }>(
        call("POST", "/master/accounts", {
          code: "TARIFF-ACCOUNT",
          name: "Synthetic manual account",
          carrierId: carrier.id,
          customerNumber: null,
          contractReference: null,
          connectionId: null,
          environment: "manual",
          productCodes: ["parcel"],
          capabilities: { tracking: false, pdfLabel: false, insurance: false },
        }),
      );
      const sender = await result<{ id: string }>(
        call("POST", "/master/senders", {
          code: "TARIFF-SENDER",
          name: "Synthetic sender",
          address: f.parcel.sender,
        }),
      );
      method = await result(
        call("POST", "/master/methods", {
          code: "TARIFF-METHOD",
          name: "Synthetic method",
          type: "standard",
          accountId: account.id,
          senderProfileId: sender.id,
          productCode: "parcel",
          baseAmount: "9.90",
          baseCurrency: "EUR",
          taxClassId: null,
          transitDays: 2,
          insuranceText: null,
          trackingRequired: false,
          mailEnabled: false,
          labelFormat: null,
          defaultPackagingId: null,
        }),
      );
    }, 30_000);

    afterAll(async () => {
      await app?.close();
      if (f) await authDb.workspace.delete({ where: { id: f.workspaceId } });
      await closeDatabase();
    });

    it("uses frozen order values and exact parcel limits, rejects ties and stale previews, and retains the accepted revision", async () => {
      const input = await draft();
      const customerGroupId = await f.run(async (tx, scope) => {
        const tenant = {
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
        };
        await tx.projectModule.upsert({
          where: {
            workspaceId_projectId_moduleId: { ...tenant, moduleId: "crm" },
          },
          create: {
            ...tenant,
            moduleId: "crm",
            enabled: true,
            moduleVersion: "1.0.0",
          },
          update: { enabled: true },
        });
        const { counterpartyId } = await tx.crmCompany.findFirstOrThrow({
          where: { ...tenant, id: f.companies.customerA!.id },
        });
        const groupId = randomUUID();
        await tx.salesCustomerGroup.create({
          data: {
            ...tenant,
            id: groupId,
            code: "TARIFF-GROUP",
            name: "Synthetic customer group",
          },
        });
        await tx.salesCustomerProfile.create({
          data: {
            ...tenant,
            id: randomUUID(),
            partnerId: counterpartyId,
            number: 805,
            groupId,
          },
        });
        return groupId;
      });
      const zone = await result<{ id: string; version: number }>(
        call("POST", "/tariffs/zones", {
          code: "DE",
          name: "Synthetic German zone",
          countries: ["DE"],
          active: true,
        }),
      );
      const fields = {
        ...ruleFields(),
        zoneId: zone.id,
        conditions: {
          postal: { country: "DE", mode: "prefix", value: "00" },
          customerGroupIds: [customerGroupId],
          weightGrams: { max: 500 },
          volumeMm3: { max: 1_000_000 },
          orderValue: { basis: "net", min: "40.00", currency: "EUR" },
          quantity: { unitCode: "piece", min: 1, max: 1 },
        },
      };
      const original = await result<{
        id: string;
        version: number;
        revisionId: string;
      }>(call("POST", "/tariffs/rules", { ...fields, code: "DE-00" }));
      const first = (await preview(input)).options[0]!;
      expect(first).toMatchObject({
        decision: {
          eligibility: "eligible",
          price: { amount: "5.45", currency: "EUR" },
          ruleRevisionId: original.revisionId,
          zoneId: zone.id,
          chargeableWeightGrams: 500,
        },
        decisionKey: expect.any(String),
      });
      expect(
        (
          await preview({
            ...input,
            parcel: { ...input.parcel, weightGrams: 501 },
          })
        ).options[0]!.decision,
      ).toMatchObject({
        reason: "BASE_RATE",
      });
      const overlap = await result<{ id: string; version: number }>(
        call("POST", "/tariffs/rules", { ...fields, code: "TIED" }),
      );
      expect((await preview(input)).options[0]).toMatchObject({
        decision: {
          eligibility: "conflict",
          reason: "PRIORITY_CONFLICT",
          price: null,
        },
        decisionKey: null,
      });
      const creation = {
        ...input,
        externalKey: randomUUID(),
        methodId: method.id,
        methodVersion: method.version,
      };
      expect((await call("POST", "/managed", creation)).json()).toMatchObject({
        error: { code: "SHIPPING_TARIFF_NOT_ELIGIBLE" },
      });
      await result(
        call("PATCH", "/tariffs/rules/" + overlap.id, {
          ...fields,
          version: overlap.version,
          enabled: false,
        }),
      );
      const revised = await result<{
        id: string;
        version: number;
        revisionId: string;
      }>(
        call("PATCH", "/tariffs/rules/" + original.id, {
          ...fields,
          version: original.version,
          effect: { eligibility: "allow", price: { kind: "free" } },
        }),
      );
      expect(
        (
          await call("POST", "/managed", {
            ...creation,
            tariffDecisionKey: first.decisionKey,
          })
        ).json(),
      ).toMatchObject({
        error: { code: "SHIPPING_TARIFF_PREVIEW_CHANGED" },
      });
      const fresh = await preview(input);
      expect(fresh.recommendedMethodId).toBe(method.id);
      const accepted = await result<{ shipmentId: string }>(
        call("POST", "/managed", {
          ...creation,
          tariffDecisionKey: fresh.options[0]!.decisionKey,
        }),
      );
      const record = `/${accepted.shipmentId}/tariff`;
      const retained = await result<ShippingTariffSnapshot>(
        call("GET", record),
      );
      expect(retained).toMatchObject({
        decision: {
          price: { currency: "EUR" },
          ruleVersion: 2,
          ruleRevisionId: revised.revisionId,
        },
        context: {
          orderValue: { net: "40.00", gross: "47.60", currency: "EUR" },
          postalCode: "00000",
          customerGroupIds: [customerGroupId],
        },
        evidence: { orderRevision: 1, parcelBasis: "actual_parcel" },
      });
      expect(Number(retained.decision.price?.amount)).toBe(0);
      expect(
        await result(call("GET", record, undefined, "editor")),
      ).toMatchObject({
        context: { orderValue: null, customerGroupIds: null },
        evidence: { orderId: null },
      });
      await result(
        call("PATCH", "/tariffs/rules/" + revised.id, {
          ...fields,
          version: revised.version,
          enabled: false,
        }),
      );
      expect(await result(call("GET", record))).toEqual(retained);
      await f.run(async (tx) =>
        expect(
          await tx.financeShipment.findUniqueOrThrow({
            where: { id: accepted.shipmentId },
          }),
        ).toMatchObject({ costMinor: null, currency: null }),
      );
    }, 30_000);

    it("does not infer a negative hazard declaration and applies the native shipping safety veto before a rate", async () => {
      const input = await draft();
      await result(
        call("POST", "/tariffs/rules", {
          ...ruleFields(),
          code: "EXPLICITLY-SAFE",
          priority: 100,
          conditions: { hazardous: false },
        }),
      );
      expect((await preview(input)).options[0]).toMatchObject({
        decision: {
          eligibility: "incomplete",
          reason: "CONTEXT_INCOMPLETE",
          price: null,
        },
      });
      const shippingClass = await result<{ id: string }>(
        call("POST", "/classes", {
          code: "CONTROLLED",
          name: "Synthetic special class",
          kind: "dangerous",
        }),
      );
      await f.run(async (tx, scope) => {
        const { articleId } = await tx.financeStockItem.findUniqueOrThrow({
          where: { id: f.itemId },
        });
        await tx.inventoryArticleLogistics.create({
          data: {
            id: randomUUID(),
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
            articleId,
            shippingClassId: shippingClass.id,
            updatedBy: scope.userId,
          },
        });
      });
      expect((await preview(input)).options[0]).toMatchObject({
        decision: {
          eligibility: "excluded",
          reason: "SAFETY_BLOCKED",
          price: null,
        },
        decisionKey: null,
        safetyIssues: [
          expect.objectContaining({
            code: "SHIPMENT_CLASS_CAPABILITY_REQUIRED",
          }),
        ],
      });
    }, 30_000);
  },
);
