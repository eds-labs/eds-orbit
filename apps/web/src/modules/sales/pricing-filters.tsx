"use client";

import { useState } from "react";
import {
  PricingReferenceChooser,
  RecordChooser,
} from "@/components/erp/sales-pricing-editors";
import { Alert, Button, Input, Select } from "@/components/ui/primitives";
import { DateField } from "@/components/ui/date-field";
import { FormActions } from "@/platform/ui/layout-patterns";
import { useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import type { SalesPricingDraftRevision } from "../../../../../packages/schemas/src/sales-pricing-drafts";
import { salesPriceRuleQuery } from "../../../../../packages/schemas/src/sales-pricing";

type L10n = (de: string, en: string) => string;

type Filters = Record<string, string>;

export function PricingFilters({
  projectId,
  locale,
  L,
  conditions,
  canReadConditions,
  subjectFixed,
  listFixed,
  applied,
  onApply,
}: {
  projectId: string;
  locale: "de" | "en";
  L: L10n;
  conditions: boolean;
  canReadConditions: boolean;
  subjectFixed: boolean;
  listFixed: boolean;
  applied: Filters;
  onApply: (fields: Filters) => void;
}) {
  const inventoryModule = useShell().modules.find(
    ({ id }) => id === "inventory",
  );
  const inventory = Boolean(inventoryModule?.enabled);
  const scope = `/projects/${projectId}`;
  const pricing = scope + "/sales/pricing";
  const [values, setValues] = useState<Filters>(applied);
  const [opened, setOpened] = useState(false);
  const [error, setError] = useState(false);
  const categoryPath =
    opened && inventory ? `${scope}/inventory/articles?pageSize=1` : null;
  const categories = useResource<{
    categories: { id: string; name: string }[];
  }>(categoryPath);
  const categoryValues =
    categories.path === categoryPath ? (categories.data?.categories ?? []) : [];
  const change = (key: string, value: string) => {
    setValues((current) => ({ ...current, [key]: value }));
    setError(false);
  };
  const text = (key: string, label: string, type = "text", maxLength = 120) =>
    type === "date" ? (
      <DateField
        label={label}
        density="compact"
        locale={locale}
        value={values[key] ?? ""}
        onChange={(event) => change(key, event.currentTarget.value)}
      />
    ) : (
      <label className="grid min-w-0 gap-ods-4">
        {label}
        <Input
          type={type}
          maxLength={maxLength}
          value={values[key] ?? ""}
          onChange={(event) => change(key, event.target.value)}
        />
      </label>
    );
  return (
    <details
      className="my-[var(--ods-space-16)] min-w-0 rounded-ods-control border border-border p-[var(--ods-space-12)]"
      onToggle={(event) => setOpened(event.currentTarget.open)}
    >
      <summary className="cursor-pointer [font-weight:var(--ods-weight-medium)]">
        {L("Weitere Preisfilter", "More price filters")}
      </summary>
      {opened && (
        <form
          className="mt-[var(--ods-space-12)] grid gap-ods-12"
          onSubmit={(event) => {
            event.preventDefault();
            const fields = Object.fromEntries(
              Object.entries(values).flatMap(([key, value]) =>
                value.trim() ? [[key, value.trim()]] : [],
              ),
            );
            const valid =
              salesPriceRuleQuery.safeParse(fields).success &&
              (!fields.recordedFrom ||
                !fields.recordedUntil ||
                fields.recordedFrom <= fields.recordedUntil);
            if (!valid) {
              setError(true);
              return;
            }
            onApply(fields);
          }}
        >
          <div className="grid min-w-0 gap-ods-12 md:grid-cols-2 xl:grid-cols-3">
            {inventory &&
              text("q", L("Artikelname oder SKU", "Article name or SKU"))}
            <label className="grid min-w-0 gap-ods-4">
              {L("Preisstatus", "Price status")}
              <Select
                density="compact"
                className="w-full min-w-0 truncate"
                value={values.status ?? ""}
                onChange={(event) => change("status", event.target.value)}
              >
                <option value="">{L("Alle", "All")}</option>
                <option value="current">{L("Aktuell", "Current")}</option>
                <option value="future">{L("Zukünftig", "Future")}</option>
                <option value="historical">{L("Abgelaufen", "Expired")}</option>
                <option value="archived">{L("Archiviert", "Archived")}</option>
              </Select>
            </label>
            {text("unitCode", L("Einheitencode", "Unit code"), "text", 32)}
            {text(
              "channelId",
              L(
                "Autorisierte Vertriebskanal-ID",
                "Authorized sales channel ID",
              ),
              "text",
              36,
            )}
            {text(
              "recordedFrom",
              L("Revision erfasst ab", "Revision recorded from"),
              "date",
            )}
            {text(
              "recordedUntil",
              L("Revision erfasst bis", "Revision recorded until"),
              "date",
            )}
            {inventory && (
              <>
                <label className="grid min-w-0 gap-ods-4">
                  {L(
                    "Artikelkategorie und Unterkategorien",
                    "Article category and descendants",
                  )}
                  <Select
                    density="compact"
                    className="w-full min-w-0 truncate"
                    value={values.categoryId ?? ""}
                    onChange={(event) =>
                      change("categoryId", event.target.value)
                    }
                  >
                    <option value="">
                      {categories.loading
                        ? L("Lädt …", "Loading…")
                        : L("Alle", "All")}
                    </option>
                    {categoryValues.map(({ id, name }) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </Select>
                </label>
                <RecordChooser
                  L={L}
                  name={L("Artikelgruppe", "Item group")}
                  path={scope + "/inventory/item-groups"}
                  params={{ status: "active" }}
                  value={values.itemGroupId ?? ""}
                  onChange={(value) => change("itemGroupId", value)}
                />
              </>
            )}
            {!listFixed && (
              <RecordChooser
                L={L}
                name={L("Preisliste", "Price list")}
                path={pricing + "/lists"}
                value={values.listId ?? ""}
                onChange={(value) => change("listId", value)}
              />
            )}
            {conditions && !subjectFixed && (
              <RecordChooser
                L={L}
                name={L("Kundengruppe", "Customer group")}
                path={scope + "/sales/customer-groups"}
                value={values.groupId ?? ""}
                onChange={(value) => change("groupId", value)}
              />
            )}
            {canReadConditions && (
              <PricingReferenceChooser<SalesPricingDraftRevision>
                L={L}
                name={
                  conditions
                    ? L("Kundenrabattgruppe", "Customer discount group")
                    : L("Artikelrabattgruppe", "Article discount group")
                }
                path={pricing + "/drafts"}
                params={{
                  kind: conditions
                    ? "customerDiscountGroup"
                    : "articleDiscountGroup",
                  archived: "all",
                }}
                value={values.discountGroupId ?? ""}
                onChange={(value) => change("discountGroupId", value)}
                toRef={({ draftId, value }) =>
                  value.kind === "articleDiscountGroup" ||
                  value.kind === "customerDiscountGroup"
                    ? { id: draftId, code: value.code, name: value.name }
                    : null
                }
              />
            )}
          </div>
          {categories.errorPath === categoryPath && categories.error && (
            <Alert kind="error">{categories.error.message}</Alert>
          )}
          {error && (
            <Alert kind="error">
              {L(
                "Prüfe IDs, Einheit und Datumszeitraum.",
                "Check the IDs, unit, and date range.",
              )}
            </Alert>
          )}
          <FormActions>
            <Button
              variant="ghost"
              type="button"
              onClick={() => {
                setValues({});
                setError(false);
                onApply({});
              }}
            >
              {L("Preisfilter zurücksetzen", "Reset price filters")}
            </Button>
            <Button type="submit">
              {L("Preisfilter anwenden", "Apply price filters")}
            </Button>
          </FormActions>
        </form>
      )}
    </details>
  );
}
