import { advancedSeoCapabilities } from "../advanced-contract.ts";
import { DATAFORSEO } from "./dataforseo.ts";
import type {
  SeoKeywordProvider,
  SeoProviderCapability,
} from "./capabilities.ts";
import { dataForSeoProvider } from "./dataforseo.ts";
import type { SeoCompetitiveProvider } from "./competitive.ts";
import { dataForSeoCompetitiveProvider } from "./dataforseo-competitive.ts";
import { googleSearchConsoleProvider } from "./google-search-console.ts";

const competitiveProviders: readonly SeoCompetitiveProvider[] = [
  dataForSeoCompetitiveProvider,
];
const keywordProviders: readonly SeoKeywordProvider[] = [dataForSeoProvider];

/** Available adapters by capability. Configuration and activation are scoped separately. */
export const seoProviderCapabilityRegistry: readonly {
  id: string;
  capabilities: readonly SeoProviderCapability[];
}[] = [
  { id: googleSearchConsoleProvider.id, capabilities: ["searchPerformance"] },
  ...Array.from(
    new Set(
      [...keywordProviders, ...competitiveProviders].map(
        (provider) => provider.id,
      ),
    ),
    (id) => ({
      id,
      capabilities: [...keywordProviders, ...competitiveProviders]
        .filter((provider) => provider.id === id)
        .flatMap<SeoProviderCapability>((provider) => [...provider.capabilities])
        .concat(id === DATAFORSEO ? [...advancedSeoCapabilities] : []),
    }),
  ),
];

export function seoKeywordProvider(id: string): SeoKeywordProvider | undefined {
  return keywordProviders.find((provider) => provider.id === id);
}

export function seoCompetitiveProvider(
  id: string,
): SeoCompetitiveProvider | undefined {
  return competitiveProviders.find((provider) => provider.id === id);
}
