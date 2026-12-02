import type { RouteContext } from "../../platform/http/routes.ts";
import type { InventoryRouteContract } from "./directory.ts";
import { inModule } from "./http.ts";
import { READ, WRITE } from "./permissions.ts";
import { requireInventoryAccess } from "./service.ts";
import {
  appliedVariantsView,
  applyVariantsInput,
  articleVariantView,
  createVariantGroupInput,
  patchVariantGroupInput,
  previewVariantsInput,
  variantAxesView,
  variantGroupList,
  variantGroupView,
  variantId,
  variantPreviewView,
  variantQuery,
} from "./variant-schemas.ts";
import * as variants from "./variants.ts";
import { registerVariantAttributeRoutes } from "./variant-attributes.ts";

export function registerVariantRoutes(
  { app, auth }: Pick<RouteContext, "app" | "auth">,
  base: string,
  contract: InventoryRouteContract,
) {
  registerVariantAttributeRoutes({ app, auth }, base, contract);
  const groups = base + "/variant-groups";
  const group = groups + "/:id";
  app.get(groups, contract(variantGroupList), (req) =>
    inModule(auth, req, READ, (tx, scope) =>
      variants.listVariantGroups(tx, scope),
    ),
  );
  app.get(
    base + "/variant-axes",
    contract(variantAxesView, { querystring: variantQuery }),
    (req) =>
      inModule(auth, req, READ, (tx, scope) =>
        variants.listVariantAxes(
          tx,
          scope,
          variantQuery.parse(req.query).locale,
        ),
      ),
  );
  app.post(
    groups,
    contract(variantGroupView, {
      body: createVariantGroupInput,
      querystring: variantQuery,
    }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, scope) => {
        await requireInventoryAccess(tx, scope, true);
        return variants.createVariantGroup(
          tx,
          scope,
          createVariantGroupInput.parse(req.body),
          variantQuery.parse(req.query).locale,
        );
      }),
  );
  app.get(
    group,
    contract(variantGroupView, { querystring: variantQuery }),
    (req) =>
      inModule(auth, req, READ, (tx, scope, { id }) =>
        variants.variantGroupDetails(
          tx,
          scope,
          variantId.parse(id),
          variantQuery.parse(req.query).locale,
        ),
      ),
  );
  app.patch(
    group,
    contract(variantGroupView, {
      body: patchVariantGroupInput,
      querystring: variantQuery,
    }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, scope, { id }) => {
        await requireInventoryAccess(tx, scope, true);
        return variants.patchVariantGroup(
          tx,
          scope,
          variantId.parse(id),
          patchVariantGroupInput.parse(req.body),
          variantQuery.parse(req.query).locale,
        );
      }),
  );
  app.post(
    group + "/preview",
    contract(variantPreviewView, {
      body: previewVariantsInput,
      querystring: variantQuery,
    }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, scope, { id }) => {
        await requireInventoryAccess(tx, scope, true);
        return variants.previewVariants(
          tx,
          scope,
          variantId.parse(id),
          previewVariantsInput.parse(req.body),
          variantQuery.parse(req.query).locale,
        );
      }),
  );
  app.post(
    group + "/apply",
    contract(appliedVariantsView, {
      body: applyVariantsInput,
      querystring: variantQuery,
    }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, scope, { id }) => {
        await requireInventoryAccess(tx, scope, true);
        return variants.applyVariants(
          tx,
          scope,
          variantId.parse(id),
          applyVariantsInput.parse(req.body),
          variantQuery.parse(req.query).locale,
        );
      }),
  );
  app.get(
    base + "/articles/:id/variant",
    contract(articleVariantView, { querystring: variantQuery }),
    (req) =>
      inModule(auth, req, READ, (tx, scope, { id }) =>
        variants.articleVariant(
          tx,
          scope,
          variantId.parse(id),
          variantQuery.parse(req.query).locale,
        ),
      ),
  );
}
