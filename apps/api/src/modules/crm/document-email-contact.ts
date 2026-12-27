import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { requireModule } from "./gate.ts";
import { partnerMasterDetail } from "./partner-master.ts";
import { READ } from "./permissions.ts";

const email = z.email().max(254);

export async function suggestDocumentEmailForPartner(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  purpose?: "purchasing" | "accounting",
  requirePurpose = false,
) {
  const crm = moduleScope(scope, "crm");
  authorize(crm, READ);
  await requireModule(tx, crm);
  const partner = await partnerMasterDetail(tx, crm, partnerId);
  if (partner.blockedAt) return undefined;

  const eligible = partner.contacts.flatMap((contact) => {
    if (contact.preferredChannel && contact.preferredChannel !== "email") return [];
    const value = email.safeParse(contact.email);
    return value.success ? [{ ...contact, email: value.data }] : [];
  });
  function unique(candidates: typeof eligible) {
    const addresses = new Set(candidates.map(({ email }) => email.toLowerCase()));
    return addresses.size === 1 ? candidates[0]?.email : undefined;
  }
  const purposeful = eligible.filter(({ kind }) => kind === purpose);
  if (purposeful.length)
    return unique(purposeful.filter(({ preferred }) => preferred)) ?? unique(purposeful);
  if (requirePurpose && purpose) return undefined;
  return unique(eligible.filter(({ kind, preferred }) => kind === "general" && preferred));
}
