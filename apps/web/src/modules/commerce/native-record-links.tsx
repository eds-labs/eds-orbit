"use client";

import { useWorkspace } from "@/components/workspace-context";
import { useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";

type Target = { kind: "shipment" | "return" | "invoice"; id: string; label: string };

export function CommerceNativeRecordLinks({ orderRef }: { orderRef: string | null }) {
  const { project, locale } = useWorkspace();
  const { hrefOf } = useShell();
  const path = orderRef ? `/projects/${project.id}/commerce/order-imports/${orderRef}/native-records` : null;
  const resource = useResource<{ items: Target[] }>(path);
  if (resource.path !== path || resource.error || !resource.data?.items.length) return null;
  const targets = {
    shipment: { de: "Sendung", en: "Shipment", route: "logistics", query: (id: string) => ({ view: "shipments", shipment: id }) },
    return: { de: "Retoure", en: "Return", route: "logistics", query: (id: string) => ({ view: "returns", return: id }) },
    invoice: { de: "Rechnung", en: "Invoice", route: "finance.invoices", query: (id: string) => ({ invoice: id }) },
  };
  return <ul className="work-stack" aria-label={locale === "de" ? "Verknüpfte ERP-Vorgänge" : "Linked ERP records"}>
    {resource.data.items.map(row => {
      const target = targets[row.kind];
      return <li key={`${row.kind}:${row.id}`}>
        <AppLink href={`${hrefOf(target.route)}?${new URLSearchParams(target.query(row.id))}`}>{target[locale]} · {row.label}</AppLink>
      </li>;
    })}
  </ul>;
}
