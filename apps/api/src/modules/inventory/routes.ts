import { registerTrackingRoutes } from "./tracking-routes.ts";
import { registerManualMovementRoutes } from "./manual-movement-routes.ts";
import { registerStockOperationRoutes } from "./stock-operation-routes.ts";
import { registerInventoryCountRoutes } from "./inventory-count-routes.ts";
import { registerPlanningRoutes } from "./planning-routes.ts";
import { registerArticleLogisticsRoutes } from "./article-logistics-routes.ts";
import { registerValuationReadiness } from "./valuation-readiness.ts";

import { registerStockGovernanceRoutes } from "./stock-governance-routes.ts";
import { registerWarehouseRoutes } from "./warehouse-routes.ts";
import { registerRelationRoutes } from "./relation-routes.ts";
import { registerProductSafetyRoutes } from "./product-safety-routes.ts";
import { registerTechnicalSafetyRoutes } from "./regulatory-technical-routes.ts";
import {
  bomActivation,
  bomDraft,
  bomQuery,
  bomUsageView,
  bomView,
} from "../../../../../packages/schemas/src/inventory-bundles.ts";
import { activateBom, bundleUsage, readBom, saveBomDraft } from "./bundles.ts";
import { z } from "zod";
import { contentLanguageConfig } from "../../../../../packages/schemas/src/inventory-content.ts";
import { checkContentSlug, contentLanguages } from "./localized-content.ts";
import { registerInventoryMediaFileRoutes } from "./media-file-routes.ts";
import { registerInventoryMediaRoutes } from "./media-routes.ts";
import { registerInventoryContentAiRoutes } from "./content-ai-routes.ts";
import { registerVariantMasterRoutes } from "./variant-master.ts";
import { registerVariantContentRoutes } from "./variant-content.ts";
import { registerInventoryDatasheetRoutes } from "./datasheet-routes.ts";
import { registerRegulatoryRoutes } from "./regulatory-routes.ts";
import type { RouteShorthandOptions } from "fastify";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { inModule } from "./http.ts";
import { READ, SETTINGS, WRITE } from "./permissions.ts";
import { createTaxClassRate, createdTaxClassRate, taxClassRates } from "./tax-class-rate-schemas.ts";
import { addTaxClassRate, listTaxClassRates } from "./tax-class-rates.ts";
import {
  addTaxClass,
  articleLifecycleImpact,
  listTaxClasses,
  patchTaxClass,
  updateArticleLifecycle,
} from "./article-master.ts";
import {
  articleLifecycleInput,
  createTaxClassInput,
  lifecycleImpactQuery,
  lifecycleImpactView,
  patchTaxClassInput,
  taxClassesView,
  taxClassView,
} from "./article-master-schemas.ts";
import * as stock from "./service.ts";
import * as articles from "./articles.ts";
import * as categories from "./categories.ts";
import { manufacturerFileRoutes } from "./manufacturer-files.ts";
import { registerManufacturerRoutes } from "./manufacturer-routes.ts";
import { registerAttributeAdminRoutes } from "./attribute-admin-routes.ts";
import {
  articleAttributeQuery,
  articleAttributesView,
  readEffectiveArticleAttributes,
} from "./article-attributes.ts";
import { registerClassificationRoutes } from "./classification-routes.ts";
import { registerVariantRoutes } from "./variant-routes.ts";
import { listArticles } from "./article-list.ts";
import {
  getArticlePreference,
  setArticlePreference,
} from "./article-preferences.ts";
import {
  articleDetail,
  articleLookup,
  articlePage,
  articlePreferenceView,
  articleQuery,
  categoryContentView,
  categoryImpactView,
  contentSlugQuery,
  contentSlugView,
  createArticleInput,
  createCategoryInput,
  createPositionInput,
  duplicateCategoryInput,
  movementResult,
  patchArticleInput,
  patchCategoryInput,
} from "./article-schemas.ts";
import {
  conversionQuery,
  conversionView,
  createUnitInput,
  lookupQuery,
  patchUnitInput,
  unitCode,
  unitDeleteView,
  unitListView,
  unitView,
} from "./identity-schemas.ts";
import * as units from "./units.ts";

const uuid = z.uuid();
const jsonSchema = (schema: z.ZodType, io: "input" | "output") => {
  const { $schema, ...contract } = z.toJSONSchema(schema, {
    target: "draft-7",
    io,
  });
  return contract;
};
function routeContract(
  response: z.ZodType,
  input?: { body: z.ZodType } | { querystring: z.ZodType },
): RouteShorthandOptions {
  return {
    config: { openApiResponse: "declared" },
    schema: {
      ...(input && "body" in input
        ? { body: jsonSchema(input.body, "input") }
        : {}),
      ...(input && "querystring" in input
        ? { querystring: jsonSchema(input.querystring, "input") }
        : {}),
      response: { 200: jsonSchema(response, "output") },
    },
    // The handler validates raw values once project and module access are established.
    validatorCompiler: () => (value) => ({ value }),
  };
}

export const routes: RoutesContribution = (context) => {
  const { app, auth } = context;
  manufacturerFileRoutes(context);
  const base = "/api/projects/:projectId/inventory";
  registerManufacturerRoutes(context, base, routeContract);
  registerWarehouseRoutes(context, base, routeContract);
  registerStockGovernanceRoutes(context, base, routeContract);
  registerTrackingRoutes(context, base, routeContract);
  registerManualMovementRoutes(context, base, routeContract);
  registerStockOperationRoutes(context, base, routeContract);
  registerInventoryCountRoutes(context, base, routeContract);
  registerPlanningRoutes(context, base, routeContract);
  registerValuationReadiness(context, base, routeContract);
  registerArticleLogisticsRoutes(context, base, routeContract);

  registerClassificationRoutes(context, base, routeContract);
  registerAttributeAdminRoutes(context, base, routeContract);
  registerVariantRoutes(context, base, routeContract);
  registerRelationRoutes(context, base, routeContract);
  registerProductSafetyRoutes(context, base, routeContract);
  registerTechnicalSafetyRoutes(context, base, routeContract);
  registerRegulatoryRoutes(context, base, routeContract);
  registerVariantContentRoutes(context, base, routeContract);
  registerVariantMasterRoutes(context, base, routeContract);
  registerInventoryContentAiRoutes(context, base);
  registerInventoryMediaRoutes(context, base);
  registerInventoryMediaFileRoutes(context, base);
  registerInventoryDatasheetRoutes(context, base, routeContract);
  const itemBase = `${base}/items`;
  const articleBase = `${base}/articles`;
  const categoryBase = `${base}/categories`;
  app.get(
    `${base}/content-languages`,
    routeContract(contentLanguageConfig),
    (req) => inModule(auth, req, READ, contentLanguages),
  );
  app.get(
    `${base}/content-slug`,
    routeContract(contentSlugView, { querystring: contentSlugQuery }),
    (req) =>
      inModule(auth, req, READ, (tx, scope) =>
        checkContentSlug(tx, scope, contentSlugQuery.parse(req.query)),
      ),
  );
  const taxClasses = base + "/tax-classes";
  app.get(taxClasses, routeContract(taxClassesView), (req) =>
    inModule(auth, req, READ, listTaxClasses),
  );
  app.post(
    taxClasses,
    routeContract(taxClassView, { body: createTaxClassInput }),
    (req) =>
      inModule(auth, req, SETTINGS, (tx, scope) =>
        addTaxClass(tx, scope, createTaxClassInput.parse(req.body)),
      ),
  );
  app.patch(
    taxClasses + "/:id",
    routeContract(taxClassView, { body: patchTaxClassInput }),
    (req) =>
      inModule(auth, req, SETTINGS, (tx, scope, params) =>
        patchTaxClass(
          tx,
          scope,
          uuid.parse(params.id),
          patchTaxClassInput.parse(req.body),
        ),
      ),
  );
  const taxClassRatePath = `${taxClasses}/:id/rates`;
  app.get(taxClassRatePath, routeContract(taxClassRates), (req) =>
    inModule(auth, req, READ, (tx, scope, params) =>
      listTaxClassRates(tx, scope, uuid.parse(params.id).toLowerCase()),
    ),
  );
  app.post(
    taxClassRatePath,
    routeContract(createdTaxClassRate, { body: createTaxClassRate }),
    (req) => inModule(auth, req, SETTINGS, (tx, scope, params) =>
      addTaxClassRate(tx, scope, uuid.parse(params.id).toLowerCase(), createTaxClassRate.parse(req.body)),
    ),
  );
  const preference = `${base}/article-list-preference`;
  const id = (p: { id?: string }) => uuid.parse(p.id);
  const bom = `${articleBase}/:id/bom`;
  app.get(bom, routeContract(bomView, { querystring: bomQuery }), (req) =>
    inModule(auth, req, READ, (tx, scope, params) =>
      readBom(
        tx,
        scope,
        id(params).toLowerCase(),
        bomQuery.parse(req.query).location,
      ),
    ),
  );
  app.put(bom, routeContract(bomView, { body: bomDraft }), (req) =>
    inModule(auth, req, WRITE, (tx, scope, params) =>
      saveBomDraft(
        tx,
        scope,
        id(params).toLowerCase(),
        bomDraft.parse(req.body),
      ),
    ),
  );
  app.post(
    `${bom}/activate`,
    routeContract(bomView, { body: bomActivation }),
    (req) =>
      inModule(auth, req, WRITE, (tx, scope, params) =>
        activateBom(
          tx,
          scope,
          id(params).toLowerCase(),
          bomActivation.parse(req.body).version,
        ),
      ),
  );
  app.get(`${bom}-usage`, routeContract(bomUsageView), (req) =>
    inModule(auth, req, READ, (tx, scope, params) =>
      bundleUsage(tx, scope, id(params).toLowerCase()),
    ),
  );
  app.get(
    articleBase + "/:id/lifecycle-impact",
    routeContract(lifecycleImpactView, { querystring: lifecycleImpactQuery }),
    (req) =>
      inModule(auth, req, WRITE, (tx, scope, params) =>
        articleLifecycleImpact(
          tx,
          scope,
          id(params),
          lifecycleImpactQuery.parse(req.query).target,
        ),
      ),
  );
  app.post(
    articleBase + "/:id/lifecycle",
    routeContract(articleDetail, { body: articleLifecycleInput }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, scope, params) => {
        const articleId = id(params);
        const { version, target } = articleLifecycleInput.parse(req.body);
        await updateArticleLifecycle(tx, scope, articleId, version, target);
        return articles.articleDetails(tx, scope, articleId);
      }),
  );

  app.get(itemBase, (req) =>
    inModule(auth, req, READ, async (tx, s) => ({
      items: await stock.listItems(tx, s),
    })),
  );
  for (const path of [
    "/api/projects/:projectId/finance/sales/items",
    itemBase,
  ]) {
    app.post(path, (req) =>
      inModule(auth, req, WRITE, (tx, s) =>
        stock.createStockItem(tx, s, req.body),
      ),
    );
    app.post(`${path}/:id/movements`, (req) =>
      inModule(auth, req, WRITE, (tx, s, p) =>
        stock.moveStock(tx, s, id(p), req.body),
      ),
    );
  }
  app.get(
    `${itemBase}/:id/movements/:externalKey`,
    routeContract(movementResult),
    (req) =>
      inModule(auth, req, WRITE, (tx, s, p) =>
        stock.movementStatus(tx, s, id(p), p.externalKey),
      ),
  );

  app.get(
    articleBase,
    routeContract(articlePage, { querystring: articleQuery }),
    (req, reply) => {
      const query = articleQuery.parse(req.query);
      if (query.pricingColumns) reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, READ, (tx, s) => listArticles(tx, s, query));
    },
  );
  app.get(
    `${articleBase}/lookup`,
    routeContract(articleLookup, { querystring: lookupQuery }),
    (req) =>
      inModule(auth, req, READ, (tx, s) =>
        articles.findArticleByCode(tx, s, lookupQuery.parse(req.query).code),
      ),
  );
  app.get(
    `${articleBase}/:id/unit-conversion`,
    routeContract(conversionView, { querystring: conversionQuery }),
    (req) =>
      inModule(auth, req, READ, (tx, s, p) =>
        articles.convertUnits(tx, s, id(p), conversionQuery.parse(req.query)),
      ),
  );
  app.get(
    `${articleBase}/:id/attributes`,
    routeContract(articleAttributesView, {
      querystring: articleAttributeQuery,
    }),
    (req) =>
      inModule(auth, req, READ, (tx, scope, params) =>
        readEffectiveArticleAttributes(
          tx,
          scope,
          id(params),
          articleAttributeQuery.parse(req.query),
        ),
      ),
  );
  app.get(`${articleBase}/:id`, routeContract(articleDetail), (req) =>
    inModule(auth, req, READ, (tx, s, p) =>
      articles.articleDetails(tx, s, id(p)),
    ),
  );
  app.post(
    articleBase,
    routeContract(articleDetail, { body: createArticleInput }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, s) => {
        await stock.requireInventoryAccess(tx, s, true);
        return articles.createArticle(
          tx,
          s,
          createArticleInput.parse(req.body),
        );
      }),
  );
  app.patch(
    `${articleBase}/:id`,
    routeContract(articleDetail, { body: patchArticleInput }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, s, p) => {
        await stock.requireInventoryAccess(tx, s, true);
        return articles.patchArticle(
          tx,
          s,
          id(p),
          patchArticleInput.parse(req.body),
        );
      }),
  );
  app.post(
    `${articleBase}/:id/positions`,
    routeContract(articleDetail, { body: createPositionInput }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, s, p) => {
        await stock.requireInventoryAccess(tx, s, true);
        return articles.createPosition(
          tx,
          s,
          id(p),
          createPositionInput.parse(req.body),
        );
      }),
  );

  const unitBase = `${base}/units`;
  app.get(unitBase, routeContract(unitListView), (req) =>
    inModule(auth, req, READ, units.listUnits),
  );
  app.post(
    unitBase,
    routeContract(unitView, { body: createUnitInput }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, s) => {
        await stock.requireInventoryAccess(tx, s, true);
        return units.createUnit(tx, s, createUnitInput.parse(req.body));
      }),
  );
  app.patch(
    `${unitBase}/:code`,
    routeContract(unitView, { body: patchUnitInput }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, s, p) => {
        await stock.requireInventoryAccess(tx, s, true);
        return units.updateUnit(
          tx,
          s,
          unitCode.parse(p.code),
          patchUnitInput.parse(req.body),
        );
      }),
  );
  app.delete(`${unitBase}/:code`, routeContract(unitDeleteView), (req) =>
    inModule(auth, req, WRITE, async (tx, s, p) => {
      await stock.requireInventoryAccess(tx, s, true);
      return units.deleteUnit(tx, s, unitCode.parse(p.code));
    }),
  );

  app.post(
    categoryBase,
    routeContract(categoryContentView, { body: createCategoryInput }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, s) => {
        await stock.requireInventoryAccess(tx, s, true);
        return categories.createCategory(
          tx,
          s,
          createCategoryInput.parse(req.body),
        );
      }),
  );
  app.patch(
    `${categoryBase}/:id`,
    routeContract(categoryContentView, { body: patchCategoryInput }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, s, p) => {
        await stock.requireInventoryAccess(tx, s, true);
        return categories.patchCategory(
          tx,
          s,
          id(p),
          patchCategoryInput.parse(req.body),
        );
      }),
  );

  app.post(
    `${categoryBase}/:id/duplicate`,
    routeContract(categoryContentView, { body: duplicateCategoryInput }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, s, p) => {
        await stock.requireInventoryAccess(tx, s, true);
        return categories.duplicateCategory(
          tx,
          s,
          id(p),
          duplicateCategoryInput.parse(req.body),
        );
      }),
  );
  app.get(
    `${categoryBase}/:id/content`,
    routeContract(categoryContentView),
    (req) =>
      inModule(auth, req, READ, (tx, scope, params) =>
        categories.categoryContentDetails(tx, scope, id(params)),
      ),
  );
  app.get(
    `${categoryBase}/:id/impact`,
    routeContract(categoryImpactView),
    (req) =>
      inModule(auth, req, READ, (tx, s, p) =>
        categories.categoryImpact(tx, s, id(p)),
      ),
  );

  app.get(preference, routeContract(articlePreferenceView), (req) =>
    inModule(auth, req, READ, getArticlePreference, { personal: true }),
  );
  app.put(
    preference,
    routeContract(articlePreferenceView, { body: articlePreferenceView }),
    (req) =>
      inModule(
        auth,
        req,
        READ,
        async (tx, s) => {
          await stock.requireInventoryAccess(tx, s);
          const { preference } = articlePreferenceView.parse(req.body);
          return setArticlePreference(tx, s, preference);
        },
        { personal: true },
      ),
  );
};
