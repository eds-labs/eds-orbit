import { hasUnassignedReservationAdvance } from "../finance/contract.ts";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import { compareSalesQuantities } from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesAdvanceRequestInput,
  type SalesAdvanceRequestRef,
  type SalesOrderAdvanceView,
} from "../../../../../packages/schemas/src/sales-order-advance.ts";
import {
  registeredFinanceAdvanceBalance,
  registeredPermission,
} from "../../platform/modules/contributions.ts";
import { moduleActive } from "../../platform/modules/enforcement.ts";
import {
  F06_ADVANCE_PROFILE_VERSION,
  f06AdvanceProfileEnabled,
} from "../../platform/modules/f06-advance-profile.ts";
import { effectiveRole } from "../../platform/tenancy/module-roles.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError } from "../../shared.ts";
import { companyReference } from "../crm/contract.ts";
import { formatMicros, parseAmount } from "../finance/contract.ts";
import { requireModule } from "./gate.ts";
import { salesLineTotals } from "./line-amounts.ts";
import {
  orderSource,
  saleDestination,
  type SaleDestination,
} from "./operations-context.ts";
import { evaluateOrderAdvanceEligibility } from "./order-advance-eligibility.ts";
import { WRITE } from "./permissions.ts";
import { offerSnapshot } from "./service.ts";
import {
  readSalesOrderProcess,
  salesProcessPrepaymentAvailable,
} from "./process-profiles.ts";
import { physicalLine } from "./set-fulfilment.ts";
import {
  SALES_PROCESS_PREPAYMENT_REQUIRED,
  type SalesProcessKind,
} from "../../../../../packages/schemas/src/sales-process-profiles.ts";

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

const orderSelect = {
  id: true,
  status: true,
  version: true,
  offerId: true,
  releaseSnapshot: true,
  releaseCompanyId: true,
  releaseVersion: true,
  destination: true,
  directFulfillment: true,
  immediateSale: true,
  noChargeReplacement: true,
} as const;

async function findOrder(tx: DbTx, scope: Scope, id: string) {
  return tx.financeSaleOrder.findFirst({
    where: { ...tenant(scope), id },
    select: orderSelect,
  });
}

type Order = NonNullable<Awaited<ReturnType<typeof findOrder>>>;

async function latestRequest(tx: DbTx, scope: Scope, orderId: string) {
  return tx.salesAdvanceRequest.findFirst({
    where: { ...tenant(scope), orderId },
    orderBy: { orderVersion: "desc" },
  });
}

type Request = NonNullable<Awaited<ReturnType<typeof latestRequest>>>;

/** A stock booking can advance the optimistic order version without altering its commercial revision. */
async function commercialRevision(tx: DbTx, scope: Scope, order: Order) {
  const latest = await tx.salesOrderRevision.findFirst({
    where: { ...tenant(scope), orderId: order.id },
    orderBy: { revision: "desc" },
    select: { revision: true },
  });
  return latest?.revision ?? order.releaseVersion ?? 1;
}

async function hasFulfillment(tx: DbTx, scope: Scope, orderId: string) {
  const where = { ...tenant(scope), orderId };
  return Boolean(
    (await tx.financeDelivery.findFirst({ where, select: { id: true } })) ??
    (await tx.salesDeliverySource.findFirst({
      where,
      select: { deliveryId: true },
    })) ??
    (await tx.salesServiceProof.findFirst({ where, select: { id: true } })),
  );
}

function ordinaryOrder(order: Order) {
  return Boolean(
    (order.status === "open" || order.status === "closed") &&
    (order.offerId || order.releaseVersion) &&
    !order.directFulfillment &&
    !order.immediateSale &&
    !order.noChargeReplacement,
  );
}

function domesticDelivery(destination: SaleDestination | null | undefined) {
  return destination?.country === "DE" && destination.kind !== "service";
}

function hasDomesticOrderDestination(order: Order) {
  return domesticDelivery(saleDestination.safeParse(order.destination).data);
}

async function eligibleSource(tx: DbTx, scope: Scope, order: Order) {
  if (order.status !== "open" || !ordinaryOrder(order)) return null;
  const source = await orderSource(tx, scope, order);
  const snapshot = offerSnapshot
    .extend({ partnerId: z.uuid().optional() })
    .safeParse(source.snapshot).data;
  if (
    snapshot?.businessType !== "B2B" ||
    snapshot.currency !== "EUR" ||
    snapshot.recipient.country !== "DE" ||
    !hasDomesticOrderDestination(order) ||
    snapshot.lines.some(({ taxBasisPoints }) => taxBasisPoints !== 1900)
  )
    return null;

  // The released positions carry resolved stock and bundle references even when
  // the commercial snapshot originally selected an article rather than stock.
  const positions = await tx.financeSaleLine.findMany({
    where: { ...tenant(scope), orderId: order.id },
    select: {
      id: true,
      itemId: true,
      setSnapshot: true,
      quantity: true,
      canceled: true,
      sourceDraftLineId: true,
    },
  });
  const active = positions.filter(
    ({ quantity, canceled }) => compareSalesQuantities(quantity, canceled) > 0,
  );
  // Only the server-generated fee from the released snapshot may be non-stock.
  const feeId = snapshot.amounts?.shipping ? snapshot.lines.at(-1)?.id : undefined;
  if (!active.some(physicalLine) ||
      active.some((line) => !physicalLine(line) && (!feeId || line.sourceDraftLineId !== feeId)))
    return null;
  const {
    totals: { gross },
  } = salesLineTotals({
    currency: "EUR",
    lines: snapshot.lines,
  });
  if (!salesAdvanceRequestInput.shape.required.safeParse(gross).success)
    return null;
  return { source, snapshot, orderGrossMicros: parseAmount(gross, "EUR") };
}

function requestRef(
  request: Request,
  current: boolean,
  fulfilled: boolean,
): SalesAdvanceRequestRef {
  return {
    id: request.id,
    workspaceId: request.workspaceId,
    projectId: request.projectId,
    orderId: request.orderId,
    orderVersion: request.orderVersion,
    partnerId: request.partnerId,
    currency: "EUR",
    requiredMicros: request.requiredMicros,
    orderGrossMicros: request.orderGrossMicros,
    profileVersion: F06_ADVANCE_PROFILE_VERSION,
    current,
    hasFulfillment: fulfilled,
  };
}

/** Trusted Finance caller. The stored request identity stays resolvable for corrections after revision. */
export async function salesAdvanceRequest(
  tx: DbTx,
  scope: Scope,
  requestId: string,
): Promise<SalesAdvanceRequestRef | null> {
  const request = await tx.salesAdvanceRequest.findFirst({
    where: { ...tenant(scope), id: requestId },
  });
  if (
    !request ||
    request.currency !== "EUR" ||
    request.profileVersion !== F06_ADVANCE_PROFILE_VERSION
  )
    return null;
  const order = await findOrder(tx, scope, request.orderId);
  if (!order) return null;
  const prepayment =
    (await readSalesOrderProcess(tx, scope, order.id))?.kind === "prepayment";
  const current =
    ordinaryOrder(order) &&
    hasDomesticOrderDestination(order) &&
    (!prepayment || (await salesProcessPrepaymentAvailable(tx, scope))) &&
    (await moduleActive(tx, scope, "sales")) &&
    (await commercialRevision(tx, scope, order)) === request.orderVersion;
  return requestRef(
    request,
    current,
    await hasFulfillment(tx, scope, order.id),
  );
}

async function readBalance(tx: DbTx, scope: Scope, request: Request) {
  if (
    !f06AdvanceProfileEnabled(scope) ||
    request.currency !== "EUR" ||
    request.profileVersion !== F06_ADVANCE_PROFILE_VERSION ||
    !(await moduleActive(tx, scope, "finance"))
  )
    return null;
  const read = registeredFinanceAdvanceBalance();
  if (!read) return null;
  const fulfilled = await hasFulfillment(tx, scope, request.orderId);
  return read(tx, scope, requestRef(request, true, fulfilled));
}

function eligibility(
  request: Request,
  balance: Awaited<ReturnType<typeof readBalance>>,
) {
  const requirement = { ...request, currency: "EUR" as const };
  return evaluateOrderAdvanceEligibility(
    requirement,
    balance && { ...requirement, effectiveMicros: balance.effectiveMicros },
  );
}

/** New delivery bookings read Finance within the same project transaction as Inventory. */
export async function assertOrderAdvanceDelivery(
  tx: DbTx,
  scope: Scope,
  order: {
    id: string;
    orderRevision: number;
    destination: SaleDestination | null;
    processProfile?: { kind: SalesProcessKind };
  },
  destination: SaleDestination | null,
  goodsOnly: boolean,
) {
  const kind = order.processProfile?.kind;
  if (kind === "service")
    throw new DomainError("SALES_SERVICE_PROOF_REQUIRED", 409);
  const request = await latestRequest(tx, scope, order.id);
  if (
    kind === "prepayment" &&
    (request?.requiredMicros !==
      parseAmount(SALES_PROCESS_PREPAYMENT_REQUIRED, "EUR") ||
      !(await salesProcessPrepaymentAvailable(tx, scope)))
  )
    throw new DomainError("SALES_ADVANCE_UNAVAILABLE", 409);
  if (!request) return;
  if (
    !domesticDelivery(order.destination) ||
    !domesticDelivery(destination) ||
    !goodsOnly
  )
    throw new DomainError("SALES_ADVANCE_FULFILLMENT_UNAVAILABLE", 409);
  if (order.orderRevision !== request.orderVersion)
    throw new DomainError("SALES_ADVANCE_REVISION_CHANGED", 409);
  const { status } = eligibility(
    request,
    await readBalance(tx, scope, request),
  );
  if (status !== "satisfied")
    throw new DomainError(
      status === "held" ? "SALES_ADVANCE_HELD" : "SALES_ADVANCE_UNAVAILABLE",
      409,
    );
}

/** An existing request remains a gate even if F06 is disabled or its order is amended. */
export async function assertNoOrderAdvanceForAlternateFulfillment(
  tx: DbTx,
  scope: Scope,
  orderId: string,
) {
  if (
    (await latestRequest(tx, scope, orderId)) ||
    (await readSalesOrderProcess(tx, scope, orderId))?.kind === "prepayment"
  )
    throw new DomainError("SALES_ADVANCE_FULFILLMENT_UNAVAILABLE", 409);
}

function financePermission(scope: Scope, key: string) {
  const permission = registeredPermission(key);
  const role = effectiveRole(scope, "finance");
  return Boolean(permission && role !== "none" && can({ role }, permission));
}

export async function readSalesOrderAdvance(
  tx: DbTx,
  scope: Scope,
  orderId: string,
): Promise<SalesOrderAdvanceView | undefined> {
  const request = await latestRequest(tx, scope, orderId);
  const enabled = f06AdvanceProfileEnabled(scope);
  if (!request && !enabled) return;
  const order = await findOrder(tx, scope, orderId);
  if (!order) return;
  const prepayment =
    (await readSalesOrderProcess(tx, scope, order.id))?.kind === "prepayment";
  const capability =
    !prepayment || (await salesProcessPrepaymentAvailable(tx, scope));
  const current =
    request &&
    (await commercialRevision(tx, scope, order)) === request.orderVersion;
  const canRequest = Boolean(
    enabled &&
    capability &&
    !current &&
    can(scope, WRITE) &&
    (await eligibleSource(tx, scope, order)) &&
    (request || !(await hasFulfillment(tx, scope, orderId))),
  );
  if (!request && !canRequest && !prepayment) return;
  const financeAvailable =
    enabled &&
    Boolean(registeredFinanceAdvanceBalance()) &&
    (await moduleActive(tx, scope, "finance"));
  const canReadFinance =
    financeAvailable && financePermission(scope, "finance.read");
  const canWriteFinance =
    canReadFinance && financePermission(scope, "finance.write");
  const balance =
    current && request && capability && hasDomesticOrderDestination(order)
      ? await readBalance(tx, scope, request)
      : null;
  const previousRequests =
    canReadFinance && request
      ? await tx.salesAdvanceRequest.findMany({
          where: {
            ...tenant(scope),
            orderId,
            orderVersion: { lt: request.orderVersion },
          },
          orderBy: { orderVersion: "desc" },
          select: { id: true, orderVersion: true },
        })
      : [];
  return {
    status: !request
      ? prepayment
        ? "unavailable"
        : "no_request"
      : !current
        ? "revision_changed"
        : eligibility(request, balance).status,
    request: request
      ? {
          id: request.id,
          orderVersion: request.orderVersion,
          required: formatMicros(request.requiredMicros, "EUR"),
          currency: "EUR",
          profileVersion: request.profileVersion,
        }
      : null,
    effective:
      canReadFinance && balance
        ? formatMicros(balance.effectiveMicros, "EUR")
        : null,
    available:
      canReadFinance && balance
        ? formatMicros(balance.availableMicros, "EUR")
        : null,
    canRequest,
    canReadFinance,
    canWriteFinance,
    ...(previousRequests.length && { previousRequests }),
  };
}

export async function createSalesOrderAdvanceRequest(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  raw: unknown,
): Promise<SalesOrderAdvanceView> {
  await requireModule(tx, scope);
  if (!f06AdvanceProfileEnabled(scope))
    throw new DomainError("SALES_ADVANCE_UNAVAILABLE", 404);
  const { expectedVersion, required } = salesAdvanceRequestInput.parse(raw);
  const order = await findOrder(tx, scope, orderId);
  if (!order) throw new DomainError("NOT_FOUND", 404);
  if (order.version !== expectedVersion)
    throw new DomainError("ORDER_VERSION_CONFLICT", 409);
  const eligible = await eligibleSource(tx, scope, order);
  if (!eligible) throw new DomainError("SALES_ADVANCE_ORDER_INELIGIBLE", 409);

  const { source, snapshot, orderGrossMicros } = eligible;
  const requiredMicros = parseAmount(required, "EUR");
  if (
    (await readSalesOrderProcess(tx, scope, orderId))?.kind === "prepayment"
  ) {
    if (!(await salesProcessPrepaymentAvailable(tx, scope)))
      throw new DomainError("SALES_ADVANCE_UNAVAILABLE", 409);
    if (
      requiredMicros !== parseAmount(SALES_PROCESS_PREPAYMENT_REQUIRED, "EUR")
    )
      throw new DomainError("SALES_PROCESS_PREPAYMENT_AMOUNT_FIXED", 409);
  }
  if (requiredMicros <= 0n || requiredMicros > orderGrossMicros)
    throw new DomainError("SALES_ADVANCE_AMOUNT_INVALID", 422);
  const previous = await latestRequest(tx, scope, orderId);
  if (previous?.orderVersion === source.orderRevision) {
    if (previous.requiredMicros !== requiredMicros)
      throw new DomainError("SALES_ADVANCE_REQUEST_EXISTS", 409);
  } else {
    if (!previous && (await hasFulfillment(tx, scope, orderId)))
      throw new DomainError("SALES_ADVANCE_ORDER_INELIGIBLE", 409);
    const partnerId =
      snapshot.partnerId ??
      (await companyReference(tx, scope, source.companyId)).counterpartyId;
    if (!partnerId)
      throw new DomainError("SALES_ADVANCE_ORDER_INELIGIBLE", 409);
    const request = await tx.salesAdvanceRequest.create({
      data: {
        ...ids(scope),
        orderId,
        orderVersion: source.orderRevision,
        partnerId,
        currency: "EUR",
        requiredMicros,
        orderGrossMicros,
        profileVersion: F06_ADVANCE_PROFILE_VERSION,
        createdBy: scope.userId,
      },
    });
    await audit(tx, scope, "sales.order_advance.requested", request.id, {
      orderId,
      orderRevision: request.orderVersion,
      required: formatMicros(requiredMicros, "EUR"),
      profileVersion: request.profileVersion,
    });
  }
  const result = await readSalesOrderAdvance(tx, scope, orderId);
  if (!result) throw new DomainError("SALES_ADVANCE_UNAVAILABLE", 409);
  return result;
}

/** Minimum cross-module evidence for reservation expiry. Older commercial revisions can still hold an assigned payment. */
export async function reservationAdvanceState(tx: DbTx, scope: Scope, orderId: string) {
  const requests = await tx.salesAdvanceRequest.findMany({
    where: { ...tenant(scope), orderId },
    orderBy: { orderVersion: "desc" },
    take: 101,
  });
  if (requests.length > 100) return "unknown";
  let unknown = false;
  for (const request of requests) {
    const balance = await readBalance(tx, scope, request);
    if (!balance) unknown = true;
    if (balance && balance.effectiveMicros > 0n)
      return balance.effectiveMicros >= request.orderGrossMicros ? "paid" : "partial";
  }
  return unknown || await hasUnassignedReservationAdvance(tx, scope, requests.map(({ id }) => id)) ? "unknown" : "unpaid";
}
