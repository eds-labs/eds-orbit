import {
  articleLogistics,
  articleLogisticsId,
  articleLogisticsInput,
  variantGroupLogistics,
  variantGroupLogisticsInput,
} from "../../../../../packages/schemas/src/inventory-article-logistics.ts";
import type { RouteContext } from "../../platform/http/routes.ts";
import type { InventoryRouteContract } from "./directory.ts";
import { inModule } from "./http.ts";
import { READ, WRITE } from "./permissions.ts";
import {
  readArticleLogistics,
  readGroupLogistics,
  updateArticleLogistics,
  updateGroupLogistics,
} from "./article-logistics.ts";

export function registerArticleLogisticsRoutes(
  { app, auth }: Pick<RouteContext, "app" | "auth">,
  base: string,
  contract: InventoryRouteContract,
) {
  const article = `${base}/articles/:id/logistics`;
  const group = `${base}/variant-groups/:id/logistics`;
  app.get(article, contract(articleLogistics), (req) =>
    inModule(auth, req, READ, (tx, scope, { id }) =>
      readArticleLogistics(tx, scope, articleLogisticsId.parse(id)),
    ),
  );
  app.patch(
    article,
    contract(articleLogistics, { body: articleLogisticsInput }),
    (req) =>
      inModule(auth, req, WRITE, (tx, scope, { id }) =>
        updateArticleLogistics(
          tx,
          scope,
          articleLogisticsId.parse(id),
          articleLogisticsInput.parse(req.body),
        ),
      ),
  );
  app.get(group, contract(variantGroupLogistics), (req) =>
    inModule(auth, req, READ, (tx, scope, { id }) =>
      readGroupLogistics(tx, scope, articleLogisticsId.parse(id)),
    ),
  );
  app.patch(
    group,
    contract(variantGroupLogistics, { body: variantGroupLogisticsInput }),
    (req) =>
      inModule(auth, req, WRITE, (tx, scope, { id }) =>
        updateGroupLogistics(
          tx,
          scope,
          articleLogisticsId.parse(id),
          variantGroupLogisticsInput.parse(req.body),
        ),
      ),
  );
}
