import { advancedSeoCapabilities } from "./advanced-contract.ts";
import { seoLicense } from "./seo-licensing.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  connectionsEnabled,
  grantedConnections,
  connectionSecret,
} from "../../platform/connections/central.ts";
import {
  createProjectConnection,
  withProjectSecret,
} from "../../platform/connections/project-secrets.ts";
import { audit, DomainError } from "../../shared.ts";
import { requireSeoAccess } from "./gate.ts";
import { seoSite } from "./intelligence-store.ts";
import type { KeywordProviderInput } from "./keyword-contract.ts";
import { SEO_MANAGE } from "./permissions.ts";
import {
  DATAFORSEO,
  GOOGLE_SEARCH_CONSOLE,
  dataForSeoAccountProvider,
  dataForSeoAccountPurpose,
  dataForSeoMarkets,
  parseDataForSeoCredentials,
  seoKeywordOperations,
  seoCompetitiveProvider,
} from "./provider/index.ts";

const moduleId = "seo";

async function dataConnection(tx: DbTx, scope: Scope) {
  const entries = await grantedConnections(tx, scope, {
    module: moduleId,
    provider: dataForSeoAccountProvider,
    purpose: dataForSeoAccountPurpose,
  });
  const ids = entries
    .filter(
      ({ connection, grant }) =>
        connection.scope === "project" &&
        grant.purposes.includes(dataForSeoAccountPurpose) &&
        grant.modules.includes(moduleId),
    )
    .map(({ connection }) => connection.id);
  if (!ids.length) return null;
  return tx.connection.findFirst({
    where: {
      id: { in: ids },
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      revokedAt: null,
    },
    orderBy: { id: "asc" },
  });
}

export async function keywordConnection(
  tx: DbTx,
  scope: Scope,
  withSecret = false,
) {
  const connection = await dataConnection(tx, scope);
  if (
    !connection ||
    (connection.config as { enabled?: boolean }).enabled !== true
  )
    throw new DomainError("SEO_KEYWORD_PROVIDER_DISABLED", 409);
  const active = await tx.connectionSecret.findFirst({
    where: { connectionId: connection.id, state: "active" },
    select: { version: true },
  });
  if (!active)
    throw new DomainError("SEO_KEYWORD_PROVIDER_CREDENTIALS_REQUIRED", 409);
  const raw = withSecret ? await connectionSecret(tx, connection.id) : null;
  return {
    id: connection.id,
    version: active.version,
    credentials: raw === null ? null : parseDataForSeoCredentials(raw),
  };
}

export async function listKeywordProviders(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
) {
  const license = seoLicense(await requireSeoAccess(tx, scope, SEO_MANAGE));
  const site = await seoSite(tx, scope, websiteId);
  const connection = await dataConnection(tx, scope);
  const gsc = site.properties.some(
    ({ provider }) => provider === GOOGLE_SEARCH_CONSOLE,
  );
  return {
    items: [
      {
        id: GOOGLE_SEARCH_CONSOLE,
        enabled: gsc,
        connected: gsc,
        capabilities: ["searchPerformance"],
      },
      {
        id: DATAFORSEO,
        enabled:
          (connection?.config as { enabled?: boolean } | undefined)?.enabled ===
          true,
        connected: Boolean(connection),
        capabilities: [
          ...(license.professional ? seoKeywordOperations : []),
          ...(license.professional ? seoCompetitiveProvider(DATAFORSEO)?.capabilities ?? [] : []),
          ...(license.advanced ? advancedSeoCapabilities : []),
        ],
        markets: Object.entries(dataForSeoMarkets).map(
          ([country, { languages }]) => ({ country, languages }),
        ),
      },
    ],
  };
}

export async function saveKeywordProvider(
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  input: KeywordProviderInput,
) {
  await requireSeoAccess(tx, scope, SEO_MANAGE);
  await seoSite(tx, scope, websiteId);
  if (!connectionsEnabled())
    throw new DomainError("SEO_KEYWORD_CONNECTIONS_DISABLED", 409);
  const existing = await dataConnection(tx, scope);
  const secret =
    input.login && input.password
      ? JSON.stringify(
          parseDataForSeoCredentials(
            JSON.stringify({ login: input.login, password: input.password }),
          ),
        )
      : undefined;
  if (existing) {
    await withProjectSecret(
      scope,
      { moduleId, connectionId: existing.id },
      async () => ({
        result: null,
        config: { enabled: input.enabled },
        secret,
      }),
    );
  } else if (secret) {
    await createProjectConnection(scope, {
      moduleId,
      provider: dataForSeoAccountProvider,
      label: "DataForSEO",
      config: { enabled: input.enabled },
      secret,
      purposes: [dataForSeoAccountPurpose],
    });
  } else if (input.enabled) {
    throw new DomainError("SEO_KEYWORD_PROVIDER_CREDENTIALS_REQUIRED", 409);
  }
  await audit(tx, scope, "seo.keyword_provider_saved", websiteId, {
    provider: DATAFORSEO,
    enabled: input.enabled,
    credentialsChanged: Boolean(secret),
  });
  return {
    id: DATAFORSEO,
    enabled: input.enabled,
    connected: Boolean(existing || secret),
  };
}
