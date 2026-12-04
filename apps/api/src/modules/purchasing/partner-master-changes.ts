import type {
  BusinessPartnerExtension,
  PartnerChangeSource,
} from "../../platform/modules/business-partner-extension.ts";
import { moduleActive } from "../../platform/modules/enforcement.ts";
import { effectiveRole } from "../../platform/tenancy/module-roles.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { READ } from "./permissions.ts";

const operations = {
  "purchasing.supplier.created": "create_purchasing_supplier",
  "purchasing.supplier.updated": "update_purchasing_supplier",
  "purchasing.supplier.legacy_number_assigned": "assign_supplier_legacy_number",
} satisfies PartnerChangeSource["operations"];

export const purchasingSupplierChanges: NonNullable<
  BusinessPartnerExtension["changeSource"]
> = async (tx, scope, partnerId) => {
  const role = effectiveRole(scope, "purchasing");
  if (
    role === "none" ||
    !can({ role }, READ) ||
    !(await moduleActive(tx, scope, "purchasing"))
  )
    return null;
  const profile = await tx.purchasingSupplier.findFirst({
    where: {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      partnerId,
    },
    select: { id: true },
  });
  return profile ? { resourceId: profile.id, operations } : null;
};
