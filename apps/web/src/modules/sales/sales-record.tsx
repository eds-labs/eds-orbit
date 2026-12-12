"use client";

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Loading,
} from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import { accessReaches, moduleUsable } from "@/platform/shell/routes";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import { EarlyPaymentDiscountFields } from "@/platform/ui/early-payment-discount";
import {
  salesRecordParams,
  type SalesRecord,
  type SalesRecordKind,
} from "../../../../../packages/schemas/src/sales-record";
import { salesOrderDraftParams } from "../../../../../packages/schemas/src/sales-order-draft";
import { useFinanceAccess } from "./access";
import { financePath, salesBacklogResume, salesOrdersResume } from "./api";
import { DeliveryDetailsReadout } from "./delivery-details";
import { DeliveryRecord } from "./delivery-record";
import { DocumentAddressDetails } from "./document-address-fields";
import { OrderRecordContent } from "./order-record";
import { OrderConfirmationRecord } from "./order-confirmation-record";
import { OrderDraftRoute } from "./order-draft";
import { SalesQuantityBasis } from "./sales-position-unit";
import { displaySalesQuantity } from "./sales-position-values";
import { SalesWorkTabs } from "./work-tabs";
import { SalesOfferDetailRoute } from "./offer-record";
import { resumeOffers } from "./offer-links";

const labels = {
  de: {
    title: "Vertriebsbeleg",
    overview: "Vertriebsübersicht",
    unavailable: "Dieser Vertriebsbeleg ist für dich nicht verfügbar.",
    loading: "Vertriebsbeleg wird geladen …",
    kind: {
      offer: "Angebot",
      order: "Auftrag",
      delivery: "Lieferschein",
      invoice: "Rechnung",
      confirmation: "Auftragsbestätigung",
    },
    state: {
      draft: "Entwurf",
      accepted: "Angenommen",
      open: "Offen",
      closed: "Geschlossen",
    },
    created: "Angelegt am",
    deliveredOn: "Geliefert am",
    issuedOn: "Ausgestellt am",
    due: "Fällig am",
    revision: "Revision",
    currency: "Währung",
    total: "Gesamtbetrag",
    source: "Zugrunde liegender Beleg",
    pdf: "Rechnung als PDF",
    items: "Positionen",
    empty: "Keine Positionen verfügbar.",
    quantity: "Menge",
    unitNet: "Nettostückpreis",
    reserved: "Reserviert",
    delivered: "Geliefert",
    canceled: "Storniert",
    outstanding: "Restmenge",
  },
  en: {
    title: "Sales document",
    overview: "Sales overview",
    unavailable: "This sales document is unavailable to you.",
    loading: "Loading sales document…",
    kind: {
      offer: "Offer",
      order: "Order",
      delivery: "Delivery note",
      invoice: "Invoice",
      confirmation: "Order confirmation",
    },
    state: {
      draft: "Draft",
      accepted: "Accepted",
      open: "Open",
      closed: "Closed",
    },
    created: "Created on",
    deliveredOn: "Delivered on",
    issuedOn: "Issued on",
    due: "Due on",
    revision: "Revision",
    currency: "Currency",
    total: "Total",
    source: "Source document",
    pdf: "Invoice PDF",
    items: "Line items",
    empty: "No line items are available.",
    quantity: "Quantity",
    unitNet: "Net unit price",
    reserved: "Reserved",
    delivered: "Delivered",
    canceled: "Canceled",
    outstanding: "Outstanding quantity",
  },
};

export function SalesRecordView() {
  const { identity, locale, project, revision } = useWorkspace();
  const { hrefOf, modules } = useShell();
  const { write } = useFinanceAccess();
  const search = useSearchParams();
  const selected = salesRecordParams.safeParse({
    id: search.get("id")?.toLowerCase(),
    kind: search.get("kind"),
  });
  const mode = search.get("mode");
  const requestedWork = salesOrderDraftParams.safeParse({
    id: search.get("work")?.toLowerCase(),
  });
  const workId = requestedWork.success ? requestedWork.data.id : undefined;
  const createOrder =
    search.get("kind") === "order" && mode === "create" && !search.has("id");
  const editOrder =
    selected.success && selected.data.kind === "order" && mode === "edit";
  const draftEditor = createOrder || editOrder;
  const sales = modules.find(({ id }) => id === "sales");
  const allowed =
    sales && moduleUsable(sales) && accessReaches(sales.access, "editor");
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const updateVisibility = () =>
      setVisible(document.visibilityState === "visible");
    updateVisibility();
    document.addEventListener("visibilitychange", updateVisibility);
    return () =>
      document.removeEventListener("visibilitychange", updateVisibility);
  }, []);

  const createOffer =
    search.get("kind") === "offer" && mode === "create" && !search.has("id");
  if (createOffer || (selected.success && selected.data.kind === "offer")) {
    return (
      <SalesOfferDetailRoute
        id={selected.success ? selected.data.id : undefined}
        workId={workId}
        editing={createOffer || mode === "edit"}
        resume={search.get(resumeOffers) === "1"}
        allowed={Boolean(allowed && (!createOffer || write))}
      />
    );
  }
  if (selected.success && selected.data.kind === "delivery") {
    return visible ? (
      <DeliveryRecord
        key={`${identity.user.id}:${project.workspaceId}:${project.id}:${sales?.access}:${revision}:${selected.data.id}`}
        id={selected.data.id}
        allowed={Boolean(allowed)}
      />
    ) : null;
  }
  if (selected.success && selected.data.kind === "confirmation") {
    return (
      <OrderConfirmationRecord
        id={selected.data.id}
        allowed={Boolean(allowed && visible)}
      />
    );
  }
  const copy = labels[locale];
  const returnToBacklog =
    !draftEditor &&
    selected.success &&
    selected.data.kind === "order" &&
    search.get(salesBacklogResume) === "1";
  const returnToOrders =
    (draftEditor || (selected.success && selected.data.kind === "order")) &&
    search.get(salesOrdersResume) === "1";
  const draftHeading = createOrder
    ? locale === "de"
      ? "Neuer Auftrag"
      : "New order"
    : locale === "de"
      ? "Auftragsentwurf bearbeiten"
      : "Edit order draft";
  return (
    <div className="support-page">
      <PageHead
        title={
          draftEditor
            ? draftHeading
            : selected.success
              ? copy.kind[selected.data.kind]
              : copy.title
        }
        description=""
      >
        {allowed && (
          <Button asChild size="sm" variant="outline">
            <AppLink
              href={
                returnToBacklog
                  ? `${hrefOf("sales-backlog")}?${salesBacklogResume}=1`
                  : returnToOrders
                    ? `${hrefOf("sales-orders")}?${salesOrdersResume}=1`
                    : hrefOf("sales")
              }
            >
              {returnToBacklog
                ? locale === "de"
                  ? "Zurück zu Rückständen"
                  : "Back to backlog"
                : returnToOrders
                  ? locale === "de"
                    ? "Zurück zu Aufträgen"
                    : "Back to orders"
                  : copy.overview}
            </AppLink>
          </Button>
        )}
      </PageHead>
      {allowed && (
        <SalesWorkTabs
          activeKey={
            selected.success && selected.data.kind === "order"
              ? `order:${selected.data.id}`
              : createOrder
                ? `order:new:${workId ?? "direct"}`
                : undefined
          }
        />
      )}
      {draftEditor ? (
        <OrderDraftRoute
          key={`${identity.user.id}:${project.id}:${editOrder ? selected.data.id : (workId ?? "direct")}`}
          workId={createOrder ? workId : undefined}
          id={editOrder ? selected.data.id : undefined}
          canWrite={Boolean(allowed && write)}
          resume={returnToOrders}
        />
      ) : !allowed || !selected.success ? (
        <Alert>{copy.unavailable}</Alert>
      ) : !visible ? null : selected.data.kind === "order" ? (
        <OrderRecordContent id={selected.data.id} mode="detail" />
      ) : (
        <RecordContent
          key={`${project.id}:${selected.data.kind}:${selected.data.id}:${sales.access}:${revision}`}
          {...selected.data}
        />
      )}
    </div>
  );
}

function RecordContent({ id, kind }: { id: string; kind: SalesRecordKind }) {
  const { locale, project } = useWorkspace();
  const { hrefOf } = useShell();
  const copy = labels[locale];
  const base = `${financePath(project.id)}/sales`;
  const resource = useResource<SalesRecord>(`${base}/records/${kind}/${id}`);
  const { data: record, error, loading } = resource;
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (record && !loading && !error) heading.current?.focus();
  }, [record, error, loading]);

  if (error) {
    return [401, 403, 404].includes(error.status) ? (
      <Alert>{copy.unavailable}</Alert>
    ) : (
      <ResourceError error={error} retry={resource.refresh} />
    );
  }
  if (!record || loading) return <Loading label={copy.loading} />;

  const date = (value: string, timeZone = "UTC") => (
    <time dateTime={value}>
      {new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeZone,
      }).format(new Date(value))}
    </time>
  );
  const { source } = record;
  return (
    <div className="work-stack">
      <section className="panel" aria-labelledby="sales-record-reference">
        <div className="panel-head flex-wrap">
          <h2
            id="sales-record-reference"
            ref={heading}
            tabIndex={-1}
            className="break-all"
          >
            {record.reference}
          </h2>
          {record.state && <Badge>{copy.state[record.state]}</Badge>}
        </div>
        <div className="panel-body work-stack">
          <DocumentAddressDetails
            addresses={record.documentAddresses}
            L={(de, en) => (locale === "de" ? de : en)}
          />
          <DeliveryDetailsReadout
            details={record.deliveryDetails}
            L={(de, en) => (locale === "de" ? de : en)}
          />
          <dl className="record-detail">
            <div>
              <dt>{copy.created}</dt>
              <dd>{date(record.createdAt, project.timezone)}</dd>
            </div>
            {record.revision !== undefined && (
              <div>
                <dt>{copy.revision}</dt>
                <dd>{record.revision}</dd>
              </div>
            )}
            {record.documentDate && (
              <div>
                <dt>
                  {kind === "delivery" ? copy.deliveredOn : copy.issuedOn}
                </dt>
                <dd>{date(record.documentDate)}</dd>
              </div>
            )}
            {record.dueDate && (
              <div>
                <dt>{copy.due}</dt>
                <dd>{date(record.dueDate)}</dd>
              </div>
            )}
            {record.installments && (
              <div>
                <dt>{locale === "de" ? "Ratenplan" : "Installment plan"}</dt>
                <dd>
                  <ol>
                    {record.installments.map(({ dueOn, amount }) => (
                      <li key={dueOn}>
                        {date(dueOn)} · {amount} {record.currency}
                      </li>
                    ))}
                  </ol>
                </dd>
              </div>
            )}
            {record.earlyPaymentDiscount && (
              <EarlyPaymentDiscountFields
                discount={record.earlyPaymentDiscount}
                locale={locale}
              />
            )}
            {record.currency && (
              <div>
                <dt>{copy.currency}</dt>
                <dd>{record.currency}</dd>
              </div>
            )}
            {record.total && (
              <div>
                <dt>{copy.total}</dt>
                <dd>{record.total}</dd>
              </div>
            )}
            {source && (
              <div>
                <dt>{copy.source}</dt>
                <dd>
                  <AppLink
                    className="text-link break-all"
                    href={`${hrefOf("sales-record")}?${new URLSearchParams({ kind: source.kind, id: source.id })}`}
                  >
                    {copy.kind[source.kind]} {source.reference}
                  </AppLink>
                </dd>
              </div>
            )}
          </dl>
          {kind === "invoice" && record.pdfAvailable && (
            <div>
              <Button asChild variant="outline">
                <a href={`/api${base}/invoices/${id}/pdf`}>{copy.pdf}</a>
              </Button>
            </div>
          )}
        </div>
      </section>
      <section className="panel" aria-labelledby="sales-record-items">
        <div className="panel-head">
          <h2 id="sales-record-items">{copy.items}</h2>
        </div>
        <div className="panel-body">
          {record.lines.length ? (
            <ol className="work-stack">
              {record.lines.map((line, index) => (
                <li
                  key={index}
                  className="min-w-0 space-y-2 rounded border border-border p-3"
                >
                  <h3 className="break-words">{line.description}</h3>
                  <dl className="record-detail">
                    <div>
                      <dt>{copy.quantity}</dt>
                      <dd>
                        {displaySalesQuantity(line.quantity, locale)}{" "}
                        {line.unitSnapshot?.unitCode ?? line.unit}
                      </dd>
                    </div>
                    {(
                      [
                        "unitNet",
                        "reserved",
                        "delivered",
                        "canceled",
                        "outstanding",
                      ] as const
                    ).map((field) =>
                      line[field] === undefined ? null : (
                        <div key={field}>
                          <dt>{copy[field]}</dt>
                          <dd>
                            {field === "unitNet"
                              ? line[field]
                              : displaySalesQuantity(line[field], locale)}
                          </dd>
                        </div>
                      ),
                    )}
                  </dl>
                  <SalesQuantityBasis
                    snapshot={line.unitSnapshot}
                    locale={locale}
                  />
                </li>
              ))}
            </ol>
          ) : (
            <Empty title={copy.empty} />
          )}
        </div>
      </section>
    </div>
  );
}
