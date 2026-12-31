"use client";

import { type ComponentProps, type ReactNode } from "react";
import { MasterDetailWorkspace } from "@/platform/ui/master-detail-workspace";

const labels = {
  order: ["Order", "Auftrags-Schnellansicht", "Order quick view"],
  offer: ["Offer", "Angebots-Schnellansicht", "Offer quick view"],
  delivery: [
    "Delivery note",
    "Lieferschein-Schnellansicht",
    "Delivery note quick view",
  ],
  invoice: ["Invoice", "Rechnungs-Schnellansicht", "Invoice quick view"],
} as const;

export function SalesQuickWorkspace({
  kind,
  selection,
  fallbackAction,
  locale,
  ...workspace
}: Omit<
  ComponentProps<typeof MasterDetailWorkspace>,
  | "detailLabel"
  | "detailTitle"
  | "dividerLabel"
  | "resizeOnMobile"
  | "mobileDefaultHeight"
  | "controlsInDetail"
> & {
  kind: keyof typeof labels;
  fallbackAction?: ReactNode;
  selection?: { reference: string; customerName?: string | null };
}) {
  const [en, labelDe, labelEn] = labels[kind];
  return (
    <MasterDetailWorkspace
      {...workspace}
      locale={locale}
      detailLabel={locale === "de" ? labelDe : labelEn}
      detailTitle={
        selection && (
          <div className="flex flex-wrap items-center gap-ods-8">
            <span>
              {selection.reference}
              {selection.customerName && <> · {selection.customerName}</>}
            </span>
            {fallbackAction}
          </div>
        )
      }
      dividerLabel={
        locale === "de"
          ? `Höhe der ${labelDe} ändern`
          : `Resize ${en.toLowerCase()} quick view`
      }
      resizeOnMobile
      mobileDefaultHeight={450}
      controlsInDetail
    />
  );
}
