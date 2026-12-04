import { Prisma, scoped } from "../../../../../packages/db/src/index.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { registerPartnerNumberingRoutes } from "../../platform/modules/partner-numbering.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { SETTINGS } from "./permissions.ts";

export const supplierNumberingRoutes: RoutesContribution = ({ app, auth }) => {
  registerPartnerNumberingRoutes(
    app,
    "/api/projects/:projectId/purchasing/supplier-numbering",
    {
      counter: Prisma.sql`"PurchasingSupplierNumber"`,
      profiles: Prisma.sql`"PurchasingSupplier"`,
      configAction: "purchasing.supplier_numbering.configured",
      assignmentAction: "purchasing.supplier.legacy_number_assigned",
    },
    async (request, work) => {
      const { projectId } = request.params as { projectId: string };
      const scope = await scopeFor(auth, request, projectId, SETTINGS);
      return scoped(scope.workspaceId, scope.projectId, async (tx) => {
        await assertModuleEnabled(tx, scope, "purchasing");
        return work(tx, scope);
      });
    },
  );
};
