import { z } from "zod";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";

const direction = z.enum(["asc", "desc"]);

export function directoryPreferenceSchema(sort: z.ZodEnum) {
  return z.strictObject({
    preference: z
      .strictObject({
        columns: z
          .array(
            z.strictObject({
              id: sort,
              visible: z.boolean(),
              width: z.int().min(80).max(600),
            }),
          )
          .max(sort.options.length)
          .refine(
            (columns) =>
              columns.some((column) => column.visible) &&
              new Set(columns.map((column) => column.id)).size ===
                columns.length,
          ),
        sort: z.strictObject({ id: sort, direction }),
      })
      .nullable(),
  });
}

type PreferenceSchema = ReturnType<typeof directoryPreferenceSchema>;

export async function readListPreference(
  tx: DbTx,
  scope: Scope,
  listId: string,
  schema: PreferenceSchema,
) {
  const { projectId, userId } = scope;
  const row = await tx.projectListPreference.findUnique({
    where: { projectId_userId_listId: { projectId, userId, listId } },
    select: { preferences: true },
  });
  const result = schema.safeParse({ preference: row?.preferences });
  return result.success ? result.data : { preference: null };
}

export async function writeListPreference(
  tx: DbTx,
  scope: Scope,
  listId: string,
  schema: PreferenceSchema,
  raw: unknown,
) {
  const { workspaceId, projectId, userId } = scope;
  const { preference } = schema.parse(raw);
  const key = { projectId, userId, listId };
  if (preference === null)
    await tx.projectListPreference.deleteMany({ where: key });
  else
    await tx.projectListPreference.upsert({
      where: { projectId_userId_listId: key },
      create: { ...key, workspaceId, preferences: preference },
      update: { preferences: preference },
    });
  return { preference };
}
