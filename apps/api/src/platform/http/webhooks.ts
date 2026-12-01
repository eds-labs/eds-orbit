import { z } from "zod";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { FetchLike } from "../../../../../packages/connectors/src/index.ts";
import { audit, create, data, DomainError, list } from "../shared.ts";
import {
  CONNECTION_KIND,
  decryptCredential,
} from "../connections/connections.ts";
import { registeredWebhook } from "../modules/contributions.ts";
import { assertModuleEnabled } from "../modules/enforcement.ts";
import { enqueue } from "../jobs/enqueue.ts";
import { clientIp } from "../../client-ip.ts";

// Public ingress for signed provider webhooks (WP4.2a). No session, no
// cookie, no Origin: the connection's secret authenticates the provider.
// Off unless ORBIT_PUBLIC_INGRESS is "true".

export const WEBHOOK_KIND = "inbound_webhooks";
export const WEBHOOK_PATH =
  "/api/hooks/:provider/:workspaceId/:projectId/:connectionId";
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** The plain webhook path only: a provider name and three lowercase UUIDs. */
export const WEBHOOK_URL = new RegExp(
  `^/api/hooks/[a-z][a-z0-9_-]{1,30}/${UUID}/${UUID}/${UUID}$`,
);
/**
 * Provider callbacks a module registers itself (ADR 0020), such as Meta's
 * data-deletion request: POST /api/callbacks/<module>/<name>. They carry
 * their own authentication (a signature), have no browser origin and, like
 * every public ingress, exist only while ORBIT_PUBLIC_INGRESS is on.
 */
export const CALLBACK_PREFIX = "/api/callbacks/";
export const CALLBACK_URL = /^\/api\/callbacks\/[a-z][a-z0-9_-]{1,30}\/[a-z0-9-]{1,40}$/;
const MAX_BYTES = 262_144;
/** Hook calls per minute from one client address, across all connections. */
export const HOOKS_PER_ADDRESS = 600;

export function publicIngressEnabled() {
  return loadConfig().ORBIT_PUBLIC_INGRESS === "true";
}

const params = z
  .object({
    provider: z.string().regex(/^[a-z][a-z0-9_-]{1,30}$/),
    workspaceId: z.uuid(),
    projectId: z.uuid(),
    connectionId: z.uuid(),
  })
  .strict();

const headersOf = (raw: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(raw).map(([key, value]) => [
      key.toLowerCase(),
      Array.isArray(value) ? value.join(",") : (value as string | undefined),
    ]),
  );

/**
 * An onRequest hook that limits requests per `key(req)` on top of a route's
 * own rate limit. A route's limit keyed by a value the caller picks (a
 * connection or session id) replaces the global per-address limit, so made-up
 * values would otherwise never be limited (review finding PI-2/PI-3).
 */
export function ceilingPerKey(
  app: FastifyInstance,
  max: number,
  key: (req: FastifyRequest) => string,
) {
  const check = app.createRateLimit({
    max,
    timeWindow: "1 minute",
    keyGenerator: key,
  });
  return async (req: FastifyRequest) => {
    const limit = await check(req);
    if (!limit.isAllowed && limit.isExceeded)
      throw new DomainError("RATE_LIMITED", 429);
  };
}

/** Registers the webhook route in its own scope with a raw-body JSON parser. */
export async function registerWebhookRoutes(
  app: FastifyInstance,
  options: { fetch?: FetchLike } = {},
) {
  await app.register(async (child) => {
    // The signature covers the exact bytes, so the body stays a string here.
    child.removeContentTypeParser("application/json");
    child.addContentTypeParser(
      "application/json",
      { parseAs: "string", bodyLimit: MAX_BYTES },
      (_req, body, done) => done(null, body),
    );
    child.post(
      WEBHOOK_PATH,
      {
        bodyLimit: MAX_BYTES,
        // Made-up connection ids each get their own bucket below.
        onRequest: ceilingPerKey(
          child,
          HOOKS_PER_ADDRESS,
          (req) => `hooks-address:${clientIp(req)}`,
        ),
        config: {
          rateLimit: {
            max: 120,
            timeWindow: "1 minute",
            // Per connection, whatever address the provider sends from.
            keyGenerator: (req: FastifyRequest) =>
              `hook:${(req.params as { connectionId?: string }).connectionId ?? "?"}`,
          },
        },
      },
      async (req, reply) => {
        if (!publicIngressEnabled()) throw new DomainError("NOT_FOUND", 404);
        const p = params.parse(req.params);
        const provider = registeredWebhook(p.provider);
        if (!provider) throw new DomainError("NOT_FOUND", 404);
        const contentType = String(req.headers["content-type"] ?? "");
        const media = /^application\/json(\s*;|$)/i.test(contentType)
          ? "json"
          : /^application\/x-www-form-urlencoded(\s*;|$)/i.test(contentType)
            ? "form"
            : null;
        const accepted = provider.direct ? provider.bodies : ["json"];
        if (!media || !accepted.includes(media))
          throw new DomainError("UNSUPPORTED_MEDIA_TYPE", 415);
        const rawBody = typeof req.body === "string" ? req.body : "";
        const headers = headersOf(req.headers as Record<string, unknown>);
        // A direct provider answers itself, against its own connection.
        if (provider.direct) {
          const answer = await provider.handle({
            workspaceId: p.workspaceId,
            projectId: p.projectId,
            connectionId: p.connectionId,
            rawBody,
            headers,
            fetch: options.fetch,
          });
          if (answer.status === 200)
            return reply.code(200).send(answer.body ?? { ok: true });
          const code =
            answer.code ??
            {
              400: "WEBHOOK_PAYLOAD_INVALID",
              401: "UNAUTHORIZED",
              403: "FORBIDDEN",
              404: "NOT_FOUND",
              409: "CONFLICT",
            }[answer.status];
          return reply
            .code(answer.status)
            .send({ error: { code, message: code.replaceAll("_", " ") } });
        }
        const scope: Scope = {
          workspaceId: p.workspaceId,
          projectId: p.projectId,
          userId: `webhook:${p.provider}`,
          role: "viewer",
        };
        const result = await scoped(p.workspaceId, p.projectId, async (tx) => {
          const connection = (await list(tx, scope, CONNECTION_KIND)).find(
            (row) =>
              row.id === p.connectionId &&
              data(row).provider === provider.connectionProvider,
          );
          if (!connection) return { status: 404 as const };
          let valid = false;
          try {
            valid = provider.verify({
              rawBody,
              headers,
              credential: decryptCredential(data(connection)),
              now: new Date(),
            });
          } catch {
            valid = false;
          }
          if (!valid) {
            await audit(tx, scope, "webhook.rejected", connection.id, {
              provider: p.provider,
              reason: "signature",
            });
            return { status: 401 as const };
          }
          // A verified webhook may not start new business after license or activation withdrawal.
          await assertModuleEnabled(tx, scope, provider.owner);
          let body: unknown;
          try {
            body = JSON.parse(rawBody);
          } catch {
            return { status: 400 as const, code: "WEBHOOK_PAYLOAD_INVALID" };
          }
          const messageId = provider.messageId({ body, headers });
          if (!messageId || messageId.length > 200)
            return {
              status: 400 as const,
              code: "WEBHOOK_MESSAGE_ID_REQUIRED",
            };
          // The project lock serializes deliveries, so this check is exact.
          const seen = await tx.entity.findFirst({
            where: {
              workspaceId: p.workspaceId,
              projectId: p.projectId,
              kind: WEBHOOK_KIND,
              AND: [
                { data: { path: ["connectionId"], equals: connection.id } },
                { data: { path: ["messageId"], equals: messageId } },
              ],
            },
          });
          if (seen) {
            await audit(tx, scope, "webhook.duplicate", connection.id, {
              provider: p.provider,
              messageId,
            });
            return { status: 409 as const };
          }
          const stored = await create(tx, scope, WEBHOOK_KIND, {
            provider: p.provider,
            connectionId: connection.id,
            messageId,
            receivedAt: new Date().toISOString(),
            body,
            status: "queued",
          });
          await enqueue(
            tx,
            scope,
            provider.queueClass,
            stored.id,
            `webhook:${p.provider}:${connection.id}:${messageId}`,
          );
          return { status: 200 as const };
        });
        if (result.status === 200) return reply.code(200).send({ ok: true });
        const code =
          ("code" in result && result.code) ||
          { 401: "UNAUTHORIZED", 404: "NOT_FOUND", 409: "DUPLICATE_MESSAGE" }[
            result.status as 401 | 404 | 409
          ];
        return reply
          .code(result.status)
          .send({ error: { code, message: code.replaceAll("_", " ") } });
      },
    );
  });
}

/**
 * Drops the body of a stored webhook once its module processed it, from the
 * row and its versions, and records the outcome (ADR 0018 I-5: no raw
 * payloads kept). The row itself stays for the duplicate check until the
 * ingress retention removes it.
 */
export async function scrubWebhookBody(
  tx: DbTx,
  scope: Pick<Scope, "workspaceId" | "projectId">,
  id: string,
  outcome: { status: "processed" | "rejected" | "skipped"; code?: string },
) {
  const row = await tx.entity.findFirst({
    where: { id, kind: WEBHOOK_KIND, workspaceId: scope.workspaceId, projectId: scope.projectId },
  });
  if (!row) return;
  const { body: _body, ...rest } = data(row);
  const value = { ...rest, body: null, ...outcome, processedAt: new Date().toISOString() };
  await tx.entity.update({ where: { id: row.id }, data: { data: value } });
  await tx.entityVersion.updateMany({
    where: { entityId: row.id, projectId: scope.projectId },
    data: { data: value },
  });
}
