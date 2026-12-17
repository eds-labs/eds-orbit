"use client";

import { ExternalLink, Save } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Badge,
  Button,
  Input,
  Loading,
} from "@/components/ui/primitives";
import { ApiError, api, patch, post, useResource } from "@/lib/api";
import { AppLink } from "@/platform/ui/app-link";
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
import { MasterDetailControls } from "@/platform/ui/master-detail-workspace";
import { useRecordTransition } from "@/platform/ui/record-transition";
import { RecordWorkspace } from "@/platform/ui/record-workspace";
import type { OfferContext } from "../../../../../packages/schemas/src/sales-offer-context";
import {
  salesOrderDraftCurrency,
  salesOrderDraftInput,
  salesOrderDraftLine,
  salesOrderDraftView,
  type SalesOrderDraftInput,
  type SalesOrderDraftPatch,
  type SalesOrderDraftView,
} from "../../../../../packages/schemas/src/sales-order-draft";
import type { SalesProcessKind } from "../../../../../packages/schemas/src/sales-process-profiles";
import {
  canUseSalesOrderDraftStudioLayout,
  salesOrderDetailStudioView,
  salesOrderQuickDraftStandardLayout,
  salesOrderQuickStudioView,
  salesOrderDraftAddressEditorId,
  salesOrderDraftLineEditorId,
  salesOrderDraftTotalsId,
  salesOrderDraftStandardLayout,
  salesOrderDraftStudioFieldIds,
  salesOrderStudioFieldIds,
} from "../../../../../packages/studio/src/sales-order-record";
import { financePath, orderDraftHref, salesOrdersResume } from "./api";
import {
  DiscountApprovalControls,
  DiscountApprovalStatus,
} from "./discount-approval";
import {
  draftAddressFields,
  draftAddressInputId,
  draftLineFields,
  draftLineInputId,
  OrderDraftAddress,
  OrderDraftLines,
  type DraftAddressFields,
  type DraftLineFields,
  type OrderPositionCatalog,
} from "./order-draft-fields";
import type { Localize } from "./offer-suggestions";
import {
  OrderProcessActions,
  OrderProcessSelection,
  OrderProcessStatus,
  orderProcessChoices,
  useSalesProcessProfiles,
} from "./order-process-profile";
import { positionQuoteReference } from "./offer-draft";
import { salesLineTotalsInput } from "../../../../../packages/schemas/src/sales-line";
import {
  SalesPositionQuantityError,
  SalesPositionTotals,
  salesUnitError,
  useSalesPositionQuote,
} from "./sales-position-totals";
import {
  parsePositionBasisPoints,
  parsePositionQuantity,
  parsePositionTerms,
} from "./sales-position-values";
import { ContextualCustomerCreate } from "./contextual-customer-create";
import { useSalesWork, useWorkDraft } from "./work-tabs";
import styles from "./order-draft.module.css";

type DraftState = {
  customerId: string;
  address: DraftAddressFields;
  currency: SalesOrderDraftInput["currency"];
  promisedDeliveryOn: string;
  lines: DraftLineFields[];
};

type Issue = {
  message: string;
  fieldId?: string;
  componentId?: string;
  controlId?: string;
};

const draftFieldInputId = (key: string) => `sales-order-draft-${key}`;
const emptyCatalog: OrderPositionCatalog = { items: [] };

function formValues(saved: SalesOrderDraftView | null): DraftState {
  return {
    customerId: saved?.customerId ?? "",
    currency: saved?.currency ?? "EUR",
    promisedDeliveryOn: saved?.promisedDeliveryOn ?? "",
    address: Object.fromEntries(
      draftAddressFields.map(([key]) => [key, saved?.address[key] ?? ""]),
    ) as DraftAddressFields,
    lines: saved ? saved.lines.map(draftLineFields) : [draftLineFields()],
  };
}

function draftInput(
  id: string,
  values: DraftState,
  directSale = false,
  processProfileKind?: SalesProcessKind | "",
) {
  const { address, lines, promisedDeliveryOn, ...header } = values;
  return salesOrderDraftInput.safeParse({
    id,
    ...(directSale && { immediateSale: true }),
    ...(processProfileKind && { processProfileKind }),
    ...header,
    ...(promisedDeliveryOn && { promisedDeliveryOn }),
    address: {
      ...address,
      houseNumber: address.houseNumber.trim() || undefined,
      extra: address.extra.trim() || undefined,
      region: address.region.trim() || undefined,
      countryCode: address.countryCode.trim(),
    },
    lines: lines.map((line) => {
      const [kind, sourceId] = line.source.split(":");
      return {
        id: line.id,
        description: line.description,
        quantity: parsePositionQuantity(line.quantity),
        unit: line.unit,
        ...(line.unitCode && { unitCode: line.unitCode }),
        unitNet: line.unitNet,
        taxBasisPoints: parsePositionBasisPoints(line.taxRate),
        ...(line.discount.trim() && {
          discountBasisPoints: parsePositionBasisPoints(line.discount),
        }),
        ...(line.priceSource && { priceSource: line.priceSource }),
        ...(kind === "stock" && { itemId: sourceId }),
        ...((kind === "article" || kind === "bundle") && {
          articleId: sourceId,
        }),
        ...(kind === "bundle" &&
          line.location && { setLocation: line.location }),
        ...(line.articleName !== undefined && {
          articleName: line.articleName,
        }),
        ...(line.salesDescription !== undefined && {
          salesDescription: line.salesDescription,
        }),
        ...(line.localizedTexts !== undefined && {
          localizedTexts: line.localizedTexts,
        }),
      };
    }),
  });
}

function sameValues(left: unknown, right: unknown) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function changes(
  input: SalesOrderDraftInput,
  saved: SalesOrderDraftView,
): SalesOrderDraftPatch {
  // Compare only editable values, using the same normalized schema order
  // for both sides. Server-derived amounts and frozen catalog data stay out.
  const baseline = salesOrderDraftView.parse(saved);
  const previous = draftInput(input.id, formValues(baseline));
  if (!previous.success) throw previous.error;
  const before = previous.data;
  const previousLines = new Map(before.lines.map((line) => [line.id, line]));
  const lines = input.lines.map((line) =>
    line.discountBasisPoints === undefined &&
    previousLines.get(line.id)?.discountBasisPoints !== undefined
      ? salesOrderDraftLine.parse({ ...line, discountBasisPoints: 0 })
      : line,
  );
  return {
    expectedVersion: baseline.version,
    ...(input.customerId !== before.customerId && {
      customerId: input.customerId,
    }),
    ...(input.currency !== before.currency && { currency: input.currency }),
    ...(input.promisedDeliveryOn !== before.promisedDeliveryOn && {
      promisedDeliveryOn: input.promisedDeliveryOn ?? null,
    }),
    ...(!sameValues(input.address, before.address) && {
      address: input.address,
    }),
    ...(!sameValues(lines, before.lines) && { lines }),
  };
}

function draftValidationIssue(path: PropertyKey[], L: Localize): Issue {
  const [field, index, lineField] = path;
  switch (field) {
    case "customerId":
      return {
        message: L("Wähle einen Kunden.", "Choose a customer."),
        fieldId: salesOrderDraftStudioFieldIds.customerId,
        controlId: draftFieldInputId("customerId"),
      };
    case "currency":
      return {
        message: L("Wähle eine Währung.", "Choose a currency."),
        fieldId: salesOrderDraftStudioFieldIds.currency,
        controlId: draftFieldInputId("currency"),
      };
    case "promisedDeliveryOn":
      return {
        message: L(
          "Prüfe den zugesagten Liefertermin.",
          "Check the promised delivery date.",
        ),
        fieldId: salesOrderStudioFieldIds.promisedDeliveryOn,
        controlId: draftFieldInputId("promisedDeliveryOn"),
      };
    case "address":
      return {
        message:
          index === "countryCode"
            ? L(
                "Gib einen gültigen Ländercode ein, zum Beispiel DE.",
                "Enter a valid country code, such as DE.",
              )
            : L("Prüfe die Rechnungsanschrift.", "Check the billing address."),
        componentId: salesOrderDraftAddressEditorId,
        controlId:
          typeof index === "string" ? draftAddressInputId(index) : undefined,
      };
    case "lines":
      return {
        message:
          typeof index === "number"
            ? L(
                `Prüfe die Angaben in Position ${index + 1}.`,
                `Check the details on line ${index + 1}.`,
              )
            : L(
                "Füge mindestens eine gültige Position hinzu.",
                "Add at least one valid line.",
              ),
        componentId: salesOrderDraftLineEditorId,
        controlId:
          typeof index === "number" && typeof lineField === "string"
            ? draftLineInputId(index, lineField)
            : undefined,
      };
    default:
      return {
        message: L("Prüfe die Angaben im Entwurf.", "Check the draft details."),
      };
  }
}

export function OrderDraftRoute({
  id,
  workId,
  canWrite,
  resume,
  initialCustomerId,
  quick = false,
  directSale = false,
}: {
  id?: string;
  workId?: string;
  initialCustomerId?: string;
  canWrite: boolean;
  resume: boolean;
  quick?: boolean;
  directSale?: boolean;
}) {
  const { locale, project } = useWorkspace();
  const { hrefOf } = useShell();
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const base = `${financePath(project.id)}/sales`;
  const contextPath = canWrite ? `${base}/context` : null;
  const recordPath =
    canWrite && id ? `${base}/order-drafts/${encodeURIComponent(id)}` : null;
  const context = useResource<OfferContext>(contextPath);
  const record = useResource<SalesOrderDraftView>(recordPath);
  const catalogPath = canWrite ? `${base}/line-catalog` : null;
  const catalog = useResource<OrderPositionCatalog>(catalogPath);
  const lineCatalog =
    catalog.path === catalogPath && !catalog.error ? catalog.data : null;
  const [initial, setInitial] = useState<{
    context: OfferContext;
    record: SalesOrderDraftView | null;
  } | null>(null);
  const error =
    (recordPath && record.errorPath === recordPath ? record.error : null) ??
    (contextPath && context.errorPath === contextPath ? context.error : null);
  const loadedContext = context.path === contextPath ? context.data : null;
  const loadedRecord = record.path === recordPath ? record.data : null;

  if (canWrite && !initial && loadedContext && (!id || loadedRecord)) {
    setInitial({ context: loadedContext, record: loadedRecord });
  }
  if (initial) {
    return (
      <OrderDraftEditor
        workKey={
          id
            ? `order:${id}`
            : `order:new:${workId ?? (directSale ? "immediate" : "direct")}`
        }
        workId={workId}
        directSale={id ? initial.record?.immediateSale === true : directSale}
        base={base}
        canWrite={canWrite}
        initialRecord={initial.record}
        initialCustomerId={
          !id &&
          initial.context.customers.some(
            ({ customerId }) => customerId === initialCustomerId,
          )
            ? initialCustomerId
            : undefined
        }
        customers={loadedContext?.customers ?? initial.context.customers}
        refreshCustomers={context.refresh}
        refreshCatalog={catalog.refresh}
        currencyDecimals={initial.context.settings.currencyDecimals}
        catalog={lineCatalog ?? emptyCatalog}
        resume={resume}
        quick={quick}
      />
    );
  }
  if (
    directSale &&
    id &&
    canWrite &&
    error &&
    [404, 409].includes(error.status)
  ) {
    return (
      <Alert>
        <AppLink
          className="text-link"
          href={
            hrefOf("sales-record") +
            "?" +
            new URLSearchParams({
              kind: "order",
              id,
              ...(resume && { [salesOrdersResume]: "1" }),
            })
          }
        >
          {L("Direktverkauf öffnen", "Open direct sale")}
        </AppLink>
      </Alert>
    );
  }
  const denied = !canWrite || (error && [401, 403, 404].includes(error.status));
  if (denied) {
    return (
      <Alert>
        {L(
          "Dieser Auftragsentwurf ist für dich nicht bearbeitbar.",
          "You cannot edit this order draft.",
        )}
      </Alert>
    );
  }
  if (error) {
    return (
      <Alert kind="error">
        <p>
          {L(
            "Der Auftragsentwurf konnte nicht geladen werden.",
            "The order draft could not be loaded.",
          )}
        </p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            context.refresh();
            record.refresh();
          }}
        >
          {L("Erneut versuchen", "Try again")}
        </Button>
      </Alert>
    );
  }
  return (
    <Loading
      label={L("Auftragsentwurf wird geladen …", "Loading order draft…")}
    />
  );
}

function OrderDraftEditor({
  workKey,
  workId,
  directSale,
  base,
  canWrite,
  initialRecord,
  initialCustomerId,
  customers,
  currencyDecimals,
  catalog,
  resume,
  quick,
  refreshCustomers,
  refreshCatalog,
}: {
  workKey: string;
  workId?: string;
  directSale: boolean;
  base: string;
  canWrite: boolean;
  initialRecord: SalesOrderDraftView | null;
  initialCustomerId?: string;
  customers: OfferContext["customers"];
  currencyDecimals: OfferContext["settings"]["currencyDecimals"];
  catalog: OrderPositionCatalog;
  resume: boolean;
  quick: boolean;
  refreshCustomers: () => void;
  refreshCatalog: () => void;
}) {
  const { project, locale } = useWorkspace();
  const { hrefOf, features } = useShell();
  const router = useRouter();
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const work = useSalesWork();
  const view = quick ? salesOrderQuickStudioView : salesOrderDetailStudioView;
  const standardLayout = quick
    ? salesOrderQuickDraftStandardLayout
    : salesOrderDraftStandardLayout;
  const [saved, setSaved] = useWorkDraft(workKey, "saved", initialRecord);
  const [baseline, setBaseline] = useWorkDraft(workKey, "baseline", () => {
    const header = formValues(initialRecord);
    return initialRecord || !initialCustomerId
      ? header
      : { ...header, customerId: initialCustomerId };
  });
  const [values, setValues] = useWorkDraft(workKey, "values", baseline);
  const [processKind, setProcessKind] = useWorkDraft<SalesProcessKind | "">(
    workKey,
    "processKind",
    "",
  );
  const processProfiles = useSalesProcessProfiles(
    canWrite && !saved && !directSale,
  );
  const processChoices = orderProcessChoices(
    processProfiles.data?.profiles ?? [],
    directSale,
  );
  const [saving, setSaving] = useWorkDraft(workKey, "saving", false);
  const [conflict, setConflict] = useWorkDraft(workKey, "conflict", false);
  const [issue, setIssue] = useWorkDraft<Issue | undefined>(
    workKey,
    "issue",
    undefined,
  );
  const [addedCustomers, setAddedCustomers] = useWorkDraft<
    OfferContext["customers"]
  >(workKey, "addedCustomers", []);
  const customerChoices = [
    ...customers,
    ...addedCustomers.filter(
      (option) =>
        !customers.some(
          (customer) => customer.customerId === option.customerId,
        ),
    ),
  ];
  const [notice, setNotice] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const customerSelect = useRef<HTMLSelectElement>(null);
  const summary = useRef<HTMLDivElement>(null);
  const [createId] = useWorkDraft(
    workKey,
    "requestId",
    () => workId ?? crypto.randomUUID(),
  );
  const registered = useRef(false);
  const dirty = !sameValues(values, baseline) || (!saved && processKind !== "");
  const mode = saved ? "edit" : "create";
  const terms = values.lines.map((line) => {
    const amounts = parsePositionTerms(line, currencyDecimals[values.currency]);
    return amounts && { ...amounts, ...positionQuoteReference(line) };
  });
  const totalsInput =
    salesLineTotalsInput.safeParse({
      currency: values.currency,
      orderId: saved?.id,
      lines: terms,
    }).data ?? null;
  const calculation = useSalesPositionQuote(base, totalsInput);

  useEffect(() => {
    heading.current?.focus();
  }, []);
  const tabTitle =
    saved?.reference ??
    (directSale
      ? L("Neuer Direktverkaufsentwurf", "New direct sale draft")
      : L("Neuer Auftragsentwurf", "New order draft"));
  const quickHref = saved
    ? `${hrefOf("sales-orders")}?quickDraft=${encodeURIComponent(saved.id)}&${salesOrdersResume}=1`
    : undefined;
  const tabHref = orderDraftHref(
    hrefOf("sales-record"),
    saved ? "edit" : "create",
    saved?.id,
    resume,
    saved ? undefined : workId,
    directSale,
  );
  useEffect(() => {
    if (
      !canWrite ||
      (registered.current && !work.tabs().some((tab) => tab.key === workKey))
    )
      return;
    registered.current = true;
    work.remember({
      key: workKey,
      title: tabTitle,
      href: tabHref,
      dirty,
      saving,
    });
  }, [work, workKey, tabTitle, tabHref, canWrite, dirty, saving]);

  function change(patch: Partial<DraftState>) {
    setValues((current) => ({ ...current, ...patch }));
    if (!conflict) setIssue(undefined);
    setNotice("");
  }

  function showIssue(next: Issue) {
    setNotice("");
    setIssue(next);
    requestAnimationFrame(() => {
      if (!next.componentId && !next.fieldId) summary.current?.focus();
    });
  }

  function accept(record: SalesOrderDraftView) {
    setSaved(record);
    setProcessKind("");
    const next = formValues(record);
    setBaseline(next);
    setValues(next);
    setConflict(false);
    setIssue(undefined);
  }

  async function save(): Promise<SalesOrderDraftView | null> {
    if (!canWrite || work.read(workKey, "saving", false) || conflict)
      return null;
    const result = draftInput(
      createId,
      values,
      directSale,
      !saved ? processKind : undefined,
    );
    if (!result.success) {
      showIssue(draftValidationIssue(result.error.issues[0]?.path ?? [], L));
      return null;
    }
    const input = result.data;
    const decimals = currencyDecimals[input.currency];
    if (decimals === undefined) {
      showIssue(draftValidationIssue(["currency"], L));
      return null;
    }
    const invalidPrice = terms.findIndex((line) => line === null);
    if (invalidPrice !== -1) {
      showIssue({
        message: L(
          `Gib für Position ${invalidPrice + 1} einen positiven Nettostückpreis ein.`,
          `Enter a positive net unit price on line ${invalidPrice + 1}.`,
        ),
        componentId: salesOrderDraftLineEditorId,
        controlId: draftLineInputId(invalidPrice, "unitNet"),
      });
      return null;
    }
    setSaving(true);
    setIssue(undefined);
    setNotice("");
    try {
      const endpoint = `${base}/order-drafts`;
      const update = saved ? changes(input, saved) : null;
      const response =
        saved && update
          ? Object.keys(update).length === 1
            ? saved
            : await patch<SalesOrderDraftView>(
                `${endpoint}/${saved.id}`,
                update,
              )
          : await post<SalesOrderDraftView>(endpoint, input);
      accept(response);
      setNotice(L("Entwurf gespeichert.", "Draft saved."));
      return response;
    } catch (error) {
      const quantityError =
        error instanceof ApiError && salesUnitError(error.code, locale);
      if (quantityError) {
        showIssue({
          message: quantityError,
          componentId: salesOrderDraftLineEditorId,
        });
      } else if (
        error instanceof ApiError &&
        error.code === "SALES_ORDER_DRAFT_CONFLICT"
      ) {
        setConflict(true);
        showIssue({
          message: L(
            "Der Auftragsentwurf wurde inzwischen geändert. Deine Eingaben sind weiterhin vorhanden.",
            "The order draft changed in the meantime. Your edits are still here.",
          ),
        });
      } else if (
        error instanceof ApiError &&
        error.code === "PRICE_DISCOUNT_INVALID"
      ) {
        showIssue({
          message: L(
            "Senke den Rabatt. Der rabattierte Nettostückpreis muss größer als null bleiben.",
            "Reduce the discount. The discounted net unit price must remain positive.",
          ),
          componentId: salesOrderDraftLineEditorId,
        });
      } else if (
        error instanceof ApiError &&
        error.code.startsWith("SALES_PROCESS_")
      ) {
        showIssue({
          message: L(
            "Das Prozessprofil passt nicht zu den Positionen oder ist in diesem Projekt nicht verfügbar.",
            "The process profile is not available for these lines or in this project.",
          ),
        });
      } else {
        const denied =
          error instanceof ApiError && [401, 403, 404].includes(error.status);
        showIssue({
          message: denied
            ? L(
                "Der Auftrag kann mit deinen aktuellen Rechten nicht gespeichert werden. Deine Eingaben sind weiterhin vorhanden.",
                "Your current access cannot save this order. Your edits are still here.",
              )
            : L(
                "Der Entwurf konnte nicht gespeichert werden. Deine Eingaben sind weiterhin vorhanden.",
                "The draft could not be saved. Your edits are still here.",
              ),
        });
      }
      return null;
    } finally {
      setSaving(false);
    }
  }

  useEffect(() =>
    canWrite
      ? work.attachSave(workKey, async () => Boolean(await save()))
      : undefined,
  );
  useEffect(() => {
    if (
      initialRecord &&
      saved &&
      initialRecord.version > saved.version &&
      !dirty &&
      !saving &&
      !conflict
    )
      accept(initialRecord);
  });

  function discard() {
    setValues(baseline);
    setProcessKind("");
    if (!conflict) setIssue(undefined);
    setNotice("");
  }

  const unavailable = L(
    "Dieser Auftragsentwurf ist für dich nicht bearbeitbar.",
    "You cannot edit this order draft.",
  );
  const transition = useRecordTransition({
    dirty,
    saving,
    save: async () => Boolean(await save()),
    discard,
    locale,
    preserveDraftOnHref: quick ? tabHref : quickHref,
    preserveDraftOnAuxiliaryPath: quick ? hrefOf("sales-record") : undefined,
    saveBlockReason: !canWrite
      ? unavailable
      : conflict
        ? L(
            "Für diesen Entwurf gibt es inzwischen eine neuere Fassung.",
            "A newer version of this draft is available.",
          )
        : undefined,
  });

  async function reload() {
    if (!saved || work.read(workKey, "saving", false) || !canWrite) return;
    setSaving(true);
    try {
      accept(
        await api<SalesOrderDraftView>(`${base}/order-drafts/${saved.id}`),
      );
      setNotice(L("Aktuelle Entwurfsfassung geladen.", "Latest draft loaded."));
    } catch {
      showIssue({
        message: L(
          "Die aktuelle Entwurfsfassung konnte nicht geladen werden.",
          "The latest draft could not be loaded.",
        ),
      });
    } finally {
      setSaving(false);
    }
  }

  const studio = useErpStudioLayout(
    project.id,
    canWrite && features?.studioSalesWorkspaces === true,
    view,
    locale,
    standardLayout,
  );
  const fallback = useMemo(
    () => standardLayout(locale),
    [locale, standardLayout],
  );
  const layout =
    studio.layout && canUseSalesOrderDraftStudioLayout(studio.layout, mode)
      ? studio.layout
      : fallback;
  const access: StudioAccess = {
    view,
    mode,
    canRead: (field) => canWrite && field.readPermission === "sales.read",
    canReadComponent: (component) =>
      canWrite && component.permission === "sales.write",
  };
  const navigation = useStudioNavigation({
    layout,
    locale,
    conditionSources: view.conditionSources,
    canOpen: (node) => studioNodeReachable(node, access),
    syncUrl: false,
  });

  if (!canWrite) {
    return (
      <>
        <Alert>{unavailable}</Alert>
        {transition.dialog}
      </>
    );
  }
  const title = tabTitle;
  const customerId = draftFieldInputId("customerId");
  const currencyId = draftFieldInputId("currency");
  const promisedId = draftFieldInputId("promisedDeliveryOn");
  const runtime = (
    <StudioLayoutRuntime
      {...access}
      layout={layout}
      locale={locale}
      navigation={navigation}
      errorFieldId={issue?.fieldId}
      errorComponentId={issue?.componentId}
      errorFocusId={issue?.controlId}
      canWrite={(field) => canWrite && field.writePermission === "sales.write"}
      renderField={(node, field, editable) => {
        const label = node.label ?? field.label[locale];
        if (field.id === salesOrderStudioFieldIds.promisedDeliveryOn)
          return (
            <label className={styles.field} htmlFor={promisedId}>
              {label}
              <Input
                id={promisedId}
                type="date"
                disabled={saving || !editable}
                value={values.promisedDeliveryOn}
                aria-invalid={issue?.controlId === promisedId || undefined}
                onChange={(event) =>
                  change({ promisedDeliveryOn: event.currentTarget.value })
                }
              />
            </label>
          );
        const fieldId =
          field.id === salesOrderDraftStudioFieldIds.customerId
            ? customerId
            : currencyId;
        if (fieldId === customerId)
          return (
            <div className="work-stack min-w-0">
              <label className={styles.field} htmlFor={customerId}>
                {label}
                <select
                  className="input"
                  id={customerId}
                  ref={customerSelect}
                  required
                  disabled={saving || !editable}
                  value={values.customerId}
                  aria-invalid={issue?.controlId === customerId || undefined}
                  onChange={(event) =>
                    change({ customerId: event.currentTarget.value })
                  }
                >
                  <option value="">
                    {L("Kunden wählen", "Choose customer")}
                  </option>
                  {customerChoices.map(
                    ({ customerId, name, formattedNumber, number }) => (
                      <option key={customerId} value={customerId}>
                        {name} · {formattedNumber ?? number}
                      </option>
                    ),
                  )}
                  {saved &&
                    !customerChoices.some(
                      ({ customerId }) => customerId === saved.customerId,
                    ) && (
                      <option value={saved.customerId}>
                        {saved.customerName}
                      </option>
                    )}
                </select>
                {node.helpText && (
                  <small className="field-hint">{node.helpText}</small>
                )}
              </label>
              <ContextualCustomerCreate
                selectionRef={customerSelect}
                disabled={saving || !editable}
                onSelected={(customer) => {
                  setAddedCustomers((previous) =>
                    previous.some(
                      (option) => option.customerId === customer.customerId,
                    )
                      ? previous
                      : [...previous, customer],
                  );
                  change({ customerId: customer.customerId });
                  refreshCustomers();
                }}
              />
            </div>
          );
        return (
          <label className={styles.field} htmlFor={currencyId}>
            {label}
            <select
              className="input"
              id={currencyId}
              required
              disabled={saving || !editable}
              value={values.currency}
              aria-invalid={issue?.controlId === currencyId || undefined}
              onChange={(event) => {
                const parsed = salesOrderDraftCurrency.safeParse(
                  event.currentTarget.value,
                );
                if (parsed.success) change({ currency: parsed.data });
              }}
            >
              {salesOrderDraftCurrency.options.map((currency) => (
                <option key={currency}>{currency}</option>
              ))}
            </select>
            {node.helpText && (
              <small className="field-hint">{node.helpText}</small>
            )}
          </label>
        );
      }}
      renderComponent={(_node, component) => {
        if (component.id === salesOrderDraftAddressEditorId)
          return (
            <OrderDraftAddress
              address={values.address}
              invalidId={issue?.controlId}
              disabled={saving}
              L={L}
              onChange={(address) => change({ address })}
            />
          );
        if (component.id === salesOrderDraftLineEditorId)
          return (
            <div className="work-stack min-w-0">
              <SalesPositionQuantityError
                code={calculation.current?.errorCode}
                locale={locale}
              />
              <OrderDraftLines
                decimals={currencyDecimals[values.currency]}
                quote={calculation.quote}
                totals={
                  <SalesPositionTotals
                    calculation={calculation}
                    locale={locale}
                    compact
                  />
                }
                locale={locale}
                lines={values.lines}
                catalog={catalog}
                invalidId={issue?.controlId}
                disabled={saving}
                L={L}
                onCatalogChanged={refreshCatalog}
                onChange={(lines) => change({ lines })}
              />
            </div>
          );
        if (component.id === salesOrderDraftTotalsId)
          return (
            <SalesPositionTotals calculation={calculation} locale={locale} />
          );
        return null;
      }}
    />
  );
  return (
    <form
      className="work-stack min-w-0"
      data-testid="sales-order-draft"
      noValidate
      aria-label={
        directSale
          ? L("Direktverkaufsentwurf", "Direct sale draft")
          : L("Auftragsentwurf", "Order draft")
      }
      onSubmit={(event) => {
        event.preventDefault();
        const origin = window.location.pathname + window.location.search;
        void save().then((result) => {
          if (!result || saved) return;
          work.close(workKey);
          work.remember({
            key: `order:${result.id}`,
            title: result.reference,
            href: orderDraftHref(
              hrefOf("sales-record"),
              "edit",
              result.id,
              resume,
              undefined,
              directSale,
            ),
          });
          const params = new URLSearchParams({ kind: "order", id: result.id });
          if (resume) params.set(salesOrdersResume, "1");
          if (window.location.pathname + window.location.search === origin)
            router.replace(`${hrefOf("sales-record")}?${params}`);
        });
      }}
    >
      <div className={styles.actions}>
        <h2 ref={heading} tabIndex={-1} className="break-all font-semibold">
          {title}
        </h2>
        <Badge>{L("Entwurf", "Draft")}</Badge>
        {directSale && <Badge>{L("Direktverkauf", "Direct sale")}</Badge>}
        {quick && saved?.customerName && <span>{saved.customerName}</span>}
        <Button
          type="submit"
          disabled={saving || conflict || Boolean(saved && !dirty)}
        >
          <Save size={16} aria-hidden="true" />
          {L("Entwurf speichern", "Save draft")}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={!dirty || saving}
          onClick={discard}
        >
          {L("Änderungen verwerfen", "Discard changes")}
        </Button>
        {directSale && saved && !dirty && !saving && !conflict && (
          <Button asChild size="sm" variant="outline">
            <AppLink
              href={
                hrefOf("sales-record") +
                "?" +
                new URLSearchParams({
                  kind: "order",
                  id: saved.id,
                  ...(resume && { [salesOrdersResume]: "1" }),
                })
              }
            >
              {L("Direktverkauf öffnen", "Open direct sale")}
            </AppLink>
          </Button>
        )}
        {quick && saved && (
          <Button asChild size="sm" variant="outline">
            <AppLink href={tabHref}>
              <ExternalLink size={16} aria-hidden="true" />
              {L("Vollansicht bearbeiten", "Open full editor")}
            </AppLink>
          </Button>
        )}
        {!quick && quickHref && (
          <Button asChild size="sm" variant="outline">
            <AppLink href={quickHref}>
              {L("Schnellbearbeitung öffnen", "Open quick editor")}
            </AppLink>
          </Button>
        )}
        <ErpStudioLayoutTools
          projectId={project.id}
          locale={locale}
          viewKey={view.key}
          returnTo={query ? `${pathname}?${query}` : pathname}
          active={studio.active}
        />
        {features?.studioSalesWorkspaces === true && (
          <StudioProfilePicker projectId={project.id} locale={locale} />
        )}
        {quick && <MasterDetailControls />}
      </div>
      {!saved && processChoices.length > 0 && (
        <OrderProcessSelection
          choices={processChoices}
          value={processKind}
          automatic
          disabled={saving}
          onChange={(kind) => {
            setProcessKind(kind);
            if (!conflict) setIssue(undefined);
            setNotice("");
          }}
        />
      )}
      {saved?.processProfile && (
        <div className="work-stack min-w-0">
          <OrderProcessStatus profile={saved.processProfile} locale={locale} />
          <div className="work-inline">
            <OrderProcessActions
              profile={saved.processProfile}
              orderId={saved.id}
              expectedVersion={saved.version}
              directSale={directSale}
              disabled={dirty || saving || conflict}
              onChanged={() => void reload()}
            />
            {saved.processProfile.canChange && dirty && (
              <span className="muted text-sm">
                {L(
                  "Speichere oder verwirf deine Änderungen vor dem Profilwechsel.",
                  "Save or discard your edits before changing profiles.",
                )}
              </span>
            )}
          </div>
        </div>
      )}
      {saved?.discountApproval && (
        <div className="work-stack min-w-0">
          <DiscountApprovalStatus
            approval={saved.discountApproval}
            locale={locale}
          />
          <DiscountApprovalControls
            approval={saved.discountApproval}
            disabled={dirty || saving || conflict}
            onRequested={() => void reload()}
            onRefresh={() => void reload()}
          />
        </div>
      )}
      {(issue || conflict) && (
        <div ref={summary} tabIndex={-1}>
          {issue && <Alert kind="error">{issue.message}</Alert>}
          {conflict && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={saving}
              onClick={() => transition.run(() => void reload())}
            >
              {L("Aktuelle Fassung laden", "Load latest version")}
            </Button>
          )}
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
      {quick ? (
        runtime
      ) : (
        <RecordWorkspace navigation={navigation.rail}>
          {runtime}
        </RecordWorkspace>
      )}
      {transition.dialog}
    </form>
  );
}
