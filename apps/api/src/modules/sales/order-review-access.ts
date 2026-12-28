import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  OrderReviewHold,
  OrderReviewHoldInput,
  OrderReviewHoldKind,
  OrderReviewReason,
} from "../../../../../packages/schemas/src/sales-order-review.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError } from "../../shared.ts";
import { requireModule } from "./gate.ts";
import { READ, SETTINGS, WRITE } from "./permissions.ts";

const tenant = ({ workspaceId, projectId }: Scope) => ({ workspaceId, projectId });

export function orderReviewEnabled() {
  return loadConfig().ORBIT_SALES_ORDER_REVIEW === "true";
}

export async function requireOrderReview(tx: DbTx, scope: Scope, permission: PermissionDef = READ) {
  if (!orderReviewEnabled()) throw new DomainError("NOT_FOUND", 404);
  await requireModule(tx, scope);
  authorize(scope, permission);
}

type ReleaseSubject = { orderId: string; customerId: string; reviewId?: string; warehouse?: boolean; regularOnly?: boolean };

export async function orderReviewHoldReasons(
  tx: DbTx,
  scope: Scope,
  subject: Pick<ReleaseSubject, "orderId" | "customerId">,
): Promise<OrderReviewReason[]> {
  const holds = await tx.salesOrderReviewHold.findMany({
    where: {
      ...tenant(scope),
      active: true,
      OR: [
        { kind: "customer", subjectId: subject.customerId },
        { kind: "order", subjectId: subject.orderId },
      ],
    },
    select: { kind: true },
    orderBy: { kind: "asc" },
  });
  return holds.map(({ kind }) => ({
    code: kind === "customer" ? "SALES_CUSTOMER_REVIEW_HOLD" : "SALES_ORDER_REVIEW_HOLD",
    level: "hard",
  }));
}

export async function assertOrderReviewReleaseAllowed(tx: DbTx, scope: Scope, subject: ReleaseSubject) {
  const [reasons, review] = await Promise.all([
    orderReviewHoldReasons(tx, scope, subject),
    tx.salesOrderReview.findFirst({
      where: { ...tenant(scope), orderId: subject.orderId, submitted: true },
      select: { id: true },
    }),
  ]);
  if (reasons[0]) throw new DomainError(reasons[0].code, 409);
  if ((review?.id || subject.reviewId) && review?.id !== subject.reviewId)
    throw new DomainError("SALES_ORDER_REVIEW_REQUIRED", 409);
  if (!orderReviewEnabled() || !subject.warehouse || subject.reviewId) return;

  // Native direct release and explicit review share the same mandatory checks.
  // Import lazily because the evaluator reads native release preparation.
  const [{ evaluateOrderReview }, { resolveOrderReviewRules }] = await Promise.all([
    import("./order-review-evaluation.ts"),
    import("./order-review-rules.ts"),
  ]);
  const { policy } = await resolveOrderReviewRules(tx, scope, { kind: "orbit" });
  const assessment = await evaluateOrderReview(tx, scope, subject.orderId, policy);
  const blocking = assessment.reasons.find(({ code, level }) =>
    level === "hard" || (level === "waiting" && (subject.regularOnly || code !== "ORDER_REVIEW_STOCK_SHORT")) || (level === "review" && subject.regularOnly),
  );
  if (blocking) throw new DomainError(blocking.code, 409);
}

async function holdSubject(tx: DbTx, scope: Scope, kind: OrderReviewHoldKind, subjectId: string) {
  const where = { ...tenant(scope), id: subjectId };
  const subject = kind === "customer"
    ? await tx.salesCustomerProfile.findFirst({ where, select: { id: true } })
    : await tx.financeSaleOrder.findFirst({ where: { ...where, status: "draft" }, select: { id: true } });
  if (!subject) throw new DomainError("NOT_FOUND", 404);
}

async function findHold(tx: DbTx, scope: Scope, kind: OrderReviewHoldKind, id: string) {
  return tx.salesOrderReviewHold.findFirst({
    where: { ...tenant(scope), kind, subjectId: id },
    select: { active: true, reason: true, version: true },
  });
}

export async function readOrderReviewHold(
  tx: DbTx, scope: Scope, kind: OrderReviewHoldKind, id: string,
): Promise<OrderReviewHold> {
  await requireOrderReview(tx, scope);
  await holdSubject(tx, scope, kind, id);
  return await findHold(tx, scope, kind, id) ?? { active: false, reason: null, version: 0 };
}

export async function saveOrderReviewHold(
  tx: DbTx, scope: Scope, kind: OrderReviewHoldKind, id: string, input: OrderReviewHoldInput,
): Promise<OrderReviewHold> {
  await requireOrderReview(tx, scope, kind === "customer" ? SETTINGS : WRITE);
  await holdSubject(tx, scope, kind, id);
  const old = await findHold(tx, scope, kind, id);
  const version = old?.version ?? 0;
  if (old?.active === input.active && old.reason === input.reason &&
      [version, version - 1].includes(input.expectedVersion)) return old;
  if (version !== input.expectedVersion || version >= 2_147_483_647)
    throw new DomainError("SALES_ORDER_REVIEW_VERSION_CONFLICT", 409);
  const data = { active: input.active, reason: input.reason, version: version + 1 };
  await tx.salesOrderReviewHold.upsert({
    where: { projectId_kind_subjectId: { projectId: scope.projectId, kind, subjectId: id } },
    create: { ...tenant(scope), kind, subjectId: id, updatedBy: scope.userId, ...data },
    update: { ...data, updatedBy: scope.userId },
  });
  await audit(tx, scope, "sales.order_review.hold_changed", id, { kind, ...data });
  return data;
}
