import type { LinkTypeDef } from "../../platform/links/types.ts";
import { READ } from "./permissions.ts";

const partnerLinkSources = new Set([
  "work.task",
  "support.ticket",
  "collaboration.session",
]);

const partner: LinkTypeDef = {
  label: { en: "Business partner", de: "Geschäftspartner" },
  linkPermission: READ,
  acceptsPair: ({ source, target, relation }) =>
    partnerLinkSources.has(source.type) &&
    target.type === "crm.partner" &&
    relation === "relates_to",
  hideUnresolved: true,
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
