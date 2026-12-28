import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb } from "../../../packages/db/src/index.ts";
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
      vi.stubEnv("ORBIT_PACKTISCH", "true");
      app = await buildServer();
      const user = await makeAuth().api.signUpEmail({
        body: { ...credentials, name: "Synthetic Packtisch operator" },
      });
      userId = user.user.id;
      await authDb.user.update({
        where: { id: userId },
        data: { packtischPilot: true },
      });
    });
    afterAll(async () => {
      await app?.close();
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
      const rotated = await exchange("/api/packtisch-auth/oauth2/token", {
        grant_type: "refresh_token",
        refresh_token: token.json().refresh_token,
      });
      expect(rotated.statusCode).toBe(200);
      expect(rotated.json().refresh_token !== token.json().refresh_token).toBe(
        true,
      );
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
