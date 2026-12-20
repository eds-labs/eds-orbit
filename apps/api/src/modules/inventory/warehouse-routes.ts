import type { RouteContext } from "../../platform/http/routes.ts";
import type { InventoryRouteContract } from "./directory.ts";
import { inModule } from "./http.ts";
import { READ, WRITE } from "./permissions.ts";
import { ensureArticle } from "./articles.ts";
import {
  articleLocationSettings,
  setArticleDefault,
  setArticlePickRank,
} from "./stock-location-preferences.ts";
import * as warehouses from "./warehouses.ts";
import * as schemas from "./warehouse-schemas.ts";

export function registerWarehouseRoutes(
  { app, auth }: Pick<RouteContext, "app" | "auth">,
  base: string,
  contract: InventoryRouteContract,
) {
  const path = `${base}/warehouses`;
  const view = schemas.warehouseConfiguration;
  const id = schemas.warehouseId;
  app.get(path, contract(view), (req) =>
    inModule(auth, req, READ, warehouses.listWarehouses),
  );
  app.post(path, contract(view, { body: schemas.warehouseCreate }), (req) =>
    inModule(auth, req, WRITE, async (tx, scope) => {
      await warehouses.createWarehouse(
        tx,
        scope,
        schemas.warehouseCreate.parse(req.body),
      );
      return warehouses.listWarehouses(tx, scope);
    }),
  );
  app.post(
    `${path}/initialize`,
    contract(view, { body: schemas.initializeWarehouseInput }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, scope) => {
        schemas.initializeWarehouseInput.parse(req.body);
        await warehouses.initializeWarehouse(tx, scope);
        return warehouses.listWarehouses(tx, scope);
      }),
  );
  app.patch(
    `${path}/:id`,
    contract(view, { body: schemas.warehousePatch }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, scope, params) => {
        await warehouses.updateWarehouse(
          tx,
          scope,
          id.parse(params.id),
          schemas.warehousePatch.parse(req.body),
        );
        return warehouses.listWarehouses(tx, scope);
      }),
  );
  app.post(
    `${path}/:id/locations`,
    contract(view, { body: schemas.locationCreate }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, scope, params) => {
        await warehouses.createLocation(
          tx,
          scope,
          id.parse(params.id),
          schemas.locationCreate.parse(req.body),
        );
        return warehouses.listWarehouses(tx, scope);
      }),
  );
  app.patch(
    `${base}/locations/:id`,
    contract(view, { body: schemas.locationPatch }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, scope, params) => {
        await warehouses.updateLocation(
          tx,
          scope,
          id.parse(params.id),
          schemas.locationPatch.parse(req.body),
        );
        return warehouses.listWarehouses(tx, scope);
      }),
  );
  app.put(
    `${path}/:id/default-location`,
    contract(view, { body: schemas.warehouseDefaultInput }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, scope, params) => {
        const { locationId, version } = schemas.warehouseDefaultInput.parse(
          req.body,
        );
        await warehouses.setWarehouseDefault(
          tx,
          scope,
          id.parse(params.id),
          locationId,
          version,
        );
        return warehouses.listWarehouses(tx, scope);
      }),
  );
  app.put(
    `${base}/articles/:id/default-location`,
    contract(schemas.articleLocationSettingsView, {
      body: schemas.defaultLocationInput,
    }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, scope, params) => {
        const { locationId } = schemas.defaultLocationInput.parse(req.body);
        const articleId = id.parse(params.id);
        await ensureArticle(tx, scope, articleId);
        await setArticleDefault(tx, scope, articleId, locationId);
        return articleLocationSettings(tx, scope, articleId);
      }),
  );
  app.put(
    `${base}/articles/:id/stock-location-preference`,
    contract(schemas.articleLocationSettingsView, {
      body: schemas.locationPreferenceInput,
    }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, scope, params) => {
        const { locationId, pickRank } = schemas.locationPreferenceInput.parse(
          req.body,
        );
        const articleId = id.parse(params.id);
        await ensureArticle(tx, scope, articleId);
        await setArticlePickRank(tx, scope, articleId, locationId, pickRank);
        return articleLocationSettings(tx, scope, articleId);
      }),
  );
}
