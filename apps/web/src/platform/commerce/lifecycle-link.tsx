"use client";

import { useWorkspace } from "@/components/workspace-context";
import { Badge } from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";

export function CommerceLifecycleLink({ kind, recordId }: {
  kind: "order" | "shipment" | "return" | "invoice";
  recordId: string;
}) {
  const { project, locale } = useWorkspace();
  const { hrefOf, modules, features } = useShell();
  const commerce = modules.find(module => module.id === "commerce");
  const enabled = features?.commerceOrderImport && commerce?.enabled && ["owner", "editor"].includes(commerce.access ?? project.role ?? "");
  const path = enabled ? `/projects/${project.id}/commerce/lifecycle-context/${kind}/${recordId}` : null;
  const context = useResource<{ items: { id: string; channelId: string; channelName: string; externalOrderNumber: string; receiptId: string | null; importStatus: string | null }[] }>(
    path,
  );
  if (!enabled || context.path !== path || context.error || !context.data?.items.length) return null;
  const label = locale === "de" ? "E-Commerce-Herkunft" : "E-commerce source";
  const statusText: Record<string, [string, string]> = {
    accepted: ["Eingegangen", "Received"], needs_review: ["Klärung erforderlich", "Needs clarification"],
    draft_created: ["Entwurf angelegt", "Draft created"], failed: ["Fehlgeschlagen", "Failed"], superseded: ["Ersetzt", "Superseded"],
  };
  return <ul aria-label={label} className="work-stack">
    {context.data.items.map(item => <li key={item.id}>
      <Badge>{item.channelName}</Badge>{" "}
      {item.receiptId ? <AppLink href={`${hrefOf("commerce-order-imports")}?${new URLSearchParams({ channel: item.channelId, receipt: item.receiptId })}`}>
        {item.externalOrderNumber}
      </AppLink> : <span>{item.externalOrderNumber}</span>}
      {item.importStatus && statusText[item.importStatus] && <> · {statusText[item.importStatus]?.[locale === "de" ? 0 : 1]}</>}
    </li>)}
  </ul>;
}
