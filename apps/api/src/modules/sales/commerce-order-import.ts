import { randomUUID } from "node:crypto";
import { scoped } from "../../../../../packages/db/src/index.ts";
import {
  commerceSalesOrderImportInput,
  commerceSalesOrderImportReceipt,
} from "../../../../../packages/schemas/src/sales-commerce-order-import.ts";
import { registeredCommerceSalesOrderImport } from "../../platform/modules/contributions.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { requireModule } from "./gate.ts";
import { WRITE } from "./permissions.ts";
import { saveAndReleaseOrderDraft } from "./release-order.ts";

/** Internal AP06 handoff, called after the source import transaction commits.
 * The composition root supplies the acting account and project separately
 * from the normalized order received from Commerce. */
export async function autoReleaseImportedCommerceOrder(
  actor: { workspaceId: string; projectId: string; userId: string },
  raw: unknown,
) {
  const workspaceId = actor.workspaceId.toLowerCase();
  const projectId = actor.projectId.toLowerCase();
  const input = commerceSalesOrderImportInput.parse(raw);
  return scoped(workspaceId, projectId, async (tx) => {
    const scope = await actorScope(workspaceId, projectId, actor.userId);
    if (!scope) throw new DomainError("NOT_FOUND", 404);
    const sales = moduleScope(scope, "sales");
    authorize(sales, WRITE);
    await requireModule(tx, sales);
    const grant = await registeredCommerceSalesOrderImport()?.(tx, sales, input);
    if (!grant) throw new DomainError("COMMERCE_ORDER_SOURCE_UNAVAILABLE", 404);
    if (!grant.autoRelease)
      throw new DomainError("COMMERCE_ORDER_AUTO_RELEASE_DISABLED", 409);
    if (grant.inventoryAuthority !== "orbit")
      throw new DomainError("COMMERCE_ORDER_EXTERNAL_RESERVATION_UNSUPPORTED", 409);

    const { source } = input;
    const identityHash = hash([source.shopId, source.channelId, source.orderId]);
    const payloadHash = hash(input);
    const existing = await tx.financeSaleOrder.findFirst({
      where: {
        workspaceId,
        projectId,
        releaseSnapshot: {
          path: ["commerceImport", "identityHash"],
          equals: identityHash,
        },
      },
      select: { id: true, releaseSnapshot: true },
    });
    if (existing) {
      const snapshot = existing.releaseSnapshot as {
        commerceImport?: unknown;
      } | null;
      const receipt = commerceSalesOrderImportReceipt.safeParse(
        snapshot?.commerceImport,
      );
      if (!receipt.success || receipt.data.payloadHash !== payloadHash)
        throw new DomainError("COMMERCE_ORDER_IMPORT_CONFLICT", 409);
      return { orderId: existing.id, status: "released" as const };
    }

    const project = await tx.project.findFirst({
      where: { id: projectId, workspaceId, kind: "project" },
      select: { paused: true },
    });
    if (!project) throw new DomainError("NOT_FOUND", 404);
    if (project.paused) throw new DomainError("PROJECT_PAUSED", 409);
    if (input.draft.lines.some((line) => !line.itemId && !line.articleId))
      throw new DomainError("COMMERCE_ORDER_LINE_UNMAPPED", 409);

    const { id } = await saveAndReleaseOrderDraft(
      tx,
      sales,
      {
        requestId: randomUUID(),
        draft: { ...input.draft, id: randomUUID() },
        destinationKind: input.destinationKind,
      },
      { source, identityHash, payloadHash },
    );
    await audit(tx, sales, "sales.order.commerce_import_released", id, {
      shopId: source.shopId,
      channelId: source.channelId,
      identityHash,
    });
    return { orderId: id, status: "released" as const };
  });
}
