import type { RouteContext } from "../../platform/http/routes.ts";
import {
  articleTagPage,
  articleTagPreference,
  articleTagQuery,
  articleTagView,
  classificationInputId,
  createArticleTagInput,
  createItemGroupInput,
  itemGroupPage,
  itemGroupPreference,
  itemGroupQuery,
  itemGroupView,
  patchArticleTagInput,
  patchItemGroupInput,
} from "./classification-schemas.ts";
import * as classification from "./classification.ts";
import {
  registerDirectoryPreference,
  type InventoryRouteContract,
} from "./directory.ts";
import { inModule } from "./http.ts";
import { READ, WRITE } from "./permissions.ts";
import { requireInventoryAccess } from "./service.ts";

export function registerClassificationRoutes(
  { app, auth }: Pick<RouteContext, "app" | "auth">,
  base: string,
  contract: InventoryRouteContract,
) {
  const itemGroupBase = `${base}/item-groups`;
  const articleTagBase = `${base}/article-tags`;
  app.get(
    itemGroupBase,
    contract(itemGroupPage, { querystring: itemGroupQuery }),
    (req) =>
      inModule(auth, req, READ, (tx, scope) =>
        classification.listItemGroups(
          tx,
          scope,
          itemGroupQuery.parse(req.query),
        ),
      ),
  );
  app.get(`${itemGroupBase}/:id`, contract(itemGroupView), (req) =>
    inModule(auth, req, READ, (tx, scope, params) =>
      classification.itemGroupDetails(
        tx,
        scope,
        classificationInputId.parse(params.id),
      ),
    ),
  );
  app.post(
    itemGroupBase,
    contract(itemGroupView, { body: createItemGroupInput }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, scope) => {
        await requireInventoryAccess(tx, scope, true);
        return classification.addItemGroup(
          tx,
          scope,
          createItemGroupInput.parse(req.body),
        );
      }),
  );
  app.patch(
    `${itemGroupBase}/:id`,
    contract(itemGroupView, { body: patchItemGroupInput }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, scope, params) => {
        await requireInventoryAccess(tx, scope, true);
        return classification.updateItemGroup(
          tx,
          scope,
          classificationInputId.parse(params.id),
          patchItemGroupInput.parse(req.body),
        );
      }),
  );
  app.get(
    articleTagBase,
    contract(articleTagPage, { querystring: articleTagQuery }),
    (req) =>
      inModule(auth, req, READ, (tx, scope) =>
        classification.listArticleTags(
          tx,
          scope,
          articleTagQuery.parse(req.query),
        ),
      ),
  );
  app.get(`${articleTagBase}/:id`, contract(articleTagView), (req) =>
    inModule(auth, req, READ, (tx, scope, params) =>
      classification.articleTagDetails(
        tx,
        scope,
        classificationInputId.parse(params.id),
      ),
    ),
  );
  app.post(
    articleTagBase,
    contract(articleTagView, { body: createArticleTagInput }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, scope) => {
        await requireInventoryAccess(tx, scope, true);
        return classification.addArticleTag(
          tx,
          scope,
          createArticleTagInput.parse(req.body),
        );
      }),
  );
  app.patch(
    `${articleTagBase}/:id`,
    contract(articleTagView, { body: patchArticleTagInput }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, scope, params) => {
        await requireInventoryAccess(tx, scope, true);
        return classification.updateArticleTag(
          tx,
          scope,
          classificationInputId.parse(params.id),
          patchArticleTagInput.parse(req.body),
        );
      }),
  );
  registerDirectoryPreference(
    { app, auth },
    `${base}/item-group-list-preference`,
    "inventory.item-groups",
    itemGroupPreference,
    contract,
  );
  registerDirectoryPreference(
    { app, auth },
    `${base}/article-tag-list-preference`,
    "inventory.article-tags",
    articleTagPreference,
    contract,
  );
}
