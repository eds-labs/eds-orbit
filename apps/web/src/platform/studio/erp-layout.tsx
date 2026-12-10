"use client";

import { useMemo } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  validateStudioLayout,
  type StudioLayout,
  type StudioView,
} from "../../../../../packages/studio/src/layout.ts";
import type { StudioProfileResolution } from "../../../../../packages/studio/src/profile.ts";
import { studioDetailPath } from "./api";
import { studioPersonalViewHref, studioViewHref } from "./paths";
import { StudioProfileSource, useProfiledStudioPath } from "./profile-runtime";

type ActiveErpLayout = {
  layout: unknown;
  source: "standard" | "published";
  canEdit: boolean;
  canEditPersonal?: boolean;
  personalHasSaved?: boolean;
  profile?: StudioProfileResolution;
};

export function useErpStudioLayout(
  projectId: string,
  enabled: boolean,
  view: StudioView,
  locale: Locale,
  localizedStandard: (locale: Locale) => StudioLayout,
) {
  const path = useProfiledStudioPath(
    projectId,
    enabled ? studioDetailPath(projectId, view.key) + "/active" : null,
  );
  const resource = useResource<ActiveErpLayout>(path);
  const active =
    path && resource.path === path && !resource.error ? resource.data : null;
  const layout = useMemo(() => {
    if (!active) return null;
    if (active.source === "published") {
      const result = validateStudioLayout(view, active.layout);
      if (result.ok) return result.layout;
    }
    return localizedStandard(locale);
  }, [active, view, locale, localizedStandard]);

  return { layout, active, loading: Boolean(path && resource.loading) };
}

export function ErpStudioLayoutTools({
  projectId,
  viewKey,
  locale,
  returnTo,
  active,
  hideLinks,
}: {
  projectId: string;
  viewKey: string;
  locale: Locale;
  returnTo: string;
  active?: ActiveErpLayout | null;
  hideLinks?: boolean;
}) {
  const canPersonalize =
    !hideLinks && (active?.canEditPersonal || active?.personalHasSaved);
  return (
    <>
      {!hideLinks && active?.canEdit && (
        <Button asChild size="sm" variant="outline">
          <Link
            prefetch={false}
            href={studioViewHref(projectId, viewKey, returnTo)}
          >
            {locale === "de" ? "Layout bearbeiten" : "Edit layout"}
          </Link>
        </Button>
      )}
      <StudioProfileSource
        locale={locale}
        profile={active?.profile}
        personalHref={
          canPersonalize
            ? studioPersonalViewHref(projectId, viewKey, returnTo)
            : undefined
        }
      />
    </>
  );
}
