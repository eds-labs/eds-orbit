import type { ModuleContributions } from "../../platform/modules/contributions.ts";
import { DomainError } from "../../shared.ts";
import {
  acceptRepresentativeEvent,
  acceptRepresentativeNativeEvents,
  resolveAssignmentForRelease,
} from "./contract.ts";
import { projectFrozenReference } from "./frozen-order-reference.ts";
import { routes } from "./routes.ts";

export const representativesContributions: ModuleContributions = {
  unavailableCode: "REPRESENTATIVES_DISABLED",
  routes,
  businessPartnerExtension: {
    async assertUnreferenced(tx, { workspaceId, projectId }, id) {
      const row = await tx.representativeAssignmentRevision.findFirst({
        where: {
          workspaceId,
          projectId,
          OR: [{ customerId: id }, { representativeId: id }],
        },
        select: { id: true },
      });
      if (row) throw new DomainError("PARTNER_MASTER_IN_USE", 409);
    },
  },
  representatives: {
    projectFrozenReference,
    resolveAssignmentForRelease,
    acceptRepresentativeEvent,
    acceptRepresentativeNativeEvents,
  },
};
