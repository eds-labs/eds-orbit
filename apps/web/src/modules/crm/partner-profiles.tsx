"use client";

import Link from "next/link";
import { Button, Loading } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useResource } from "@/lib/api";
import { accessReaches, moduleUsable } from "@/platform/shell/routes";
import { useShell } from "@/platform/shell/shell-context";
import type { PartnerProfileChoice } from "../../../../../packages/schemas/src/partner-profile-picker";

type Module = "sales" | "purchasing";
type Profile = NonNullable<PartnerProfileChoice["profile"]>;

function ProfileStatus({
  module,
  partnerId,
}: {
  module: Module;
  partnerId: string;
}) {
  const { project, locale } = useWorkspace();
  const state = useShell().modules.find(({ id }) => id === module);
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const customer = module === "sales";
  const label = customer
    ? L("Kundenprofil", "Customer profile")
    : L("Lieferantenprofil", "Supplier profile");
  const path =
    state && moduleUsable(state)
      ? `/projects/${project.id}/${module}/${customer ? "customers" : "suppliers"}?partnerId=${partnerId}&pageSize=1`
      : null;
  const resource = useResource<{ items: Profile[] }>(path);
  if (!state) return null;
  const profile =
    path && resource.path === path && resource.data
      ? (resource.data.items[0] ?? null)
      : undefined;
  const failure = path && resource.errorPath === path && resource.error;
  const href = `/p/${encodeURIComponent(project.id)}/${customer ? "sales/customers" : "purchasing"}`;
  const write = state.access === "owner" || state.access === "editor";
  const denied =
    state.access === "none" ||
    (customer && !accessReaches(state.access, "editor"));
  const profileLink = (parameter: string, id: string, text: string) => {
    const destination = `${href}?${parameter}=${id}`;
    return (
      <Button asChild size="sm" variant="outline">
        <Link href={destination}>{text} </Link>
      </Button>
    );
  };
  return (
    <li className="flex flex-wrap items-center gap-2">
      <strong>{label}</strong>
      {!path || failure ? (
        <span>
          {denied || (failure && failure.status === 403)
            ? L("Kein Zugriff", "Access unavailable")
            : L(
                "Quelle derzeit nicht verfügbar",
                "Source currently unavailable",
              )}
        </span>
      ) : profile === undefined ? (
        <Loading label={L("Profil wird geladen …", "Loading profile…")} />
      ) : profile === null ? (
        <>
          <span>{L("Noch nicht eingerichtet", "Not set up")}</span>
          {write &&
            profileLink(
              customer ? "addCustomer" : "addSupplier",
              partnerId,
              customer
                ? L("Als Kunden einrichten", "Set up as customer")
                : L("Als Lieferanten einrichten", "Set up as supplier"),
            )}
        </>
      ) : (
        <>
          <span>
            {profile.formattedNumber ?? profile.legacyNumber ?? profile.number}{" "}
            ·{" "}
            {profile.active
              ? L("Aktiv", "Active")
              : L("Archiviert", "Archived")}
          </span>
          {profileLink(
            customer ? "customer" : "supplier",
            profile.id,
            customer
              ? L("Kundenprofil öffnen", "Open customer profile")
              : L("Lieferantenprofil öffnen", "Open supplier profile"),
          )}
        </>
      )}
    </li>
  );
}

export function PartnerProfiles({ partnerId }: { partnerId: string }) {
  const { modules } = useShell();
  if (!modules.some(({ id }) => id === "sales" || id === "purchasing"))
    return null;
  return (
    <ul className="space-y-2">
      <ProfileStatus module="sales" partnerId={partnerId} />
      <ProfileStatus module="purchasing" partnerId={partnerId} />
    </ul>
  );
}
