export const studioTitle = { en: "Orbit Studio", de: "Orbit Studio" } as const;

export function studioProjectHref(projectId: string): string {
  return `/p/${encodeURIComponent(projectId)}/studio`;
}

export function studioReturnHref(
  projectId: string,
  value: string | null,
): string {
  const fallback = studioProjectHref(projectId);
  const scope = encodeURIComponent(projectId);
  const settings = `/manage/p/${scope}/modules/sales/process-profiles`;
  if (
    !value ||
    (!value.startsWith(`/p/${scope}/`) &&
      value.split(/[?#]/u, 1)[0] !== settings) ||
    /[\\\u0000-\u0020]/u.test(value)
  ) {
    return fallback;
  }
  const normalized = new URL(value, "https://orbit.local");
  const path = normalized.pathname;
  return path === settings ||
    (path.startsWith(`/p/${scope}/`) &&
      path !== fallback &&
      !path.startsWith(`${fallback}/`))
    ? `${path}${normalized.search}${normalized.hash}`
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
