import { scoped, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { commerceDomains, commerceKeyIssue } from "../../../../../packages/schemas/src/commerce.ts";
import { COMMERCE_PRICING_READ, createCommerceApiKey, revokeApiKey } from "../../platform/api-keys/keys.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { audit, DomainError } from "../../platform/shared.ts";
import { commerceTenant } from "./contract.ts";
import { checkRevision, commerceNotFound, readInstallation } from "./records.ts";

type Issue = ReturnType<typeof commerceKeyIssue.parse>;
import { lifecycleScopes } from "./scopes.ts";

const allowedCapabilities = new Set([
  ...Object.keys(lifecycleScopes),
  "channel.read", "sync.read", "sync.report",
  "stock.read", "stock.consume", "stock.publication.report", "stock.reconcile",
  "order_retry.write", "order_mappings.read",
  ...commerceDomains.flatMap((domain) => ["read", "report", "write"].map((direction) => `${domain}.${direction}`)),
]);

async function checkIssue(tx: DbTx, scope: Scope, installationId: string, input: Issue) {
  await assertModuleEnabled(tx, scope, "commerce");
  const installation = await readInstallation(tx, scope, installationId);
  checkRevision(installation, input.expectedRevision);
  if (installation.status !== "active" || !(await tx.project.findFirst({
    where: { workspaceId: scope.workspaceId, id: scope.projectId, kind: "project", archivedAt: null },
    select: { id: true },
  }))) throw commerceNotFound();

  const channelIds = [...new Set(input.grants.map(({ channelId }) => channelId))];
  if (channelIds.length !== input.grants.length || input.grants.some(({ capabilities }) =>
    capabilities.some((capability) => !allowedCapabilities.has(capability))))
    throw new DomainError("COMMERCE_GRANT_INVALID", 422);
  const channels = await tx.commerceChannel.findMany({
    where: {
      ...commerceTenant(scope), id: { in: channelIds }, status: "active",
      account: { installationId, status: "active" },
    },
    select: { id: true, capabilities: true },
  });
  if (channels.length !== channelIds.length) throw commerceNotFound();
  const declarations = new Map(channels.map(({ id, capabilities }) => [id, capabilities]));
  if (input.grants.some(({ channelId, capabilities }) => capabilities.some((capability) =>
    !installation.capabilities.includes(capability) || !declarations.get(channelId)?.includes(capability),
  ))) throw new DomainError("COMMERCE_GRANT_UNDECLARED", 422);
  for (const grant of input.grants) {
    if (grant.salesPriceListIds?.length || grant.allowStandardPrice) {
      if (!grant.capabilities.includes("pricing.read") || !input.scopes.includes(COMMERCE_PRICING_READ))
        throw new DomainError("COMMERCE_GRANT_INVALID", 422);
      await validatePriceListGrant(tx, scope, grant.salesPriceListIds ?? []);
    }
  }
  if (input.replacesKeyId) {
    const previous = await tx.commerceKeyBinding.findFirst({
      where: { ...commerceTenant(scope), installationId, keyId: input.replacesKeyId, disabledAt: null, validUntil: null },
    });
    if (!previous) throw commerceNotFound();
  }
  return channelIds;
}

export async function issueCommerceKey(scope: Scope, installationId: string, raw: unknown) {
  if ((scope.projectRole ?? scope.role) !== "owner") throw new DomainError("OWNER_REQUIRED", 403);
  const input = commerceKeyIssue.parse(raw);
  const run = <T>(work: (tx: DbTx) => Promise<T>) => scoped(scope.workspaceId, scope.projectId, work);
  const channelIds = await run((tx) => checkIssue(tx, scope, installationId, input));
  // The key exists in the auth store first. Its immutable Commerce marker
  // is rejected until the business transaction commits a binding.
  const key = await createCommerceApiKey(scope, installationId, {
    name: input.name, scopes: input.scopes, expiresInDays: input.expiresInDays,
    confirmWrite: input.confirmWrite,
    resourceFilter: channelIds.length ? { salesChannelIds: channelIds } : {},
  });
  try {
    await run(async (tx) => {
      await checkIssue(tx, scope, installationId, input);
      const tenant = commerceTenant(scope);
      await tx.commerceKeyBinding.create({ data: { ...tenant, keyId: key.id, installationId } });
      if (input.grants.length)
        await tx.commerceKeyChannelGrant.createMany({ data: input.grants.map(({ channelId, capabilities, salesPriceListIds = [], allowStandardPrice = false }) => ({
          ...tenant, keyId: key.id, channelId, capabilities: [...new Set(capabilities)].sort(),
          salesPriceListIds: [...new Set(salesPriceListIds)].sort(), allowStandardPrice,
        })) });
      if (input.replacesKeyId) {
        const now = new Date();
        await tx.commerceKeyBinding.updateMany({
          where: { ...tenant, installationId, keyId: input.replacesKeyId },
          data: input.overlapHours === 0 ? { disabledAt: now } : {
            validUntil: new Date(now.getTime() + input.overlapHours * 3_600_000),
          },
        });
      }
      await audit(tx, scope, "commerce.key_binding.issued", key.id, {
        installationId, prefix: key.prefix, channelIds, scopes: key.scopes,
        replacesKeyId: input.replacesKeyId ?? null, overlapHours: input.overlapHours,
      });
    });
  } catch (error) {
    // Cleanup is best effort. Even if the auth store is unavailable, the
    // missing binding prevents the undisclosed credential from being used.
    await revokeApiKey(scope, key.id).catch(() => undefined);
    throw error;
  }
  return { id: key.id, prefix: key.prefix, token: key.token, expiresAt: key.expiresAt };
}

export async function revokeCommerceGrant(tx: DbTx, scope: Scope, keyId: string, channelId: string, expectedRevision: number) {
  const grant = await tx.commerceKeyChannelGrant.findFirst({ where: { ...commerceTenant(scope), keyId, channelId } });
  if (!grant) throw commerceNotFound();
  checkRevision(grant, expectedRevision);
  if (grant.revokedAt) return { id: channelId, revision: grant.revision };
  await tx.commerceKeyChannelGrant.updateMany({
    where: { ...commerceTenant(scope), keyId, channelId },
    data: { revokedAt: new Date(), revision: { increment: 1 } },
  });
  await audit(tx, scope, "commerce.channel_grant.revoked", channelId, { keyId });
  return { id: channelId, revision: grant.revision + 1 };
}

async function validatePriceListGrant(tx: DbTx, scope: Scope, salesPriceListIds: string[]) {
  const match = await tx.salesPriceList.count({
    where: { ...commerceTenant(scope), id: { in: salesPriceListIds } },
  });
  if (match !== new Set(salesPriceListIds).size || salesPriceListIds.length > 20) throw commerceNotFound();
}

export async function changePriceListGrant(tx: DbTx, scope: Scope, keyId: string, channelId: string, input: {
  expectedRevision: number; salesPriceListIds: string[]; allowStandardPrice: boolean;
}) {
  const where = { ...commerceTenant(scope), keyId, channelId, revokedAt: null };
  const existing = await tx.commerceKeyChannelGrant.findFirst({ where });
  if (!existing || !existing.capabilities.includes("pricing.read")) throw commerceNotFound();
  checkRevision(existing, input.expectedRevision);
  await validatePriceListGrant(tx, scope, input.salesPriceListIds);
  const updated = await tx.commerceKeyChannelGrant.update({
    where: { workspaceId_projectId_keyId_channelId: { ...commerceTenant(scope), keyId, channelId }, revision: existing.revision },
    data: { salesPriceListIds: [...new Set(input.salesPriceListIds)].sort(), allowStandardPrice: input.allowStandardPrice, revision: { increment: 1 } },
  });
  await audit(tx, scope, "commerce.pricing.grant_changed", channelId, { keyId, revision: updated.revision });
  return { revision: updated.revision, salesPriceListIds: updated.salesPriceListIds, allowStandardPrice: updated.allowStandardPrice };
}
