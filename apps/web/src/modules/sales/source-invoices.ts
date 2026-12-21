"use client";

import { useWorkspace } from "@/components/workspace-context";
import { useResource } from "@/lib/api";
import type { SalesInvoiceList } from "../../../../../packages/schemas/src/sales-invoice-list";
import { financePath } from "./api";

type Source = { orderId: string } | { deliveryId: string };
type InvoiceFilter = { documentStatus?: "draft" | "issued" };

export function useSourceInvoices(source: (Source & InvoiceFilter) | null) {
  const { project } = useWorkspace();
  const query = new URLSearchParams({ pageSize: "100" });
  if (source) {
    if ("orderId" in source) query.set("orderId", source.orderId);
    else query.set("deliveryId", source.deliveryId);
    if (source.documentStatus) query.set("documentStatus", source.documentStatus);
  }
  const path = source ? `${financePath(project.id)}/sales/invoices?${query}` : null;
  const resource = useResource<SalesInvoiceList>(path);
  const error = path && resource.errorPath === path ? resource.error : null;
  const data = path && resource.path === path && !resource.loading
    ? resource.data
    : null;
  return {
    items: data?.items,
    total: data?.total,
    loading: Boolean(path && !data && !error),
    error,
    refresh: resource.refresh,
  };
}
