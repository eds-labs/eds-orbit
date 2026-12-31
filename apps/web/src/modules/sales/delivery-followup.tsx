"use client";

import { Alert, Badge, Button } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { ApiError, post } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { useRef, useState } from "react";
import type { SalesDeliveryFollowup } from "../../../../../packages/schemas/src/sales-delivery-followup";
import { financePath } from "./api";

const copy = {
  de: {
    title: "Automatische Liefervorbereitung",
    states: {
      queued: "Vorbereitung eingeplant",
      prepared: "Lieferentwurf vorbereitet",
      retryable: "Vorbereitung fehlgeschlagen",
      blocked: "Vorbereitung gesperrt",
      stale: "Lieferentwurf nicht mehr aktuell",
      unknown: "Ergebnis der Vorbereitung unklar",
    },
    attempt: "Versuch",
    rule: "Regelversion",
    updated: "Stand",
    retry: "Liefervorbereitung erneut versuchen",
    retrying: "Wiederholung wird eingeplant …",
    refresh: "Vorbereitungsstatus aktualisieren",
    denied: "Die Berechtigung zur Wiederholung fehlt.",
    changed: "Der Versuch hat sich geändert. Aktualisiere den Status.",
    failed:
      "Die Wiederholung konnte nicht bestätigt werden. Aktualisiere den Status.",
    unavailableStock:
      "Für die vorbereitete Lieferung ist derzeit kein Bestand verfügbar.",
    changedOrder:
      "Der Auftrag oder seine Mengen haben sich seit der Vorbereitung geändert.",
    unavailableRule: "Die Auftragsautomatik ist derzeit nicht aktiv.",
    unavailableModule: "Ein benötigtes Modul ist derzeit nicht verfügbar.",
    unavailableActor:
      "Der ursprüngliche Auslöser hat die benötigten Rechte nicht mehr.",
    reviewSelection:
      "Prüfe die aktuellen Lieferbedingungen im Lieferassistenten.",
  },
  en: {
    title: "Automatic delivery preparation",
    states: {
      queued: "Preparation queued",
      prepared: "Delivery draft prepared",
      retryable: "Preparation failed",
      blocked: "Preparation blocked",
      stale: "Delivery draft no longer current",
      unknown: "Preparation outcome uncertain",
    },
    attempt: "Attempt",
    rule: "Rule version",
    updated: "Last updated",
    retry: "Retry delivery preparation",
    retrying: "Queuing retry…",
    refresh: "Refresh delivery preparation status",
    denied: "You do not have permission to retry.",
    changed: "The attempt has changed. Refresh its status.",
    failed: "The retry could not be confirmed. Refresh its status.",
    unavailableStock:
      "No stock is currently available for the prepared delivery.",
    changedOrder:
      "The order or its quantities changed after preparation started.",
    unavailableRule: "The order automation is currently inactive.",
    unavailableModule: "A required module is currently unavailable.",
    unavailableActor:
      "The person who started the preparation no longer has the required access.",
    reviewSelection:
      "Check the current delivery conditions in the delivery assistant.",
  },
};

const tones = {
  queued: "blue",
  prepared: "success",
  retryable: "warning",
  blocked: "danger",
  stale: "warning",
  unknown: "warning",
} as const;

function detailFor(code: string | undefined, locale: Locale) {
  const labels = copy[locale];
  switch (code) {
    case undefined:
    case "JOB_OUTCOME_UNKNOWN":
    case "SALES_DELIVERY_FOLLOWUP_JOB_FAILED":
      return;
    case "DELIVERY_STOCK_UNAVAILABLE":
      return labels.unavailableStock;
    case "SALES_DELIVERY_FOLLOWUP_SOURCE_CHANGED":
      return labels.changedOrder;
    case "SALES_DELIVERY_FOLLOWUP_DISABLED":
    case "SALES_DELIVERY_FOLLOWUP_PROJECT_PAUSED":
      return labels.unavailableRule;
    case "SALES_DELIVERY_FOLLOWUP_MODULE_UNAVAILABLE":
      return labels.unavailableModule;
    case "SALES_DELIVERY_FOLLOWUP_ACTOR_UNAVAILABLE":
      return labels.unavailableActor;
    default:
      return labels.reviewSelection;
  }
}

export function DeliveryFollowupStatus({
  followup,
  locale,
}: {
  followup: SalesDeliveryFollowup;
  locale: Locale;
}) {
  const labels = copy[locale];
  const detail = detailFor(followup.errorCode, locale);
  return (
    <section
      aria-label={labels.title}
      className="work-stack min-w-0"
      data-testid="sales-delivery-followup-status"
    >
      <h3 className="[font-weight:var(--ods-weight-semibold)]">{labels.title}</h3>
      <div>
        <Badge tone={tones[followup.status]}>
          {labels.states[followup.status]}
        </Badge>
      </div>
      {detail && <p>{detail}</p>}
      <dl className="record-detail min-w-0">
        <div>
          <dt>{labels.attempt}</dt>
          <dd>{followup.attempt}</dd>
        </div>
        <div>
          <dt>{labels.rule}</dt>
          <dd>{followup.ruleVersion}</dd>
        </div>
        <div>
          <dt>{labels.updated}</dt>
          <dd>
            <time dateTime={followup.updatedAt}>
              {new Intl.DateTimeFormat(locale, {
                dateStyle: "medium",
                timeStyle: "short",
              }).format(new Date(followup.updatedAt))}
            </time>
          </dd>
        </div>
      </dl>
    </section>
  );
}

export function DeliveryFollowupActions({
  orderId,
  followup,
  canWrite,
  onChanged,
}: {
  orderId: string;
  followup: SalesDeliveryFollowup;
  canWrite: boolean;
  onChanged: () => void;
}) {
  const { project, locale } = useWorkspace();
  const labels = copy[locale];
  const lock = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const canRetry = canWrite && followup.canRetry;
  const refresh = Boolean(error) || followup.status === "queued";
  if (!canRetry && !refresh) return null;

  async function retry() {
    if (!canRetry || lock.current || error) return;
    lock.current = true;
    setPending(true);
    try {
      await post<SalesDeliveryFollowup>(
        `${financePath(project.id)}/sales/orders/${orderId}/delivery-followup/retry`,
        { expectedAttempt: followup.attempt },
      );
      onChanged();
    } catch (issue) {
      setError(
        issue instanceof ApiError && [401, 403, 404].includes(issue.status)
          ? labels.denied
          : issue instanceof ApiError && issue.status === 409
            ? labels.changed
            : labels.failed,
      );
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  return (
    <>
      {canRetry && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={pending || Boolean(error)}
          className="min-h-[var(--ods-mobile-touch-target)] orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)]"
          onClick={() => void retry()}
        >
          {pending ? labels.retrying : labels.retry}
        </Button>
      )}
      {refresh && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={pending}
          className="min-h-[var(--ods-mobile-touch-target)] orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)]"
          onClick={onChanged}
        >
          {labels.refresh}
        </Button>
      )}
      {error && <Alert kind="error">{error}</Alert>}
    </>
  );
}
