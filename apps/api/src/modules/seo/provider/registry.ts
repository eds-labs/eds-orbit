import type {
  SeoKeywordProvider,
  SeoProviderCapability,
} from "./capabilities.ts";
import { dataForSeoProvider } from "./dataforseo.ts";
import { googleSearchConsoleProvider } from "./google-search-console.ts";

const keywordProviders: readonly SeoKeywordProvider[] = [dataForSeoProvider];

/** Available adapters by capability. Configuration and activation are scoped separately. */
export const seoProviderCapabilityRegistry: readonly {
  id: string;
  capabilities: readonly SeoProviderCapability[];
}[] = [
  { id: googleSearchConsoleProvider.id, capabilities: ["searchPerformance"] },
  ...keywordProviders.map(({ id, capabilities }) => ({ id, capabilities })),
];

export function seoKeywordProvider(id: string): SeoKeywordProvider | undefined {
  return keywordProviders.find((provider) => provider.id === id);
}
