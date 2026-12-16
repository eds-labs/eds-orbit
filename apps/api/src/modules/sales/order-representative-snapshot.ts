import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { FrozenSalesRepresentativeReference } from "../../../../../packages/schemas/src/sales-representative-reference.ts";
import { registeredRepresentativesContract } from "../../platform/modules/contributions.ts";
import { requirePartnerIdentity } from "../crm/contract.ts";

export async function freezeOrderRepresentative(
  tx: DbTx,
  s: Scope,
  partnerId: string,
  at: Date,
): Promise<FrozenSalesRepresentativeReference> {
  const contract = registeredRepresentativesContract();
  if (!contract) return { status: "unavailable" };
  const result = await contract.resolveAssignmentForRelease(
    tx,
    s,
    partnerId,
    at,
  );
  if (result.status !== "assigned") return { status: result.status };
  const { id, representativeId, revision, ruleKey, ruleVersion } =
    result.assignment;
  const { name } = await requirePartnerIdentity(tx, s, representativeId);
  return {
    status: "assigned",
    assignmentRevisionId: id,
    representativeId,
    representativeName: name,
    revision,
    ruleKey,
    ruleVersion,
  };
}
