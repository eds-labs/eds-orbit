export const studioTitle = { en: "Orbit Studio", de: "Orbit Studio" } as const;

export function studioProjectHref(projectId: string): string {
  return `/p/${encodeURIComponent(projectId)}/studio`;
}

export function studioReturnHref(
  projectId: string,
  value: string | null,
): string {
  const fallback = studioProjectHref(projectId);
  if (
    !value ||
    !value.startsWith(`/p/${encodeURIComponent(projectId)}/`) ||
    /[\\\u0000-\u0020]/u.test(value)
  ) {
    return fallback;
  }
  const normalized = new URL(value, "https://orbit.local");
  return normalized.pathname.startsWith(
    `/p/${encodeURIComponent(projectId)}/`,
  ) &&
    normalized.pathname !== fallback &&
    !normalized.pathname.startsWith(`${fallback}/`)
    ? `${normalized.pathname}${normalized.search}${normalized.hash}`
    : fallback;
}

export function studioViewHref(
  projectId: string,
  viewKey: string,
  returnTo?: string,
): string {
  const path = `${studioProjectHref(projectId)}/${encodeURIComponent(viewKey)}`;
  return returnTo ? `${path}?${new URLSearchParams({ returnTo })}` : path;
}

export function studioPersonalViewHref(
  projectId: string,
  viewKey: string,
  returnTo?: string,
): string {
  const values = new URLSearchParams({ personal: "1" });
  if (returnTo) values.set("returnTo", returnTo);
  return `${studioViewHref(projectId, viewKey)}?${values}`;
}
