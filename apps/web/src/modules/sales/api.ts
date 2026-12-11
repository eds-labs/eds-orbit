export const financePath = (projectId: string) =>
  `/projects/${projectId}/finance`;

export const salesOrdersResume = "resumeOrders";

export function orderDraftHref(
  recordHref: string,
  mode: "create" | "edit",
  orderId?: string,
  resume = true,
) {
  const params = new URLSearchParams({ kind: "order", mode });
  if (orderId) params.set("id", orderId);
  if (resume) params.set(salesOrdersResume, "1");
  return `${recordHref}?${params}`;
}
