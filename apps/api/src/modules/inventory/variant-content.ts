import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  canonicalizeContentDocument,
  deduplicateContentSearchTerms,
  patchVariantGroupContentInput,
  variantGroupContentView,
} from "../../../../../packages/schemas/src/inventory-content.ts";
import { z } from "zod";
import type { RouteContext } from "../../platform/http/routes.ts";
import { audit, DomainError } from "../../shared.ts";
import type { InventoryRouteContract } from "./directory.ts";
import { inModule } from "./http.ts";
import {
  contentLanguages,
  contentSearchKeys,
  requireContentLanguage,
  variantGroupContentRows,
} from "./localized-content.ts";
import { READ, WRITE } from "./permissions.ts";
import { requireInventoryAccess } from "./service.ts";

type TextScope = Pick<Scope, "workspaceId" | "projectId">;
const tenant = ({ workspaceId, projectId }: TextScope) => ({
  workspaceId,
  projectId,
});
async function requireGroup(tx: DbTx, scope: TextScope, id: string) {
  const row = await tx.inventoryVariantGroup.findFirst({
    where: { ...tenant(scope), id },
    select: { active: true },
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return row;
}

async function readGroupContent(tx: DbTx, scope: Scope, id: string) {
  await requireGroup(tx, scope, id);
  const config = await contentLanguages(tx, scope);
  return {
    contentLanguages: config,
    items: await variantGroupContentRows(tx, scope, id, config.languages),
  };
}

async function patchGroupContent(
  tx: DbTx,
  scope: Scope,
  id: string,
  input: z.infer<typeof patchVariantGroupContentInput>,
) {
  const group = await requireGroup(tx, scope, id);
  if (!group.active)
    throw new DomainError("INVENTORY_VARIANT_GROUP_ARCHIVED", 409);
  const config = await contentLanguages(tx, scope);
  requireContentLanguage(config, input.locale);
  const where = {
    projectId_groupId_locale: {
      projectId: scope.projectId,
      groupId: id,
      locale: input.locale,
    },
  };
  const existing = await tx.inventoryVariantGroupContent.findUnique({
    where,
    select: { version: true },
  });
  if ((existing?.version ?? 0) !== input.version)
    throw new DomainError("INVENTORY_VARIANT_CONTENT_VERSION_CONFLICT", 409);
  const { longDescription, keywords, ...plain } = input.fields;
  const terms =
    keywords == null ? keywords : deduplicateContentSearchTerms(keywords);
  const data = {
    ...plain,
    ...(terms !== undefined
      ? {
          keywords: terms ?? Prisma.DbNull,
          keywordTerms: terms
            ? [...new Set(terms.flatMap(contentSearchKeys))]
            : [],
        }
      : {}),
    ...(plain.name !== undefined
      ? { nameTerms: plain.name ? contentSearchKeys(plain.name) : [] }
      : {}),
    ...(longDescription !== undefined
      ? {
          longDescription:
            longDescription === null
              ? Prisma.DbNull
              : (canonicalizeContentDocument(
                  longDescription,
                ) as unknown as Prisma.InputJsonValue),
        }
      : {}),
  };
  await tx.inventoryVariantGroupContent.upsert({
    where,
    create: { ...tenant(scope), groupId: id, locale: input.locale, ...data },
    update: { ...data, version: { increment: 1 } },
  });
  await audit(tx, scope, "inventory.variant_group.content_updated", id, {
    locale: input.locale,
    fields: Object.keys(input.fields),
  });
  return readGroupContent(tx, scope, id);
}

export function registerVariantContentRoutes(
  { app, auth }: Pick<RouteContext, "app" | "auth">,
  base: string,
  contract: InventoryRouteContract,
) {
  const path = base + "/variant-groups/:id/content";
  app.get(path, contract(variantGroupContentView), (req) =>
    inModule(auth, req, READ, (tx, scope, { id }) =>
      readGroupContent(tx, scope, z.uuid().parse(id)),
    ),
  );
  app.patch(
    path,
    contract(variantGroupContentView, { body: patchVariantGroupContentInput }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, scope, { id }) => {
        await requireInventoryAccess(tx, scope, true);
        return patchGroupContent(
          tx,
          scope,
          z.uuid().parse(id),
          patchVariantGroupContentInput.parse(req.body),
        );
      }),
  );
}
