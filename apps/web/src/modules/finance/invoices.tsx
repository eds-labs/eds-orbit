"use client";
import { CommerceLifecycleLink } from "@/platform/commerce/lifecycle-link";
import { ErpPageStar } from "@/platform/erp/workspace";
import { useCallback, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { X } from "lucide-react";
import { useResource } from "@/lib/api";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Skeleton,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { AppLink } from "@/platform/ui/app-link";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import { requestRecordNavigation } from "@/platform/ui/record-transition";
import { useShell } from "@/platform/shell/shell-context";
import { cn } from "@/lib/utils";
import {
  financeApi,
  financePath,
  query,
  type Account,
  type Invoice,
  type InvoiceDetail,
} from "./api";
import { useFinanceAccess } from "./access";
import { paramsHref } from "./entries";
import { financeText, type FinanceText } from "./labels";
import { useLast, useMasterData } from "./lists";
import { formatMoney } from "./money";
import { payable, PaymentFormView, sameSettlement } from "./payment-form";
import { DetailBack, useDetailFocus } from "./detail-head";
import { ReasonDialog } from "./void-dialog";
import { FinanceRefundPanel } from "./refunds";

// Invoices, receipts and credit notes with what is still open (spec §9).
// Direction, status and the open invoice live in the URL, so the attention
// link `?status=overdue` opens the overdue ones. "Overdue" is derived by the
// server. Payments are recorded for the selected open invoices; voiding an
// invoice or a payment asks for a reason first.

export const DIRECTIONS = ["payable", "receivable"] as const;
export const STATUSES = [
  "open",
  "partially_paid",
  "paid",
  "void",
  "overdue",
] as const;
const LIMIT = 500;

export type InvoiceFilters = { direction: string; status: string };

/** The filters named in the URL; unknown values are dropped. */
export function invoiceFilters(
  params: Pick<URLSearchParams, "get"> | null,
): InvoiceFilters {
  const direction = params?.get("direction") ?? "";
  const status = params?.get("status") ?? "";
  return {
    direction: DIRECTIONS.find((d) => d === direction) ?? "",
    status: STATUSES.find((s) => s === status) ?? "",
  };
}

const genericPayable = (invoice: Invoice) =>
  !invoice.refundPaymentLocked && payable(invoice);

const fill = (text: string, values: Record<string, string>) =>
  Object.entries(values).reduce(
    (out, [key, value]) => out.replace(`{${key}}`, () => value),
    text,
  );

const statusTone = (status: string) =>
  status === "overdue"
    ? "danger"
    : status === "paid"
      ? "success"
      : status === "partially_paid"
        ? "warning"
        : "neutral";

/** What a credit note credits, as text. */
function creditsText(
  t: FinanceText,
  invoice: Invoice,
  all: readonly Invoice[],
) {
  if (invoice.kind !== "credit_note" || !invoice.creditsInvoiceId) return null;
  const target = all.find((i) => i.id === invoice.creditsInvoiceId);
  return target?.number
    ? fill(t.invoices.credits, { number: target.number })
    : t.invoices.creditsOther;
}

type Dialog =
  | { type: "voidInvoice"; invoice: InvoiceDetail }
  | { type: "voidPayment"; paymentId: string };

type PaymentTarget = { type: "list" } | { type: "invoice"; id: string };
type PaymentSubmission = {
  pending: boolean;
  isLocked: () => boolean;
  submit: (body: Record<string, unknown>) => Promise<void>;
};

/** The open invoice: totals, payments and the correction actions. */
function InvoiceDetailPanel({
  t,
  locale,
  invoiceId,
  counterpartyName,
  canWrite,
  accounts,
  baseCurrency,
  paying,
  payment,
  canStartPayment,
  onPaymentChange,
  onClose,
  onChanged,
}: {
  t: FinanceText;
  locale: string;
  invoiceId: string;
  counterpartyName: (id: string | null) => string;
  canWrite: boolean;
  accounts: Account[];
  baseCurrency: string;
  paying: boolean;
  payment: PaymentSubmission;
  canStartPayment: boolean;
  onPaymentChange: (open: boolean) => void;
  onClose: () => void;
  onChanged: (message: string) => void;
}) {
  const v = t.invoices;
  const { project } = useWorkspace();
  const finance = financeApi(project.id);
  const reviewHref = `${useShell().hrefOf("finance")}/review`;
  const detail = useResource<InvoiceDetail>(
    financePath(project.id, `/invoices/${encodeURIComponent(invoiceId)}`),
  );
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const lastInvoice = useLast(detail.data);
  const invoice = detail.error ? null : lastInvoice;
  const heading = useDetailFocus(Boolean(invoice));
  const paymentHeading = useCallback((element: HTMLHeadingElement | null) => {
    element?.focus();
  }, []);
  const detailBack = (
    <fieldset className="contents" disabled={payment.pending}>
      <DetailBack label={t.manage.back} onBack={onClose} />
    </fieldset>
  );
  if (!invoice)
    return (
      <article className="panel finance-detail" aria-label={v.detail}>
        {detailBack}
        <div className="panel-head">
          <h2>{v.detail}</h2>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t.manage.close}
            disabled={payment.pending}
            onClick={onClose}
          >
            <X aria-hidden size={16} />
          </Button>
        </div>
        <div className="finance-body">
          {detail.error ? (
            <ResourceError error={detail.error} retry={detail.refresh} />
          ) : (
            <Skeleton />
          )}
        </div>
      </article>
    );
  const done = (message: string) => {
    setDialog(null);
    detail.refresh();
    onChanged(message);
  };
  const isReceipt = invoice.kind === "receipt";
  const ownCustomerCredit =
    invoice.kind === "credit_note" &&
    invoice.direction === "receivable" &&
    !invoice.creditsInvoiceId;
  const canVoid =
    !invoice.salesCorrectionManaged &&
    !invoice.refundPaymentLocked &&
    invoice.status !== "void";
  return (
    <article
      className="panel finance-detail"
      aria-label={invoice.number ?? v.detail}
      data-testid="finance-invoice-detail"
    >
      {detailBack}
      <div className="panel-head">
        <div>
          <h2 ref={heading} tabIndex={-1}>
            {invoice.number ?? v.unnumbered}
          </h2>
          <p className="finance-detail-meta">
            <Badge>{v.kinds[invoice.kind] ?? invoice.kind}</Badge>
            <Badge tone={statusTone(invoice.displayStatus)}>
              {v.statuses[invoice.displayStatus] ?? invoice.displayStatus}
            </Badge>
            <span>{counterpartyName(invoice.counterpartyId)}</span>
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t.manage.close}
          disabled={payment.pending}
          onClick={onClose}
        >
          <X aria-hidden size={16} />
        </Button>
      </div>
      <div className="finance-body">
        <CommerceLifecycleLink kind="invoice" recordId={invoiceId} />
        <dl className="finance-sums">
          <div>
            <dt>{v.totalNet}</dt>
            <dd>{formatMoney(invoice.netMicros, invoice.currency, locale)}</dd>
          </div>
          <div>
            <dt>{v.totalTax}</dt>
            <dd>{formatMoney(invoice.taxMicros, invoice.currency, locale)}</dd>
          </div>
          <div>
            <dt>{v.columns.total}</dt>
            <dd>
              {formatMoney(invoice.totalMicros, invoice.currency, locale)}
            </dd>
          </div>
          {invoice.appliedAdvanceMicros !== undefined && (
            <div>
              <dt>{v.appliedAdvances}</dt>
              <dd>
                {formatMoney(
                  invoice.appliedAdvanceMicros,
                  invoice.currency,
                  locale,
                )}
              </dd>
            </div>
          )}
          <div>
            <dt>{v.columns.open}</dt>
            <dd>
              {invoice.openAmountMicros === null
                ? "—"
                : formatMoney(
                    invoice.openAmountMicros,
                    invoice.currency,
                    locale,
                  )}
            </dd>
          </div>
        </dl>
        {invoice.documentId && (
          <p>
            <AppLink
              className="text-link"
              href={`${reviewHref}?document=${encodeURIComponent(invoice.documentId)}`}
            >
              {v.document}
            </AppLink>
          </p>
        )}
        {canWrite && genericPayable(invoice) && (
          <div className="finance-detail-actions">
            {paying ? (
              <section className="w-full min-w-0" aria-label={t.payment.title}>
                <h3 ref={paymentHeading} tabIndex={-1}>
                  {t.payment.title}
                </h3>
                <PaymentFormView
                  t={t}
                  locale={locale}
                  invoices={[invoice]}
                  accounts={accounts}
                  baseCurrency={baseCurrency}
                  pending={payment.pending}
                  onSubmit={payment.submit}
                  onCancel={() => onPaymentChange(false)}
                />
              </section>
            ) : (
              <Button
                disabled={!canStartPayment || detail.loading}
                onClick={() => onPaymentChange(true)}
              >
                {v.recordPayment}
              </Button>
            )}
          </div>
        )}
        {ownCustomerCredit && (
          <FinanceRefundPanel
            invoiceId={invoice.id}
            reference={invoice.number ?? v.unnumbered}
            canWrite={canWrite}
            accounts={accounts}
            baseCurrency={baseCurrency}
            disabled={payment.pending || paying}
            onChanged={done}
          />
        )}
        <h3>{v.payments}</h3>
        {invoice.allocations.length === 0 ? (
          <p className="panel-note">{v.noPayments}</p>
        ) : (
          <ul className="settings-rows">
            {invoice.allocations.map((a, index) => (
              <li key={a.id} className="finance-link-row">
                <span>
                  {fill(v.paymentLine, { n: String(index + 1) })}:{" "}
                  {a.voidedAt ? (
                    <>
                      <s>
                        {formatMoney(a.amountMicros, invoice.currency, locale)}
                      </s>{" "}
                      <Badge tone="neutral">{v.voided}</Badge>
                    </>
                  ) : (
                    formatMoney(a.amountMicros, invoice.currency, locale)
                  )}
                </span>
                {canWrite &&
                  !isReceipt &&
                  !a.voidedAt &&
                  !a.refundManaged &&
                  invoice.status !== "void" && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={payment.pending}
                      onClick={() =>
                        setDialog({
                          type: "voidPayment",
                          paymentId: a.paymentId,
                        })
                      }
                    >
                      {v.voidPayment}
                    </Button>
                  )}
              </li>
            ))}
          </ul>
        )}
        {invoice.salesCorrectionManaged && (
          <Badge>{v.salesCorrectionManaged}</Badge>
        )}
        {canWrite && canVoid && (
          <div className="finance-detail-actions">
            <Button
              variant="outline"
              disabled={payment.pending}
              onClick={() => setDialog({ type: "voidInvoice", invoice })}
            >
              {v.voidInvoice}
            </Button>
          </div>
        )}
      </div>
      {canWrite && canVoid && dialog?.type === "voidInvoice" && (
        <ReasonDialog
          t={t}
          title={v.voidInvoiceTitle}
          body={v.voidInvoiceBody}
          confirmLabel={v.voidInvoice}
          run={(reason) =>
            finance.invoices.void(dialog.invoice.id, {
              version: dialog.invoice.version,
              reason,
            })
          }
          onDone={() => done(v.voidDone)}
          onClose={() => setDialog(null)}
          onStale={detail.refresh}
        />
      )}
      {canWrite &&
        dialog?.type === "voidPayment" &&
        !invoice.allocations.some(
          (allocation) =>
            allocation.paymentId === dialog.paymentId &&
            allocation.refundManaged,
        ) && (
          <ReasonDialog
            t={t}
            title={v.voidPaymentTitle}
            body={v.voidPaymentBody}
            confirmLabel={v.voidPayment}
            run={(reason) =>
              finance.payments.void(dialog.paymentId, { reason })
            }
            onDone={() => done(v.voidDone)}
            onClose={() => setDialog(null)}
          />
        )}
    </article>
  );
}

export function FinanceInvoices() {
  const { project, identity } = useWorkspace();
  return (
    <FinanceInvoicesWorkspace
      key={`${identity.user.id}:${project.workspaceId}:${project.id}`}
    />
  );
}

function FinanceInvoicesWorkspace() {
  const { project } = useWorkspace();
  const lock = useRef(false);
  const [pending, setPending] = useState(false);
  const [paymentCount, setPaymentCount] = useState(0);

  async function submit(body: Record<string, unknown>) {
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    try {
      await financeApi(project.id).payments.post(body);
      setPaymentCount((count) => count + 1);
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  return (
    <FinanceInvoicesContent
      // Fetch both the current list and the selected invoice again after a
      // payment before any newly opened form can use their open balances.
      key={paymentCount}
      paymentRecorded={paymentCount > 0}
      payment={{ pending, isLocked: () => lock.current, submit }}
    />
  );
}

function FinanceInvoicesContent({
  payment,
  paymentRecorded,
}: {
  payment: PaymentSubmission;
  paymentRecorded: boolean;
}) {
  const { project, locale, t: word } = useWorkspace();
  const t = financeText(locale);
  const v = t.invoices;
  const { write } = useFinanceAccess();
  const router = useRouter();
  const pathname = usePathname() ?? "";
  const params = useSearchParams();
  const filters = invoiceFilters(params);
  const selected = params?.get("invoice") ?? null;
  const master = useMasterData(project.id);
  const list = useResource<{ items: Invoice[] }>(
    financePath(
      project.id,
      `/invoices${query({
        direction: filters.direction,
        status: filters.status,
        limit: LIMIT,
      })}`,
    ),
  );
  const lastList = useLast(list.data);
  const items = list.error ? null : (lastList?.items ?? null);
  const [picked, setPicked] = useState<string[]>([]);
  const [paymentTarget, setPaymentTarget] = useState<PaymentTarget | null>(
    null,
  );
  const payingInvoice =
    write && paymentTarget?.type === "invoice" && paymentTarget.id === selected;
  const [notice, setNotice] = useState<string | null>(
    paymentRecorded ? t.payment.done : null,
  );
  const navigate = (change: Record<string, string | null>) => {
    if (payment.isLocked()) return;
    requestRecordNavigation(() => {
      if (payment.isLocked()) return;
      if ("invoice" in change && change.invoice !== selected) {
        setPaymentTarget((target) =>
          target?.type === "invoice" ? null : target,
        );
      }
      router.replace(paramsHref(pathname, params, change));
    });
  };
  const baseCurrency = master.settings?.baseCurrency ?? "USD";
  const names = new Map(master.counterparties.map((c) => [c.id, c.name]));
  const nameOf = (id: string | null) => (id ? (names.get(id) ?? "—") : "—");
  const chosen = (items ?? []).filter(
    (i) => picked.includes(i.id) && genericPayable(i),
  );
  const payingList =
    write && paymentTarget?.type === "list" && chosen.length > 0;
  const together = sameSettlement(chosen);
  const toggle = (id: string) => {
    if (payment.isLocked()) return;
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  };
  const refresh = () => list.refresh();

  return (
    <>
      <PageHead
        title={v.title}
        description={v.intro}
        eyebrow={word("moduleEyebrow")}
      >
        <ErpPageStar />
      </PageHead>
      {notice && <Alert kind="success">{notice}</Alert>}
      {payingList && (
        <section className="panel" aria-label={t.payment.title}>
          <div className="panel-head">
            <h2>{t.payment.title}</h2>
          </div>
          <div className="finance-body">
            <PaymentFormView
              key={chosen.map((i) => i.id).join(",")}
              t={t}
              locale={locale}
              invoices={chosen}
              accounts={master.accounts}
              baseCurrency={baseCurrency}
              pending={payment.pending}
              onSubmit={payment.submit}
              onCancel={() => {
                if (!payment.isLocked()) setPaymentTarget(null);
              }}
            />
          </div>
        </section>
      )}
      <div className={cn("finance-review", selected && "finance-review-open")}>
        <section className="panel finance-queue" aria-label={v.list}>
          <div className="panel-head">
            <h2>{v.list}</h2>
            {write && (
              <div className="finance-noprint">
                <Button
                  disabled={
                    chosen.length === 0 ||
                    !together ||
                    payingList ||
                    payingInvoice ||
                    payment.pending ||
                    list.loading
                  }
                  onClick={() => {
                    if (!payment.isLocked()) setPaymentTarget({ type: "list" });
                  }}
                >
                  {v.recordPayment}
                  {chosen.length > 0
                    ? ` (${fill(v.selected, { n: String(chosen.length) })})`
                    : ""}
                </Button>
              </div>
            )}
          </div>
          <form
            className="finance-filters"
            role="search"
            aria-label={t.entries.filters}
            onSubmit={(ev) => ev.preventDefault()}
          >
            <label>
              <span>{v.direction}</span>
              <select
                id="finance-invoices-direction"
                className="input"
                value={filters.direction}
                disabled={payment.pending}
                onChange={(ev) => navigate({ direction: ev.target.value })}
              >
                <option value="">{v.all}</option>
                {DIRECTIONS.map((d) => (
                  <option key={d} value={d}>
                    {v.directions[d]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>{v.status}</span>
              <select
                id="finance-invoices-status"
                className="input"
                value={filters.status}
                disabled={payment.pending}
                onChange={(ev) => navigate({ status: ev.target.value })}
              >
                <option value="">{v.all}</option>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {v.statuses[s]}
                  </option>
                ))}
              </select>
            </label>
          </form>
          <div className="finance-body">
            {write && chosen.length > 0 && !together && (
              <Alert kind="warning">{t.payment.mixed}</Alert>
            )}
            {write &&
              chosen.length === 0 &&
              items &&
              items.some(genericPayable) && (
                <p className="panel-note">{v.selectToPay}</p>
              )}
            {master.error && (
              <ResourceError error={master.error} retry={master.retry} />
            )}
            {items === null && list.error ? (
              <ResourceError error={list.error} retry={list.refresh} />
            ) : items === null ? (
              <Skeleton />
            ) : items.length === 0 ? (
              <Empty
                title={
                  filters.direction || filters.status
                    ? v.emptyFiltered
                    : v.empty
                }
                description={
                  filters.direction || filters.status ? undefined : v.emptyBody
                }
              />
            ) : (
              <div
                className="table-wrap"
                role="region"
                aria-label={v.list}
                tabIndex={0}
              >
                <table className="finance-table">
                  <thead>
                    <tr>
                      {write && (
                        <th scope="col">
                          <span className="sr-only">{v.columns.select}</span>
                        </th>
                      )}
                      <th scope="col">{v.columns.number}</th>
                      <th scope="col">{v.columns.counterparty}</th>
                      <th scope="col">{v.columns.kind}</th>
                      <th scope="col">{v.columns.due}</th>
                      <th scope="col" className="finance-num">
                        {v.columns.total}
                      </th>
                      <th scope="col" className="finance-num">
                        {v.columns.open}
                      </th>
                      <th scope="col">{v.columns.status}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((inv) => {
                      const credits = creditsText(t, inv, items);
                      return (
                        <tr
                          key={inv.id}
                          data-selected={inv.id === selected || undefined}
                        >
                          {write && (
                            <td>
                              {genericPayable(inv) && (
                                <input
                                  type="checkbox"
                                  aria-label={`${v.columns.select}: ${inv.number ?? inv.issueDate}`}
                                  checked={picked.includes(inv.id)}
                                  disabled={payment.pending}
                                  onChange={() => toggle(inv.id)}
                                />
                              )}
                            </td>
                          )}
                          <th scope="row">
                            <button
                              type="button"
                              className="text-link"
                              aria-current={
                                inv.id === selected ? "true" : undefined
                              }
                              disabled={payment.pending}
                              onClick={() => navigate({ invoice: inv.id })}
                            >
                              {inv.number ?? v.unnumbered}
                            </button>
                            {credits && (
                              <small className="field-hint">{credits}</small>
                            )}
                          </th>
                          <td>{nameOf(inv.counterpartyId)}</td>
                          <td>{v.kinds[inv.kind] ?? inv.kind}</td>
                          <td>
                            {inv.dueDate ? inv.dueDate.slice(0, 10) : "—"}
                          </td>
                          <td className="finance-num">
                            {formatMoney(inv.totalMicros, inv.currency, locale)}
                          </td>
                          <td className="finance-num">
                            {inv.openAmountMicros === null
                              ? "—"
                              : formatMoney(
                                  inv.openAmountMicros,
                                  inv.currency,
                                  locale,
                                )}
                          </td>
                          <td>
                            <Badge tone={statusTone(inv.displayStatus)}>
                              {v.statuses[inv.displayStatus] ??
                                inv.displayStatus}
                            </Badge>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
        {selected && (
          <InvoiceDetailPanel
            key={selected}
            t={t}
            locale={locale}
            invoiceId={selected}
            counterpartyName={nameOf}
            canWrite={write}
            accounts={master.accounts}
            baseCurrency={baseCurrency}
            paying={payingInvoice}
            payment={payment}
            canStartPayment={!payingList && !payment.pending && !list.loading}
            onPaymentChange={(open) => {
              if (payment.isLocked()) return;
              setPaymentTarget((target) => {
                if (open) return { type: "invoice", id: selected };
                return target?.type === "invoice" && target.id === selected
                  ? null
                  : target;
              });
            }}
            onClose={() => navigate({ invoice: null })}
            onChanged={(message) => {
              setNotice(message);
              refresh();
            }}
          />
        )}
      </div>
    </>
  );
}
