import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDb, closeDatabase } from "../../../packages/db/src/index.ts";
import { CLIENT_IP_HEADER } from "../src/client-ip.ts";
import { resolveShippingMethodForShipment } from "../src/modules/logistics/shipping-master.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { buildServer } from "../src/server.ts";
import { shippingFixture } from "./fixtures/customer-shipping.ts";

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "AP04.08c Logistics shipping master",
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
          : `/api/projects/${project}/finance/shipping/master${path}`,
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

    it("governs scoped carrier data, private Files logos and separate account environments without exposing references", async () => {
      const carrierInput = {
        code: "SYNTHETIC",
        name: "Synthetic carrier",
        logoFileId: null,
        trackingUrlTemplate:
          "https://tracking.example.test/parcel?code={trackingNumber}",
      };
      for (const template of [
        "http://tracking.example.test/{trackingNumber}",
        "https://tracking.example.test.evil.test/{trackingNumber}",
        "https://tracking.example.test@wrong.example.test/{trackingNumber}",
        "https://tracking.example.test/{trackingNumber}/{trackingNumber}",
        "https://tracking.example.test/?{trackingNumber}=value",
      ]) {
        const invalid = await call("owner", "POST", "/carriers", {
          ...carrierInput,
          trackingUrlTemplate: template,
        });
        expect(invalid.json()).toMatchObject({
          error: { code: "SHIPPING_TRACKING_TEMPLATE_INVALID" },
        });
      }
      const carrier = await result(
        call("owner", "POST", "/carriers", carrierInput),
      );
      expect(
        await result(call("owner", "POST", "/carriers", carrierInput)),
      ).toEqual(carrier);
      expect(
        (await call("editor", "POST", "/carriers", carrierInput)).statusCode,
      ).toBe(403);
      expect(
        await result(
          call("owner", "GET", "/carriers", undefined, f.otherProjectId),
        ),
      ).toMatchObject({ items: [] });

      const image = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0AAAAABJRU5ErkJggg==",
        "base64",
      );
      const logo = await result(
        call("owner", "PUT", `/carriers/${carrier.id}/logo?version=1`, image),
      );
      expect(logo).toMatchObject({
        id: carrier.id,
        code: carrier.code,
        version: 2,
        logoFileId: expect.any(String),
      });
      const readLogo = await call(
        "editor",
        "GET",
        `/carriers/${carrier.id}/logo`,
      );
      expect(readLogo.statusCode).toBe(200);
      expect(readLogo.rawPayload).toEqual(image);
      expect(
        (await call("viewer", "GET", `/carriers/${carrier.id}/logo`))
          .statusCode,
      ).toBe(403);
      expect(
        (
          await call(
            "owner",
            "GET",
            `/carriers/${carrier.id}/logo`,
            undefined,
            f.otherProjectId,
          )
        ).statusCode,
      ).toBe(404);

      const accountInput = {
        code: "MANUAL",
        name: "Manual account",
        environment: "manual",
        carrierId: carrier.id,
        customerNumber: "customer-reference",
        contractReference: "contract-reference",
        connectionId: null,
        productCodes: ["traceable"],
        capabilities: { tracking: true, pdfLabel: true, insurance: true },
      };
      const manual = await result(
        call("owner", "POST", "/accounts", accountInput),
      );
      const connection = await authDb.connection.create({
        data: {
          workspaceId: f.workspaceId,
          projectId: f.projectId,
          scope: "project",
          provider: "shipping:synthetic",
          label: "Synthetic carrier connection",
          config: { environment: "test", internalMarker: "DO_NOT_DISCLOSE" },
          createdBy: f.people.owner!.id,
          grants: {
            create: {
              workspaceId: f.workspaceId,
              projectId: f.projectId,
              createdBy: f.people.owner!.id,
              modules: ["logistics"],
              purposes: ["shipping"],
            },
          },
        },
      });
      const optionsPath = (environment: string, carrierId = carrier.id) =>
        `/accounts/connection-options?carrierId=${carrierId}&environment=${environment}`;
      const testOptions = await call("owner", "GET", optionsPath("test"));
      expect(testOptions.statusCode).toBe(200);
      expect(testOptions.headers["cache-control"]).toBe("private, no-store");
      expect(testOptions.json()).toEqual({
        items: [{ id: connection.id, label: connection.label }],
      });
      expect(await result(call("owner", "GET", optionsPath("live")))).toEqual({
        items: [],
      });
      expect(
        (
          await call(
            "owner",
            "GET",
            optionsPath("test"),
            undefined,
            f.otherProjectId,
          )
        ).statusCode,
      ).toBe(404);
      for (const who of ["editor", "viewer"]) {
        expect((await call(who, "GET", optionsPath("test"))).statusCode).toBe(
          403,
        );
      }
      const wrongProvider = await result(
        call("owner", "POST", "/carriers", {
          ...carrierInput,
          code: "OTHER",
        }),
      );
      expect(
        await result(
          call("owner", "GET", optionsPath("test", wrongProvider.id)),
        ),
      ).toEqual({ items: [] });
      const sandbox = await result(
        call("owner", "POST", "/accounts", {
          ...accountInput,
          code: "TEST",
          environment: "test",
          connectionId: connection.id,
        }),
      );
      expect(sandbox.connectionId).toBe(connection.id);
      expect(JSON.stringify(sandbox)).not.toContain("DO_NOT_DISCLOSE");
      const wrongEnvironment = await call("owner", "POST", "/accounts", {
        ...accountInput,
        code: "MISMATCH",
        environment: "live",
        connectionId: connection.id,
      });
      expect(wrongEnvironment.json()).toMatchObject({
        error: { code: "SHIPPING_METHOD_CONFIGURATION_INVALID" },
      });
      const live = await result(
        call("owner", "POST", "/accounts", {
          ...accountInput,
          code: "LIVE",
          environment: "live",
        }),
      );
      expect(new Set([manual.id, sandbox.id, live.id]).size).toBe(3);
      const editorList = await result(call("editor", "GET", "/accounts"));
      expect(editorList.items).toHaveLength(3);
      expect(editorList.items).toEqual(
        editorList.items.map((row: object) => ({
          ...row,
          customerNumber: null,
          contractReference: null,
          connectionId: null,
        })),
      );

      const emptyAccount = {
        ...accountInput,
        code: "MANUAL-EMPTY",
        productCodes: [],
      };
      const empty = await result(
        call("owner", "POST", "/accounts", emptyAccount),
      );
      expect(empty).toMatchObject({
        productCodes: [],
        connectionId: null,
        version: 1,
      });
      expect(
        await result(call("owner", "POST", "/accounts", emptyAccount)),
      ).toEqual(empty);
      const { code: _emptyCode, ...emptyPatch } = emptyAccount;
      const edited = await result(
        call("owner", "PATCH", `/accounts/${empty.id}`, {
          ...emptyPatch,
          name: "Manual account without product codes",
          active: true,
          version: 1,
        }),
      );
      expect(edited).toMatchObject({ productCodes: [], version: 2 });
      expect(
        (
          await call("owner", "PATCH", `/accounts/${empty.id}`, {
            ...emptyPatch,
            active: true,
            version: 1,
          })
        ).json(),
      ).toMatchObject({ error: { code: "SHIPPING_MASTER_VERSION_CONFLICT" } });
      for (const invalid of [
        {
          ...emptyAccount,
          code: "MANUAL-CONNECTION",
          connectionId: connection.id,
        },
        { ...emptyAccount, code: "TEST-NO-PRODUCT", environment: "test" },
      ]) {
        expect(
          (await call("owner", "POST", "/accounts", invalid)).statusCode,
        ).toBe(400);
      }
      expect(
        (
          await call(
            "owner",
            "POST",
            "/accounts",
            {
              ...emptyAccount,
              code: "OTHER-PROJECT",
            },
            f.otherProjectId,
          )
        ).statusCode,
      ).toBe(409);

      const sender = await result(
        call("owner", "POST", "/senders", {
          code: "MAIN",
          name: "Main",
          address: f.parcel.sender,
        }),
      );
      const service = {
        name: "Standard",
        code: "STANDARD",
        type: "standard",
        accountId: manual.id,
        senderProfileId: sender.id,
        productCode: "traceable",
        baseAmount: "4.20",
        baseCurrency: "EUR",
        taxClassId: null,
        transitDays: 2,
        insuranceText: "Documented coverage",
        trackingRequired: true,
        mailEnabled: false,
        labelFormat: "pdf",
        defaultPackagingId: null,
      };
      const method = await result(call("owner", "POST", "/methods", service));
      const snapshot = await f.run((tx, scope) =>
        resolveShippingMethodForShipment(tx, scope, method.id, 1),
      );
      expect(snapshot).toMatchObject({
        accountId: manual.id,
        environment: "manual",
        baseAmount: "4.2",
      });
      for (const key of ["customerNumber", "contractReference", "connectionId"])
        expect(snapshot).not.toHaveProperty(key);
      const { code: _manualCode, ...manualPatch } = accountInput;
      expect(
        (
          await call("owner", "PATCH", `/accounts/${manual.id}`, {
            ...manualPatch,
            productCodes: [],
            active: true,
            version: 1,
          })
        ).json(),
      ).toMatchObject({ error: { code: "SHIPPING_ACCOUNT_PRODUCT_IN_USE" } });
      const updated = await result(
        call("owner", "PATCH", `/accounts/${manual.id}`, {
          ...manualPatch,
          name: "Updated manual account",
          active: true,
          version: 1,
        }),
      );
      expect(updated).toMatchObject({
        productCodes: ["traceable"],
        version: 2,
      });
      expect(
        await f.run((tx, scope) =>
          resolveShippingMethodForShipment(tx, scope, method.id, 1),
        ),
      ).toEqual({
        ...snapshot,
        accountVersion: 2,
      });

      for (const [account, error] of [
        [sandbox, "SHIPPING_TEST_ACCOUNT_DISABLED"],
        [live, "SHIPPING_PROVIDER_APPROVAL_REQUIRED"],
      ] as const) {
        const row = await result(
          call("owner", "POST", "/methods", {
            ...service,
            accountId: account.id,
            code: account.code,
          }),
        );
        await expect(
          f.run((tx, scope) =>
            resolveShippingMethodForShipment(tx, scope, row.id, 1),
          ),
        ).rejects.toMatchObject({ code: error });
      }
      const pickup = await result(
        call("owner", "POST", "/methods", {
          ...service,
          code: "COLLECTION",
          type: "pickup",
          accountId: null,
          productCode: null,
          trackingRequired: false,
          labelFormat: null,
          insuranceText: null,
        }),
      );
      expect(
        await f.run((tx, scope) =>
          resolveShippingMethodForShipment(tx, scope, pickup.id, 1),
        ),
      ).toMatchObject({
        type: "pickup",
        carrierId: null,
        accountId: null,
        environment: null,
        trackingRequired: false,
      });

      const { code: _testCode, ...testPatch } = accountInput;
      const bindNewTestAccount = (code: string) =>
        call("owner", "POST", "/accounts", {
          ...testPatch,
          code,
          environment: "test",
          connectionId: connection.id,
        });
      await authDb.connection.update({
        where: { id: connection.id },
        data: { disabledAt: new Date() },
      });
      expect(await result(call("owner", "GET", optionsPath("test")))).toEqual({
        items: [],
      });
      expect((await bindNewTestAccount("DISABLED-REFERENCE")).statusCode).toBe(
        409,
      );
      await authDb.connection.update({
        where: { id: connection.id },
        data: { disabledAt: null },
      });
      await authDb.connectionGrant.updateMany({
        where: { connectionId: connection.id },
        data: { revokedAt: new Date() },
      });
      expect(await result(call("owner", "GET", optionsPath("test")))).toEqual({
        items: [],
      });
      expect((await bindNewTestAccount("REVOKED-REFERENCE")).statusCode).toBe(
        409,
      );
    }, 30_000);

    it("blocks master mutations when the Logistics entitlement is removed", async () => {
      setEntitlementsResolver(() => ({
        ...defaultEntitlements(),
        modulesAllowed: new Set(["finance"]),
      }));
      try {
        const denied = await call("owner", "POST", "/carriers", {
          code: "DENIED",
          name: "Disabled Logistics",
          logoFileId: null,
          trackingUrlTemplate: null,
        });
        expect(denied.statusCode).toBe(403);
        expect(denied.json()).toMatchObject({
          error: { code: "MODULE_ENTITLEMENT_REQUIRED" },
        });
        expect(
          (
            await call(
              "owner",
              "GET",
              `/accounts/connection-options?carrierId=${f.projectId}&environment=test`,
            )
          ).statusCode,
        ).toBe(403);
      } finally {
        setEntitlementsResolver();
      }
    });
  },
);
