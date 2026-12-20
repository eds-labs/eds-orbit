"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Download, Upload } from "lucide-react";
import {
  Alert,
  Button,
  Field,
  FieldLabel,
  Input,
  Loading,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { postFile, useMutation, useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  erpDataTransfer,
  erpDataTransferPath,
} from "@/platform/erp/navigation";
import { useShell } from "@/platform/shell/shell-context";
import { PageHead } from "@/platform/ui/collection";
import { ImportPanel } from "./import-panel";
import {
  download,
  localized,
  transferFieldLabel,
  transferIssue,
  type Catalog,
  type Dataset,
  type Delimiter,
  type Translate,
} from "./transfer-types";

const names: Record<string, { de: string; en: string }> = {
  customerGroups: { de: "Kundengruppen", en: "Customer groups" },
  customers: { de: "Kunden", en: "Customers" },
  suppliers: { de: "Lieferanten", en: "Suppliers" },
  categories: { de: "Kategorien", en: "Categories" },
  articles: { de: "Artikel", en: "Articles" },
  variants: { de: "Artikelvarianten", en: "Article variants" },
  supplierArticles: {
    de: "Artikel-Lieferantenzuordnungen",
    en: "Article supplier assignments",
  },
  purchasePrices: { de: "Einkaufspreise", en: "Purchase prices" },
  salePrices: { de: "Verkaufspreise", en: "Sales prices" },
  openingStock: { de: "Anfangsbestände", en: "Opening stock" },
  stockCorrections: { de: "Bestandskorrekturen", en: "Stock corrections" },
};

function ExportPanel({
  base,
  dataset,
  locale,
  L,
}: {
  base: string;
  dataset: Dataset;
  locale: Locale;
  L: Translate;
}) {
  const id = useId();
  const exportFields = dataset.fields.filter(({ key }) => key !== "sourceId");
  const [selection, setSelection] = useState(() =>
    exportFields.map(({ key }) => key),
  );
  const [filter, setFilter] = useState("");
  const [delimiter, setDelimiter] = useState<Delimiter | "">("");
  const action = useMutation();
  return (
    <form
      className="panel grid min-w-0 px-4 py-4 sm:px-5 gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!selection.length) return;
        void action.run(async () => {
          const file = await postFile(base + "/export", {
            dataset: dataset.key,
            fields: exportFields
              .map(({ key }) => key)
              .filter((key) => selection.includes(key)),
            filter: filter.trim() || undefined,
            delimiter: delimiter || undefined,
          });
          download(file.blob, file.filename ?? `orbit-${dataset.key}.csv`);
        });
      }}
    >
      <Field className="max-w-md">
        <FieldLabel htmlFor={id + "-filter"}>
          {L("Datensätze filtern", "Filter records")}
        </FieldLabel>
        <Input
          id={id + "-filter"}
          disabled={action.pending}
          maxLength={200}
          value={filter}
          onChange={(event) => setFilter(event.currentTarget.value)}
        />
      </Field>
      <Field className="max-w-md">
        <FieldLabel htmlFor={id + "-export-delimiter"}>
          {L("Trennzeichen", "Delimiter")}
        </FieldLabel>
        <select
          id={id + "-export-delimiter"}
          className="input"
          value={delimiter}
          disabled={action.pending}
          onChange={(event) =>
            setDelimiter(event.currentTarget.value as Delimiter | "")
          }
        >
          <option value="">{L("Orbit-Standard", "Orbit default")}</option>
          <option value=";">{L("Semikolon (;)", "Semicolon (;)")}</option>
          <option value=",">{L("Komma (,)", "Comma (,)")}</option>
          <option value="tab">{L("Tabulator", "Tab")}</option>
        </select>
      </Field>
      <fieldset className="grid gap-2" disabled={action.pending}>
        <legend className="field-label">
          {L("Exportspalten", "Export columns")}
        </legend>
        <div className="grid gap-x-4 sm:grid-cols-2 lg:grid-cols-3">
          {exportFields.map((field) => (
            <label
              key={field.key}
              className="flex min-h-11 items-center gap-2 [overflow-wrap:anywhere]"
            >
              <input
                type="checkbox"
                checked={selection.includes(field.key)}
                onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  setSelection((selected) =>
                    checked
                      ? [...selected, field.key]
                      : selected.filter((key) => key !== field.key),
                  );
                }}
              />
              {transferFieldLabel(field, locale)}
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <Button type="submit" disabled={!selection.length || action.pending}>
          <Download aria-hidden="true" size={16} />
          {action.pending
            ? L("CSV wird exportiert …", "Exporting CSV…")
            : L("CSV herunterladen", "Download CSV")}
        </Button>
      </div>
      {action.error && (
        <Alert kind="error">{transferIssue(action.error, L)}</Alert>
      )}
      {action.success && (
        <Alert kind="success">
          {L("CSV-Download gestartet.", "CSV download started.")}
        </Alert>
      )}
    </form>
  );
}

function TransferWorkspace({
  datasets,
  base,
  locale,
  L,
}: {
  datasets: Dataset[];
  base: string;
  locale: Locale;
  L: Translate;
}) {
  const id = useId();
  const [mode, setMode] = useState<"import" | "export">(
    datasets.some((dataset) => dataset.canImport) ? "import" : "export",
  );
  const [selected, setSelected] = useState<string>();
  const available = datasets.filter((dataset) =>
    mode === "import" ? dataset.canImport : dataset.canExport,
  );
  const dataset =
    available.find((item) => item.key === selected) ?? available[0];
  return (
    <div className="grid min-w-0 gap-4">
      <section className="panel grid min-w-0 px-4 py-4 sm:px-5 gap-3">
        <div
          role="group"
          aria-label={L("CSV-Vorgang", "CSV operation")}
          className="flex flex-wrap gap-2"
        >
          <Button
            type="button"
            aria-pressed={mode === "import"}
            variant={mode === "import" ? "default" : "outline"}
            disabled={!datasets.some((item) => item.canImport)}
            onClick={() => setMode("import")}
          >
            <Upload aria-hidden="true" size={16} /> {L("Import", "Import")}
          </Button>
          <Button
            type="button"
            aria-pressed={mode === "export"}
            variant={mode === "export" ? "default" : "outline"}
            disabled={!datasets.some((item) => item.canExport)}
            onClick={() => setMode("export")}
          >
            <Download aria-hidden="true" size={16} /> {L("Export", "Export")}
          </Button>
        </div>
        {dataset && (
          <Field className="max-w-md">
            <FieldLabel htmlFor={id}>{L("Datentyp", "Data type")}</FieldLabel>
            <select
              id={id}
              className="input"
              value={dataset.key}
              onChange={(event) => setSelected(event.currentTarget.value)}
            >
              {available.map((item) => (
                <option key={item.key} value={item.key}>
                  {localized(names[item.key] ?? item.label, locale)}
                </option>
              ))}
            </select>
          </Field>
        )}
      </section>
      {dataset &&
        (mode === "import" ? (
          <ImportPanel
            key={dataset.key}
            dataset={dataset}
            base={base}
            locale={locale}
            L={L}
          />
        ) : (
          <ExportPanel
            key={dataset.key}
            dataset={dataset}
            base={base}
            locale={locale}
            L={L}
          />
        ))}
    </div>
  );
}

export function ErpDataTransferView() {
  const { locale, project } = useWorkspace();
  const { hrefOf } = useShell();
  const L: Translate = (de, en) => (locale === "de" ? de : en);
  const base = erpDataTransferPath(project.id);
  const catalog = useResource<Catalog>(base);
  const datasets =
    catalog.path === base
      ? (catalog.data?.datasets.filter(
          ({ canImport, canExport }) => canImport || canExport,
        ) ?? [])
      : [];
  return (
    <>
      <PageHead
        title={erpDataTransfer.label[locale]}
        description={L(
          "Importiere und prüfe ERP-Daten aus einer CSV-Datei oder exportiere sie als CSV.",
          "Import and review ERP data from a CSV file or export it to CSV.",
        )}
      >
        <Button asChild variant="outline">
          <Link href={hrefOf("erp-dashboard")}>
            <ArrowLeft aria-hidden="true" size={16} />{" "}
            {L("ERP-Dashboard", "ERP dashboard")}
          </Link>
        </Button>
      </PageHead>
      {catalog.loading ? (
        <Loading
          label={L("Datentypen werden geladen …", "Loading data types…")}
        />
      ) : catalog.error && ![403, 404].includes(catalog.error.status) ? (
        <Alert kind="error">
          <p>
            {L(
              "Datentypen konnten nicht geladen werden.",
              "Data types could not be loaded.",
            )}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={catalog.refresh}
          >
            {L("Erneut versuchen", "Try again")}
          </Button>
        </Alert>
      ) : !datasets.length ? (
        <Alert>
          {L(
            "Für dieses Projekt stehen keine CSV-Vorgänge zur Verfügung.",
            "No CSV operations are available in this project.",
          )}
        </Alert>
      ) : (
        <TransferWorkspace
          key={project.id}
          datasets={datasets}
          base={base}
          locale={locale}
          L={L}
        />
      )}
    </>
  );
}
