"use client";

import { useMemo } from "react";
import dynamic from "next/dynamic";
import { Button, Loading } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { useShell } from "@/platform/shell/shell-context";
import { accessReaches, moduleUsable } from "@/platform/shell/routes";
import { AppLink } from "@/platform/ui/app-link";
import { useErpStudioLayout } from "@/platform/studio/erp-layout";
import {
  StudioLayoutRuntime,
  studioNodeReachable,
  useStudioNavigation,
} from "@/platform/studio/layout-runtime";
import {
  findStudioField,
  type StudioAccess,
} from "@/platform/studio/layout-navigation";
import {
  studioFieldVisible,
  type StudioComplexComponent,
  type StudioField,
} from "../../../../../packages/studio/src/layout";
import {
  customerDetailStandardLayout,
  customerDetailStudioView,
  customerQuickStandardLayout,
  customerQuickStudioView,
  customerStudioComponentIds as componentIds,
  customerStudioFieldIds,
  type CustomerStudioField,
} from "../../../../../packages/studio/src/sales-customer";
import type { Customer, RenderCustomerField } from "./customer-profile";

const SalesHistory = dynamic(
  () =>
    import("../crm/partner-sales-history").then(
      (module) => module.PartnerSalesHistory,
    ),
  { loading: () => <Loading /> },
);
const FinanceHistory = dynamic(
  () =>
    import("../crm/partner-finance-history").then(
      (module) => module.PartnerFinanceHistory,
    ),
  { loading: () => <Loading /> },
);
const LogisticsHistory = dynamic(
  () =>
    import("../crm/partner-logistics-history").then(
      (module) => module.PartnerLogisticsHistory,
    ),
  { loading: () => <Loading /> },
);
const ChangeHistory = dynamic(
  () =>
    import("../crm/partner-change-history").then(
      (module) => module.PartnerChangeHistory,
    ),
  { loading: () => <Loading /> },
);

const summarySection = new Map([
  ["website", "website"],
  ["groupId", "groupId"],
  ["territoryId", "territoryId"],
  ["assignedEmployeeUserId", "assignedEmployeeUserId"],
  ["payment-method", "defaultPaymentMethodId"],
  ["payment-term", "defaultPaymentTermId"],
] as const);

export function customerStudioErrorField(nativeControl: string) {
  const name = summarySection.get(
    nativeControl as Parameters<typeof summarySection.get>[0],
  );
  return name ? customerStudioFieldIds[name] : undefined;
}

export type CustomerStudioIssue = { fieldId: string; attempt: number };

export function useCustomerStudio({
  selected,
  full,
  enabled,
  write,
  owner,
  editing,
  issue,
}: {
  selected: Customer | null;
  full: boolean;
  enabled: boolean;
  write: boolean;
  owner: boolean;
  editing: boolean;
  issue: CustomerStudioIssue | null;
}) {
  const { project, locale } = useWorkspace();
  const { modules, hrefOf, partnerOverview: PartnerOverview } = useShell();
  const view = full ? customerDetailStudioView : customerQuickStudioView;
  const standard = full
    ? customerDetailStandardLayout
    : customerQuickStandardLayout;
  const state = useErpStudioLayout(
    project.id,
    enabled && Boolean(selected),
    view,
    locale,
    standard,
  );
  const access = useMemo<StudioAccess>(() => {
    const allowed = (id: string, role: "editor" | "owner" = "editor") => {
      const module = modules.find((item) => item.id === id);
      return Boolean(
        module && moduleUsable(module) && accessReaches(module.access, role),
      );
    };
    return {
      view,
      mode: editing && write ? "edit" : "view",
      canRead: (field) => field.readPermission === "sales.read",
      canReadComponent: (component) => {
        switch (component.permission) {
          case "sales.read":
            return allowed("sales");
          case "finance.read":
            return allowed("finance");
          case "logistics.read":
            return allowed("logistics");
          case "crm.read":
            return (
              allowed("crm") &&
              (component.id === componentIds.communication ||
                Boolean(PartnerOverview))
            );
          case "crm.partner.audit.read":
          case "crm.partner.tax.manage":
            return allowed("crm", "owner");
          default:
            return false;
        }
      },
    };
  }, [modules, PartnerOverview, view, editing, write]);

  const errorLeaf =
    issue && state.layout
      ? findStudioField(state.layout.nodes, issue.fieldId)?.at(-1)
      : null;
  const errorDefinition =
    issue && view.fields.find((field) => field.id === issue.fieldId);
  const repair = Boolean(
    issue &&
    state.layout &&
    (!errorDefinition ||
      errorLeaf?.kind !== "field" ||
      !studioFieldVisible(errorDefinition, errorLeaf, access.mode) ||
      !studioNodeReachable(errorLeaf, access)),
  );
  const layout = useMemo(
    () => (repair ? standard(locale) : state.layout),
    [repair, standard, locale, state.layout],
  );
  const navigation = useStudioNavigation({
    layout,
    locale,
    errorFieldId: issue?.fieldId,
    canOpen: (node) => studioNodeReachable(node, access),
    syncUrl: full,
  });

  function renderComponent(component: StudioComplexComponent) {
    if (!selected) return null;
    const partnerId = selected.partnerId;
    switch (component.id) {
      case componentIds.partner:
      case componentIds.addresses:
      case componentIds.contacts:
        return (
          PartnerOverview && (
            <PartnerOverview
              partnerId={partnerId}
              sections={[
                component.id === componentIds.addresses
                  ? "addresses"
                  : component.id === componentIds.contacts
                    ? "contacts"
                    : "identity",
              ]}
            />
          )
        );
      case componentIds.salesHistory:
        return <SalesHistory partnerId={partnerId} collapsible={false} />;
      case componentIds.financeHistory:
        return (
          <FinanceHistory partnerId={partnerId} showAccountingNumbers={false} />
        );
      case componentIds.logisticsHistory:
        return <LogisticsHistory partnerId={partnerId} />;
      case componentIds.changeHistory:
        return <ChangeHistory partnerId={partnerId} />;
      case componentIds.communication:
      case componentIds.taxIdentifiers: {
        const tax = component.id === componentIds.taxIdentifiers;
        const section = tax ? "tax" : "customer_internal";
        return (
          <Button asChild size="sm" variant="outline">
            <AppLink
              prefetch={false}
              href={`${hrefOf("crm-partners")}?${new URLSearchParams({ partner: partnerId, section })}`}
            >
              {tax
                ? locale === "de"
                  ? "Steuerinformationen in CRM öffnen"
                  : "Open tax information in CRM"
                : locale === "de"
                  ? "Kundennotizen in CRM öffnen"
                  : "Open customer notes in CRM"}
            </AppLink>
          </Button>
        );
      }
      default:
        return null;
    }
  }

  function canWrite(field: StudioField) {
    return field.writePermission === "sales.settings"
      ? owner && write
      : field.writePermission === "sales.write" && write;
  }

  return {
    active: state.active,
    layout,
    viewKey: view.key,
    rail: navigation.rail,
    loading: state.loading,
    repair,
    render: layout
      ? (render: RenderCustomerField) => (
          <StudioLayoutRuntime
            key={`${view.key}:${selected?.id}`}
            {...access}
            layout={layout}
            locale={locale}
            navigation={navigation}
            errorFieldId={issue?.fieldId}
            errorFocusId={issue ? String(issue.attempt) : undefined}
            canWrite={canWrite}
            renderField={(node, field, editable) =>
              render(
                field.binding as CustomerStudioField,
                {
                  label: node.label ?? field.label[locale],
                  helpText: node.helpText ?? field.helpText?.[locale],
                },
                editable,
              )
            }
            renderComponent={(_node, component) => renderComponent(component)}
          />
        )
      : undefined,
  };
}
