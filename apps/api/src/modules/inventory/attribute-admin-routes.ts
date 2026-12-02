import type { RouteContext } from "../../platform/http/routes.ts";
import * as admin from "./attribute-admin.ts";
import {
  attributeDefinitionPage,
  attributeDefinitionPreference,
  attributeDefinitionQuery,
  attributeDefinitionView,
  attributeGroupList,
  attributeGroupQuery,
  attributeGroupView,
  attributeInputId,
  attributeOptionView,
  categoryAttributeRulesInput,
  categoryAttributeRulesView,
  createAttributeDefinitionInput,
  createAttributeGroupInput,
  createAttributeOptionInput,
  patchAttributeDefinitionInput,
  patchAttributeGroupInput,
  patchAttributeOptionInput,
} from "./attribute-admin-schemas.ts";
import {
  categoryAttributeRulesDetails,
  updateCategoryAttributeRules,
} from "./category-attribute-rules.ts";
import {
  registerDirectoryPreference,
  type InventoryRouteContract,
} from "./directory.ts";
import { inModule } from "./http.ts";
import { READ, SETTINGS, WRITE } from "./permissions.ts";
import { requireInventoryAccess } from "./service.ts";

export function registerAttributeAdminRoutes(
  { app, auth }: Pick<RouteContext, "app" | "auth">,
  base: string,
  contract: InventoryRouteContract,
) {
  const groups = `${base}/attribute-groups`;
  const definitions = `${base}/attributes`;
  const categoryRules = `${base}/categories/:id/attribute-rules`;

  app.get(
    groups,
    contract(attributeGroupList, { querystring: attributeGroupQuery }),
    (req) =>
      inModule(auth, req, READ, (tx, scope) =>
        admin.listAttributeGroups(
          tx,
          scope,
          attributeGroupQuery.parse(req.query).q,
        ),
      ),
  );
  app.get(`${groups}/:id`, contract(attributeGroupView), (req) =>
    inModule(auth, req, READ, (tx, scope, { id }) =>
      admin.attributeGroupDetails(tx, scope, attributeInputId.parse(id)),
    ),
  );
  app.post(
    groups,
    contract(attributeGroupView, { body: createAttributeGroupInput }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, scope) => {
        await requireInventoryAccess(tx, scope, true);
        return admin.addAttributeGroup(
          tx,
          scope,
          createAttributeGroupInput.parse(req.body),
        );
      }),
  );
  app.patch(
    `${groups}/:id`,
    contract(attributeGroupView, { body: patchAttributeGroupInput }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, scope, { id }) => {
        await requireInventoryAccess(tx, scope, true);
        return admin.updateAttributeGroup(
          tx,
          scope,
          attributeInputId.parse(id),
          patchAttributeGroupInput.parse(req.body),
        );
      }),
  );

  app.get(
    definitions,
    contract(attributeDefinitionPage, {
      querystring: attributeDefinitionQuery,
    }),
    (req) =>
      inModule(auth, req, READ, (tx, scope) =>
        admin.listAttributeDefinitions(
          tx,
          scope,
          attributeDefinitionQuery.parse(req.query),
        ),
      ),
  );
  app.get(`${definitions}/:id`, contract(attributeDefinitionView), (req) =>
    inModule(auth, req, READ, (tx, scope, { id }) =>
      admin.attributeDefinitionDetails(tx, scope, attributeInputId.parse(id)),
    ),
  );
  app.post(
    definitions,
    contract(attributeDefinitionView, { body: createAttributeDefinitionInput }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, scope) => {
        await requireInventoryAccess(tx, scope, true);
        return admin.addAttributeDefinition(
          tx,
          scope,
          createAttributeDefinitionInput.parse(req.body),
        );
      }),
  );
  app.patch(
    `${definitions}/:id`,
    contract(attributeDefinitionView, { body: patchAttributeDefinitionInput }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, scope, { id }) => {
        await requireInventoryAccess(tx, scope, true);
        return admin.updateAttributeDefinition(
          tx,
          scope,
          attributeInputId.parse(id),
          patchAttributeDefinitionInput.parse(req.body),
        );
      }),
  );
  app.post(
    `${definitions}/:id/options`,
    contract(attributeOptionView, { body: createAttributeOptionInput }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, scope, { id }) => {
        await requireInventoryAccess(tx, scope, true);
        return admin.addAttributeOption(
          tx,
          scope,
          attributeInputId.parse(id),
          createAttributeOptionInput.parse(req.body),
        );
      }),
  );
  app.patch(
    `${definitions}/:id/options/:optionId`,
    contract(attributeOptionView, { body: patchAttributeOptionInput }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, scope, { id }) => {
        await requireInventoryAccess(tx, scope, true);
        return admin.updateAttributeOption(
          tx,
          scope,
          attributeInputId.parse(id),
          attributeInputId.parse(
            (req.params as { optionId?: string }).optionId,
          ),
          patchAttributeOptionInput.parse(req.body),
        );
      }),
  );

  app.get(categoryRules, contract(categoryAttributeRulesView), (req) =>
    inModule(auth, req, READ, (tx, scope, { id }) =>
      categoryAttributeRulesDetails(tx, scope, attributeInputId.parse(id)),
    ),
  );
  app.put(
    categoryRules,
    contract(categoryAttributeRulesView, { body: categoryAttributeRulesInput }),
    (req) =>
      inModule(auth, req, SETTINGS, async (tx, scope, { id }) => {
        await requireInventoryAccess(tx, scope, true);
        return updateCategoryAttributeRules(
          tx,
          scope,
          attributeInputId.parse(id),
          categoryAttributeRulesInput.parse(req.body),
        );
      }),
  );

  registerDirectoryPreference(
    { app, auth },
    `${base}/attribute-list-preference`,
    "inventory.attributes",
    attributeDefinitionPreference,
    contract,
  );
}
