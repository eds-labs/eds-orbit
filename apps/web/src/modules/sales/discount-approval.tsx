"use client";

import { useEffect, useState } from "react";
import { Alert, Badge, Button, Loading } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { ApiError, api, post, useMutation } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import {
  salesDiscountApprovalPreviewView,
  salesDiscountApprovalView,
  type SalesDiscountApproval,
  type SalesDiscountApprovalLine,
  type SalesDiscountSource,
} from "../../../../../packages/schemas/src/sales-discount-approval";
import { financePath } from "./api";

const copy = {
  de: {
    title: "Rabattfreigabe",
    threshold: "Rabattgrenze",
    ruleVersion: "Regelversion",
    decisionReason: "Entscheidungsgrund",
    lines: "Betroffene Positionen",
    request: "Rabattfreigabe anfragen",
    decision: "Freigabe prüfen",
    refresh: "Freigabestatus aktualisieren",
    loading: "Rabattfreigabe wird geprüft …",
    loadFailed: "Der Freigabestatus konnte nicht geprüft werden.",
    requestFailed: "Die Freigabeanfrage konnte nicht erstellt werden.",
    staleSource:
      "Die Auftragsdaten oder die Rabattregel wurden geändert. Lade die Freigabevorschau erneut.",
    denied:
      "Diese Freigabeaktion ist mit deinen aktuellen Rechten nicht verfügbar.",
    statuses: {
      required: "Freigabe erforderlich",
      pending: "Entscheidung offen",
      approved: "Rabatt genehmigt",
      rejected: "Rabatt abgelehnt",
      stale: "Freigabe veraltet",
    },
  },
  en: {
    title: "Discount approval",
    threshold: "Discount threshold",
    ruleVersion: "Rule version",
    decisionReason: "Decision reason",
    lines: "Affected lines",
    request: "Request discount approval",
    decision: "Review approval request",
    refresh: "Refresh approval status",
    loading: "Checking discount approval…",
    loadFailed: "The discount approval status could not be checked.",
    requestFailed: "The approval request could not be created.",
    staleSource:
      "The order data or discount rule changed. Load the approval preview again.",
    denied: "Your current permissions do not allow this approval action.",
    statuses: {
      required: "Approval required",
      pending: "Decision pending",
      approved: "Discount approved",
      rejected: "Discount rejected",
      stale: "Approval outdated",
    },
  },
};

export const discountPercent = (basisPoints: number, locale: Locale) =>
  new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 2,
  }).format(basisPoints / 10_000);

export function DiscountApprovalLines({
  lines,
  locale,
}: {
  lines: SalesDiscountApprovalLine[];
  locale: Locale;
}) {
  return (
    <ul className="list-disc space-y-ods-4 ps-ods-20" aria-label={copy[locale].lines}>
      {lines.map(({ position, lineId, description, discountBasisPoints }) => (
        <li key={lineId ?? position} className="[overflow-wrap:anywhere]">
          {description} · {discountPercent(discountBasisPoints, locale)}
        </li>
      ))}
    </ul>
  );
}

export function DiscountApprovalStatus({
  approval,
  locale,
}: {
  approval: SalesDiscountApproval;
  locale: Locale;
}) {
  const labels = copy[locale];
  return (
    <section
      className="work-stack min-w-0"
      aria-label={labels.title}
      data-testid="sales-discount-approval-status"
    >
      <div>
        <Badge tone={approval.status === "approved" ? "success" : "warning"}>
          {labels.statuses[approval.status]}
        </Badge>
      </div>
      <dl className="record-detail min-w-0">
        <div>
          <dt>{labels.threshold}</dt>
          <dd className="tabular-nums">
            {discountPercent(approval.thresholdBasisPoints, locale)}
          </dd>
        </div>
        <div>
          <dt>{labels.ruleVersion}</dt>
          <dd>{approval.ruleVersion}</dd>
        </div>
        {approval.request?.reason && (
          <div>
            <dt>{labels.decisionReason}</dt>
            <dd className="[overflow-wrap:anywhere]">
              {approval.request.reason}
            </dd>
          </div>
        )}
      </dl>
      <details className="min-w-0">
        <summary className="min-h-[var(--ods-mobile-touch-target)] cursor-pointer py-ods-8">
          {labels.lines}
        </summary>
        <DiscountApprovalLines lines={approval.lines} locale={locale} />
      </details>
    </section>
  );
}

export function DiscountApprovalControls({
  approval,
  disabled,
  onRequested,
  onRefresh,
}: {
  approval: SalesDiscountApproval;
  disabled?: boolean;
  onRequested: (current: SalesDiscountApproval) => void;
  onRefresh?: () => void;
}) {
  const { project, locale } = useWorkspace();
  const { hrefOf } = useShell();
  const labels = copy[locale];
  const mutation = useMutation();
  const path = `${financePath(project.id)}/sales/discount-approvals`;
  const canDecide =
    approval.status === "pending" && approval.request?.canDecide;

  async function requestApproval() {
    if (disabled || !approval.canRequest) return;
    void mutation.run(async () => {
      try {
        onRequested(
          salesDiscountApprovalView.parse(
            await post<unknown>(path, approval.selector),
          ),
        );
      } catch (issue) {
        if (issue instanceof ApiError) {
          if ([401, 403, 404].includes(issue.status))
            throw new Error(labels.denied);
          if (issue.status === 409) throw new Error(labels.staleSource);
        }
        throw new Error(labels.requestFailed);
      }
    });
  }

  return (
    <div className="work-inline min-w-0">
      {approval.canRequest && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled || mutation.pending}
          onClick={() => void requestApproval()}
        >
          {labels.request}
        </Button>
      )}
      {canDecide && approval.request && (
        <Button asChild size="sm" variant="outline">
          <AppLink
            href={`${hrefOf("decisions")}?${new URLSearchParams({ request: approval.request.id })}`}
          >
            {labels.decision}
          </AppLink>
        </Button>
      )}
      {onRefresh && (approval.status === "pending" || mutation.error) && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={disabled || mutation.pending}
          onClick={() => {
            mutation.clear();
            onRefresh();
          }}
        >
          {labels.refresh}
        </Button>
      )}
      {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
    </div>
  );
}

/** Approval for a selected offer lane or a direct sale date. The native API owns the review. */
export function useDiscountApprovalPreview(
  selector: SalesDiscountSource | null,
) {
  const { project } = useWorkspace();
  const path = `${financePath(project.id)}/sales/discount-approvals/preview`;
  const body = selector ? JSON.stringify(selector) : null;
  const [revision, setRevision] = useState(0);
  const key = `${path}:${revision}:${body}`;
  const [response, setResponse] = useState<{
    key: string;
    approval: SalesDiscountApproval | null;
    error: boolean;
    errorCode?: string;
  }>();
  useEffect(() => {
    if (body === null) return;
    const controller = new AbortController();
    void api<unknown>(path, { method: "POST", body, signal: controller.signal })
      .then((raw) => {
        const { approval } = salesDiscountApprovalPreviewView.parse(raw);
        if (!controller.signal.aborted)
          setResponse({ key, approval, error: false });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setResponse({
            key,
            approval: null,
            error: true,
            ...(error instanceof ApiError && { errorCode: error.code }),
          });
      });
    return () => controller.abort();
  }, [body, key, path]);

  const current = body !== null && response?.key === key ? response : undefined;
  return {
    approval: current?.approval ?? null,
    canProceed: Boolean(
      current &&
      !current.error &&
      (!current.approval || current.approval.status === "approved"),
    ),
    loading: body !== null && !current,
    error: current?.error === true,
    errorCode: current?.errorCode,
    refresh: () => setRevision((value) => value + 1),
    setApproval: (approval: SalesDiscountApproval) =>
      setResponse({ key, approval, error: false }),
  };
}

export function DiscountApprovalPreview({
  review,
  errorMessage,
  disabled,
}: {
  review: ReturnType<typeof useDiscountApprovalPreview>;
  errorMessage?: string;
  disabled?: boolean;
}) {
  const { locale } = useWorkspace();
  const labels = copy[locale];
  if (review.loading) return <Loading label={labels.loading} />;
  if (review.error)
    return (
      <Alert kind="error">
        <p>{errorMessage ?? labels.loadFailed}</p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={review.refresh}
        >
          {labels.refresh}
        </Button>
      </Alert>
    );
  if (!review.approval) return null;
  return (
    <div className="work-stack min-w-0">
      <DiscountApprovalStatus approval={review.approval} locale={locale} />
      <DiscountApprovalControls
        approval={review.approval}
        disabled={disabled}
        onRequested={review.setApproval}
        onRefresh={review.refresh}
      />
    </div>
  );
}
