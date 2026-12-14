"use client";

import { useState, type FormEvent } from "react";
import { Alert, Button, Input, Loading } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { ApiError, put, useMutation, useResource } from "@/lib/api";
import type { SettingsSection } from "@/platform/shell/types";
import type { SalesDiscountRuleSettings } from "../../../../../packages/schemas/src/sales-discount-approval";
import { useFinanceAccess } from "./access";
import { financePath } from "./api";
import { parsePositionBasisPoints } from "./sales-position-values";

const copy = {
  de: {
    title: "Rabattfreigaben",
    description:
      "Manuelle Rabatte oberhalb dieser Grenze erfordern vor der Buchung oder Auftragsfreigabe eine begründete Entscheidung.",
    enabled: "Rabattgrenze aktivieren",
    threshold: "Rabattgrenze (%)",
    version: "Regelversion",
    loading: "Rabattregel wird geladen …",
    denied: "Nur Vertriebsverantwortliche können die Rabattregel ändern.",
    failed: "Die Rabattregel konnte nicht geladen werden.",
    save: "Rabattregel speichern",
    saveFailed: "Die Rabattregel konnte nicht gespeichert werden.",
    conflict:
      "Die Rabattregel wurde inzwischen geändert. Lade die aktuelle Fassung.",
    reload: "Aktuelle Fassung laden",
    saved: "Rabattregel gespeichert.",
  },
  en: {
    title: "Discount approvals",
    description:
      "Explicit discounts above this threshold require a decision with a reason before booking or order release.",
    enabled: "Enable discount threshold",
    threshold: "Discount threshold (%)",
    version: "Rule version",
    loading: "Loading the discount rule…",
    denied: "Only Sales owners can change the discount rule.",
    failed: "The discount rule could not be loaded.",
    save: "Save discount rule",
    saveFailed: "The discount rule could not be saved.",
    conflict: "The discount rule changed. Load the current version.",
    reload: "Load latest version",
    saved: "Discount rule saved.",
  },
};

function DiscountApprovalSettings() {
  const { project, locale } = useWorkspace();
  const { owner } = useFinanceAccess();
  const labels = copy[locale];
  const path = `${financePath(project.id)}/sales/discount-approval-rule`;
  const resource = useResource<SalesDiscountRuleSettings>(owner ? path : null);
  const rule =
    resource.path === path && !resource.loading ? resource.data : null;
  const error = resource.errorPath === path ? resource.error : null;
  const [notice, setNotice] = useState(false);
  if (!owner || rule?.canManage === false)
    return <Alert>{labels.denied}</Alert>;
  if (error)
    return (
      <Alert kind="error">
        <p>
          {[401, 403, 404].includes(error.status)
            ? labels.denied
            : labels.failed}
        </p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={resource.refresh}
        >
          {labels.reload}
        </Button>
      </Alert>
    );
  if (!rule) return <Loading label={labels.loading} />;
  return (
    <div className="work-stack min-w-0">
      {notice && <p role="status">{labels.saved}</p>}
      <DiscountRuleForm
        key={`${project.id}:${rule.version}`}
        path={path}
        rule={rule}
        onChange={() => setNotice(false)}
        onSaved={() => {
          setNotice(true);
          resource.refresh();
        }}
        onReload={resource.refresh}
      />
    </div>
  );
}

function DiscountRuleForm({
  path,
  rule,
  onChange,
  onSaved,
  onReload,
}: {
  path: string;
  rule: SalesDiscountRuleSettings;
  onChange: () => void;
  onSaved: () => void;
  onReload: () => void;
}) {
  const { locale } = useWorkspace();
  const labels = copy[locale];
  const [enabled, setEnabled] = useState(rule.thresholdBasisPoints !== null);
  const [percent, setPercent] = useState(() => {
    if (rule.thresholdBasisPoints === null) return "";
    const text = String(rule.thresholdBasisPoints / 100);
    return locale === "de" ? text.replace(".", ",") : text;
  });
  const [conflict, setConflict] = useState(false);
  const mutation = useMutation(onSaved);
  const thresholdBasisPoints = enabled
    ? parsePositionBasisPoints(percent)
    : null;
  const canSave =
    !conflict &&
    thresholdBasisPoints !== rule.thresholdBasisPoints &&
    !Number.isNaN(thresholdBasisPoints);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave) return;
    void mutation.run(async () => {
      try {
        await put<SalesDiscountRuleSettings>(path, {
          expectedVersion: rule.version,
          thresholdBasisPoints,
        });
      } catch (issue) {
        if (issue instanceof ApiError) {
          if (issue.status === 409) {
            setConflict(true);
            throw new Error(labels.conflict);
          }
          if ([401, 403, 404].includes(issue.status))
            throw new Error(labels.denied);
        }
        throw new Error(labels.saveFailed);
      }
    });
  }

  return (
    <form
      className="work-stack min-w-0"
      aria-label={labels.title}
      data-testid="sales-discount-rule-settings"
      onSubmit={submit}
    >
      <p className="muted text-sm">
        {labels.version} {rule.version}
      </p>
      <label className="flex min-h-11 items-center gap-2">
        <input
          type="checkbox"
          checked={enabled}
          disabled={mutation.pending}
          onChange={(event) => {
            setEnabled(event.currentTarget.checked);
            onChange();
          }}
        />
        {labels.enabled}
      </label>
      {enabled && (
        <label>
          <span>{labels.threshold}</span>
          <Input
            value={percent}
            inputMode="decimal"
            required
            maxLength={6}
            disabled={mutation.pending}
            onChange={(event) => {
              setPercent(event.currentTarget.value);
              onChange();
            }}
          />
        </label>
      )}
      {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!canSave || mutation.pending}>
          {labels.save}
        </Button>
        {conflict && (
          <Button type="button" variant="outline" onClick={onReload}>
            {labels.reload}
          </Button>
        )}
      </div>
    </form>
  );
}

export const salesDiscountApprovalSettings: SettingsSection = {
  access: "owner",
  tab: {
    key: "sales-discount-approvals",
    label: { en: copy.en.title, de: copy.de.title },
    order: 11,
  },
  description: { en: copy.en.description, de: copy.de.description },
  order: 11,
  useSection: () => ({ content: <DiscountApprovalSettings /> }),
};
