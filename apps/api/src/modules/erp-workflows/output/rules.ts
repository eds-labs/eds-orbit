import { z } from "zod";
import type { DbTx } from "../../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";
import {
  outputRuleInput,
  type OutputRuleInput,
} from "../../../../../../packages/schemas/src/erp-document-output.ts";
import { salesShippingMethod } from "../../../../../../packages/schemas/src/sales-delivery-details.ts";
import {
  audit,
  create,
  DomainError,
  entity,
  list,
  update,
} from "../../../platform/shared.ts";
import { actorScope } from "../../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../../platform/tenancy/module-roles.ts";
import { authorize } from "../../../platform/tenancy/permissions.ts";
import { assertFinanceWorkflowConfirmation } from "../../finance/contract.ts";
import { readOrderSource } from "../../sales/operations-context.ts";
import { WRITE } from "../../sales/permissions.ts";
import { tenant } from "../action-contract.ts";
import { requireDocumentOutput } from "./access.ts";

import { ERP_OUTPUT_RULE_KIND as rules } from "./kinds.ts";
const ruleData = z.object({
  rule: outputRuleInput,
  approvedBy: z.string().optional(),
  active: z.boolean(),
});

export async function listOutputRules(tx: DbTx, scope: Scope) {
  return (await list(tx, scope, rules)).map(({ id, version, data }) => {
    const { rule, active } = ruleData.parse(data);
    return { id, revision: version, active, rule };
  });
}

export async function createOutputRule(
  tx: DbTx,
  scope: Scope,
  rule: OutputRuleInput,
) {
  await assertFinanceWorkflowConfirmation(tx, scope);
  if (
    rule.action === "issue_invoice" &&
    !(await tx.financeIssuerRelease.findFirst({
      where: { ...tenant(scope), id: rule.issuerReleaseId },
      select: { id: true },
    }))
  )
    throw new DomainError("ERP_WORKFLOW_FINANCE_ISSUER_REQUIRED", 409);
  const created = await create(tx, scope, rules, { rule, active: false });
  await audit(tx, scope, "erp.output_rule.created", created.id, {
    action: rule.action,
  });
  return { id: created.id, revision: created.version, active: false, rule };
}

export async function setOutputRuleState(
  tx: DbTx,
  scope: Scope,
  id: string,
  expectedRevision: number,
  active: boolean,
) {
  await assertFinanceWorkflowConfirmation(tx, scope);
  const row = await entity(tx, scope, rules, id);
  if (row.version !== expectedRevision)
    throw new DomainError("VERSION_CONFLICT", 409);
  const { rule } = ruleData.parse(row.data);
  const saved = await update(tx, scope, row, {
    rule,
    active,
    ...(active && { approvedBy: scope.userId }),
  });
  await audit(
    tx,
    scope,
    active ? "erp.output_rule.activated" : "erp.output_rule.paused",
    id,
    {
      action: rule.action,
      revision: saved.version,
    },
  );
  return { id, revision: saved.version, active, rule };
}

export async function validateOutputRuleReference(
  tx: DbTx,
  scope: Scope,
  id: string,
  action: string,
) {
  const row = await entity(tx, scope, rules, id);
  const data = ruleData.parse(row.data);
  if (data.rule.action !== action)
    throw new DomainError("ERP_OUTPUT_RULE_ACTION_MISMATCH", 409);
  return { ...data, id, revision: row.version };
}

export async function approvedOutputRule(
  tx: DbTx,
  scope: Scope,
  id: string,
  action: string,
  binding: { deliveryId?: string; orderId?: string },
) {
  requireDocumentOutput();
  const data = await validateOutputRuleReference(tx, scope, id, action);
  if (!data.active || !data.approvedBy)
    throw new DomainError("ERP_OUTPUT_RULE_INACTIVE", 409);
  if (data.rule.shippingMethodId) {
    let shippingMethodId;
    if (binding.deliveryId) {
      const row = await tx.financeDelivery.findFirst({
        where: { ...tenant(scope), id: binding.deliveryId },
        select: { shippingMethod: true },
      });
      shippingMethodId = salesShippingMethod.safeParse(row?.shippingMethod).data
        ?.id;
    } else if (binding.orderId) {
      const order = await readOrderSource(tx, scope, binding.orderId);
      shippingMethodId = order.deliveryDetails?.shippingMethod?.id;
    }
    if (shippingMethodId !== data.rule.shippingMethodId)
      throw new DomainError("ERP_OUTPUT_RULE_SCOPE_MISMATCH", 409);
  }
  const actor = await actorScope(
    scope.workspaceId,
    scope.projectId,
    data.approvedBy,
  );
  if (!actor)
    throw new DomainError("ERP_WORKFLOW_FINANCE_APPROVER_UNAVAILABLE", 403);
  await assertFinanceWorkflowConfirmation(tx, actor);
  const sales = moduleScope(actor, "sales");
  authorize(sales, WRITE);
  return { ...data, actor: sales };
}
