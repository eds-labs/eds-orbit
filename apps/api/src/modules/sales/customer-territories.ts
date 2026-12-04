import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesTerritory,
  salesTerritoryCreate,
  salesTerritoryList,
  salesTerritoryQuery,
  salesTerritoryUpdate,
} from "../../../../../packages/schemas/src/sales-territory.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { audit, DomainError } from "../../shared.ts";
import { inModule } from "./http.ts";
import { READ, SETTINGS } from "./permissions.ts";

const scoped = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const fields = {
  id: true,
  code: true,
  name: true,
  active: true,
  version: true,
} as const;

export async function assertActiveTerritory(
  tx: DbTx,
  scope: Scope,
  id?: string | null,
) {
  if (
    id &&
    !(await tx.salesTerritory.findFirst({
      where: { ...scoped(scope), id, active: true },
      select: { id: true },
    }))
  )
    throw new DomainError("SALES_TERRITORY_UNAVAILABLE", 422);
}

function declared(schema: z.ZodType, io: "input" | "output" = "output") {
  return z.toJSONSchema(schema, {
    target: "draft-7",
    io,
    unrepresentable: "any",
  });
}

export const customerTerritoryRoutes: RoutesContribution = ({ app, auth }) => {
  const path = "/api/projects/:projectId/sales/customer-territories";
  const config = { openApiResponse: "declared" } as const;
  const validatorCompiler = () => (value: unknown) => ({ value });
  app.get(
    path,
    {
      config,
      validatorCompiler,
      schema: {
        querystring: declared(salesTerritoryQuery, "input"),
        response: { 200: declared(salesTerritoryList) },
      },
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, READ, async (tx, scope) => {
        const { q, active, afterName, afterId } = salesTerritoryQuery.parse(
          req.query,
        );
        const rows = await tx.salesTerritory.findMany({
          where: {
            ...scoped(scope),
            ...(active && { active: active === "true" }),
            ...(q && {
              AND: [
                {
                  OR: [
                    { name: { contains: q, mode: "insensitive" } },
                    { code: { contains: q.toUpperCase() } },
                  ],
                },
              ],
            }),
            ...(afterName &&
              afterId && {
                OR: [
                  { name: { gt: afterName } },
                  { name: afterName, id: { gt: afterId } },
                ],
              }),
          },
          orderBy: [{ name: "asc" }, { id: "asc" }],
          take: 51,
          select: fields,
        });
        const items = rows.slice(0, 50);
        const last = items.at(-1);
        return {
          items,
          next:
            rows.length > 50 && last ? { name: last.name, id: last.id } : null,
        };
      });
    },
  );
  app.post(
    path,
    {
      config,
      validatorCompiler,
      schema: {
        body: declared(salesTerritoryCreate, "input"),
        response: { 200: declared(salesTerritory) },
      },
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, SETTINGS, async (tx, scope) => {
        const data = salesTerritoryCreate.parse(req.body);
        if (
          await tx.salesTerritory.findFirst({
            where: { ...scoped(scope), code: data.code },
            select: { id: true },
          })
        ) {
          throw new DomainError("SALES_TERRITORY_CODE_CONFLICT", 409);
        }
        const row = await tx.salesTerritory.create({
          data: { ...ids(scope), ...data },
          select: fields,
        });
        await audit(tx, scope, "sales.territory.created", row.id, {});
        return row;
      });
    },
  );
  app.patch(
    path + "/:id",
    {
      config,
      validatorCompiler,
      schema: {
        body: declared(salesTerritoryUpdate, "input"),
        response: { 200: declared(salesTerritory) },
      },
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, SETTINGS, async (tx, scope, params) => {
        const where = { ...scoped(scope), id: z.uuid().parse(params.id) };
        const { version, ...data } = salesTerritoryUpdate.parse(req.body);
        const current = await tx.salesTerritory.findFirst({
          where,
          select: fields,
        });
        if (!current) throw new DomainError("NOT_FOUND", 404);
        if (version !== current.version)
          throw new DomainError("VERSION_CONFLICT", 409);
        if (data.name === current.name && data.active === current.active)
          return current;
        const updated = await tx.salesTerritory.updateMany({
          where: { ...where, version },
          data: { ...data, version: { increment: 1 } },
        });
        if (updated.count !== 1) throw new DomainError("VERSION_CONFLICT", 409);
        await audit(tx, scope, "sales.territory.updated", current.id, {
          fields: Object.keys(data),
        });
        return tx.salesTerritory.findFirstOrThrow({ where, select: fields });
      });
    },
  );
};
