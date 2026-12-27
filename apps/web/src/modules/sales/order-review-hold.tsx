"use client";

import { useState, type FormEvent } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Badge, Button, Loading, Textarea } from "@/components/ui/primitives";
import { put, useMutation, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import type {
  OrderReviewHold as Hold,
  OrderReviewHoldKind,
} from "../../../../../packages/schemas/src/sales-order-review";
import { useFinanceAccess } from "./access";
import { financePath } from "./api";
import { orderReviewError, type ReviewLocalize } from "./order-review-text";

export function OrderReviewHold({
  kind,
  id,
}: {
  kind: OrderReviewHoldKind;
  id: string;
}) {
  const { project } = useWorkspace();
  const { features } = useShell();
  const { owner, write } = useFinanceAccess();
  if (features?.salesOrderReview !== true) return null;
  const path = `${financePath(project.id)}/sales/order-review-holds/${kind}/${encodeURIComponent(id)}`;
  return (
    <ScopedHold
      key={path}
      path={path}
      write={kind === "customer" ? owner : write}
      kind={kind}
    />
  );
}

function ScopedHold({
  path,
  write,
  kind,
}: {
  path: string;
  write: boolean;
  kind: OrderReviewHoldKind;
}) {
  const { locale } = useWorkspace();
  const L: ReviewLocalize = (de, en) => (locale === "de" ? de : en);
  const result = useResource<Hold>(path);
  const title =
    kind === "customer"
      ? L("Freigabesperre des Kunden", "Customer release hold")
      : L("Freigabesperre des Auftrags", "Order release hold");
  const hold = result.path === path && !result.loading ? result.data : null;
  if (result.errorPath === path)
    return (
      <Alert kind="error">
        {L(
          "Der Sperrstatus konnte nicht geladen werden.",
          "The hold status could not be loaded.",
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={result.refresh}
        >
          {L("Erneut versuchen", "Try again")}
        </Button>
      </Alert>
    );
  if (!hold)
    return (
      <Loading
        label={L("Sperrstatus wird geladen …", "Loading hold status…")}
      />
    );
  if (!write && !hold.active) return null;
  return (
    <details className="work-stack min-w-0" open={hold.active || undefined}>
      <summary className="cursor-pointer">
        {title}{" "}
        {hold.active && <Badge tone="warning">{L("Aktiv", "Active")}</Badge>}
      </summary>
      <div className="work-stack min-w-0 py-ods-8">
        {hold.active && hold.reason && (
          <p className="break-words">{hold.reason}</p>
        )}
        {write && (
          <HoldChange
            key={hold.version}
            hold={hold}
            path={path}
            onChanged={result.refresh}
            L={L}
          />
        )}
      </div>
    </details>
  );
}

function HoldChange({
  hold,
  path,
  onChanged,
  L,
}: {
  hold: Hold;
  path: string;
  onChanged: () => void;
  L: ReviewLocalize;
}) {
  const [reason, setReason] = useState("");
  const mutation = useMutation(onChanged);
  function change(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reason.trim()) return;
    void mutation.run(async () => {
      try {
        return await put<Hold>(path, {
          active: !hold.active,
          reason: reason.trim(),
          expectedVersion: hold.version,
        });
      } catch (error) {
        throw new Error(orderReviewError(error, L));
      }
    });
  }
  return (
    <form className="work-stack min-w-0" onSubmit={change}>
      <label className="grid gap-ods-4">
        {hold.active
          ? L("Grund für die Aufhebung", "Reason for lifting the hold")
          : L("Sperrgrund", "Reason for the hold")}
        <Textarea
          density="compact"
          rows={3}
          value={reason}
          onChange={(event) => setReason(event.currentTarget.value)}
          maxLength={500}
          required
        />
      </label>
      {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
      <div className="flex flex-wrap gap-ods-8">
        <Button
          type="submit"
          size="sm"
          variant="outline"
          disabled={!reason.trim() || mutation.pending}
        >
          {hold.active
            ? L("Sperre aufheben", "Lift hold")
            : L("Freigabesperre setzen", "Set release hold")}
        </Button>
        {mutation.error && (
          <Button type="button" size="sm" variant="ghost" onClick={onChanged}>
            {L("Sperrstatus aktualisieren", "Refresh hold status")}
          </Button>
        )}
      </div>
    </form>
  );
}
