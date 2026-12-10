"use client";

import { useMemo } from "react";
import Link from "next/link";
import { Alert, Button, Loading } from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { studioDetailPath } from "@/platform/studio/api";
import { StudioLayoutRuntime } from "@/platform/studio/layout-runtime";
import { StudioProfileSource, useProfiledStudioPath } from "@/platform/studio/profile-runtime";
import { studioPersonalViewHref } from "@/platform/studio/paths";
import type { StudioProfileResolution } from "../../../../../packages/studio/src/profile.ts";
import { studioViewHref } from "@/platform/studio/paths";
import {
  quickPartnerStandardLayout,
  quickPartnerStudioComponentIds as componentIds,
  quickPartnerStudioView,
  quickPartnerStudioViewKey,
} from "../../../../../packages/studio/src/crm-quick.ts";
import { validateStudioLayout } from "../../../../../packages/studio/src/layout.ts";
import { childLabel, type Partner } from "./partner-editor";

export function usePartnerQuickLayout(projectId: string, enabled: boolean) {
  const path = useProfiledStudioPath(projectId, enabled
    ? studioDetailPath(projectId, quickPartnerStudioViewKey) + "/active" : null);
  const resource = useResource<{
    layout: unknown;
    canEdit: boolean;
    canEditPersonal?: boolean;
    personalHasSaved?: boolean;
    profile?: StudioProfileResolution;
    source: "standard" | "published";
  }>(path);
  return {
    active:
      path && resource.path === path && !resource.error ? resource.data : null,
    denied: Boolean(
      path &&
      resource.errorPath === path &&
      [401, 403, 404].includes(resource.error?.status ?? 0),
    ),
    loading: resource.loading,
  };
}

export function PartnerQuickStudio({
  partner,
  projectId,
  locale,
  resource: { active, denied, loading },
}: {
  partner: Partner;
  projectId: string;
  locale: Locale;
  resource: ReturnType<typeof usePartnerQuickLayout>;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const layout = useMemo(() => {
    if (active?.source === "published") {
      const valid = validateStudioLayout(quickPartnerStudioView, active.layout);
      if (valid.ok) return valid.layout;
    }
    return quickPartnerStandardLayout(locale);
  }, [active, locale]);
  if (denied) {
    return (
      <Alert kind="error">
        {L("Schnellansicht nicht verfügbar.", "Quick overview unavailable.")}
      </Alert>
    );
  }
  if (loading && !active) {
    return (
      <Loading
        label={L("Schnellansicht wird geladen …", "Loading quick overview…")}
      />
    );
  }
  const kind =
    partner.kind === "person"
      ? L("Privatperson", "Individual")
      : partner.kind === "business"
        ? L("Unternehmen", "Business")
        : "—";
  const roles = partner.roles.map((role) =>
    role === "customer" ? L("Kunde", "Customer") : L("Lieferant", "Supplier"),
  );

  return (
    <section
      aria-label={L("Partner-Schnellansicht", "Partner quick overview")}
      className="space-y-3"
    >
      {active?.canEdit && (
        <Button asChild size="sm" variant="outline">
          <Link
            prefetch={false}
            href={studioViewHref(
              projectId,
              quickPartnerStudioViewKey,
              `/p/${projectId}/crm/partners`,
            )}
          >
            {L("Schnellansicht gestalten", "Edit quick overview layout")}
          </Link>
        </Button>
      )}
      <StudioProfileSource locale={locale} profile={active?.profile}
        personalHref={active?.canEditPersonal || active?.personalHasSaved
          ? studioPersonalViewHref(projectId, quickPartnerStudioViewKey, `/p/${projectId}/crm/partners`)
          : undefined} />
      <StudioLayoutRuntime
        view={quickPartnerStudioView}
        layout={layout}
        locale={locale}
        mode="view"
        canRead={() => false}
        canWrite={() => false}
        canReadComponent={(component) => component.permission === "crm.read"}
        renderField={() => null}
        renderComponent={(_node, component) => {
          switch (component.id) {
            case componentIds.summary:
              return (
                <dl className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <dt>{L("Typ", "Type")}</dt>
                    <dd>{kind}</dd>
                  </div>
                  <div>
                    <dt>{L("CRM-Etiketten", "CRM labels")}</dt>
                    <dd>{roles.join(", ") || "—"}</dd>
                  </div>
                  <div>
                    <dt>{L("Partnersperre", "Partner block")}</dt>
                    <dd>
                      {partner.blockedAt
                        ? L("Gesperrt", "Blocked")
                        : L("Freigegeben", "Unblocked")}
                    </dd>
                  </div>
                </dl>
              );
            case componentIds.addresses:
            case componentIds.contacts: {
              const section =
                component.id === componentIds.addresses
                  ? "addresses"
                  : "contacts";
              const entries = partner[section];
              return entries.length ? (
                <ul className="space-y-2">
                  {entries.map((entry) => (
                    <li
                      key={entry.id}
                      className="rounded border border-border p-3 break-words"
                    >
                      {childLabel(locale, section, entry)}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>
                  {L("Keine CRM-Einträge vorhanden.", "No CRM records yet.")}
                </p>
              );
            }
            default:
              return null;
          }
        }}
      />
    </section>
  );
}
