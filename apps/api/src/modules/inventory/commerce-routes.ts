import { z } from "zod";
import {
  inventoryAvailabilityQuery,
  inventoryAvailabilitySnapshot,
} from "../../../../../packages/schemas/src/inventory-commerce.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { READ } from "./permissions.ts";
import {
  readInventoryAvailability,
  readInventoryCommerce,
} from "./commerce-availability.ts";

function contract(schema: z.ZodType, io: "input" | "output") {
  const { $schema: _draft, ...fields } = z.toJSONSchema(schema, {
    target: "draft-7",
    io,
  });
  return fields;
}

export const inventoryCommerceRoutes: RoutesContribution = ({ app, auth }) => {
  app.get<{ Params: { projectId: string } }>(
    "/api/projects/:projectId/inventory/commerce/availability",
    {
      config: { openApiResponse: "declared", orbitReadOnlyModuleCheck: true },
      schema: {
        querystring: contract(inventoryAvailabilityQuery, "input"),
        response: { 200: contract(inventoryAvailabilitySnapshot, "output") },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    async (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      const scope = await scopeFor(auth, req, req.params.projectId, READ);
      return readInventoryCommerce(scope, (tx) =>
        readInventoryAvailability(
          tx,
          scope,
          inventoryAvailabilityQuery.parse(req.query),
        ),
      );
    },
  );
};
