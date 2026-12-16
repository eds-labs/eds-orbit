"use client";

import { useState, type FormEvent } from "react";
import {
  Alert,
  Badge,
  Button,
  Input,
  Loading,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { ApiError, put, useMutation } from "@/lib/api";
import type { SettingsSection } from "@/platform/shell/types";
import {
  salesProcessKind,
  salesProcessSettingsInput,
  type SalesProcessSettingsView,
} from "../../../../../packages/schemas/src/sales-process-profiles";
import { useFinanceAccess } from "./access";
import { useSalesProcessProfiles } from "./order-process-profile";
import { RecurringOrderSettings } from "./recurring-orders";

const copy = {
  de: {
    title: "Verkaufsprozessprofile",
    description:
      "Lege den Projektstandard und die verfügbaren Profile für neue Aufträge fest.",
    validFrom: "Konfigurationsversion",
    default: "Projektstandard",
    name: "Profilname",
    enabled: "Aktiv",
    unavailable: "Fachlich nicht verfügbar",
    loading: "Verkaufsprozessprofile werden geladen …",
    denied:
      "Nur Vertriebsverantwortliche können hier Prozessprofile verwalten.",
    failed: "Die Verkaufsprozessprofile konnten nicht geladen werden.",
    save: "Prozessprofile speichern",
    savingFailed: "Die Prozessprofile konnten nicht gespeichert werden.",
    conflict:
      "Die Konfiguration wurde geändert. Lade die aktuelle Fassung, um Änderungen vorzunehmen.",
    retry: "Erneut versuchen",
    reload: "Aktuelle Fassung laden",
    saved: "Verkaufsprozessprofile gespeichert.",
    kinds: {
      b2b: "B2B",
      prepayment: "Vorkasse",
      service: "Dienstleistung",
      direct_sale: "Direktverkauf",
    },
  },
  en: {
    title: "Sales process profiles",
    description:
      "Set the project default and available profiles for new orders.",
    validFrom: "Configuration version",
    default: "Project default",
    name: "Profile name",
    enabled: "Enabled",
    unavailable: "Unavailable for this project",
    loading: "Loading sales process profiles…",
    denied: "Only Sales owners can manage process profiles here.",
    failed: "The sales process profiles could not be loaded.",
    save: "Save process profiles",
    savingFailed: "The process profiles could not be saved.",
    conflict:
      "The configuration changed. Load the current version before making changes.",
    retry: "Try again",
    reload: "Load latest version",
    saved: "Sales process profiles saved.",
    kinds: {
      b2b: "B2B",
      prepayment: "Prepayment",
      service: "Service",
      direct_sale: "Direct sale",
    },
  },
};

function ProcessProfileSettings() {
  const { project, locale } = useWorkspace();
  const labels = copy[locale];
  const { owner } = useFinanceAccess();
  const settings = useSalesProcessProfiles(owner);
  const [notice, setNotice] = useState(false);
  if (!owner || settings.data?.canManage === false)
    return <Alert>{labels.denied}</Alert>;
  if (settings.error)
    return (
      <Alert kind="error">
        <p>
          {[401, 403, 404].includes(settings.error.status)
            ? labels.denied
            : labels.failed}
        </p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={settings.refresh}
        >
          {labels.retry}
        </Button>
      </Alert>
    );
  if (!settings.data) return <Loading label={labels.loading} />;
  return (
    <div className="work-stack min-w-0">
      {notice && <p role="status">{labels.saved}</p>}
      <ProcessProfileSettingsForm
        key={`${project.id}:${settings.data.version}`}
        resource={settings.data}
        path={settings.path}
        reload={() => {
          setNotice(false);
          settings.refresh();
        }}
        onSaved={() => {
          setNotice(true);
          settings.refresh();
        }}
      />
    </div>
  );
}

function ProcessProfileSettingsForm({
  resource,
  path,
  reload,
  onSaved,
}: {
  resource: SalesProcessSettingsView;
  path: string;
  reload: () => void;
  onSaved: () => void;
}) {
  const { locale } = useWorkspace();
  const labels = copy[locale];
  const [profiles, setProfiles] = useState(resource.profiles);
  const [defaultKind, setDefaultKind] = useState(resource.defaultKind);
  const [conflict, setConflict] = useState(false);
  const saving = useMutation(onSaved);
  const defaults = profiles.filter(
    ({ available, enabled }) => available && enabled,
  );
  const selectedDefault = defaults.some(({ kind }) => kind === defaultKind);
  const changed =
    defaultKind !== resource.defaultKind ||
    profiles.some(
      ({ label, enabled }, index) =>
        label !== resource.profiles[index]?.label ||
        enabled !== resource.profiles[index]?.enabled,
    );
  const input = salesProcessSettingsInput.safeParse({
    expectedVersion: resource.version,
    defaultKind,
    profiles: profiles.map(({ kind, label, enabled }) => ({
      kind,
      label,
      enabled,
    })),
  });
  const canSave = changed && !conflict && selectedDefault && input.success;

  function update(
    kind: SalesProcessSettingsView["defaultKind"],
    patch: { label?: string; enabled?: boolean },
  ) {
    setProfiles((current) =>
      current.map((profile) =>
        profile.kind === kind ? { ...profile, ...patch } : profile,
      ),
    );
    saving.clear();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave || !input.success) return;
    void saving.run(async () => {
      try {
        await put<SalesProcessSettingsView>(path, input.data);
      } catch (issue) {
        if (issue instanceof ApiError) {
          if (issue.status === 409) {
            setConflict(true);
            throw new Error(labels.conflict);
          }
          if ([401, 403, 404].includes(issue.status))
            throw new Error(labels.denied);
        }
        throw new Error(labels.savingFailed);
      }
    });
  }

  return (
    <form
      className="work-stack min-w-0"
      aria-label={labels.title}
      data-testid="sales-process-settings"
      onSubmit={submit}
    >
      <p className="muted text-sm">
        {labels.validFrom} {resource.version}
      </p>
      <label>
        <span>{labels.default}</span>
        <select
          className="input"
          value={defaultKind}
          disabled={saving.pending}
          onChange={(event) => {
            const parsed = salesProcessKind.safeParse(
              event.currentTarget.value,
            );
            if (parsed.success) setDefaultKind(parsed.data);
          }}
        >
          {!selectedDefault && (
            <option value={defaultKind} disabled>
              {resource.profiles.find(({ kind }) => kind === defaultKind)
                ?.label ?? labels.kinds[defaultKind]}
            </option>
          )}
          {defaults.map(({ kind, label }) => (
            <option key={kind} value={kind}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <div className="grid min-w-0 gap-4 md:grid-cols-2">
        {profiles.map(({ kind, label, enabled, available }) => (
          <fieldset
            className="work-stack min-w-0"
            key={kind}
            disabled={saving.pending}
          >
            <legend className="font-medium">{labels.kinds[kind]}</legend>
            {!available && (
              <div>
                <Badge tone="neutral">{labels.unavailable}</Badge>
              </div>
            )}
            <label>
              <span>{labels.name}</span>
              <Input
                value={label}
                required
                maxLength={80}
                onChange={(event) =>
                  update(kind, { label: event.currentTarget.value })
                }
              />
            </label>
            <label className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                checked={enabled}
                disabled={!available && !enabled}
                onChange={(event) =>
                  update(kind, { enabled: event.currentTarget.checked })
                }
              />
              {labels.enabled}
            </label>
          </fieldset>
        ))}
      </div>
      {saving.error && <Alert kind="error">{saving.error}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!canSave || saving.pending}>
          {labels.save}
        </Button>
        {conflict && (
          <Button type="button" variant="outline" onClick={reload}>
            {labels.reload}
          </Button>
        )}
      </div>
    </form>
  );
}

export const salesProcessSettings: readonly SettingsSection[] = [
  {
    access: "owner",
    tab: {
      key: "sales-process-profiles",
      label: { en: copy.en.title, de: copy.de.title },
      order: 10,
    },
    description: { en: copy.en.description, de: copy.de.description },
    order: 10,
    useSection: () => ({
      content: (
        <div className="work-stack min-w-0">
          <ProcessProfileSettings />
          <RecurringOrderSettings />
        </div>
      ),
    }),
  },
];
