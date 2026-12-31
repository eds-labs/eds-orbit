import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped } from "../../../packages/db/src/index.ts";
import { makeAuth } from "../src/auth.ts";
import { buildServer } from "../src/server.ts";

const origin = process.env.APP_ORIGIN!;
const callback = "http://127.0.0.1:49157/packtisch/callback";
const verifier = randomBytes(32).toString("base64url");
const state = randomBytes(32).toString("base64url");
const challenge = createHash("sha256").update(verifier).digest("base64url");
const resource = new URL("/api/desktop/v1", origin).href;
const authorize = (redirect = callback) =>
  "/api/packtisch-auth/oauth2/authorize?" +
  new URLSearchParams({
    client_id: "orbit-packtisch",
    response_type: "code",
    redirect_uri: redirect,
    state,
    code_challenge_method: "S256",
    code_challenge: challenge,
    resource,
    scope: "orbit:packtisch offline_access",
  });

function totp(uri: string) {
  const secret = new URL(uri).searchParams.get("secret")!;
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret.replace(/=+$/, "")]
    .map((c) => alphabet.indexOf(c).toString(2).padStart(5, "0"))
    .join("");
  const key = Buffer.from(
    (bits.match(/.{8}/g) ?? []).map((b) => Number.parseInt(b, 2)),
  );
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac("sha1", key).update(counter).digest();
  return String(
    (mac.readUInt32BE(mac[mac.length - 1]! & 15) & 0x7fffffff) % 1_000_000,
  ).padStart(6, "0");
}

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "Packtisch MFA and OAuth isolation",
  () => {
    let app: Awaited<ReturnType<typeof buildServer>>;
    let userId: string;
    let workspaceId: string;
    let projectId: string;
    let siblingId: string;
    let foreignWorkspaceId: string;
    let foreignProjectId: string;
    let stationId: string;
    let unassignedStationId: string;
    const projectPath = (project: string) =>
      `/api/projects/${project}/erp/packtisch`;
    const nativePath = (project: string) =>
      `/api/desktop/v1/projects/${project}/packtisch`;
    const inProject = <T>(run: Parameters<typeof scoped<T>>[2]) =>
      scoped(workspaceId, projectId, run);
    const credentials = {
      email: `${randomUUID()}@example.invalid`,
      password: randomBytes(24).toString("base64url"),
    };
    const cookie = new Map<string, string>();
    function capture(headers: Record<string, unknown>) {
      const values = headers["set-cookie"];
      for (const header of Array.isArray(values)
        ? values
        : values
          ? [values]
          : []) {
        const pair = String(header).split(";")[0]!;
        const ix = pair.indexOf("=");
        cookie.set(pair.slice(0, ix), pair.slice(ix + 1));
      }
    }
    async function get(url: string) {
      return app.inject({
        url,
        headers: {
          cookie: [...cookie].map(([k, v]) => `${k}=${v}`).join("; "),
        },
      });
    }
    async function post(url: string, payload: object) {
      const response = await app.inject({
        method: "POST",
        url,
        payload,
        headers: {
          origin,
          cookie: [...cookie].map(([k, v]) => `${k}=${v}`).join("; "),
        },
      });
      capture(response.headers);
      return response;
    }

    beforeAll(async () => {
      for (const flag of [
        "ORBIT_PACKTISCH",
        "ORBIT_MODULES",
        "ORBIT_MODULE_ROLES",
        "ORBIT_FINANCE",
        "ORBIT_SALES",
        "ORBIT_INVENTORY",
        "ORBIT_LOGISTICS",
      ])
        vi.stubEnv(flag, "true");
      vi.stubEnv("ORBIT_ENTITLEMENT_MODE", "internal");
      const user = await makeAuth().api.signUpEmail({
        body: { ...credentials, name: "Synthetic Packtisch operator" },
      });
      userId = user.user.id;
      await authDb.user.update({
        where: { id: userId },
        data: { packtischPilot: true },
      });
      const scope = await authDb.workspace.create({
        data: {
          name: "Synthetic approved Packtisch workspace",
          members: { create: { userId, role: "viewer" } },
          projects: {
            create: [
              {
                name: "Synthetic approved project",
                members: { create: { userId, role: "owner" } },
              },
              { name: "Synthetic sister project" },
            ],
          },
        },
        include: { projects: true },
      });
      workspaceId = scope.id;
      projectId = scope.projects.find(
        (project) => project.name === "Synthetic approved project",
      )!.id;
      siblingId = scope.projects.find(
        (project) => project.name === "Synthetic sister project",
      )!.id;
      const foreign = await authDb.workspace.create({
        data: {
          name: "Synthetic foreign workspace",
          projects: { create: { name: "Synthetic foreign project" } },
        },
        include: { projects: true },
      });
      foreignWorkspaceId = foreign.id;
      foreignProjectId = foreign.projects[0]!.id;
      vi.stubEnv("ORBIT_INTERNAL_PACKTISCH_WORKSPACE_ID", workspaceId);
      await inProject(async (tx) => {
        const scope = { projectId, workspaceId };
        await tx.projectModule.createMany({
          data: ["finance", "inventory", "sales", "logistics", "packtisch"].map(
            (moduleId) => ({
              ...scope,
              moduleId,
              moduleVersion: "1.0.0",
              enabled: true,
            }),
          ),
        });
        const warehouse = await tx.inventoryWarehouse.create({
          data: {
            ...scope,
            id: randomUUID(),
            code: "AUTHZ",
            name: "Synthetic warehouse",
          },
        });
        for (const assigned of [true, false]) {
          const station = await tx.packWorkstation.create({
            data: {
              ...scope,
              id: randomUUID(),
              warehouseId: warehouse.id,
              enabled: true,
              name: assigned
                ? "Synthetic assigned station"
                : "Synthetic unassigned station",
              site: "AUTHZ",
            },
          });
          if (assigned) {
            stationId = station.id;
            await tx.packStationGrant.create({
              data: { ...scope, stationId, userId, role: "operator" },
            });
          } else unassignedStationId = station.id;
        }
      });
      app = await buildServer();
    });
    afterAll(async () => {
      await app?.close();
      await authDb.workspace.deleteMany({
        where: {
          id: { in: [workspaceId, foreignWorkspaceId].filter(Boolean) },
        },
      });
      if (userId) await authDb.user.delete({ where: { id: userId } });
      vi.unstubAllEnvs();
    });

    it("only issues a grant after the second factor and rejects another channel and a wrong redirect", async () => {
      expect(
        (await post("/api/auth/sign-in/email", credentials)).statusCode,
      ).toBe(200);
      expect((await get(authorize())).headers.location).toMatch(
        /^\/packtisch\/connect\?/,
      );
      expect(
        (await get(authorize("https://example.invalid/cb"))).statusCode,
      ).toBe(400);
      const enroll = await post("/api/auth/two-factor/enable", {
        password: credentials.password,
      });
      expect(enroll.statusCode).toBe(200);
      const code = totp(enroll.json().totpURI);
      const invalid = code === "000000" ? "999999" : "000000";
      expect(
        (await post("/api/auth/two-factor/verify-totp", { code: invalid }))
          .statusCode,
      ).toBe(401);
      expect(
        (await post("/api/auth/two-factor/verify-totp", { code })).statusCode,
      ).toBe(200);
      const status = await get("/api/packtisch-auth/mfa");
      expect(status.json()).toEqual({ enrolled: true, verified: true });
      const authorized = await get(authorize());
      const location = new URL(String(authorized.headers.location), origin);
      expect(location.origin + location.pathname).toBe(callback);
      expect(location.searchParams.get("state")).toBe(state);
      const authorizationCode = location.searchParams.get("code");
      expect(!!authorizationCode).toBe(true);
      const exchange = (url: string, form: Record<string, string>) =>
        app.inject({
          method: "POST",
          url,
          headers: { "content-type": "application/x-www-form-urlencoded" },
          payload: new URLSearchParams({
            client_id: "orbit-packtisch",
            ...form,
          }).toString(),
        });
      const input = {
        grant_type: "authorization_code",
        code: authorizationCode!,
        code_verifier: verifier,
        redirect_uri: callback,
        resource,
      };
      expect(
        (await exchange("/api/auth/oauth2/token", input)).statusCode,
      ).toBeGreaterThanOrEqual(400);
      const jsonExchange = await app.inject({
        method: "POST",
        url: "/api/auth/oauth2/token",
        headers: { origin },
        payload: { client_id: "orbit-packtisch", ...input },
      });
      expect(jsonExchange.statusCode).toBe(403);
      const token = await exchange("/api/packtisch-auth/oauth2/token", input);
      expect(token.statusCode).toBe(200);
      expect(token.json().access_token.startsWith("orbit_pack_at_")).toBe(true);
      expect(token.json().refresh_token.startsWith("orbit_pack_rt_")).toBe(
        true,
      );
      const withoutProject = await app.inject({
        url: `/api/desktop/v1/projects/${randomUUID()}/packtisch/context`,
        headers: { authorization: `Bearer ${token.json().access_token}` },
      });
      expect(withoutProject.statusCode).toBe(404);
      const access = token.json().access_token as string;
      function desktop(
        method: "GET" | "POST",
        path: string,
        projectId: string,
        payload?: object,
        headers: Record<string, string> = {},
      ) {
        return app.inject({
          method,
          url: nativePath(projectId) + path,
          headers: { authorization: `Bearer ${access}`, ...headers },
          payload,
        });
      }
      const discovery = await app.inject({ url: "/api/desktop/v1/packtisch/compatibility" });
      expect(discovery.json()).toMatchObject({ product: "Orbit ERP", protocol: { min: 1, max: 1 } });
      const projectList = await app.inject({
        url: "/api/desktop/v1/packtisch/projects",
        headers: { authorization: `Bearer ${access}` },
      });
      expect(projectList.statusCode).toBe(200);
      const projectIds = (projectList.json().items as { id: string }[]).map(({ id }) => id);
      expect(projectIds).toContain(projectId);
      expect(projectIds).not.toContain(foreignProjectId);
      expect(projectIds).not.toContain(siblingId);
      const setup = await desktop("GET", "/setup", projectId);
      const stations = (setup.json().items as { id: string }[]).map(({ id }) => id);
      expect(stations).toContain(stationId);
      expect(stations).not.toContain(unassignedStationId);
      const prefix = nativePath("{projectId}");
      const spec = app.swagger() as {
        paths: Record<string, Record<string, unknown>>;
      };
      const endpoints = Object.entries(spec.paths)
        .filter(([path]) => path.startsWith(prefix + "/"))
        .flatMap(([path, operations]) =>
          Object.keys(operations).map((method) => ({
            method: method.toUpperCase() as "GET" | "POST",
            path: path
              .slice(prefix.length)
              .replace(/\{[^}]+\}/g, () => randomUUID()),
          })),
        );
      expect(endpoints).toHaveLength(23);
      expect(endpoints).toContainEqual({
        method: "GET",
        path: expect.stringMatching(/^\/packaging\/[\da-f-]{36}\/material$/),
      });
      for (const { method, path } of endpoints) {
        const payload = method === "POST" ? {} : undefined;
        expect(
          (await desktop(method, path, siblingId, payload)).statusCode,
          path,
        ).toBe(404);
        expect(
          (await desktop(method, path, foreignProjectId, payload)).statusCode,
          path,
        ).toBe(404);
        if (path !== "/enroll" && path !== "/setup") {
          const denied = await desktop(method, path, projectId, payload);
          expect(denied.statusCode, path).toBe(401);
          expect(denied.json().error.code, path).toBe(
            "PACKTISCH_DEVICE_REQUIRED",
          );
        }
      }
      const invites = async (id: string) => {
        const result = await post(
          `${projectPath(projectId)}/stations/${id}/devices`,
          { label: "Synthetic device" },
        );
        expect(result.statusCode).toBe(200);
        const { deviceId, code } = result.json() as {
          deviceId: string;
          code: string;
        };
        return { deviceId, code };
      };
      expect(
        (
          await app.inject({
            method: "POST",
            url: nativePath(projectId) + "/sessions",
            payload: {},
          })
        ).statusCode,
      ).toBe(401);
      for (const project of [siblingId, foreignProjectId]) {
        expect(
          (await desktop("POST", "/sessions", project, {})).statusCode,
        ).toBe(404);
        expect(
          (await post(projectPath(project) + "/stations", {})).statusCode,
        ).toBe(404);
      }

      await authDb.projectMember.updateMany({
        where: { projectId, userId },
        data: { role: "viewer" },
      });
      expect((await desktop("POST", "/enroll", projectId, {})).statusCode).toBe(
        403,
      );
      await authDb.projectMember.updateMany({
        where: { projectId, userId },
        data: { role: "owner" },
      });

      vi.stubEnv("ORBIT_INTERNAL_PACKTISCH_WORKSPACE_ID", randomUUID());
      expect(
        (await desktop("POST", "/enroll", projectId, {})).json().error.code,
      ).toBe("MODULE_ENTITLEMENT_REQUIRED");
      vi.stubEnv("ORBIT_INTERNAL_PACKTISCH_WORKSPACE_ID", workspaceId);
      await inProject(async (tx) =>
        tx.projectModule.updateMany({
          where: { projectId, moduleId: "packtisch" },
          data: { enabled: false },
        }),
      );
      expect(
        (await desktop("POST", "/enroll", projectId, {})).json().error.code,
      ).toBe("MODULE_DISABLED");
      await inProject(async (tx) =>
        tx.projectModule.updateMany({
          where: { projectId, moduleId: "packtisch" },
          data: { enabled: true },
        }),
      );
      expect((await desktop("POST", "/enroll", projectId, {})).statusCode).toBe(
        400,
      );
      expect(
        (
          await desktop(
            "POST",
            "/enroll",
            projectId,
            await invites(unassignedStationId),
          )
        ).statusCode,
      ).toBe(404);
      const original = await invites(stationId);
      const rotationPath = (project: string) => `${projectPath(project)}/devices/${original.deviceId}/invitation`;
      expect((await post(rotationPath(siblingId), {})).statusCode).toBe(404);
      const replacement = await post(rotationPath(projectId), {});
      expect(replacement.statusCode).toBe(200);
      expect(replacement.headers["cache-control"]).toBe("no-store");
      const { deviceId: pairingDeviceId, code: pairingCode } =
        replacement.json<{ deviceId: string; code: string }>();
      const invite = { deviceId: pairingDeviceId, code: pairingCode };
      expect(invite.deviceId).toBe(original.deviceId);
      expect(invite.code).not.toBe(original.code);
      expect((await desktop("POST", "/enroll", projectId, original)).statusCode).toBe(404);
      const expired = await invites(stationId);
      await inProject(async (tx) =>
        tx.packDevice.updateMany({
          where: { id: expired.deviceId },
          data: { enrollmentEnds: new Date(0) },
        }),
      );
      expect(
        (await desktop("POST", "/enroll", projectId, expired)).statusCode,
      ).toBe(404);
      expect((await desktop("POST", "/enroll", projectId, {
        ...invite, expectedStationId: unassignedStationId,
      })).statusCode).toBe(404);
      const attempts = await Promise.all([
        desktop("POST", "/enroll", projectId, { ...invite, expectedStationId: stationId }),
        desktop("POST", "/enroll", projectId, { ...invite, expectedStationId: stationId }),
      ]);
      expect(attempts.map(({ statusCode }) => statusCode).sort()).toEqual([200, 404]);
      const enrolled = attempts.find(({ statusCode }) => statusCode === 200)!;
      expect(
        (await desktop("POST", "/enroll", projectId, invite)).statusCode,
      ).toBe(404);
      expect((await post(rotationPath(projectId), {})).statusCode).toBe(404);
      const proof = {
        "x-orbit-pack-device": invite.deviceId,
        "x-orbit-pack-credential": enrolled.json().credential as string,
      };
      const context = await desktop(
        "GET",
        "/context",
        projectId,
        undefined,
        proof,
      );
      expect(context.statusCode).toBe(200);
      expect(context.json()).toMatchObject({
        stationId,
        deviceId: invite.deviceId,
        role: "operator",
      });
      expect(
        (
          await desktop(
            "POST",
            "/sessions",
            projectId,
            {},
            {
              ...proof,
              "x-orbit-pack-credential": randomBytes(32).toString("base64url"),
            },
          )
        ).json().error.code,
      ).toBe("PACKTISCH_DEVICE_REQUIRED");
      expect(
        (await desktop("POST", "/sessions", projectId, {}, proof)).statusCode,
      ).toBe(400);
      expect(
        (await desktop("GET", "/orders", projectId, undefined, proof))
          .statusCode,
      ).toBe(200);
      const unknownOrder = await desktop(
        "POST", "/sessions", projectId, { barcode: `ORBIT:${randomUUID()}` }, proof,
      );
      expect(unknownOrder.statusCode).toBe(404);
      expect(unknownOrder.json().error.code).toBe("PACKTISCH_ORDER_NOT_READY");
      const wrongBarcode = await desktop(
        "POST", "/sessions", projectId, { barcode: "0040101" }, proof,
      );
      expect(wrongBarcode.statusCode).toBe(400);
      expect((await desktop(
        "GET", "/orders?q=nonexistent", projectId, undefined, proof,
      )).json()).toEqual({ items: [], cursor: null });
      expect((await desktop(
        "GET", `/sessions/${randomUUID()}?observationId=${randomUUID()}`, projectId, undefined, proof,
      )).statusCode).toBe(404);
      expect(
        (
          await desktop(
            "POST",
            `/print/${randomUUID()}/reprint`,
            projectId,
            {},
            proof,
          )
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await desktop(
            "POST",
            `/sessions/${randomUUID()}/resolve`,
            projectId,
            { action: "release" },
            proof,
          )
        ).statusCode,
      ).toBe(403);
      expect(await inProject((tx) => tx.packSession.count())).toBe(0);
      await inProject(async (tx) =>
        tx.packStationGrant.deleteMany({ where: { stationId, userId } }),
      );
      expect(
        (await desktop("GET", "/context", projectId, undefined, proof))
          .statusCode,
      ).toBe(404);
      await inProject(async (tx) =>
        tx.packDevice.updateMany({
          where: { id: invite.deviceId },
          data: { revokedAt: new Date() },
        }),
      );
      expect(
        (await desktop("GET", "/context", projectId, undefined, proof))
          .statusCode,
      ).toBe(401);

      const rotated = await exchange("/api/packtisch-auth/oauth2/token", {
        grant_type: "refresh_token",
        refresh_token: token.json().refresh_token,
      });
      expect(rotated.statusCode).toBe(200);
      expect(rotated.json().refresh_token !== token.json().refresh_token).toBe(
        true,
      );
      vi.stubEnv("ORBIT_PACKTISCH", "false");
      const dormant = await buildServer();
      try {
        expect(
          (
            await dormant.inject({
              method: "POST",
              url: nativePath(projectId) + "/sessions",
              payload: {},
            })
          ).statusCode,
        ).toBe(404);
        expect(
          (await dormant.inject({ url: "/api/packtisch-auth/mfa" })).statusCode,
        ).toBe(404);
        cookie.clear();
        const loginWithoutPilot = await dormant.inject({
          method: "POST",
          url: "/api/auth/sign-in/email",
          headers: { origin },
          payload: credentials,
        });
        capture(loginWithoutPilot.headers);
        expect(loginWithoutPilot.json()).toMatchObject({
          twoFactorRedirect: true,
        });
        const pending = await dormant.inject({
          url: "/api/auth/get-session",
          headers: {
            cookie: [...cookie]
              .map(([name, value]) => `${name}=${value}`)
              .join("; "),
          },
        });
        expect(pending.json()).toBeNull();
        const recovered = await dormant.inject({
          method: "POST",
          url: "/api/auth/two-factor/verify-backup-code",
          payload: { code: enroll.json().backupCodes[0] },
          headers: {
            origin,
            cookie: [...cookie]
              .map(([name, value]) => `${name}=${value}`)
              .join("; "),
          },
        });
        expect(recovered.statusCode).toBe(200);
      } finally {
        await dormant.close();
        vi.stubEnv("ORBIT_PACKTISCH", "true");
      }
      await authDb.user.update({
        where: { id: userId },
        data: { packtischPilot: false },
      });
      const refresh = await exchange("/api/packtisch-auth/oauth2/token", {
        grant_type: "refresh_token",
        refresh_token: rotated.json().refresh_token,
      });
      expect(refresh.statusCode).toBe(401);
    });
  },
);
