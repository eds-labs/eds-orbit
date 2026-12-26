import { randomUUID } from "node:crypto";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { json } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  orderReviewConditions,
  orderReviewRule,
  orderReviewScope,
  type OrderReviewConditions,
  type OrderReviewPolicy,
  type OrderReviewRule,
  type OrderReviewRuleInput,
  type OrderReviewRulesResolved,
  type OrderReviewScope,
  type OrderReviewSource,
} from "../../../../../packages/schemas/src/sales-order-review.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { resolvePaymentCondition } from "../finance/contract.ts";
import { requireOrderReview } from "./order-review-access.ts";
import { SETTINGS } from "./permissions.ts";

const tenant = ({ workspaceId, projectId }: Scope) => ({ workspaceId, projectId });
const defaults: OrderReviewPolicy = {
  mode: "review", stock: "full", partialDelivery: false, payments: [],
};
const fields = ["mode", "stock", "partialDelivery", "payments"] as const;

export function orderReviewScopeKey(scope: OrderReviewScope) {
  return scope.kind === "project" ? "project" : scope.kind + ":" + scope.key;
}

function sourceTiers(source: OrderReviewSource) {
  return [
    ["project"],
    ["source_type:" + source.kind],
    [
      ...(source.shopId ? ["shop:" + source.shopId] : []),
      ...(source.marketplaceId ? ["marketplace:" + source.marketplaceId] : []),
    ],
    source.sourceId ? ["source:" + source.sourceId] : [],
  ];
}

export function sourceForReviewRule(scope: OrderReviewScope): OrderReviewSource {
  switch (scope.kind) {
    case "project": return { kind: "orbit" };
    case "source_type": return { kind: scope.key };
    case "shop": return { kind: "shop", shopId: scope.key };
    case "marketplace": return { kind: "marketplace", marketplaceId: scope.key };
    case "source": return { kind: "import", sourceId: scope.key };
  }
}

export function normalizeReviewConditions(conditions: OrderReviewConditions): OrderReviewConditions {
  return {
    ...conditions,
    ...(conditions.payments && {
      payments: [...conditions.payments].sort((a, b) => a.methodId.localeCompare(b.methodId)),
    }),
  };
}

export async function resolveOrderReviewRules(
  tx: DbTx,
  scope: Scope,
  source: OrderReviewSource,
  simulation?: { scope: OrderReviewScope; conditions: OrderReviewConditions },
): Promise<OrderReviewRulesResolved> {
  const tiers = sourceTiers(source);
  const known = await tx.salesOrderReviewRule.findMany({
    where: { ...tenant(scope), state: { in: ["active", "paused"] }, scopeKey: { in: tiers.flat() } },
    select: { id: true, scopeKey: true, conditions: true, state: true },
  });
  const byKey = new Map<string, { id?: string; paused: boolean; conditions: OrderReviewConditions }>(
    known.map(({ id, scopeKey, conditions, state }) => [scopeKey, {
      id,
      paused: state === "paused",
      conditions: normalizeReviewConditions(orderReviewConditions.parse(conditions)),
    }]),
  );
  if (simulation) {
    const key = orderReviewScopeKey(simulation.scope);
    if (!tiers.flat().includes(key))
      throw new DomainError("SALES_ORDER_REVIEW_RULE_SOURCE_MISMATCH", 422);
    byKey.set(key, { paused: false, conditions: normalizeReviewConditions(simulation.conditions) });
  }

  const effective = { ...defaults };
  const conflicts = new Set<keyof OrderReviewConditions>();
  const revisions: string[] = [];
  let paused = false;
  for (const tier of tiers) {
    const rules = tier.flatMap((key) => {
      const row = byKey.get(key);
      if (row?.id) revisions.push(row.id);
      if (row?.paused) paused = true;
      return row ? [row.conditions] : [];
    });
    for (const field of fields) {
      const values = rules.flatMap((rule) => rule[field] === undefined ? [] : [rule[field]]);
      if (!values.length) continue;
      if (new Set(values.map((value) => hash(value))).size > 1) {
        conflicts.add(field);
      } else {
        conflicts.delete(field);
        Object.assign(effective, { [field]: values[0] });
      }
    }
  }
  if (conflicts.size || paused) effective.mode = "review";
  return { policy: effective, revisions, conflict: Boolean(conflicts.size) };
}

function ruleView(row: {
  id: string; version: number; scope: unknown; conditions: unknown; state: string;
}): OrderReviewRule {
  return orderReviewRule.parse({
    id: row.id, version: row.version, scope: row.scope, conditions: row.conditions, state: row.state,
  });
}

export async function readOrderReviewRules(tx: DbTx, scope: Scope) {
  await requireOrderReview(tx, scope, SETTINGS);
  const rows = await tx.salesOrderReviewRule.findMany({
    where: { ...tenant(scope), state: { in: ["draft", "active", "paused"] } },
    orderBy: [{ scopeKey: "asc" }, { version: "desc" }],
  });
  return { items: rows.map(ruleView) };
}

async function validatePayments(tx: DbTx, scope: Scope, conditions: OrderReviewConditions) {
  const on = new Date().toISOString().slice(0, 10);
  for (const { methodId } of conditions.payments ?? []) {
    try {
      await resolvePaymentCondition(tx, scope, { id: methodId, kind: "method", on });
    } catch (error) {
      if (!(error instanceof DomainError) || error.status >= 500) throw error;
      throw new DomainError("SALES_ORDER_REVIEW_PAYMENT_METHOD_UNAVAILABLE", 422);
    }
  }
}

export async function saveOrderReviewRule(tx: DbTx, scope: Scope, input: OrderReviewRuleInput) {
  await requireOrderReview(tx, scope, SETTINGS);
  const scopeKey = orderReviewScopeKey(input.scope);
  const where = { ...tenant(scope), scopeKey };
  const latest = await tx.salesOrderReviewRule.findFirst({ where, orderBy: { version: "desc" } });
  const conditions = normalizeReviewConditions(input.conditions);
  const version = latest?.version ?? 0;
  if (latest?.state === "draft" && [version, version - 1].includes(input.expectedVersion) &&
      hash(latest.conditions) === hash(conditions))
    return ruleView(latest);
  if (version !== input.expectedVersion || version >= 2_147_483_647)
    throw new DomainError("SALES_ORDER_REVIEW_VERSION_CONFLICT", 409);

  await validatePayments(tx, scope, conditions);
  await tx.salesOrderReviewRule.updateMany({ where: { ...where, state: "draft" }, data: { state: "superseded" } });
  const rule = await tx.salesOrderReviewRule.create({
    data: {
      ...where, id: randomUUID(), scope: json(input.scope), conditions: json(conditions),
      version: version + 1, state: "draft", createdBy: scope.userId,
    },
  });
  await audit(tx, scope, "sales.order_review.rule_drafted", rule.id, { scopeKey, version: rule.version });
  return ruleView(rule);
}

export async function changeOrderReviewRuleState(
  tx: DbTx, scope: Scope, id: string, version: number, target: "active" | "paused",
) {
  await requireOrderReview(tx, scope, SETTINGS);
  const row = await tx.salesOrderReviewRule.findFirst({ where: { ...tenant(scope), id } });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  if (row.version !== version) throw new DomainError("SALES_ORDER_REVIEW_VERSION_CONFLICT", 409);
  if (row.state === target) return ruleView(row);

  const where = { ...tenant(scope), scopeKey: row.scopeKey };
  if (target === "active") {
    if (row.state !== "draft" && row.state !== "paused")
      throw new DomainError("SALES_ORDER_REVIEW_VERSION_CONFLICT", 409);
    const latest = await tx.salesOrderReviewRule.findFirst({ where, orderBy: { version: "desc" } });
    if (latest?.id !== row.id)
      throw new DomainError("SALES_ORDER_REVIEW_VERSION_CONFLICT", 409);
    await validatePayments(tx, scope, orderReviewConditions.parse(row.conditions));
    await tx.salesOrderReviewRule.updateMany({
      where: { ...where, state: { in: ["active", "paused"] } },
      data: { state: "superseded" },
    });
  } else if (row.state !== "active") {
    throw new DomainError("SALES_ORDER_REVIEW_VERSION_CONFLICT", 409);
  }

  const changed = await tx.salesOrderReviewRule.update({ where: { id }, data: { state: target } });
  await audit(tx, scope, "sales.order_review.rule_" + target, id, {
    scope: orderReviewScope.parse(row.scope), version,
  });
  return ruleView(changed);
}
