import { createHash } from "node:crypto";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { oauthProvider } from "@better-auth/oauth-provider";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Config } from "../../../../../packages/config/src/index.ts";
import { authDb } from "../../../../../packages/db/src/index.ts";
import { clientIp } from "../../client-ip.ts";
import { authRequestHeaders, sendWebResponse } from "../mcp-auth/http.ts";
import { DomainError } from "../shared.ts";
import type { Auth } from "../tenancy/auth.ts";
import { pilotMfaStatus } from "./mfa.ts";

export const PACKTISCH_AUTHORIZE = "/api/packtisch-auth/oauth2/authorize";
const tokenPath = "/api/packtisch-auth/oauth2/token";
const revokePath = "/api/packtisch-auth/oauth2/revoke";
const clientId = "orbit-packtisch";
const callback = "http://127.0.0.1/packtisch/callback";
const tokenPrefix = "orbit_pack_at_";
const refreshPrefix = "orbit_pack_rt_";
const scope = "orbit:packtisch";
const scopes = [scope, "offline_access"];

const resourceOf = (config: Config) =>
  new URL("/api/desktop/v1", config.APP_ORIGIN).href;
const digest = (token: string, type: string) =>
  createHash("sha256")
    .update("orbit-packtisch:")
    .update(type)
    .update(":")
    .update(token)
    .digest("base64url");
const loginPath = "/packtisch/connect";
const codeParam = z.string().regex(/^[A-Za-z0-9._~-]{32,128}$/);

function callbackAllowed(value: string) {
  try {
    const uri = new URL(value);
    return (
      uri.origin === `http://127.0.0.1:${uri.port}` &&
      uri.port !== "" &&
      uri.pathname === "/packtisch/callback" &&
      value === uri.origin + uri.pathname
    );
  } catch {
    return false;
  }
}

const authorizeInput = z.strictObject({
  response_type: z.literal("code"),
  client_id: z.literal(clientId),
  redirect_uri: z.string().refine(callbackAllowed),
  scope: z.literal(scopes.join(" ")),
  resource: z.string(),
  state: codeParam,
  code_challenge_method: z.literal("S256"),
  code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});

export function packtischMachineAuth(
  config: Config,
  method: string,
  path: string,
) {
  return (
    config.ORBIT_PACKTISCH === "true" &&
    method === "POST" &&
    (path === tokenPath || path === revokePath)
  );
}

// The common identity store is reused. Only this mount accepts the static
// Packtisch client; Packtisch tokens also have a distinct digest namespace.
export function isPacktischClientRequest(req: FastifyRequest) {
  const url = new URL(req.url, "http://localhost");
  if (url.searchParams.getAll("client_id").includes(clientId)) return true;
  if (typeof req.body === "string")
    return new URLSearchParams(req.body).getAll("client_id").includes(clientId);
  return (
    Boolean(req.body) &&
    typeof req.body === "object" &&
    "client_id" in (req.body as object) &&
    (req.body as { client_id: unknown }).client_id === clientId
  );
}

export async function registerPacktischOAuth(
  app: FastifyInstance,
  auth: Auth,
  config: Config,
) {
  if (config.ORBIT_PACKTISCH !== "true") return;
  const resource = resourceOf(config);
  const issuer = betterAuth({
    database: prismaAdapter(authDb, { provider: "postgresql" }),
    baseURL: config.APP_ORIGIN,
    basePath: "/api/packtisch-auth",
    secret: config.AUTH_SECRET,
    trustedOrigins: [config.APP_ORIGIN],
    advanced: {
      cookiePrefix: "orbit",
      useSecureCookies: config.APP_ORIGIN.startsWith("https:"),
    },
    session: { cookieCache: { enabled: false } },
    plugins: [
      oauthProvider({
        disableJwtPlugin: true,
        scopes,
        grantTypes: ["authorization_code", "refresh_token"],
        allowDynamicClientRegistration: false,
        resources: [{ identifier: resource, allowedScopes: scopes }],
        enforcePerClientResources: false,
        loginPage: loginPath,
        consentPage: loginPath,
        validateRedirectUri: (uri) => callbackAllowed(uri),
        accessTokenExpiresIn: 300,
        refreshTokenExpiresIn: 8 * 60 * 60,
        refreshTokenReuseInterval: 0,
        prefix: { opaqueAccessToken: tokenPrefix, refreshToken: refreshPrefix },
        storeTokens: { hash: digest },
      }),
    ],
    logger: { disabled: true },
  });
  const registerClient = async () => {
    await authDb.oauthClient.upsert({
      where: { clientId },
      update: {},
      create: {
        id: clientId,
        clientId,
        name: "Orbit Packtisch",
        disabled: false,
        skipConsent: true,
        requirePKCE: true,
        applicationType: "native",
        tokenEndpointAuthMethod: "none",
        redirectUris: [callback],
        scopes,
        grantTypes: ["authorization_code", "refresh_token"],
        responseTypes: ["code"],
      },
    });
  };
  const rateLimit = { max: 30, timeWindow: "1 minute", keyGenerator: clientIp };

  app.get(
    PACKTISCH_AUTHORIZE,
    { config: { rateLimit } },
    async (req, reply) => {
      const url = new URL(req.url, config.APP_ORIGIN);
      const params = authorizeInput.parse(Object.fromEntries(url.searchParams));
      if (
        new Set(url.searchParams.keys()).size !==
          [...url.searchParams].length ||
        params.resource !== resource
      )
        throw new DomainError("PACKTISCH_AUTH_REQUEST_INVALID", 400);
      reply.header("referrer-policy", "no-referrer");
      const verified = await pilotMfaStatus(auth, req).then(
        (status) => status.verified,
        (error: unknown) => {
          if (error instanceof DomainError && error.code === "UNAUTHENTICATED")
            return false;
          throw error;
        },
      );
      if (!verified) return reply.redirect(`${loginPath}?${url.searchParams}`);
      await registerClient();
      const headers = authRequestHeaders(config, req);
      headers.set("sec-fetch-mode", "navigate");
      return sendWebResponse(
        reply,
        await issuer.handler(new Request(url, { headers })),
      );
    },
  );

  app.post(tokenPath, { config: { rateLimit } }, async (req, reply) => {
    const form = machineForm(req);
    const grant = form.get("grant_type");
    if (grant === "refresh_token") {
      const refresh = form.get("refresh_token");
      if (!refresh?.startsWith(refreshPrefix))
        throw new DomainError("UNAUTHENTICATED", 401);
      const old = await authDb.oauthRefreshToken.findUnique({
        where: {
          token: digest(refresh.slice(refreshPrefix.length), "refresh_token"),
        },
        select: {
          clientId: true,
          session: { select: sessionSelection },
          userId: true,
          resources: true,
        },
      });
      // A rotated token must reach the provider's replay handling while its
      // account and issuing session are still valid.
      if (
        old?.clientId !== clientId ||
        !liveSession(old.session, old.userId) ||
        old.resources.length !== 1 ||
        old.resources[0] !== resource
      )
        throw new DomainError("UNAUTHENTICATED", 401);
    } else if (grant !== "authorization_code") {
      throw new DomainError("PACKTISCH_AUTH_REQUEST_INVALID", 400);
    }
    const requested = form.get("resource");
    if (requested !== null && requested !== resource)
      throw new DomainError("PACKTISCH_AUTH_REQUEST_INVALID", 400);
    const response = await issuer.handler(
      machineRequest(config, tokenPath, form),
    );
    return sendWebResponse(reply, response);
  });

  app.post(revokePath, { config: { rateLimit } }, async (req, reply) => {
    const form = machineForm(req);
    return sendWebResponse(
      reply,
      await issuer.handler(machineRequest(config, revokePath, form)),
    );
  });
}

function machineForm(req: FastifyRequest) {
  if (
    typeof req.body !== "string" ||
    req.headers.authorization ||
    !req.headers["content-type"]?.startsWith(
      "application/x-www-form-urlencoded",
    ) ||
    req.body.length > 4096
  )
    throw new DomainError("PACKTISCH_AUTH_REQUEST_INVALID", 400);
  const form = new URLSearchParams(req.body);
  if (
    form.get("client_id") !== clientId ||
    new Set(form.keys()).size !== [...form].length
  )
    throw new DomainError("PACKTISCH_AUTH_REQUEST_INVALID", 400);
  return form;
}

function machineRequest(config: Config, path: string, body: URLSearchParams) {
  return new Request(new URL(path, config.APP_ORIGIN), {
    method: "POST",
    body,
  });
}

const sessionSelection = {
  userId: true,
  expiresAt: true,
  packtischMfaAt: true,
  user: {
    select: { packtischPilot: true, banned: true, twoFactorEnabled: true },
  },
} as const;

function liveSession(
  session: {
    userId: string;
    expiresAt: Date;
    packtischMfaAt: Date | null;
    user: {
      packtischPilot: boolean;
      banned: boolean;
      twoFactorEnabled: boolean;
    };
  } | null,
  userId: string | null,
) {
  return (
    !!session &&
    session.userId === userId &&
    !!session.packtischMfaAt &&
    session.expiresAt > new Date() &&
    session.user.packtischPilot &&
    session.user.twoFactorEnabled &&
    !session.user.banned
  );
}

export async function packtischActor(
  req: FastifyRequest,
  config: Config,
): Promise<string> {
  const bearer = req.headers.authorization?.match(
    /^Bearer (orbit_pack_at_[A-Za-z0-9_-]{16,256})$/i,
  )?.[1];
  if (!bearer) throw new DomainError("UNAUTHENTICATED", 401);
  const token = await authDb.oauthAccessToken.findUnique({
    where: { token: digest(bearer.slice(tokenPrefix.length), "access_token") },
    select: {
      clientId: true,
      userId: true,
      expiresAt: true,
      revoked: true,
      resources: true,
      scopes: true,
      session: { select: sessionSelection },
      client: { select: { disabled: true } },
    },
  });
  if (
    !token?.userId ||
    token.clientId !== clientId ||
    token.client.disabled ||
    token.revoked ||
    token.expiresAt <= new Date() ||
    !token.scopes.includes(scope) ||
    token.resources.length !== 1 ||
    token.resources[0] !== resourceOf(config) ||
    !liveSession(token.session, token.userId)
  )
    throw new DomainError("UNAUTHENTICATED", 401);
  return token.userId;
}
