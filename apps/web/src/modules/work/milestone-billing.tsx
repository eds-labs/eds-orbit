"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Badge,
  Button,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { ApiError, post, useResource } from "@/lib/api";
import {
  workMilestoneBillingAcceptance,
  workMilestoneBillingApproveInput,
  workMilestoneBillingRevokeInput,
  workMilestoneBillingView,
  type WorkMilestoneBillingView as BillingView,
} from "../../../../../packages/schemas/src/work-milestone-billing";
import { type Milestone, workPath } from "./api";

type Localize = (de: string, en: string) => string;

function billingState(state: BillingView["state"], L: Localize) {
  switch (state) {
    case "approved":
      return L("Zur Abrechnung freigegeben", "Approved for billing");
    case "revoked":
      return L("Freigabe widerrufen", "Billing approval revoked");
    case "stale":
      return L("Erneute Freigabe erforderlich", "Renewed approval required");
    case "missing":
      return L("Abrechnung offen", "Billing approval pending");
  }
}

function billingError(issue: unknown, L: Localize) {
  if (issue instanceof ApiError) {
    if (issue.status === 409)
      return L(
        "Meilenstein, Auftrag oder Freigabe wurde geändert. Lade die aktuelle Fassung.",
        "The milestone, order or approval changed. Reload the current state.",
      );
    if (issue.status === 422)
      return L(
        "Prüfe Auftrags-ID, Betrag und Leistungsperiode.",
        "Check the order ID, amount and service period.",
      );
    if ([401, 403, 404].includes(issue.status))
      return L(
        "Die Abnahme ist in diesem Kontext nicht verfügbar.",
        "Billing acceptance is unavailable in this context.",
      );
  }
  return L(
    "Die Änderung konnte nicht bestätigt werden. Lade den aktuellen Stand.",
    "The change could not be confirmed. Reload the current state.",
  );
}

export function WorkMilestoneBillingAction({
  milestone,
  onReload,
}: {
  milestone: Milestone;
  onReload: () => void;
}) {
  const { project, locale } = useWorkspace();
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        data-testid="work-milestone-billing-action"
        onClick={() => setOpen(true)}
      >
        {L("Abrechnungsfreigabe", "Billing acceptance")}
      </Button>
      {open && (
        <BillingAcceptanceDialog
          key={`${project.id}:${milestone.id}`}
          milestone={milestone}
          base={workPath(
            project.id,
            `/milestones/${milestone.id}/billing-acceptance`,
          )}
          L={L}
          onClose={() => setOpen(false)}
          onReload={onReload}
        />
      )}
    </>
  );
}

function BillingAcceptanceDialog({
  milestone,
  base,
  L,
  onClose,
  onReload,
}: {
  milestone: Milestone;
  base: string;
  L: Localize;
  onClose: () => void;
  onReload: () => void;
}) {
  const resource = useResource<BillingView>(base);
  const parsed =
    resource.path === base && !resource.error
      ? workMilestoneBillingView.safeParse(resource.data)
      : null;
  const view = parsed?.success ? parsed.data : null;
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      title={L(
        "Meilenstein zur Abrechnung freigeben",
        "Milestone billing acceptance",
      )}
      description={milestone.title}
      onClose={() => !busy && onClose()}
    >
      {resource.error ? (
        <Alert kind="error">
          {billingError(resource.error, L)}{" "}
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              resource.refresh();
              onReload();
            }}
          >
            {L("Neu laden", "Reload")}
          </Button>
        </Alert>
      ) : parsed && !parsed.success ? (
        <Alert kind="error">{billingError(undefined, L)}</Alert>
      ) : !view ? (
        <Loading />
      ) : !view.active ? (
        <Alert>
          {L(
            "Die Abrechnungsfreigabe ist hier nicht verfügbar.",
            "Billing acceptance is unavailable here.",
          )}
        </Alert>
      ) : (
        <BillingAcceptanceForm
          key={`${milestone.version}:${view.acceptance?.version ?? 0}`}
          view={view}
          milestoneVersion={milestone.version}
          milestoneState={milestone.status}
          base={base}
          L={L}
          onBusy={setBusy}
          refresh={resource.refresh}
          onReload={() => {
            resource.refresh();
            onReload();
          }}
        />
      )}
    </Modal>
  );
}

function BillingAcceptanceForm({
  view,
  milestoneVersion,
  milestoneState,
  base,
  L,
  onBusy,
  refresh,
  onReload,
}: {
  view: BillingView;
  milestoneVersion: number;
  milestoneState: Milestone["status"];
  base: string;
  L: Localize;
  onBusy: (busy: boolean) => void;
  refresh: () => void;
  onReload: () => void;
}) {
  const acceptance = view.acceptance;
  const [orderId, setOrderId] = useState(acceptance?.orderId ?? "");
  const [netAmount, setAmount] = useState(acceptance?.netAmount ?? "");
  const [serviceFrom, setFrom] = useState(acceptance?.serviceFrom ?? "");
  const [serviceTo, setTo] = useState(acceptance?.serviceTo ?? "");
  const [revoking, setRevoking] = useState(false);
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef(false);
  const orderHint = useId();
  const mayApprove = view.canManage && milestoneState === "reached";
  const mayRevoke = view.canManage && acceptance?.status === "approved";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current || (revoking ? !mayRevoke : !mayApprove)) return;
    if (revoking && (!mayRevoke || !reason.trim())) return;
    const expectedVersion = acceptance?.version ?? 0;
    const reviewed = revoking
      ? workMilestoneBillingRevokeInput.safeParse({
          expectedVersion,
          reason: reason.trim(),
          confirmed: true,
        })
      : workMilestoneBillingApproveInput.safeParse({
          expectedVersion,
          milestoneVersion,
          orderId: orderId.trim(),
          netAmount: netAmount.trim().replace(",", "."),
          currency: "EUR",
          serviceFrom,
          serviceTo,
          confirmed: true,
        });
    if (
      !reviewed.success ||
      (!revoking &&
        (serviceFrom > serviceTo ||
          Number(netAmount.trim().replace(",", ".")) <= 0))
    ) {
      setMessage(
        L(
          "Prüfe Auftrags-ID, Betrag und Leistungsperiode.",
          "Check the order ID, amount and service period.",
        ),
      );
      return;
    }
    request.current = true;
    setBusy(true);
    onBusy(true);
    setMessage("");
    try {
      workMilestoneBillingAcceptance.parse(
        await post(revoking ? base + "/revoke" : base, reviewed.data),
      );
      refresh();
    } catch (issue) {
      setMessage(billingError(issue, L));
    } finally {
      request.current = false;
      setBusy(false);
      onBusy(false);
    }
  }

  return (
    <div
      className="work-stack min-w-0"
      data-testid="work-milestone-billing-status"
    >
      <div role="status">
        <Badge tone={view.state === "approved" ? "success" : "neutral"}>
          {billingState(view.state, L)}
        </Badge>
      </div>
      {acceptance && (
        <dl className="record-detail min-w-0">
          <div>
            <dt>{L("Freigabestand", "Approval version")}</dt>
            <dd>{acceptance.version}</dd>
          </div>
          <div>
            <dt>{L("Freigegebener Nettobetrag", "Approved net amount")}</dt>
            <dd>
              {acceptance.netAmount} {acceptance.currency}
            </dd>
          </div>
          <div>
            <dt>{L("Leistungsperiode", "Service period")}</dt>
            <dd>
              {acceptance.serviceFrom} – {acceptance.serviceTo}
            </dd>
          </div>
          {acceptance.revokeReason && (
            <div>
              <dt>{L("Widerrufsgrund", "Reason for revocation")}</dt>
              <dd className="[overflow-wrap:anywhere]">
                {acceptance.revokeReason}
              </dd>
            </div>
          )}
        </dl>
      )}
      {view.canManage && !mayApprove && (
        <p className="muted text-sm">
          {L(
            "Setze den Meilenstein vor der Abrechnungsfreigabe auf Erreicht.",
            "Mark the milestone as Reached before approving billing.",
          )}
        </p>
      )}
      {(mayApprove || (mayRevoke && revoking)) && (
        <form
          className="work-stack min-w-0"
          onSubmit={(event) => void submit(event)}
          data-testid="work-milestone-billing-form"
        >
          {revoking ? (
            <label>
              <span>{L("Widerrufsgrund", "Revocation reason")}</span>
              <Input
                required
                maxLength={500}
                value={reason}
                onChange={(event) => setReason(event.currentTarget.value)}
                disabled={busy}
              />
            </label>
          ) : (
            <>
              <label>
                <span>{L("Kundenauftrags-ID", "Customer order ID")}</span>
                <Input
                  required
                  value={orderId}
                  maxLength={36}
                  aria-describedby={orderHint}
                  onChange={(event) => setOrderId(event.currentTarget.value)}
                  disabled={busy}
                />
              </label>
              <p id={orderHint} className="muted text-sm">
                {L(
                  "Die Auftrags-ID steht in der Adresse der Sales-Auftragsakte.",
                  "Copy the order ID from the Sales order record address.",
                )}
              </p>
              <label>
                <span>{L("Nettobetrag (EUR)", "Net amount (EUR)")}</span>
                <Input
                  required
                  value={netAmount}
                  inputMode="decimal"
                  maxLength={24}
                  onChange={(event) => setAmount(event.currentTarget.value)}
                  disabled={busy}
                />
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label>
                  <span>
                    {L("Beginn der Leistungsperiode", "Service period start")}
                  </span>
                  <Input
                    required
                    type="date"
                    value={serviceFrom}
                    max={serviceTo || undefined}
                    onChange={(event) => setFrom(event.currentTarget.value)}
                    disabled={busy}
                  />
                </label>
                <label>
                  <span>
                    {L("Ende der Leistungsperiode", "Service period end")}
                  </span>
                  <Input
                    required
                    type="date"
                    value={serviceTo}
                    min={serviceFrom || undefined}
                    onChange={(event) => setTo(event.currentTarget.value)}
                    disabled={busy}
                  />
                </label>
              </div>
            </>
          )}
          {message && (
            <Alert kind="error">
              {message}{" "}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onReload}
              >
                {L("Neu laden", "Reload")}
              </Button>
            </Alert>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy}>
              {revoking
                ? L("Widerruf bestätigen", "Confirm revocation")
                : L("Abrechnung freigeben", "Approve billing acceptance")}
            </Button>
            {mayRevoke && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setRevoking(!revoking);
                  setMessage("");
                }}
              >
                {revoking
                  ? L("Widerruf abbrechen", "Cancel revocation")
                  : L(
                      "Abrechnungsfreigabe widerrufen",
                      "Revoke billing acceptance",
                    )}
              </Button>
            )}
          </div>
        </form>
      )}
      {!mayApprove && mayRevoke && !revoking && (
        <Button
          type="button"
          variant="outline"
          onClick={() => setRevoking(true)}
        >
          {L("Abrechnungsfreigabe widerrufen", "Revoke billing acceptance")}
        </Button>
      )}
    </div>
  );
}
