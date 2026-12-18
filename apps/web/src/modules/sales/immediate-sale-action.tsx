"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import {
  Alert,
  Badge,
  Button,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { ApiError, api, post, useResource } from "@/lib/api";
import type { SalesRecord } from "../../../../../packages/schemas/src/sales-record";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import { financePath, salesOrdersResume } from "./api";
import {
  DiscountApprovalPreview,
  useDiscountApprovalPreview,
} from "./discount-approval";
import { useSalesWork, useWorkDraft } from "./work-tabs";
import { salesDiscountSource } from "../../../../../packages/schemas/src/sales-discount-approval";

import {
  salesImmediateSaleInput,
  salesImmediateSaleView,
  type SalesImmediateSale,
  type SalesImmediateSaleInput,
} from "../../../../../packages/schemas/src/sales-immediate-sale";

function invoiceHref(
  recordHref: string,
  orderId: string,
  invoiceId: string,
  stage: "draft" | "issued",
  resumeOrders: boolean,
) {
  return `${recordHref}?${new URLSearchParams({
    kind: "invoice",
    ...(stage === "draft" && { mode: "draft" }),
    id: invoiceId,
    order: orderId,
    directSale: "1",
    ...(resumeOrders && { [salesOrdersResume]: "1" }),
  })}`;
}

function failureMessage(error: unknown, L: (de: string, en: string) => string) {
  if (!(error instanceof ApiError) || error.status >= 500) {
    return L(
      "Die Buchung wurde nicht bestätigt. Du kannst denselben Vorgang erneut versuchen.",
      "The booking could not be confirmed. You can retry the same operation.",
    );
  }
  if ([401, 403, 404].includes(error.status)) {
    return L(
      "Die Buchung ist mit deinen aktuellen Rechten oder verfügbaren Modulen nicht möglich.",
      "Your current access or available modules do not permit booking.",
    );
  }
  if (/STOCK|RESERV|QUANTITY.*AVAILABLE|WAREHOUSE/.test(error.code)) {
    return L(
      "Prüfe den verfügbaren Bestand und die gewählten Mengen.",
      "Check the available stock and selected quantities.",
    );
  }
  if (/DATE|SOLD_ON/.test(error.code)) {
    return L("Prüfe das Verkaufsdatum.", "Check the sale date.");
  }
  return L(
    "Der Direktverkauf konnte nicht gebucht werden. Prüfe den aktuellen Vorgang.",
    "The direct sale could not be booked. Check the current sale.",
  );
}

export function ImmediateSaleAction({
  orderId,
  expectedVersion,
  canWrite,
  resumeOrders,
  onChanged,
}: {
  orderId: string;
  expectedVersion?: number;
  canWrite: boolean;
  resumeOrders: boolean;
  onChanged: () => void;
}) {
  const { project, locale } = useWorkspace();
  const { hrefOf } = useShell();
  const router = useRouter();
  const work = useSalesWork();
  const dirty = useSyncExternalStore(
    work.subscribe,
    () =>
      work
        .tabs()
        .some(
          (tab) => tab.key === `order:${orderId}` && (tab.dirty || tab.saving),
        ),
    () => false,
  );
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const path = `${financePath(project.id)}/sales/orders/${orderId}/immediate-sale`;
  const resource = useResource<SalesImmediateSale>(path);
  const serverState =
    resource.path === path && resource.data?.orderId === orderId
      ? resource.data
      : null;
  const [booked, setBooked] = useState<SalesImmediateSale | null>(null);
  const state =
    serverState?.status === "issued" ? serverState : (booked ?? serverState);
  const [attempt, setAttempt] = useWorkDraft<SalesImmediateSaleInput | null>(
    `immediate-sale:${orderId}`,
    "booking",
    null,
  );
  const [soldOn, setSoldOn] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const recordHref = hrefOf("sales-record");
  const title = L("Direktverkauf buchen", "Book direct sale");
  const canBook =
    canWrite &&
    !dirty &&
    expectedVersion !== undefined &&
    (state?.status === "draft" || (!state && Boolean(attempt)));
  const discountSelector =
    open && canBook && !attempt
      ? (salesDiscountSource.safeParse({
          kind: "immediate_sale",
          id: orderId,
          version: expectedVersion,
          soldOn,
        }).data ?? null)
      : null;
  const discountReview = useDiscountApprovalPreview(discountSelector);
  const allowed = Boolean(attempt) || discountReview.canProceed;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      lock.current ||
      !canBook ||
      !allowed ||
      !soldOn ||
      expectedVersion === undefined
    )
      return;
    const parsed = salesImmediateSaleInput.safeParse(
      attempt ?? {
        requestId: crypto.randomUUID(),
        expectedVersion,
        soldOn,
        confirmed: true,
      },
    );
    if (!parsed.success) {
      setError(L("Prüfe das Verkaufsdatum.", "Check the sale date."));
      return;
    }
    const input = parsed.data;
    const origin = window.location.pathname + window.location.search;
    lock.current = true;
    setAttempt(input);
    setPending(true);
    setError("");
    try {
      const result = salesImmediateSaleView.parse(
        await post<unknown>(path, input),
      );
      const invoiceId =
        result.status === "issued"
          ? result.issuedInvoiceId
          : result.status === "invoicing"
            ? result.invoiceDraftId
            : undefined;
      if (result.orderId !== orderId || !invoiceId) {
        throw new Error("Direct sale response does not match the booking");
      }
      setBooked(result);
      setAttempt(null);
      setOpen(false);
      onChanged();
      if (window.location.pathname + window.location.search !== origin) return;
      const orderTab = work
        .tabs()
        .find((tab) => tab.key === `order:${orderId}`);
      if (orderTab) {
        const href =
          recordHref +
          "?" +
          new URLSearchParams({
            kind: "order",
            id: orderId,
            ...(resumeOrders && { [salesOrdersResume]: "1" }),
          });
        work.remember({ ...orderTab, href, dirty: false, saving: false });
        // Booking already succeeded. Refresh the official number independently
        // so an unavailable read cannot turn a booked sale into a retry.
        void api<SalesRecord>(
          `${financePath(project.id)}/sales/records/order/${orderId}`,
        )
          .then((record) => {
            const tab = work.tabs().find((item) => item.key === orderTab.key);
            if (
              tab?.href === href &&
              record.kind === "order" &&
              record.id === orderId &&
              record.state === "closed"
            ) {
              work.remember({ ...tab, title: record.reference });
            }
          })
          .catch(() => undefined);
      }
      router.push(
        invoiceHref(
          recordHref,
          orderId,
          invoiceId,
          result.status === "issued" ? "issued" : "draft",
          resumeOrders,
        ),
      );
    } catch (failure) {
      const uncertain = !(failure instanceof ApiError) || failure.status >= 500;
      if (!uncertain) {
        setAttempt(null);
        resource.refresh();
        if (
          failure instanceof ApiError &&
          failure.code.startsWith("SALES_DISCOUNT_")
        ) {
          discountReview.refresh();
          setError(
            L(
              "Prüfe den aktuellen Rabattfreigabestatus.",
              "Check the current discount approval status.",
            ),
          );
          return;
        }
        if (
          failure instanceof ApiError &&
          failure.status === 409 &&
          /VERSION|CONFLICT|NOT_DRAFT/.test(failure.code)
        )
          onChanged();
      }
      setError(failureMessage(failure, L));
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  return (
    <div className="work-inline min-w-0" data-testid="sales-immediate-sale">
      {state?.status === "issued" && state.issuedInvoiceId ? (
        <>
          <Badge tone="success">{L("Abgerechnet", "Invoiced")}</Badge>
          <Button asChild size="sm" variant="outline">
            <AppLink
              href={invoiceHref(
                recordHref,
                orderId,
                state.issuedInvoiceId,
                "issued",
                resumeOrders,
              )}
            >
              {L("Ausgestellte Rechnung öffnen", "Open issued invoice")}
            </AppLink>
          </Button>
        </>
      ) : state?.status === "invoicing" && state.invoiceDraftId ? (
        <>
          <Badge>{L("Gebucht", "Booked")}</Badge>
          <Button asChild size="sm" variant="outline">
            <AppLink
              href={invoiceHref(
                recordHref,
                orderId,
                state.invoiceDraftId,
                "draft",
                resumeOrders,
              )}
            >
              {L("Rechnungsentwurf öffnen", "Open invoice draft")}
            </AppLink>
          </Button>
        </>
      ) : canBook ? (
        <Button
          type="button"
          size="sm"
          disabled={pending}
          onClick={() => {
            if (!attempt) setError("");
            setOpen(true);
          }}
        >
          {attempt ? L("Buchung fortsetzen", "Resume booking") : title}
        </Button>
      ) : resource.errorPath === path && resource.error ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={resource.refresh}
        >
          {L("Direktverkauf erneut laden", "Reload direct sale")}
        </Button>
      ) : resource.loading ? (
        <Loading
          label={L("Direktverkauf wird geladen …", "Loading direct sale…")}
        />
      ) : null}
      {open && canWrite && (
        <Modal title={title} onClose={() => !lock.current && setOpen(false)}>
          <form
            className="work-stack"
            data-testid="sales-immediate-sale-form"
            onSubmit={(event) => void submit(event)}
          >
            {error && <Alert kind="error">{error}</Alert>}
            <label>
              {L("Verkaufsdatum", "Sold on")}
              <Input
                type="date"
                name="soldOn"
                required
                value={attempt?.soldOn ?? soldOn}
                disabled={Boolean(attempt) || pending}
                onChange={(event) => setSoldOn(event.currentTarget.value)}
              />
            </label>
            {!attempt && (
              <DiscountApprovalPreview
                review={discountReview}
                disabled={pending || !canBook}
              />
            )}
            <p>
              {L(
                "Beim Buchen wird der erforderliche Warenabgang ausgeführt und der Rechnungsentwurf erstellt.",
                "Booking posts the required stock issue and creates the invoice draft.",
              )}
            </p>
            <div className="work-inline justify-end">
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => setOpen(false)}
              >
                {L("Schließen", "Close")}
              </Button>
              <Button type="submit" disabled={pending || !canBook || !allowed}>
                {pending
                  ? L("Wird gebucht …", "Booking…")
                  : attempt
                    ? L("Direktverkauf erneut versuchen", "Retry direct sale")
                    : L("Direktverkauf bestätigen", "Confirm direct sale")}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
