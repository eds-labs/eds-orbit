"use client";

import { useMemo } from "react";
import { Button } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import type { StudioLayout } from "../../../../../packages/studio/src/layout.ts";
import { planStudioLayoutUpdate } from "../../../../../packages/studio/src/layout-updates.ts";

export function StudioLayoutUpdateAction({
  viewKey,
  layout,
  locale,
  disabled,
  onApply,
}: {
  viewKey: string;
  layout: StudioLayout;
  locale: Locale;
  disabled?: boolean;
  onApply: (layout: StudioLayout) => void;
}) {
  const proposal = useMemo(
    () => planStudioLayoutUpdate(viewKey, layout, locale),
    [viewKey, layout, locale],
  );
  if (proposal.status === "current") return null;
  const german = locale === "de";
  if (proposal.status === "blocked") {
    return (
      <p role="status">
        {german
          ? "Die Layoutaktualisierung ist mit der aktuellen Anordnung nicht möglich. Prüfe das Layout."
          : "This layout cannot be updated in its current configuration. Check the layout."}
      </p>
    );
  }
  return (
    <Button
      type="button"
      variant="outline"
      disabled={disabled}
      onClick={() => onApply(proposal.layout)}
    >
      {german ? "Layout aktualisieren" : "Update layout"}
    </Button>
  );
}
