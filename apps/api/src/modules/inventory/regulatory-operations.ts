import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  ids,
  json,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  productOperationInput,
  type ProductOperationAssessment,
  type ProductOperationInput,
} from "../../../../../packages/schemas/src/inventory-regulatory.ts";
import { DomainError } from "../../shared.ts";
import { evaluateRestrictions } from "./regulatory-rules.ts";
import { assessDispatchTransport } from "./regulatory-technical.ts";

export async function assessProductOperation(
  tx: DbTx,
  scope: Scope,
  input: ProductOperationInput,
): Promise<ProductOperationAssessment> {
  const operation = productOperationInput.parse(input);
  const now = new Date();
  const articleIds = [
    ...new Set(operation.items.map(({ articleId }) => articleId)),
  ];
  const scopedArticles = articleIds.length
    ? await tx.inventoryArticle.findMany({
        where: {
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
          id: { in: articleIds },
        },
        select: { id: true },
      })
    : [];
  const existing = new Set(scopedArticles.map(({ id }) => id));
  const unknown = articleIds.filter((id) => !existing.has(id));
  const policy = await evaluateRestrictions(
    tx,
    scope,
    articleIds,
    operation.action,
    operation.destinationCountry,
    now,
  );
  const transport = ["dispatch", "label", "return_transport"].includes(
    operation.action,
  )
    ? await assessDispatchTransport(tx, scope, { ...operation, at: now })
    : { issues: [], revisions: [] };
  const issues = [
    ...policy.issues,
    ...transport.issues,
    ...unknown.map((articleId) => ({
      code: "PRODUCT_ARTICLE_UNRESOLVED",
      articleId,
    })),
  ];
  return {
    ...operation,
    evaluatedAt: now.toISOString(),
    configured: Boolean(policy.revisions.length || transport.revisions.length),
    decision: policy.blocked
      ? "blocked"
      : issues.length
        ? "incomplete"
        : "allowed",
    issues,
    revisions: [...policy.revisions, ...transport.revisions],
  };
}

export function requireProductOperationAllowed(
  assessment: ProductOperationAssessment,
) {
  const { action, decision, evaluatedAt, issues } = assessment;
  if (decision !== "allowed") {
    const error = new DomainError(
      decision === "blocked"
        ? "PRODUCT_OPERATION_BLOCKED"
        : "PRODUCT_OPERATION_INCOMPLETE",
      409,
    );
    throw Object.assign(error, {
      detail: { assessment: { action, decision, evaluatedAt, issues } },
    });
  }
}

/** The owning workflow calls this inside its existing project-locked transaction,
 * after resolving the actual document, components and destination. */
export async function assertProductOperation(
  tx: DbTx,
  scope: Scope,
  input: ProductOperationInput,
) {
  const assessment = await assessProductOperation(tx, scope, input);
  requireProductOperationAllowed(assessment);
  const { action, evaluatedAt, reference } = assessment;
  if (assessment.items.length) {
    await tx.inventoryProductOperationCheck.create({
      data: {
        ...ids(scope),
        referenceId: reference.id,
        referenceKind: reference.kind,
        action,
        evaluatedAt: new Date(evaluatedAt),
        assessment: json(assessment),
        recordedBy: scope.userId,
      },
    });
  }
  return assessment;
}
