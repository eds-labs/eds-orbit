import type { ConnectionProvider } from "../../../platform/connections/connections.ts";
import { DomainError } from "../../../platform/shared.ts";
import { dataForSeoCredentialsSchema } from "./dataforseo.ts";

export const dataForSeoAccountProvider = "seo.account.dataforseo";
export const dataForSeoAccountPurpose = "seo_keyword_research";

export function parseDataForSeoCredentials(raw: string) {
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new DomainError("SEO_PROVIDER_INVALID_CREDENTIALS", 422);
  }
  const parsed = dataForSeoCredentialsSchema.safeParse(payload);
  if (!parsed.success) {
    throw new DomainError("SEO_PROVIDER_INVALID_CREDENTIALS", 422);
  }
  return parsed.data;
}

export const dataForSeoConnectionProvider: ConnectionProvider = {
  scopes: ["project"],
  purposes: [dataForSeoAccountPurpose],
  managedByModule: true,
  category: "analytics",
  label: { en: "DataForSEO", de: "DataForSEO" },
  checkUnsupported: "SEO_PROVIDER_CHECK_IN_MODULE",
  secretFields: [
    { key: "login", label: { en: "API login", de: "API-Login" } },
    {
      key: "password",
      label: { en: "API password", de: "API-Passwort" },
      secret: true,
    },
  ],
  validateSecret: parseDataForSeoCredentials,
};
