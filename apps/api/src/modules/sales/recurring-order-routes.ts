import { z } from "zod";
import {
  salesRecurringConfirmInput,
  salesRecurringList,
  salesRecurringPeriod,
  salesRecurringPreview,
  salesRecurringPreviewInput,
  salesRecurringProjectParams,
  salesRecurringSaveInput,
  salesRecurringStateInput,
  salesRecurringTemplate,
  salesRecurringTemplateParams,
} from "../../../../../packages/schemas/src/sales-recurring-orders.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { inModule } from "./http.ts";
import { SETTINGS } from "./permissions.ts";
import {
  confirmRecurringOrderBackfill,
  listRecurringOrders,
  previewRecurringOrderBackfill,
  saveRecurringOrder,
  setRecurringOrderState,
} from "./recurring-orders.ts";

function schema(value: z.ZodType, io: "input" | "output") {
  const { $schema: _draft, ...definition } = z.toJSONSchema(value, {
    target: "draft-7",
    io,
  });
  return definition;
}

export const recurringOrderRoutes: RoutesContribution = ({ app, auth }) => {
  const base = "/api/projects/:projectId/finance/sales/recurring-orders";
  const projectParams = schema(salesRecurringProjectParams, "input");
  const templateParams = schema(salesRecurringTemplateParams, "input");
  const validatorCompiler = () => (value: unknown) => ({ value });
  const replySettings = { openApiResponse: "declared" } as const;

  app.get(
    base,
    {
      config: { ...replySettings, orbitReadOnlyModuleCheck: true },
      schema: {
        params: projectParams,
        response: { 200: schema(salesRecurringList, "output") },
      },
      validatorCompiler,
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, SETTINGS, listRecurringOrders, {
        readOnly: true,
      });
    },
  );

  app.post(
    base,
    {
      config: replySettings,
      schema: {
        params: projectParams,
        body: schema(salesRecurringSaveInput, "input"),
        response: { 200: schema(salesRecurringTemplate, "output") },
      },
      validatorCompiler,
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, SETTINGS, (tx, scope) =>
        saveRecurringOrder(tx, scope, salesRecurringSaveInput.parse(req.body)),
      );
    },
  );

  app.post(
    base + "/:id/state",
    {
      config: replySettings,
      schema: {
        params: templateParams,
        body: schema(salesRecurringStateInput, "input"),
        response: { 200: schema(salesRecurringTemplate, "output") },
      },
      validatorCompiler,
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, SETTINGS, (tx, scope) =>
        setRecurringOrderState(
          tx,
          scope,
          salesRecurringTemplateParams.parse(req.params).id,
          salesRecurringStateInput.parse(req.body),
        ),
      );
    },
  );

  app.post(
    base + "/:id/backfill-preview",
    {
      config: { ...replySettings, orbitReadOnlyModuleCheck: true },
      schema: {
        params: templateParams,
        body: schema(salesRecurringPreviewInput, "input"),
        response: { 200: schema(salesRecurringPreview, "output") },
      },
      validatorCompiler,
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        SETTINGS,
        (tx, scope) =>
          previewRecurringOrderBackfill(
            tx,
            scope,
            salesRecurringTemplateParams.parse(req.params).id,
            salesRecurringPreviewInput.parse(req.body),
          ),
        { readOnly: true },
      );
    },
  );

  app.post(
    base + "/:id/backfill",
    {
      config: replySettings,
      schema: {
        params: templateParams,
        body: schema(salesRecurringConfirmInput, "input"),
        response: { 200: schema(salesRecurringPeriod, "output") },
      },
      validatorCompiler,
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, SETTINGS, (tx, scope) =>
        confirmRecurringOrderBackfill(
          tx,
          scope,
          salesRecurringTemplateParams.parse(req.params).id,
          salesRecurringConfirmInput.parse(req.body),
        ),
      );
    },
  );
};
