import { Disclosure } from "@/components/ui/disclosure";
import { ArticleGroupFilters } from "./article-group-filters";
import type { StudioTableFilterState } from "../../../../../packages/studio/src/table.ts";
import { useId, type FormEvent } from "react";
import { Button, Field, FieldHint, FieldLabel, Select, Status } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import type { TableColumn } from "@/platform/ui/record-workspace";
import type { ArticleColumn, ArticleRow } from "./api";
import {
  bundleStatusLabel,
  type BundleFilters,
  type BundleStatus,
} from "./bundle-api";
import styles from "./inventory.module.css";

const statuses: BundleStatus[] = ["active", "draft", "missing", "expired"];

export function bundleListColumns(
  locale: Locale,
): TableColumn<ArticleRow, ArticleColumn>[] {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const format = new Intl.NumberFormat(locale);
  const number = (value: number | null | undefined) =>
    value == null ? "—" : format.format(value);
  return [
    {
      id: "bundleStatus",
      label: L("Stücklistenstatus", "Bill of materials status"),
      render: (row) =>
        row.bundleSummary
          ? <Status value={row.bundleSummary.status} label={bundleStatusLabel(row.bundleSummary.status, locale)} />
          : "—",
    },
    {
      id: "bundleComponentCount",
      label: L("Komponentenanzahl", "Component count"),
      align: "end",
      render: (row) => number(row.bundleSummary?.componentCount),
    },
    {
      id: "bundleAvailable",
      label: L("Berechneter Setbestand", "Calculated bundle stock"),
      align: "end",
      render: (row) => number(row.bundleSummary?.available),
    },
    {
      id: "bundleMissingComponents",
      label: L("Fehlende Komponenten", "Missing components"),
      align: "end",
      render: (row) => number(row.bundleSummary?.missingComponents),
    },
    {
      id: "bundleCost",
      label: L("Komponentenkosten", "Component costs"),
      render: (row) =>
        row.bundleSummary?.componentCount
          ? L("Unvollständig", "Incomplete")
          : "—",
    },
  ];
}

export function BundleListFilters({
  locale,
  value,
  location,
  onChange,
  initiallyOpen,
  studioFilters,
}: {
  locale: Locale;
  value: BundleFilters;
  location: string;
  initiallyOpen?: boolean;
  studioFilters?: readonly StudioTableFilterState[];
  onChange: (filters: BundleFilters) => void;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const id = useId();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const missing = data.get("missing");
    onChange({
      bundleStatus: statuses.find((choice) => choice === data.get("status")),
      bundleMissingComponents:
        location && typeof missing === "string" && missing !== ""
          ? missing === "true"
          : undefined,
    });
  }

  return (
    <Disclosure
      open={initiallyOpen}
      title={L("Handelssets filtern", "Filter trade bundles")}
    >
      <form
        className={styles.filters}
        key={JSON.stringify([value, location])}
        onSubmit={submit}
      >
        <ArticleGroupFilters filters={studioFilters} groupClassName={styles.filters} locale={locale}>
        <Field key="bundleStatus">
          <FieldLabel htmlFor={id + "-status"}>
            {L("Stücklistenstatus", "Bill of materials status")}
          </FieldLabel>
          <Select
            id={id + "-status"}
            name="status"
            defaultValue={value.bundleStatus ?? ""}
          >
            <option value="">{L("Alle", "All")}</option>
            {statuses.map((status) => (
              <option key={status} value={status}>
                {bundleStatusLabel(status, locale)}
              </option>
            ))}
          </Select>
        </Field>
        <Field key="bundleMissingComponents">
          <FieldLabel htmlFor={id + "-missing"}>
            {L("Fehlende Komponenten", "Missing components")}
          </FieldLabel>
          <Select
            id={id + "-missing"}
            name="missing"
            defaultValue={
              value.bundleMissingComponents === undefined
                ? ""
                : String(value.bundleMissingComponents)
            }
            disabled={!location}
            aria-describedby={!location ? id + "-hint" : undefined}
          >
            <option value="">{L("Alle", "All")}</option>
            <option value="true">{L("Ja", "Yes")}</option>
            <option value="false">{L("Nein", "No")}</option>
          </Select>
          {!location && (
            <FieldHint id={id + "-hint"}>
              {L(
                "Wähle für den Bestandsfilter einen Lagerort.",
                "Select a stock location to filter by stock.",
              )}
            </FieldHint>
          )}
        </Field>
        </ArticleGroupFilters>
        <Button type="submit" variant="secondary" size="sm">
          {L("Filter anwenden", "Apply filters")}
        </Button>
      </form>
    </Disclosure>
  );
}
