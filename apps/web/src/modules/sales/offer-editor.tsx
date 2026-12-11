"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { useShell } from "@/platform/shell/shell-context";
import {
  ErpStudioLayoutTools,
  useErpStudioLayout,
} from "@/platform/studio/erp-layout";
import { StudioLayoutRuntime } from "@/platform/studio/layout-runtime";
import { StudioProfilePicker } from "@/platform/studio/profile-runtime";
import { useRecordTransition } from "@/platform/ui/record-transition";
import { Alert, Button, Input, Loading } from "@/components/ui/primitives";
import { ApiError, useResource } from "@/lib/api";
import type { CustomerOfferDefaults } from "../../../../../packages/schemas/src/sales-customer-conditions";
import { PaymentConditionChoice } from "./payment-condition-choice";
import { ActionForm, formText as t } from "@/platform/ui/action-form";
import { languageName } from "@/platform/project-settings/catalog";
import type { Localize, SuggestedSelection } from "./offer-suggestions";
import { OfferPosition } from "./offer-line-editor";
import { SalesPositionEditor } from "./sales-position-editor";
import { SalesPositionTotals } from "./sales-position-totals";
import {
  canUseSalesOfferDraftStudioLayout,
  salesOfferDetailStudioView,
  salesOfferDraftStandardLayout,
  salesOfferLineEditorId,
  salesOfferTotalsId,
} from "../../../../../packages/studio/src/sales-offer-editor";
import { DestinationFields, destinationFromForm } from "./operation-fields";
import {
  defaultSalesDocumentAddress,
  type SalesDocumentAddressChoices,
} from "../../../../../packages/schemas/src/sales-document-addresses";
import type { SalesRecord } from "../../../../../packages/schemas/src/sales-record";
import { salesLineTotalsInput } from "../../../../../packages/schemas/src/sales-line";
import {
  deliveryFields,
  DeliverySelectionField,
  deliverySelectionFromForm,
} from "./delivery-details";
import { DocumentAddressPicker } from "./document-address-fields";
import {
  catalogChoices,
  manual,
  MAX_OFFER_LINES,
  operationKey,
  offerCustomerChoices,
  offerPositionTerms,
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
  sales: OfferCatalog;
  context: OfferContext | null;
  offer?: Offer;
  initialCustomerId?: string;
  save: (body: unknown) => Promise<void>;
};

export function OfferEditor(props: OfferEditorProps) {
  const [reset, setReset] = useState(0);
  return (
    <OfferEditorForm
      {...props}
      key={reset}
      discard={() => setReset((version) => version + 1)}
    />
  );
}

function OfferEditorForm({
  base,
  sales,
  context,
  offer,
  initialCustomerId,
  save,
  discard,
}: OfferEditorProps & { discard: () => void }) {
  const { locale, project } = useWorkspace();
  const { features } = useShell();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const owner = useRef<HTMLDivElement>(null);
  const continueAfterSave = useRef<((saved: boolean) => void) | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const defaultLanguage =
    offer?.snapshot.contentLanguage ??
    sales.contentLanguages?.defaultLanguage ??
    "";
  const [language, setLanguage] = useState(defaultLanguage);
  const [lines, setLineDrafts] = useState<DraftLine[]>(() =>
    offer
      ? offer.snapshot.lines.map((line, index) =>
          restoreLine(line, index, defaultLanguage),
        )
      : [
          {
            ...manual("line-0"),
            quantity: "1",
            unitNet: "100.00",
            priceSource: "manual",
          },
        ],
  );
  const [replacement, setReplacement] = useState<{
    lineKey: string;
    line: DraftLine;
  } | null>(null);
  function setLines(update: (current: DraftLine[]) => DraftLine[]) {
    setDirty(true);
    setLineDrafts(update);
  }

  const transition = useRecordTransition({
    dirty: dirty || Boolean(replacement),
    saving,
    save: async () => {
      const form = owner.current?.querySelector("form");
      if (!form || !form.reportValidity()) return false;
      return new Promise<boolean>((resolve) => {
        continueAfterSave.current = resolve;
        form.requestSubmit();
      });
    },
    discard,
    locale,
  });
  const studio = useErpStudioLayout(
    project.id,
    features?.studioSalesWorkspaces === true,
    salesOfferDetailStudioView,
    locale,
    salesOfferDraftStandardLayout,
  );
  const standardLayout = useMemo(
    () => salesOfferDraftStandardLayout(locale),
    [locale],
  );
  const activeLayout =
    studio.layout && canUseSalesOfferDraftStudioLayout(studio.layout)
      ? studio.layout
      : standardLayout;

  const start = offer?.snapshot;
  const choices = offerCustomerChoices(context);
  const nameCount = new Map<string, number>();
  for (const { name } of choices)
    nameCount.set(name, (nameCount.get(name) ?? 0) + 1);
  const [pickedCustomer, setPickedCustomer] = useState(
    initialCustomerId ? `customer:${initialCustomerId}` : "",
  );
  const chosen = pickedCustomer
    ? choices.find(({ key }) => key === pickedCustomer)
    : choices[0];
  const reference = offer ? { companyId: offer.companyId } : chosen?.reference;
  const referenceQuery = reference
    ? new URLSearchParams(reference).toString()
    : "";
  const defaultsPath =
    !offer && reference
      ? `/projects/${project.id}/sales/offer-defaults?${referenceQuery}`
      : null;
  const defaults = useResource<CustomerOfferDefaults>(defaultsPath);
  const currentDefaults =
    defaults.path === defaultsPath && !defaults.error ? defaults.data : null;
  const previousRecordPath = offer ? `${base}/records/offer/${offer.id}` : null;
  const previousRecord = useResource<SalesRecord>(previousRecordPath);
  const inheritedDeliveryDetails = offer
    ? previousRecord.path === previousRecordPath && !previousRecord.error
      ? previousRecord.data?.deliveryDetails
      : undefined
    : currentDefaults?.deliveryDefaults;
  const addressPath = reference
    ? `${base}/offer-addresses?${referenceQuery}`
    : null;
  const addresses = useResource<SalesDocumentAddressChoices>(addressPath);
  const addressError =
    addresses.errorPath === addressPath ? addresses.error : null;
  const directory =
    addresses.path === addressPath && !addressError ? addresses.data : null;
  const addressLoading = addressPath !== null && !directory && !addressError;
  const [addressChoices, setAddressChoices] = useState<{
    referenceQuery: string;
    billing?: string;
    shipping?: string;
  } | null>(null);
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
  const [businessTypeOverride, setBusinessTypeOverride] = useState("");
  const inheritedBusinessType =
    start?.businessType ?? currentDefaults?.defaultBusinessType;
  const customerArchived = currentDefaults?.customerArchived === true;
  const [currencyOverride, setCurrencyOverride] = useState("");
  const inheritedCurrency =
    start?.currency ?? currentDefaults?.defaultCurrency ?? "EUR";
  const currency = currencyOverride || inheritedCurrency;
  const [paymentMode, setPaymentMode] = useState<"default" | "custom" | "none">(
    "default",
  );
  const [methodId, setMethodId] = useState(
    start?.paymentConditions?.method?.id ?? "",
  );
  const [termId, setTermId] = useState(
    start?.paymentConditions?.term?.id ?? "",
  );
  const ctx = {
    base,
    language,
    currency,
    decimals: context?.settings.currencyDecimals[currency],
    L,
    choices: catalogChoices(sales, L),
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
  const monetaryLines = lines.map((line) =>
    offerPositionTerms(line, ctx.decimals),
  );
  const monetaryInput =
    salesLineTotalsInput.safeParse({
      currency,
      lines: monetaryLines,
    }).data ?? null;

  const form = (
    <ActionForm
      title={
        offer ? L("Angebotsentwurf bearbeiten", "Edit offer draft") : "offer"
      }
      submit={
        offer
          ? L("Neue Angebotsfassung speichern", "Save new offer revision")
          : L("Angebot speichern", "Save offer")
      }
      fields={[]}
      onSubmit={async (form, requestKey) => {
        setSaving(true);
        let committed = false;
        try {
          if (!reference)
            throw new Error(L("Wähle einen Kunden.", "Choose a customer."));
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
            await save({
              ...reference,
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
              externalKey: offer?.externalKey ?? requestKey,
              revision: offer ? offer.revision + 1 : 1,
              snapshot: {
                ...(businessTypeOverride || !inheritedBusinessType
                  ? { businessType: businessTypeOverride || "B2B" }
                  : {}),
                currency,
                ...(destination ? { destination } : {}),
                ...(language ? { contentLanguage: language } : {}),
                ...(recipient ? { recipient } : {}),
                lines: lines.map((line) => snapshotLine(form, line, ctx)),
              },
            });
          } catch (error) {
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
              error.code === "PRICE_DISCOUNT_INVALID"
            ) {
              throw new Error(
                L(
                  "Der rabattierte Nettostückpreis muss größer als null bleiben.",
                  "The discounted net unit price must remain positive.",
                ),
              );
            }
            throw error;
          }
          committed = true;
          setDirty(false);
        } finally {
          setSaving(false);
          continueAfterSave.current?.(committed);
          continueAfterSave.current = null;
        }
      }}
    >
      {studio.active && (
        <div className="flex flex-wrap gap-2 min-w-0">
          <ErpStudioLayoutTools
            projectId={project.id}
            locale={locale}
            viewKey={salesOfferDetailStudioView.key}
            returnTo={search ? `${pathname}?${search}` : pathname}
            active={studio.active}
          />
          <StudioProfilePicker projectId={project.id} locale={locale} />
        </div>
      )}
      {!offer && (
        <label>
          {L("Kunde", "Customer")}
          <select
            className="input"
            required
            value={chosen?.key ?? ""}
            onChange={(event) => setPickedCustomer(event.currentTarget.value)}
          >
            {!chosen && (
              <option value="">
                {choices.length
                  ? L("Kunde auswählen", "Choose customer")
                  : L("Keine Kunden verfügbar", "No customers available")}
              </option>
            )}
            {choices.map(({ key, name, number }) => (
              <option value={key} key={key}>
                {(nameCount.get(name) ?? 0) > 1
                  ? `${name} · ${number ?? L("Kundenakte", "Client record")}`
                  : name}
              </option>
            ))}
          </select>
        </label>
      )}
      {customerArchived && (
        <Alert kind="warning">
          {L(
            "Dieses Kundenprofil ist archiviert. Wähle einen aktiven Kunden.",
            "This customer profile is archived. Choose an active customer.",
          )}
        </Alert>
      )}
      <label>
        {L("Geschäftstyp", "Business type")}
        <select
          className="input"
          value={businessTypeOverride}
          onChange={(event) =>
            setBusinessTypeOverride(event.currentTarget.value)
          }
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
        </select>
      </label>
      <label>
        {L("Währung", "Currency")}
        <select
          className="input"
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
        </select>
      </label>
      <label>
        {L("Zahlungskonditionen", "Payment conditions")}
        <select
          className="input"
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
        </select>
      </label>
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
      <fieldset
        key={offer?.id ?? referenceQuery}
        className="grid min-w-0 gap-3"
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
            L={L}
          />
        ))}
      </fieldset>
      {sales.contentLanguages && (
        <label>
          {L("Belegsprache", "Document language")}
          <select
            className="input"
            value={language}
            onChange={(event) => setLanguage(event.currentTarget.value)}
          >
            {sales.contentLanguages.languages.map((value) => (
              <option key={value} value={value}>
                {languageName(value, locale)}
              </option>
            ))}
          </select>
        </label>
      )}
      {addressLoading ? (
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
          <DocumentAddressPicker
            purpose="billing"
            directory={directory}
            previous={Boolean(start)}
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
                  defaultValue={start?.recipient.name ?? chosen?.name}
                  required
                />
              </label>
              <label>
                {L("Rechnungsanschrift", "Billing address")}
                <Input
                  name="address"
                  defaultValue={start?.recipient.address}
                  required
                />
              </label>
              <label>
                {L("Ländercode", "Country code")}
                <Input
                  name="country"
                  defaultValue={start?.recipient.country}
                  required
                />
              </label>
            </>
          )}
          <DocumentAddressPicker
            purpose="shipping"
            directory={directory}
            previous={Boolean(start?.documentAddresses?.shipping)}
            selection={shippingAddress}
            onChange={(selection) => selectAddress("shipping", selection)}
            L={L}
          />
          {shippingAddress === "manual" && (
            <DestinationFields L={L} initial={start?.destination} />
          )}
        </>
      )}
      <StudioLayoutRuntime
        layout={activeLayout}
        view={salesOfferDetailStudioView}
        mode={offer ? "edit" : "create"}
        locale={locale}
        canRead={() => false}
        canWrite={() => false}
        canReadComponent={(component) => component.permission === "sales.write"}
        renderField={() => null}
        renderComponent={(_node, component) => {
          if (component.id === salesOfferTotalsId)
            return (
              <SalesPositionTotals
                base={base}
                input={monetaryInput}
                locale={locale}
              />
            );
          if (component.id !== salesOfferLineEditorId) return null;
          return (
            <SalesPositionEditor
              rows={lines}
              rowId={(line) => line.id}
              limit={MAX_OFFER_LINES}
              L={L}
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
              renderRow={(line) => (
                <OfferPosition
                  line={line}
                  ctx={ctx}
                  edit={(next) =>
                    setLines((current) =>
                      current.map((row) => (row.key === line.key ? next : row)),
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
              )}
            />
          );
        }}
      />
    </ActionForm>
  );

  return (
    <div
      ref={owner}
      onChange={(event) => {
        if (
          event.target instanceof HTMLElement &&
          !event.target.closest("dialog") &&
          !(
            event.target instanceof HTMLInputElement &&
            event.target.type === "search"
          )
        ) {
          setDirty(true);
        }
      }}
    >
      {form}
      {transition.dialog}
    </div>
  );
}

export function OfferRevisionPanel(props: Parameters<typeof OfferEditor>[0]) {
  const { locale } = useWorkspace();
  const [opened, setOpened] = useState(false);
  return (
    <details
      onToggle={(event) => {
        if (event.currentTarget.open) setOpened(true);
      }}
    >
      <summary>
        {locale === "de" ? "Angebotsentwurf bearbeiten" : "Edit offer draft"}
      </summary>
      {opened && <OfferEditor {...props} />}
    </details>
  );
}
