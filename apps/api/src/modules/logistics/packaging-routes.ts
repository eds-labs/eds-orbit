import { z } from "zod";
import {
  confirmShipmentPackagingInput,
  createPackagingInput,
  packagingList,
  packagingPreferenceInput,
  packagingPreferenceList,
  packagingView,
  patchPackagingInput,
  selectShipmentPackagingInput,
  shipmentPackagingDetails as shipmentPackagingDetailsSchema,
  undoShipmentPackagingInput,
} from "../../../../../packages/schemas/src/logistics-packaging.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { inModule } from "./http.ts";
import {
  createPackaging,
  listPackaging,
  packagingPreferences,
  updatePackaging,
  updatePackagingPreference,
} from "./packaging-catalog.ts";
import { READ, SETTINGS, WRITE } from "./permissions.ts";
import {
  confirmShipmentPackaging,
  selectShipmentPackaging,
  shipmentPackagingDetails,
  undoShipmentPackaging,
} from "./shipment-packaging.ts";

const id = z.uuid().toLowerCase();

function options(view: z.ZodType, body?: z.ZodType) {
  function contract(value: z.ZodType, io: "input" | "output") {
    const { $schema: _draft, ...schema } = z.toJSONSchema(value, {
      target: "draft-7",
      io,
    });
    return schema;
  }
  return {
    config: { openApiResponse: "declared" as const },
    schema: {
      ...(body && { body: contract(body, "input") }),
      response: { 200: contract(view, "output") },
    },
    validatorCompiler: () => (value: unknown) => ({ value }),
  };
}

export const packagingRoutes: RoutesContribution = ({ app, auth }) => {
  const base = "/api/projects/:projectId/finance/shipping";
  const catalog = base + "/packaging";
  const preference = catalog + "/preferences/:id";
  const shipment = base + "/:id/packaging";

  app.get(catalog, options(packagingList), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inModule(auth, req, READ, listPackaging);
  });
  app.post(catalog, options(packagingView, createPackagingInput), (req) =>
    inModule(auth, req, SETTINGS, (tx, scope) =>
      createPackaging(tx, scope, createPackagingInput.parse(req.body)),
    ),
  );
  app.patch(
    catalog + "/:id",
    options(packagingView, patchPackagingInput),
    (req) =>
      inModule(auth, req, SETTINGS, (tx, scope, params) =>
        updatePackaging(
          tx,
          scope,
          id.parse(params.id),
          patchPackagingInput.parse(req.body),
        ),
      ),
  );
  app.get(preference, options(packagingPreferenceList), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inModule(auth, req, READ, (tx, scope, params) =>
      packagingPreferences(tx, scope, id.parse(params.id)),
    );
  });
  app.patch(
    preference,
    options(packagingPreferenceList, packagingPreferenceInput),
    (req) =>
      inModule(auth, req, WRITE, (tx, scope, params) =>
        updatePackagingPreference(
          tx,
          scope,
          id.parse(params.id),
          packagingPreferenceInput.parse(req.body),
        ),
      ),
  );
  app.get(shipment, options(shipmentPackagingDetailsSchema), (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return inModule(auth, req, READ, (tx, scope, params) =>
      shipmentPackagingDetails(tx, scope, id.parse(params.id)),
    );
  });
  app.post(
    shipment,
    options(shipmentPackagingDetailsSchema, selectShipmentPackagingInput),
    (req) =>
      inModule(auth, req, WRITE, (tx, scope, params) =>
        selectShipmentPackaging(
          tx,
          scope,
          id.parse(params.id),
          selectShipmentPackagingInput.parse(req.body),
        ),
      ),
  );
  app.post(
    shipment + "/confirm",
    options(shipmentPackagingDetailsSchema, confirmShipmentPackagingInput),
    (req) =>
      inModule(auth, req, WRITE, (tx, scope, params) =>
        confirmShipmentPackaging(
          tx,
          scope,
          id.parse(params.id),
          confirmShipmentPackagingInput.parse(req.body),
        ),
      ),
  );
  app.post(
    shipment + "/undo",
    options(shipmentPackagingDetailsSchema, undoShipmentPackagingInput),
    (req) =>
      inModule(auth, req, SETTINGS, (tx, scope, params) =>
        undoShipmentPackaging(
          tx,
          scope,
          id.parse(params.id),
          undoShipmentPackagingInput.parse(req.body),
        ),
      ),
  );
};
