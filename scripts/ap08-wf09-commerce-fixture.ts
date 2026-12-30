import { scoped } from "../packages/db/src/index.ts";

const channels = [
  { type: "b2b", kind: "shop", externalChannelId: "wf091-business" },
  { type: "b2c", kind: "shop", externalChannelId: "wf091-consumer" },
  { type: "marketplace", kind: "marketplace", externalChannelId: "wf091-marketplace" },
] as const;

export async function seedCommerceOrigin(tenant: { workspaceId: string; projectId: string }) {
  return scoped(tenant.workspaceId, tenant.projectId, async (tx) => {
    const capabilities = [
      "orders.read", "orders.write", "order_retry.write", "channel.read",
      "cancellations.write", "cancellations.read", "returns.write", "returns.read",
      "payments.report", "payments.read", "fees.report", "fees.read", "refunds.report",
      "refunds.read", "shipments.read",
    ];
    const installation = await tx.commerceInstallation.create({
      data: { ...tenant, name: "WF.09.1 simulator", connectorType: "fixture", status: "active", capabilities },
      select: { id: true, revision: true },
    });
    const account = await tx.commercePlatformAccount.create({
      data: { ...tenant, installationId: installation.id, platformType: "fixture", providerNamespace: "orbit-acceptance",
        externalAccountId: "wf091", name: "WF.09.1 synthetic account", status: "active" },
    });
    const created = [];
    for (const { type, kind, externalChannelId } of channels) {
      const row = await tx.commerceChannel.create({
        data: { ...tenant, accountId: account.id, name: externalChannelId, kind, externalChannelId,
          locale: "en", currency: "EUR", status: "active", capabilities },
      });
      created.push({ channelId: row.id, type, externalChannelId });
    }
    return { installation, capabilities, channels: created };
  });
}
