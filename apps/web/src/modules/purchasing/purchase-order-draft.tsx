"use client";

import { useRef, useState, type FormEvent } from "react";
import type { z } from "zod";
import type { DeliveryTerm } from "../../../../../packages/schemas/src/purchasing-delivery-terms";
import {
  DeliveryTermFields,
  DraftDeliveryTermChoice,
  useSupplierDeliveryTerm,
} from "./delivery-terms";
import { useWorkspace } from "@/components/workspace-context";
import { useModuleAccess } from "@/platform/ui/module-access";
import type { SupplierDocumentSnapshot } from "../../../../../packages/schemas/src/purchasing-supplier-document";
import {
  SupplierDocumentPicker,
  SupplierDocumentSnapshotFields,
  useSupplierDocumentOptions,
} from "./supplier-document";
import {
  Alert,
  Button,
  Empty,
  Input,
  Loading,
} from "@/components/ui/primitives";
import { ApiError, post } from "@/lib/api";
import {
  createOrderDraft,
  type orderDraft,
  type orderDraftPage,
} from "../../../../../packages/schemas/src/purchasing-order-drafts";
import type {
  priceOptions,
  SourcePrice,
  SupplierSource,
} from "../../../../../packages/schemas/src/purchasing";
import { label, purchasingError, useScopedResource } from "./requests";
import styles from "./supplier-workspace.module.css";
import { PurchaseOrderOperations } from "./purchase-order-operations";
import {
  PurchaseOrderPaymentMethodField,
  PurchaseOrderPaymentTermFields,
} from "./purchase-order-record";
import {
  PurchasePaymentTermChoice,
  usePurchasePaymentTerms,
} from "./purchase-payment-term-choice";
import { appliedSupplierDiscount } from "@/components/erp/supplier-price-conditions";

type Draft = z.output<typeof orderDraft>;
type DraftPage = z.output<typeof orderDraftPage>;
type Options = z.output<typeof priceOptions>;

const supplierDefaultOption = "supplier-default";

function paymentSelectionReady(
  selection: string | null | undefined,
  options: ReturnType<typeof usePurchasePaymentTerms>,
) {
  if (selection === null) return true;
  if (options.loading || !options.data) return false;
  const id = selection ?? options.defaultId;
  const payment = options.data.payment;
  return (
    id === null ||
    (id !== undefined &&
      (payment?.current?.id === id ||
        payment?.items.some((item) => item.id === id)))
  );
}

type Props = {
  source: SupplierSource;
  path: string;
  sourceVersion: number | null;
  options: Options | null;
  refreshSource: () => void;
  refreshOptions: () => void;
  onPending: (pending: boolean) => void;
};

export function PurchaseOrderDraftPanel(props: Props) {
  const { locale } = useWorkspace();
  const L = label(locale);
  const [mounted, setMounted] = useState(false);
  return (
    <details
      onToggle={(event) => {
        if (event.currentTarget.open) setMounted(true);
      }}
    >
      <summary>{L("Bestellentwürfe", "Purchase order drafts")}</summary>
      {mounted && <DraftPanel {...props} />}
    </details>
  );
}

function DraftPanel({
  source,
  path,
  sourceVersion,
  options,
  refreshSource,
  refreshOptions,
  onPending,
}: Props) {
  const { locale, project } = useWorkspace();
  const L = label(locale);
  const purchasingBase = `/projects/${project.id}/purchasing`;
  const base = `${purchasingBase}/order-drafts`;
  const crmAccess = useModuleAccess("crm");
  const [showDocumentOptions, setShowDocumentOptions] = useState(false);
  const [supplierDocument, setSupplierDocument] =
    useState<SupplierDocumentSnapshot | null>(null);
  const supplierDocumentOptions = useSupplierDocumentOptions(
    crmAccess.write && (showDocumentOptions || supplierDocument)
      ? `${purchasingBase}/suppliers/${source.supplierId}/document-options`
      : null,
  );
  const supplierDocumentReady =
    !supplierDocument ||
    (crmAccess.write &&
      !supplierDocumentOptions.loading &&
      !supplierDocumentOptions.error &&
      supplierDocument.partnerVersion ===
        supplierDocumentOptions.data?.partnerVersion);
  const [currencyOverride, setCurrencyOverride] = useState<string | null>(null);
  const defaultCurrency = options?.defaultPurchaseCurrency;
  const currency = currencyOverride ?? defaultCurrency ?? "";
  const [unitOverride, setUnit] = useState<string | null>(null);
  const preferredPackage = options?.units.find(
    (unit) => unit.unitCode === source.packagingUnit?.unitCode,
  );
  const unitCode = unitOverride ?? preferredPackage?.unitCode ?? "";
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const priceDateValid = createOrderDraft.shape.priceOn.safeParse(date).success;
  const [paymentTermId, setPaymentTermId] = useState<string | null | undefined>(
    undefined,
  );
  const paymentTerms = usePurchasePaymentTerms({
    base: purchasingBase,
    supplierId: source.supplierId,
    currentId: paymentTermId ?? undefined,
    on: date,
    enabled: Boolean(options && sourceVersion && priceDateValid),
  });
  const [paymentMethodId, setPaymentMethodId] = useState<
    string | null | undefined
  >(undefined);
  const paymentMethods = usePurchasePaymentTerms({
    base: purchasingBase,
    supplierId: source.supplierId,
    currentId: paymentMethodId ?? undefined,
    on: date,
    enabled: Boolean(options && sourceVersion && priceDateValid),
    kind: "method",
  });
  const paymentReady =
    paymentSelectionReady(paymentTermId, paymentTerms) &&
    paymentSelectionReady(paymentMethodId, paymentMethods);
  const [deliveryTerm, setDeliveryTerm] = useState<
    DeliveryTerm | null | undefined
  >(undefined);
  const supplierDeliveryTerm = useSupplierDeliveryTerm(
    options && sourceVersion
      ? `${purchasingBase}/suppliers/${source.supplierId}/delivery-term`
      : null,
  );
  const appliedDeliveryTerm =
    deliveryTerm === undefined
      ? supplierDeliveryTerm.data?.defaultTerm
      : deliveryTerm;
  const deliveryTermReady =
    (deliveryTerm !== undefined ||
      (!supplierDeliveryTerm.loading && !supplierDeliveryTerm.error)) &&
    (appliedDeliveryTerm === null || appliedDeliveryTerm?.active === true);
  const [quantity, setQuantity] = useState("1");
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [operationsPending, setOperationsPending] = useState(false);
  const orderPending = (active: boolean) => {
    setOperationsPending(active);
    onPending(active);
  };
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const attempt = useRef<{ key: string; requestId: string } | null>(null);
  const quantityText = quantity.trim().replace(",", ".");
  const quantityValid =
    /^\d{1,12}(?:\.\d{1,6})?$/.test(quantityText) && /[1-9]/.test(quantityText);
  const pricePath =
    options && currency && unitCode && priceDateValid && quantityValid
      ? `${path}/prices/effective?${new URLSearchParams({
          currency,
          unitCode,
          asOf: date,
          quantity: quantityText,
        })}`
      : null;
  const price = useScopedResource<{ price: SourcePrice | null }>(pricePath);
  const list = useScopedResource<DraftPage>(
    `${base}?${new URLSearchParams({
      supplierId: source.supplierId,
      articleId: source.article.id,
      page: String(page),
      pageSize: "5",
    })}`,
  );
  const selected = useScopedResource<Draft>(
    selectedId ? `${base}/${selectedId}` : null,
  );
  const effective = price.loading || price.error ? null : price.data?.price;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (
      pending ||
      operationsPending ||
      !effective ||
      !currency ||
      !sourceVersion ||
      !paymentReady ||
      !deliveryTermReady ||
      !supplierDocumentReady ||
      !quantityValid
    )
      return;
    const draft = {
      supplierId: source.supplierId,
      ...(currencyOverride
        ? { currency: currencyOverride }
        : { expectedDefaultCurrency: currency }),
      ...(paymentTermId === undefined
        ? {
            expectedDefaultPaymentTermId: paymentTerms.defaultId ?? null,
          }
        : { paymentTermId }),
      ...(paymentMethodId === undefined
        ? { expectedDefaultPaymentMethodId: paymentMethods.defaultId ?? null }
        : { paymentMethodId }),
      ...(deliveryTerm === undefined
        ? {}
        : { deliveryTermId: deliveryTerm?.id ?? null }),
      expectedDeliveryTerm: appliedDeliveryTerm
        ? { id: appliedDeliveryTerm.id, version: appliedDeliveryTerm.version }
        : null,
      priceOn: date,
      ...(supplierDocument && {
        supplierDocument: {
          expectedPartnerVersion: supplierDocument.partnerVersion,
          addressId: supplierDocument.address?.id,
          contactId: supplierDocument.contact?.id,
        },
      }),
      lines: [
        {
          sourceId: source.id,
          expectedSourceVersion: sourceVersion,
          expectedPriceId: effective.id,
          unitCode,
          quantity: quantityText,
        },
      ],
    };
    const key = JSON.stringify(draft);
    const requestId =
      attempt.current?.key === key
        ? attempt.current.requestId
        : crypto.randomUUID();
    attempt.current = { key, requestId };
    setError("");
    setSaved(false);
    setPending(true);
    onPending(true);
    try {
      const created = await post<Draft>(base, { ...draft, requestId });
      attempt.current = null;
      setSelectedId(created.id);
      setSaved(true);
      setPage(1);
      list.refresh();
    } catch (reason) {
      if (
        reason instanceof ApiError &&
        reason.code === "PURCHASE_DEFAULT_CURRENCY_CHANGED"
      ) {
        refreshOptions();
        setError(
          L(
            "Die Standard-Einkaufswährung hat sich geändert. Prüfe Währung und Preis erneut.",
            "The supplier’s default purchase currency changed. Review the currency and price again.",
          ),
        );
      } else if (
        reason instanceof ApiError &&
        reason.code === "PURCHASE_DEFAULT_PAYMENT_TERM_CHANGED"
      ) {
        paymentTerms.refresh();
        setError(
          L(
            "Das Standard-Zahlungsziel des Lieferanten hat sich geändert. Prüfe deine Auswahl erneut.",
            "The supplier’s default payment term changed. Review your selection again.",
          ),
        );
      } else if (
        reason instanceof ApiError &&
        reason.code === "PURCHASE_DEFAULT_PAYMENT_METHOD_CHANGED"
      ) {
        paymentMethods.refresh();
        setError(
          L(
            "Die Standard-Zahlungsart des Lieferanten hat sich geändert. Prüfe deine Auswahl erneut.",
            "The supplier’s default payment method changed. Review your selection again.",
          ),
        );
      } else if (
        reason instanceof ApiError &&
        ["PAYMENT_CONDITION_UNAVAILABLE", "FINANCE_DISABLED"].includes(
          reason.code,
        )
      ) {
        paymentTerms.refresh();
        paymentMethods.refresh();
        setError(
          L(
            "Für diesen Entwurf ist eine ausgewählte Zahlungskondition nicht mehr verfügbar. Prüfe Zahlungsziel und Zahlungsart.",
            "A selected payment condition is unavailable for this draft. Review the payment term and method.",
          ),
        );
      } else if (
        reason instanceof ApiError &&
        [
          "PURCHASE_DELIVERY_TERM_CHANGED",
          "PURCHASE_DELIVERY_TERM_UNAVAILABLE",
        ].includes(reason.code)
      ) {
        supplierDeliveryTerm.refresh();
        setError(purchasingError(reason, locale));
      } else if (
        reason instanceof ApiError &&
        reason.code === "SUPPLIER_DOCUMENT_CHANGED"
      ) {
        supplierDocumentOptions.refresh();
        setError(purchasingError(reason, locale));
      } else if (
        reason instanceof ApiError &&
        ["SOURCE_PRICE_CHANGED", "VERSION_CONFLICT"].includes(reason.code)
      ) {
        price.refresh();
        refreshSource();
        setError(
          L(
            "Der Preis oder die Quelle wurde geändert. Prüfe die aktualisierten Angaben.",
            "The price or source changed. Check the refreshed details.",
          ),
        );
      } else setError(purchasingError(reason, locale));
    } finally {
      setPending(false);
      onPending(false);
    }
  }

  return (
    <div className={styles.stack}>
      {options && sourceVersion && (
        <form
          aria-label={L("Bestellentwurf", "Purchase order draft")}
          className={styles.stack}
          onSubmit={submit}
        >
          <fieldset
            className={styles.formGrid}
            disabled={pending || operationsPending}
          >
            <label className={styles.field}>
              {L("Währung", "Currency")}
              <select
                className="input"
                required
                value={
                  currencyOverride ??
                  (defaultCurrency ? supplierDefaultOption : "")
                }
                onChange={(event) => {
                  const value = event.target.value;
                  setCurrencyOverride(
                    value && value !== supplierDefaultOption ? value : null,
                  );
                  setError("");
                }}
              >
                {defaultCurrency ? (
                  <option value={supplierDefaultOption}>
                    {L("Lieferantenstandard", "Supplier default")} (
                    {defaultCurrency})
                  </option>
                ) : (
                  <option value="">{L("Auswählen", "Select")}</option>
                )}
                {options.currencies.map((code) => (
                  <option key={code}>{code}</option>
                ))}
              </select>
            </label>
            <label className={styles.field}>
              {L("Einkaufseinheit", "Purchasing unit")}
              <select
                className="input"
                required
                value={unitCode}
                onChange={(event) => setUnit(event.target.value)}
              >
                <option value="">{L("Auswählen", "Select")}</option>
                {options.units.map((unit) => (
                  <option key={unit.unitCode}>{unit.unitCode}</option>
                ))}
              </select>
            </label>
            <label className={styles.field}>
              {L("Preisdatum", "Price date")}
              <Input
                type="date"
                required
                value={date}
                onChange={(event) => setDate(event.target.value)}
              />
            </label>
            <label className={styles.field}>
              {L("Menge", "Quantity")}
              <Input
                type="text"
                inputMode="decimal"
                maxLength={19}
                required
                value={quantity}
                onChange={(event) => setQuantity(event.target.value)}
              />
            </label>
            <PurchasePaymentTermChoice
              label={L("Zahlungsziel", "Payment term")}
              value={paymentTermId}
              change={(value) => {
                setPaymentTermId(value);
                setError("");
              }}
              options={paymentTerms}
              locale={locale}
              allowInheritance
            />
            <PurchasePaymentTermChoice
              label={L("Zahlungsart", "Payment method")}
              value={paymentMethodId}
              change={(value) => {
                setPaymentMethodId(value);
                setError("");
              }}
              options={paymentMethods}
              kind="method"
              locale={locale}
              allowInheritance
            />
          </fieldset>
          <fieldset disabled={pending || operationsPending}>
            <DraftDeliveryTermChoice
              path={`${purchasingBase}/delivery-terms`}
              resource={supplierDeliveryTerm}
              selection={deliveryTerm}
              locale={locale}
              change={(term) => {
                setDeliveryTerm(term);
                setError("");
              }}
            />
          </fieldset>
          {crmAccess.write && (
            <details
              open={showDocumentOptions}
              onToggle={(event) =>
                setShowDocumentOptions(event.currentTarget.open)
              }
            >
              <summary>
                {L(
                  "Bestellkontakt und Lieferantenadresse",
                  "Order contact and supplier address",
                )}
              </summary>
              {showDocumentOptions && (
                <fieldset disabled={pending || operationsPending}>
                  <SupplierDocumentPicker
                    options={supplierDocumentOptions}
                    selection={supplierDocument}
                    onChange={(selected) => {
                      setSupplierDocument(selected);
                      setError("");
                    }}
                    locale={locale}
                  />
                </fieldset>
              )}
            </details>
          )}
          {!crmAccess.write && supplierDocument && (
            <div>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setSupplierDocument(null)}
              >
                {L(
                  "Kontaktauswahl zurücksetzen",
                  "Clear contact and address selection",
                )}
              </Button>
            </div>
          )}
          {paymentTerms.error && (
            <div>
              <Button
                type="button"
                variant="outline"
                disabled={pending || operationsPending}
                onClick={paymentTerms.refresh}
              >
                {L("Zahlungsziele neu laden", "Reload payment terms")}
              </Button>
            </div>
          )}
          {paymentMethods.error && (
            <div>
              <Button
                type="button"
                variant="outline"
                disabled={pending || operationsPending}
                onClick={paymentMethods.refresh}
              >
                {L("Zahlungsarten neu laden", "Reload payment methods")}
              </Button>
            </div>
          )}
          {pricePath &&
            (price.error ? (
              <Alert kind="error">{purchasingError(price.error, locale)}</Alert>
            ) : (
              <p role="status">
                {effective ? (
                  <>
                    {effective.net} {effective.currency} / {effective.unitCode}
                    {effective.appliedTierMinimum && (
                      <>
                        {" · "}
                        {L("Staffel ab", "Tier from")}{" "}
                        {effective.appliedTierMinimum} {effective.unitCode}
                      </>
                    )}
                    {effective.appliedDiscountBasisPoints && (
                      <>
                        {" · "}
                        {appliedSupplierDiscount(effective, locale)}
                      </>
                    )}
                  </>
                ) : price.loading || !price.data ? (
                  L("Preis wird ermittelt …", "Checking price…")
                ) : (
                  L(
                    "Kein gültiger Preis verfügbar",
                    "No effective price available",
                  )
                )}
              </p>
            ))}
          {error && <Alert kind="error">{error}</Alert>}
          <div>
            <Button
              type="submit"
              disabled={
                pending ||
                operationsPending ||
                !effective ||
                price.loading ||
                !paymentReady ||
                !deliveryTermReady ||
                !supplierDocumentReady ||
                !quantityValid
              }
            >
              {L("Bestellentwurf speichern", "Save order draft")}
            </Button>
          </div>
        </form>
      )}
      {saved && (
        <Alert kind="success">
          {L("Bestellentwurf gespeichert", "Order draft saved")}
        </Alert>
      )}
      {list.error && (
        <Alert kind="error">{purchasingError(list.error, locale)}</Alert>
      )}
      {list.loading && <Loading label={L("Lädt …", "Loading…")} />}
      {list.data?.items.length === 0 && (
        <Empty
          title={L(
            "Keine Entwürfe zu diesem Artikel",
            "No drafts for this item",
          )}
        />
      )}
      {!!list.data?.items.length && (
        <ul className={styles.sourceList}>
          {list.data.items.map((row) => (
            <li className={styles.sourceRow} key={row.id}>
              <span>
                {row.priceOn} · {row.currency}
              </span>
              <Button
                type="button"
                variant="outline"
                disabled={pending || operationsPending}
                aria-pressed={selectedId === row.id}
                onClick={() => {
                  setSelectedId(row.id);
                  setSaved(false);
                }}
              >
                {L("Entwurf", "Draft")} {row.id.slice(0, 8)}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {(page > 1 || (list.data?.total ?? 0) > 5) && (
        <div className={styles.actions}>
          <Button
            type="button"
            variant="outline"
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
          >
            {L("Zurück", "Previous")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={(list.data?.total ?? 0) <= page * 5}
            onClick={() => setPage(page + 1)}
          >
            {L("Weiter", "Next")}
          </Button>
        </div>
      )}
      {selected.error && (
        <Alert kind="error">{purchasingError(selected.error, locale)}</Alert>
      )}
      {selectedId && selected.loading && (
        <Loading label={L("Lädt …", "Loading…")} />
      )}
      {selected.data && (
        <div className={styles.stack}>
          <strong>
            {L("Entwurf", "Draft")} {selected.data.id.slice(0, 8)}
          </strong>
          {(selected.data.paymentTerm || selected.data.paymentMethod) && (
            <dl className={styles.formGrid}>
              {selected.data.paymentTerm && (
                <PurchaseOrderPaymentTermFields
                  term={selected.data.paymentTerm}
                  locale={locale}
                />
              )}
              {selected.data.paymentMethod && (
                <PurchaseOrderPaymentMethodField
                  method={selected.data.paymentMethod}
                  locale={locale}
                />
              )}
            </dl>
          )}
          {selected.data.deliveryTerm && (
            <dl className={styles.priceRevisionDetails}>
              <DeliveryTermFields
                term={selected.data.deliveryTerm}
                locale={locale}
              />
            </dl>
          )}
          {crmAccess.write && selected.data.supplierDocument && (
            <dl className={styles.priceRevisionDetails}>
              <SupplierDocumentSnapshotFields
                snapshot={selected.data.supplierDocument}
                locale={locale}
              />
            </dl>
          )}
          <ul className={styles.sourceList}>
            {selected.data.lines.map((line) => (
              <li className={styles.sourceRow} key={line.id}>
                <span>
                  {line.articleName} · {line.quantity} {line.price.unitCode}
                </span>
                <span>
                  {line.price.net} {line.price.currency} / {line.price.unitCode}
                </span>
                {line.price.appliedTierMinimum && (
                  <span>
                    {L("Staffel ab", "Tier from")}{" "}
                    {line.price.appliedTierMinimum} {line.price.unitCode}
                  </span>
                )}
                {line.price.appliedDiscountBasisPoints && (
                  <span>{appliedSupplierDiscount(line.price, locale)}</span>
                )}
                {line.description && <span>{line.description}</span>}
              </li>
            ))}
          </ul>
          <PurchaseOrderOperations
            key={selected.data.id}
            draftId={selected.data.id}
            onPending={orderPending}
          />
        </div>
      )}
    </div>
  );
}
