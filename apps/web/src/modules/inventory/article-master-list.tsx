"use client";

import { Disclosure } from "@/components/ui/disclosure";
import { ArticleGroupFilters } from "./article-group-filters";
import type { StudioTableFilterState } from "../../../../../packages/studio/src/table.ts";

import { useId, useState, type FormEvent } from "react";
import { Button, Input } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import type { TableColumn } from "@/platform/ui/record-workspace";
import type { ArticleColumn, ArticleRow } from "./api";
import {
  articleConditions,
  articleLifecycles,
  articleMasterColumns,
  articleQualities,
  articleTypes,
  masterFieldLabel,
  masterStoredValueLabel,
  masterValueLabel,
  taxClassesPath,
  type ArticleMasterFilters,
  type TaxClass,
} from "./article-master-api";
import { CountryOptions, TaxClassOptions } from "./article-master-fields";
import { InventoryRequestError } from "./inventory-request-error";
import { useInventoryQuery } from "./use-inventory-query";
import styles from "./inventory.module.css";

export function articleMasterListColumns(
  locale: Locale,
): TableColumn<ArticleRow, ArticleColumn>[] {
  return articleMasterColumns.map((column) => ({
    id: column,
    label: masterFieldLabel(column, locale),
    render: (row) => {
      if (column === "attributeQuality")
        return row.attributeQuality
          ? masterValueLabel(row.attributeQuality, locale)
          : "—";
      if (column === "lifecycle")
        return masterValueLabel(row.master.lifecycle, locale);
      return masterStoredValueLabel(
        { ...row.master, internalNote: null },
        column,
        locale,
      );
    },
  }));
}

const stockModes = ["tracked", "none"] as const;
const enumControls = {
  articleType: articleTypes,
  lifecycle: articleLifecycles,
  condition: articleConditions,
  stockMode: stockModes,
  quality: articleQualities,
} as const;

export function ArticleMasterFilter({
  base,
  locale,
  value,
  onChange,
  initiallyOpen,
  studioFilters,
}: {
  base: string;
  locale: Locale;
  value: ArticleMasterFilters;
  initiallyOpen?: boolean;
  studioFilters?: readonly StudioTableFilterState[];
  onChange: (filters: ArticleMasterFilters) => void;
}) {
  const [open, setOpen] = useState(initiallyOpen ?? false);
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const count = Object.values(value).filter(
    (entry) => entry !== undefined && entry !== "",
  ).length;
  return (
    <Disclosure
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      title={
        L("Allgemeine Stammdaten filtern", "Filter general master data") +
        (count > 0 ? ` (${count})` : "")
      }
    >
      {open && (
        <MasterFiltersForm
          key={JSON.stringify(value)}
          base={base}
          locale={locale}
          value={value}
          active={count > 0}
          studioFilters={studioFilters}
          onChange={onChange}
        />
      )}
    </Disclosure>
  );
}

function MasterFiltersForm({
  base,
  locale,
  value,
  active,
  studioFilters,
  onChange,
}: {
  base: string;
  locale: Locale;
  value: ArticleMasterFilters;
  active: boolean;
  studioFilters?: readonly StudioTableFilterState[];
  onChange: (filters: ArticleMasterFilters) => void;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const id = useId();
  const catalog = useInventoryQuery<{ items: TaxClass[] }>(
    taxClassesPath(base),
  );
  const any = L("Alle", "All");
  const fieldLabel = (name: keyof ArticleMasterFilters) =>
    masterFieldLabel(name === "quality" ? "attributeQuality" : name, locale);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const field = (name: keyof ArticleMasterFilters) =>
      String(data.get(name) ?? "").trim() || undefined;
    function selected<T extends string>(
      name: keyof ArticleMasterFilters,
      options: readonly T[],
    ) {
      return options.find((option) => option === field(name));
    }
    function boolean(name: "salesEnabled" | "purchasingEnabled") {
      const current = field(name);
      return current === undefined ? undefined : current === "true";
    }
    onChange({
      articleType: selected("articleType", articleTypes),
      lifecycle: selected("lifecycle", articleLifecycles),
      condition: selected("condition", articleConditions),
      salesEnabled: boolean("salesEnabled"),
      purchasingEnabled: boolean("purchasingEnabled"),
      stockMode: selected("stockMode", stockModes),
      taxClassId:
        field("taxClassId") ??
        (catalog.error || catalog.loading ? value.taxClassId : undefined),
      originCountry: field("originCountry"),
      customsCode: field("customsCode")?.toUpperCase(),
      releaseDate: field("releaseDate"),
      discontinueDate: field("discontinueDate"),
      quality: selected("quality", articleQualities),
    });
  }

  return (
    <form className={styles.filters} onSubmit={submit}>
      <ArticleGroupFilters filters={studioFilters} groupClassName={styles.filters} locale={locale}>
      {(Object.keys(enumControls) as (keyof typeof enumControls)[]).map(
        (field) => (
          <div className={styles.searchField} key={field}>
            <label className="field-label" htmlFor={id + "-" + field}>
              {fieldLabel(field)}
            </label>
            <select
              className="input"
              id={id + "-" + field}
              name={field}
              defaultValue={value[field] ?? ""}
            >
              <option value="">{any}</option>
              {enumControls[field].map((choice) => (
                <option value={choice} key={choice}>
                  {masterValueLabel(choice, locale)}
                </option>
              ))}
            </select>
          </div>
        ),
      )}
      {(["salesEnabled", "purchasingEnabled"] as const).map((field) => (
        <div className={styles.searchField} key={field}>
          <label className="field-label" htmlFor={id + "-" + field}>
            {fieldLabel(field)}
          </label>
          <select
            className="input"
            id={id + "-" + field}
            name={field}
            defaultValue={
              value[field] === undefined ? "" : String(value[field])
            }
          >
            <option value="">{any}</option>
            <option value="true">{L("Ja", "Yes")}</option>
            <option value="false">{L("Nein", "No")}</option>
          </select>
        </div>
      ))}
      <div key="taxClassId" className={styles.searchField}>
        <label className="field-label" htmlFor={id + "-taxClassId"}>
          {fieldLabel("taxClassId")}
        </label>
        <select
          className="input"
          id={id + "-taxClassId"}
          name="taxClassId"
          defaultValue={value.taxClassId ?? ""}
          disabled={catalog.loading || !!catalog.error}
        >
          <option value="">{any}</option>
          {value.taxClassId &&
            !catalog.data?.items.some(({ id }) => id === value.taxClassId) && (
              <option value={value.taxClassId}>
                {L("Ausgewählte Steuerklasse", "Selected tax class")}
              </option>
            )}
          <TaxClassOptions
            items={catalog.data?.items ?? []}
            includeInactive
            locale={locale}
          />
        </select>
      </div>
      {catalog.error && (
        <InventoryRequestError
          error={catalog.error}
          locale={locale}
          retry={catalog.refresh}
        />
      )}
      <div key="originCountry" className={styles.searchField}>
        <label className="field-label" htmlFor={id + "-originCountry"}>
          {fieldLabel("originCountry")}
        </label>
        <select
          className="input"
          id={id + "-originCountry"}
          name="originCountry"
          defaultValue={value.originCountry ?? ""}
        >
          <option value="">{any}</option>
          <CountryOptions locale={locale} />
        </select>
      </div>
      <div key="customsCode" className={styles.searchField}>
        <label className="field-label" htmlFor={id + "-customsCode"}>
          {fieldLabel("customsCode")}
        </label>
        <Input
          id={id + "-customsCode"}
          name="customsCode"
          maxLength={40}
          autoComplete="off"
          pattern="[A-Za-z0-9][A-Za-z0-9 .\\-]{0,39}"
          defaultValue={value.customsCode ?? ""}
        />
      </div>
      {(["releaseDate", "discontinueDate"] as const).map((field) => (
        <div className={styles.searchField} key={field}>
          <label className="field-label" htmlFor={id + "-" + field}>
            {fieldLabel(field)}
          </label>
          <Input
            type="date"
            id={id + "-" + field}
            name={field}
            defaultValue={value[field] ?? ""}
          />
        </div>
      ))}
      </ArticleGroupFilters>
      <div className={styles.searchActions}>
        <Button type="submit" variant="outline">
          {L("Stammdatenfilter anwenden", "Apply master data filters")}
        </Button>
        {active && (
          <Button type="button" variant="ghost" onClick={() => onChange({})}>
            {L("Stammdatenfilter zurücksetzen", "Reset master data filters")}
          </Button>
        )}
      </div>
    </form>
  );
}
