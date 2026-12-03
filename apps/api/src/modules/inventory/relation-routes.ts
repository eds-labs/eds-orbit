import { z } from "zod";
import {
  relationEdit,
  relationQuery,
  relationTargetPage,
  relationView,
} from "../../../../../packages/schemas/src/inventory-relations.ts";
import { type RouteContext } from "../../platform/http/routes.ts";
import { type InventoryRouteContract } from "./directory.ts";
import { inModule } from "./http.ts";
import { READ, WRITE } from "./permissions.ts";
import {
  readRelations,
  writeRelations,
  type RelationSource,
} from "./relations.ts";
import { searchRelationTargets } from "./relation-projection.ts";

export function registerRelationRoutes(
  { app, auth }: Pick<RouteContext, "app" | "auth">,
  base: string,
  contract: InventoryRouteContract,
) {
  app.get(
    `${base}/relation-targets`,
    contract(relationTargetPage, { querystring: relationQuery }),
    (req) =>
      inModule(auth, req, READ, (tx, scope) =>
        searchRelationTargets(tx, scope, relationQuery.parse(req.query)),
      ),
  );
  const id = (value: string | undefined) => z.uuid().parse(value).toLowerCase();
  for (const { path, type } of [
    { path: "articles", type: "article" },
    { path: "variant-groups", type: "group" },
  ] as const) {
    const url = `${base}/${path}/:id/relations`;
    const source = (params: { id?: string }): RelationSource => ({
      id: id(params.id),
      type,
    });
    app.get(
      url,
      contract(relationView, { querystring: relationQuery }),
      (req) =>
        inModule(auth, req, READ, (tx, scope, params) =>
          readRelations(
            tx,
            scope,
            source(params),
            relationQuery.parse(req.query),
          ),
        ),
    );
    app.put(url, contract(relationView, { body: relationEdit }), (req) =>
      inModule(auth, req, WRITE, (tx, scope, params) =>
        writeRelations(tx, scope, source(params), relationEdit.parse(req.body)),
      ),
    );
  }
}
