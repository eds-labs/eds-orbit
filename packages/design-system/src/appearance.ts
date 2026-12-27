export const appearanceModes = ["light", "dark", "system"] as const;
export type AppearanceMode = (typeof appearanceModes)[number];

export const appearanceStorageKey = "orbit.appearance";

export function appearanceMode(
  value: string | null | undefined,
): AppearanceMode {
  return value === "light" || value === "dark" ? value : "system";
}
