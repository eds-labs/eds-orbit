import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  crmPartnerTaxIdentifiersPatch,
  type CrmPartnerTaxIdentifiers,
} from "../../../../../packages/schemas/src/crm-partner-tax-identifiers.ts";
import { audit, DomainError } from "../../shared.ts";

const taxFields = {
  vatCountryCode: true,
  vatNumber: true,
  nationalCountryCode: true,
  nationalTaxNumber: true,
  version: true,
} as const;

const emptyTaxFields = {
  vatCountryCode: null,
  vatNumber: null,
  nationalCountryCode: null,
  nationalTaxNumber: null,
  version: 0,
};

function view(row: {
  vatCountryCode: string | null;
  vatNumber: string | null;
  nationalCountryCode: string | null;
  nationalTaxNumber: string | null;
  version: number;
}): CrmPartnerTaxIdentifiers {
  return {
    version: row.version,
    vatId:
      row.vatCountryCode && row.vatNumber
        ? { countryCode: row.vatCountryCode, number: row.vatNumber }
        : null,
    nationalTaxNumber:
      row.nationalCountryCode && row.nationalTaxNumber
        ? {
            countryCode: row.nationalCountryCode,
            number: row.nationalTaxNumber,
          }
        : null,
  };
}

function partnerScope(scope: Scope, partnerId: string) {
  return {
    workspaceId: scope.workspaceId,
    projectId: scope.projectId,
    partnerId,
  };
}

async function requirePartner(tx: DbTx, scope: Scope, id: string) {
  const partner = await tx.financeCounterparty.findFirst({
    where: { workspaceId: scope.workspaceId, projectId: scope.projectId, id },
    select: { blockedAt: true },
  });
  if (!partner) throw new DomainError("PARTNER_NOT_FOUND", 404);
  return partner;
}

export async function readPartnerTaxIdentifiers(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
): Promise<CrmPartnerTaxIdentifiers> {
  await requirePartner(tx, scope, partnerId);
  const row = await tx.crmPartnerTaxIdentifiers.findFirst({
    where: partnerScope(scope, partnerId),
    select: taxFields,
  });
  return view(row ?? emptyTaxFields);
}

export async function updatePartnerTaxIdentifiers(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
  raw: unknown,
): Promise<CrmPartnerTaxIdentifiers> {
  const input = crmPartnerTaxIdentifiersPatch.parse(raw);
  const partner = await requirePartner(tx, scope, partnerId);
  if (partner.blockedAt) throw new DomainError("PARTNER_BLOCKED", 409);
  const where = partnerScope(scope, partnerId);
  const existing = await tx.crmPartnerTaxIdentifiers.findFirst({
    where,
    select: taxFields,
  });
  const current = existing ?? emptyTaxFields;
  if (input.version !== current.version)
    throw new DomainError("VERSION_CONFLICT", 409);

  const changes = {
    ...(input.vatId !== undefined
      ? {
          vatCountryCode: input.vatId?.countryCode ?? null,
          vatNumber: input.vatId?.number ?? null,
        }
      : {}),
    ...(input.nationalTaxNumber !== undefined
      ? {
          nationalCountryCode: input.nationalTaxNumber?.countryCode ?? null,
          nationalTaxNumber: input.nationalTaxNumber?.number ?? null,
        }
      : {}),
  };
  const changedFields = (
    Object.keys(changes) as (keyof typeof changes)[]
  ).filter((key) => changes[key] !== current[key]);
  if (!changedFields.length) return view(current);

  const version = current.version + 1;
  const updated = existing
    ? await tx.crmPartnerTaxIdentifiers.updateMany({
        where: { ...where, version: current.version },
        data: { ...changes, version },
      })
    : await tx.crmPartnerTaxIdentifiers.createMany({
        data: { ...where, ...changes, version },
        skipDuplicates: true,
      });
  if (updated.count !== 1) throw new DomainError("VERSION_CONFLICT", 409);
  await audit(tx, scope, "crm.partner.tax_identifiers_updated", partnerId, {
    fields: changedFields,
    version,
  });
  return view({ ...current, ...changes, version });
}
