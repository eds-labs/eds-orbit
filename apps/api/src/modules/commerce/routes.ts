import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { scoped, scopedRead, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  commerceAccountEdit, commerceAccountInput, commerceCapabilityReport,
  commerceChangePage, commerceChannelEdit, commerceChannelInput, commerceChannelView,
  commerceCheckpoint, commerceDiscoveryReport, commerceInstallationEdit, commerceInstallationInput,
  commerceInstallationView, commercePage, commerceProjection, commerceProposalDecision,
  commerceReceiptView, commerceReconciliationRequest, commerceReconciliationView, commerceSnapshotRequest,
  commerceSnapshotView, commerceState, commerceSyncFailure, commerceSyncStream, commerceTransition,
} from "../../../../../packages/schemas/src/commerce.ts";
import { grantableApiScopes, listApiKeys, requireApiScope, revokeApiKey, type ApiPrincipal } from "../../platform/api-keys/keys.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { idempotent, inV1, page, pageParams, v1RateLimit, type V1Result } from "../../platform/http/v1.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { authorize, PROJECT_OWN } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError, hash } from "../../platform/shared.ts";
import {
  activeCommerceBinding, commerceTenant, effectiveChannelCapabilities, machineChannelCriteria,
  requireCommerceChannel, supportedChannelCapabilities,
} from "./contract.ts";
import { decideDiscovery, receiptView, submitDiscovery } from "./discovery.ts";
import { issueCommerceKey, revokeCommerceGrant } from "./key-management.ts";
import { COMMERCE_MANAGE, COMMERCE_READ } from "./permissions.ts";
import {
  checkRevision, commerceNotFound, createAccount, createChannel, createInstallation, readAccount,
  readChannel, readInstallation, recordProfile, transitionRecord,
} from "./records.ts";
import { commerceScopes } from "./scopes.ts";
import { channelChanges, makeSnapshot, publicChannel, readReconciliation, reconcileChannel, reportSyncFailure, saveCheckpoint, snapshotItems } from "./sync.ts";

const native = "/api/projects/:projectId/commerce";
const machine = "/api/v1/commerce";
const channelPath = `${machine}/channels/:channelId`;
const syncPath = `${channelPath}/sync`;
const uuid = (req: FastifyRequest, key: string) => z.uuid().parse((req.params as Record<string, unknown>)[key]);
const listQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.string().max(2048).optional(),
});
const nativeQuery = listQuery.extend({
  q: z.string().trim().max(120).optional(), status: commerceState.optional(), installationId: z.uuid().optional(),
});
const channelsQuery = listQuery.extend({ q: z.string().trim().max(120).optional() });
const deltaQuery = z.strictObject({
  stream: commerceSyncStream, cursor: z.uuid(), limit: z.coerce.number().int().min(1).max(100).default(20),
});
const grantRevision = z.strictObject({ expectedRevision: z.int().positive() });

function paging<S extends typeof nativeQuery | typeof channelsQuery>(raw: unknown, schema: S) {
  const query = schema.parse(raw) as z.output<S>;
  const { limit, after } = pageParams(query, 100, 20);
  const context = hash({ ...query, limit: undefined, cursor: undefined });
  const parsed = after && z.strictObject({ id: z.uuid(), context: z.literal(context) }).safeParse(after);
  if (parsed && !parsed.success) throw new DomainError("CURSOR_INVALID", 400);
  const id = parsed?.data?.id;
  return { limit, where: id ? { gt: id } : undefined, cursor: (row: { id: string }) => ({ id: row.id, context }), query };
}

const jsonSchema = (schema: z.ZodType, io: "input" | "output" = "output") =>
  z.toJSONSchema(schema, { io, target: "draft-7", unrepresentable: "any" });
const validateInHandler = () => (value: unknown) => ({ value });
export function machineOptions(
  schema: z.ZodType,
  options: { status?: number; body?: z.ZodType; query?: z.ZodType; delivery?: boolean } = {},
) {
  return {
    bodyLimit: 256 * 1024,
    config: { ...v1RateLimit(options.delivery ? "delivery" : "management"), openApiResponse: "declared" as const },
    validatorCompiler: validateInHandler,
    schema: {
      ...(options.body ? {
        body: jsonSchema(options.body, "input"),
        headers: {
          type: "object",
          properties: { "idempotency-key": { type: "string", minLength: 8, maxLength: 128, pattern: "^[A-Za-z0-9_.:-]+$" } },
          required: ["idempotency-key"],
        },
      } : {}),
      ...(options.query ? { querystring: jsonSchema(options.query, "input") } : {}),
      response: { [options.status ?? 200]: jsonSchema(schema) },
    },
  };
}

async function noteConnection(tx: DbTx, principal: ApiPrincipal) {
  const now = new Date();
  await tx.commerceInstallation.updateMany({
    where: {
      ...commerceTenant(principal), id: principal.commerceInstallationId!,
      OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: new Date(now.getTime() - 60_000) } }],
    },
    data: { lastSeenAt: now },
  });
}

async function installView(tx: DbTx, principal: ApiPrincipal, row: Awaited<ReturnType<typeof readInstallation>>) {
  const channels = await tx.commerceChannel.findMany({
    where: machineChannelCriteria(principal),
    include: { grants: { where: { keyId: principal.keyId, revokedAt: null }, take: 1 } },
  });
  const effective = channels.flatMap((channel) => effectiveChannelCapabilities(principal, row, channel, channel.grants[0]!));
  return commerceInstallationView.parse({
    ...row, effectiveCapabilities: [...new Set(effective)].sort(), lastSeenAt: row.lastSeenAt?.toISOString() ?? null,
  });
}

export async function finishMachine<T>(req: FastifyRequest, reply: FastifyReply, scope: string, operation: (tx: DbTx, principal: ApiPrincipal) => Promise<T>) {
  reply.header("Cache-Control", "private, no-store");
  return inV1(req, scope, async (tx, principal) => {
    if (!principal.commerceInstallationId) throw commerceNotFound();
    await noteConnection(tx, principal);
    return operation(tx, principal);
  });
}

export function writeMachine(req: FastifyRequest, reply: FastifyReply, tx: DbTx, principal: ApiPrincipal, operation: () => Promise<V1Result>) {
  if (req.headers["idempotency-key"] === undefined) throw new DomainError("IDEMPOTENCY_KEY_REQUIRED", 422);
  return idempotent(tx, principal, req, reply, operation);
}

export const commerceMachineRoutes: RoutesContribution = ({ app }) => {
  app.get(`${machine}/installation`, machineOptions(commerceInstallationView), (req, reply) =>
    finishMachine(req, reply, commerceScopes.installationRead, async (tx, principal) =>
      installView(tx, principal, (await activeCommerceBinding(tx, principal)).installation),
    ));
  app.put(`${machine}/installation/capabilities`, machineOptions(commerceInstallationView, { body: commerceCapabilityReport }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.installationReport, (tx, principal) =>
      writeMachine(req, reply, tx, principal, async () => {
        const input = commerceCapabilityReport.parse(req.body);
        const row = await readInstallation(tx, principal.scope, principal.commerceInstallationId!);
        checkRevision(row, input.expectedRevision);
        const capabilities = [...new Set(input.capabilities)].sort();
        const unchanged = row.connectorVersion === input.connectorVersion && hash(row.capabilities) === hash(capabilities);
        const saved = unchanged ? row : await tx.commerceInstallation.update({
          where: { ...commerceTenant(principal), id: row.id },
          data: { connectorVersion: input.connectorVersion, capabilities, revision: { increment: 1 } },
        });
        if (!unchanged) await audit(tx, principal.scope, "commerce.installation.capabilities_reported", row.id, { revision: saved.revision });
        return { status: 200, body: await installView(tx, principal, saved) };
      }),
    ));
  app.post(`${machine}/installation/discovery-reports`, machineOptions(commerceReceiptView, { status: 202, body: commerceDiscoveryReport }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.installationReport, (tx, principal) =>
      writeMachine(req, reply, tx, principal, async () => {
        const receipt = await submitDiscovery(tx, principal, req.body);
        reply.header("Location", `${machine}/installation/discovery-reports/${receipt.id}`);
        return { status: 202, body: receipt };
      }),
    ));
  app.get(`${machine}/installation/discovery-reports/:receiptId`, machineOptions(commerceReceiptView), (req, reply) =>
    finishMachine(req, reply, commerceScopes.installationRead, async (tx, principal) => {
      const row = await tx.commerceInboxReceipt.findFirst({ where: {
        ...commerceTenant(principal), id: uuid(req, "receiptId"), installationId: principal.commerceInstallationId, kind: "discovery",
      } });
      if (!row) throw commerceNotFound();
      return receiptView(row);
    }));
  app.get(`${machine}/channels`, machineOptions(commercePage(commerceChannelView), { query: channelsQuery, delivery: true }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.channelRead, async (tx, principal) => {
      const { installation } = await activeCommerceBinding(tx, principal);
      const { limit, where, cursor, query } = paging(req.query, channelsQuery);
      if (!installation.capabilities.includes("channel.read")) return { items: [], nextCursor: null };
      const criteria = machineChannelCriteria(principal);
      const rows = await tx.commerceChannel.findMany({
        where: {
          ...criteria, id: { ...criteria.id, ...where }, capabilities: { has: "channel.read" },
          grants: { some: { keyId: principal.keyId, revokedAt: null, capabilities: { has: "channel.read" } } },
          ...(query.q ? { name: { contains: query.q, mode: "insensitive" } } : {}),
        },
        include: {
          account: true, grants: { where: { keyId: principal.keyId, revokedAt: null }, take: 1 },
          sync: { where: { stream: "channel-profile" }, take: 1 },
        },
        orderBy: { id: "asc" }, take: limit + 1,
      });
      return page(rows, limit, (channel) => publicChannel({
        channel, installation, effective: effectiveChannelCapabilities(principal, installation, channel, channel.grants[0]!),
      }), cursor);
    }));
  app.get(channelPath, machineOptions(commerceChannelView, { delivery: true }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.channelRead, async (tx, principal) =>
      publicChannel(await requireCommerceChannel(tx, principal, uuid(req, "channelId"), "channel.read")),
    ));

  const syncAccess = async (tx: DbTx, principal: ApiPrincipal, req: FastifyRequest, capability: "sync.read" | "sync.report", lifecycle: "active" | "withdrawal" = "active") => {
    requireApiScope(principal, commerceScopes.channelRead);
    const access = await requireCommerceChannel(tx, principal, uuid(req, "channelId"), capability, lifecycle);
    if (!access.effective.includes("channel.read")) throw commerceNotFound();
    return access;
  };
  app.post(`${syncPath}/snapshots`, machineOptions(commerceSnapshotView, { status: 202, body: commerceSnapshotRequest }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.syncReport, async (tx, principal) => {
      const access = await syncAccess(tx, principal, req, "sync.report");
      commerceSnapshotRequest.parse(req.body);
      return writeMachine(req, reply, tx, principal,
        async () => ({ status: 202, body: await makeSnapshot(tx, principal, access, String(req.headers["idempotency-key"])) }),
      );
    }));
  app.get(`${syncPath}/snapshots/:snapshotId/items`, machineOptions(commercePage(commerceProjection), { query: listQuery, delivery: true }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.syncRead, async (tx, principal) => {
      const access = await syncAccess(tx, principal, req, "sync.read");
      if (listQuery.parse(req.query).cursor) throw new DomainError("CURSOR_INVALID", 400);
      return snapshotItems(tx, access, uuid(req, "snapshotId"));
    }));
  app.get(`${syncPath}/changes`, machineOptions(commerceChangePage, { query: deltaQuery, delivery: true }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.syncRead, async (tx, principal) => {
      const { cursor, limit } = deltaQuery.parse(req.query);
      return channelChanges(tx, await syncAccess(tx, principal, req, "sync.read", "withdrawal"), cursor, limit);
    }));
  app.post(`${syncPath}/checkpoints`, machineOptions(commerceReceiptView, { body: commerceCheckpoint }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.syncReport, async (tx, principal) => {
      const access = await syncAccess(tx, principal, req, "sync.report");
      return writeMachine(req, reply, tx, principal, async () => ({ status: 200, body: await saveCheckpoint(tx, principal, access, req.body) }));
    }));
  app.put(`${syncPath}/status`, machineOptions(commerceReceiptView, { body: commerceSyncFailure }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.syncReport, async (tx, principal) => {
      const access = await syncAccess(tx, principal, req, "sync.report");
      return writeMachine(req, reply, tx, principal, async () => ({ status: 200, body: await reportSyncFailure(tx, principal, access, req.body) }));
    }));
  app.post(`${syncPath}/reconciliations`, machineOptions(commerceReconciliationView, { status: 202, body: commerceReconciliationRequest }), (req, reply) =>
    finishMachine(req, reply, commerceScopes.syncReport, async (tx, principal) => {
      const access = await syncAccess(tx, principal, req, "sync.report");
      return writeMachine(req, reply, tx, principal, async () => ({ status: 202, body: await reconcileChannel(tx, principal, access, req.body) }));
    }));
  app.get(`${syncPath}/reconciliations/:receiptId`, machineOptions(commerceReconciliationView), (req, reply) =>
    finishMachine(req, reply, commerceScopes.syncRead, async (tx, principal) =>
      readReconciliation(tx, principal, await syncAccess(tx, principal, req, "sync.read"), uuid(req, "receiptId")),
    ));
};

const collections = ["installations", "accounts", "channels"] as const;
const recordKind = { installations: "installation", accounts: "account", channels: "channel" } as const;

export const commerceNativeRoutes: RoutesContribution = ({ app, auth }) => {
  async function member(req: FastifyRequest, write = false) {
    const scope = await scopeFor(auth, req, uuid(req, "projectId"), write ? COMMERCE_MANAGE : COMMERCE_READ);
    if (write) authorize({ role: scope.projectRole ?? scope.role }, PROJECT_OWN);
    return scope;
  }
  async function nativeAccess<T>(req: FastifyRequest, write: boolean, work: (tx: DbTx, scope: Scope) => Promise<T>) {
    const scope = await member(req, write);
    return (write ? scoped : scopedRead)(scope.workspaceId, scope.projectId, async (tx) => {
      await assertModuleEnabled(tx, scope, "commerce");
      return work(tx, scope);
    });
  }
  for (const collection of collections) {
    const path = `${native}/${collection}`;
    const kind = recordKind[collection];
    app.get(path, { config: { orbitReadOnlyModuleCheck: true } }, (req) => nativeAccess(req, false, async (tx, scope) => {
      const { limit, where, cursor, query } = paging(req.query, nativeQuery);
      const args = {
        where: {
          ...commerceTenant(scope), id: where, status: query.status,
          ...(query.q ? { name: { contains: query.q, mode: "insensitive" as const } } : {}),
        },
        orderBy: { id: "asc" as const }, take: limit + 1,
      };
      const rows = kind === "installation" ? await tx.commerceInstallation.findMany(args)
        : kind === "account" ? await tx.commercePlatformAccount.findMany({ ...args, where: { ...args.where, installationId: query.installationId } })
          : await tx.commerceChannel.findMany({ ...args, where: { ...args.where, ...(query.installationId ? { account: { installationId: query.installationId } } : {}) }, include: { sync: true } });
      return page(rows, limit, (row) => row, cursor);
    }));
    app.get(`${path}/:id`, { config: { orbitReadOnlyModuleCheck: true } }, (req) => nativeAccess(req, false, async (tx, scope) =>
      kind === "installation" ? readInstallation(tx, scope, uuid(req, "id"))
        : kind === "account" ? readAccount(tx, scope, uuid(req, "id"))
          : readChannel(tx, scope, uuid(req, "id")),
    ));
    app.post(path, (req, reply) => nativeAccess(req, true, async (tx, scope) => reply.code(201).send(
      kind === "installation" ? await createInstallation(tx, scope, commerceInstallationInput.parse(req.body))
        : kind === "account" ? await createAccount(tx, scope, commerceAccountInput.parse(req.body))
          : await createChannel(tx, scope, commerceChannelInput.parse(req.body)),
    )));
    app.patch(`${path}/:id`, (req) => nativeAccess(req, true, async (tx, scope) => {
      const id = uuid(req, "id");
      const tenant = commerceTenant(scope);
      const revision = { increment: 1 };
      if (kind === "installation") {
        const { expectedRevision, ...data } = commerceInstallationEdit.parse(req.body);
        const row = await readInstallation(tx, scope, id);
        checkRevision(row, expectedRevision);
        if (row.status === "archived") throw commerceNotFound();
        await tx.commerceInstallation.updateMany({ where: { ...tenant, id }, data: { ...data, revision } });
      } else if (kind === "account") {
        const { expectedRevision, ...data } = commerceAccountEdit.parse(req.body);
        const row = await readAccount(tx, scope, id);
        checkRevision(row, expectedRevision);
        if (row.status === "archived" || row.installation.status === "archived") throw commerceNotFound();
        await tx.commercePlatformAccount.updateMany({ where: { ...tenant, id }, data: { ...data, revision } });
      } else {
        const { expectedRevision, ...data } = commerceChannelEdit.parse(req.body);
        const row = await readChannel(tx, scope, id);
        checkRevision(row, expectedRevision);
        if ([row.status, row.account.status, row.account.installation.status].includes("archived")) throw commerceNotFound();
        const changed = await tx.commerceChannel.update({ where: { ...tenant, id }, data: { ...data, revision } });
        await recordProfile(tx, changed);
      }
      await audit(tx, scope, `commerce.${kind}.updated`, id);
      return { id };
    }));
    app.post(`${path}/:id/status`, (req) => nativeAccess(req, true, (tx, scope) =>
      transitionRecord(tx, scope, kind, uuid(req, "id"), commerceTransition.parse(req.body)),
    ));
  }
  app.get(`${native}/overview`, { config: { orbitReadOnlyModuleCheck: true } }, (req) => nativeAccess(req, false, async (tx, scope) => {
    const tenant = commerceTenant(scope);
    const [installations, accounts, channels, proposals, syncErrors] = await Promise.all([
      tx.commerceInstallation.count({ where: tenant }), tx.commercePlatformAccount.count({ where: tenant }),
      tx.commerceChannel.count({ where: tenant }), tx.commerceDiscoveryProposal.count({ where: { ...tenant, status: "pending" } }),
      tx.commerceSyncState.count({ where: { ...tenant, errorCode: { not: null } } }),
    ]);
    return { installations, accounts, channels, proposals, syncErrors };
  }));
  app.get(`${native}/proposals`, { config: { orbitReadOnlyModuleCheck: true } }, (req) => nativeAccess(req, false, async (tx, scope) => {
    const { limit, where, cursor } = paging(req.query, channelsQuery);
    const rows = await tx.commerceDiscoveryProposal.findMany({
      where: { ...commerceTenant(scope), id: where, status: "pending" }, orderBy: { id: "asc" }, take: limit + 1,
      select: { id: true, revision: true, kind: true, payload: true, installationId: true, sourceRevision: true, updatedAt: true },
    });
    return page(rows, limit, (row) => row, cursor);
  }));
  app.post(`${native}/proposals/:id/decision`, (req) => nativeAccess(req, true, (tx, scope) =>
    decideDiscovery(tx, scope, uuid(req, "id"), commerceProposalDecision.parse(req.body)),
  ));
  app.get(`${native}/installations/:id/keys`, async (req) => {
    const scope = await member(req, true);
    const installationId = uuid(req, "id");
    const { installation, bindings } = await scopedRead(scope.workspaceId, scope.projectId, async (tx) => {
      await assertModuleEnabled(tx, scope, "commerce");
      const installation = await readInstallation(tx, scope, installationId);
      const bindings = await tx.commerceKeyBinding.findMany({
        where: { ...commerceTenant(scope), installationId },
        include: { grants: { include: { channel: { include: { account: true } } } } },
        orderBy: { createdAt: "desc" }, take: 100,
      });
      return { installation, bindings };
    });
    const keys = new Map((await listApiKeys(scope)).map((row) => [row.id, row]));
    return {
      scopes: grantableApiScopes("commerce"),
      supportedCapabilities: supportedChannelCapabilities,
      items: bindings.flatMap((binding) => {
        const key = keys.get(binding.keyId);
        if (!key) return [];
        const status = binding.disabledAt || binding.validUntil && binding.validUntil <= new Date() ? "revoked" : key.status;
        return [{ id: key.id, prefix: key.prefix, name: key.name, scopes: key.scopes, expiresAt: key.expiresAt, status,
          validUntil: binding.validUntil, grants: binding.grants.map((grant) => {
            const { channel, channelId, capabilities, revision, revokedAt } = grant;
            const active = !revokedAt && status === "active" && [installation.status, channel.status, channel.account.status].every((value) => value === "active");
            return {
              channelId, capabilities, revision, revokedAt,
              salesPriceListIds: grant.salesPriceListIds, allowStandardPrice: grant.allowStandardPrice,
              effectiveCapabilities: active ? effectiveChannelCapabilities(key, installation, channel, grant) : [],
            };
          }) }];
      }),
    };
  });
  app.post(`${native}/installations/:id/keys`, async (req, reply) =>
    reply.header("Cache-Control", "private, no-store").code(201).send(await issueCommerceKey(await member(req, true), uuid(req, "id"), req.body)),
  );
  app.post(`${native}/keys/:keyId/revoke`, async (req) => {
    const scope = await member(req, true);
    const keyId = uuid(req, "keyId");
    const binding = await scopedRead(scope.workspaceId, scope.projectId, (tx) =>
      tx.commerceKeyBinding.findFirst({ where: { ...commerceTenant(scope), keyId }, select: { keyId: true } }),
    );
    if (!binding) throw commerceNotFound();
    const key = await revokeApiKey(scope, keyId);
    return { id: key.id, status: key.status };
  });
  app.post(`${native}/keys/:keyId/channels/:channelId/revoke`, (req) => nativeAccess(req, true, (tx, scope) =>
    revokeCommerceGrant(tx, scope, uuid(req, "keyId"), uuid(req, "channelId"), grantRevision.parse(req.body).expectedRevision),
  ));
};
