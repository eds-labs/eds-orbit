export const resumeOffers = "resumeOffers";

export function offerRecordHref(
  href: string,
  options: {
    id?: string;
    mode?: "create" | "edit" | "open";
    workId?: string;
    resume?: boolean;
  },
) {
  const params = new URLSearchParams({ kind: "offer" });
  if (options.id) params.set("id", options.id);
  if (options.mode) params.set("mode", options.mode);
  if (options.workId) params.set("work", options.workId);
  if (options.resume) params.set(resumeOffers, "1");
  return `${href}?${params}`;
}

export function offerQuickHref(href: string, id: string, editing = false) {
  const params = new URLSearchParams({
    quickOffer: id,
    [resumeOffers]: "1",
  });
  if (editing) params.set("offerMode", "edit");
  return `${href}?${params}`;
}
