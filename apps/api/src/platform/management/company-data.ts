import { createHmac } from "node:crypto";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  companyDataChange,
  emptyCompanyProfile,
  projectCompanyProfile,
  type ProjectCompanyData,
  type ProjectCompanyProfile,
} from "../../../../../packages/schemas/src/project-company-data.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { audit, canonical, decrypt, DomainError, encrypt } from "../shared.ts";
import { normalizeIban } from "../privacy/iban.ts";

const target = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

// Derive a purpose- and project-specific key so copying ciphertext between
// projects cannot make the receiving project decrypt it.
function profileKey(scope: Scope) {
  return createHmac("sha256", Buffer.from(loadConfig().CREDENTIAL_KEY, "hex"))
    .update(
      `orbit/project-company-data/v1/${scope.workspaceId}/${scope.projectId}`,
    )
    .digest("hex");
}

async function load(tx: DbTx, scope: Scope): Promise<ProjectCompanyData> {
  const project = await tx.project.findFirst({
    where: {
      workspaceId: scope.workspaceId,
      id: scope.projectId,
      kind: "project",
    },
    select: { id: true },
  });
  if (!project) throw new DomainError("NOT_FOUND", 404);
  const row = await tx.projectCompanyData.findUnique({
    where: { workspaceId_projectId: target(scope) },
  });
  if (!row?.encryptedProfile)
    return { version: row?.version ?? 0, profile: null };
  try {
    const value: unknown = JSON.parse(
      decrypt(row.encryptedProfile, profileKey(scope)),
    );
    return {
      version: row.version,
      profile: projectCompanyProfile.parse(value),
    };
  } catch {
    throw new DomainError("COMPANY_DATA_UNAVAILABLE", 500);
  }
}

// Short local account or routing numbers must never appear in full either.
function mask(value: string) {
  return value.length <= 4 ? (value ? "••••" : "") : `•••• ${value.slice(-4)}`;
}

function overview(data: ProjectCompanyData): ProjectCompanyData {
  if (!data.profile) return data;
  return {
    ...data,
    profile: {
      ...data.profile,
      taxNumber: mask(data.profile.taxNumber),
      vatId: mask(data.profile.vatId),
      bankAccounts: data.profile.bankAccounts.map((account) => ({
        ...account,
        accountNumber: mask(account.accountNumber),
        routingCode: mask(account.routingCode),
        bic: mask(account.bic),
      })),
    },
  };
}

/** Document generators use the issuer's display identity without any profile details. */
export async function readCompanyDisplayName(tx: DbTx, scope: Scope) {
  const data = await load(tx, scope);
  return data.profile?.legalName || null;
}

/** Article price previews need the configured jurisdiction, without the company profile. */
export async function readCompanyTaxCountry(tx: DbTx, scope: Scope) {
  const data = await load(tx, scope);
  return data.profile?.address.country || null;
}

export async function readCompanyData(
  tx: DbTx,
  scope: Scope,
  editing: boolean,
) {
  const data = await load(tx, scope);
  return editing ? data : overview(data);
}

function normalize(profile: ProjectCompanyProfile): ProjectCompanyProfile {
  const accounts = profile.bankAccounts.map((account) => {
    if (account.kind === "local") return account;
    const accountNumber = normalizeIban(account.accountNumber);
    if (!accountNumber) throw new DomainError("COMPANY_DATA_INVALID_IBAN");
    return { ...account, accountNumber, routingCode: "" };
  });
  const ids = new Set(accounts.map((account) => account.id));
  if (
    ids.size !== accounts.length ||
    (profile.defaultBankAccountId && !ids.has(profile.defaultBankAccountId))
  ) {
    throw new DomainError("COMPANY_DATA_INVALID_ACCOUNTS");
  }
  const billingAddress = profile.billingAddress;
  return {
    ...profile,
    billingAddress:
      billingAddress && Object.values(billingAddress).some(Boolean)
        ? billingAddress
        : null,
    bankAccounts: accounts,
  };
}

export async function saveCompanyData(tx: DbTx, scope: Scope, raw: unknown) {
  const parsed = companyDataChange.safeParse(raw);
  if (!parsed.success) throw new DomainError("COMPANY_DATA_INVALID");
  const profile = normalize(parsed.data.profile);
  const current = await load(tx, scope);
  if (current.version !== parsed.data.version) {
    throw new DomainError("COMPANY_DATA_CONFLICT", 409);
  }
  const previous = current.profile ?? emptyCompanyProfile;
  const fields = (
    Object.keys(profile) as Array<keyof ProjectCompanyProfile>
  ).filter((field) => canonical(profile[field]) !== canonical(previous[field]));
  if (!fields.length) return overview(current);

  const version = current.version + 1;
  const cleared = canonical(profile) === canonical(emptyCompanyProfile);
  const encryptedProfile = cleared
    ? null
    : encrypt(JSON.stringify(profile), profileKey(scope));
  const where = target(scope);
  const result =
    current.version === 0
      ? await tx.projectCompanyData.createMany({
          data: { ...where, version, encryptedProfile },
          skipDuplicates: true,
        })
      : await tx.projectCompanyData.updateMany({
          where: { ...where, version: current.version },
          data: { version, encryptedProfile },
        });
  if (result.count !== 1) throw new DomainError("COMPANY_DATA_CONFLICT", 409);

  await audit(tx, scope, "project_company_data.update", scope.projectId, {
    fields,
    version,
  });
  return overview({ version, profile: cleared ? null : profile });
}
