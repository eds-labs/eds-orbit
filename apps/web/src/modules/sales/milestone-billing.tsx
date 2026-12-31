"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Alert, Badge, Button, Modal } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { ApiError, post, useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import {
  salesMilestoneBillingDraftView,
  salesMilestoneBillingItem,
  salesMilestoneBillingLinkInput,
  salesMilestoneBillingOrderView,
  type SalesMilestoneBillingDraftView as DraftBilling,
  type SalesMilestoneBillingItem,
  type SalesMilestoneBillingOrderView as OrderBilling,
} from "../../../../../packages/schemas/src/work-milestone-billing";
import { financePath } from "./api";
import { newServiceInvoiceDraftHref } from "./invoice-record";

function useMilestoneBilling<T extends { active: boolean }>(
  part: string | null,
  schema: {
    safeParse: (
      input: unknown,
    ) => { success: true; data: T } | { success: false };
  },
) {
  const { project, revision } = useWorkspace();
  const path = part
    ? `${financePath(project.id)}/sales${part}/milestone-billing`
    : null;
  const resource = useResource<T>(path);
  const seen = useRef(revision);
  const sameRevision = seen.current === revision;
  useEffect(() => {
    if (seen.current !== revision) {
      seen.current = revision;
      resource.refresh();
    }
  }, [revision, resource.refresh]);

  const parsed =
    sameRevision &&
    path &&
    resource.path === path &&
    !resource.loading &&
    !resource.error
      ? schema.safeParse(resource.data)
      : null;
  const view = parsed?.success && parsed.data.active ? parsed.data : null;
  return { path, view, refresh: resource.refresh };
}

export function useOrderMilestoneBilling(orderId: string, enabled: boolean) {
  return useMilestoneBilling<OrderBilling>(
    enabled ? `/orders/${encodeURIComponent(orderId)}` : null,
    salesMilestoneBillingOrderView,
  );
}

export function useDraftMilestoneBilling(draftId: string | undefined) {
  return useMilestoneBilling<DraftBilling>(
    draftId ? `/invoice-drafts/${encodeURIComponent(draftId)}` : null,
    salesMilestoneBillingDraftView,
  );
}

type Localize = (de: string, en: string) => string;

function itemState(status: SalesMilestoneBillingItem["status"], L: Localize) {
  switch (status) {
    case "available":
      return L("Zur Abrechnung freigegeben", "Approved for billing");
    case "linked":
      return L("Mit Auftrag verknüpft", "Linked to order");
    case "invoiced":
      return L("Abgerechnet", "Invoiced");
    case "unavailable":
      return L(
        "Abrechnungsfreigabe nicht wirksam",
        "Billing approval unavailable",
      );
  }
}

export function MilestoneBillingProjection({
  items,
  invoice = false,
  linkReview = false,
}: {
  items: SalesMilestoneBillingItem[];
  invoice?: boolean;
  linkReview?: boolean;
}) {
  const { locale } = useWorkspace();
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  return (
    <section
      className="work-stack min-w-0"
      aria-label={L("Meilensteinabrechnung", "Milestone billing")}
      data-testid={
        invoice
          ? "sales-invoice-milestone-billing"
          : linkReview
            ? "sales-link-milestone-billing-review"
            : "sales-order-milestone-billing"
      }
    >
      {items.map(({ acceptance, status }) => (
        <div key={acceptance.id} className="work-stack min-w-0">
          <div className="flex flex-wrap items-center gap-ods-8">
            <h4 className="[font-weight:var(--ods-weight-medium)] [overflow-wrap:anywhere]">
              {acceptance.title}
            </h4>
            <Badge tone={status === "unavailable" ? "warning" : "neutral"}>
              {itemState(status, L)}
            </Badge>
          </div>
          <dl className="record-detail min-w-0">
            <div>
              <dt>{L("Abnahmeversion", "Acceptance revision")}</dt>
              <dd>{acceptance.version}</dd>
            </div>
            <div>
              <dt>{L("Nettobetrag", "Net amount")}</dt>
              <dd>
                {acceptance.netAmount} {acceptance.currency}
              </dd>
            </div>
            <div>
              <dt>{L("Leistungsperiode", "Service period")}</dt>
              <dd>
                <time dateTime={acceptance.serviceFrom}>
                  {acceptance.serviceFrom}
                </time>{" "}
                –{" "}
                <time dateTime={acceptance.serviceTo}>
                  {acceptance.serviceTo}
                </time>
              </dd>
            </div>
          </dl>
        </div>
      ))}
    </section>
  );
}

function errorMessage(issue: unknown, L: Localize) {
  if (issue instanceof ApiError) {
    if (issue.status === 409)
      return L(
        "Freigabe oder Auftrag wurde geändert. Lade die Quellen erneut.",
        "The approval or order changed. Reload the sources.",
      );
    if ([401, 403, 404].includes(issue.status))
      return L(
        "Der Meilenstein ist für diesen Auftrag nicht verfügbar.",
        "The milestone is unavailable for this order.",
      );
  }
  return L(
    "Die Verknüpfung konnte nicht bestätigt werden. Lade den aktuellen Stand.",
    "The link could not be confirmed. Reload the current state.",
  );
}

export function OrderMilestoneBillingActions({
  resource,
  orderId,
  resumeOrders,
  onLinked,
}: {
  resource: ReturnType<typeof useOrderMilestoneBilling>;
  orderId: string;
  resumeOrders: boolean;
  onLinked: () => void;
}) {
  const { locale } = useWorkspace();
  const { hrefOf } = useShell();
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const title = L(
    "Abrechnungsmeilenstein verknüpfen",
    "Link billing milestone",
  );
  const [selectedId, setSelectedId] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef(false);
  const path = resource.path;
  if (!path) return null;
  const items = resource.view?.items ?? [];
  const available = items.filter(({ status }) => status === "available");
  const linked = items.filter(
    ({ status, serviceProofId }) => status === "linked" && serviceProofId,
  );
  const selected = available.find(
    ({ acceptance }) => acceptance.milestoneId === selectedId,
  );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !path || request.current) return;
    request.current = true;
    setBusy(true);
    setError("");
    try {
      const input = salesMilestoneBillingLinkInput.parse({
        milestoneId: selected.acceptance.milestoneId,
        acceptanceVersion: selected.acceptance.version,
        confirmed: true,
      });
      salesMilestoneBillingItem.parse(await post(path, input));
      setOpen(false);
      resource.refresh();
      onLinked();
    } catch (issue) {
      setError(errorMessage(issue, L));
    } finally {
      request.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      {available.length > 0 && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="sales-link-billing-milestone"
          onClick={() => {
            setSelectedId(
              available.length === 1
                ? available[0]!.acceptance.milestoneId
                : "",
            );
            setError("");
            setOpen(true);
          }}
        >
          {title}
        </Button>
      )}
      {linked.map(
        ({ acceptance, serviceProofId }) =>
          serviceProofId && (
            <Button key={acceptance.id} asChild size="sm" variant="outline">
              <AppLink
                data-testid="sales-milestone-new-invoice"
                href={newServiceInvoiceDraftHref(
                  hrefOf("sales-record"),
                  serviceProofId,
                  orderId,
                  resumeOrders,
                )}
              >
                {L(
                  "Rechnungsentwurf aus Meilenstein",
                  "Invoice draft from milestone",
                )}
                {linked.length > 1 && ` · ${acceptance.title}`}
              </AppLink>
            </Button>
          ),
      )}
      {open && (
        <Modal title={title} onClose={() => !busy && setOpen(false)}>
          <form
            className="work-stack min-w-0"
            onSubmit={(event) => void submit(event)}
            data-testid="sales-milestone-link-form"
          >
            <label>
              <span>{L("Abrechnungsmeilenstein", "Billing milestone")}</span>
              <select
                className="input"
                required
                value={selected?.acceptance.milestoneId ?? ""}
                disabled={busy}
                onChange={(event) => setSelectedId(event.currentTarget.value)}
              >
                <option value="">
                  {L("Meilenstein wählen", "Choose a milestone")}
                </option>
                {available.map(({ acceptance }) => (
                  <option key={acceptance.id} value={acceptance.milestoneId}>
                    {acceptance.title}
                  </option>
                ))}
              </select>
            </label>
            {selected && (
              <MilestoneBillingProjection items={[selected]} linkReview />
            )}
            {error && (
              <Alert kind="error">
                {error}{" "}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={resource.refresh}
                >
                  {L("Neu laden", "Reload")}
                </Button>
              </Alert>
            )}
            <Button type="submit" disabled={!selected || busy}>
              {L(
                "Freigegebenen Meilenstein verknüpfen",
                "Link approved milestone",
              )}
            </Button>
          </form>
        </Modal>
      )}
    </>
  );
}
