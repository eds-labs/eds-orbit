import { z } from "zod";
import type { RouteShorthandOptions } from "fastify";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { RouteContext } from "../../platform/http/routes.ts";
import { inModule } from "./http.ts";
import { READ } from "./permissions.ts";
import {
  directoryPreferenceSchema,
  readListPreference,
  writeListPreference,
} from "../../platform/modules/record-list-preference.ts";
export { directoryPreferenceSchema };

export type InventoryRouteContract = (
  response: z.ZodType,
  input?: { body: z.ZodType } | { querystring: z.ZodType },
) => RouteShorthandOptions;

export const directoryText = (limit: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(limit)
    .refine((value) => !value.includes("\0"));

export function directoryPageSchema<Row extends z.ZodType>(row: Row) {
  return z.strictObject({
    items: z.array(row),
    total: z.int().nonnegative(),
    page: z.int().positive(),
    pageSize: z.int().positive(),
  });
}

export async function listDirectoryPage<Row>(
  tx: DbTx,
  rows: Prisma.Sql,
  sort: Prisma.Sql,
  {
    page,
    pageSize,
    direction,
  }: { page: number; pageSize: number; direction: "asc" | "desc" },
) {
  const order = Prisma.sql`${sort} ${direction === "desc" ? Prisma.sql`DESC` : Prisma.sql`ASC`} NULLS LAST, id ASC`;
  const [result] = await tx.$queryRaw<{ items: Row[]; total: number }[]>`
    WITH matching AS (${rows}),
      paged AS (SELECT * FROM matching ORDER BY ${order} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize})
    SELECT coalesce((SELECT jsonb_agg(to_jsonb(paged) ORDER BY ${order}) FROM paged), '[]'::jsonb) AS items,
      (SELECT count(*)::int FROM matching) AS total
  `;
  return { ...result!, page, pageSize };
}

export function registerDirectoryPreference(
  { app, auth }: Pick<RouteContext, "app" | "auth">,
  path: string,
  listId: string,
  schema: ReturnType<typeof directoryPreferenceSchema>,
  contract: InventoryRouteContract,
) {
  app.get(path, contract(schema), (req) =>
    inModule(
      auth,
      req,
      READ,
      (tx, scope) => readListPreference(tx, scope, listId, schema),
      { personal: true },
    ),
  );
  app.put(path, contract(schema, { body: schema }), (req) =>
    inModule(
      auth,
      req,
      READ,
      (tx, scope) => writeListPreference(tx, scope, listId, schema, req.body),
      { personal: true },
    ),
  );
}
