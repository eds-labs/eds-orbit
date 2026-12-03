import { z } from "zod";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { searchPartnerIdentities } from "../crm/contract.ts";
import { inModule } from "./http.ts";
import { READ, WRITE } from "./permissions.ts";
import * as customers from "./customer-master.ts";

export const customerMasterRoutes: RoutesContribution = ({ app, auth }) => {
  const base = "/api/projects/:projectId/sales";
  const id = (value: string | undefined) => z.uuid().parse(value);
  app.get(base + "/customers", (req) =>
    inModule(auth, req, READ, (tx, s) =>
      customers.listCustomers(tx, s, req.query),
    ),
  );
  app.get(base + "/customers/:id", (req) =>
    inModule(auth, req, READ, (tx, s, p) =>
      customers.customerDetail(tx, s, id(p.id)),
    ),
  );
  app.post(base + "/customers", (req) =>
    inModule(auth, req, WRITE, (tx, s) =>
      customers.createCustomer(tx, s, req.body),
    ),
  );
  app.patch(base + "/customers/:id", (req) =>
    inModule(auth, req, WRITE, (tx, s, p) =>
      customers.updateCustomer(tx, s, id(p.id), req.body),
    ),
  );
  app.get(base + "/customer-partners", (req) =>
    inModule(auth, req, WRITE, async (tx, s) => {
      const { q } = z
        .strictObject({ q: z.string().trim().max(160).min(1) })
        .parse(req.query);
      return { items: await searchPartnerIdentities(tx, s, q) };
    }),
  );
  app.get(base + "/customer-groups", (req) =>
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
