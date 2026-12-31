"use client";

import { useMemo, type ReactNode, type RefObject } from "react";
import { DateField } from "@/components/ui/date-field";
import { Input, Select } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useShell } from "@/platform/shell/shell-context";
import { useErpStudioLayout } from "@/platform/studio/erp-layout";
import {
  studioNodeReachable,
  useStudioNavigation,
  type StudioAccess,
} from "@/platform/studio/layout-navigation";
import { StudioLayoutRuntime } from "@/platform/studio/layout-runtime";
import { RecordWorkspace } from "@/platform/ui/record-workspace";
import { salesOrderDraftCurrency } from "../../../../../packages/schemas/src/sales-order-draft";
import {
  canUseSalesOrderDraftStudioLayout,
  salesOrderDetailStudioView,
  salesOrderDraftAddressEditorId,
  salesOrderDraftCommercialTermsId,
  salesOrderDraftLineEditorId,
  salesOrderDraftStandardLayout,
  salesOrderDraftStudioFieldIds,
  salesOrderDraftTotalsId,
  salesOrderQuickDraftStandardLayout,
  salesOrderQuickStudioView,
  salesOrderStudioFieldIds,
} from "../../../../../packages/studio/src/sales-order-record";
import { walkStudioNodes } from "../../../../../packages/studio/src/layout";
import type { Localize } from "./offer-suggestions";
import styles from "./order-draft.module.css";

export const draftFieldInputId = (key: string) => `sales-order-draft-${key}`;

export function useOrderEntryLayout(
  quick: boolean,
  mode: "create" | "edit",
  canWrite: boolean,
) {
  const { project, locale } = useWorkspace();
  const { features } = useShell();
  const view = quick ? salesOrderQuickStudioView : salesOrderDetailStudioView;
  const standardLayout = quick
    ? salesOrderQuickDraftStandardLayout
    : salesOrderDraftStandardLayout;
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
  const publication =
    studio.active?.source === "published" &&
    studio.layout &&
    canUseSalesOrderDraftStudioLayout(studio.layout, mode)
      ? studio.layout
      : null;
  const layout = publication ?? fallback;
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
    viewKey: view.key,
    conditionSources: view.conditionSources,
    canOpen: (node) => studioNodeReachable(node, access),
    syncUrl: false,
  });
  const hasTermsPlacement = [...walkStudioNodes(layout.nodes)].some(
    ({ node }) =>
      node.kind === "registered" &&
      node.componentId === salesOrderDraftCommercialTermsId,
  );
  return {
    studio,
    view,
    layout,
    access,
    navigation,
    integrated: !quick && !publication,
    hasTermsPlacement,
  };
}

export function OrderEntryHeader({
  title,
  heading,
  headingId,
  primary,
  identity,
  actions,
  navigation,
  secondary,
  quick,
  directSale,
  integrated,
  L,
}: {
  title: string;
  heading: RefObject<HTMLHeadingElement | null>;
  headingId?: string;
  primary?: boolean;
  identity?: ReactNode;
  actions: ReactNode;
  navigation?: ReactNode;
  secondary?: ReactNode;
  quick?: boolean;
  directSale?: boolean;
  integrated: boolean;
  L: Localize;
}) {
  const Heading = primary ? "h1" : "h2";
  return (
    <div
      className={[
        integrated ? styles.integratedActions : styles.actions,
        !directSale && styles.entryActions,
        !directSale && quick && styles.quickEntryActions,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className={styles.draftIdentity}>
        <Heading
          id={headingId}
          ref={heading}
          tabIndex={-1}
          className={styles.draftHeading}
          title={title}
        >
          {title}
        </Heading>
        {identity}
      </div>
      {integrated && navigation && (
        <nav
          className={styles.draftBack}
          aria-label={L("Zur Übersicht", "Return to list")}
        >
          {navigation}
        </nav>
      )}
      <div className={styles.draftTools}>
        <div className={styles.saveTools}>{actions}</div>
        {secondary}
      </div>
    </div>
  );
}

export function OrderEntryWorkspace({
  integrated,
  navigation,
  children,
  process,
  L,
}: {
  integrated: boolean;
  navigation?: ReactNode;
  children: ReactNode;
  process?: { title: string; content: ReactNode };
  L: Localize;
}) {
  if (!integrated) {
    return navigation ? (
      <RecordWorkspace navigation={navigation}>{children}</RecordWorkspace>
    ) : (
      children
    );
  }
  return (
    <RecordWorkspace
      collapseContextByDefault
      navigation={
        <nav
          className={styles.orderContext}
          aria-label={L("Auftragsbereiche", "Order sections")}
        >
          <a className="text-link" href="#sales-order-primary">
            {L("Kunde und Auftragsdaten", "Customer and order details")}
          </a>
          <a className="text-link" href="#sales-order-lines">
            {L("Positionen", "Line items")}
          </a>
        </nav>
      }
    >
      <div className={styles.orderJumpTarget} id="sales-order-primary">
        {children}
      </div>
      {process && (
        <details className={styles.processDisclosure}>
          <summary>{process.title}</summary>
          <div className={styles.processDetails}>{process.content}</div>
        </details>
      )}
    </RecordWorkspace>
  );
}

type RuntimeProps = Parameters<typeof StudioLayoutRuntime>[0];

export function OrderEntryFields({
  customer,
  addresses,
  terms,
  positions,
  totals,
  currency,
  promisedDeliveryOn,
  onCurrencyChange,
  onPromisedDeliveryChange,
  integrated,
  disabled,
  invalidId,
  ...runtime
}: Omit<RuntimeProps, "renderField" | "renderComponent"> & {
  customer: (label: string, editable: boolean, help?: string) => ReactNode;
  addresses: ReactNode;
  terms: ReactNode;
  positions: ReactNode;
  totals?: ReactNode;
  currency: string;
  promisedDeliveryOn: string;
  onCurrencyChange?: (
    currency: (typeof salesOrderDraftCurrency.options)[number],
  ) => void;
  onPromisedDeliveryChange?: (date: string) => void;
  integrated: boolean;
  disabled: boolean;
  invalidId?: string;
}) {
  const locale = runtime.locale ?? "en";
  return (
    <StudioLayoutRuntime
      {...runtime}
      renderField={(node, field, editable) => {
        const label = node.label ?? field.label[locale];
        if (field.id === salesOrderDraftStudioFieldIds.customerId) {
          return customer(label, editable, node.helpText);
        }
        if (field.id === salesOrderStudioFieldIds.promisedDeliveryOn) {
          const id = draftFieldInputId("promisedDeliveryOn");
          return (
            <DateField
              id={id}
              label={label}
              locale={locale}
              fieldClassName={styles.field}
              disabled={disabled || !editable || !onPromisedDeliveryChange}
              value={promisedDeliveryOn}
              aria-invalid={invalidId === id || undefined}
              onChange={(event) =>
                onPromisedDeliveryChange?.(event.currentTarget.value)
              }
            />
          );
        }
        if (field.id !== salesOrderDraftStudioFieldIds.currency) return null;
        const id = draftFieldInputId("currency");
        return (
          <label className={styles.field} htmlFor={id}>
            {label}
            <Select
              density="compact"
              id={id}
              required
              disabled={disabled || !editable || !onCurrencyChange}
              value={currency}
              aria-invalid={invalidId === id || undefined}
              onChange={(event) => {
                const parsed = salesOrderDraftCurrency.safeParse(
                  event.currentTarget.value,
                );
                if (parsed.success) onCurrencyChange?.(parsed.data);
              }}
            >
              {!salesOrderDraftCurrency.safeParse(currency).success && (
                <option>{currency}</option>
              )}
              {salesOrderDraftCurrency.options.map((option) => (
                <option key={option}>{option}</option>
              ))}
            </Select>
            {node.helpText && (
              <small className="field-hint">{node.helpText}</small>
            )}
          </label>
        );
      }}
      renderComponent={(_node, component) => {
        switch (component.id) {
          case salesOrderDraftAddressEditorId:
            return addresses;
          case salesOrderDraftCommercialTermsId:
            return terms;
          case salesOrderDraftLineEditorId:
            return (
              <div
                className={
                  integrated ? styles.orderJumpTarget : "work-stack min-w-0"
                }
                id={integrated ? "sales-order-lines" : undefined}
              >
                {positions}
              </div>
            );
          case salesOrderDraftTotalsId:
            return integrated ? null : totals;
          default:
            return null;
        }
      }}
    />
  );
}

type OrderReferenceField = "yourReference" | "customerPurchaseOrderNumber";

export function OrderEntryReferences({
  yourReference,
  customerPurchaseOrderNumber,
  change,
  disabled,
  L,
}: Record<OrderReferenceField, string> & {
  change?: (field: OrderReferenceField, value: string) => void;
  disabled?: boolean;
  L: Localize;
}) {
  const values = { yourReference, customerPurchaseOrderNumber };
  return (
    <div className={styles.fields}>
      {(
        [
          ["yourReference", L("Ihr Zeichen", "Your reference")],
          [
            "customerPurchaseOrderNumber",
            L("Bestellnummer des Bestellers", "Customer purchase order number"),
          ],
        ] as const
      ).map(([field, label]) => (
        <label className={styles.field} key={field}>
          {label}
          <Input
            id={draftFieldInputId(field)}
            maxLength={160}
            disabled={disabled}
            readOnly={!change}
            value={values[field]}
            onChange={(event) => change?.(field, event.currentTarget.value)}
          />
        </label>
      ))}
    </div>
  );
}
