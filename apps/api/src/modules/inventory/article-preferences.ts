import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  articleColumnPreference,
  articleSortPreference,
  type ArticleListPreference,
} from "./article-schemas.ts";

const listId = "inventory.articles";
const storedShape = z.object({
  columns: z.array(z.unknown()),
  sort: z.unknown().optional(),
});

/** Old layouts may contain unknown columns or sort fields after an upgrade. */
function readPreference(raw: unknown): ArticleListPreference | null {
  const saved = storedShape.safeParse(raw);
  if (!saved.success) return null;
  const columns = new Map<
    ArticleListPreference["columns"][number]["id"],
    ArticleListPreference["columns"][number]
  >();
  for (const column of saved.data.columns) {
    const parsed = articleColumnPreference.safeParse(column);
    if (parsed.success && !columns.has(parsed.data.id))
      columns.set(parsed.data.id, parsed.data);
  }
  const activeColumns = [...columns.values()];
  if (!activeColumns.some(({ visible }) => visible)) return null;
  const sort = articleSortPreference.safeParse(saved.data.sort);
  return {
    columns: activeColumns,
    sort: sort.success ? sort.data : { id: "sku", direction: "asc" },
  };
}

export async function getArticlePreference(
  tx: DbTx,
  { projectId, userId }: Scope,
) {
  const row = await tx.projectListPreference.findUnique({
    where: { projectId_userId_listId: { projectId, userId, listId } },
    select: { preferences: true },
  });
  return { preference: readPreference(row?.preferences) };
}

export async function setArticlePreference(
  tx: DbTx,
  { workspaceId, projectId, userId }: Scope,
  preference: ArticleListPreference | null,
) {
  const key = { projectId, userId, listId };
  if (preference === null) {
    await tx.projectListPreference.deleteMany({ where: key });
  } else {
    await tx.projectListPreference.upsert({
      where: { projectId_userId_listId: key },
      create: { ...key, workspaceId, preferences: preference },
      update: { preferences: preference },
    });
  }
  return { preference };
}
