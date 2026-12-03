import type { Locale } from "./i18n";

/** Use effective countries so a saved source approval cannot imply a revoked supplier approval. */
export function sourceDropshippingSummary(
  policy: { enabled: boolean; effectiveCountries: string[] } | undefined,
  locale: Locale,
) {
  if (!policy?.enabled) return null;
  return policy.effectiveCountries.length
    ? `Dropshipping: ${policy.effectiveCountries.join(", ")}`
    : locale === "de"
      ? "Dropshipping derzeit nicht freigegeben"
      : "Dropshipping currently unavailable";
}
