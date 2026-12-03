import type { LinkTypeDef } from "../../platform/links/types.ts";
import { READ } from "./permissions.ts";

const partner: LinkTypeDef = {
  label: { en: "Business partner", de: "Geschäftspartner" },
  linkPermission: READ,
  async resolve(tx, scope, ids) {
    const rows = await tx.financeCounterparty.findMany({
      where: {
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        id: { in: [...ids] },
      },
      select: { id: true, name: true },
    });
    return new Map(
      rows.map((row) => [
        row.id,
        {
          title: row.name,
          href: `/p/${scope.projectId}/crm/partners?partner=${row.id}`,
          sensitive: true,
        },
      ]),
    );
  },
};

export const crmLinkTypes = { partner };
