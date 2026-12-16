"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";
import { Alert, Button, Loading, Modal } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { ApiError, post, useMutation, useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { formatExactMoney } from "@/platform/ui/money";
import { parseAmount } from "../../../../../packages/money/src/index";
import {
  salesProcessKind,
  type SalesOrderProcessProfile,
  type SalesProcessChangePreview,
  type SalesProcessKind,
  type SalesProcessSettingsView,
} from "../../../../../packages/schemas/src/sales-process-profiles";
import { financePath } from "./api";
import { useSalesWork } from "./work-tabs";

const copy = {
  de: {
    title: "Verkaufsprozess",
    version: "Profilversion",
    selection: "Auswahlquelle",
    advance: "Erforderliche Anzahlung",
    automatic: "Automatisch",
    choose: "Prozessprofil wählen",
    change: "Prozessprofil ändern",
    review: "Änderung prüfen",
    apply: "Profilwechsel bestätigen",
    cancel: "Abbrechen",
    next: "Vorgesehener Verkaufsprozess",
    loading: "Verkaufsprozessprofile werden geladen …",
    loadFailed: "Die Verkaufsprozessprofile konnten nicht geladen werden.",
    retry: "Erneut versuchen",
    noOptions:
      "Derzeit ist kein anderes Prozessprofil für diesen Auftragsweg verfügbar.",
    conflict:
      "Auftrag oder Profilkonfiguration haben sich geändert. Prüfe den aktuellen Stand erneut.",
    incompatible:
      "Dieses Profil ist für den Auftrag oder seine Positionen nicht verfügbar.",
    denied:
      "Die Änderung des Prozessprofils ist mit deinen aktuellen Rechten nicht verfügbar.",
    saveFailed: "Der Profilwechsel konnte nicht abgeschlossen werden.",
    sources: {
      project_default: "Projektstandard",
      native_default: "Standard des Auftragswegs",
      explicit: "Für den Auftrag ausgewählt",
    },
  },
  en: {
    title: "Sales process",
    version: "Profile version",
    selection: "Selection source",
    advance: "Required advance",
    automatic: "Automatic",
    choose: "Choose process profile",
    change: "Change process profile",
    review: "Review process change",
    apply: "Confirm process change",
    cancel: "Cancel",
    next: "Proposed sales process",
    loading: "Loading sales process profiles…",
    loadFailed: "The sales process profiles could not be loaded.",
    retry: "Try again",
    noOptions:
      "No other process profile is currently available for this order flow.",
    conflict:
      "The order or profile configuration changed. Review the current version.",
    incompatible: "This profile is unavailable for the order or its lines.",
    denied: "Your current permissions do not allow this process change.",
    saveFailed: "The process profile could not be changed.",
    sources: {
      project_default: "Project default",
      native_default: "Default for this order flow",
      explicit: "Selected for this order",
    },
  },
};
const cleanOnServer = () => false;

export function useSalesProcessProfiles(enabled: boolean) {
  const { project } = useWorkspace();
  const path = `${financePath(project.id)}/sales/process-profiles`;
  const result = useResource<SalesProcessSettingsView>(enabled ? path : null);
  return {
    path,
    data:
      enabled && result.path === path && !result.loading ? result.data : null,
    error: enabled && result.errorPath === path ? result.error : null,
    refresh: result.refresh,
  };
}

type ProfileChoices = SalesProcessSettingsView["profiles"];

export function orderProcessChoices(
  profiles: ProfileChoices,
  directSale: boolean,
) {
  return profiles.filter(
    ({ kind, available, enabled }) =>
      available && enabled && (kind === "direct_sale") === directSale,
  );
}

export function OrderProcessSelection({
  choices,
  value,
  onChange,
  disabled,
  automatic,
}: {
  choices: ProfileChoices;
  value: SalesProcessKind | "";
  onChange: (value: SalesProcessKind | "") => void;
  disabled?: boolean;
  automatic?: boolean;
}) {
  const { locale } = useWorkspace();
  const labels = copy[locale];
  return (
    <label className="min-w-0">
      <span>{labels.title}</span>
      <select
        className="input"
        value={value}
        disabled={disabled}
        onChange={(event) =>
          onChange(
            salesProcessKind.safeParse(event.currentTarget.value).data ?? "",
          )
        }
      >
        <option value="" disabled={!automatic}>
          {automatic ? labels.automatic : labels.choose}
        </option>
        {choices.map(({ kind, label }) => (
          <option key={kind} value={kind}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}

type StatusProps = {
  profile: SalesOrderProcessProfile;
  locale: Locale;
  proposal?: boolean;
};

export function OrderProcessStatus({ profile, locale, proposal }: StatusProps) {
  const labels = copy[locale];
  return (
    <section
      aria-label={proposal ? labels.next : labels.title}
      className="work-stack min-w-0"
      data-testid="sales-order-process-status"
    >
      <dl className="record-detail min-w-0">
        <div>
          <dt>{proposal ? labels.next : labels.title}</dt>
          <dd className="[overflow-wrap:anywhere]">{profile.label}</dd>
        </div>
        <div>
          <dt>{labels.version}</dt>
          <dd>{profile.configurationVersion}</dd>
        </div>
        <div>
          <dt>{labels.selection}</dt>
          <dd>{labels.sources[profile.source]}</dd>
        </div>
        {profile.advanceRequired && (
          <div>
            <dt>{labels.advance}</dt>
            <dd>
              {formatExactMoney(
                parseAmount(profile.advanceRequired, 2).toString(),
                "EUR",
                locale,
              )}
            </dd>
          </div>
        )}
      </dl>
    </section>
  );
}

export function OrderProcessStatusFallback({
  locale,
  children,
  initialOpen,
}: {
  locale: Locale;
  children: ReactNode;
  initialOpen?: boolean;
}) {
  return (
    <details
      className="work-stack min-w-0"
      data-testid="sales-order-process-status-fallback"
      open={initialOpen}
    >
      <summary className="min-h-11 cursor-pointer py-2">
        {copy[locale].title}
      </summary>
      {children}
    </details>
  );
}

function processError(issue: unknown, locale: Locale) {
  const labels = copy[locale];
  if (issue instanceof ApiError) {
    if ([401, 403, 404].includes(issue.status)) return labels.denied;
    if (issue.status === 422) return labels.incompatible;
    if (issue.status === 409) {
      if (/CONFLICT|VERSION|APPROVAL/u.test(issue.code)) return labels.conflict;
      return labels.incompatible;
    }
  }
  return labels.saveFailed;
}

export function OrderProcessActions({
  profile,
  orderId,
  expectedVersion,
  disabled,
  directSale,
  onChanged,
}: {
  profile: SalesOrderProcessProfile;
  orderId: string;
  expectedVersion?: number;
  disabled?: boolean;
  directSale: boolean;
  onChanged: () => void;
}) {
  const { project, locale } = useWorkspace();
  const work = useSalesWork();
  const dirty = useSyncExternalStore(
    work.subscribe,
    () =>
      work
        .tabs()
        .some(
          (tab) => tab.key === `order:${orderId}` && (tab.dirty || tab.saving),
        ),
    cleanOnServer,
  );
  const blocked = disabled || dirty;
  const labels = copy[locale];
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<SalesProcessKind | "">("");
  const [preview, setPreview] = useState<SalesProcessChangePreview>();
  const choices = useSalesProcessProfiles(open && profile.canChange);
  const request = useMutation();
  const path = `${financePath(project.id)}/sales/orders/${encodeURIComponent(orderId)}/process-profile`;
  const eligible = orderProcessChoices(
    choices.data?.profiles ?? [],
    directSale,
  );
  const reviewed =
    preview?.expectedVersion === expectedVersion &&
    preview?.target.kind === kind
      ? preview
      : undefined;
  if (!profile.canChange || expectedVersion === undefined) return null;

  function changeProcess(confirm: boolean) {
    if (
      !kind ||
      blocked ||
      expectedVersion === undefined ||
      !eligible.some((profile) => profile.kind === kind)
    )
      return;
    if (confirm && !reviewed) return;
    void request.run(async () => {
      try {
        if (confirm && reviewed) {
          await post<SalesOrderProcessProfile>(`${path}/apply`, {
            expectedVersion,
            kind,
            approvalHash: reviewed.approvalHash,
            confirmed: true,
          });
          setOpen(false);
          onChanged();
        } else {
          setPreview(
            await post<SalesProcessChangePreview>(`${path}/preview`, {
              expectedVersion,
              kind,
            }),
          );
        }
      } catch (issue) {
        setPreview(undefined);
        throw new Error(processError(issue, locale));
      }
    });
  }

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={blocked}
        onClick={() => {
          setKind("");
          setPreview(undefined);
          request.clear();
          setOpen(true);
        }}
      >
        {labels.change}
      </Button>
      {open && (
        <Modal
          title={labels.change}
          onClose={() => !request.pending && setOpen(false)}
        >
          <div className="work-stack min-w-0">
            {choices.error ? (
              <Alert kind="error">
                <p>{labels.loadFailed}</p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={choices.refresh}
                >
                  {labels.retry}
                </Button>
              </Alert>
            ) : !choices.data ? (
              <Loading label={labels.loading} />
            ) : eligible.length ? (
              <OrderProcessSelection
                choices={eligible}
                value={kind}
                disabled={blocked || request.pending}
                onChange={(value) => {
                  setKind(value);
                  setPreview(undefined);
                  request.clear();
                }}
              />
            ) : (
              <p>{labels.noOptions}</p>
            )}
            {reviewed && (
              <OrderProcessStatus
                profile={reviewed.target}
                locale={locale}
                proposal
              />
            )}
            {request.error && <Alert kind="error">{request.error}</Alert>}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                disabled={
                  blocked ||
                  request.pending ||
                  !kind ||
                  !eligible.some((profile) => profile.kind === kind)
                }
                onClick={() => changeProcess(Boolean(reviewed))}
              >
                {reviewed ? labels.apply : labels.review}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={request.pending}
                onClick={() => setOpen(false)}
              >
                {labels.cancel}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
