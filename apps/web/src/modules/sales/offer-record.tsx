"use client";

import { FreightReadout } from "./freight-fields";
import { taxDocumentMessage } from "./document-tax-fields";
import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Badge,
  Button,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { ApiError, api, post, useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { useShell } from "@/platform/shell/shell-context";
import {
  ErpStudioLayoutTools,
  useErpStudioLayout,
} from "@/platform/studio/erp-layout";
import {
  StudioLayoutRuntime,
  studioNodeReachable,
  useStudioNavigation,
} from "@/platform/studio/layout-runtime";
import { StudioProfilePicker } from "@/platform/studio/profile-runtime";
import { AppLink } from "@/platform/ui/app-link";
import { BackToCustomerSales } from "@/platform/ui/partner-sales-navigation";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import { EarlyPaymentDiscountFields } from "@/platform/ui/early-payment-discount";
import { FormActions } from "@/platform/ui/layout-patterns";
import { formatExactMoney } from "@/platform/ui/money";
import { RecordWorkspace } from "@/platform/ui/record-workspace";
import { parseAmount } from "../../../../../packages/money/src/index";
import type { SalesOfferDetailMeta } from "../../../../../packages/schemas/src/sales-offer-list";
import type { SalesProcessKind } from "../../../../../packages/schemas/src/sales-process-profiles";
import {
  canUseSalesOfferRecordStudioLayout,
  salesOfferDetailStudioView,
  salesOfferQuickStandardLayout,
  salesOfferQuickStudioView,
  salesOfferRecordStandardLayout,
  salesOfferRecordStudioComponentIds,
  salesOfferStudioFieldIds,
} from "../../../../../packages/studio/src/sales-offer-editor";
import { useFinanceAccess } from "./access";
import { financePath } from "./api";
import {
  DiscountApprovalPreview,
  discountPercent,
  useDiscountApprovalPreview,
} from "./discount-approval";
import {
  OrderProcessSelection,
  orderProcessChoices,
  useSalesProcessProfiles,
} from "./order-process-profile";
import {
  SalesDocumentDispatchStatus,
  SalesDocumentOutputActions,
  useSalesDocumentOutput,
  useSalesDocumentPdf,
} from "./document-output";
import { DocumentHeader } from "./document-header";
import { mayOpenOfferDraft, mayRevise, offerHeaderPlan } from "./offer-header";
import { DeliveryDetailsReadout } from "./delivery-details";
import { DocumentAddressDetails } from "./document-address-fields";
import { saleStockReferenceErrors } from "./offer-draft";
import { OfferEditor, type Offer, type OfferContext } from "./offer-editor";
import { offerQuickHref, offerRecordHref, resumeOffers } from "./offer-links";
import type { Localize } from "./offer-suggestions";
import { SalesQuantityBasis } from "./sales-position-unit";
import { displaySalesQuantity } from "./sales-position-values";
import { SalesWorkTabs, useSalesWork } from "./work-tabs";
import draftStyles from "./order-draft.module.css";
import styles from "./offer-editor.module.css";

type OfferDetail = SalesOfferDetailMeta & {
  snapshot: Offer["snapshot"];
  articleNumbers?: (string | null)[];
};
type Presentation = "quick" | "detail";

const states = {
  draft: ["Entwurf", "Draft"],
  released: ["Freigegeben", "Released"],
  accepted: ["Angenommen", "Accepted"],
  rejected: ["Abgelehnt", "Rejected"],
  expired: ["Abgelaufen", "Expired"],
  superseded: ["Ersetzt", "Superseded"],
} as const;

export function OfferStatus({
  state,
  locale,
}: {
  state: keyof typeof states;
  locale: Locale;
}) {
  const tone =
    state === "accepted"
      ? "success"
      : state === "released"
        ? "blue"
        : state === "rejected" || state === "expired"
          ? "warning"
          : "neutral";
  return <Badge tone={tone}>{states[state][locale === "de" ? 0 : 1]}</Badge>;
}

function formatOfferAmount(amount: string, currency: string, locale: Locale) {
  return formatExactMoney(parseAmount(amount, 6).toString(), currency, locale);
}

function RecordDate({
  value,
  locale,
  timezone,
}: {
  value: string | null;
  locale: Locale;
  timezone?: string;
}) {
  if (!value) return "—";
  return (
    <time dateTime={value}>
      {new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeZone: timezone ?? "UTC",
      }).format(new Date(value))}
    </time>
  );
}

function orderHref(href: string, id: string, resumeOffer: boolean) {
  return `${href}?${new URLSearchParams({
    kind: "order",
    id,
    ...(resumeOffer && { [resumeOffers]: "1" }),
  })}`;
}

const transitions = {
  release: {
    label: ["Angebot freigeben", "Release offer"],
    description: [
      "Diese Fassung wird zur Annahme freigegeben.",
      "This revision becomes available for acceptance.",
    ],
  },
  accept: {
    label: ["Annahme festhalten", "Record acceptance"],
    description: [
      "Bestätige die Annahme genau dieser Angebotsfassung.",
      "Confirm acceptance of this exact offer revision.",
    ],
  },
  reject: {
    label: ["Ablehnung festhalten", "Record rejection"],
    description: [
      "Bestätige die Ablehnung dieser Angebotsfassung.",
      "Confirm rejection of this offer revision.",
    ],
  },
  order: {
    label: ["Auftrag erstellen", "Create order"],
    description: [
      "Prüfe die gespeicherte Angebotsfassung. Die Übernahme erstellt einen freigegebenen Auftrag.",
      "Review the saved offer revision. Conversion creates a released order.",
    ],
  },
} as const;
type Transition = keyof typeof transitions;

const actionErrors: Record<string, readonly [string, string]> = {
  ...saleStockReferenceErrors,
  OFFER_SUPERSEDED: [
    "Eine neuere Angebotsfassung hat diese Fassung ersetzt.",
    "A newer offer revision has replaced this one.",
  ],
  OFFER_EXPIRED: [
    "Diese Fassung ist abgelaufen.",
    "This revision has expired.",
  ],
  OFFER_REJECTED: [
    "Diese Fassung wurde abgelehnt.",
    "This revision has been rejected.",
  ],
  OFFER_NOT_RELEASED: [
    "Diese Fassung muss zuerst freigegeben werden.",
    "Release this revision first.",
  ],
  OFFER_NOT_ACCEPTED: [
    "Diese Fassung muss zuerst angenommen werden.",
    "This revision must be accepted first.",
  ],
  OFFER_ALREADY_ACCEPTED: [
    "Diese Fassung ist bereits angenommen.",
    "This revision has already been accepted.",
  ],
  MODULE_NOT_AVAILABLE: [
    "Der Vertrieb ist in diesem Projekt nicht verfügbar.",
    "Sales is unavailable in this project.",
  ],
  FORBIDDEN: [
    "Für diese Aktion fehlt die Vertriebsberechtigung.",
    "Your Sales role does not allow this action.",
  ],
  NOT_FOUND: [
    "Diese Angebotsfassung ist nicht mehr verfügbar.",
    "This offer revision is no longer available.",
  ],
};

export function OfferActions({
  base,
  offer,
  changed,
  commands,
  conversion,
}: {
  base: string;
  offer: Pick<OfferDetail, "id" | "status" | "orderId" | "revision">;
  changed: () => void;
  commands?: readonly Transition[];
  conversion?: {
    source?: OfferDetail;
    resume?: boolean;
    stayOnList?: boolean;
    beforeOpen?: () => void;
  };
}) {
  const { locale } = useWorkspace();
  const { hrefOf } = useShell();
  const router = useRouter();
  const { write } = useFinanceAccess();
  const [action, setAction] = useState<Transition | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdOrder, setCreatedOrder] = useState<string>();
  const [outcomeUnknown, setOutcomeUnknown] = useState(false);
  const [yourReference, setYourReference] = useState("");
  const [purchaseOrderNumber, setPurchaseOrderNumber] = useState("");
  const [processKind, setProcessKind] = useState<SalesProcessKind | "">("");
  const reviewPath =
    action === "order" && conversion && !conversion.source && write
      ? `${base}/offers/${offer.id}`
      : null;
  const reviewed = useResource<OfferDetail>(reviewPath);
  const reviewSource =
    conversion?.source ?? (reviewed.path === reviewPath ? reviewed.data : null);
  const reviewReady = Boolean(
    reviewSource?.id === offer.id &&
      reviewSource.revision === offer.revision &&
      reviewSource.status === "accepted" &&
      reviewSource.revisions[0]?.id === offer.id &&
      !reviewSource.orderId &&
      (conversion?.source || !reviewed.loading),
  );
  const processProfiles = useSalesProcessProfiles(action === "order" && write);
  const processChoices = orderProcessChoices(
    processProfiles.data?.profiles ?? [],
    false,
  );
  const explicitProcessRequired =
    processProfiles.data?.defaultKind === "direct_sale";
  const processPending =
    action === "order" && !processProfiles.data && !processProfiles.error;
  const discountReview = useDiscountApprovalPreview(
    action === "order" &&
      write &&
      reviewReady &&
      !processPending &&
      (!explicitProcessRequired || Boolean(processKind))
      ? {
          kind: "offer_order",
          id: offer.id,
          version: offer.revision,
          ...(processKind && { processProfileKind: processKind }),
        }
      : null,
  );
  const lock = useRef(false);
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const stockPreviewError =
    saleStockReferenceErrors[discountReview.errorCode ?? ""];
  const canCheckOutcome =
    action === "order" &&
    (outcomeUnknown ||
      (reviewSource && !reviewReady) ||
      discountReview.errorCode === "SALES_DISCOUNT_SOURCE_CHANGED");


  function openCreatedOrder(id: string) {
    setCreatedOrder(id);
    setAction(null);
    conversion?.beforeOpen?.();
    changed();
    if (!conversion?.stayOnList)
      router.push(orderHref(hrefOf("sales-record"), id, conversion?.resume === true));
  }

  async function reconcileOrder() {
    try {
      const current = await api<OfferDetail>(`${base}/offers/${offer.id}`);
      setOutcomeUnknown(false);
      if (current.orderId) {
        openCreatedOrder(current.orderId);
        return;
      }
      if (
        current.status !== "accepted" ||
        current.revision !== offer.revision ||
        current.revisions[0]?.id !== offer.id
      ) {
        setAction(null);
        changed();
        return;
      }
      setError(L(
        "Zu dieser Fassung wurde kein Auftrag gefunden. Prüfe die Daten vor einem neuen Versuch.",
        "No order was found for this revision. Review the details before trying again.",
      ));
      discountReview.refresh();
    } catch {
      setOutcomeUnknown(true);
      setError(L(
        "Ob der Auftrag erstellt wurde, ist unklar. Prüfe zuerst den Auftragsstatus.",
        "The order outcome is unknown. Check the order status first.",
      ));
    }
  }

  async function checkOrderStatus() {
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    try {
      await reconcileOrder();
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  async function submit() {
    if (
      !action ||
      lock.current ||
      !write ||
      processPending ||
      (action === "order" &&
        (!reviewReady || !discountReview.canProceed || outcomeUnknown))
    )
      return;
    lock.current = true;
    setError(null);
    setPending(true);
    try {
      if (action === "order") {
        const created = await post<{ id: string }>(
          `${base}/offers/${offer.id}/order`,
          {
            ...(processKind && { processProfileKind: processKind }),
            ...((yourReference.trim() || purchaseOrderNumber.trim()) && {
              customerReferences: {
                yourReference: yourReference.trim() || undefined,
                customerPurchaseOrderNumber: purchaseOrderNumber.trim() || undefined,
              },
            }),
          },
        );
        openCreatedOrder(created.id);
        return;
      } else {
        await post(`${base}/offers/${offer.id}/${action}`, { confirmed: true });
      }
      setAction(null);
      changed();
    } catch (issue) {
      if (
        action === "order" &&
        (!(issue instanceof ApiError) ||
          issue.status >= 500 ||
          issue.code === "SALES_ORDER_PROCESS_FROZEN")
      ) {
        await reconcileOrder();
        return;
      }
      if (
        issue instanceof ApiError &&
        issue.code.startsWith("SALES_DISCOUNT_")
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
      const known = issue instanceof ApiError && actionErrors[issue.code];
      const taxError = issue instanceof ApiError && taxDocumentMessage(issue.code, L);
      setError(
        taxError || (known
          ? L(...known)
          : issue instanceof ApiError && issue.code.startsWith("SALES_PROCESS_")
            ? L(
                "Dieses Prozessprofil ist für die Angebotspositionen oder in diesem Projekt nicht verfügbar.",
                "This process profile is not available for the offer lines or in this project.",
              )
            : L(
                "Die Aktion konnte nicht abgeschlossen werden. Prüfe die Fassung oder versuche es erneut.",
                "The action could not be completed. Review the revision or try again.",
              )),
      );
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  const linkedOrder = offer.orderId ?? createdOrder;
  const actions: Transition[] = !write
    ? []
    : offer.status === "draft"
      ? ["release"]
      : offer.status === "released"
        ? ["accept", "reject"]
        : offer.status === "accepted" && !linkedOrder && conversion
          ? ["order"]
          : [];
  return (
    <>
      {actions
        .filter((command) => !commands || commands.includes(command))
        .map((command) => (
          <Button
            key={command}
            type="button"
            size="sm"
            variant={command === "reject" ? "outline" : "default"}
            onClick={() => {
              setError(null);
              setProcessKind("");
              setAction(command);
            }}
          >
            {transitions[command].label[locale === "de" ? 0 : 1]}
          </Button>
        ))}
      {linkedOrder && (
        <Button asChild size="sm">
          <AppLink
            href={orderHref(hrefOf("sales-record"), linkedOrder, conversion?.resume === true)}
            onNavigate={conversion?.beforeOpen}
          >
            {L("Auftrag öffnen", "Open order")}
          </AppLink>
        </Button>
      )}
      {linkedOrder && conversion?.source && (
        <span className="text-sm [overflow-wrap:anywhere]">{conversion.source.reference}</span>
      )}
      {action && (
        <Modal
          title={transitions[action].label[locale === "de" ? 0 : 1]}
          description={transitions[action].description[locale === "de" ? 0 : 1]}
          wide={action === "order"}
          onClose={() => {
            if (!pending) setAction(null);
          }}
        >
          {action === "order" &&
            (reviewPath && reviewed.errorPath === reviewPath ? (
              <Alert kind="error">
                <p>{L("Die Angebotsfassung konnte nicht geladen werden.", "Could not load the offer revision.")}</p>
                <Button type="button" variant="outline" size="sm" onClick={reviewed.refresh}>
                  {L("Erneut laden", "Reload")}
                </Button>
              </Alert>
            ) : reviewPath && (!reviewSource || reviewed.loading) ? (
              <Loading label={L("Angebotsfassung wird geladen …", "Loading offer revision…")} />
            ) : reviewSource && (
              <>
                <OfferConversionReview offer={reviewSource} L={L} locale={locale} />
                <fieldset disabled={pending} className="grid gap-3 sm:grid-cols-2">
                  <label>
                    {L("Ihr Zeichen", "Your reference")}
                    <Input maxLength={160} value={yourReference} onChange={(event) => setYourReference(event.currentTarget.value)} />
                  </label>
                  <label>
                    {L("Bestellnummer des Bestellers", "Customer purchase order number")}
                    <Input maxLength={160} value={purchaseOrderNumber} onChange={(event) => setPurchaseOrderNumber(event.currentTarget.value)} />
                  </label>
                </fieldset>
              </>
            ))}
          {action === "order" && reviewSource && !reviewReady && (
            <Alert>
              {L(
                "Diese Fassung kann nicht erneut übernommen werden. Prüfe den Auftragsstatus.",
                "This revision cannot be converted again. Check the order status.",
              )}
            </Alert>
          )}
          {action === "order" && processChoices.length > 0 && (
            <OrderProcessSelection
              choices={processChoices}
              value={processKind}
              onChange={setProcessKind}
              disabled={pending || outcomeUnknown}
              automatic={!explicitProcessRequired}
            />
          )}
          {action === "order" &&
            explicitProcessRequired &&
            !processChoices.length && (
              <Alert>
                {L(
                  "Für dieses Angebot ist kein aktives Auftragsprofil verfügbar.",
                  "No active order profile is available for this offer.",
                )}
              </Alert>
            )}
          {error && <Alert kind="error">{error}</Alert>}
          {action === "order" && (
            <DiscountApprovalPreview
              review={discountReview}
              errorMessage={stockPreviewError && L(...stockPreviewError)}
              disabled={pending || outcomeUnknown}
            />
          )}
          <FormActions>
            <Button
              type="button"
              variant="ghost"
              disabled={pending}
              onClick={() => setAction(null)}
            >
              {L("Abbrechen", "Cancel")}
            </Button>
            {canCheckOutcome && (
              <Button type="button" disabled={pending} onClick={() => void checkOrderStatus()}>
                {L("Auftragsstatus prüfen", "Check order status")}
              </Button>
            )}
            <Button
              type="button"
              disabled={
                pending ||
                processPending ||
                (action === "order" && (!reviewReady || !discountReview.canProceed || outcomeUnknown))
              }
              onClick={() => void submit()}
            >
              {L("Bestätigen", "Confirm")}
            </Button>
          </FormActions>
        </Modal>
      )}
    </>
  );
}

function OfferOverview({
  offer,
  L,
  locale,
}: {
  offer: OfferDetail;
  L: Localize;
  locale: Locale;
}) {
  const { snapshot } = offer;
  const method = snapshot.paymentConditions?.method;
  const term = snapshot.paymentConditions?.term;
  return (
    <div className="work-stack min-w-0">
      <dl className={`record-detail ${styles.offerFacts}`}>
        <div>
          <dt>{L("Geschäftstyp", "Business type")}</dt>
          <dd>{snapshot.businessType}</dd>
        </div>
        {snapshot.contentLanguage && (
          <div>
            <dt>{L("Belegsprache", "Document language")}</dt>
            <dd>{snapshot.contentLanguage}</dd>
          </div>
        )}
        {!snapshot.documentAddresses?.billing && (
          <div>
            <dt>{L("Rechnungsadresse", "Billing address")}</dt>
            <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">
              {snapshot.recipient.address} · {snapshot.recipient.country}
            </dd>
          </div>
        )}
        {method && (
          <div>
            <dt>{L("Zahlungsart", "Payment method")}</dt>
            <dd>{method.name}</dd>
          </div>
        )}
        {term && (
          <div>
            <dt>{L("Zahlungsbedingung", "Payment term")}</dt>
            <dd>{term.name}</dd>
          </div>
        )}
        {term?.discount && (
          <EarlyPaymentDiscountFields
            discount={term.discount}
            locale={locale}
          />
        )}
        {snapshot.destination && (
          <div>
            <dt>{L("Bestimmungsland", "Destination country")}</dt>
            <dd>{snapshot.destination.country}</dd>
          </div>
        )}
        {offer.releasedAt && (
          <div>
            <dt>{L("Freigegeben am", "Released on")}</dt>
            <dd>
              <RecordDate value={offer.releasedAt} locale={locale} />
            </dd>
          </div>
        )}
        {offer.acceptedAt && (
          <div>
            <dt>{L("Angenommen am", "Accepted on")}</dt>
            <dd>
              <RecordDate value={offer.acceptedAt} locale={locale} />
            </dd>
          </div>
        )}
        {offer.rejectedAt && (
          <div>
            <dt>{L("Abgelehnt am", "Rejected on")}</dt>
            <dd>
              <RecordDate value={offer.rejectedAt} locale={locale} />
            </dd>
          </div>
        )}
      </dl>
      <DocumentAddressDetails addresses={snapshot.documentAddresses} L={L} />
      <DeliveryDetailsReadout details={offer.deliveryDetails} L={L} />
    </div>
  );
}

function OfferPositions({
  offer,
  L,
  locale,
  conversion = false,
}: {
  offer: OfferDetail;
  L: Localize;
  locale: Locale;
  conversion?: boolean;
}) {
  const { snapshot, amounts } = offer;
  const showDiscount = conversion ||
    snapshot.lines.some((line) => (line.discountBasisPoints ?? 0) > 0);
  const label = L("Angebotspositionen", "Offer line items");
  const headings = [
    L("Position", "Item"),
    L("Verkaufsmenge", "Sales quantity"),
    L("Nettostückpreis", "Net unit price"),
    ...(showDiscount ? [L("Rabatt", "Discount")] : []),
    L("Steuersatz", "Tax rate"),
    L("Nettobetrag", "Net amount"),
  ];
  return (
    <div className="table-wrap" aria-label={label} role="region" tabIndex={0}>
      <table
        className={`data-table min-w-[35rem] ${styles.offerPositionTable}`}
        aria-label={label}
      >
        <thead>
          <tr>
            {headings.map((heading) => (
              <th key={heading} scope="col">
                {heading}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {snapshot.lines.map((line, index) => {
            const lineAmounts = amounts.lines[index];
            return (
              <tr key={line.id ?? index}>
                <th
                  scope="row"
                  className="whitespace-normal [overflow-wrap:anywhere]"
                >
                  {offer.articleNumbers?.[index] && (
                    <small className="block font-normal">
                      {L("Art.-Nr.", "Item no.")} {offer.articleNumbers[index]}
                    </small>
                  )}
                  {line.articleName ?? line.description}
                  {line.salesDescription &&
                    line.salesDescription.trim() !== (line.articleName ?? line.description).trim() && (
                    <p className="whitespace-pre-wrap font-normal">
                      {line.salesDescription}
                    </p>
                  )}
                  <SalesQuantityBasis
                    snapshot={line.unitSnapshot}
                    locale={locale}
                  />
                </th>
                <td>
                  {displaySalesQuantity(line.quantity, locale)}{" "}
                  {line.unitSnapshot?.unitCode ?? line.unit}
                </td>
                <td>
                  {formatOfferAmount(line.unitNet, snapshot.currency, locale)}
                </td>
                {showDiscount && (
                  <td>{discountPercent(line.discountBasisPoints ?? 0, locale)}</td>
                )}
                <td>
                  {displaySalesQuantity(
                    String(line.taxBasisPoints / 100),
                    locale,
                  )}{" "}
                  %
                </td>
                <td>
                  {lineAmounts
                    ? formatOfferAmount(lineAmounts.net, snapshot.currency, locale)
                    : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function OfferTotals({ offer, L, locale }: { offer: OfferDetail; L: Localize; locale: Locale }) {
  const { currency, shipping, totals } = offer.amounts;
  const agreement = offer.snapshot.shippingAgreement;
  return (
    <div className="work-stack">
    <dl
      className={`record-detail ${styles.offerTotals}`}
      aria-label={L("Angebotssummen", "Offer totals")}
    >
      {(
        [
          ["net", L("Netto", "Net")],
          ["tax", L("Steuer", "Tax")],
          ["gross", L("Gesamtbetrag", "Gross total")],
        ] as const
      ).map(([field, label]) => (
        <div key={field}>
          <dt>{label}</dt>
          <dd>
            {formatOfferAmount(totals[field], offer.snapshot.currency, locale)}
          </dd>
        </div>
      ))}
    </dl>
    {(shipping || agreement) && <section className="work-stack" aria-label={L("Versandkosten", "Shipping charges")}>
      <FreightReadout freight={{ currency, amounts: shipping ?? null, agreement: agreement ?? null }} L={L} />
    </section>}
    </div>
  );
}

function OfferConversionReview({
  offer,
  L,
  locale,
}: {
  offer: OfferDetail;
  L: Localize;
  locale: Locale;
}) {
  const { snapshot } = offer;
  return (
    <section
      className="work-stack min-w-0"
      data-testid="sales-offer-conversion-review"
      aria-label={L("Angebotsfassung zur Übernahme", "Offer revision to convert")}
    >
      <dl className={`record-detail ${styles.offerFacts}`}>
        <div>
          <dt>{L("Angebot", "Offer")}</dt>
          <dd className="[overflow-wrap:anywhere]">
            {offer.reference} · {L("Fassung", "Revision")} {offer.revision}
          </dd>
        </div>
        <div>
          <dt>{L("Kunde", "Customer")}</dt>
          <dd className="[overflow-wrap:anywhere]">{snapshot.recipient.name}</dd>
        </div>
        <div>
          <dt>{L("Währung", "Currency")}</dt>
          <dd>{snapshot.currency}</dd>
        </div>
        {!snapshot.contentLanguage && (
          <div>
            <dt>{L("Belegsprache", "Document language")}</dt>
            <dd>{L("In dieser Fassung nicht gespeichert", "Not stored in this revision")}</dd>
          </div>
        )}
        {snapshot.paymentConditions?.term && (
          <div>
            <dt>{L("Zahlungsfrist in Tagen", "Payment term in days")}</dt>
            <dd>{snapshot.paymentConditions.term.dueDays}</dd>
          </div>
        )}
      </dl>
      <OfferOverview offer={offer} L={L} locale={locale} />
      <OfferPositions offer={offer} L={L} locale={locale} conversion />
      <OfferTotals offer={offer} L={L} locale={locale} />
    </section>
  );
}

function OfferReadView({
  offer,
  base,
  presentation,
  onEdit,
  onHistorical,
  changed,
  beforeOpenFull,
}: {
  offer: OfferDetail;
  base: string;
  presentation: Presentation;
  onEdit?: () => void;
  onHistorical?: (id: string) => void;
  changed: () => void;
  beforeOpenFull?: () => void;
}) {
  const { locale, project } = useWorkspace();
  const { features, hrefOf } = useShell();
  const { write } = useFinanceAccess();
  const output = useSalesDocumentOutput(
    "offer",
    offer.status === "draft" ? undefined : offer.id,
  );
  const documentPdf = useSalesDocumentPdf(output);
  const pathname = usePathname();
  const params = useSearchParams();
  const search = params.toString();
  const heading = useRef<HTMLHeadingElement>(null);
  const full = presentation === "detail";
  const view = full ? salesOfferDetailStudioView : salesOfferQuickStudioView;
  const standardLayout = full
    ? salesOfferRecordStandardLayout
    : salesOfferQuickStandardLayout;
  const studio = useErpStudioLayout(
    project.id,
    features?.studioSalesWorkspaces === true,
    view,
    locale,
    standardLayout,
  );
  const fallback = useMemo(
    () => standardLayout(locale),
    [standardLayout, locale],
  );
  const layout =
    studio.layout && canUseSalesOfferRecordStudioLayout(studio.layout)
      ? studio.layout
      : fallback;
  const access = {
    view,
    mode: "view" as const,
    canRead: (field: { readPermission?: string }) =>
      field.readPermission === "sales.read",
    canReadComponent: (component: { permission?: string }) =>
      component.permission === "sales.read",
  };
  const navigation = useStudioNavigation({
    layout,
    locale,
    viewKey: access.view.key,
    canOpen: (node) => studioNodeReachable(node, access),
    syncUrl: full,
  });

  useEffect(() => {
    if (full) heading.current?.focus();
  }, [full, offer.id]);

  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const recordHref = hrefOf("sales-record");
  const resumed = !full || params.get(resumeOffers) === "1";
  const href = (id: string, mode?: "edit" | "open") =>
    offerRecordHref(recordHref, { id, mode, resume: resumed });
  const editable = write && mayRevise(offer);
  const editLabel =
    offer.status === "draft"
      ? L("Entwurf bearbeiten", "Edit draft")
      : L("Neue Fassung erstellen", "Create revision");
  const plan = offerHeaderPlan(
    offer,
    write,
    new Date().toISOString().slice(0, 10),
  );
  const blockers = {
    expired: L(
      "Die Gültigkeit ist abgelaufen. Aktualisiere das Datum vor der Freigabe.",
      "The validity period has expired. Update the date before release.",
    ),
    rejected: L(
      "Die abgelehnte Fassung kann nur als neue Fassung angeboten werden.",
      "The rejected offer requires a new revision.",
    ),
    superseded: L(
      "Diese Fassung wurde ersetzt. Öffne die aktuelle Fassung.",
      "This revision was superseded. Open the latest revision.",
    ),
    unverified: L(
      "Die aktuelle Fassung ist unbekannt. Lade das Angebot erneut.",
      "The latest revision is unknown. Reload the offer.",
    ),
    readOnly: L(
      "Nur Leserechte. Änderungen und Freigaben übernimmt der Vertrieb.",
      "Read-only access. Sales handles changes and releases.",
    ),
  };
  const edit =
    editable &&
    (onEdit ? (
      <Button
        type="button"
        size="sm"
        variant={plan.primary === "edit" ? "default" : "outline"}
        onClick={onEdit}
      >
        {editLabel}
      </Button>
    ) : (
      <Button
        asChild
        size="sm"
        variant={plan.primary === "edit" ? "default" : "outline"}
      >
        <AppLink href={href(offer.id, "edit")}>{editLabel}</AppLink>
      </Button>
    ));
  const latest = offer.revisions[0];
  const latestLabel = L("Aktuelle Fassung öffnen", "Open latest revision");
  function primaryAction() {
    switch (plan.primary) {
      case null:
        return null;
      case "latest":
        if (!latest) return null;
        return onHistorical ? (
          <Button
            type="button"
            size="sm"
            onClick={() => onHistorical(latest.id)}
          >
            {latestLabel}
          </Button>
        ) : (
          <Button asChild size="sm">
            <AppLink href={href(latest.id)}>{latestLabel}</AppLink>
          </Button>
        );
      case "edit":
        return edit;
      default:
        return (
          <OfferActions
            base={base}
            offer={offer}
            changed={changed}
            commands={plan.primary === "linked" ? [] : [plan.primary]}
            conversion={{
              source: offer,
              resume: resumed,
              beforeOpen: beforeOpenFull,
            }}
          />
        );
    }
  }
  const values = {
    [salesOfferStudioFieldIds.reference]: offer.externalKey,
    [salesOfferStudioFieldIds.customerName]: offer.snapshot.recipient.name,
    [salesOfferStudioFieldIds.revision]: offer.revision,
    [salesOfferStudioFieldIds.status]: (
      <OfferStatus state={offer.status} locale={locale} />
    ),
    [salesOfferStudioFieldIds.createdAt]: (
      <RecordDate
        value={offer.createdAt}
        locale={locale}
        timezone={project.timezone}
      />
    ),
    [salesOfferStudioFieldIds.validThrough]: (
      <RecordDate value={offer.validThrough} locale={locale} />
    ),
    [salesOfferStudioFieldIds.currency]: offer.snapshot.currency,
  };
  const runtime = (
    <StudioLayoutRuntime
      {...access}
      layout={layout}
      locale={locale}
      navigation={full ? navigation : undefined}
      canWrite={() => false}
      renderField={(node, field) => (
        <dl className="record-detail min-w-0">
          <div>
            <dt>{node.label ?? field.label[locale]}</dt>
            <dd className="[overflow-wrap:anywhere]">
              {values[field.id as keyof typeof values] ?? "—"}
            </dd>
            {node.helpText && <p className="field-hint">{node.helpText}</p>}
          </div>
        </dl>
      )}
      renderComponent={(_node, component) => {
        switch (component.id) {
          case salesOfferRecordStudioComponentIds.overview:
            return <OfferOverview offer={offer} L={L} locale={locale} />;
          case salesOfferRecordStudioComponentIds.positions:
            return <OfferPositions offer={offer} L={L} locale={locale} />;
          case salesOfferRecordStudioComponentIds.totals:
            return <OfferTotals offer={offer} L={L} locale={locale} />;
          case salesOfferRecordStudioComponentIds.dispatchStatus:
            return <SalesDocumentDispatchStatus output={output} />;
          case salesOfferRecordStudioComponentIds.revisions:
            return (
              <ul
                aria-label={L("Angebotsfassungen", "Offer revisions")}
                className="work-stack min-w-0"
              >
                {offer.revisions.map(({ id, revision, status, createdAt }) => {
                  const active = id === offer.id;
                  const name = L(`Fassung ${revision}`, `Revision ${revision}`);
                  return (
                    <li key={id} className="flex flex-wrap items-center gap-2">
                      {active ? (
                        <span aria-current="true" className="font-semibold">
                          {name}
                        </span>
                      ) : onHistorical ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => onHistorical(id)}
                        >
                          {name}
                        </Button>
                      ) : (
                        <Button asChild variant="outline" size="sm">
                          <AppLink href={href(id)}>{name}</AppLink>
                        </Button>
                      )}
                      <OfferStatus state={status} locale={locale} />
                      <RecordDate
                        value={createdAt}
                        locale={locale}
                        timezone={project.timezone}
                      />
                    </li>
                  );
                })}
              </ul>
            );
          default:
            return null;
        }
      }}
    />
  );
  return (
    <div
      className="work-stack min-w-0"
      data-testid={full ? "sales-offer-detail" : "sales-offer-quick"}
    >
      <DocumentHeader
        kind="offer"
        quick={!full}
        headingRef={heading}
        reference={offer.externalKey}
        customer={offer.snapshot.recipient.name}
        badges={
          <>
            <span>
              {L(`Fassung ${offer.revision}`, `Revision ${offer.revision}`)}
            </span>
            <OfferStatus state={offer.status} locale={locale} />
          </>
        }
        facts={[
          {
            label: L("Angebotsdatum", "Offer date"),
            value: values[salesOfferStudioFieldIds.createdAt],
          },
          {
            label: L("Gültig bis", "Valid through"),
            value: values[salesOfferStudioFieldIds.validThrough],
          },
          {
            label: L("Gesamt (brutto)", "Gross total"),
            value: formatOfferAmount(
              offer.amounts.totals.gross,
              offer.amounts.currency,
              locale,
            ),
          },
        ]}
        primary={primaryAction()}
        primaryPurpose={
          plan.primary === "order" || plan.primary === "linked"
            ? "followup"
            : undefined
        }
        blocker={plan.blocker && blockers[plan.blocker]}
        openRecord={
          !full && (
            <Button asChild size="sm" variant="outline">
              <AppLink
                href={href(offer.id, "open")}
                onNavigate={beforeOpenFull}
              >
                {L("Angebot öffnen", "Open offer")}
              </AppLink>
            </Button>
          )
        }
        groups={[
          { id: "edit", content: plan.primary !== "edit" && edit },
          {
            id: "output",
            content: output.path && (
              <SalesDocumentOutputActions
                key={offer.id}
                output={output}
                pdf={documentPdf}
                write={write}
              />
            ),
          },
          {
            id: "more",
            content: plan.primary === "accept" && (
              <OfferActions
                base={base}
                offer={offer}
                changed={changed}
                commands={["reject"]}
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
              returnTo={search ? `${pathname}?${search}` : pathname}
              active={studio.active}
            />
            {full && studio.active && (
              <StudioProfilePicker projectId={project.id} locale={locale} />
            )}
          </>
        }
      />
      {full ? (
        <RecordWorkspace navigation={navigation.rail}>
          {runtime}
        </RecordWorkspace>
      ) : (
        runtime
      )}
    </div>
  );
}

export function OfferDocument({
  id,
  workId,
  presentation,
  editing,
  openDraft,
  resume,
  changed,
  onSaved,
  onCancel,
  onEdit,
  onHistorical,
  beforeOpenFull,
  pageHeader,
  workTabs,
  back,
}: {
  id?: string;
  workId?: string;
  presentation: Presentation;
  editing?: boolean;
  openDraft?: boolean;
  resume?: boolean;
  changed?: () => void;
  onSaved?: (id: string, close: boolean) => void;
  onCancel?: () => void;
  onEdit?: () => void;
  onHistorical?: (id: string) => void;
  beforeOpenFull?: () => void;
  pageHeader?: React.ReactNode;
  workTabs?: React.ReactNode;
  back?: React.ReactNode;
}) {
  const { project, locale, revision } = useWorkspace();
  const { hrefOf } = useShell();
  const { write } = useFinanceAccess();
  const work = useSalesWork();
  const base = `${financePath(project.id)}/sales`;
  const path = id ? `${base}/offers/${id}` : null;
  const detail = useResource<OfferDetail>(path);
  const offer = detail.path === path && !detail.loading ? detail.data : null;
  const entryRequested = Boolean(editing || openDraft);
  const canEditRevision = editing
    ? Boolean(write && (offer ? mayRevise(offer) : !id))
    : Boolean(offer && openDraft && mayOpenOfferDraft(offer, write));
  const recoveredDraft =
    entryRequested &&
    write &&
    offer &&
    workId &&
    work.tabs().some((tab) => tab.key === `offer:edit:${workId}` && tab.dirty);
  const draftOpen = Boolean(canEditRevision || recoveredDraft);
  const contextPath = draftOpen
    ? `${base}/context?includeDirectory=false`
    : null;
  const context = useResource<OfferContext>(contextPath);
  const result = useRef<string>(null);
  const lastRevision = useRef(revision);
  useEffect(() => {
    if (lastRevision.current === revision) return;
    lastRevision.current = revision;
    detail.refresh();
  }, [revision, detail.refresh]);

  const L: Localize = (de, en) => (locale === "de" ? de : en);
  function withPageHeader(content: React.ReactNode) {
    return (
      <>
        {pageHeader}
        {workTabs}
        {content}
      </>
    );
  }
  if (detail.error && detail.errorPath === path)
    return withPageHeader(
      <ResourceError error={detail.error} retry={detail.refresh} />,
    );
  if (id && !offer)
    return withPageHeader(
      <Loading label={L("Angebot wird geladen …", "Loading offer…")} />,
    );

  function refresh() {
    detail.refresh();
    changed?.();
  }

  if (draftOpen && workId) {
    const source = offer ?? undefined;
    const fullEditorHref = offerRecordHref(hrefOf("sales-record"), {
      mode: !source ? "create" : source.status === "draft" ? "open" : "edit",
      id: source?.id,
      ...(source ? {} : { workId }),
      resume,
    });
    const quickEditorHref =
      source && offerQuickHref(hrefOf("sales-offers"), source.id, true);
    const editionLink =
      presentation === "quick" ? fullEditorHref : quickEditorHref;
    if (context.error && context.errorPath === contextPath)
      return withPageHeader(
        <ResourceError error={context.error} retry={context.refresh} />,
      );
    if (!context.data || context.path !== contextPath)
      return withPageHeader(
        <Loading
          label={L("Angebotseditor wird geladen …", "Loading offer editor…")}
        />,
      );
    const editorLink = editionLink && (
      <Button asChild size="sm" variant="outline">
        <AppLink
          href={editionLink}
          onNavigate={presentation === "quick" ? beforeOpenFull : undefined}
        >
          {presentation === "quick"
            ? L("Vollständigen Editor öffnen", "Open full editor")
            : L("Schnelleditor öffnen", "Open quick editor")}
        </AppLink>
      </Button>
    );
    const reviewLabel = L("Angebot prüfen", "Review offer");
    const closeWork = () => work.close(`offer:edit:${workId}`);
    const reviewLink =
      source?.status === "draft" &&
      (presentation === "quick" && onCancel ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            closeWork();
            onCancel();
          }}
        >
          {reviewLabel}
        </Button>
      ) : (
        <Button asChild size="sm" variant="outline">
          <AppLink
            href={offerRecordHref(hrefOf("sales-record"), {
              id: source.id,
              resume,
            })}
            onNavigate={closeWork}
          >
            {reviewLabel}
          </AppLink>
        </Button>
      ));
    return (
      <>
        {workTabs}
        <div className="work-stack min-w-0" data-testid="sales-offer-editor">
          <OfferEditor
            key={workId}
            base={base}
            contentLanguages={{
              defaultLanguage: project.language,
              languages: project.contentLanguages ?? [project.language],
            }}
            context={context.data}
            offer={source}
            workId={workId}
            workHref={fullEditorHref}
            readOnly={!canEditRevision}
            managed={{
              presentation,
              preserveDraftOnHref: editionLink || undefined,
              openRecord: editorLink,
              reviewRecord: reviewLink,
              back,
            }}
            save={async (body) => {
              const saved = await post<{ id: string }>(`${base}/offers`, body);
              result.current = saved.id;
            }}
            onComplete={(close = false) => {
              if (result.current) onSaved?.(result.current, close);
              else onCancel?.();
            }}
            onCancel={onCancel}
          />
        </div>
      </>
    );
  }
  if (!offer)
    return withPageHeader(
      <Alert>
        {L(
          "Dieses Angebot ist für dich nicht verfügbar.",
          "This offer is unavailable to you.",
        )}
      </Alert>,
    );
  return withPageHeader(
    <OfferReadView
      key={offer.id}
      offer={offer}
      base={base}
      presentation={presentation}
      changed={refresh}
      onEdit={onEdit}
      onHistorical={onHistorical}
      beforeOpenFull={beforeOpenFull}
    />,
  );
}

export function SalesOfferDetailRoute({
  id,
  workId,
  editing,
  openDraft,
  resume,
  customerSalesReturn,
  allowed,
}: {
  id?: string;
  workId?: string;
  editing?: boolean;
  openDraft?: boolean;
  resume?: boolean;
  customerSalesReturn?: string;
  allowed: boolean;
}) {
  const { locale, identity, project } = useWorkspace();
  const { hrefOf } = useShell();
  const router = useRouter();
  const [generatedWork] = useState(() => crypto.randomUUID());
  const editorId = id ?? workId ?? generatedWork;
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const offersHref = hrefOf("sales-offers");
  const back = resume
    ? id
      ? offerQuickHref(offersHref, id)
      : `${offersHref}?${resumeOffers}=1`
    : offersHref;
  const record = (id: string) =>
    offerRecordHref(hrefOf("sales-record"), { id, resume });
  function exitAfterSave(saved: string, close: boolean) {
    if (close) {
      router.replace(
        resume ? offerQuickHref(offersHref, saved) : record(saved),
      );
      return;
    }
    router.replace(
      offerRecordHref(hrefOf("sales-record"), {
        id: saved,
        mode: "open",
        resume,
      }),
    );
  }
  const backLinks = (
    <>
      <BackToCustomerSales href={customerSalesReturn} locale={locale} />
      <Button asChild size="sm" variant="outline">
        <AppLink href={back}>
          {L("Zurück zu Angeboten", "Back to offers")}
        </AppLink>
      </Button>
    </>
  );
  const pageHeader = (
    <PageHead
      title={id ? L("Angebot", "Offer") : L("Neues Angebot", "New offer")}
      description=""
    >
      {backLinks}
    </PageHead>
  );
  const workTabs = (
    <SalesWorkTabs
      compact={Boolean(editing || openDraft)}
      activeKey={
        editing || openDraft
          ? `offer:${id ? "edit" : "new"}:${editorId}`
          : undefined
      }
      fallbackHref={back}
    />
  );
  return (
    <div className={`support-page ${draftStyles.salesDocumentPage}`}>
      {allowed ? (
        <OfferDocument
          key={`${identity.user.id}:${project.workspaceId}:${project.id}:${editorId}`}
          id={id}
          workId={editorId}
          presentation="detail"
          editing={editing}
          openDraft={openDraft}
          resume={resume}
          onSaved={exitAfterSave}
          onCancel={() => router.replace(id && !resume ? record(id) : back)}
          pageHeader={pageHeader}
          workTabs={workTabs}
          back={backLinks}
        />
      ) : (
        <>
          {pageHeader}
          <Alert>
            {L(
              "Dieses Angebot ist für dich nicht verfügbar.",
              "This offer is unavailable to you.",
            )}
          </Alert>
        </>
      )}
    </div>
  );
}
