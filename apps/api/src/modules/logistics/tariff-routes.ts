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
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { inModule } from "./http.ts";
import { SETTINGS } from "./permissions.ts";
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
  const zones = base + "/zones";
  const rules = base + "/rules";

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
