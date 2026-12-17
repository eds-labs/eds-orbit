export const financePath = (projectId: string) =>
  `/projects/${projectId}/finance`;

export const salesOrdersResume = "resumeOrders";
export const salesOrdersVisit = "ordersVisit";
export const salesBacklogResume = "resumeBacklog";

export function orderProcurementHref(
  recordHref: string,
  orderId: string,
  lineId: string,
  resumeBacklog = false,
) {
  const params = new URLSearchParams({
    kind: "order",
    id: orderId,
    procurementLine: lineId,
  });
  if (resumeBacklog) params.set(salesBacklogResume, "1");
  return `${recordHref}?${params}`;
}

export function orderListResumeHref(listHref: string, visit?: string | null) {
  const params = new URLSearchParams({ [salesOrdersResume]: "1" });
  if (visit) params.set(salesOrdersVisit, visit);
  return `${listHref}?${params}`;
}

export function orderDraftHref(
  recordHref: string,
  mode: "create" | "edit",
  orderId?: string,
  resume = true,
  workId?: string,
  directSale = false,
  visit?: string | null,
) {
  const params = new URLSearchParams({ kind: "order", mode });
  if (orderId) params.set("id", orderId);
  if (workId) params.set("work", workId);
  if (directSale) params.set("directSale", "1");
  if (resume) {
    params.set(salesOrdersResume, "1");
    if (visit) params.set(salesOrdersVisit, visit);
  }
  return `${recordHref}?${params}`;
}
