"use client";

import { useId } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Button, Loading } from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import type { Partner, Section } from "./partner-editor";

export type PartnerOverviewSection = Extract<
  Section,
  "identity" | "addresses" | "contacts"
>;
export type PartnerOverviewProps = {
  partnerId: string;
  sections?: readonly PartnerOverviewSection[];
};

export function PartnerOverview({
  partnerId,
  sections: sectionFilter,
}: PartnerOverviewProps) {
  const { project, locale } = useWorkspace();
  const { hrefOf } = useShell();
  const titleId = useId();
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const path = `/projects/${project.id}/crm/partners/${partnerId}`;
  const resource = useResource<Partner>(path);
  const error = resource.errorPath === path ? resource.error : null;
  const partner = resource.path === path && !error ? resource.data : null;
  const address =
    partner?.addresses.find(
      ({ kind, isDefault }) => kind === "main" && isDefault,
    ) ??
    partner?.addresses.find(({ kind }) => kind === "main") ??
    partner?.addresses[0];
  const contact =
    partner?.contacts.find(({ preferred }) => preferred) ??
    partner?.contacts[0];
  const addressLines = address
    ? [
        address.label,
        [address.street, address.houseNumber].filter(Boolean).join(" "),
        address.extra,
        [address.postalCode, address.city].filter(Boolean).join(" "),
        address.countryCode,
      ].filter(Boolean)
    : [];
  const contactLines = contact
    ? [
        contact.name ||
          [contact.firstName, contact.lastName].filter(Boolean).join(" "),
        contact.email,
        contact.phone,
        contact.mobile,
      ].filter(Boolean)
    : [];
  const sections: {
    id: PartnerOverviewSection;
    label: string;
    lines: readonly (string | boolean | null | undefined)[];
    empty?: string;
  }[] = [
    {
      id: "identity",
      label: L("Name und Typ", "Name and type"),
      lines: [
        partner?.name,
        partner?.kind === "business"
          ? L("Unternehmen", "Business")
          : partner?.kind === "person"
            ? L("Privatperson", "Individual")
            : null,
      ],
    },
    {
      id: "addresses",
      label: L("Adressen", "Addresses"),
      lines: addressLines,
      empty: L("Noch keine Adresse", "No address yet"),
    },
    {
      id: "contacts",
      label: L("Ansprechpartner", "Contacts"),
      lines: contactLines,
      empty: L("Noch kein Ansprechpartner", "No contact yet"),
    },
  ];
  const visible = sectionFilter
    ? sections.filter(({ id }) => sectionFilter.includes(id))
    : sections;

  return (
    <section
      aria-labelledby={titleId}
      className="my-3 min-w-0 space-y-3 rounded-lg border border-border p-3"
    >
      <h3 id={titleId}>
        {visible.length === 1
          ? visible[0].label
          : L("Gemeinsame Stammdaten", "Shared partner details")}
      </h3>
      {error ? (
        <Alert kind="error">
          <p>
            {L(
              "Stammdaten sind derzeit nicht verfügbar.",
              "Partner details are currently unavailable.",
            )}
          </p>
          {error.status !== 403 && error.status !== 404 && (
            <Button type="button" variant="outline" onClick={resource.refresh}>
              {L("Erneut versuchen", "Try again")}
            </Button>
          )}
        </Alert>
      ) : !partner ? (
        <Loading />
      ) : (
        <dl
          className={
            visible.length > 1
              ? "grid gap-3 min-[761px]:grid-cols-3"
              : "min-w-0"
          }
        >
          {visible.map(({ id, label, lines, empty }) => {
            const values = [...new Set(lines)].filter(
              (line): line is string =>
                typeof line === "string" && line.length > 0,
            );
            return (
              <div className="min-w-0" key={id}>
                <dt>
                  <AppLink
                    className="text-link inline-flex min-h-11 items-center"
                    href={`${hrefOf("crm-partners")}?${new URLSearchParams({ partner: partnerId, section: id })}`}
                  >
                    {label}
                  </AppLink>
                </dt>
                <dd className="wrap-anywhere">
                  {values.length
                    ? values.map((value) => <div key={value}>{value}</div>)
                    : empty}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
    </section>
  );
}
