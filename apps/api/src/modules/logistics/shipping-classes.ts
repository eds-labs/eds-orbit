import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  createShippingClassInput,
  patchShippingClassInput,
  shippingClassList,
  shippingClassView,
} from "../../../../../packages/schemas/src/logistics-shipping-classes.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError } from "../../shared.ts";
import { requireModule } from "./gate.ts";
import { inModule } from "./http.ts";
import { READ, SETTINGS } from "./permissions.ts";

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const routeId = z.uuid();
const fields = {
  id: true,
  code: true,
  name: true,
  kind: true,
  active: true,
  version: true,
} as const;

/** Shipment operators are authenticated by the native Logistics command. */
export async function readShippingClassesForShipment(
  tx: DbTx,
  scope: Scope,
  classIds: readonly string[],
) {
  if (!classIds.length)
    return new Map<string, z.output<typeof shippingClassView>>();
  const rows = await tx.logisticsShippingClass.findMany({
    where: { ...tenant(scope), id: { in: [...classIds] } },
    select: fields,
  });
  return new Map(rows.map((row) => [row.id, shippingClassView.parse(row)]));
}

export async function requireActiveShippingClass(
  tx: DbTx,
  scope: Scope,
  classId: string,
) {
  const logisticsScope = moduleScope(scope, "logistics");
  authorize(logisticsScope, READ);
  await requireModule(tx, logisticsScope);
  const row = await tx.logisticsShippingClass.findFirst({
    where: { ...tenant(logisticsScope), id: classId, active: true },
    select: { id: true },
  });
  if (!row) throw new DomainError("SHIPPING_CLASS_UNAVAILABLE", 409);
}

function options(view: z.ZodType, body?: z.ZodType) {
  function contract(value: z.ZodType, io: "input" | "output") {
    const { $schema: _draft, ...schema } = z.toJSONSchema(value, {
      target: "draft-7",
      io,
    });
    return schema;
  }
  return {
    config: { openApiResponse: "declared" as const },
    schema: {
      ...(body && { body: contract(body, "input") }),
      response: { 200: contract(view, "output") },
    },
    validatorCompiler: () => (value: unknown) => ({ value }),
  };
}

export const shippingClassRoutes: RoutesContribution = ({ app, auth }) => {
  const path = "/api/projects/:projectId/finance/shipping/classes";
  app.get(path, options(shippingClassList), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inModule(auth, req, READ, async (tx, scope) => ({
      items: await tx.logisticsShippingClass.findMany({
        where: tenant(scope),
        select: fields,
        orderBy: { code: "asc" },
      }),
    }));
  });
  app.post(path, options(shippingClassView, createShippingClassInput), (req) =>
    inModule(auth, req, SETTINGS, async (tx, scope) => {
      const input = createShippingClassInput.parse(req.body);
      const { count } = await tx.logisticsShippingClass.createMany({
        data: { ...ids(scope), ...input },
        skipDuplicates: true,
      });
      const row = await tx.logisticsShippingClass.findFirstOrThrow({
        where: { ...tenant(scope), code: input.code },
        select: fields,
      });
      if (count === 0) {
        if (
          row.version === 1 &&
          row.name === input.name &&
          row.kind === input.kind
        )
          return row;
        throw new DomainError("SHIPPING_CLASS_CODE_CONFLICT", 409);
      }
      await audit(tx, scope, "logistics.shipping-class.created", row.id, row);
      return row;
    }),
  );
  app.patch(
    path + "/:id",
    options(shippingClassView, patchShippingClassInput),
    (req) =>
      inModule(auth, req, SETTINGS, async (tx, scope, params) => {
        const id = routeId.parse(params.id);
        const { version, ...changes } = patchShippingClassInput.parse(req.body);
        const old = await tx.logisticsShippingClass.findFirst({
          where: { ...tenant(scope), id },
          select: fields,
        });
        if (!old) throw new DomainError("NOT_FOUND", 404);
        if (old.version !== version)
          throw new DomainError("SHIPPING_CLASS_VERSION_CONFLICT", 409);
        const { count } = await tx.logisticsShippingClass.updateMany({
          where: { ...tenant(scope), id, version },
          data: { ...changes, version: { increment: 1 } },
        });
        if (count === 0)
          throw new DomainError("SHIPPING_CLASS_VERSION_CONFLICT", 409);
        const row = await tx.logisticsShippingClass.findUniqueOrThrow({
          where: { id },
          select: fields,
        });
        await audit(tx, scope, "logistics.shipping-class.updated", id, {
          before: old,
          after: row,
        });
        return row;
      }),
  );
};
