import { simulateShipping } from "./shipping-simulator.ts";
import { canReadShipmentCommerce, shipmentRuleChannelOptions } from "../commerce/contract.ts";
import { z } from "zod";
import {
  createShippingRule,
  createShippingZone,
  patchShippingRule,
  patchShippingZone,
  shippingRuleView,
  shippingZoneView,
} from "../../../../../packages/schemas/src/logistics-tariffs.ts";
import {
  shippingProfileAssignment,
  shippingProfileCreate,
  shippingProfileEdit,
  shippingProfilePublish,
  shippingProfileRevision,
  shippingProfileView,
  shippingSimulatorInput,
  shippingSimulatorResult,
} from "../../../../../packages/schemas/src/logistics-shipping-profiles.ts";
import {
  assignShippingProfile,
  createShippingProfile,
  editShippingProfile,
  getShippingProfile,
  listShippingProfiles,
  publishShippingProfile,
} from "./shipping-profiles.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { inModule } from "./http.ts";
import { listShippingCurrencies } from "./shipping-currencies.ts";
import { READ, SETTINGS } from "./permissions.ts";
import {
  createTariffRule,
  createTariffZone,
  listShippingRules,
  listShippingZones,
  reviseTariffRule,
  updateTariffZone,
} from "./tariff-catalog.ts";

function options(view: z.ZodType, request?: z.ZodType) {
  function contract(value: z.ZodType, io: "input" | "output") {
    const { $schema: _draft, ...definition } = z.toJSONSchema(value, {
      target: "draft-7",
      io,
    });
    return definition;
  }
  return {
    config: { openApiResponse: "declared" as const },
    schema: {
      ...(request && { body: contract(request, "input") }),
      response: { 200: contract(view, "output") },
    },
    validatorCompiler: () => (value: unknown) => ({ value }),
  };
}

const id = z.uuid().toLowerCase();

export const tariffAdminRoutes: RoutesContribution = ({ app, auth }) => {
  const base = "/api/projects/:projectId/finance/shipping/tariffs";
  app.get(base + "/currencies", options(z.strictObject({ currencies: z.array(z.string()) })), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inModule(auth, req, READ, listShippingCurrencies);
  });
  app.post(base + "/simulate", options(shippingSimulatorResult, shippingSimulatorInput), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inModule(auth, req, SETTINGS, (tx, scope) =>
      simulateShipping(tx, scope, shippingSimulatorInput.parse(req.body)),
    );
  });
  const zones = base + "/zones";
  const rules = base + "/rules";
  const profiles = base + "/profiles";
  const profileList = z.strictObject({
    items: z.array(shippingProfileView),
    bindings: z.array(shippingProfileAssignment),
    currencies: z.array(z.string()),
  });
  const detail = z.strictObject({
    item: shippingProfileView,
    revisions: z.array(shippingProfileRevision),
  });
  app.get(profiles, options(profileList), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inModule(auth, req, SETTINGS, listShippingProfiles);
  });
  app.get(profiles + "/:id", options(detail), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inModule(auth, req, SETTINGS, (tx, scope, params) =>
      getShippingProfile(tx, scope, id.parse(params.id)),
    );
  });
  app.post(profiles, options(shippingProfileView, shippingProfileCreate), (req) =>
    inModule(auth, req, SETTINGS, (tx, scope) =>
      createShippingProfile(tx, scope, shippingProfileCreate.parse(req.body)),
    ),
  );
  app.patch(profiles + "/:id", options(shippingProfileView, shippingProfileEdit), (req) =>
    inModule(auth, req, SETTINGS, (tx, scope, params) =>
      editShippingProfile(tx, scope, id.parse(params.id), shippingProfileEdit.parse(req.body)),
    ),
  );
  app.post(profiles + "/:id/publish", options(shippingProfileRevision, shippingProfilePublish), (req) =>
    inModule(auth, req, SETTINGS, (tx, scope, params) =>
      publishShippingProfile(tx, scope, id.parse(params.id), shippingProfilePublish.parse(req.body)),
    ),
  );
  app.put(base + "/profile-bindings", options(shippingProfileAssignment, shippingProfileAssignment), (req) =>
    inModule(auth, req, SETTINGS, (tx, scope) =>
      assignShippingProfile(tx, scope, shippingProfileAssignment.parse(req.body)),
    ),
  );


  app.get(
    zones,
    options(z.strictObject({ items: z.array(shippingZoneView) })),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, SETTINGS, listShippingZones);
    },
  );
  app.post(zones, options(shippingZoneView, createShippingZone), (req) =>
    inModule(auth, req, SETTINGS, (tx, scope) =>
      createTariffZone(tx, scope, createShippingZone.parse(req.body)),
    ),
  );
  app.patch(
    zones + "/:id",
    options(shippingZoneView, patchShippingZone),
    (req) =>
      inModule(auth, req, SETTINGS, (tx, scope, params) =>
        updateTariffZone(
          tx,
          scope,
          id.parse(params.id),
          patchShippingZone.parse(req.body),
        ),
      ),
  );
  app.get(
    rules + "/channels",
    options(z.strictObject({ items: z.array(z.strictObject({ id, name: z.string() })) })),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, SETTINGS, async (tx, scope) => ({
        items: await shipmentRuleChannelOptions(tx, scope),
      }));
    },
  );
  app.get(
    rules,
    options(z.strictObject({ items: z.array(shippingRuleView) })),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, SETTINGS, async (tx, scope) => {
        const { items } = await listShippingRules(tx, scope);
        return { items: await canReadShipmentCommerce(tx, scope) ? items : items.filter(rule => !rule.channelId) };
      });
    },
  );
  app.post(rules, options(shippingRuleView, createShippingRule), (req) =>
    inModule(auth, req, SETTINGS, (tx, scope) =>
      createTariffRule(tx, scope, createShippingRule.parse(req.body)),
    ),
  );
  app.patch(
    rules + "/:id",
    options(shippingRuleView, patchShippingRule),
    (req) =>
      inModule(auth, req, SETTINGS, (tx, scope, params) =>
        reviseTariffRule(
          tx,
          scope,
          id.parse(params.id),
          patchShippingRule.parse(req.body),
        ),
      ),
  );
};
