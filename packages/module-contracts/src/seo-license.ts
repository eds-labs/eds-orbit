export type SeoTier = "basic" | "professional" | "advanced";

/** Signed grants from before AP04 retain their Professional capabilities. */
export function seoCapabilityTier(
  mode: "internal" | "licensed" | undefined,
  features: Readonly<Record<string, boolean>> | undefined,
): SeoTier {
  if (mode !== "licensed" || features?.seoAdvanced === true) return "advanced";
  return features?.seoProfessional === false ? "basic" : "professional";
}
