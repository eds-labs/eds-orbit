"use client";

import type { SalesTaxContext } from "../../../../../packages/schemas/src/sales-tax";
import { FreightFields, FreightReadout } from "./freight-fields";
import { freightTerms, freightValues, type FreightValues } from "./freight-values";
import { salesCurrencies } from "../../../../../packages/schemas/src/sales-line";
import type { SalesFreightReview } from "../../../../../packages/schemas/src/sales-shipping-agreement";
import { DocumentTaxFields, previewTaxPosition, taxDocumentMessage } from "./document-tax-fields";
import { parsePositionBasisPoints } from "./sales-position-values";
import { Ellipsis } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { DateField } from "@/components/ui/date-field";
import { useWorkspace } from "@/components/workspace-context";
import { useShell } from "@/platform/shell/shell-context";
import {
  ErpStudioLayoutTools,
  useErpStudioLayout,
} from "@/platform/studio/erp-layout";
import { StudioLayoutRuntime } from "@/platform/studio/layout-runtime";
import { StudioProfilePicker } from "@/platform/studio/profile-runtime";
import { useRecordTransition } from "@/platform/ui/record-transition";
import { FormActions } from "@/platform/ui/layout-patterns";
import { RecordWorkspace } from "@/platform/ui/record-workspace";
import { walkStudioNodes } from "../../../../../packages/studio/src/layout";
import {
  Alert,
  Badge,
  Button,
  Input,
  Loading,
  Select,
} from "@/components/ui/primitives";
import { ApiError, post, useResource } from "@/lib/api";
import type { CustomerOfferDefaults } from "../../../../../packages/schemas/src/sales-customer-conditions";
import { PaymentConditionChoice } from "./payment-condition-choice";
import { DocumentHeader } from "./document-header";
import { ActionForm, formText as t } from "@/platform/ui/action-form";
import { languageName } from "@/platform/project-settings/catalog";
import type { Localize, SuggestedSelection } from "./offer-suggestions";
import { OfferPosition } from "./offer-line-editor";
import { useFinanceAccess } from "./access";
import { DraftPriceControl, orderPriceSourceLabel } from "./order-draft-price-control";
import {
  applyOfferPrice,
  offerPriceKey,
  offerPriceSelection,
  recordedOfferPrice,
  reviewOfferPrice,
} from "./offer-price";
import { SalesPositionEditor } from "./sales-position-editor";
import {
  handleSalesDraftSaveShortcut,
  salesDraftSaveKeys,
  useSalesDraftIntake,
} from "./sales-draft-interactions";
import styles from "./offer-editor.module.css";
import {
  SalesPositionQuantityError,
  SalesPositionTotals,
  salesUnitError,
  useSalesPositionQuote,
} from "./sales-position-totals";
import {
  canUseSalesOfferDraftStudioLayout,
  salesOfferDetailStudioView,
  salesOfferDraftStandardLayout,
  salesOfferLineEditorId,
  salesOfferQuickDraftStandardLayout,
  salesOfferQuickStudioView,
  salesOfferStudioFieldIds,
  salesOfferTotalsId,
} from "../../../../../packages/studio/src/sales-offer-editor";
import {
  DestinationFields,
  destinationFromForm,
  type DestinationDraft,
} from "./operation-fields";
import {
  defaultSalesDocumentAddress,
  formattedSalesDocumentAddress,
  type SalesDocumentAddressChoices,
} from "../../../../../packages/schemas/src/sales-document-addresses";
import type { SalesRecord } from "../../../../../packages/schemas/src/sales-record";
import { salesLineTotalsInput } from "../../../../../packages/schemas/src/sales-line";
import {
  deliveryFields,
  DeliverySelectionField,
  ShippingMethodChoice,
  deliverySelectionFromForm,
  type DeliveryFieldDraft,
} from "./delivery-details";
import { DocumentAddressPicker } from "./document-address-fields";
import {
  SalesCustomerPicker,
  useSalesCustomerLookup,
  type SalesCustomerChoice,
} from "./sales-customer-picker";
import { useSalesWork, useWorkDraft } from "./work-tabs";
import {
  createOfferArticleLine,
  isNewOfferPlaceholder,
  manual,
  MAX_OFFER_LINES,
  operationKey,
  offerPositionTerms,
  positionQuoteReference,
  restoreLine,
  snapshotLine,
  type DraftLine,
  type Offer,
  type OfferCatalog,
  type OfferContext,
} from "./offer-draft";

export type {
  LineText,
  Offer,
  OfferCatalog,
  OfferContext,
} from "./offer-draft";

type OfferEditorProps = {
  base: string;
  contentLanguages: OfferCatalog["contentLanguages"];
  context: OfferContext | null;
  offer?: Offer;
  initialCustomerId?: string;
  workId: string;
  workHref: string;
  readOnly?: boolean;
  onCancel?: () => void;
  managed?: {
    presentation: "quick" | "detail";
    legacySurface?: boolean;
    preserveDraftOnHref?: string;
    openRecord?: React.ReactNode;
    reviewRecord?: React.ReactNode;
    back?: React.ReactNode;
  };
  onComplete: (close?: boolean) => void;
  save: (body: unknown) => Promise<void>;
};

export function OfferEditor(props: OfferEditorProps) {
  const work = useSalesWork();
  const workKey = `offer:${props.offer ? "edit" : "new"}:${props.workId}`;
  const [reset, setReset] = useState(0);
  return (
    <OfferEditorForm
      {...props}
      workKey={workKey}
      key={`${workKey}:${reset}`}
      discard={() => {
        work.reset(workKey);
        setReset((version) => version + 1);
      }}
    />
  );
}

function OfferEditorForm({
  base,
  contentLanguages,
  context,
  offer,
  initialCustomerId,
  workId,
  workKey,
  workHref,
  readOnly,
  managed,
  onCancel,
  onComplete,
  save,
  discard,
}: OfferEditorProps & { workKey: string; discard: () => void }) {
  const { locale, project } = useWorkspace();
  const { owner: canOverridePrice } = useFinanceAccess();
  const work = useSalesWork();
  const { features } = useShell();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const owner = useRef<HTMLDivElement>(null);
  const freightId = useId();
  const customerControl = useRef<HTMLInputElement>(null);
  const deliveryDisclosure = useRef<HTMLDetailsElement>(null);
  const commercialPopover = useRef<HTMLDivElement>(null);
  const registered = useRef(false);
  const continueAfterSave = useRef<{
    resolve: (saved: boolean) => void;
    purpose?: "in-place";
  } | null>(null);
  const [customerMissing, setCustomerMissing] = useState(false);
  const [dirty, setDirty] = useWorkDraft(workKey, "dirty", false);
  const [saving, setSaving] = useWorkDraft(workKey, "saving", false);
  const [conflicted, setConflicted] = useWorkDraft(
    workKey,
    "superseded",
    false,
  );
  useWorkDraft<Offer | null>(workKey, "sourceOffer", offer ?? null);
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const stale = readOnly || conflicted;
  const staleReason = stale
    ? L(
        "Diese Angebotsfassung kann nicht mehr gespeichert werden. Deine Eingaben stehen weiterhin zur Ansicht bereit.",
        "This offer revision can no longer be saved. You can still review your changes.",
      )
    : undefined;
  const defaultLanguage =
    offer?.snapshot.contentLanguage ?? contentLanguages?.defaultLanguage ?? "";
  const [language, setLanguage] = useWorkDraft(
    workKey,
    "language",
    defaultLanguage,
  );
  const [lines, setLineDrafts] = useWorkDraft<DraftLine[]>(
    workKey,
    "lines",
    () =>
      offer
        ? offer.snapshot.lines.map((line, index) => {
            const restored = restoreLine(line, index, defaultLanguage);
            return {
              ...restored,
              recordedPrice: recordedOfferPrice(
                {
                  companyId: offer.companyId,
                  currency: offer.snapshot.currency,
                },
                restored,
                offer.appliedPrices?.find(({ id }) => id === restored.id),
              ),
            };
          })
        : [
            {
              ...manual("line-0"),
              quantity: "1",
              unitNet: "100.00",
              priceSource: "manual",
            },
          ],
  );
  const [replacement, setReplacement] = useWorkDraft<{
    lineKey: string;
    line: DraftLine;
  } | null>(workKey, "replacement", null);
  function setLines(update: (current: DraftLine[]) => DraftLine[]) {
    setDirty(true);
    setLineDrafts(update);
  }

  const freightChanges = features?.salesFreightChanges === true;
  const workTitle = offer?.externalKey ?? L("Neues Angebot", "New offer");
  const isDirty = dirty || Boolean(replacement);
  const modern = Boolean(managed && !managed.legacySurface);
  const cleanDraft = modern && offer?.status === "draft" && !isDirty;
  useEffect(() => {
    if (registered.current && !work.tabs().some((tab) => tab.key === workKey))
      return;
    registered.current = true;
    work.remember({
      key: workKey,
      href: workHref,
      title: workTitle,
      dirty: isDirty,
      saving,
    });
  }, [work, workKey, workHref, workTitle, isDirty, saving]);

  const saveForNavigation = useCallback(
    async (purpose?: "in-place") => {
      if (stale || saving || continueAfterSave.current) return false;
      const form = owner.current?.querySelector("form");
      if (!form || !form.reportValidity()) return false;
      return new Promise<boolean>((resolve) => {
        continueAfterSave.current = { resolve, purpose };
        form.requestSubmit();
      });
    },
    [stale, saving],
  );
  useEffect(() => {
    if (!stale) return work.attachSave(workKey, saveForNavigation);
  }, [work, workKey, stale, saveForNavigation]);

  const transition = useRecordTransition({
    dirty: isDirty,
    saving,
    saveBlockReason: staleReason,
    save: saveForNavigation,
    discard: stale ? () => work.reset(workKey) : discard,
    locale,
    preserveDraftOnHref: managed?.preserveDraftOnHref,
  });
  const quick = managed?.presentation === "quick";
  const contextId = useId();
  const validThroughHintId = useId();
  const studioView = quick
    ? salesOfferQuickStudioView
    : salesOfferDetailStudioView;
  const draftLayout = quick
    ? salesOfferQuickDraftStandardLayout
    : salesOfferDraftStandardLayout;
  const studio = useErpStudioLayout(
    project.id,
    features?.studioSalesWorkspaces === true,
    studioView,
    locale,
    draftLayout,
  );
  const standardLayout = useMemo(
    () => draftLayout(locale),
    [draftLayout, locale],
  );
  const activeLayout =
    studio.layout && canUseSalesOfferDraftStudioLayout(studio.layout)
      ? studio.layout
      : standardLayout;
  const layoutKey =
    studio.active?.source === "published" && activeLayout !== standardLayout
      ? JSON.stringify(activeLayout)
      : "standard";
  const fullEditor = modern && !quick;
  const integrated =
    fullEditor &&
    ![...walkStudioNodes(activeLayout.nodes)].some(
      ({ node }) => node.kind === "navItem",
    );
  const integratedStandard = integrated && layoutKey === "standard";
  const commercialPopoverId = `${contextId}-commercial`;
  const detailsId = integrated ? `${contextId}-details` : undefined;
  const linesId = integrated ? `${contextId}-lines` : undefined;

  const start = offer?.snapshot;
  const [taxReady, setTaxReady] = useState(false);
  const [taxContext, setTaxContext] = useWorkDraft<SalesTaxContext | null>(
    workKey, "taxContext", start?.taxContext ?? null,
  );
  const [validThrough, setValidThrough] = useWorkDraft(
    workKey,
    "validThrough",
    offer?.validThrough?.slice(0, 10) ?? "",
  );

  const [pickedCustomer, setPickedCustomer] = useWorkDraft<
    SalesCustomerChoice | null | undefined
  >(workKey, "customerSelection", undefined);
  const initialCustomer = useSalesCustomerLookup(
    !offer && pickedCustomer === undefined ? base : null,
    initialCustomerId,
  );
  const chosen =
    pickedCustomer === undefined ? initialCustomer.customer : pickedCustomer;
  const reference: { companyId: string } | { customerId: string } | undefined =
    offer
      ? { companyId: offer.companyId }
      : chosen?.customerId
        ? { customerId: chosen.customerId }
        : chosen?.companyId
          ? { companyId: chosen.companyId }
          : undefined;
  const referenceQuery = reference
    ? new URLSearchParams(reference).toString()
    : "";
  const addressScope = offer?.id ?? referenceQuery;
  const [recipientEdits, editRecipients] = useWorkDraft<
    Record<string, Partial<Record<"name" | "address" | "country", string>>>
  >(workKey, "recipients", {});
  const recipientFields = recipientEdits[addressScope];
  function editRecipient(field: "name" | "address" | "country", value: string) {
    editRecipients((current) => ({
      ...current,
      [addressScope]: { ...current[addressScope], [field]: value },
    }));
  }
  const [deliveryEdits, editDelivery] = useWorkDraft<
    Record<
      string,
      Partial<Record<(typeof deliveryFields)[number][0], DeliveryFieldDraft>>
    >
  >(workKey, "delivery", {});
  const [destination, setDestination] = useWorkDraft<DestinationDraft>(
    workKey,
    "destination",
    {
      kind: start?.destination?.kind ?? "",
      country: start?.destination?.country ?? "",
    },
  );
  const defaultsPath =
    !offer && reference
      ? `/projects/${project.id}/sales/offer-defaults?${referenceQuery}`
      : null;
  const defaults = useResource<CustomerOfferDefaults>(defaultsPath);
  const currentDefaults =
    defaults.path === defaultsPath && !defaults.error ? defaults.data : null;
  const previousRecordPath =
    offer && offer.deliveryDetails === undefined
      ? `${base}/records/offer/${offer.id}`
      : null;
  const previousRecord = useResource<SalesRecord>(previousRecordPath);
  const inheritedDeliveryDetails = offer
    ? (offer.deliveryDetails ??
      (previousRecord.path === previousRecordPath && !previousRecord.error
        ? previousRecord.data?.deliveryDetails
        : undefined))
    : currentDefaults?.deliveryDefaults;
  const [pickedShippingMethod, setPickedShippingMethod] =
    useWorkDraft<string | null | undefined>(workKey, "shippingMethod", undefined);
  const shippingMethodId = pickedShippingMethod === undefined
    ? inheritedDeliveryDetails?.shippingMethod?.id
    : pickedShippingMethod;
  const [pickedFreight, setPickedFreight] = useWorkDraft<FreightValues | undefined>(workKey, "freight", undefined);
  const [freightPreview, setFreightPreview] = useState<SalesFreightReview>();
  const storedCurrency = salesCurrencies.safeParse(offer?.snapshot.currency).data;
  const storedFreight = storedCurrency && (offer?.snapshot.shippingAgreement || offer?.snapshot.amounts?.shipping)
    ? { currency: storedCurrency,
        amounts: offer.snapshot.amounts?.shipping ?? null,
        agreement: offer.snapshot.shippingAgreement ?? null }
    : undefined;
  const visibleFreight = freightPreview ?? storedFreight;

  const addressPath = reference
    ? `${base}/offer-addresses?${referenceQuery}`
    : null;
  const addresses = useResource<SalesDocumentAddressChoices>(addressPath);
  const addressError =
    addresses.errorPath === addressPath ? addresses.error : null;
  const directory =
    addresses.path === addressPath && !addressError ? addresses.data : null;
  const addressLoading = addressPath !== null && !directory && !addressError;
  const [addressChoices, setAddressChoices] = useWorkDraft<{
    referenceQuery: string;
    billing?: string;
    shipping?: string;
  } | null>(workKey, "addressChoices", null);
  const pickedAddresses =
    addressChoices?.referenceQuery === referenceQuery
      ? addressChoices
      : undefined;
  const billingAddress =
    pickedAddresses?.billing ??
    (start
      ? "previous"
      : defaultSalesDocumentAddress(directory?.items ?? [], "billing")
        ? "default"
        : "manual");
  const shippingAddress =
    pickedAddresses?.shipping ??
    (start?.documentAddresses?.shipping
      ? "previous"
      : !start &&
          defaultSalesDocumentAddress(directory?.items ?? [], "shipping")
        ? "default"
        : "manual");
  const selectAddress = (purpose: "billing" | "shipping", selection: string) =>
    setAddressChoices({
      referenceQuery,
      ...pickedAddresses,
      [purpose]: selection,
    });
  const [businessTypeOverride, setBusinessTypeOverride] = useWorkDraft(
    workKey,
    "businessType",
    "",
  );
  const inheritedBusinessType =
    start?.businessType ?? currentDefaults?.defaultBusinessType;
  const customerArchived = currentDefaults?.customerArchived === true;
  const [currencyOverride, setCurrencyOverride] = useWorkDraft(
    workKey,
    "currency",
    "",
  );
  const inheritedCurrency =
    start?.currency ?? currentDefaults?.defaultCurrency ?? "EUR";
  const currency = currencyOverride || inheritedCurrency;
  const priceHeader = reference ? { ...reference, currency } : undefined;
  const [paymentMode, setPaymentMode] = useWorkDraft<
    "default" | "custom" | "none"
  >(workKey, "paymentMode", "default");
  const [methodId, setMethodId] = useWorkDraft(
    workKey,
    "paymentMethod",
    start?.paymentConditions?.method?.id ?? "",
  );
  const [termId, setTermId] = useWorkDraft(
    workKey,
    "paymentTerm",
    start?.paymentConditions?.term?.id ?? "",
  );
  const ctx = {
    base,
    language,
    currency,
    decimals: context?.settings.currencyDecimals[currency],
    locale,
    L,
    articleSearch: !stale,
    categories:
      context?.categories.filter(({ kind }) => kind === "income") ?? [],
  };
  const currencies = Array.from(
    new Set([...(context?.settings.currencies ?? ["EUR", "USD"]), currency]),
  );
  const select = (selection: SuggestedSelection, key: string) => ({
    ...manual(key),
    source: selection.source,
    location: selection.location,
    suggestion: selection,
  });
  const monetaryLines = lines.map((line) => {
    const terms = offerPositionTerms(line, ctx.decimals);
    return (
      terms && {
        ...terms,
        ...positionQuoteReference({
          ...line,
          unit: line.unit || line.suggestion?.unit,
        }),
      }
    );
  });
  const monetaryInput =
    salesLineTotalsInput.safeParse({
      currency,
      offerId: offer?.id,
      lines: monetaryLines,
    }).data ?? null;
  const calculation = useSalesPositionQuote(base, monetaryInput);

  const intake = useSalesDraftIntake({
    base: ctx.articleSearch ? base : null,
    rows: lines,
    limit: MAX_OFFER_LINES,
    initialPlaceholder:
      !offer &&
      lines.length === 1 &&
      Boolean(lines[0] && isNewOfferPlaceholder(lines[0])),
    disabled: saving || Boolean(stale),
    createLine: createOfferArticleLine,
    changeLines: (updated) => setLines(() => updated),
    quote: calculation.quote,
    L,
  });

  function leaveEditor() {
    transition.run(() => {
      work.close(workKey);
      if (onCancel) onCancel();
      else onComplete(true);
    });
  }

  const manualDestination = !addressLoading && shippingAddress === "manual" && (
    <DestinationFields L={L} value={destination} onChange={setDestination} />
  );

  const deliveryOptions = (
    <fieldset
      key={offer?.id ?? referenceQuery}
      className={styles.deliveryFields}
    >
      <legend className="sr-only">
        {L("Lieferdetails", "Delivery details")}
      </legend>
      {deliveryFields.map(([name, de, en]) => (
        <DeliverySelectionField
          key={name}
          name={name}
          label={L(de, en)}
          inherited={inheritedDeliveryDetails?.[name]}
          previous={Boolean(offer)}
          value={
            deliveryEdits[addressScope]?.[name] ?? {
              mode: "inherit",
              text: "",
            }
          }
          onChange={(value) =>
            editDelivery((current) => ({
              ...current,
              [addressScope]: { ...current[addressScope], [name]: value },
            }))
          }
          L={L}
        />
      ))}
      <ShippingMethodChoice
        projectId={project.id}
        method={inheritedDeliveryDetails?.shippingMethod}
        value={shippingMethodId ?? ""}
        onChange={(id) => {
          setPickedShippingMethod(id || null);
          setFreightPreview(undefined);
        }}
        disabled={saving || Boolean(stale)}
        L={L}
      />
      {shippingMethodId && <>
        {freightChanges && <>
        <FreightFields id={freightId} value={pickedFreight ?? freightValues(offer?.snapshot.freightTerms)}
          currency={currency} disabled={saving || Boolean(stale)} override={canOverridePrice}
          change={(value) => { setPickedFreight(value); setFreightPreview(undefined); setDirty(true); }} L={L} />
        <Button type="submit" value="freight-preview" size="sm" variant="outline"
          disabled={saving || Boolean(stale) || !taxReady}>
          {L("Versandkosten neu berechnen", "Recalculate shipping charges")}
        </Button>
        </>}
        {visibleFreight && <div aria-live="polite" className="work-stack">
          <strong>{freightPreview ? L("Berechnete Versandkosten", "Calculated shipping charges")
            : L("Gespeicherte Versandkosten", "Saved shipping charges")}</strong>
          <FreightReadout freight={visibleFreight} L={L} />
        </div>}
      </>}
      {modern && manualDestination}
    </fieldset>
  );

  const layoutTools = studio.active && (
    <div className={styles.layoutTools}>
      <ErpStudioLayoutTools
        projectId={project.id}
        locale={locale}
        viewKey={studioView.key}
        returnTo={search ? `${pathname}?${search}` : pathname}
        active={studio.active}
      />
      {!quick && <StudioProfilePicker projectId={project.id} locale={locale} />}
    </div>
  );
  const customerField = !offer && (
    <SalesCustomerPicker
      base={base}
      id="sales-offer-customer"
      inputRef={customerControl}
      label={L("Kunde", "Customer")}
      selected={chosen ?? undefined}
      includeCompanies
      disabled={saving}
      invalid={customerMissing && !chosen}
      onSelect={(customer) => {
        setCustomerMissing(false);
        setPickedCustomer(customer);
        setDirty(true);
      }}
      L={L}
    />
  );
  const customerWarning = customerArchived && (
    <Alert kind="warning">
      {L(
        "Dieses Kundenprofil ist archiviert. Wähle einen aktiven Kunden.",
        "This customer profile is archived. Choose an active customer.",
      )}
    </Alert>
  );
  const businessField = (
    <label>
      {L("Geschäftstyp", "Business type")}
      <Select
        density="compact"
        value={businessTypeOverride}
        onChange={(event) => setBusinessTypeOverride(event.currentTarget.value)}
      >
        <option value="">
          {inheritedBusinessType ?? "B2B"}
          {" · "}
          {offer
            ? L("Vorherige Fassung", "Previous revision")
            : inheritedBusinessType
              ? L("Kundenvorgabe", "Customer default")
              : L("Standard", "Default")}
        </option>
        <option value="B2B">B2B</option>
        <option value="B2C">B2C</option>
      </Select>
    </label>
  );
  const currencyField = (
    <label>
      {L("Währung", "Currency")}
      <Select
        density="compact"
        value={currencyOverride}
        onChange={(event) => setCurrencyOverride(event.currentTarget.value)}
      >
        <option value="">
          {inheritedCurrency}
          {" · "}
          {offer
            ? L("Vorherige Fassung", "Previous revision")
            : currentDefaults?.defaultCurrency
              ? L("Kundenvorgabe", "Customer default")
              : L("Standard", "Default")}
        </option>
        {currencies.map((value) => (
          <option key={value} value={value}>
            {value}
          </option>
        ))}
      </Select>
    </label>
  );
  const paymentModeField = (
    <label>
      {L("Zahlungskonditionen", "Payment conditions")}
      <Select
        density="compact"
        value={paymentMode}
        onChange={(event) => {
          const next = event.currentTarget.value;
          if (next === "default" || next === "custom" || next === "none")
            setPaymentMode(next);
        }}
      >
        <option value="default">
          {offer
            ? L("Vorherige Fassung", "Previous revision")
            : L("Kundenvorgabe", "Customer default")}
        </option>
        <option value="custom">
          {L("Für diesen Beleg auswählen", "Choose for this document")}
        </option>
        <option value="none">{L("Keine", "None")}</option>
      </Select>
    </label>
  );
  const deliveryDisclosureField = modern ? (
    <details
      key={offer?.id ?? referenceQuery}
      className={styles.deliveryDisclosure}
      ref={deliveryDisclosure}
      onInvalidCapture={(event) => {
        event.currentTarget.open = true;
      }}
    >
      <summary>{L("Lieferdetails", "Delivery details")}</summary>
      {deliveryOptions}
    </details>
  ) : (
    deliveryOptions
  );
  const languageField = contentLanguages && (
    <label>
      {L("Belegsprache", "Document language")}
      <Select
        density="compact"
        value={language}
        onChange={(event) => setLanguage(event.currentTarget.value)}
      >
        {contentLanguages.languages.map((value) => (
          <option key={value} value={value}>
            {languageName(value, locale)}
          </option>
        ))}
      </Select>
    </label>
  );
  const previousBilling = start?.documentAddresses?.billing;
  const previousShipping = start?.documentAddresses?.shipping;
  const hasShippingChoice = Boolean(
    previousShipping ||
    directory?.items.some(({ kind }) => kind === "shipping"),
  );
  const addressInputs = (
    <>
      <DocumentAddressPicker
        purpose="billing"
        directory={directory}
        previous={Boolean(start)}
        previousSummary={
          integratedStandard
            ? previousBilling
              ? formattedSalesDocumentAddress(previousBilling)
              : start?.recipient.address
            : undefined
        }
        selection={billingAddress}
        onChange={(selection) => selectAddress("billing", selection)}
        L={L}
      />
      {billingAddress === "manual" && (
        <>
          <label>
            {L("Empfängername", "Recipient name")}
            <Input
              name="name"
              value={
                recipientFields?.name ??
                start?.recipient.name ??
                chosen?.name ??
                ""
              }
              onChange={(event) =>
                editRecipient("name", event.currentTarget.value)
              }
              required
            />
          </label>
          <label>
            {L("Rechnungsanschrift", "Billing address")}
            <Input
              name="address"
              value={recipientFields?.address ?? start?.recipient.address ?? ""}
              onChange={(event) =>
                editRecipient("address", event.currentTarget.value)
              }
              required
            />
          </label>
          <label>
            {L("Ländercode", "Country code")}
            <Input
              name="country"
              value={recipientFields?.country ?? start?.recipient.country ?? ""}
              onChange={(event) =>
                editRecipient("country", event.currentTarget.value)
              }
              required
            />
          </label>
        </>
      )}
      <DocumentAddressPicker
        purpose="shipping"
        directory={directory}
        previous={Boolean(previousShipping)}
        previousSummary={
          integratedStandard && previousShipping
            ? formattedSalesDocumentAddress(previousShipping)
            : undefined
        }
        selection={shippingAddress}
        onChange={(selection) => {
          selectAddress("shipping", selection);
          if (selection !== "manual") return;
          if (integratedStandard) {
            const panel = commercialPopover.current;
            if (panel && !panel.matches(":popover-open")) panel.showPopover();
          } else if (deliveryDisclosure.current)
            deliveryDisclosure.current.open = true;
        }}
        L={L}
      />
      {integratedStandard && !hasShippingChoice && (
        <div className={styles.shippingSummary}>
          <span>{L("Lieferadresse", "Shipping address")}</span>
          <span>
            {L(
              "Keine Lieferadresse angegeben",
              "No shipping address specified",
            )}
          </span>
        </div>
      )}
    </>
  );
  const shippingCountry = shippingAddress === "manual"
    ? destination.country
    : shippingAddress === "previous"
      ? start?.documentAddresses?.shipping?.countryCode
      : shippingAddress === "default"
        ? defaultSalesDocumentAddress(directory?.items ?? [], "shipping")?.countryCode
        : directory?.items.find(({ id }) => id === shippingAddress)?.countryCode;
  const taxDestinationCountry = shippingCountry ??
    (billingAddress === "manual"
      ? recipientFields?.country ?? start?.recipient.country
      : billingAddress === "previous"
        ? start?.recipient.country
        : billingAddress === "default"
          ? defaultSalesDocumentAddress(directory?.items ?? [], "billing")?.countryCode
          : directory?.items.find(({ id }) => id === billingAddress)?.countryCode);
  const effectiveBusinessType = businessTypeOverride || inheritedBusinessType;
  const taxFields = (
    <DocumentTaxFields
      base={base}
      shippingMethodId={shippingMethodId}
      value={taxContext}
      reference={reference}
      destination={taxDestinationCountry ? {
        country: taxDestinationCountry.toUpperCase(),
        kind: destination.kind || undefined,
      } : undefined}
      businessType={effectiveBusinessType === "B2B" || effectiveBusinessType === "B2C"
        ? effectiveBusinessType : undefined}
      lines={lines.map((line) => previewTaxPosition({
        ...line, taxBasisPoints: parsePositionBasisPoints(line.tax),
      }))}
      disabled={stale}
      L={L}
      onReadiness={setTaxReady}
      onChange={(next) => {
        if (JSON.stringify(next) === JSON.stringify(taxContext)) return;
        setDirty(true);
        setTaxContext(next);
      }}
      onApply={(taxes) => {
        const byId = new Map(taxes.map((line) => [line.id, line]));
        setLines((current) => current.map((line) => {
          const tax = byId.get(line.id);
          return tax?.taxEvidence
            ? { ...line, ...(tax.taxEvidence.status !== "missing" && { tax: String(tax.taxBasisPoints / 100) }), taxEvidence: tax.taxEvidence }
            : line;
        }));
      }}
    />
  );
  const addressesFields = addressLoading ? (
    <Loading
      label={L(
        "Kundenadressen werden geladen …",
        "Loading customer addresses…",
      )}
    />
  ) : (
    <>
      {addressError && (
        <Alert kind="warning">
          {L(
            "Kundenadressen konnten nicht geladen werden.",
            "Customer addresses could not be loaded.",
          )}{" "}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={addresses.refresh}
          >
            {L("Erneut laden", "Reload addresses")}
          </Button>
        </Alert>
      )}
      {addressInputs}
      {!modern && manualDestination}
      {taxFields}
    </>
  );
  function validThroughField(label: string, helpText?: string) {
    return (
      <div
        data-studio-field={
          integratedStandard ? salesOfferStudioFieldIds.validThrough : undefined
        }
      >
        <DateField
          label={label}
          locale={locale}
          name="validThrough"
          value={validThrough}
          disabled={saving}
          aria-describedby={helpText ? validThroughHintId : undefined}
          onChange={(event) => {
            setValidThrough(event.currentTarget.value);
            setDirty(true);
          }}
        />
        {helpText && (
          <p id={validThroughHintId} className="field-hint">{helpText}</p>
        )}
      </div>
    );
  }

  const previousPayment = start?.paymentConditions;
  const effectiveMethodId =
    paymentMode === "default"
      ? ((offer
          ? start?.paymentConditions?.method?.id
          : currentDefaults?.defaultPaymentMethodId) ?? "")
      : paymentMode === "none"
        ? ""
        : methodId;
  const effectiveTermId =
    paymentMode === "default"
      ? ((offer
          ? start?.paymentConditions?.term?.id
          : currentDefaults?.defaultPaymentTermId) ?? "")
      : paymentMode === "none"
        ? ""
        : termId;

  function changeInlinePayment(kind: "method" | "term", id: string) {
    const nextMethod = kind === "method" ? id : effectiveMethodId;
    const nextTerm = kind === "term" ? id : effectiveTermId;
    setMethodId(nextMethod);
    setTermId(nextTerm);
    setPaymentMode(nextMethod || nextTerm ? "custom" : "none");
  }

  const heading = (
    <div className={styles.documentIdentity}>
      <h1 title={workTitle}>{workTitle}</h1>
      <Badge>
        {stale
          ? L("Schreibgeschützt", "Read only")
          : offer?.status && offer.status !== "draft"
            ? L("Neue Fassung", "New revision")
            : L("Entwurf", "Draft")}
      </Badge>
      {offer && (
        <span className={styles.documentMeta}>
          {L(`Fassung ${offer.revision}`, `Revision ${offer.revision}`)}
        </span>
      )}
      {(start?.recipient.name || chosen?.name) && (
        <span className={styles.documentMeta}>
          {start?.recipient.name || chosen?.name}
        </span>
      )}
    </div>
  );
  function saveActions(submit: React.ReactNode) {
    return (
      <>
        {submit}
        {modern && (
          <Button
            type={cleanDraft ? "button" : "submit"}
            value="close"
            variant="outline"
            disabled={saving || studio.loading || (!cleanDraft && !taxReady)}
            onClick={cleanDraft ? leaveEditor : undefined}
          >
            {L("Speichern & schließen", "Save & close")}
          </Button>
        )}
        {onCancel && (
          <Button
            type="button"
            variant="ghost"
            disabled={saving}
            onClick={leaveEditor}
          >
            {L("Abbrechen", "Cancel")}
          </Button>
        )}
      </>
    );
  }
  const discardChanges = (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={saving}
      onClick={discard}
    >
      {L("Änderungen verwerfen", "Discard changes")}
    </Button>
  );

  const form = (
    <ActionForm
      title={
        offer ? L("Angebotsentwurf bearbeiten", "Edit offer draft") : "offer"
      }
      submit={
        managed && !managed.legacySurface
          ? L("Entwurf speichern", "Save draft")
          : offer
            ? L("Neue Angebotsfassung speichern", "Save new offer revision")
            : L("Angebot speichern", "Save offer")
      }
      fields={[]}
      submitDisabled={cleanDraft || studio.loading || saving || !taxReady}
      submitKeyShortcuts={staleReason ? undefined : salesDraftSaveKeys}
      renderSubmit={
        staleReason
          ? undefined
          : (submit) =>
              fullEditor ? (
                <header className={styles.editorHeader}>
                  {heading}
                  <FormActions className={styles.editorActions}>
                    {saveActions(submit)}
                    {managed?.back}
                    {!isDirty && managed?.reviewRecord}
                    {(isDirty || layoutTools || managed?.openRecord) && (
                      <details data-disclosure-style="custom" className={styles.editorMenu}>
                        <summary
                          role="button"
                          aria-label={L("Weitere Aktionen", "More actions")}
                        >
                          <Ellipsis size={18} aria-hidden="true" />
                        </summary>
                        <div className={styles.editorMenuPanel}>
                          {isDirty && discardChanges}
                          {managed?.openRecord}
                          {layoutTools}
                        </div>
                      </details>
                    )}
                  </FormActions>
                </header>
              ) : (
                <>
                  {quick && (
                    <DocumentHeader
                      kind="offer"
                      quick
                      reference={workTitle}
                      customer={offer?.snapshot.recipient.name}
                      facts={[]}
                      badges={
                        offer &&
                        L(
                          `Fassung ${offer.revision}`,
                          `Revision ${offer.revision}`,
                        )
                      }
                      openRecord={managed?.openRecord}
                    />
                  )}
                  <div className={styles.draftActions}>
                    {saveActions(submit)}
                  </div>
                  {(isDirty || managed?.reviewRecord) && (
                    <div className={styles.secondaryActions}>
                      {isDirty ? discardChanges : managed?.reviewRecord}
                    </div>
                  )}
                </>
              )
      }
      onSubmit={async (form, _requestKey, _requestedAt, submitter) => {
        const reviewingFreight = submitter instanceof HTMLButtonElement && submitter.value === "freight-preview";
        if (cleanDraft && !reviewingFreight) return;
        const close =
          submitter instanceof HTMLButtonElement && submitter.value === "close";
        if (staleReason) throw new Error(staleReason);
        if (!taxReady) throw new Error(L("Für diesen Beleg konnte die Umsatzsteuer noch nicht ermittelt werden.",
          "VAT has not yet been determined for this document."));
        if (studio.loading) {
          continueAfterSave.current?.resolve(false);
          continueAfterSave.current = null;
          throw new Error(
            L("Positionen werden geladen …", "Loading line items…"),
          );
        }
        setSaving(true);
        work.remember({
          key: workKey,
          href: workHref,
          title: workTitle,
          dirty: isDirty,
          saving: true,
        });
        let committed = false;
        try {
          if (!reference) {
            setCustomerMissing(true);
            requestAnimationFrame(() => customerControl.current?.focus());
            throw new Error(L("Wähle einen Kunden.", "Choose a customer."));
          }
          if (customerArchived)
            throw new Error(
              L(
                "Das Kundenprofil ist archiviert.",
                "The customer profile is archived.",
              ),
            );
          if (replacement)
            throw new Error(
              L(
                "Bestätige oder verwirf zuerst die Ersetzung.",
                "Confirm or cancel the replacement first.",
              ),
            );
          if (paymentMode === "custom" && !methodId && !termId)
            throw new Error(
              L(
                "Wähle mindestens eine Zahlungskondition.",
                "Select at least one payment condition.",
              ),
            );
          if (
            defaultsPath !== null &&
            !currentDefaults &&
            (!businessTypeOverride || !currencyOverride)
          )
            throw new Error(
              L(
                "Warte auf die Kundenvorgaben oder wähle Geschäftstyp und Währung.",
                "Wait for the customer defaults or choose a business type and currency.",
              ),
            );
          if (addressLoading)
            throw new Error(
              L(
                "Warte auf die Kundenadressen.",
                "Wait for the customer addresses.",
              ),
            );
          const choose = (value: string) =>
            value === "manual"
              ? null
              : value === "previous"
                ? undefined
                : value;
          const useBilling = choose(billingAddress);
          const useShipping = choose(shippingAddress);
          const reviewedSelection =
            typeof useBilling === "string" || typeof useShipping === "string";
          if (reviewedSelection && !directory)
            throw new Error(
              L(
                "Lade die Kundenadressen erneut.",
                "Reload the customer addresses.",
              ),
            );
          const addressSelection = {
            ...(reviewedSelection ? { version: directory?.version } : {}),
            ...(useBilling !== undefined ? { billing: useBilling } : {}),
            ...(useShipping !== undefined ? { shipping: useShipping } : {}),
          };
          const recipient =
            billingAddress === "manual"
              ? {
                  name: t(form, "name"),
                  address: t(form, "address"),
                  country: t(form, "country").toUpperCase(),
                }
              : undefined;
          const destination = destinationFromForm(form);
          const paymentConditions =
            paymentMode === "custom"
              ? {
                  methodId: methodId || undefined,
                  termId: termId || undefined,
                }
              : null;
          const deliverySelection = deliverySelectionFromForm(form);
          if (
            !offer &&
            defaultsPath !== null &&
            !currentDefaults &&
            (deliverySelection.deliveryTerms === undefined ||
              deliverySelection.dispatchInstructions === undefined)
          )
            throw new Error(
              L(
                "Warte auf die Kundenvorgaben oder wähle für beide Lieferfelder einen Eintrag.",
                "Wait for the customer defaults or choose a value for both delivery fields.",
              ),
            );
          if (!offer && currentDefaults) {
            deliverySelection.expectedProfileVersion =
              currentDefaults.deliveryDefaults?.version ?? null;
          }
          try {
            const requestedFreight = !shippingMethodId
              ? (offer?.snapshot.freightTerms ? null : undefined)
              : pickedFreight && freightTerms(pickedFreight, salesCurrencies.parse(currency));
            const body = {
              ...reference,
              ...(requestedFreight !== undefined && { freightTerms: requestedFreight }),
              ...(paymentMode === "default" ? {} : { paymentConditions }),
              ...(Object.keys(addressSelection).length
                ? { addressSelection }
                : {}),
              ...(Object.keys(deliverySelection).length
                ? { deliverySelection }
                : {}),
              ...(!businessTypeOverride && inheritedBusinessType
                ? { expectedDefaultBusinessType: inheritedBusinessType }
                : {}),
              ...(managed && {
                lifecycle: "draft",
                previousOfferId: offer?.id,
                validThrough: validThrough || null,
              }),
              externalKey: offer?.externalKey ?? workId,
              revision: offer ? offer.revision + 1 : 1,
              snapshot: {
                ...(businessTypeOverride || !inheritedBusinessType
                  ? { businessType: businessTypeOverride || "B2B" }
                  : {}),
                currency,
                taxContext,
                ...(destination ? { destination } : {}),
                ...(language ? { contentLanguage: language } : {}),
                ...(recipient ? { recipient } : {}),
                lines: lines.map((line) => {
                  const pricing = offerPriceSelection(priceHeader, line);
                  if (line.selectedPrice && !pricing)
                    throw new Error(
                      L(
                        "Die Preisgrundlage wurde geändert. Prüfe den Preis der betroffenen Position erneut.",
                        "Pricing inputs changed. Review the price for the affected line again.",
                      ),
                    );
                  return {
                    ...snapshotLine(form, line, ctx),
                    ...(pricing && { pricing }),
                  };
                }),
              },
            };
            if (reviewingFreight) {
              setFreightPreview(await post<SalesFreightReview>(base + "/offers/freight-preview", body));
              return;
            }
            await save(body);
          } catch (error) {
            const quantityError =
              error instanceof ApiError && (taxDocumentMessage(error.code, L) ?? salesUnitError(error.code, locale) ??
                (error.code === "ORDER_PRICE_OVERRIDE_FORBIDDEN" ? L("Die Frachtvereinbarung erfordert die Sales-Preisfreigabe.", "Agreeing a freight price requires Sales pricing approval.") : undefined));
            if (quantityError) throw new Error(quantityError);
            if (
              error instanceof ApiError &&
              error.code === "CUSTOMER_DELIVERY_DEFAULTS_CHANGED"
            ) {
              defaults.refresh();
              throw new Error(
                L(
                  "Die Liefervorgaben wurden aktualisiert. Prüfe sie und speichere das Angebot erneut.",
                  "The delivery defaults changed. Review them and save the offer again.",
                ),
              );
            }
            if (
              error instanceof ApiError &&
              ["ORDER_PRICE_QUOTE_REQUIRED", "ORDER_PRICE_VERSION_CONFLICT"].includes(
                error.code,
              )
            ) {
              throw new Error(
                L(
                  "Prüfe den aktuellen Preis der betroffenen Position und übernimm ihn erneut.",
                  "Review and apply the current price for the affected line again.",
                ),
              );
            }
            if (
              error instanceof ApiError &&
              error.code === "PRICE_DISCOUNT_INVALID"
            ) {
              throw new Error(
                L(
                  "Der rabattierte Nettostückpreis muss größer als null bleiben.",
                  "The discounted net unit price must remain positive.",
                ),
              );
            }
            if (
              offer &&
              error instanceof ApiError &&
              [
                "RETRY_CONFLICT",
                "OFFER_ALREADY_ACCEPTED",
                "OFFER_SUPERSEDED",
                "OFFER_REVISION_CONFLICT",
              ].includes(error.code)
            ) {
              setConflicted(true);
              if (managed)
                throw new Error(
                  error.code === "OFFER_ALREADY_ACCEPTED"
                    ? L(
                        "Diese Angebotsfassung wurde bereits angenommen.",
                        "This offer revision has already been accepted.",
                      )
                    : L(
                        "Diese Fassung wurde inzwischen ersetzt. Prüfe die aktuelle Fassung.",
                        "This revision has been replaced. Review the current revision.",
                      ),
                );
            }
            throw error;
          }
          committed = true;
        } finally {
          const continuation = continueAfterSave.current;
          continueAfterSave.current = null;
          if (committed) {
            work.close(workKey);
            if (
              !managed ||
              !continuation ||
              continuation.purpose === "in-place"
            )
              onComplete(modern ? close : undefined);
          } else {
            setSaving(false);
            work.remember({
              key: workKey,
              href: workHref,
              title: workTitle,
              dirty: isDirty,
              saving: false,
            });
          }
          continuation?.resolve(committed);
        }
      }}
    >
      <fieldset
        id={detailsId}
        className={
          integratedStandard ? styles.compactFields : styles.documentFields
        }
        disabled={saving}
      >
        {integratedStandard ? (
          <>
            <div className={styles.mainTerms}>
              {customerField && (
                <div className={styles.customerField}>{customerField}</div>
              )}
              <fieldset
                disabled={Boolean(
                  defaultsPath && !currentDefaults && !defaults.error,
                )}
                className={styles.paymentFields}
              >
                <PaymentConditionChoice
                  projectId={project.id}
                  kind="method"
                  label={L("Zahlungsart", "Payment method")}
                  value={effectiveMethodId}
                  savedName={
                    previousPayment?.method?.id === effectiveMethodId
                      ? previousPayment?.method?.name
                      : undefined
                  }
                  change={(id) => changeInlinePayment("method", id)}
                  L={L}
                />
                <PaymentConditionChoice
                  projectId={project.id}
                  kind="term"
                  label={L("Zahlungsziel", "Payment term")}
                  value={effectiveTermId}
                  savedName={
                    previousPayment?.term?.id === effectiveTermId
                      ? previousPayment?.term?.name
                      : undefined
                  }
                  change={(id) => changeInlinePayment("term", id)}
                  L={L}
                />
              </fieldset>
              {currencyField}
              {validThroughField(L("Gültig bis", "Valid through"))}
              <Button
                size="sm"
                type="button"
                variant="outline"
                popoverTarget={commercialPopoverId}
              >
                {L("Weitere Konditionen", "More conditions")}
              </Button>
            </div>
            {customerWarning}
            <div className={styles.addressFields}>{addressesFields}</div>
            <div
              ref={commercialPopover}
              popover="auto"
              role="region"
              aria-label={L("Weitere Konditionen", "More conditions")}
              id={commercialPopoverId}
              className={styles.commercialPopover}
              onInvalidCapture={(event) => {
                if (!event.currentTarget.matches(":popover-open"))
                  event.currentTarget.showPopover();
              }}
            >
              <div className={styles.popoverHeading}>
                <strong>{L("Weitere Konditionen", "More conditions")}</strong>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  popoverTarget={commercialPopoverId}
                  popoverTargetAction="hide"
                >
                  {L("Schließen", "Close")}
                </Button>
              </div>
              <div className={styles.extendedFields}>
                {businessField}
                {languageField}
                {paymentModeField}
                {deliveryOptions}
              </div>
            </div>
          </>
        ) : (
          <>
            {!fullEditor && layoutTools}
            {customerField}
            {customerWarning}
            {businessField}
            {currencyField}
            {paymentModeField}
            {paymentMode === "custom" && (
              <>
                <PaymentConditionChoice
                  projectId={project.id}
                  kind="method"
                  label={L("Zahlungsart", "Payment method")}
                  value={methodId}
                  change={setMethodId}
                  L={L}
                />
                <PaymentConditionChoice
                  projectId={project.id}
                  kind="term"
                  label={L("Zahlungsbedingung", "Payment term")}
                  value={termId}
                  change={setTermId}
                  L={L}
                />
              </>
            )}
            {deliveryDisclosureField}
            {languageField}
            {addressesFields}
          </>
        )}
      </fieldset>
      {studio.loading ? (
        <Loading
          label={L("Positionen werden geladen …", "Loading line items…")}
        />
      ) : (
        <StudioLayoutRuntime
          key={layoutKey}
          layout={activeLayout}
          view={studioView}
          mode={offer ? "edit" : "create"}
          locale={locale}
          canRead={(field) =>
            Boolean(
              managed && field.id === salesOfferStudioFieldIds.validThrough,
            )
          }
          canWrite={(field) =>
            Boolean(
              managed &&
              !stale &&
              field.id === salesOfferStudioFieldIds.validThrough,
            )
          }
          canReadComponent={(component) =>
            component.permission === "sales.write"
          }
          renderField={(node, field) =>
            !integratedStandard &&
            managed &&
            field.id === salesOfferStudioFieldIds.validThrough
              ? validThroughField(
                  node.label ?? field.label[locale],
                  node.helpText,
                )
              : null
          }
          renderComponent={(_node, component) => {
            if (component.id === salesOfferTotalsId)
              return integratedStandard ? null : (
                <SalesPositionTotals
                  calculation={calculation}
                  locale={locale}
                />
              );
            if (component.id !== salesOfferLineEditorId) return null;
            return (
              <div id={linesId} className="work-stack min-w-0">
                <SalesPositionQuantityError
                  code={calculation.current?.errorCode}
                  locale={locale}
                />
                <SalesPositionEditor
                  rows={lines}
                  rowId={(line) => line.id}
                  limit={MAX_OFFER_LINES}
                  L={L}
                  disabled={saving || stale}
                  fastEntry={intake.fastEntry}
                  onAdd={() => {
                    const next = manual(crypto.randomUUID());
                    setLines((current) => [...current, next]);
                    return next.id;
                  }}
                  onDuplicate={(line) => {
                    const next = {
                      ...line,
                      key: crypto.randomUUID(),
                      id: crypto.randomUUID(),
                      selectedPrice: undefined,
                      recordedPrice: undefined,
                      operation: undefined,
                    };
                    setLines((current) =>
                      current.flatMap((row) =>
                        row.id === line.id ? [row, next] : [row],
                      ),
                    );
                    return next.id;
                  }}
                  onRemove={(line) => {
                    if (replacement?.lineKey === line.key) setReplacement(null);
                    setLines((current) =>
                      current.filter((row) => row.id !== line.id),
                    );
                  }}
                  totals={
                    <SalesPositionTotals
                      calculation={calculation}
                      locale={locale}
                      compact
                      primary={integratedStandard}
                    />
                  }
                  lineAmounts={
                    calculation.quote?.lines.map(
                      ({ net }) => `${net} ${calculation.quote?.currency}`,
                    ) ?? []
                  }
                  renderRow={(line, index, controls) => {
                    const priceKey = offerPriceKey(priceHeader, line);
                    const selected = offerPriceSelection(priceHeader, line);
                    const recorded =
                      line.recordedPrice?.key === priceKey
                        ? line.recordedPrice?.price
                        : undefined;
                    const recheck = Boolean(
                      !selected &&
                        (line.selectedPrice || (!recorded && line.recordedPrice)),
                    );
                    const applied = selected
                      ? line.selectedPrice?.quote
                      : recorded;
                    return (
                      <OfferPosition
                        controls={controls}
                        line={line}
                        priceStatus={
                          recheck
                            ? "review"
                            : applied?.source === "price_book"
                              ? "automatic"
                              : undefined
                        }
                        pricingControl={priceHeader && priceKey && !stale && (
                          <div className="work-stack">
                            {applied?.source === "price_book" && (
                              <p className="text-sm text-muted-foreground">
                                {orderPriceSourceLabel(applied, L)}
                              </p>
                            )}
                            <DraftPriceControl
                              currency={currency}
                              line={line}
                              inputKey={priceKey}
                              requestPrice={(manual, signal) =>
                                reviewOfferPrice(
                                  base,
                                  priceHeader,
                                  line,
                                  manual,
                                  signal,
                                )
                              }
                              disabled={saving}
                              canOverride={canOverridePrice}
                              replaceDiscount
                              apply={(selection) =>
                                setLines((current) =>
                                  current.map((row) =>
                                    row.id === line.id &&
                                    offerPriceKey(priceHeader, row) === selection.key
                                      ? applyOfferPrice(priceHeader, row, selection)
                                      : row,
                                  ),
                                )
                              }
                              L={L}
                            />
                          </div>
                        )}
                        unitSnapshot={
                          calculation.quote?.lines[index]?.unitSnapshot
                        }
                        disabled={saving || stale}
                        intakeChoice={intake.picked.get(line.source)}
                        ctx={ctx}
                        edit={(next) =>
                          setLines((current) =>
                            current.map((row) =>
                              row.key === line.key ? next : row,
                            ),
                          )
                        }
                        replacement={
                          replacement?.lineKey === line.key
                            ? replacement.line
                            : undefined
                        }
                        replacementOpen={Boolean(replacement)}
                        maxLines={lines.length >= MAX_OFFER_LINES}
                        updateReplacement={(value) =>
                          setReplacement(
                            value ? { lineKey: line.key, line: value } : null,
                          )
                        }
                        added={(selection) =>
                          lines.some(
                            (row) =>
                              row.operation === operationKey(line.key, selection),
                          )
                        }
                        add={(selection) => {
                          const operation = operationKey(line.key, selection);
                          const next = {
                            ...select(selection, crypto.randomUUID()),
                            operation,
                          };
                          setLines((current) =>
                            current.length >= MAX_OFFER_LINES ||
                            current.some((row) => row.operation === operation)
                              ? current
                              : [...current, next],
                          );
                        }}
                        propose={(selection) =>
                          setReplacement({
                            lineKey: line.key,
                            line: select(selection, `replacement-${line.key}`),
                          })
                        }
                      />
                    );
                  }}
                />
              </div>
            );
          }}
        />
      )}
    </ActionForm>
  );

  const editor = (
    <div
      ref={owner}
      data-offer-layout={quick ? "quick" : "detail"}
      data-offer-standard={integratedStandard ? "" : undefined}
      data-sales-draft-layout={quick ? "quick" : "detail"}
      onKeyDown={(event) => {
        if (stale) return;
        const form = owner.current?.querySelector("form") ?? null;
        const submitter = form?.querySelector<HTMLButtonElement>(
          "button[aria-keyshortcuts]",
        );
        handleSalesDraftSaveShortcut(event, form, submitter ?? null);
      }}
      onChange={(event) => {
        if (
          event.target instanceof HTMLElement &&
          event.currentTarget.contains(event.target) &&
          !event.target.closest("dialog") &&
          !event.target.matches(
            "input[type=search], input[aria-autocomplete=list]",
          )
        ) {
          setDirty(true);
          setFreightPreview(undefined);
        }
      }}
    >
      {staleReason && (
        <div className="work-stack">
          {fullEditor && (
            <header className={styles.editorHeader}>
              {heading}
              <FormActions className={styles.editorActions}>{managed?.back}</FormActions>
            </header>
          )}
          {quick && (
            <DocumentHeader
              kind="offer"
              quick
              reference={workTitle}
              customer={offer?.snapshot.recipient.name}
              facts={[]}
              openRecord={managed?.openRecord}
            />
          )}
          <Alert kind="warning">{staleReason}</Alert>
          <div>
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                transition.run(() => {
                  work.close(workKey);
                  onComplete();
                })
              }
            >
              {L(
                "Wiederhergestellten Entwurf verwerfen",
                "Discard recovered draft",
              )}
            </Button>
          </div>
        </div>
      )}
      {staleReason ? (
        <fieldset className="grid min-w-0 gap-3 border-0 p-0" disabled>
          {form}
        </fieldset>
      ) : (
        form
      )}
      {transition.dialog}
    </div>
  );
  return fullEditor ? (
    <RecordWorkspace
      collapseContextByDefault={integrated}
      navigation={
        integrated && (
          <nav
            className={styles.offerContext}
            aria-label={L("Angebotsbereiche", "Offer sections")}
          >
            <a className="text-link" href={`#${detailsId}`}>
              {L("Kunde und Angebotsdaten", "Customer and offer details")}
            </a>
            <a className="text-link" href={`#${linesId}`}>
              {L("Positionen", "Line items")}
            </a>
          </nav>
        )
      }
    >
      {editor}
    </RecordWorkspace>
  ) : (
    editor
  );
}

export function OfferRevisionPanel({
  active,
  onActiveChange,
  canToggle,
  ...props
}: OfferEditorProps & {
  active: boolean;
  onActiveChange: (active: boolean) => void;
  canToggle: () => boolean;
}) {
  const { locale } = useWorkspace();
  return (
    <details
      open={active}
      onToggle={(event) => {
        if (event.currentTarget.open !== active)
          onActiveChange(event.currentTarget.open);
      }}
    >
      <summary
        onClick={(event) => {
          if (!canToggle()) event.preventDefault();
        }}
      >
        {locale === "de" ? "Angebotsentwurf bearbeiten" : "Edit offer draft"}
      </summary>
      {active && <OfferEditor {...props} />}
    </details>
  );
}
