import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { authDb } from "../../../../../packages/db/src/index.ts";
import type { Config } from "../../../../../packages/config/src/index.ts";
import { systemAudit } from "../administration/audit.ts";
import { DomainError } from "../shared.ts";
import { sessionFor, type Auth } from "../tenancy/auth.ts";

const enrollPath = "/api/auth/two-factor/enable";
const totpPath = "/api/auth/two-factor/verify-totp";
const backupPath = "/api/auth/two-factor/verify-backup-code";
const factorResult = z.object({
  token: z.string().min(1),
  user: z.object({ id: z.string().min(1) }),
});
const passwordInput = z.object({ password: z.string().min(1).max(128) });
const factorInput = z.object({ code: z.string().min(1).max(64) });
const assuranceDurationMs = 5 * 60 * 1000;

export function packtischFactorPath(config: Config, path: string): boolean {
  return (
    path === totpPath ||
    path === backupPath ||
    (config.ORBIT_PACKTISCH === "true" && path === enrollPath)
  );
}

export async function pilotMfaStatus(auth: Auth, req: FastifyRequest) {
  const { session, user } = await sessionFor(auth, req);
  const proof = await authDb.session.findUnique({
    where: { id: session.id },
    select: {
      packtischMfaAt: true,
      user: {
        select: { packtischPilot: true, twoFactorEnabled: true, banned: true },
      },
    },
  });
  if (!proof?.user.packtischPilot || proof.user.banned)
    throw new DomainError("PACKTISCH_PILOT_REQUIRED", 403);
  const age = proof.packtischMfaAt
    ? Date.now() - proof.packtischMfaAt.getTime()
    : Infinity;
  return {
    userId: user.id,
    enrolled: proof.user.twoFactorEnabled,
    verified:
      proof.user.twoFactorEnabled && age >= 0 && age < assuranceDurationMs,
  };
}

export function registerPacktischMfaStatus(
  app: FastifyInstance,
  auth: Auth,
  config: Config,
) {
  if (config.ORBIT_PACKTISCH !== "true") return;
  app.get("/api/packtisch-auth/mfa", async (req, reply) => {
    reply.header("cache-control", "no-store");
    const { enrolled, verified } = await pilotMfaStatus(auth, req);
    return { enrolled, verified };
  });
}

export async function packtischFactorResponse(
  auth: Auth,
  req: FastifyRequest,
  endpoint: string,
  config: Config,
  headers: Headers,
) {
  if (req.method !== "POST")
    throw new DomainError("AUTH_ENDPOINT_DISABLED", 403);
  if (endpoint === enrollPath) {
    const status = await pilotMfaStatus(auth, req);
    if (status.enrolled)
      throw new DomainError("PACKTISCH_MFA_ALREADY_ENROLLED", 409);
  }
  const input =
    endpoint === enrollPath
      ? passwordInput.parse(req.body)
      : factorInput.parse(req.body);
  const response = await auth.handler(
    new Request(new URL(endpoint, config.APP_ORIGIN), {
      method: "POST",
      headers,
      body: JSON.stringify(input),
    }),
  );
  const responseHeaders = new Headers(response.headers);
  responseHeaders.set("cache-control", "no-store");
  if (!response.ok || endpoint === enrollPath)
    return new Response(response.body, {
      status: response.status,
      headers: responseHeaders,
    });

  // Trust only the session returned by the library after a successful factor check.
  // The token is used inside the API and never returned from this endpoint.
  const verified = factorResult.parse(await response.json());
  // Enrollment can replace the cookie session after the factor check. Read
  // the replacement using Better Auth rather than accepting a client token.
  const cookies = response.headers
    .getSetCookie()
    .map((entry) => entry.split(";", 1)[0]!);
  const replacement = cookies.length
    ? await auth.api.getSession({
        headers: new Headers({ cookie: cookies.join("; ") }),
      })
    : null;
  const token =
    replacement?.user.id === verified.user.id
      ? replacement.session.token
      : verified.token;
  await authDb.$transaction(async (tx) => {
    const current = await tx.session.findUnique({
      where: { token },
      select: {
        id: true,
        userId: true,
        user: { select: { packtischPilot: true } },
      },
    });
    if (!current || current.userId !== verified.user.id)
      throw new DomainError("UNAUTHENTICATED", 401);
    if (current.user.packtischPilot && endpoint === totpPath) {
      await tx.session.update({
        where: { id: current.id },
        data: { packtischMfaAt: new Date() },
      });
    }
    await systemAudit(
      {
        actorId: current.userId,
        action:
          endpoint === backupPath
            ? "account.mfa_recovery_used"
            : "account.mfa_verified",
        targetType: "session",
        targetId: current.id,
      },
      tx,
    );
  });
  responseHeaders.delete("content-length");
  return new Response(JSON.stringify({ verified: true }), {
    headers: responseHeaders,
  });
}
