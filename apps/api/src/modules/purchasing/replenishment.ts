import type { FastifyRequest, RouteShorthandOptions } from "fastify";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { PermissionDef } from "../../../../../packages/module-contracts/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { createOrderDraft } from "../../../../../packages/schemas/src/purchasing-order-drafts.ts";
import {
  planningProcurementInput, planningProcurementOptions, planningProcurementResult,
  type PlanningProcurementInput,
} from "../../../../../packages/schemas/src/purchasing-replenishment.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import type { RouteContext } from "../../platform/http/routes.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  adoptReplenishmentToDraft,
  articleProjectDay,
  readAcceptedReplenishmentDraft,
  readOpenReplenishmentForPurchasing,
} from "../inventory/contract.ts";
import { saveOrderDraft } from "./order-drafts.ts";
import { requirePurchaseOrderActor } from "./orders.ts";
import { PRICE_READ, PRICE_WRITE } from "./permissions.ts";
import { resolveSalesProcurementOptions } from "./sales-procurement.ts";

const action = "purchasing.replenishment.adopted";

async function optionsFor(
  tx: DbTx, scope: Scope, proposalId: string, priceOn: string,
) {
  const proposal = await readOpenReplenishmentForPurchasing(tx, scope, proposalId);
  const options = await resolveSalesProcurementOptions(tx, scope, {
    articleId: proposal.articleId,
    baseUnitCode: proposal.unitCode,
    baseQuantity: proposal.quantity,
    priceOn,
  });
  return { proposal, options, priceOn };
}

async function listOptions(tx: DbTx, scope: Scope, proposalId: string) {
  await requirePurchaseOrderActor(tx, scope, PRICE_WRITE);
  const { priceOn, options } = await optionsFor(
    tx, scope, proposalId, await articleProjectDay(tx, scope),
  );
  return { priceOn, options };
}

/** A confirmed proposal creates a native draft. Issuance remains a distinct owner command. */
async function adopt(tx: DbTx, scope: Scope, proposalId: string, input: PlanningProcurementInput) {
  const actor = await requirePurchaseOrderActor(tx, scope, PRICE_WRITE);
  authorize(actor, PRICE_READ);
  const where = { workspaceId: actor.workspaceId, projectId: actor.projectId };
  const requestHash = hash({ proposalId, actorId: actor.userId, input });
  const retained = await readAcceptedReplenishmentDraft(tx, actor, proposalId);
  if (retained) {
    const evidence = await tx.auditEvent.findFirst({
      where: { ...where, action, resourceId: proposalId, actorId: actor.userId },
      select: { metadata: true },
    });
    const trace = z.object({ requestHash: z.string(), draftId: z.uuid() }).safeParse(evidence?.metadata);
    if (!trace.success || trace.data.requestHash !== requestHash || trace.data.draftId !== retained)
      throw new DomainError("RETRY_CONFLICT", 409);
    return { draftId: retained };
  }
  if (await tx.purchasingOrderDraft.findFirst({
    where: { ...where, requestId: input.requestId }, select: { id: true },
  })) throw new DomainError("RETRY_CONFLICT", 409);
  if (input.priceOn !== await articleProjectDay(tx, actor))
    throw new DomainError("PURCHASING_PLANNING_SOURCE_STALE", 409);
  const { proposal, options } = await optionsFor(tx, actor, proposalId, input.priceOn);
  const selected = options.find(({ sourceId, sourceVersion, priceId }) =>
    sourceId === input.sourceId && sourceVersion === input.sourceVersion && priceId === input.priceId,
  );
  if (!selected) throw new DomainError("PURCHASING_PLANNING_SOURCE_STALE", 409);
  const draft = await saveOrderDraft(tx, actor, createOrderDraft.parse({
    requestId: input.requestId,
    supplierId: selected.supplierId,
    planningWarehouseId: proposal.warehouseId,
    priceOn: input.priceOn,
    currency: selected.currency,
    lines: [{
      sourceId: selected.sourceId,
      expectedSourceVersion: selected.sourceVersion,
      expectedPriceId: selected.priceId,
      unitCode: selected.unitCode,
      quantity: selected.quantity,
    }],
  }));
  await adoptReplenishmentToDraft(tx, actor, proposalId, draft.id);
  await audit(tx, actor, action, proposalId, { draftId: draft.id, requestHash });
  return { draftId: draft.id };
}

function route(response: z.ZodType, body?: z.ZodType): RouteShorthandOptions {
  function contract(value: z.ZodType, io: "input" | "output") {
    const { $schema, ...schema } = z.toJSONSchema(value, { target: "draft-7", io });
    return schema;
  }
  return {
    config: { openApiResponse: "declared" },
    schema: {
      ...(body && { body: contract(body, "input") }),
      response: { 200: contract(response, "output") },
    },
    validatorCompiler: () => (value) => ({ value }),
  };
}

export function purchasingReplenishmentRoutes(
  { app }: Pick<RouteContext, "app">,
  inPurchasing: <T>(
    req: FastifyRequest, permission: PermissionDef, task: (tx: DbTx, scope: Scope) => Promise<T>,
  ) => Promise<T>,
) {
  const base = "/api/projects/:projectId/purchasing/replenishment/:id";
  const id = (req: FastifyRequest) => z.uuid().toLowerCase().parse((req.params as { id: string }).id);
  app.get(`${base}/options`, route(planningProcurementOptions), (req) =>
    inPurchasing(req, PRICE_WRITE, (tx, scope) => listOptions(tx, scope, id(req))),
  );
  app.post(`${base}/adopt`, route(planningProcurementResult, planningProcurementInput), (req) =>
    inPurchasing(req, PRICE_WRITE, (tx, scope) =>
      adopt(tx, scope, id(req), planningProcurementInput.parse(req.body)),
    ),
  );
}
