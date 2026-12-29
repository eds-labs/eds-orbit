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
  const enabled = features?.commerceOrderLifecycle && commerce?.enabled && ["owner", "editor"].includes(commerce.access ?? project.role ?? "");
  const context = useResource<{ items: { id: string; channelId: string; channelName: string; externalOrderNumber: string }[] }>(
    enabled ? `/projects/${project.id}/commerce/lifecycle-context/${kind}/${recordId}` : null,
  );
  if (!enabled || !context.data?.items.length) return null;
  const label = locale === "de" ? "Bestellabwicklung" : "Order follow-up";
  const focus = kind === "return" ? "return" : kind === "invoice" ? "payment" : undefined;
  return <ul aria-label={label} className="work-stack">
    {context.data.items.map(item => <li key={item.id}>
      <Badge>{item.channelName}</Badge>{" "}
      <AppLink href={`${hrefOf("commerce-order-lifecycle")}?${new URLSearchParams({ channel: item.channelId, ...(focus && { kind: focus }) })}`}>
        {label} · {item.externalOrderNumber}
      </AppLink>
    </li>)}
  </ul>;
}
