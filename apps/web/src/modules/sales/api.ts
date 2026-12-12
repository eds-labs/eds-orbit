export const financePath = (projectId: string) =>
  `/projects/${projectId}/finance`;

export const salesOrdersResume = "resumeOrders";
export const salesBacklogResume = "resumeBacklog";

export function orderDraftHref(
  recordHref: string,
  mode: "create" | "edit",
  orderId?: string,
  resume = true,
  workId?: string,
) {
  const params = new URLSearchParams({ kind: "order", mode });
  if (orderId) params.set("id", orderId);
  if (workId) params.set("work", workId);
  if (resume) params.set(salesOrdersResume, "1");
  return `${recordHref}?${params}`;
}
