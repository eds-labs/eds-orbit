import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { readActiveApiPrincipal, requireApiScope, type ApiPrincipal } from "../../platform/api-keys/keys.ts";
import type { CommerceChannelActor, CommerceCredentialAccess } from "../../platform/modules/contributions.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError, hash } from "../../platform/shared.ts";
import { permitsOrderIntake } from "./order-intake-target.ts";
import { COMMERCE_READ } from "./permissions.ts";
import { commerceScopes, lifecycleScopes } from "./scopes.ts";

export const commerceTenant = (scope: Pick<Scope, "workspaceId" | "projectId">) => ({
  workspaceId: scope.workspaceId, projectId: scope.projectId,
});

const notFound = () => new DomainError("NOT_FOUND", 404);

/** The live grant is mandatory even if an old key still carries a channel ID. */
export async function activeCommerceBinding(tx: DbTx, principal: ApiPrincipal) {
  if (!principal.commerceInstallationId) throw notFound();
  await assertModuleEnabled(tx, principal.scope, "commerce");
  const tenant = commerceTenant(principal);
  const binding = await tx.commerceKeyBinding.findFirst({
    where: {
      ...tenant, keyId: principal.keyId, installationId: principal.commerceInstallationId,
      disabledAt: null, OR: [{ validUntil: null }, { validUntil: { gt: new Date() } }],
      installation: { status: "active", project: { archivedAt: null, kind: "project" } },
    },
    include: { installation: true },
  });
  if (!binding) throw notFound();
  return binding;
}

export const commerceCredentialAccess: CommerceCredentialAccess = {
  async authorize(tx, principal) {
    await activeCommerceBinding(tx, principal);
    // Recheck the auth-role row after entering the serialized project transaction.
    await readActiveApiPrincipal(principal, principal.keyId);
  },
  async revoke(tx, scope, keyId) {
    const changed = await tx.commerceKeyBinding.updateMany({
      where: { ...commerceTenant(scope), keyId, disabledAt: null },
      data: { disabledAt: new Date() },
    });
    if (changed.count) await audit(tx, scope, "commerce.key_binding.revoked", keyId);
  },
};

const supportedScopes: Readonly<Record<string, string>> = {
  ...lifecycleScopes,
  "channel.read": commerceScopes.channelRead,
  "orders.read": commerceScopes.orderRead,
  "orders.write": commerceScopes.orderWrite,
  "order_retry.write": commerceScopes.orderRetry,
  "order_mappings.read": commerceScopes.orderMappingRead,
  "sync.read": commerceScopes.syncRead,
  "sync.report": commerceScopes.syncReport,
  "catalog.read": commerceScopes.catalogRead,
  "listing.read": commerceScopes.listingRead,
  "listing.report": commerceScopes.listingReport,
  "media.read": "inventory:media.read",
  "pricing.read": "sales:commerce_pricing.read",
  "pricing.report": commerceScopes.pricingReport,
  "stock.read": commerceScopes.stockRead,
  "stock.consume": commerceScopes.stockConsume,
  "stock.publication.report": commerceScopes.stockPublication,
  "stock.reconcile": commerceScopes.stockReconcile,
  "taxonomy.read": commerceScopes.taxonomyRead,
  "taxonomy.report": commerceScopes.taxonomyReport,
};

type Grant = { capabilities: string[]; salesPriceListIds?: string[]; allowStandardPrice?: boolean };
type Capabilities = { capabilities: string[] };

export const supportedChannelCapabilities = Object.keys(supportedScopes);

export function effectiveChannelCapabilities(principal: Pick<ApiPrincipal, "scopes">, installation: Capabilities, channel: Capabilities, grant: Grant) {
  const pricing = grant.allowStandardPrice || Boolean(grant.salesPriceListIds?.length);
  return grant.capabilities.filter((capability) =>
    (!capability.startsWith("pricing.") || pricing) &&
    installation.capabilities.includes(capability) &&
    channel.capabilities.includes(capability) &&
    principal.scopes.includes(supportedScopes[capability] ?? ""),
  ).sort();
}

export function machineChannelCriteria(principal: ApiPrincipal) {
  return {
    ...commerceTenant(principal),
    status: "active",
    account: { installationId: principal.commerceInstallationId, status: "active", installation: { status: "active" } },
    id: { in: [...(principal.resourceFilter.salesChannelIds ?? [])] },
    grants: { some: { keyId: principal.keyId, revokedAt: null } },
  };
}

export async function requireCommerceChannel(
  tx: DbTx, principal: ApiPrincipal, channelId: string, capability?: string,
  lifecycle: "active" | "withdrawal" = "active",
) {
  const { installation } = await activeCommerceBinding(tx, principal);
  const criteria = machineChannelCriteria(principal);
  const channel = await tx.commerceChannel.findFirst({
    where: { ...criteria, status: lifecycle === "withdrawal" ? undefined : criteria.status, id: { in: criteria.id.in, equals: channelId } },
    include: {
      account: true,
      sync: { where: { stream: "channel-profile" }, take: 1 },
      grants: { where: { keyId: principal.keyId, revokedAt: null }, take: 1 },
    },
  });
  const grant = channel?.grants[0];
  if (!channel || !grant) throw notFound();
  const effective = effectiveChannelCapabilities(principal, installation, channel, grant);
  if (capability && !effective.includes(capability)) throw notFound();
  if (capability && ["orders.read", "orders.write", "order_retry.write", "order_mappings.read"].includes(capability) &&
      !permitsOrderIntake(principal.scope.projectId, channelId)) throw notFound();
  return { channel, installation, effective };
}

export type AuthorizedCommerceChannel = Awaited<ReturnType<typeof requireCommerceChannel>> & { priceExposure?: string };

/** Context survives rotation with the same effective exposure. */
export function commerceSyncContext(access: AuthorizedCommerceChannel) {
  return hash({
    installationId: access.installation.id,
    installationRevision: access.installation.revision,
    accountRevision: access.channel.account.revision,
    channelId: access.channel.id,
    accessRevision: access.channel.accessRevision,
    effective: access.effective,
    ...(access.priceExposure && { priceExposure: access.priceExposure }),
  });
}

export async function commerceSalesChannels(tx: DbTx, scope: Scope, channelIds: readonly string[], actor?: CommerceChannelActor) {
  if (!(await enabledForReader(tx, scope, actor))) return new Set<string>();
  if (actor?.kind === "machine") {
    const principal = actor.principal;
    if (!principal.commerceInstallationId) return new Set<string>();
    const allowed = await tx.commerceChannel.findMany({
      where: {
        ...machineChannelCriteria(principal), AND: [{ id: { in: [...channelIds] } }],
        capabilities: { has: "channel.read" },
        grants: { some: { keyId: principal.keyId, revokedAt: null, capabilities: { has: "channel.read" } } },
        account: { installationId: principal.commerceInstallationId, status: "active", installation: { status: "active", capabilities: { has: "channel.read" } } },
      },
      select: { id: true },
    });
    return new Set(allowed.map(({ id }) => id));
  }
  const channels = await tx.commerceChannel.findMany({
    where: {
      ...commerceTenant(scope), id: { in: [...channelIds] }, status: "active",
      account: { status: "active", installation: { status: "active" } },
    },
    select: { id: true },
  });
  return new Set(channels.map(({ id }) => id));
}

async function enabledForReader(tx: DbTx, scope: Scope, actor?: CommerceChannelActor) {
  try {
    if (actor?.kind === "machine") {
      if (actor.principal.workspaceId !== scope.workspaceId || actor.principal.projectId !== scope.projectId) return false;
      await commerceCredentialAccess.authorize(tx, actor.principal);
      requireApiScope(actor.principal, commerceScopes.channelRead);
      return true;
    }
    const member = actor?.scope ?? scope;
    if (member.userId.startsWith("api_key:") || member.workspaceId !== scope.workspaceId || member.projectId !== scope.projectId)
      return false;
    await assertModuleEnabled(tx, member, "commerce");
    return can(moduleScope(member, "commerce"), COMMERCE_READ);
  } catch (error) {
    if (error instanceof DomainError && [401, 403, 404, 409].includes(error.status)) return false;
    throw error;
  }
}

export { canReadShipmentCommerce, canSetShippingRuleChannel, commerceShipmentEnabled, hasCommerceOrderForShipmentLines, readShipmentOrderChannel, shipmentRuleChannelOptions } from "./shipment-channel.ts";
