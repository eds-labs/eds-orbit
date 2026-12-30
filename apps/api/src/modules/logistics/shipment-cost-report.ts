import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { projectActualShippingCost } from "../../../../../packages/schemas/src/logistics-actual-cost.ts";
import { shipmentPackagingSnapshot } from "../../../../../packages/schemas/src/logistics-packaging.ts";
import { storedParcelPositions } from "../../../../../packages/schemas/src/logistics-parcel-lines.ts";
import {
  shipmentCostQuery,
  shipmentCostView,
  shipmentInternalEstimate,
} from "../../../../../packages/schemas/src/logistics-shipment-costs.ts";
import { shippingPriceBasis } from "../../../../../packages/schemas/src/logistics-shipping-profiles.ts";
import { moduleActive } from "../../platform/modules/enforcement.ts";
import {
  effectiveRole,
  moduleScope,
} from "../../platform/tenancy/module-roles.ts";
import { authorize, can } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../shared.ts";
import { formatMicros, isCurrency, parseAmount } from "../finance/contract.ts";
import { readAgreedOrderFreight, SALES_READ } from "../sales/contract.ts";
import { SETTINGS } from "./permissions.ts";

const pageSize = 50;
const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

function actualCost(
  row: {
    costMinor: number | null;
    currency: string | null;
    costBasis: string | null;
    bookingId: string | null;
    handedOverAt: Date | null;
  },
  bookingDate?: Date,
) {
  const value = projectActualShippingCost(row.costMinor, row.currency);
  if (!value) return null;
  const scale = 10n ** BigInt(value.minorUnitExponent);
  const minor = BigInt(value.minorAmount);
  const decimals = minor % scale;
  return {
    amount:
      value.minorUnitExponent === 0
        ? String(minor)
        : `${minor / scale}.${String(decimals).padStart(value.minorUnitExponent, "0")}`,
    currency: value.currency,
    basis: shippingPriceBasis.safeParse(row.costBasis).data ?? null,
    source: row.bookingId
      ? ("carrier_booking" as const)
      : ("manual_handover" as const),
    observedAt:
      (row.bookingId ? bookingDate : row.handedOverAt)?.toISOString() ?? null,
  };
}

async function projections(tx: DbTx, scope: Scope, shipmentIds: string[]) {
  if (!shipmentIds.length) return [];
  const where = tenant(scope);
  const selected = { ...where, shipmentId: { in: shipmentIds } };
  const [shipments, tariffs, methods, packaging, booked] = await Promise.all([
    tx.financeShipment.findMany({
      where: { ...where, id: { in: shipmentIds } },
      select: {
        id: true,
        deliveryId: true,
        externalKey: true,
        carrier: true,
        lines: true,
        costMinor: true,
        currency: true,
        costBasis: true,
        bookingId: true,
        handedOverAt: true,
        cancellationState: true,
      },
    }),
    tx.logisticsShipmentTariff.findMany({
      where: selected,
      distinct: ["shipmentId"],
      orderBy: [{ shipmentId: "asc" }, { workflowVersion: "desc" }],
      select: { shipmentId: true, costChannelId: true, internalEstimate: true },
    }),
    tx.logisticsShipmentMethod.findMany({
      where: selected,
      select: { shipmentId: true, methodId: true },
    }),
    tx.logisticsShipmentPackaging.findMany({
      where: { ...selected, confirmedAt: { not: null }, returnedAt: null },
      select: {
        shipmentId: true,
        packagingId: true,
        snapshot: true,
        confirmedAt: true,
      },
    }),
    tx.financeTrackingEvent.findMany({
      where: { ...selected, state: "label_created" },
      orderBy: { occurredAt: "asc" },
      distinct: ["shipmentId"],
      select: { shipmentId: true, occurredAt: true },
    }),
  ]);

  const positions = new Map(
    shipments.map(({ id, lines }) => [
      id,
      storedParcelPositions.safeParse(lines).data ?? [],
    ]),
  );
  const orderLines = await tx.financeSaleLine.findMany({
    where: {
      ...where,
      id: {
        in: [
          ...new Set(
            [...positions.values()].flatMap((lines) =>
              lines.map(({ lineId }) => lineId),
            ),
          ),
        ],
      },
    },
    select: { id: true, orderId: true },
  });
  const orders = new Map(orderLines.map(({ id, orderId }) => [id, orderId]));
  const salesScope =
    effectiveRole(scope, "sales") !== "none"
      ? moduleScope(scope, "sales")
      : null;
  const references =
    salesScope &&
    can(salesScope, SALES_READ) &&
    (await moduleActive(tx, scope, "sales"))
      ? await tx.financeSaleOrder.findMany({
          where: { ...where, id: { in: [...new Set(orders.values())] } },
          select: { id: true, externalKey: true },
        })
      : [];
  const orderReferences = new Map(
    references.map(({ id, externalKey }) => [id, externalKey]),
  );
  const tariffMap = new Map(tariffs.map((row) => [row.shipmentId, row]));
  const methodsMap = new Map(
    methods.map((row) => [row.shipmentId, row.methodId]),
  );
  const packagingMap = new Map(packaging.map((row) => [row.shipmentId, row]));
  const bookedMap = new Map(
    booked.map((row) => [row.shipmentId, row.occurredAt]),
  );
  const rows = new Map(shipments.map((row) => [row.id, row]));

  return shipmentIds.flatMap((id) => {
    const row = rows.get(id);
    if (!row) return [];
    const tariff = tariffMap.get(id);
    const estimate =
      shipmentInternalEstimate.safeParse(tariff?.internalEstimate).data ?? null;
    const actual = actualCost(row, bookedMap.get(id));
    const selectedPackaging = packagingMap.get(id);
    const material = shipmentPackagingSnapshot.safeParse(
      selectedPackaging?.snapshot,
    ).data?.packaging;
    const cancelled = row.cancellationState !== "active";
    const sameBasis =
      !cancelled &&
      actual?.basis &&
      estimate?.status === "priced" &&
      estimate.total !== null &&
      estimate.basis === actual.basis &&
      estimate.currency === actual.currency;
    const currency = actual?.currency;
    const transportVariance =
      sameBasis && currency && isCurrency(currency)
        ? {
            currency,
            amount: formatMicros(
              parseAmount(actual.amount, currency) -
                parseAmount(estimate.total!, currency),
              currency,
            ),
          }
        : null;
    const orderIds = [
      ...new Set(
        (positions.get(id) ?? []).flatMap(({ lineId }) => {
          const order = orders.get(lineId);
          return order ? [order] : [];
        }),
      ),
    ].sort();
    return [
      shipmentCostView.parse({
        shipmentId: id,
        shipmentReference: row.externalKey,
        deliveryId: row.deliveryId,
        orderIds,
        orderReferences: orderIds.flatMap((id) => {
          const reference = orderReferences.get(id);
          return reference ? [{ id, reference }] : [];
        }),
        channelId: tariff?.costChannelId ?? null,
        carrier: row.carrier,
        methodId: methodsMap.get(id) ?? null,
        packagingId: selectedPackaging?.packagingId ?? null,
        cancelled,
        estimate,
        actual,
        packaging:
          selectedPackaging?.confirmedAt &&
          material?.costAmount != null &&
          material.costCurrency
            ? {
                amount: material.costAmount,
                currency: material.costCurrency,
                source: "confirmed_packaging",
                observedAt: selectedPackaging.confirmedAt.toISOString(),
              }
            : null,
        transportVariance,
      }),
    ];
  });
}

export async function readShipmentCosts(tx: DbTx, scope: Scope, id: string) {
  authorize(scope, SETTINGS);
  const [item] = await projections(tx, scope, [id]);
  if (!item) throw new DomainError("NOT_FOUND", 404);
  return item;
}

export async function listShipmentCosts(tx: DbTx, scope: Scope, raw: unknown) {
  authorize(scope, SETTINGS);
  const { carrier, channelId, methodId, orderId, page } =
    shipmentCostQuery.parse(raw);
  const matched = await tx.$queryRaw<{ id: string }[]>`
    SELECT shipment.id
    FROM "FinanceShipment" shipment
    WHERE shipment."workspaceId" = ${scope.workspaceId}::uuid
      AND shipment."projectId" = ${scope.projectId}::uuid
      AND (${carrier ?? null}::text IS NULL OR shipment.carrier = ${carrier ?? null})
      AND (${methodId ?? null}::uuid IS NULL OR EXISTS (
        SELECT 1 FROM "LogisticsShipmentMethod" method
        WHERE (method."workspaceId", method."projectId", method."shipmentId") =
          (shipment."workspaceId", shipment."projectId", shipment.id)
          AND method."methodId" = ${methodId ?? null}::uuid
      ))
      AND (${channelId ?? null}::uuid IS NULL OR ${channelId ?? null}::uuid = (
        SELECT tariff."costChannelId" FROM "LogisticsShipmentTariff" tariff
        WHERE (tariff."workspaceId", tariff."projectId", tariff."shipmentId") =
          (shipment."workspaceId", shipment."projectId", shipment.id)
        ORDER BY tariff."workflowVersion" DESC LIMIT 1
      ))
      AND (${orderId ?? null}::uuid IS NULL OR EXISTS (
        SELECT 1
        FROM "FinanceSaleLine" line
        JOIN LATERAL jsonb_array_elements(
          CASE WHEN jsonb_typeof(shipment.lines) = 'array' THEN shipment.lines ELSE '[]'::jsonb END
        ) AS parcel(item) ON line.id::text = (parcel.item->>'lineId')
        WHERE line."workspaceId" = ${scope.workspaceId}::uuid
          AND line."projectId" = ${scope.projectId}::uuid
          AND line."orderId" = ${orderId ?? null}::uuid
      ))
    ORDER BY shipment."createdAt" DESC, shipment.id DESC
    LIMIT ${pageSize + 1} OFFSET ${(page - 1) * pageSize}
  `;
  const salesScope =
    orderId && effectiveRole(scope, "sales") !== "none"
      ? moduleScope(scope, "sales")
      : null;
  const customerFreight =
    orderId &&
    salesScope &&
    can(salesScope, SALES_READ) &&
    (await moduleActive(tx, scope, "sales"))
      ? await readAgreedOrderFreight(tx, salesScope, orderId)
      : null;
  return {
    customerFreight,
    items: await projections(
      tx,
      scope,
      matched.slice(0, pageSize).map(({ id }) => id),
    ),
    nextPage: matched.length > pageSize && page < 10_000 ? page + 1 : null,
  };
}
