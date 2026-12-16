"use client";
import { ErpPageStar } from "@/platform/erp/workspace";
import styles from "@/platform/ui/operations.module.css";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { z } from "zod";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Button,
  Empty,
  Input,
  Loading,
} from "@/components/ui/primitives";
import { api, ApiError, post, put, useResource } from "@/lib/api";
import { AppLink } from "@/platform/ui/app-link";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import {
  ActionForm,
  formText as t,
  formNumber as n,
} from "@/platform/ui/action-form";
import { financePath } from "./api";
import { SalesCockpit } from "./cockpit";
import { EarlyPaymentDiscountFields } from "@/platform/ui/early-payment-discount";
import { DocumentAddressDetails } from "./document-address-fields";
import { deliveryRecordHref } from "./delivery-record";
import { invoiceRecordHref } from "./invoice-record";
import { formatMoney } from "@/platform/ui/money";
import { useShell } from "@/platform/shell/shell-context";
import { useFinanceAccess } from "./access";
import { SalesDirectFulfillment } from "./direct-fulfillment";
import type { SetSnapshot } from "../../../../../packages/schemas/src/inventory-bundles";
import type { SalesProcessKind } from "../../../../../packages/schemas/src/sales-process-profiles";
import {
  salesDiscountApprovalPreviewView,
  type SalesDiscountApproval,
} from "../../../../../packages/schemas/src/sales-discount-approval";
import {
  DiscountApprovalControls,
  DiscountApprovalStatus,
} from "./discount-approval";
import {
  OfferEditor,
  OfferRevisionPanel,
  type LineText,
  type Offer,
  type OfferCatalog,
  type OfferContext,
} from "./offer-editor";
import type { Destination } from "./offer-draft";

import {
  compareSalesQuantities,
  wholeSalesQuantity,
} from "../../../../../packages/module-contracts/src/sales-quantities";
import {
  displaySalesQuantity,
  hasSalesQuantity,
  parsePositionQuantity,
  type SalesQuantity,
} from "./sales-position-values";
import {
  SalesQuantityBasis,
  type SalesQuantitySnapshot,
} from "./sales-position-unit";
import { salesUnitError } from "./sales-position-totals";
import { SalesWorkTabs, useSalesWork } from "./work-tabs";
import { offerRecordHref } from "./offer-links";
import { OfferActions, OfferStatus } from "./offer-record";
import {
  OrderProcessSelection,
  orderProcessChoices,
  useSalesProcessProfiles,
} from "./order-process-profile";
import {
  DestinationFields,
  destinationFromForm,
  OrderOperationPreview,
  SaleTransportFields,
  saleTransportFromForm,
} from "./operation-fields";
type Order = {
  id: string;
  offerId: string | null;
  recipient?: { name: string };
  contentLanguage?: string;
  version: number;
  status: string;
  directFulfillment?: boolean;
  destination: Destination | null;
  lines: Array<
    LineText & {
      id: string;
      itemId: string | null;
      articleId?: string | null;
      setSnapshot?: SetSnapshot | null;
      quantity: SalesQuantity;
      unit?: string;
      unitSnapshot?: SalesQuantitySnapshot;
      reserved: SalesQuantity;
      delivered: SalesQuantity;
      canceled?: SalesQuantity;
      outstanding: SalesQuantity;
    }
  >;
  deliveries: Array<{
    id: string;
    directFulfillment?: boolean;
    lines: Array<{
      lineId: string;
      orderId?: string;
      quantity: SalesQuantity;
      unitSnapshot?: SalesQuantitySnapshot;
    }>;
  }>;
  invoices: Array<{
    id: string;
    invoiceId: string | null;
    deliveryId: string | null;
    deliveryIds?: string[];
    number: string;
  }>;
};
type Sales = OfferCatalog & {
  drafts: Array<{
    id: string;
    period: string;
    snapshot: { product: string; net: string; currency: string };
  }>;
  offers: Offer[];
  orders: Order[];
  issuers: Array<{
    id: string;
    snapshot: { legalName: string; contact: string };
  }>;
};
function isPhysicalLine(line: Order["lines"][number]) {
  return Boolean(line.itemId || line.setSnapshot);
}
const today = () => new Date().toISOString().slice(0, 10);
const salePolicyErrors = new Map<string, readonly [string, string]>([
  [
    "ORDER_DIRECT_FULFILLMENT",
    [
      "Der Auftrag wurde für den Direktversand übergeben. Lade den Auftrag erneut.",
      "The order was handed off for dropshipping. Reload the order.",
    ],
  ],
  [
    "PRODUCT_OPERATION_BLOCKED",
    [
      "Eine aktuelle Länder- oder Rückrufregel sperrt diesen Schritt. Öffne Regeln und Sperren für die betroffenen Artikel.",
      "A current country rule or recall blocks this action. Open the rule and hold review for affected articles.",
    ],
  ],
  [
    "PRODUCT_OPERATION_INCOMPLETE",
    [
      "Für diesen Schritt fehlen erforderliche Angaben oder Transportnachweise.",
      "This action requires additional destination information or transport evidence.",
    ],
  ],
  [
    "ORDER_VERSION_CONFLICT",
    [
      "Der Erfüllungsort wurde inzwischen geändert. Lade den Auftrag erneut.",
      "The destination has changed. Reload the order.",
    ],
  ],
  [
    "ARTICLE_NOT_OPERATIONAL",
    [
      "Der Artikelstatus oder Artikeltyp sperrt diesen Verkauf.",
      "The article status or type prevents this sale.",
    ],
  ],
  [
    "ARTICLE_SALE_DISABLED",
    [
      "Die Verkaufsfreigabe des Artikels ist deaktiviert.",
      "Sales are disabled for this article.",
    ],
  ],
  [
    "SALE_STOCK_POSITION_REQUIRED",
    [
      "Wähle eine Lagerposition für den bestandsgeführten Artikel.",
      "Choose a stock position for the stock-tracked article.",
    ],
  ],
  [
    "ARTICLE_STOCK_DISABLED",
    [
      "Der Artikel ist nicht bestandsführend.",
      "This article is not stock-tracked.",
    ],
  ],
  [
    "SET_LOCATION_REQUIRED",
    [
      "Wähle einen Lagerort für das Handelsset.",
      "Choose a stock location for the bundle.",
    ],
  ],
  [
    "SALE_BUNDLE_TAX_CLASS_UNSUPPORTED",
    [
      "Verwende für das Set und alle Komponenten dieselbe aktive Steuerklasse.",
      "Use the same active tax class for the bundle and its components.",
    ],
  ],
  [
    "SALE_BUNDLE_COMPONENT_POSITION_REQUIRED",
    [
      "Für mindestens eine Komponente fehlt eine Lagerposition am gewählten Ort.",
      "At least one component has no stock position at the selected location.",
    ],
  ],
  [
    "SET_RESERVATION_CHANGED",
    [
      "Die Reservierung wurde inzwischen geändert. Lade den Auftrag erneut.",
      "The reservation has changed. Reload the order.",
    ],
  ],
  [
    "SET_CANCELLATION_CHANGED",
    [
      "Die Position wurde inzwischen teilweise storniert. Lade den Auftrag erneut.",
      "Part of this line has already been canceled. Reload the order.",
    ],
  ],
  [
    "SET_CANCELLATION_EXCEEDS_OUTSTANDING",
    [
      "Es können nur offene Sets storniert werden.",
      "Only outstanding sets can be canceled.",
    ],
  ],
  [
    "SET_STOCK_QUANTITY_EXCEEDED",
    [
      "Die benötigte Komponentenmenge überschreitet die Buchungsgrenze.",
      "The required component quantity exceeds the booking limit.",
    ],
  ],
  [
    "OFFER_TEXT_PDF_UNSUPPORTED",
    [
      "Die PDF-Schrift unterstützt mindestens ein Zeichen nicht. Prüfe die Artikeltexte im Entwurf und speichere eine neue Angebotsfassung.",
      "The PDF font cannot display one or more characters. Review the draft item texts and save a new offer revision.",
    ],
  ],
  [
    "PARTNER_BLOCKED",
    [
      "Der Geschäftspartner ist für neue Angebote und Auftragsannahmen gesperrt.",
      "This business partner is blocked from new offers and acceptances.",
    ],
  ],
  [
    "CUSTOMER_PROFILE_ARCHIVED",
    [
      "Das Kundenprofil ist archiviert. Wähle einen aktiven Kunden oder reaktiviere das Profil.",
      "The customer profile is archived. Choose an active customer or reactivate the profile.",
    ],
  ],
  [
    "CUSTOMER_BUSINESS_TYPE_CHANGED",
    [
      "Der Standard-Geschäftstyp wurde geändert. Lade die Kundenvorgaben neu oder wähle einen Geschäftstyp aus.",
      "The default business type changed. Reload the customer defaults or select a business type.",
    ],
  ],
  [
    "DELIVERY_INVOICE_ALLOCATION_CONFLICT",
    [
      "Zu dieser Lieferung gibt es bereits Rechnungszuordnungen. Öffne den Lieferschein, um die verknüpften Rechnungen zu prüfen.",
      "This delivery already has invoice allocations. Open the delivery note to review the linked invoices.",
    ],
  ],
  [
    "PAYMENT_INSTALLMENT_DEADLINE_MISMATCH",
    [
      "Das Rechnungsziel muss bei einem Ratenplan dem Datum der letzten Rate entsprechen.",
      "For an installment plan the invoice due date must match the final installment.",
    ],
  ],
  [
    "PAYMENT_INSTALLMENT_AMOUNT_TOO_SMALL",
    [
      "Der Rechnungsbetrag ist zu klein für die gewählte Aufteilung in Raten.",
      "The invoice amount is too small for the selected installment plan.",
    ],
  ],
  [
    "PAYMENT_CONDITION_UNAVAILABLE",
    [
      "Die Zahlungskondition ist nicht mehr verfügbar. Wähle eine aktuelle Kondition für diesen Beleg.",
      "The payment condition is unavailable. Choose a current condition for this document.",
    ],
  ],
  [
    "FINANCE_DISABLED",
    [
      "Finance ist für die gewählte Zahlungskondition nicht verfügbar.",
      "Finance is unavailable for the selected payment condition.",
    ],
  ],
] as const);
export function SalesView() {
  const params = useSearchParams();
  const { locale } = useWorkspace();
  const { hrefOf } = useShell();
  const { write } = useFinanceAccess();
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const offerWork = ["offerDraft", "offerRevision", "customer"].some((key) =>
    z.uuid().safeParse(params.get(key)).success,
  );
  return (
    <div className={`support-page ${styles.root}`}>
      <PageHead
        title={L("Vertrieb", "Sales")}
        description={L(
          "Angebot, Reservierung, Teillieferung und Rechnung mit offenem Rückstand.",
          "Offers, reservations, partial deliveries and invoices with outstanding quantities.",
        )}
      >
        <Button asChild size="sm" variant="outline">
          <AppLink href={hrefOf("sales-offers")}>
            {L("Angebotsliste", "Offers")}
          </AppLink>
        </Button>
        <Button asChild size="sm" variant="outline">
          <AppLink href={hrefOf("sales-orders")}>
            {L("Auftragsliste", "Orders")}
          </AppLink>
        </Button>
        <Button asChild size="sm" variant="outline">
          <AppLink href={hrefOf("sales-deliveries")}>
            {L("Lieferscheine", "Delivery notes")}
          </AppLink>
        </Button>
        <Button asChild size="sm" variant="outline">
          <AppLink href={hrefOf("sales-invoices")}>
            {L("Rechnungen", "Invoices")}
          </AppLink>
        </Button>
        <Button asChild size="sm" variant="outline">
          <AppLink href={hrefOf("sales-backlog")}>
            {L("Rückstände", "Backlog")}
          </AppLink>
        </Button>
        <ErpPageStar />
      </PageHead>
      {(!write || !offerWork) && <SalesCockpit />}
      <SalesOperations />
    </div>
  );
}

function LegacyOfferConversion({
  base,
  offer,
  choices,
  explicitRequired,
  onConvert,
}: {
  base: string;
  offer: Pick<Offer, "id" | "revision">;
  choices: ReturnType<typeof orderProcessChoices>;
  explicitRequired: boolean;
  onConvert: (kind?: SalesProcessKind) => Promise<void>;
}) {
  const { locale } = useWorkspace();
  const [kind, setKind] = useState<SalesProcessKind | "">("");
  const [reviewed, setReviewed] = useState<{
    kind: typeof kind;
    approval: SalesDiscountApproval | null;
  }>();
  const [converting, setConverting] = useState(false);
  const approval = reviewed?.kind === kind ? reviewed.approval : null;
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  return (
    <ActionForm
      title="create-order"
      fields={[]}
      submit={L("Auftrag erstellen", "Create order")}
      onSubmit={async () => {
        if (explicitRequired && !kind)
          throw new Error(
            L(
              "Wähle ein verfügbares Auftragsprofil für dieses Angebot.",
              "Choose an available order profile for this offer.",
            ),
          );
        setConverting(true);
        try {
          const review = salesDiscountApprovalPreviewView.parse(
            await post<unknown>(`${base}/discount-approvals/preview`, {
              kind: "offer_order",
              id: offer.id,
              version: offer.revision,
              ...(kind && { processProfileKind: kind }),
            }),
          );
          setReviewed({ kind, approval: review.approval });
          if (!review.approval || review.approval.status === "approved")
            await onConvert(kind || undefined);
        } finally {
          setConverting(false);
        }
      }}
    >
      {choices.length > 0 && (
        <OrderProcessSelection
          choices={choices}
          value={kind}
          automatic={!explicitRequired}
          disabled={converting}
          onChange={(value) => {
            setKind(value);
            setReviewed(undefined);
          }}
        />
      )}
      {approval && (
        <>
          <DiscountApprovalStatus approval={approval} locale={locale} />
          <DiscountApprovalControls
            approval={approval}
            disabled={converting}
            onRequested={(current) => setReviewed({ kind, approval: current })}
          />
        </>
      )}
    </ActionForm>
  );
}

function SalesOperations() {
  const params = useSearchParams();
  const initialCustomerId = z.uuid().safeParse(params.get("customer")).data;
  const offerDraftId = z.uuid().safeParse(params.get("offerDraft")).data;
  const offerRevisionId = z.uuid().safeParse(params.get("offerRevision")).data;
  const activeOfferKey = offerRevisionId
    ? `offer:edit:${offerRevisionId}`
    : offerDraftId
      ? `offer:new:${offerDraftId}`
      : undefined;
  const { project, locale, isOwner, canEdit } = useWorkspace();
  const shell = useShell();
  const work = useSalesWork();
  const inventory = shell.modules.find(({ id }) => id === "inventory");
  const inventoryReadable =
    inventory?.enabled &&
    (inventory.access
      ? ["owner", "editor"].includes(inventory.access)
      : canEdit);
  const de = locale === "de",
    L = (a: string, b: string) => (de ? a : b);
  const { write } = useFinanceAccess();
  const purchasing = shell.modules.find(({ id }) => id === "purchasing");
  const processProfiles = useSalesProcessProfiles(write);
  const processChoices = orderProcessChoices(
    processProfiles.data?.profiles ?? [],
    false,
  );
  const explicitProcessRequired =
    processProfiles.data?.defaultKind === "direct_sale";
  const logistics = shell.modules.find(({ id }) => id === "logistics");
  // Navigation also hides modules by the current role. Project activation is
  // enough for a Sales handoff, even when the actor cannot open the worklists.
  const roleHidesDirectModule =
    purchasing?.access === "none" ||
    logistics?.access === "none" ||
    logistics?.access === "viewer";
  const directModuleStates = useResource<{
    modules: Array<{
      id: string;
      enabled: boolean;
      effectiveEnabled?: boolean;
    }>;
  }>(write && roleHidesDirectModule ? `/projects/${project.id}/modules` : null);
  const directAvailable = [purchasing, logistics].every((module) => {
    if (module?.enabled) return true;
    const state = directModuleStates.data?.modules.find(
      ({ id }) => id === module?.id,
    );
    return state?.effectiveEnabled ?? state?.enabled ?? false;
  });
  const purchaseQueue =
    purchasing?.enabled &&
    shell.table.routes.some(
      ({ key }) => key === "purchasing-direct-fulfillment",
    )
      ? shell.hrefOf("purchasing-direct-fulfillment")
      : undefined;
  const salesHref = shell.hrefOf("sales");
  function offerHref(mode: "create" | "edit", id: string) {
    const next = new URLSearchParams({
      [mode === "create" ? "offerDraft" : "offerRevision"]: id,
    });
    if (mode === "create" && initialCustomerId)
      next.set("customer", initialCustomerId);
    return `${salesHref}?${next}`;
  }
  function changeOffer(href: string) {
    window.history.replaceState(null, "", href);
  }
  function canToggleOffer() {
    return !work.tabs().some((tab) => tab.key === activeOfferKey && tab.saving);
  }

  function finishOffer(mode: "create" | "edit", id: string) {
    const current = new URL(window.location.href);
    const target = new URL(salesHref, current.origin);
    if (
      current.pathname === target.pathname &&
      current.searchParams.get(
        mode === "create" ? "offerDraft" : "offerRevision",
      ) === id
    ) {
      changeOffer(salesHref);
    }
  }

  useEffect(() => {
    if (!write || !initialCustomerId || offerDraftId || offerRevisionId) return;
    const url = new URL(window.location.href);
    url.searchParams.set("offerDraft", crypto.randomUUID());
    window.history.replaceState(null, "", url);
  }, [write, initialCustomerId, offerDraftId, offerRevisionId]);
  const base = financePath(project.id) + "/sales";
  const context = useResource<OfferContext>(base + "/context");
  const data = useResource<Sales>(base);
  const [selectedInvoice, setSelectedInvoice] = useState<string | null>(null);
  const act = async (path: string, body: unknown = {}, method = "POST") => {
    try {
      if (method === "PUT") await put(base + path, body);
      else await post(base + path, body);
      data.refresh();
    } catch (error) {
      const quantityError =
        error instanceof ApiError && salesUnitError(error.code, locale);
      if (quantityError) throw new Error(quantityError);
      const message =
        error instanceof ApiError
          ? salePolicyErrors.get(error.code)
          : undefined;
      if (message) throw new Error(L(...message));
      throw error;
    }
  };
  if (data.loading) return <Loading />;
  if (data.error)
    return <ResourceError error={data.error} retry={data.refresh} />;
  if (!data.data) return null;
  const s = data.data;
  const offersById = new Map(
    s.offers.map((offer) => [offer.id, offer.snapshot]),
  );
  const recoveredOffer =
    write &&
    offerRevisionId &&
    activeOfferKey &&
    !s.offers.some(({ id }) => id === offerRevisionId)
      ? work.read<Offer | null>(activeOfferKey, "sourceOffer", null)
      : null;
  const visibleOffers = recoveredOffer
    ? [...s.offers, recoveredOffer]
    : s.offers;
  const latestRevisions = new Map<string, number>();
  for (const offer of s.offers) {
    latestRevisions.set(
      offer.externalKey,
      Math.max(latestRevisions.get(offer.externalKey) ?? 0, offer.revision),
    );
  }
  return (
    <>
      <SalesWorkTabs
        activeKey={activeOfferKey}
        onCloseActive={() => changeOffer(salesHref)}
      />
      {isOwner && (
        <details className="panel">
          <summary>
            {L("Ausstellerdaten freigeben", "Release issuer details")}
          </summary>
          <IssuerRelease base={base} refresh={data.refresh} />
        </details>
      )}
      {write && (
        <details
          className="panel"
          open={Boolean(offerDraftId && !offerRevisionId)}
          onToggle={(event) => {
            if (event.currentTarget.open && !offerDraftId) {
              changeOffer(offerHref("create", crypto.randomUUID()));
            } else if (
              !event.currentTarget.open &&
              offerDraftId &&
              !offerRevisionId
            ) {
              changeOffer(salesHref);
            }
          }}
        >
          <summary
            onClick={(event) => {
              if (!canToggleOffer()) event.preventDefault();
            }}
          >
            {L("Angebot erstellen", "Create offer")}
          </summary>
          {offerDraftId &&
            !offerRevisionId &&
            (context.error ? (
              <ResourceError error={context.error} retry={context.refresh} />
            ) : !context.data ? (
              <Loading
                label={L("Kunden werden geladen …", "Loading customers…")}
              />
            ) : (
              <OfferEditor
                key={offerDraftId}
                base={base}
                sales={s}
                context={context.data}
                initialCustomerId={initialCustomerId}
                workId={offerDraftId}
                workHref={offerHref("create", offerDraftId)}
                managed={{ presentation: "detail", legacySurface: true }}
                onComplete={() => finishOffer("create", offerDraftId)}
                save={(body) => act("/offers", body)}
              />
            ))}
        </details>
      )}
      <section className="panel work-stack">
        <h2>{L("Angebote und Aufträge", "Offers and orders")}</h2>
        {visibleOffers.map((o) => {
          const current =
            o !== recoveredOffer &&
            (o.isCurrentRevision ??
              o.revision === latestRevisions.get(o.externalKey));
          const status =
            o.status ??
            (o.acceptedAt ? "accepted" : current ? "released" : "superseded");
          const canEditRevision = current && status !== "accepted";
          return (
            <article className="panel work-stack" key={o.id}>
              <h3>
                {o.snapshot.recipient.name} · {o.snapshot.businessType} ·{" "}
                {o.snapshot.currency}
              </h3>
              <DocumentAddressDetails
                addresses={o.snapshot.documentAddresses}
                L={L}
              />
              {o.snapshot.paymentConditions?.method && (
                <p>
                  {L("Zahlungsart", "Payment method")}:{" "}
                  {o.snapshot.paymentConditions.method.name}
                </p>
              )}
              {o.snapshot.paymentConditions?.term && (
                <p>
                  {L("Zahlungsbedingung", "Payment term")}:{" "}
                  {o.snapshot.paymentConditions.term.name}
                </p>
              )}
              {o.snapshot.paymentConditions?.term?.discount && (
                <dl className="record-detail">
                  <EarlyPaymentDiscountFields
                    discount={o.snapshot.paymentConditions.term.discount}
                    locale={locale}
                  />
                </dl>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <OfferStatus state={status} locale={locale} />
                {o.snapshot.contentLanguage && (
                  <span>{o.snapshot.contentLanguage}</span>
                )}
                <Button asChild size="sm" variant="outline">
                  <AppLink
                    href={offerRecordHref(shell.hrefOf("sales-record"), {
                      id: o.id,
                    })}
                  >
                    {L("Angebot öffnen", "Open offer")}
                  </AppLink>
                </Button>
              </div>
              <ul>
                {o.snapshot.lines.map((line, position) => (
                  <li key={position} lang={o.snapshot.contentLanguage}>
                    {displaySalesQuantity(line.quantity, locale)}{" "}
                    {line.unitSnapshot?.unitCode ?? line.unit} ×{" "}
                    {line.articleName ?? line.description}
                    <SalesQuantityBasis
                      snapshot={line.unitSnapshot}
                      locale={locale}
                    />
                    <SalesLineDescription
                      line={line}
                      language={o.snapshot.contentLanguage}
                    />
                  </li>
                ))}
              </ul>
              {write && (canEditRevision || offerRevisionId === o.id) && (
                <OfferRevisionPanel
                  offer={o}
                  base={base}
                  sales={s}
                  context={context.data}
                  workId={o.id}
                  workHref={offerHref("edit", o.id)}
                  managed={{ presentation: "detail", legacySurface: true }}
                  active={offerRevisionId === o.id}
                  readOnly={!canEditRevision}
                  onActiveChange={(active) =>
                    changeOffer(active ? offerHref("edit", o.id) : salesHref)
                  }
                  canToggle={canToggleOffer}
                  onComplete={() => finishOffer("edit", o.id)}
                  save={(body) => act("/offers", body)}
                />
              )}
              {write && current && (
                <OfferActions
                  base={base}
                  offer={{
                    id: o.id,
                    revision: o.revision,
                    status,
                    orderId: null,
                  }}
                  commands={["release", "reject"]}
                  changed={data.refresh}
                />
              )}
              {write && current && status === "released" && (
                <ActionForm
                  title="accept"
                  fields={[
                    {
                      name: "confirmed",
                      type: "checkbox",
                      label: L(
                        "Die Annahme dieser Angebotsfassung ist bestätigt.",
                        "Acceptance of this offer revision is confirmed.",
                      ),
                    },
                  ]}
                  submit={L("Annahme festhalten", "Record acceptance")}
                  onSubmit={() =>
                    act(`/offers/${o.id}/accept`, { confirmed: true })
                  }
                />
              )}{" "}
              {write &&
                o.acceptedAt &&
                !s.orders.some((x) => x.offerId === o.id) && (
                  <LegacyOfferConversion
                    key={`${o.id}:${o.revision}`}
                    base={base}
                    offer={o}
                    choices={processChoices}
                    explicitRequired={explicitProcessRequired}
                    onConvert={(processProfileKind) =>
                      act(
                        `/offers/${o.id}/order`,
                        processProfileKind ? { processProfileKind } : undefined,
                      )
                    }
                  />
                )}
            </article>
          );
        })}
      </section>
      {s.orders.map((o) => (
        <section className="panel work-stack" key={o.id}>
          <h2>
            {L("Auftrag", "Order")} ·{" "}
            {o.recipient?.name ??
              (o.offerId
                ? offersById.get(o.offerId)?.recipient.name
                : undefined)}
          </h2>
          <p>
            {L("Bestimmungsland", "Destination country")} ·{" "}
            {o.destination?.country ?? L("Noch offen", "Not yet specified")}
          </p>
          <SalesDirectFulfillment
            orderId={o.id}
            expectedVersion={o.version}
            country={
              o.destination?.kind === "delivery" ? o.destination.country : null
            }
            claimed={o.directFulfillment === true}
            canRequest={
              write &&
              inventoryReadable === true &&
              directAvailable &&
              o.status === "open" &&
              o.destination?.kind === "delivery" &&
              !o.deliveries.length &&
              o.lines.length > 0 &&
              o.lines.every(
                (line) =>
                  Boolean(line.itemId || line.articleId) &&
                  !line.setSnapshot &&
                  hasSalesQuantity(line.quantity) &&
                  compareSalesQuantities(line.outstanding, line.quantity) ===
                    0 &&
                  !hasSalesQuantity(line.reserved),
              )
            }
            purchaseQueue={purchaseQueue}
            refreshOrder={data.refresh}
          />
          {!o.directFulfillment &&
            o.lines.some((line) => hasSalesQuantity(line.outstanding)) && (
              <>
                <OrderOperationPreview
                  key={o.version}
                  url={`${base}/orders/${o.id}/operations`}
                  articleHref={
                    inventoryReadable
                      ? shell.hrefOf("inventory-article")
                      : undefined
                  }
                  L={L}
                />
                {write && o.status !== "closed" && (
                  <details>
                    <summary>
                      {L(
                        "Erfüllungsort ändern",
                        "Change fulfilment destination",
                      )}
                    </summary>
                    <ActionForm
                      key={o.version}
                      title={L(
                        "Erfüllungsort ändern",
                        "Change fulfilment destination",
                      )}
                      fields={[]}
                      submit={L(
                        "Erfüllungsort speichern",
                        "Save fulfilment destination",
                      )}
                      onSubmit={(form) =>
                        act(
                          `/orders/${o.id}/destination`,
                          {
                            destination: destinationFromForm(form),
                            expectedVersion: o.version,
                          },
                          "PUT",
                        )
                      }
                    >
                      <DestinationFields
                        L={L}
                        initial={o.destination}
                        required
                      />
                    </ActionForm>
                  </details>
                )}
              </>
            )}
          {write &&
            !o.directFulfillment &&
            o.lines.some((line) => hasSalesQuantity(line.outstanding)) && (
              <AppLink
                href={`${shell.hrefOf("sales-record")}?${new URLSearchParams({
                  kind: "order",
                  id: o.id,
                })}`}
              >
                {L("Auftrag ändern oder stornieren", "Amend or cancel order")}
              </AppLink>
            )}
          {o.lines.map((l) => {
            const unit = l.unitSnapshot?.unitCode ?? l.unit;
            const setReserved = l.setSnapshot
              ? wholeSalesQuantity(l.reserved)
              : null;
            const setOutstanding = l.setSnapshot
              ? wholeSalesQuantity(l.outstanding)
              : null;
            const setDelivered = l.setSnapshot
              ? wholeSalesQuantity(l.delivered)
              : null;
            const reservedOrOutstanding = hasSalesQuantity(l.reserved)
              ? l.reserved
              : l.outstanding;
            const quantityText = (value: SalesQuantity) =>
              [displaySalesQuantity(value, locale), unit]
                .filter(Boolean)
                .join(" ");
            return (
              <article key={l.id}>
                <h3>{l.articleName ?? l.description}</h3>
                <SalesLineDescription
                  line={l}
                  language={
                    o.contentLanguage ??
                    (o.offerId
                      ? offersById.get(o.offerId)?.contentLanguage
                      : undefined)
                  }
                />
                <p>
                  {L("Bestellt", "Ordered")}: {quantityText(l.quantity)} ·{" "}
                  {o.directFulfillment || isPhysicalLine(l)
                    ? L("Geliefert", "Delivered")
                    : L("Erbracht", "Completed")}
                  : {quantityText(l.delivered)} · {L("Offen", "Outstanding")}:{" "}
                  {quantityText(l.outstanding)}
                  {!o.directFulfillment && isPhysicalLine(l)
                    ? " · " +
                      L("Reserviert", "Reserved") +
                      " " +
                      quantityText(l.reserved)
                    : ""}
                  {l.canceled !== undefined &&
                    hasSalesQuantity(l.canceled) &&
                    " · " +
                      L("Storniert", "Canceled") +
                      " " +
                      quantityText(l.canceled)}
                </p>
                <SalesQuantityBasis snapshot={l.unitSnapshot} locale={locale} />
                {l.setSnapshot &&
                  setReserved !== null &&
                  setDelivered !== null && (
                    <details>
                      <summary>
                        {L("Stückliste", "Bill of materials")} ·{" "}
                        {L("Version", "Version")} {l.setSnapshot.version} ·{" "}
                        {l.setSnapshot.location}
                      </summary>
                      <ul>
                        {l.setSnapshot.components.map((component) => (
                          <li key={component.articleId}>
                            {component.sku} · {component.name} ·{" "}
                            {component.quantityPerSet} {component.baseUnitCode}{" "}
                            {L("je Set", "per set")} ·{" "}
                            {component.quantityPerSet * setReserved}{" "}
                            {L("reserviert", "reserved")} ·{" "}
                            {component.quantityPerSet * setDelivered}{" "}
                            {L("geliefert", "delivered")}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                {inventoryReadable &&
                  (l.setSnapshot?.articleId || l.articleId) && (
                    <p>
                      <Link
                        href={`${shell.hrefOf("inventory-article")}/${encodeURIComponent(l.setSnapshot?.articleId ?? l.articleId!)}?safetyOrderLineId=${encodeURIComponent(l.id)}`}
                      >
                        {L(
                          "Produktsicherheit mit Belegposition prüfen",
                          "Assess product safety using this order line",
                        )}
                      </Link>
                    </p>
                  )}
                {write &&
                  !o.directFulfillment &&
                  hasSalesQuantity(l.outstanding) &&
                  (!l.setSnapshot || hasSalesQuantity(l.reserved)) && (
                    <ActionForm
                      title={l.articleName ?? l.description}
                      submit={L("Buchen", "Record")}
                      fields={[
                        {
                          name: "action",
                          label: L("Schritt", "Action"),
                          options: [
                            ...(isPhysicalLine(l) && !l.setSnapshot
                              ? [
                                  {
                                    value: "reserve",
                                    label: L("Reservieren", "Reserve"),
                                  },
                                ]
                              : []),
                            {
                              value: "deliver",
                              label: isPhysicalLine(l)
                                ? L("Liefern", "Deliver")
                                : L("Leistung erfassen", "Record service"),
                            },
                          ],
                        },
                        ...(l.setSnapshot && setReserved !== null
                          ? [
                              {
                                name: "quantity",
                                label: L("Menge", "Quantity"),
                                type: "number" as const,
                                min: 1,
                                max: setReserved,
                                value: String(setReserved),
                              },
                            ]
                          : []),
                        {
                          name: "date",
                          label: isPhysicalLine(l)
                            ? L("Lieferdatum", "Delivery date")
                            : L("Leistungsdatum", "Service date"),
                          type: "date",
                          value: today(),
                        },
                      ]}
                      onSubmit={(f, requestKey) => {
                        const quantity = parsePositionQuantity(
                          t(f, "quantity"),
                        );
                        if (quantity === undefined) {
                          throw new Error(
                            L(
                              "Gib eine positive Menge bis 1.000.000 mit höchstens sechs Nachkommastellen ein.",
                              "Enter a positive quantity up to 1,000,000 with at most six decimal places.",
                            ),
                          );
                        }
                        return act(`/orders/${o.id}/${t(f, "action")}`, {
                          externalKey: requestKey,
                          lines: [{ lineId: l.id, quantity }],
                          ...(t(f, "action") === "deliver"
                            ? {
                                deliveredOn: t(f, "date"),
                                destination: destinationFromForm(f),
                                transport: saleTransportFromForm(f),
                              }
                            : {}),
                        });
                      }}
                    >
                      {!l.setSnapshot && (
                        <label key={l.id + ":" + String(reservedOrOutstanding)}>
                          {L("Menge", "Quantity")}
                          <Input
                            name="quantity"
                            inputMode="decimal"
                            defaultValue={displaySalesQuantity(
                              reservedOrOutstanding,
                              locale,
                            )}
                            required
                          />
                        </label>
                      )}
                      <details>
                        <summary>
                          {L(
                            "Abweichender Erfüllungsort dieser Lieferung",
                            "Different destination for this delivery",
                          )}
                        </summary>
                        <DestinationFields L={L} />
                      </details>
                      {isPhysicalLine(l) && <SaleTransportFields L={L} />}
                    </ActionForm>
                  )}
                {write &&
                  !o.directFulfillment &&
                  l.setSnapshot &&
                  setOutstanding !== null &&
                  setReserved !== null &&
                  setOutstanding > 0 && (
                    <details>
                      <summary>
                        {L(
                          "Setreservierung ändern",
                          "Change bundle reservation",
                        )}
                      </summary>
                      <ActionForm
                        key={l.reserved}
                        title={L("Setreservierung", "Bundle reservation")}
                        submit={L("Reservierung speichern", "Save reservation")}
                        fields={[
                          {
                            name: "quantity",
                            label: L(
                              "Zu reservierende Sets",
                              "Sets to reserve",
                            ),
                            type: "number",
                            min: 0,
                            max: setOutstanding,
                            value: String(l.reserved),
                          },
                        ]}
                        onSubmit={(form, externalKey) =>
                          act(`/orders/${o.id}/reserve`, {
                            externalKey,
                            mode: "target",
                            lines: [
                              {
                                lineId: l.id,
                                quantity: n(form, "quantity"),
                                expectedReserved: setReserved,
                              },
                            ],
                          })
                        }
                      />
                    </details>
                  )}
              </article>
            );
          })}
          {o.deliveries.map((d) => {
            const invoices = o.invoices.filter(
              (invoice) => invoice.deliveryId === d.id || invoice.deliveryIds?.includes(d.id),
            );
            const consolidated = d.lines.some(({ orderId }) => orderId);
            const stockDelivery = d.lines.some(({ lineId }) =>
              o.lines.some(
                (line) => line.id === lineId && isPhysicalLine(line),
              ),
            );
            return (
              <article className="panel work-stack" key={d.id}>
                <h3>
                  {d.directFulfillment
                    ? L(
                        "Lieferschein für Direktversand",
                        "Dropshipping delivery note",
                      )
                    : consolidated
                      ? L("Sammellieferschein", "Combined delivery note")
                      : stockDelivery
                        ? L("Lieferschein", "Delivery note")
                        : L("Leistungsnachweis", "Service completion")}
                </h3>
                {consolidated && (
                  <AppLink
                    href={deliveryRecordHref(shell.hrefOf("sales-record"), d.id)}
                  >
                    {L("Sammellieferschein öffnen", "Open combined delivery note")}
                  </AppLink>
                )}
                <ul>
                  {d.lines.map((line) => {
                    const orderLine = o.lines.find(
                      ({ id }) => id === line.lineId,
                    );
                    const unit =
                      line.unitSnapshot?.unitCode ??
                      orderLine?.unitSnapshot?.unitCode ??
                      orderLine?.unit;
                    return (
                      <li key={line.lineId}>
                        {displaySalesQuantity(line.quantity, locale)} {unit} ·{" "}
                        {orderLine?.articleName ?? orderLine?.description}
                        <SalesQuantityBasis
                          snapshot={line.unitSnapshot}
                          locale={locale}
                        />
                      </li>
                    );
                  })}
                </ul>
                {invoices.length ? (
                  <ul className="work-stack">
                    {invoices.map((invoice) => (
                      <li key={invoice.id} className="flex flex-wrap items-center gap-2">
                        <Button variant="outline" onClick={() => setSelectedInvoice(invoice.id)}>
                          {invoice.number}
                        </Button>
                        <AppLink
                          className="text-link"
                          href={invoiceRecordHref(shell.hrefOf("sales-record"), invoice.id)}
                          aria-label={L(`Rechnung ${invoice.number} öffnen`, `Open invoice ${invoice.number}`)}
                        >
                          {L("Rechnung öffnen", "Open invoice")}
                        </AppLink>
                        <a className="text-link" href={`/api${base}/invoices/${invoice.id}/pdf`}>PDF</a>
                      </li>
                    ))}
                  </ul>
                ) : (
                  write && !consolidated && (
                    <ActionForm
                      title="issue"
                      submit={L(
                        "Gelieferte Menge in Rechnung stellen",
                        "Invoice delivered quantity",
                      )}
                      fields={[
                        {
                          name: "issuerReleaseId",
                          label: L(
                            "Freigegebener Aussteller",
                            "Released issuer",
                          ),
                          options: s.issuers.map((i) => ({
                            value: i.id,
                            label: i.snapshot.legalName,
                          })),
                        },
                        {
                          name: "issueDate",
                          label: L("Rechnungsdatum", "Issue date"),
                          type: "date",
                          value: today(),
                        },
                        {
                          name: "dueDate",
                          label: L("Fälligkeit", "Due date"),
                          type: "date",
                          value: today(),
                        },
                        {
                          name: "confirmed",
                          type: "checkbox",
                          label: L(
                            "Aussteller, Empfänger, Mengen, Währung und Steuer sind geprüft.",
                            "Issuer, recipient, quantities, currency and tax are reviewed.",
                          ),
                        },
                      ]}
                      onSubmit={(f, requestKey) =>
                        act(`/deliveries/${d.id}/issue`, {
                          issuerReleaseId: t(f, "issuerReleaseId"),
                          issueDate: t(f, "issueDate"),
                          dueDate: t(f, "dueDate"),
                          confirmed: true,
                        })
                      }
                    />
                  )
                )}
              </article>
            );
          })}
        </section>
      ))}
      {selectedInvoice && (
        <InvoiceStatus
          base={base}
          id={selectedInvoice}
          write={write}
          categories={
            context.data?.categories.filter((c) => c.kind === "income") ?? []
          }
        />
      )}
    </>
  );
}
function SalesLineDescription({
  line,
  language,
}: {
  line: LineText;
  language?: string;
}) {
  if (!line.articleName || !line.salesDescription) return null;
  return (
    <p
      lang={language}
      style={{ whiteSpace: "pre-line", overflowWrap: "anywhere" }}
    >
      {line.salesDescription}
    </p>
  );
}
function InvoiceStatus({
  base,
  id,
  write,
  categories,
}: {
  base: string;
  id: string;
  write: boolean;
  categories: Array<{ id: string; name: string }>;
}) {
  const { locale } = useWorkspace();
  const v = useResource<{
    number: string;
    accountingStatus: "posted" | "pending" | "not_required";
    snapshot: {
      contentLanguage?: string;
      total?: string;
      currency?: string;
      paymentConditions?: Offer["snapshot"]["paymentConditions"];
      discountUntil?: string | null;
      lines: Array<
        LineText & {
          lineId: string;
          quantity?: SalesQuantity;
          unitCode?: string;
          unitSnapshot?: SalesQuantitySnapshot;
          categoryId: string | null;
        }
      >;
    };
    finance: null | {
      currency: string;
      totalMicros: string;
      openAmountMicros: string;
      displayStatus: string;
    };
  }>(base + `/invoices/${id}`);
  const discount = v.data?.snapshot.paymentConditions?.term?.discount;
  const total = v.data?.snapshot.total;
  const noReceivable =
    v.data?.accountingStatus === "not_required" ||
    (total !== undefined && /^0+(?:\.0+)?$/u.test(total));
  return v.data ? (
    <section className="panel">
      <h2>{v.data.number}</h2>
      {discount && (
        <dl className="record-detail">
          <EarlyPaymentDiscountFields
            discount={{
              ...discount,
              until: v.data.snapshot.discountUntil ?? undefined,
            }}
            locale={locale}
          />
        </dl>
      )}
      <ul>
        {v.data.snapshot.lines.map((line) => (
          <li key={line.lineId} lang={v.data?.snapshot.contentLanguage}>
            {line.quantity !== undefined && (
              <>
                {displaySalesQuantity(line.quantity, locale)}{" "}
                {line.unitSnapshot?.unitCode ?? line.unitCode} ×{" "}
              </>
            )}
            {line.articleName ?? line.description}
            <SalesQuantityBasis snapshot={line.unitSnapshot} locale={locale} />
            <SalesLineDescription
              line={line}
              language={v.data?.snapshot.contentLanguage}
            />
          </li>
        ))}
      </ul>
      {v.data.finance ? (
        <>
          <p>
            {formatMoney(
              v.data.finance.totalMicros,
              v.data.finance.currency,
              locale,
            )}{" "}
            · {v.data.finance.displayStatus}
          </p>
          <p>
            {locale === "de" ? "Offen" : "Open"}:{" "}
            {formatMoney(
              v.data.finance.openAmountMicros,
              v.data.finance.currency,
              locale,
            )}
          </p>
        </>
      ) : noReceivable ? (
        <p>
          {locale === "de" ? "Rechnungssumme" : "Invoice total"}: {total}{" "}
          {v.data.snapshot.currency}
        </p>
      ) : (
        <>
          <p>
            {v.data.accountingStatus === "posted"
              ? locale === "de"
                ? "An Finance übergeben"
                : "Handed off to Finance"
              : locale === "de"
                ? "Finanzübergabe ausstehend"
                : "Accounting handoff pending"}
          </p>
          {v.data.accountingStatus === "pending" &&
            write &&
            categories.length > 0 && (
              <ActionForm
                title="accounting-handoff"
                submit={
                  locale === "de"
                    ? "An Finance übergeben"
                    : "Hand off to Finance"
                }
                fields={v.data.snapshot.lines
                  .filter((line) => !line.categoryId)
                  .map((line) => ({
                    name: line.lineId,
                    label: line.articleName ?? line.description,
                    options: categories.map((category) => ({
                      value: category.id,
                      label: category.name,
                    })),
                  }))}
                onSubmit={async (form) => {
                  await post(base + `/invoices/${id}/accounting`, {
                    categories: Object.fromEntries(
                      v
                        .data!.snapshot.lines.filter((line) => !line.categoryId)
                        .map((line) => [line.lineId, t(form, line.lineId)]),
                    ),
                  });
                  v.refresh();
                }}
              />
            )}
        </>
      )}
    </section>
  ) : (
    <ResourceError error={v.error} retry={v.refresh} />
  );
}
function IssuerRelease({
  base,
  refresh,
}: {
  base: string;
  refresh: () => void;
}) {
  const { project, locale } = useWorkspace(),
    de = locale === "de";
  const [source, setSource] = useState<{
      version: number;
      profile: Record<string, unknown> & {
        bankAccounts: Array<{
          id: string;
          bank: string;
          accountNumber: string;
        }>;
      };
    } | null>(null),
    [error, setError] = useState("");
  return (
    <div className="work-stack">
      <p>
        {de
          ? "Nur ausgewählte Felder werden für Finance und den Beleg freigegeben."
          : "Only selected fields are released to Finance and the document."}
      </p>
      <Button
        onClick={() =>
          void api<typeof source>(
            `/management/projects/${project.id}/company-data?view=edit`,
          )
            .then(setSource)
            .catch((e) => setError(e.message))
        }
      >
        {de ? "Firmenprofil laden" : "Load company profile"}
      </Button>
      {error && <Alert kind="error">{error}</Alert>}
      {source?.profile && (
        <ActionForm
          title="issuer"
          submit={
            de
              ? "Aussteller ausdrücklich freigeben"
              : "Explicitly release issuer"
          }
          fields={[
            {
              name: "contact",
              label: de
                ? "Kontaktangaben auf dem Beleg"
                : "Document contact details",
              required: false,
            },
            {
              name: "confirmed",
              type: "checkbox",
              label: de
                ? "Die markierten Angaben dürfen auf Rechnungen erscheinen."
                : "The selected details may appear on invoices.",
            },
          ]}
          onSubmit={async (f) => {
            await post(base + "/issuer-releases", {
              profileVersion: source.version,
              confirmed: true,
              fields: f.getAll("fields"),
              bankAccountIds: f.getAll("banks"),
              contact: t(f, "contact"),
            });
            setSource(null);
            refresh();
          }}
        >
          {[
            ["legalName", de ? "Firmenname" : "Legal name"],
            ["legalForm", de ? "Rechtsform" : "Legal form"],
            ["address", de ? "Geschäftsanschrift" : "Business address"],
            ["taxNumber", de ? "Steuernummer" : "Tax number"],
            ["vatId", de ? "USt-ID" : "VAT ID"],
            ["registerName", de ? "Register" : "Register"],
            ["registerNumber", de ? "Registernummer" : "Registration number"],
          ].map(([field, label]) => (
            <label key={field}>
              <input
                type="checkbox"
                name="fields"
                value={field}
                defaultChecked={field === "legalName" || field === "address"}
              />
              {label}:{" "}
              {typeof source.profile[field!] === "object"
                ? Object.values(source.profile[field!] as object)
                    .filter(Boolean)
                    .join(", ")
                : String(source.profile[field!] ?? "")}
            </label>
          ))}
          {source.profile.bankAccounts.map((b) => (
            <label key={b.id}>
              <input type="checkbox" name="banks" value={b.id} />
              {b.bank} · {b.accountNumber}
            </label>
          ))}
        </ActionForm>
      )}
    </div>
  );
}
