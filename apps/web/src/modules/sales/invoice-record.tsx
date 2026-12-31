"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Loading,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { useShell } from "@/platform/shell/shell-context";
import {
  ErpStudioLayoutTools,
  useErpStudioLayout,
} from "@/platform/studio/erp-layout";
import {
  studioNodeReachable,
  useStudioNavigation,
  type StudioAccess,
} from "@/platform/studio/layout-navigation";
import { StudioLayoutRuntime } from "@/platform/studio/layout-runtime";
import { StudioProfilePicker } from "@/platform/studio/profile-runtime";
import { AppLink } from "@/platform/ui/app-link";
import {
  BackToCustomerSales,
  CustomerSalesDocumentLink,
} from "@/platform/ui/partner-sales-navigation";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import { EarlyPaymentDiscountFields } from "@/platform/ui/early-payment-discount";
import { formatExactMoney } from "@/platform/ui/money";
import { RecordWorkspace } from "@/platform/ui/record-workspace";
import {
  SalesInvoiceSettlementPanel,
  useSalesSettlementFinanceRead,
} from "@/platform/ui/sales-invoice-settlement";
import type {
  SalesInvoiceCorrection,
  SalesInvoiceCorrectionContext,
} from "../../../../../packages/schemas/src/sales-invoice-correction";
import type { SalesInvoiceIssueReceipt } from "../../../../../packages/schemas/src/sales-invoice-issue";
import {
  salesRecordParams,
  type SalesRecord,
} from "../../../../../packages/schemas/src/sales-record";
import { walkStudioNodes } from "../../../../../packages/studio/src/layout";
import {
  salesInvoiceComponentIds,
  salesInvoiceDetailStandardLayout,
  salesInvoiceDetailStudioView,
  salesInvoiceFieldIds,
  salesInvoiceQuickStandardLayout,
  salesInvoiceQuickStudioView,
} from "../../../../../packages/studio/src/sales-invoices";
import { useFinanceAccess } from "./access";
import { invoiceHeaderAmount, invoiceHeaderPlan } from "./billing-header";
import { DocumentHeader } from "./document-header";
import { financePath, salesOrdersResume } from "./api";
import {
  SalesDocumentDispatchStatus,
  SalesDocumentOutputActions,
  SalesDocumentPdfAction,
  useSalesDocumentOutput,
  useSalesDocumentPdf,
} from "./document-output";
import { DocumentAddressDetails } from "./document-address-fields";
import {
  InvoiceAdvanceApplication,
  InvoiceAdvanceApplicationFallback,
} from "./invoice-advance-application";
import {
  InvoiceFinanceHandoff,
  invoiceAccountingStatusLabel,
} from "./invoice-finance-handoff";
import {
  InvoiceCorrectionAction,
  InvoiceCorrectionsPanel,
} from "./invoice-corrections";
import { InvoiceRefundsPanel } from "./invoice-refunds";
import {
  SalesXRechnungAction,
  SalesXRechnungStatus,
  useSalesXRechnung,
} from "./invoice-xrechnung";
import { SalesQuantityBasis } from "./sales-position-unit";
import { displaySalesQuantity } from "./sales-position-values";
import { SalesWorkTabs, useSalesWork } from "./work-tabs";

export const resumeInvoices = "resumeInvoices";
export const invoiceIssueHandoff = "invoice-issue-receipt";

export function invoiceRecordHref(base: string, id: string, resume = false) {
  return `${base}?${new URLSearchParams({
    kind: "invoice",
    id,
    ...(resume ? { [resumeInvoices]: "1" } : {}),
  })}`;
}

export function newInvoiceDraftHref(
  base: string,
  deliveryId: string,
  deliveryIds?: readonly string[],
) {
  const params = new URLSearchParams({
    kind: "invoice",
    mode: "draft",
    delivery: deliveryId,
  });
  if (deliveryIds && deliveryIds.length > 1)
    params.set("deliveryIds", deliveryIds.join(","));
  return `${base}?${params}`;
}

export function newServiceInvoiceDraftHref(
  base: string,
  serviceProofId: string,
  orderId: string,
  resume = false,
) {
  return (
    base +
    "?" +
    new URLSearchParams({
      kind: "invoice",
      mode: "draft",
      serviceProof: serviceProofId,
      order: orderId,
      ...(resume ? { [salesOrdersResume]: "1" } : {}),
    })
  );
}

export function serviceProofOrderHref(
  base: string,
  orderId: string,
  resume = false,
) {
  return (
    base +
    "?" +
    new URLSearchParams({
      kind: "order",
      id: orderId,
      studioSection: "serviceProofs",
      ...(resume ? { [salesOrdersResume]: "1" } : {}),
    })
  );
}

export function invoiceSourceLabel(
  state: NonNullable<SalesRecord["invoiceSourceState"]>,
  locale: Locale,
) {
  return {
    verified: { de: "Herkunft belegt", en: "Verified sources" },
    legacy_unverified: {
      de: "Altzuordnung ungeklärt",
      en: "Unresolved historical sources",
    },
    unavailable: { de: "Herkunft nicht verfügbar", en: "Sources unavailable" },
  }[state][locale];
}

type Localize = (de: string, en: string) => string;

function InvoiceDate({
  value,
  locale,
  timeZone = "UTC",
}: {
  value: string;
  locale: Locale;
  timeZone?: string;
}) {
  return (
    <time dateTime={value}>
      {new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeZone,
      }).format(new Date(value))}
    </time>
  );
}

function money(
  amount: string | null | undefined,
  currency: string | null | undefined,
  locale: Locale,
) {
  if (amount === null || amount === undefined) return "—";
  return [locale === "de" ? amount.replace(".", ",") : amount, currency]
    .filter(Boolean)
    .join(" ");
}

export function InvoiceRecord({
  id,
  allowed,
  quick = false,
  returnTo,
  deliveryListHref,
  deliveryHref,
  orderHref,
  customerSalesReturn,
  beforeOpenFull,
}: {
  id: string;
  allowed: boolean;
  quick?: boolean;
  returnTo?: string;
  deliveryListHref?: string;
  deliveryHref?: string;
  orderHref?: string;
  customerSalesReturn?: string;
  beforeOpenFull?: () => void;
}) {
  const { project, locale } = useWorkspace();
  const work = useSalesWork();
  const path = allowed
    ? `${financePath(project.id)}/sales/records/invoice/${id}`
    : null;
  const resource = useResource<SalesRecord>(path);
  const [bookedCorrection, setBookedCorrection] =
    useState<SalesInvoiceCorrection | null>(null);
  const title = locale === "de" ? "Rechnung" : "Invoice";
  const error = resource.errorPath === path ? resource.error : null;
  const unavailable =
    !allowed || (error && [401, 403, 404].includes(error.status));
  if (
    unavailable ||
    error ||
    resource.path !== path ||
    resource.loading ||
    resource.data?.id !== id
  ) {
    return (
      <div className={quick ? "work-stack min-w-0" : "support-page min-w-0"}>
        {!quick && (
          <PageHead title={title} description="">
            <BackToCustomerSales href={customerSalesReturn} locale={locale} />
          </PageHead>
        )}
        {unavailable ? (
          <Alert>
            {locale === "de"
              ? "Diese Rechnung ist für dich nicht verfügbar."
              : "This invoice is unavailable to you."}
          </Alert>
        ) : error ? (
          <ResourceError error={error} retry={resource.refresh} />
        ) : (
          <Loading
            label={
              locale === "de" ? "Rechnung wird geladen …" : "Loading invoice…"
            }
          />
        )}
      </div>
    );
  }
  const receipt = work.read<SalesInvoiceIssueReceipt | null>(
    invoiceIssueHandoff,
    "latest",
    null,
  );
  return (
    <InvoiceLayout
      key={path}
      record={resource.data}
      issueReceipt={
        receipt?.id === id && receipt.number === resource.data.reference
          ? receipt
          : null
      }
      quick={quick}
      returnTo={returnTo}
      deliveryListHref={deliveryListHref}
      deliveryHref={deliveryHref}
      orderHref={orderHref}
      customerSalesReturn={customerSalesReturn}
      beforeOpenFull={beforeOpenFull}
      refresh={resource.refresh}
      bookedCorrection={
        bookedCorrection?.originalInvoiceId === id ? bookedCorrection : null
      }
      onCorrectionBooked={(correction) => {
        setBookedCorrection(correction);
        resource.refresh();
      }}
    />
  );
}

function InvoiceLayout({
  record,
  issueReceipt,
  quick,
  returnTo,
  deliveryListHref,
  deliveryHref,
  orderHref,
  customerSalesReturn,
  beforeOpenFull,
  refresh,
  bookedCorrection,
  onCorrectionBooked,
}: {
  record: SalesRecord;
  issueReceipt: SalesInvoiceIssueReceipt | null;
  quick: boolean;
  returnTo?: string;
  deliveryListHref?: string;
  deliveryHref?: string;
  orderHref?: string;
  customerSalesReturn?: string;
  beforeOpenFull?: () => void;
  refresh: () => void;
  bookedCorrection: SalesInvoiceCorrection | null;
  onCorrectionBooked: (correction: SalesInvoiceCorrection) => void;
}) {
  const { locale, project } = useWorkspace();
  const { features, hrefOf } = useShell();
  const { write } = useFinanceAccess();
  const financeRead = useSalesSettlementFinanceRead();
  const InvoiceBackLink = orderHref ? CustomerSalesDocumentLink : AppLink;
  const pathname = usePathname();
  const params = useSearchParams();
  const heading = useRef<HTMLHeadingElement>(null);
  const [handoffCompleted, setHandoffCompleted] = useState(false);
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const correctionRequested = !quick && params.has("correction");
  const correctionId = salesRecordParams.shape.id.safeParse(
    params.get("correction")?.toLowerCase(),
  ).data;
  const accountingStatus = handoffCompleted
    ? "posted"
    : record.accountingStatus;
  const output = useSalesDocumentOutput(
    "invoice",
    !correctionRequested && record.pdfAvailable ? record.id : undefined,
  );
  const documentPdf = useSalesDocumentPdf(output);
  const xrechnung = useSalesXRechnung(
    record.pdfAvailable ? record.id : undefined,
  );
  const correctionPath =
    financeRead &&
    accountingStatus === "posted" &&
    (!correctionRequested || correctionId)
      ? `${financePath(project.id)}/sales/invoices/${encodeURIComponent(record.id)}/corrections`
      : null;
  const corrections =
    useResource<SalesInvoiceCorrectionContext>(correctionPath);
  const correctionsError =
    corrections.errorPath === correctionPath ? corrections.error : null;
  const showCorrections =
    correctionPath !== null &&
    !(correctionsError && [401, 403, 404].includes(correctionsError.status));
  const correctionContext =
    corrections.path === correctionPath &&
    corrections.data?.originalInvoiceId === record.id
      ? corrections.data
      : null;
  const xrechnungCorrections =
    correctionContext?.corrections.flatMap(({ id, number }) => {
      const artifact = xrechnung.view?.corrections.find(
        (result) => result.kind === "correction" && result.documentId === id,
      );
      return artifact ? [{ reference: number, artifact }] : [];
    }) ?? [];
  const hasRefunds =
    showCorrections &&
    correctionContext?.corrections.some(
      (correction) => correction.refunds && correction.customerCreditInvoiceId,
    );
  const view = quick
    ? salesInvoiceQuickStudioView
    : salesInvoiceDetailStudioView;
  const standard = quick
    ? salesInvoiceQuickStandardLayout
    : salesInvoiceDetailStandardLayout;
  const studio = useErpStudioLayout(
    project.id,
    features?.studioSalesWorkspaces === true,
    view,
    locale,
    standard,
  );
  const hasAllocations = Boolean(
    record.invoiceAllocations?.length ||
    (record.invoiceDeliverySources?.length ?? 0) > 1,
  );
  const access: StudioAccess = {
    view,
    mode: "view",
    canRead: (field) => field.readPermission === "sales.read",
    canReadComponent: (component) => {
      switch (component.id) {
        case salesInvoiceComponentIds.allocations:
          return !quick || hasAllocations;
        case salesInvoiceComponentIds.advanceApplication:
          return Boolean(record.advanceApplication);
        case salesInvoiceComponentIds.xrechnungStatus:
          return xrechnung.view !== null;
        case salesInvoiceComponentIds.settlement:
          return financeRead && Boolean(record.settlement);
        case salesInvoiceComponentIds.corrections:
          return showCorrections;
        case salesInvoiceComponentIds.refunds:
          return Boolean(hasRefunds);
        default:
          return component.permission === "sales.read";
      }
    },
    hasComponentLicense: (license) =>
      license === "module:finance" && financeRead,
  };
  const layout = studio.layout?.nodes.some((node) =>
    studioNodeReachable(node, access),
  )
    ? studio.layout
    : standard(locale);
  const navigation = useStudioNavigation({
    layout,
    locale,
    viewKey: access.view.key,
    canOpen: (node) => studioNodeReachable(node, access),
    syncUrl: !quick && !correctionRequested,
  });
  const placements = [...walkStudioNodes(layout.nodes)];
  const hasPlacement = (componentId: string) =>
    placements.some(
      ({ node, ancestors }) =>
        node.kind === "registered" &&
        node.componentId === componentId &&
        [node, ...ancestors].every((placement) =>
          studioNodeReachable(placement, access),
        ),
    );
  const hideAllocations = !hasPlacement(salesInvoiceComponentIds.allocations);
  const settlement = record.settlement && (
    <SalesInvoiceSettlementPanel settlement={record.settlement} />
  );
  const correctionPanel =
    showCorrections &&
    (correctionContext ? (
      <InvoiceCorrectionsPanel
        context={correctionContext}
        reference={record.reference}
      />
    ) : correctionsError ? (
      <ResourceError error={correctionsError} retry={corrections.refresh} />
    ) : (
      <Loading
        label={L("Korrekturen werden geladen …", "Loading corrections…")}
      />
    ));
  const refundsPanel = hasRefunds && correctionContext && (
    <InvoiceRefundsPanel context={correctionContext} />
  );
  const sourceState = record.invoiceSourceState ?? "unavailable";
  const invoicesHref = `${hrefOf("sales-invoices")}?${resumeInvoices}=1`;
  const recordHref = hrefOf("sales-record");
  const documentStatus = L("Ausgestellt", "Issued");
  const accountingLabel = accountingStatus
    ? invoiceAccountingStatusLabel(accountingStatus, locale)
    : undefined;
  const values = {
    [salesInvoiceFieldIds.documentStatus]: documentStatus,
    [salesInvoiceFieldIds.accountingStatus]: accountingLabel,
    [salesInvoiceFieldIds.issuedOn]: record.documentDate && (
      <InvoiceDate value={record.documentDate} locale={locale} />
    ),
    [salesInvoiceFieldIds.customerName]: record.customerName,
    [salesInvoiceFieldIds.total]: money(record.total, record.currency, locale),
  };
  const deliverySources = record.invoiceDeliverySources ?? [];
  const serviceProofs = new Map(
    record.invoiceAllocations?.flatMap((allocation) => {
      const { serviceProofId, serviceProofReference, performedOn } = allocation;
      return serviceProofId && serviceProofReference && performedOn
        ? [
            [
              serviceProofId,
              {
                orderId: allocation.orderId,
                reference: serviceProofReference,
                performedOn,
              },
            ] as const,
          ]
        : [];
    }),
  );
  const allocations = (
    <div className="work-stack min-w-0">
      {deliverySources.length > 1 && (
        <section
          aria-label={L("Quelllieferungen", "Source deliveries")}
          data-testid="sales-invoice-delivery-sources"
          className="work-stack min-w-0"
        >
          <h3 className="[font-weight:var(--ods-weight-semibold)]">
            {L("Quelllieferungen", "Source deliveries")}
          </h3>
          <ul className="list-disc space-y-ods-4 ps-ods-20">
            {deliverySources.map(
              ({ deliveryId, deliveryReference, deliveredOn }) => (
                <li key={deliveryId} className="[overflow-wrap:anywhere]">
                  <CustomerSalesDocumentLink
                    className="text-link"
                    href={sourceHref(recordHref, "delivery", deliveryId)}
                  >
                    {deliveryReference}
                  </CustomerSalesDocumentLink>
                  {" · "}
                  <InvoiceDate value={deliveredOn} locale={locale} />
                </li>
              ),
            )}
          </ul>
        </section>
      )}
      {serviceProofs.size > 0 && (
        <section
          aria-label={L("Leistungsnachweise", "Service proofs")}
          data-testid="sales-invoice-service-proofs"
          className="work-stack min-w-0"
        >
          <h3 className="[font-weight:var(--ods-weight-semibold)]">
            {L("Leistungsnachweise", "Service proofs")}
          </h3>
          <ul className="list-disc space-y-ods-4 ps-ods-20">
            {[...serviceProofs].map(
              ([id, { orderId, performedOn, reference }]) => (
                <li key={id} className="[overflow-wrap:anywhere]">
                  <CustomerSalesDocumentLink
                    className="text-link"
                    href={serviceProofOrderHref(recordHref, orderId)}
                  >
                    {reference}
                  </CustomerSalesDocumentLink>
                  {" · "}
                  <InvoiceDate value={performedOn} locale={locale} />
                </li>
              ),
            )}
          </ul>
        </section>
      )}
      <InvoiceAllocations
        record={record}
        recordHref={recordHref}
        locale={locale}
        L={L}
      />
    </div>
  );

  useEffect(() => {
    if (!quick || handoffCompleted) heading.current?.focus();
  }, [quick, record.id, handoffCompleted]);

  if (correctionRequested) {
    const hasCorrection = correctionContext?.corrections.some(
      ({ id }) => id === correctionId,
    );
    const correctionExport = xrechnungCorrections.find(
      ({ artifact }) => artifact.documentId === correctionId,
    );
    return (
      <div
        className="work-stack min-w-0"
        data-testid="sales-invoice-correction-detail"
      >
        <PageHead
          title={L("Rechnungskorrektur", "Invoice correction")}
          description=""
        >
          <BackToCustomerSales href={customerSalesReturn} locale={locale} />
          {showCorrections &&
            xrechnung.path &&
            xrechnung.view &&
            correctionExport && (
              <SalesXRechnungAction
                key={`xrechnung:${correctionExport.artifact.documentId}`}
                path={xrechnung.path}
                profile={xrechnung.view.profile}
                artifact={correctionExport.artifact}
                reference={correctionExport.reference}
                write={write}
                onExported={xrechnung.onExported}
                refresh={xrechnung.refresh}
              />
            )}
          <Button asChild size="sm" variant="outline">
            <CustomerSalesDocumentLink
              href={invoiceRecordHref(recordHref, record.id)}
            >
              {L("Zur Originalrechnung", "Open original invoice")}
            </CustomerSalesDocumentLink>
          </Button>
        </PageHead>
        {correctionId &&
        showCorrections &&
        hasCorrection &&
        correctionContext ? (
          <InvoiceCorrectionsPanel
            context={correctionContext}
            reference={record.reference}
            correctionId={correctionId}
          />
        ) : !showCorrections || (correctionContext && !hasCorrection) ? (
          <Alert>
            {L(
              "Diese Korrektur ist für dich nicht verfügbar.",
              "This correction is unavailable to you.",
            )}
          </Alert>
        ) : correctionsError ? (
          <ResourceError error={correctionsError} retry={corrections.refresh} />
        ) : (
          <Loading
            label={L("Korrektur wird geladen …", "Loading correction…")}
          />
        )}
      </div>
    );
  }

  const plan = invoiceHeaderPlan(record, accountingStatus, financeRead);
  const pdf = record.pdfAvailable && (
    <SalesDocumentPdfAction
      pdf={documentPdf}
      variant={plan.primary === "pdf" ? "default" : "outline"}
    />
  );

  const content = (
    <div
      className="work-stack min-w-0"
      data-testid={quick ? "sales-invoice-quick" : "sales-invoice-detail"}
    >
      {!quick && (
        <PageHead title={L("Rechnung", "Invoice")} description="">
          <BackToCustomerSales href={customerSalesReturn} locale={locale} />
          <Button
            asChild
            size="sm"
            variant="outline"
            className="min-h-[var(--ods-mobile-touch-target)] orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)]"
          >
            <InvoiceBackLink
              href={orderHref ?? deliveryHref ?? deliveryListHref ?? invoicesHref}
            >
              {orderHref
                ? L("Zurück zum Auftrag", "Back to order")
                : deliveryHref
                  ? L("Zurück zum Lieferschein", "Back to delivery note")
                  : deliveryListHref
                    ? L("Zurück zu Lieferscheinen", "Back to delivery notes")
                    : L("Zurück zu Rechnungen", "Back to invoices")}
            </InvoiceBackLink>
          </Button>
        </PageHead>
      )}
      {!quick && <SalesWorkTabs />}
      <DocumentHeader
        kind="invoice"
        quick={quick}
        headingRef={heading}
        reference={record.reference}
        customer={record.customerName}
        badges={
          <>
            <Badge tone="success">{documentStatus}</Badge>
            {accountingLabel && (
              <span role="status">
                <Badge
                  tone={accountingStatus === "pending" ? "warning" : "neutral"}
                >
                  {accountingLabel}
                </Badge>
              </span>
            )}
            <Badge
              tone={
                sourceState === "verified"
                  ? "success"
                  : sourceState === "legacy_unverified"
                    ? "warning"
                    : "neutral"
              }
            >
              {invoiceSourceLabel(sourceState, locale)}
            </Badge>
            {plan.settlement && (
              <Badge
                tone={plan.settlement.status === "paid" ? "success" : "neutral"}
              >
                {
                  {
                    unpaid: L("Unbezahlt", "Unpaid"),
                    partially_paid: L(
                      "Teilweise ausgeglichen",
                      "Partly settled",
                    ),
                    paid: L("Bezahlt", "Paid"),
                    corrected: L("Korrigiert", "Corrected"),
                  }[plan.settlement.status]
                }
              </Badge>
            )}
          </>
        }
        facts={[
          {
            label: L("Rechnungsdatum", "Invoice date"),
            value: values[salesInvoiceFieldIds.issuedOn] ?? "—",
          },
          ...(record.dueDate
            ? [
                {
                  label: L("Fällig am", "Due date"),
                  value: <InvoiceDate value={record.dueDate} locale={locale} />,
                },
              ]
            : []),
          {
            label: L("Gesamt (brutto)", "Gross total"),
            value:
              invoiceHeaderAmount(record.total, record.currency, locale) ??
              L("Nicht verfügbar", "Unavailable"),
          },
          ...(plan.settlement && plan.settlement.openAmountMicros !== null
            ? [
                {
                  label: L("Offener Betrag", "Open amount"),
                  value: formatExactMoney(
                    plan.settlement.openAmountMicros,
                    plan.settlement.currency,
                    locale,
                  ),
                },
              ]
            : []),
        ]}
        primary={
          plan.categories ? (
            <InvoiceFinanceHandoff
              base={financePath(project.id)}
              invoiceId={record.id}
              reference={record.reference}
              categoryNeeds={plan.categories}
              invoiceLines={record.lines}
              locale={locale}
              onPosted={() => {
                setHandoffCompleted(true);
                refresh();
              }}
            />
          ) : plan.paymentId ? (
            <Button asChild size="sm">
              <AppLink
                href={`${hrefOf("finance.invoices")}?${new URLSearchParams({ invoice: plan.paymentId })}`}
                onNavigate={beforeOpenFull}
              >
                {L("Zahlung in Finance erfassen", "Record payment in Finance")}
              </AppLink>
            </Button>
          ) : (
            pdf
          )
        }
        primaryPurpose={plan.primary === "pdf" && pdf ? "output" : undefined}
        blocker={
          sourceState === "legacy_unverified"
            ? L(
                "Die historischen Rechnungspositionen lassen sich nicht eindeutig einer Quelle zuordnen. Prüfe den Originalbeleg.",
                "The historical invoice lines could not be matched reliably to a source. Check the original document.",
              )
            : accountingStatus === "pending" && !plan.categories
              ? L(
                  "Die Übergabe ist hier nicht verfügbar. Lass die Rechnung und die Buchungsrechte in Finance prüfen.",
                  "Handoff is unavailable here. Ask Finance to check the invoice and posting permissions.",
                )
              : null
        }
        openRecord={
          quick && (
            <Button
              asChild
              variant="outline"
              size="sm"
              className="min-h-[var(--ods-mobile-touch-target)] orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)]"
            >
              <AppLink
                href={invoiceRecordHref(recordHref, record.id, true)}
                onNavigate={beforeOpenFull}
              >
                {L("Rechnung öffnen", "Open invoice")}
              </AppLink>
            </Button>
          )
        }
        links={<>{plan.primary !== "pdf" && pdf}</>}
        groups={[
          {
            id: "output",
            content: output.path && (
              <>
                <SalesDocumentOutputActions
                  key={record.id}
                  output={output}
                  pdf={documentPdf}
                  viewInMenu={false}
                  write={write}
                />
                {xrechnung.path && xrechnung.view && (
                  <SalesXRechnungAction
                    key={`xrechnung:${xrechnung.view.invoice.documentId}`}
                    path={xrechnung.path}
                    profile={xrechnung.view.profile}
                    artifact={xrechnung.view.invoice}
                    reference={record.reference}
                    write={write}
                    onExported={xrechnung.onExported}
                    refresh={xrechnung.refresh}
                  />
                )}
              </>
            ),
          },
          {
            id: "followup",
            content: correctionPath && correctionContext && (
              <InvoiceCorrectionAction
                context={correctionContext}
                path={correctionPath}
                reference={record.reference}
                onBooked={onCorrectionBooked}
              />
            ),
          },
        ]}
        studio={
          <>
            <ErpStudioLayoutTools
              projectId={project.id}
              locale={locale}
              viewKey={view.key}
              returnTo={
                returnTo ?? (params.size ? `${pathname}?${params}` : pathname)
              }
              active={studio.active}
            />
            {!quick && studio.active && (
              <StudioProfilePicker projectId={project.id} locale={locale} />
            )}
          </>
        }
      />
      {!quick && issueReceipt && (
        <div data-testid="sales-invoice-issue-receipt">
          <Alert kind="success">
            <div className="work-inline">
              <strong>{L("Rechnung ausgestellt", "Invoice issued")}</strong>
              <AppLink
                className="text-link [overflow-wrap:anywhere]"
                href={invoiceRecordHref(recordHref, issueReceipt.id)}
                aria-label={L(
                  `Rechnung ${issueReceipt.number} öffnen`,
                  `Open invoice ${issueReceipt.number}`,
                )}
              >
                {issueReceipt.number}
              </AppLink>
              <InvoiceDate
                value={issueReceipt.issuedAt}
                locale={locale}
                timeZone={project.timezone}
              />
            </div>
          </Alert>
        </div>
      )}
      {bookedCorrection &&
        correctionContext?.corrections.some(
          ({ id }) => id === bookedCorrection.id,
        ) && (
          <Alert kind="success">
            {L(
              `Korrektur ${bookedCorrection.number} gebucht.`,
              `Correction ${bookedCorrection.number} booked.`,
            )}
          </Alert>
        )}
      {studio.loading && !studio.active ? (
        <Loading label={L("Layout wird geladen …", "Loading layout…")} />
      ) : (
        <>
          <StudioLayoutRuntime
            {...access}
            layout={layout}
            locale={locale}
            navigation={quick ? undefined : navigation}
            canWrite={() => false}
            renderField={(node, field) => (
              <dl className="record-detail min-w-0">
                <div>
                  <dt>{node.label ?? field.label[locale]}</dt>
                  <dd className="[overflow-wrap:anywhere]">
                    {values[field.id as keyof typeof values] ?? "—"}
                  </dd>
                </div>
              </dl>
            )}
            renderComponent={(_node, component) => {
              switch (component.id) {
                case salesInvoiceComponentIds.allocations:
                  return allocations;
                case salesInvoiceComponentIds.dispatchStatus:
                  return <SalesDocumentDispatchStatus output={output} />;
                case salesInvoiceComponentIds.xrechnungStatus:
                  return (
                    xrechnung.view && (
                      <SalesXRechnungStatus
                        profile={xrechnung.view.profile}
                        invoice={xrechnung.view.invoice}
                        corrections={xrechnungCorrections}
                      />
                    )
                  );
                case salesInvoiceComponentIds.settlement:
                  return settlement;
                case salesInvoiceComponentIds.advanceApplication:
                  return (
                    record.advanceApplication && (
                      <InvoiceAdvanceApplication
                        application={record.advanceApplication}
                        locale={locale}
                      />
                    )
                  );
                case salesInvoiceComponentIds.corrections:
                  return correctionPanel;
                case salesInvoiceComponentIds.refunds:
                  return refundsPanel;
                case salesInvoiceComponentIds.positions:
                  return (
                    <InvoicePositions record={record} locale={locale} L={L} />
                  );
                case salesInvoiceComponentIds.overview:
                  return (
                    <InvoiceOverview
                      record={record}
                      recordHref={recordHref}
                      locale={locale}
                      L={L}
                      timeZone={project.timezone}
                    />
                  );
                default:
                  return null;
              }
            }}
          />
          {settlement &&
            !hasPlacement(salesInvoiceComponentIds.settlement) &&
            settlement}
          {record.advanceApplication &&
            !hasPlacement(salesInvoiceComponentIds.advanceApplication) && (
              <InvoiceAdvanceApplicationFallback
                application={record.advanceApplication}
                locale={locale}
              />
            )}
          {correctionPanel &&
            !hasPlacement(salesInvoiceComponentIds.corrections) &&
            correctionPanel}
          {refundsPanel &&
            !hasPlacement(salesInvoiceComponentIds.refunds) &&
            refundsPanel}
          {hideAllocations && (!quick || hasAllocations) && (
            <details className="work-stack min-w-0">
              <summary className="min-h-[var(--ods-mobile-touch-target)] cursor-pointer py-ods-8">
                {L("Zuordnungen", "Source allocations")}
              </summary>
              {allocations}
            </details>
          )}
        </>
      )}
    </div>
  );
  return quick ? (
    content
  ) : (
    <RecordWorkspace navigation={navigation.rail}>{content}</RecordWorkspace>
  );
}

function InvoiceOverview({
  record,
  recordHref,
  locale,
  L,
  timeZone,
}: {
  record: SalesRecord;
  recordHref: string;
  locale: Locale;
  L: Localize;
  timeZone: string;
}) {
  return (
    <section className="work-stack min-w-0">
      <dl className="record-detail">
        {record.crossBorderTax && (
          <div>
            <dt>{L("Steuerfall", "VAT treatment")}</dt>
            <dd>{record.crossBorderTax.treatment === "intra_community"
              ? L("Steuerfreie innergemeinschaftliche Lieferung", "VAT-exempt intra-Community supply")
              : L("Steuerfreie Ausfuhrlieferung", "VAT-exempt export")} · {record.crossBorderTax.destinationCountry}</dd>
          </div>
        )}
        {record.invoiceImmediateSale && (
          <>
            <div data-testid="sales-issued-invoice-immediate-sale">
              <dt>{L("Direktverkauf", "Direct sale")}</dt>
              <dd>
                <CustomerSalesDocumentLink
                  className="text-link [overflow-wrap:anywhere]"
                  href={sourceHref(
                    recordHref,
                    "order",
                    record.invoiceImmediateSale.orderId,
                  )}
                >
                  {record.invoiceImmediateSale.orderReference}
                </CustomerSalesDocumentLink>
              </dd>
            </div>
            <div>
              <dt>{L("Verkaufsdatum", "Sold on")}</dt>
              <dd>
                <InvoiceDate
                  value={record.invoiceImmediateSale.soldOn}
                  locale={locale}
                />
              </dd>
            </div>
          </>
        )}
        <div>
          <dt>{L("Angelegt am", "Created on")}</dt>
          <dd>
            <InvoiceDate
              value={record.createdAt}
              locale={locale}
              timeZone={timeZone}
            />
          </dd>
        </div>
        {record.dueDate && (
          <div>
            <dt>{L("Fällig am", "Due on")}</dt>
            <dd>
              <InvoiceDate value={record.dueDate} locale={locale} />
            </dd>
          </div>
        )}
        {record.installments && (
          <div>
            <dt>{L("Ratenplan", "Installment plan")}</dt>
            <dd>
              <ol>
                {record.installments.map(({ dueOn, amount }) => (
                  <li key={dueOn}>
                    <InvoiceDate value={dueOn} locale={locale} /> ·{" "}
                    {money(amount, record.currency, locale)}
                  </li>
                ))}
              </ol>
            </dd>
          </div>
        )}
        {record.source?.kind === "delivery" && (
          <div>
            <dt>
              {L("Referenzierter Lieferschein", "Referenced delivery note")}
            </dt>
            <dd>
              <CustomerSalesDocumentLink
                className="text-link [overflow-wrap:anywhere]"
                href={sourceHref(recordHref, "delivery", record.source.id)}
              >
                {record.source.reference}
              </CustomerSalesDocumentLink>
            </dd>
          </div>
        )}
      </dl>
      {record.earlyPaymentDiscount && (
        <EarlyPaymentDiscountFields
          discount={record.earlyPaymentDiscount}
          locale={locale}
        />
      )}
      <DocumentAddressDetails addresses={record.documentAddresses} L={L} />
    </section>
  );
}

function InvoicePositions({
  record,
  locale,
  L,
}: {
  record: SalesRecord;
  locale: Locale;
  L: Localize;
}) {
  const label = L("Rechnungspositionen", "Invoice line items");
  if (!record.lines.length)
    return (
      <Empty
        title={L(
          "Keine Rechnungspositionen verfügbar.",
          "No invoice lines are available.",
        )}
      />
    );
  return (
    <div
      className="table-wrap max-w-full"
      role="region"
      aria-label={label}
      tabIndex={0}
    >
      <table className="table-plain-head" aria-label={label}>
        <thead>
          <tr>
            <th scope="col">{L("Pos.", "Line")}</th>
            <th scope="col">
              {L("Artikel / Beschreibung", "Item / description")}
            </th>
            <th scope="col">{L("Menge", "Quantity")}</th>
            <th scope="col">{L("Nettostückpreis", "Net unit price")}</th>
          </tr>
        </thead>
        <tbody>
          {record.lines.map((line, index) => (
            <tr key={index}>
              <th scope="row">{line.position ?? index + 1}</th>
              <td className="[overflow-wrap:anywhere]">
                {line.articleName && <strong>{line.articleName} </strong>}
                {line.description !== line.articleName && line.description}
                <SalesQuantityBasis
                  snapshot={line.unitSnapshot}
                  locale={locale}
                />
              </td>
              <td className="tabular-nums">
                {[
                  displaySalesQuantity(line.quantity, locale),
                  line.unitSnapshot?.unitCode ?? line.unit,
                ]
                  .filter(Boolean)
                  .join(" ")}
              </td>
              <td className="tabular-nums">
                {money(line.unitNet, record.currency, locale)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function sourceHref(base: string, kind: "order" | "delivery", id: string) {
  return `${base}?${new URLSearchParams({ kind, id, studioSection: "positions" })}`;
}

function InvoiceAllocations({
  record,
  recordHref,
  locale,
  L,
}: {
  record: SalesRecord;
  recordHref: string;
  locale: Locale;
  L: Localize;
}) {
  const items = record.invoiceAllocations ?? [];
  const label = L("Rechnungszuordnungen", "Invoice source allocations");
  if (!items.length)
    return (
      <Empty
        title={L(
          "Keine belegten Rechnungszuordnungen verfügbar.",
          "No verified invoice allocations are available.",
        )}
      />
    );
  const positions = new Map(
    record.lines.flatMap((line, index) =>
      line.id ? [[line.id, line.position ?? index + 1]] : [],
    ),
  );
  const positionOf = (id: string) =>
    positions.get(id) ?? Number.MAX_SAFE_INTEGER;
  const ordered = [...items].sort(
    (left, right) =>
      positionOf(left.invoiceLineId) - positionOf(right.invoiceLineId),
  );
  return (
    <div
      className="table-wrap max-w-full"
      role="region"
      aria-label={label}
      tabIndex={0}
      data-testid="sales-invoice-allocations"
    >
      <table className="table-plain-head" aria-label={label}>
        <thead>
          <tr>
            <th scope="col">{L("Rechnungsposition", "Invoice line")}</th>
            <th scope="col">
              {L("Auftrag und Quellposition", "Order and source line")}
            </th>
            <th scope="col">
              {record.invoiceImmediateSale
                ? L("Belegquelle", "Document source")
                : items.some(({ serviceProofId }) => serviceProofId)
                  ? L("Leistungsnachweis", "Service proof")
                  : L("Lieferschein", "Delivery note")}
            </th>
            <th scope="col">{L("Zugeordnete Menge", "Allocated quantity")}</th>
            <th scope="col">{L("Netto", "Net amount")}</th>
            <th scope="col">{L("Steuer", "Tax")}</th>
          </tr>
        </thead>
        <tbody>
          {ordered.map((allocation) => (
            <tr
              key={allocation.id}
              data-invoice-line-id={allocation.invoiceLineId}
              data-delivery-id={allocation.deliveryId ?? undefined}
              data-service-proof-id={allocation.serviceProofId}
            >
              <th scope="row" className="[overflow-wrap:anywhere]">
                {positions.get(allocation.invoiceLineId) ??
                  allocation.invoiceLineId}
              </th>
              <td className="[overflow-wrap:anywhere]">
                <CustomerSalesDocumentLink
                  className="text-link"
                  href={sourceHref(recordHref, "order", allocation.orderId)}
                >
                  {allocation.orderReference}
                </CustomerSalesDocumentLink>
                {allocation.orderRevision !== null && (
                  <span className="muted block text-ods-label">
                    {L("Revision", "Revision")} {allocation.orderRevision}
                  </span>
                )}
                <span className="muted block text-ods-label">
                  {L("Positions-ID", "Line ID")} {allocation.orderLineId}
                </span>
              </td>
              <td className="[overflow-wrap:anywhere]">
                {allocation.serviceProofId &&
                allocation.serviceProofReference ? (
                  <CustomerSalesDocumentLink
                    className="text-link"
                    href={serviceProofOrderHref(recordHref, allocation.orderId)}
                  >
                    {allocation.serviceProofReference}
                  </CustomerSalesDocumentLink>
                ) : allocation.deliveryId && allocation.deliveryReference ? (
                  <CustomerSalesDocumentLink
                    className="text-link"
                    href={sourceHref(
                      recordHref,
                      "delivery",
                      allocation.deliveryId,
                    )}
                  >
                    {allocation.deliveryReference}
                  </CustomerSalesDocumentLink>
                ) : (
                  "—"
                )}
              </td>
              <td className="tabular-nums">
                {[
                  displaySalesQuantity(allocation.quantity, locale),
                  allocation.unitCode,
                ]
                  .filter(Boolean)
                  .join(" ")}
              </td>
              <td className="tabular-nums">
                {money(allocation.amount, record.currency, locale)}
              </td>
              <td className="tabular-nums">
                {money(allocation.tax, record.currency, locale)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
