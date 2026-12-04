import type {
  BusinessPartnerExtension,
  PartnerChangeSource,
} from "../../platform/modules/business-partner-extension.ts";
import { moduleActive } from "../../platform/modules/enforcement.ts";
import { effectiveRole } from "../../platform/tenancy/module-roles.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { READ } from "./permissions.ts";

const operations = {
  "sales.customer_profile.created": "create_sales_customer",
  "sales.customer_profile.updated": "update_sales_customer",
  "sales.customer_profile.legacy_number_assigned": "assign_sales_legacy_number",
} satisfies PartnerChangeSource["operations"];

export const salesCustomerChanges: NonNullable<
  BusinessPartnerExtension["changeSource"]
> = async (tx, scope, partnerId) => {
  const role = effectiveRole(scope, "sales");
  if (
    role === "none" ||
    !can({ role }, READ) ||
    !(await moduleActive(tx, scope, "sales"))
  )
    return null;
  const profile = await tx.salesCustomerProfile.findFirst({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      partnerId,
    },
    select: { id: true },
  });
  return profile ? { resourceId: profile.id, operations } : null;
};
