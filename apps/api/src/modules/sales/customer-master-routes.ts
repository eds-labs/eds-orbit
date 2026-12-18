import { z } from "zod";
import { Prisma } from "../../../../../packages/db/src/index.ts";
import { registerPartnerNumberingRoutes } from "../../platform/modules/partner-numbering.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { requireCrmWrite } from "../crm/contract.ts";
import { listOfferPaymentConditionOptions } from "../finance/contract.ts";
import {
  customerConditionOptionsQuery,
  customerConditionOptionsView,
  customerOfferDefaultsView,
} from "../../../../../packages/schemas/src/sales-customer-conditions.ts";
import { salesDeliveryDefaultsView } from "../../../../../packages/schemas/src/sales-delivery-details.ts";
import {
  configuredDeliveryDefaults,
  customerDeliveryDefaults,
} from "./delivery-details.ts";
import { customerEmployeeOptions } from "../../../../../packages/schemas/src/sales-customer-assignee.ts";
import { customerSalesProfile, currency } from "./customer-conditions.ts";
import {
  offerCustomerPartnerId,
  offerCustomerQuery,
} from "./offer-customer.ts";
import { inModule } from "./http.ts";
import { READ, SETTINGS, WRITE } from "./permissions.ts";
import * as customers from "./customer-master.ts";
import {
  directoryPreferenceSchema,
  readListPreference,
  writeListPreference,
} from "../../platform/modules/record-list-preference.ts";
import {
  partnerProfileChoices,
  partnerProfileQuery,
} from "../../../../../packages/schemas/src/partner-profile-picker.ts";

const preference = directoryPreferenceSchema(customers.customerColumn);
const listId = "sales.customers";

function jsonSchema(schema: z.ZodType, io: "input" | "output" = "output") {
  const { $schema: _schema, ...contract } = z.toJSONSchema(schema, {
    target: "draft-7",
    io,
  });
  return contract;
}

export const customerMasterRoutes: RoutesContribution = ({ app, auth }) => {
  const base = "/api/projects/:projectId/sales";
  registerPartnerNumberingRoutes(
    app,
    base + "/customer-numbering",
    {
      counter: Prisma.sql`"SalesCustomerNumber"`,
      profiles: Prisma.sql`"SalesCustomerProfile"`,
      configAction: "sales.customer_numbering.configured",
      assignmentAction: "sales.customer_profile.legacy_number_assigned",
    },
    (request, work) => inModule(auth, request, SETTINGS, work),
  );
  const id = (value: string | undefined) => z.uuid().parse(value);
  const { $schema: _optionsQuery, ...optionsQuery } = z.toJSONSchema(
    customerConditionOptionsQuery,
    { target: "draft-7", io: "input" },
  );
  const { $schema: _optionsView, ...optionsView } = z.toJSONSchema(
    customerConditionOptionsView,
    { target: "draft-7" },
  );
  const { $schema: _offerDefaultsView, ...offerDefaultsView } = z.toJSONSchema(
    customerOfferDefaultsView,
    { target: "draft-7" },
  );
  const { $schema: _offerDefaultsQuery, ...offerDefaultsQuerySchema } =
    z.toJSONSchema(offerCustomerQuery, { target: "draft-7", io: "input" });
  app.get(
    base + "/customer-condition-options",
    {
      config: { openApiResponse: "declared" },
      schema: { querystring: optionsQuery, response: { 200: optionsView } },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, WRITE, async (tx, s) => {
        const { kind, q, currentId } = customerConditionOptionsQuery.parse(
          req.query,
        );
        return {
          currencies: currency.options,
          payment: kind
            ? await listOfferPaymentConditionOptions(tx, s, {
                kind,
                q,
                currentId,
              })
            : null,
        };
      });
    },
  );
  app.get(
    base + "/offer-defaults",
    {
      config: { openApiResponse: "declared" },
      schema: {
        querystring: offerDefaultsQuerySchema,
        response: { 200: offerDefaultsView },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, WRITE, async (tx, s) => {
        const reference = offerCustomerQuery.parse(req.query);
        const partnerId = await offerCustomerPartnerId(tx, s, reference);
        const profile = await customerSalesProfile(tx, s, partnerId);
        const active = profile?.active ? profile : null;
        const deliveryDefaults = configuredDeliveryDefaults(active);
        return {
          ...(deliveryDefaults ? { deliveryDefaults } : {}),
          defaultCurrency: active?.defaultCurrency ?? null,
          defaultPaymentMethodId: active?.defaultPaymentMethodId ?? null,
          defaultPaymentTermId: active?.defaultPaymentTermId ?? null,
          ...(active?.defaultBusinessType
            ? { defaultBusinessType: active.defaultBusinessType }
            : {}),
          ...(profile?.active === false ? { customerArchived: true } : {}),
        };
      });
    },
  );
  const { $schema: _employeeOptions, ...employeeOptions } = z.toJSONSchema(
    customerEmployeeOptions,
    { target: "draft-7" },
  );
  app.get(
    base + "/customer-assignees",
    {
      config: { openApiResponse: "declared" },
      schema: { response: { 200: employeeOptions } },
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, SETTINGS, async (_tx, s) => ({
        items: await customers.customerEmployeeChoices(s),
      }));
    },
  );
  const preferenceSchema = jsonSchema(preference);
  const preferenceRoute = {
    config: { openApiResponse: "declared" as const },
    schema: { response: { 200: preferenceSchema } },
  };
  app.get(
    base + "/customers/list-preference",
    preferenceRoute,
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        READ,
        (tx, s) => readListPreference(tx, s, listId, preference),
        { personal: true },
      );
    },
  );
  app.put(
    base + "/customers/list-preference",
    {
      ...preferenceRoute,
      schema: {
        ...preferenceRoute.schema,
        body: jsonSchema(preference, "input"),
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        READ,
        (tx, s) => writeListPreference(tx, s, listId, preference, req.body),
        { personal: true },
      );
    },
  );
  app.get(
    base + "/customers",
    {
      schema: { querystring: jsonSchema(customers.customerPageQuery, "input") },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req) =>
      inModule(auth, req, READ, (tx, s) =>
        customers.listCustomers(tx, s, req.query),
      ),
  );
  const { $schema: _deliveryDefaultsSchema, ...deliveryDefaultsResponse } =
    z.toJSONSchema(salesDeliveryDefaultsView, { target: "draft-7" });
  app.get(
    base + "/customers/:id/delivery-defaults",
    {
      config: { openApiResponse: "declared" },
      schema: { response: { 200: deliveryDefaultsResponse } },
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, READ, (tx, s, p) =>
        customerDeliveryDefaults(tx, s, id(p.id)),
      );
    },
  );
  app.get(base + "/customers/:id", (req) =>
    inModule(auth, req, READ, (tx, s, p) =>
      customers.customerDetail(tx, s, id(p.id)),
    ),
  );
  app.post(
    base + "/customers",
    {
      schema: { body: jsonSchema(customers.customerCreate, "input") },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req) =>
      inModule(auth, req, WRITE, (tx, s) =>
        customers.createCustomer(tx, s, req.body),
      ),
  );
  app.post(
    base + "/customers/contextual",
    {
      schema: { body: jsonSchema(customers.customerCreate, "input") },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, WRITE, async (tx, scope) => {
        await requireCrmWrite(tx, scope);
        return customers.createCustomer(tx, scope, req.body);
      });
    },
  );
  app.patch(base + "/customers/:id", (req) =>
    inModule(auth, req, WRITE, (tx, s, p) =>
      customers.updateCustomer(tx, s, id(p.id), req.body),
    ),
  );
  app.get(
    base + "/customer-partners",
    {
      config: { openApiResponse: "declared" },
      schema: {
        querystring: jsonSchema(partnerProfileQuery, "input"),
        response: { 200: jsonSchema(partnerProfileChoices) },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, WRITE, (tx, s) =>
        customers.customerPartnerChoices(
          tx,
          s,
          partnerProfileQuery.parse(req.query),
        ),
      );
    },
  );
  app.get(
    base + "/customer-groups",
    {
      schema: {
        querystring: jsonSchema(customers.customerGroupPageQuery, "input"),
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    (req) =>
      inModule(auth, req, READ, (tx, s) =>
        customers.listCustomerGroups(tx, s, req.query),
      ),
  );
  app.post(base + "/customer-groups", (req) =>
    inModule(auth, req, WRITE, (tx, s) =>
      customers.createCustomerGroup(tx, s, req.body),
    ),
  );
  app.patch(base + "/customer-groups/:id", (req) =>
    inModule(auth, req, WRITE, (tx, s, p) =>
      customers.updateCustomerGroup(tx, s, id(p.id), req.body),
    ),
  );
};
