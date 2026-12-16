"use client";

import { useId, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { SlidersHorizontal } from "lucide-react";
import {
  Alert,
  Button,
  FieldLabel,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { put, useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { useShell } from "@/platform/shell/shell-context";
import { requestRecordNavigation } from "@/platform/ui/record-transition";
import type { StudioProfileResolution } from "../../../../../packages/studio/src/profile.ts";

const changes = new Map<string, number>();
const event = "orbit-studio-profile-changed";

function subscribe(listener: () => void) {
  window.addEventListener(event, listener);
  return () => window.removeEventListener(event, listener);
}

const serverRevision = () => 0;

export function useProfiledStudioPath(projectId: string, path: string): string;
export function useProfiledStudioPath(projectId: string, path: string | null): string | null;
export function useProfiledStudioPath(projectId: string, path: string | null) {
  const change = useSyncExternalStore(
    subscribe,
    () => changes.get(projectId) ?? 0,
    serverRevision,
  );
  return path && change ? path + (path.includes("?") ? "&" : "?") + "profileChange=" + change : path;
}

export function refreshStudioProfile(projectId: string) {
  let next = changes.get(projectId) ?? 0;
  // A bounded presentation invalidation counter with no credentials or user data.
  if (!changes.has(projectId) && changes.size >= 32)
    changes.delete(changes.keys().next().value!);
  changes.set(projectId, next + 1);
  window.dispatchEvent(new Event(event));
}

type SelectionResource = {
  allowed: boolean;
  choices: { id: string; name: string }[];
  selected: string | null;
};

const labels: Record<
  StudioProfileResolution["level"],
  { de: string; en: string }
> = {
  personal: { de: "Persönliche Anpassung", en: "Personal customization" },
  user: { de: "Benutzerzuweisung", en: "User assignment" },
  choice: { de: "Persönliche Profilwahl", en: "Personal profile choice" },
  role: { de: "Rollenzuweisung", en: "Role assignment" },
  "project-profile": { de: "Projektprofil", en: "Project profile" },
  project: { de: "Projektlayout", en: "Project layout" },
  organization: { de: "Organisationsvorlage", en: "Organization template" },
  standard: { de: "Orbit-Standard", en: "Orbit standard" },
};

export function StudioProfileSource({
  profile,
  locale,
  personalHref,
  onPersonalNavigate,
}: {
  profile?: StudioProfileResolution;
  locale: Locale;
  personalHref?: string;
  onPersonalNavigate?: () => void;
}) {
  if (!profile && !personalHref) return null;
  const de = locale === "de";
  return (
    <div className="flex flex-wrap items-center gap-2">
      {profile && (
        <span
          className="text-sm text-muted-foreground"
          aria-label={de ? "Layoutherkunft" : "Layout source"}
        >
          {profile.profileName ? profile.profileName + " · " : ""}
          {labels[profile.level][locale]}
          {profile.layoutRevision
            ? " · " + (de ? "Revision " : "Revision ") + profile.layoutRevision
            : ""}
        </span>
      )}
      {profile?.diagnostics.length ? (
        <span className="text-sm text-muted-foreground" role="status">
          {profile.diagnostics.includes("conflict")
            ? de
              ? "Konkurrierende Profile. Zulässiges Basislayout aktiv."
              : "Conflicting profiles. A valid base layout is active."
            : de
              ? "Basislayout für nicht anwendbare Anpassungen aktiv."
              : "Base layout used for unavailable customizations."}
        </span>
      ) : null}
      {personalHref && (
        <Button asChild size="sm" variant="outline">
          <Link
            prefetch={false}
            href={personalHref}
            onNavigate={onPersonalNavigate}
          >
            {de ? "Persönliches Formularlayout" : "Personal form layout"}
          </Link>
        </Button>
      )}
    </div>
  );
}

export function StudioProfilePicker({
  projectId,
  locale,
}: {
  projectId: string;
  locale: Locale;
}) {
  const { features } = useShell();
  const de = locale === "de";
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const selectId = useId();
  const path =
    features?.studioProfiles && open
      ? `/projects/${encodeURIComponent(projectId)}/studio/profiles/selection`
      : null;
  const resource = useResource<SelectionResource>(path);
  const state =
    resource.path === path && !resource.error ? resource.data : null;
  const selected = draft ?? state?.selected ?? "";
  if (!features?.studioProfiles) return null;

  function close() {
    if (pending) return;
    setOpen(false);
    setDraft(undefined);
    setError(false);
  }

  function apply() {
    if (!path || pending || !state?.allowed) return;
    requestRecordNavigation(() => {
      setPending(true);
      setError(false);
      void put<SelectionResource>(path, { profileId: selected || null })
        .then(
          () => {
            refreshStudioProfile(projectId);
            setOpen(false);
            setDraft(undefined);
          },
          () => {
            setError(true);
            resource.refresh();
          },
        )
        .finally(() => setPending(false));
    }, "in-place");
  }

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => setOpen(true)}
      >
        <SlidersHorizontal aria-hidden="true" />
        {de ? "Layoutprofil" : "Layout profile"}
      </Button>
      {open && (
        <Modal title={de ? "Layoutprofil" : "Layout profile"} onClose={close}>
          {resource.loading && !state && <Loading />}
          {(resource.error || error) && (
            <Alert kind="error">
              {de
                ? "Die Profilwahl konnte nicht geladen oder gespeichert werden."
                : "The layout profile could not be loaded or saved."}
            </Alert>
          )}
          {state?.allowed && state.choices.length ? (
            <div className="space-y-3">
              <FieldLabel htmlFor={selectId}>
                {de ? "Freigegebene Profile" : "Available profiles"}
              </FieldLabel>
              <select
                id={selectId}
                className="input"
                value={selected}
                disabled={pending}
                onChange={(change) => setDraft(change.currentTarget.value)}
              >
                <option value="">
                  {de
                    ? "Zugewiesenes Profil verwenden"
                    : "Use assigned profile"}
                </option>
                {state.choices.map(({ id, name }) => (
                  <option value={id} key={id}>
                    {name}
                  </option>
                ))}
              </select>
              <Button
                type="button"
                disabled={pending || selected === (state.selected ?? "")}
                onClick={apply}
              >
                {de ? "Profil anwenden" : "Apply profile"}
              </Button>
            </div>
          ) : (
            state && (
              <p>
                {de
                  ? "Das zugewiesene Layout gilt für diese Ansicht."
                  : "This view uses its assigned layout."}
              </p>
            )
          )}
        </Modal>
      )}
    </>
  );
}
