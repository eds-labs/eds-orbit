"use client";

import { useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Badge, Button, Loading } from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import {
  ErpStudioLayoutTools,
  useErpStudioLayout,
} from "@/platform/studio/erp-layout";
import { StudioLayoutRuntime } from "@/platform/studio/layout-runtime";
import { StudioProfilePicker } from "@/platform/studio/profile-runtime";
import { AppLink } from "@/platform/ui/app-link";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import type {
  SalesOrderConfirmation,
  SalesOrderConfirmationSnapshot,
} from "../../../../../packages/schemas/src/sales-order-confirmation";
import { formattedSalesDocumentAddress } from "../../../../../packages/schemas/src/sales-document-addresses";
import {
  salesOrderConfirmationComponents,
  salesOrderConfirmationFields,
  salesOrderConfirmationStandardLayout,
  salesOrderConfirmationStudioView,
} from "../../../../../packages/studio/src/sales-order-confirmation";
import { financePath, salesOrdersResume, salesOrdersVisit } from "./api";
import { useFinanceAccess } from "./access";
import {
  SalesDocumentDispatchStatus,
  SalesDocumentOutputActions,
  SalesDocumentPdfAction,
  useSalesDocumentOutput,
  useSalesDocumentPdf,
} from "./document-output";
import { DocumentAddressDetails } from "./document-address-fields";
import { DocumentHeader } from "./document-header";
import { SalesQuantityBasis } from "./sales-position-unit";
import { displaySalesQuantity } from "./sales-position-values";

type Localize = (de: string, en: string) => string;

export function OrderConfirmationRecord({
  id,
  allowed,
}: {
  id: string;
  allowed: boolean;
}) {
  const { project, locale } = useWorkspace();
  const base = `${financePath(project.id)}/sales/order-confirmations/${id}`;
  const path = allowed ? base : null;
  const result = useResource<SalesOrderConfirmation>(path);
  const title = locale === "de" ? "Auftragsbestätigung" : "Order confirmation";
  if (!allowed) {
    return (
      <div className="support-page">
        <PageHead title={title} description="" />
        <Alert>
          {locale === "de"
            ? "Diese Bestätigung ist für dich nicht verfügbar."
            : "This confirmation is unavailable to you."}
        </Alert>
      </div>
    );
  }
  if (result.errorPath === path && result.error) {
    return (
      <div className="support-page">
        <PageHead title={title} description="" />
        <ResourceError error={result.error} retry={result.refresh} />
      </div>
    );
  }
  if (result.path !== path || result.loading || result.data?.id !== id) {
    return (
      <div className="support-page">
        <PageHead title={title} description="" />
        <Loading
          label={
            locale === "de"
              ? "Bestätigung wird geladen …"
              : "Loading confirmation…"
          }
        />
      </div>
    );
  }
  return <ConfirmationLayout document={result.data} />;
}

function ConfirmationLayout({
  document,
}: {
  document: SalesOrderConfirmation;
}) {
  const { locale, project } = useWorkspace();
  const { features, hrefOf } = useShell();
  const { write } = useFinanceAccess();
  const output = useSalesDocumentOutput("confirmation", document.id);
  const documentPdf = useSalesDocumentPdf(output);
  const pathname = usePathname();
  const search = useSearchParams();
  const params = search.toString();
  const heading = useRef<HTMLHeadingElement>(null);
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const view = salesOrderConfirmationStudioView;
  const studio = useErpStudioLayout(
    project.id,
    features?.studioSalesWorkspaces === true,
    view,
    locale,
    salesOrderConfirmationStandardLayout,
  );

  useEffect(() => {
    heading.current?.focus();
  }, [document.id]);

  const { snapshot } = document;
  const orderParams = new URLSearchParams({
    kind: "order",
    id: snapshot.orderId,
    studioSection: "documents",
  });
  const visit = search.get(salesOrdersVisit);
  if (search.get(salesOrdersResume) === "1") {
    orderParams.set(salesOrdersResume, "1");
    if (visit) orderParams.set(salesOrdersVisit, visit);
  }
  const orderHref = `${hrefOf("sales-record")}?${orderParams}`;
  const values = {
    [salesOrderConfirmationFields.number]: snapshot.number,
    [salesOrderConfirmationFields.orderReference]: (
      <AppLink href={orderHref} className="text-link">
        {snapshot.orderReference}
      </AppLink>
    ),
    [salesOrderConfirmationFields.orderRevision]: snapshot.orderRevision,
    [salesOrderConfirmationFields.issuedAt]: (
      <time dateTime={snapshot.issuedAt}>
        {new Intl.DateTimeFormat(locale, {
          dateStyle: "medium",
          timeStyle: "short",
          timeZone: project.timezone ?? "UTC",
        }).format(new Date(snapshot.issuedAt))}
      </time>
    ),
    [salesOrderConfirmationFields.currency]: snapshot.currency,
  };
  return (
    <div
      className="support-page min-w-0"
      data-testid="sales-order-confirmation-detail"
    >
      <PageHead
        title={L("Auftragsbestätigung", "Order confirmation")}
        description=""
      >
        <Button
          asChild
          size="sm"
          variant="outline"
          className="min-h-11 sm:min-h-9"
        >
          <AppLink href={orderHref}>
            {L("Zurück zum Auftrag", "Back to order")}
          </AppLink>
        </Button>
      </PageHead>
      <div className="work-stack min-w-0">
        <DocumentHeader
          kind="confirmation"
          quick={false}
          headingRef={heading}
          reference={snapshot.number}
          customer={snapshot.recipient.name}
          badges={
            <>
              <Badge tone="success">{L("Ausgestellt", "Issued")}</Badge>
              <Badge>
                {L("Auftragsrevision", "Order revision")}{" "}
                {snapshot.orderRevision}
              </Badge>
            </>
          }
          facts={[
            {
              label: L("Auftrag", "Order"),
              value: values[salesOrderConfirmationFields.orderReference],
            },
            {
              label: L("Ausgestellt", "Issued on"),
              value: values[salesOrderConfirmationFields.issuedAt],
            },
            {
              label: L("Gesamt (brutto)", "Gross total"),
              value: `${snapshot.totals.gross} ${snapshot.currency}`,
            },
          ]}
          primaryPurpose="output"
          primary={<SalesDocumentPdfAction pdf={documentPdf} />}
          groups={[
            {
              id: "output",
              content: (
                <SalesDocumentOutputActions
                  key={document.id}
                  output={output}
                  pdf={documentPdf}
                  viewInMenu={false}
                  write={write}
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
                returnTo={params ? `${pathname}?${params}` : pathname}
                active={studio.active}
              />
              {studio.active && (
                <StudioProfilePicker projectId={project.id} locale={locale} />
              )}
            </>
          }
        />
        {studio.loading ? (
          <Loading
            label={L("Bestätigung wird geladen …", "Loading confirmation…")}
          />
        ) : (
          <StudioLayoutRuntime
            view={view}
            layout={
              studio.layout ?? salesOrderConfirmationStandardLayout(locale)
            }
            locale={locale}
            mode="view"
            canRead={(field) => field.readPermission === "sales.read"}
            canWrite={() => false}
            canReadComponent={(component) =>
              component.permission === "sales.read"
            }
            renderField={(node, field) => (
              <dl className="record-detail min-w-0">
                <div>
                  <dt>{node.label ?? field.label[locale]}</dt>
                  <dd className="[overflow-wrap:anywhere]">
                    {values[field.id as keyof typeof values]}
                  </dd>
                  {node.helpText && (
                    <p className="field-hint">{node.helpText}</p>
                  )}
                </div>
              </dl>
            )}
            renderComponent={(_node, component) => {
              switch (component.id) {
                case salesOrderConfirmationComponents.parties:
                  return <Parties snapshot={snapshot} L={L} />;
                case salesOrderConfirmationComponents.terms:
                  return <Terms snapshot={snapshot} L={L} />;
                case salesOrderConfirmationComponents.positions:
                  return <Positions snapshot={snapshot} L={L} />;
                case salesOrderConfirmationComponents.totals:
                  return <Totals snapshot={snapshot} L={L} />;
                case salesOrderConfirmationComponents.dispatchStatus:
                  return <SalesDocumentDispatchStatus output={output} />;
                default:
                  return null;
              }
            }}
          />
        )}
      </div>
    </div>
  );
}

function Parties({
  snapshot,
  L,
}: {
  snapshot: SalesOrderConfirmationSnapshot;
  L: Localize;
}) {
  const { issuer, recipient, documentAddresses } = snapshot;
  const issuerAddress = formattedSalesDocumentAddress({
    ...issuer.address,
    houseNumber: issuer.address.houseNumber ?? null,
    extra: issuer.address.extra ?? null,
    postalCode: issuer.address.postalCode ?? "",
    city: issuer.address.city ?? "",
    region: issuer.address.region ?? null,
  });
  return (
    <div className="work-stack min-w-0">
      <dl className="record-detail grid min-w-0 gap-4 sm:grid-cols-2">
        <div>
          <dt>{L("Aussteller", "Issuer")}</dt>
          <dd className="whitespace-pre-line [overflow-wrap:anywhere]">
            {issuer.legalName}
            {"\n"}
            {issuerAddress}
            {"\n"}
            {issuer.address.country}
          </dd>
        </div>
        <div>
          <dt>{L("Empfänger", "Recipient")}</dt>
          <dd className="whitespace-pre-line [overflow-wrap:anywhere]">
            {recipient.name}
            {!documentAddresses?.billing &&
              `\n${recipient.address}\n${recipient.country}`}
          </dd>
        </div>
      </dl>
      <DocumentAddressDetails addresses={documentAddresses} L={L} />
    </div>
  );
}

function Terms({
  snapshot,
  L,
}: {
  snapshot: SalesOrderConfirmationSnapshot;
  L: Localize;
}) {
  const { destination, deliveryTerms, paymentConditions } = snapshot;
  const destinations = {
    delivery: L("Lieferung", "Delivery"),
    pickup: L("Abholung", "Pickup"),
    service: L("Dienstleistung", "Service"),
  };
  const rows = [
    [
      L("Versandart", "Fulfillment"),
      destination &&
        `${destinations[destination.kind]} · ${destination.country}`,
    ],
    [L("Ihr Zeichen", "Your reference"), snapshot.customerReferences?.yourReference],
    [L("Bestellnummer des Bestellers", "Customer purchase order number"), snapshot.customerReferences?.customerPurchaseOrderNumber],
    [L("Lieferkonditionen", "Delivery terms"), deliveryTerms],
    [L("Zahlungsmethode", "Payment method"), paymentConditions?.method?.name],
    [L("Zahlungsziel", "Payment term"), paymentConditions?.term?.name],
  ].filter(([, value]) => value !== undefined);
  if (!rows.length) return null;
  return (
    <dl className="record-detail grid min-w-0 gap-4 sm:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd className="whitespace-pre-line [overflow-wrap:anywhere]">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Positions({
  snapshot,
  L,
}: {
  snapshot: SalesOrderConfirmationSnapshot;
  L: Localize;
}) {
  const { locale } = useWorkspace();
  const label = L("Bestätigte Positionen", "Confirmed line items");
  const percent = new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 2,
  });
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
            <th scope="col">{L("Beschreibung", "Description")}</th>
            <th scope="col">{L("Menge", "Quantity")}</th>
            <th scope="col">{L("Nettostückpreis", "Net unit price")}</th>
            <th scope="col">{L("Steuer", "Tax")}</th>
            <th scope="col">{L("Brutto", "Gross")}</th>
          </tr>
        </thead>
        <tbody>
          {snapshot.lines.map((line) => (
            <tr key={line.lineId}>
              <th
                scope="row"
                className="min-w-40 whitespace-normal [overflow-wrap:anywhere]"
              >
                <div>{line.articleName ?? line.description}</div>
                {line.salesDescription && (
                  <p className="mt-1 whitespace-pre-line font-normal">
                    {line.salesDescription}
                  </p>
                )}
                <SalesQuantityBasis
                  snapshot={line.unitSnapshot}
                  locale={locale}
                />
              </th>
              <td className="whitespace-nowrap">
                {displaySalesQuantity(line.quantity, locale)} {line.unitCode}
              </td>
              <td className="whitespace-nowrap">
                {line.unitNet} {snapshot.currency}
              </td>
              <td className="whitespace-nowrap">
                {line.tax} {snapshot.currency} ·{" "}
                {percent.format(line.taxBasisPoints / 10_000)}
              </td>
              <td className="whitespace-nowrap">
                {line.gross} {snapshot.currency}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Totals({
  snapshot,
  L,
}: {
  snapshot: SalesOrderConfirmationSnapshot;
  L: Localize;
}) {
  const { currency, totals } = snapshot;
  return (
    <dl
      className="record-detail flex flex-wrap gap-x-6 gap-y-2"
      aria-label={L("Bestätigte Beträge", "Confirmed totals")}
    >
      <div>
        <dt>{L("Netto", "Net")}</dt>
        <dd>
          {totals.net} {currency}
        </dd>
      </div>
      <div>
        <dt>{L("Steuer", "Tax")}</dt>
        <dd>
          {totals.tax} {currency}
        </dd>
      </div>
      <div>
        <dt>{L("Gesamtbetrag", "Total")}</dt>
        <dd className="font-semibold">
          {totals.gross} {currency}
        </dd>
      </div>
    </dl>
  );
}
