import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  ids,
  json,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { shipmentInternalEstimate } from "../../../../../packages/schemas/src/logistics-shipment-costs.ts";
import type { ShippingTariffSnapshot } from "../../../../../packages/schemas/src/logistics-tariff-shipment.ts";
import { readFinanceSettings } from "../finance/contract.ts";
import { resolveShipmentChannel } from "./commerce-channel.ts";
import { quoteConfiguredShippingMethod } from "./shipping-simulator.ts";

type PriceSource = {
  id: string;
  deliveryId: string;
  workflowVersion: number;
};

export async function recordShipmentTariff(
  tx: DbTx,
  scope: Scope,
  row: PriceSource,
  snapshot: ShippingTariffSnapshot,
  lines: readonly { lineId: string; quantity: number }[],
  isEdit = false,
) {
  const tenant = { workspaceId: scope.workspaceId, projectId: scope.projectId };
  const evaluatedAt = new Date(snapshot.evaluatedAt);
  const channel = await resolveShipmentChannel(tx, scope, row.deliveryId, [
    ...lines,
  ]);
  const channelId = channel.status === "mapped" ? channel.channelId : null;
  const bindings = await tx.logisticsShippingProfileBinding.findFirst({
    where: {
      ...tenant,
      methodId: snapshot.methodId,
      purpose: "internal",
      OR: [{ channelId: null }, ...(channelId ? [{ channelId }] : [])],
    },
    select: { id: true },
  });
  const priorEstimate =
    isEdit && !bindings && !snapshot.evidence.channelRevision
      ? await tx.logisticsShipmentTariff.findFirst({
          where: { ...tenant, shipmentId: row.id },
          orderBy: { workflowVersion: "desc" },
          select: { internalEstimate: true },
        })
      : null;
  if (
    isEdit &&
    !bindings &&
    !snapshot.evidence.channelRevision &&
    !priorEstimate?.internalEstimate
  )
    return;
  const estimate = !bindings
    ? null
    : await (async () => {
        const { settings } = await readFinanceSettings(tx, scope);
        const quote = await quoteConfiguredShippingMethod(
          tx,
          scope,
          {
            methodId: snapshot.methodId,
            baseAmount: null,
            baseCurrency: null,
            safety: "allowed",
          },
          {
            ...snapshot.context,
            currency: settings.baseCurrency,
            articleCount: null,
            customerId: null,
            units: snapshot.context.quantity
              ? [
                  {
                    unitCode: snapshot.context.quantity.unitCode,
                    quantity: String(snapshot.context.quantity.amount),
                  },
                ]
              : null,
            packages: { status: "confirmed", count: 1 },
          },
          "internal",
          channelId,
          evaluatedAt,
        );
        if (!quote) return null;
        return shipmentInternalEstimate.parse({
          currency: quote.currency,
          basis: quote.basis,
          total: quote.total,
          profileId: quote.profileId,
          revisionId: quote.revisionId,
          version: quote.version,
          status: quote.status,
          reason: quote.reason,
          evaluatedAt: snapshot.evaluatedAt,
          ruleRevisions: quote.parts.flatMap(({ revisionId }) =>
            revisionId ? [revisionId] : [],
          ),
        });
      })();
  await tx.logisticsShipmentTariff.create({
    data: {
      ...ids(scope),
      shipmentId: row.id,
      methodId: snapshot.methodId,
      workflowVersion: isEdit ? row.workflowVersion : 0,
      snapshot: json(snapshot),
      recordedAt: evaluatedAt,
      recordedBy: scope.userId,
      costChannelId: channelId,
      ...(estimate && { internalEstimate: json(estimate) }),
    },
  });
}
