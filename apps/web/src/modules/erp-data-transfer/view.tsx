"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Download, Upload } from "lucide-react";
import {
  Alert,
  Button,
  Checkbox,
  Empty,
  Field,
  FieldLabel,
  Input,
  Loading,
  Select,
  Tabs,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { postFile, useMutation } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  erpDataTransfer,
  erpDataTransferPath,
} from "@/platform/erp/navigation";
import { useErpTransfer } from "@/platform/erp/workspace";
import { useShell } from "@/platform/shell/shell-context";
import { PageHead } from "@/platform/ui/collection";
import { Panel } from "@/platform/ui/layout-patterns";
import { ImportPanel } from "./import-panel";
import {
  download,
  localized,
  transferFieldLabel,
  transferIssue,
  type Dataset,
  type Delimiter,
  type Translate,
} from "./transfer-types";

import styles from "./transfer.module.css";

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
    <Panel title={L("CSV-Export", "CSV export")}>
      <form
        className={styles.flow}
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
        <Field className={styles.compactField}>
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
        <Field className={styles.compactField}>
          <FieldLabel htmlFor={id + "-export-delimiter"}>
            {L("Trennzeichen", "Delimiter")}
          </FieldLabel>
          <Select
            id={id + "-export-delimiter"}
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
          </Select>
        </Field>
        <fieldset className={styles.group} disabled={action.pending}>
          <legend className="field-label">
            {L("Exportspalten", "Export columns")}
          </legend>
          <div className={styles.fields}>
            {exportFields.map((field) => (
              <label key={field.key} className={styles.choice}>
                <Checkbox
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
    </Panel>
  );
}

function TransferWorkspace({
  datasets,
  mappingAi,
  base,
  locale,
  L,
}: {
  datasets: Dataset[];
  mappingAi: boolean;
  base: string;
  locale: Locale;
  L: Translate;
}) {
  const id = useId();
  const [requestedMode, setMode] = useState<"import" | "export">("import");
  const [selected, setSelected] = useState<string>();
  const tabs = [
    ...(datasets.some((item) => item.canImport)
      ? [
          {
            key: "import",
            label: L("Import", "Import"),
            icon: <Upload aria-hidden="true" size={16} />,
          },
        ]
      : []),
    ...(datasets.some((item) => item.canExport)
      ? [
          {
            key: "export",
            label: L("Export", "Export"),
            icon: <Download aria-hidden="true" size={16} />,
          },
        ]
      : []),
  ];
  const mode = tabs.some(({ key }) => key === requestedMode)
    ? requestedMode
    : tabs[0]?.key;
  const available = datasets.filter((dataset) =>
    mode === "import" ? dataset.canImport : dataset.canExport,
  );
  const dataset =
    available.find((item) => item.key === selected) ?? available[0];
  return (
    <div className={styles.flow}>
      {tabs.length > 1 && (
        <Tabs
          tabs={tabs}
          value={mode ?? ""}
          label={L("CSV-Vorgang", "CSV operation")}
          idPrefix={id}
          onChange={(value) =>
            setMode(value === "import" ? "import" : "export")
          }
        />
      )}
      <div
        className={styles.flow}
        id={`${id}-panel`}
        role={tabs.length > 1 ? "tabpanel" : undefined}
        aria-labelledby={tabs.length > 1 ? `${id}-${mode}` : undefined}
      >
        <Panel>
          {dataset && (
            <Field className={styles.compactField}>
              <FieldLabel htmlFor={id}>{L("Datentyp", "Data type")}</FieldLabel>
              <Select
                id={id}
                value={dataset.key}
                onChange={(event) => setSelected(event.currentTarget.value)}
              >
                {available.map((item) => (
                  <option key={item.key} value={item.key}>
                    {localized(names[item.key] ?? item.label, locale)}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </Panel>
        {dataset &&
          (mode === "import" ? (
            <ImportPanel
              key={dataset.key}
              dataset={dataset}
              mappingAi={mappingAi}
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
    </div>
  );
}

export function ErpDataTransferView() {
  const { locale, project } = useWorkspace();
  const { hrefOf } = useShell();
  const L: Translate = (de, en) => (locale === "de" ? de : en);
  const base = erpDataTransferPath(project.id);
  const transfer = useErpTransfer();
  const datasets =
    transfer?.catalog?.datasets.filter(
      ({ canImport, canExport }) => canImport || canExport,
    ) ?? [];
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
      {transfer?.loading ? (
        <Loading
          label={L("Datentypen werden geladen …", "Loading data types…")}
        />
      ) : transfer?.error && ![403, 404].includes(transfer.error.status) ? (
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
            onClick={transfer.refresh}
          >
            {L("Erneut versuchen", "Try again")}
          </Button>
        </Alert>
      ) : !datasets.length ? (
        <Empty
          title={L(
            "Für dieses Projekt stehen keine CSV-Vorgänge zur Verfügung.",
            "No CSV operations are available in this project.",
          )}
        />
      ) : (
        <TransferWorkspace
          key={project.id}
          datasets={datasets}
          mappingAi={transfer?.catalog?.mappingAi === true}
          base={base}
          locale={locale}
          L={L}
        />
      )}
    </>
  );
}
