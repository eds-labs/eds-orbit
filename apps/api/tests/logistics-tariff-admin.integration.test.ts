import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, closeDatabase } from "../../../packages/db/src/index.ts";
import { CLIENT_IP_HEADER } from "../src/client-ip.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP04.09 Logistics tariff catalog",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let f: Awaited<ReturnType<typeof shippingFixture>>;
    const cookies = new Map<string, string>();
    let requestNo = 0;
    const call = (
      who: string,
      method: "GET" | "POST" | "PATCH" | "PUT",
      path: string,
      payload?: object,
      project = f.projectId,
    ) =>
      app.inject({
        method,
        url: path.startsWith("/api/")
          ? path
          : `/api/projects/${project}/finance/shipping/tariffs${path}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: cookies.get(who) || "",
          [CLIENT_IP_HEADER]: `198.18.39.${++requestNo}`,
          ...(Buffer.isBuffer(payload)
            ? {
                "content-type": "application/octet-stream",
                "x-file-type": "image/png",
              }
            : {}),
        },
        ...(payload ? { payload } : {}),
      });
    async function result(response: ReturnType<typeof call>) {
      const row = await response;
      expect(row.statusCode, row.body).toBe(200);
      return row.json();
    }

    beforeAll(async () => {
      Object.assign(process.env, {
        ORBIT_FINANCE: "true",
        ORBIT_MODULES: "true",
        ORBIT_MODULE_ROLES: "true",
        EXECUTION_MODE: "test",
        ENABLE_EXTERNAL_WRITES: "false",
        ORBIT_FILES: "true",
        ORBIT_CONNECTIONS: "true",
        FILES_BACKEND: "database",
        FILES_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
        ORBIT_LOGISTICS_TRACKING_HOSTS: "tracking.example.test",
      });
      f = await shippingFixture();
      app = await buildServer();
      for (const who of ["owner", "editor", "viewer"]) {
        const { email, password } = f.people[who]!;
        const response = await call("", "POST", "/api/auth/sign-in/email", {
          email,
          password,
        });
        expect(response.statusCode).toBe(200);
        const header = response.headers["set-cookie"];
        cookies.set(
          who,
          (Array.isArray(header) ? header : [header])
            .map((value) => value!.split(";")[0])
            .join("; "),
        );
      }
    }, 30_000);
    afterAll(async () => {
      await app?.close();
      if (f) await authDb.workspace.delete({ where: { id: f.workspaceId } });
      await closeDatabase();
    });

    it("keeps zone and rule authoring owner-only, validates references, and records append-only revisions", async () => {
      const zoneInput = {
        code: "DE",
        name: "Synthetic zone",
        countries: ["DE"],
        active: true,
      };
      expect(
        (await call("editor", "POST", "/zones", zoneInput)).statusCode,
      ).toBe(403);
      expect((await call("viewer", "GET", "/rules")).statusCode).toBe(403);
      const zone = await result(call("owner", "POST", "/zones", zoneInput));
      expect(await result(call("owner", "POST", "/zones", zoneInput))).toEqual(
        zone,
      );

      const methodId = await f.run(async (tx, scope) => {
        const scopeFields = {
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
        };
        const sender = await tx.logisticsSenderProfile.create({
          data: {
            id: randomUUID(),
            ...scopeFields,
            code: "TARIFF-SENDER",
            name: "Synthetic sender",
            address: f.parcel.sender,
          },
        });
        const method = await tx.logisticsShippingMethod.create({
          data: {
            id: randomUUID(),
            ...scopeFields,
            code: "TARIFF-PICKUP",
            name: "Synthetic pickup",
            type: "pickup",
            senderProfileId: sender.id,
          },
        });
        return method.id;
      });
      const fields = {
        name: "Synthetic tariff",
        methodId,
        zoneId: zone.id,
        priority: 10,
        validFrom: "2026-12-01T10:00:00+01:00",
        validUntil: "2027-01-01T00:00:00Z",
        enabled: true,
        conditions: { postal: { country: "DE", mode: "prefix", value: "01" } },
        effect: {
          eligibility: "allow",
          price: { kind: "fixed", amount: "12.5", currency: "EUR" },
        },
      };
      const rule = await result(
        call("owner", "POST", "/rules", { ...fields, code: "SYNTHETIC" }),
      );
      expect(
        await result(
          call("owner", "POST", "/rules", { ...fields, code: "SYNTHETIC" }),
        ),
      ).toEqual(rule);
      expect(rule).toMatchObject({
        version: 1,
        validFrom: "2026-12-01T09:00:00.000Z",
      });
      expect(
        (
          await call("owner", "POST", "/rules", {
            ...fields,
            code: "FOREIGN",
            methodId: randomUUID(),
          })
        ).statusCode,
      ).toBe(409);
      expect(
        (
          await call("owner", "POST", "/rules", {
            ...fields,
            code: "INVERTED",
            validUntil: fields.validFrom,
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await call("owner", "POST", "/rules", {
            ...fields,
            code: "MISSING-GROUP",
            conditions: { customerGroupIds: [randomUUID()] },
          })
        ).statusCode,
      ).toBe(409);

      const changed = await result(
        call("owner", "PATCH", "/rules/" + rule.id, {
          ...fields,
          version: 1,
          name: "Second revision",
        }),
      );
      expect(changed).toMatchObject({
        id: rule.id,
        version: 2,
        name: "Second revision",
      });
      expect(changed.revisionId).not.toBe(rule.revisionId);
      expect(
        (
          await call("owner", "PATCH", "/rules/" + rule.id, {
            ...fields,
            version: 1,
          })
        ).statusCode,
      ).toBe(409);
      expect(await result(call("owner", "GET", "/rules"))).toEqual({
        items: [changed],
      });
      expect(
        await result(
          call("owner", "GET", "/rules", undefined, f.otherProjectId),
        ),
      ).toEqual({ items: [] });
      expect(
        await f.run((tx) =>
          tx.logisticsShippingRuleRevision.findMany({
            where: { ruleId: rule.id },
            select: { id: true, version: true },
            orderBy: { version: "asc" },
          }),
        ),
      ).toEqual([
        { id: rule.revisionId, version: 1 },
        { id: changed.revisionId, version: 2 },
      ]);
    });
    it("blocks tariff authoring when the Logistics entitlement is removed", async () => {
      setEntitlementsResolver(() => ({
        ...defaultEntitlements(),
        modulesAllowed: new Set(["finance"]),
      }));
      try {
        const denied = await call("owner", "POST", "/zones", {
          code: "DENIED",
          name: "Disabled Logistics",
          countries: ["DE"],
          active: true,
        });
        expect(denied.statusCode).toBe(403);
        expect(denied.json()).toMatchObject({
          error: { code: "MODULE_ENTITLEMENT_REQUIRED" },
        });
      } finally {
        setEntitlementsResolver();
      }
    });
  },
);
