export type PartnerStatus = "" | "active" | "blocked";
export type PartnerView = "all" | "customer" | "supplier" | "multiple" | "blocked";

export function partnerTableDefaults(values: Readonly<Record<string, unknown>>): {
  q: string;
  view: PartnerView;
  status: PartnerStatus;
} {
  const role = values.role;
  const status = values.status;
  return {
    q: typeof values.q === "string" ? values.q : "",
    view: (role === "customer" || role === "supplier" || role === "multiple"
      ? role
      : status === "blocked" ? "blocked" : "all"),
    status: (status === "active" || status === "blocked" ? status : ""),
  };
}
