"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Badge,
  Button,
  Input,
  Loading,
} from "@/components/ui/primitives";
import { ApiError, api, post, put } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { useModuleAccess } from "@/platform/ui/module-access";
import {
  setSupplierFeedProfileInput,
  supplierFeedFixtureByteLimit,
  supplierFeedFormat,
  supplierFeedProfiles,
  supplierFeedTransport,
  type SupplierFeedKind,
  type SupplierFeedProfile,
  type SupplierFeedRun,
} from "../../../../../packages/schemas/src/supplier-feed-profiles";
import { supplierCsvByteLimit } from "../../../../../packages/schemas/src/supplier-import-preview";
import type { z } from "zod";
import { label, purchasingError, useScopedResource } from "./requests";
import {
  readImportRequestId,
  supplierImportError,
  supplierImportRequestUncertain,
  writeImportRequestId,
} from "./supplier-import-requests";
import styles from "./supplier-workspace.module.css";

type Profiles = z.output<typeof supplierFeedProfiles>;
type FeedConfig = SupplierFeedProfile["config"];
type FeedTransport = NonNullable<FeedConfig["transport"]>["kind"];
type FeedSource = "file" | FeedTransport;
type RunStatus = SupplierFeedRun["status"];
type ColumnName =
  | "supplierSku"
  | "gtin"
  | "quantity"
  | "unitCode"
  | "net"
  | "currency"
  | "validFrom";
const kinds = ["stock", "price"] as const;
const sources = ["file", ...supplierFeedTransport.shape.kind.options] as const;
const feedProfileDraft = setSupplierFeedProfileInput.omit({ fileId: true });
const activeRuns: RunStatus[] = ["queued", "running", "retry_scheduled"];

function timeLabel(value: string, locale: Locale) {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function localTime(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 19);
}

function feedError(problem: unknown, locale: Locale) {
  const L = label(locale);
  const code = problem instanceof ApiError ? problem.code : "";
  switch (code) {
    case "SUPPLIER_FEED_UNAVAILABLE":
      return L(
        "Der lokale Abruf ist derzeit nicht verfügbar.",
        "Local retrieval is currently unavailable.",
      );
    case "SUPPLIER_FEED_FILE_INVALID":
    case "FILE_INTEGRITY":
      return L("Prüfe die gespeicherte Datei.", "Check the stored file.");
    case "SUPPLIER_FEED_FETCH_TIMEOUT":
      return L(
        "Der simulierte Abruf hat das Zeitlimit überschritten.",
        "The simulated retrieval exceeded its time limit.",
      );
    case "SUPPLIER_FEED_FIXTURE_INVALID":
      return L(
        "Die Testdatei passt nicht zum Abrufweg oder Datenformat.",
        "The test fixture does not match the retrieval method or document format.",
      );
    case "SUPPLIER_FEED_FIXTURE_TOO_LARGE":
      return L(
        "Die Testdatei überschreitet die zulässige Größe.",
        "The test fixture exceeds the file size limit.",
      );
    case "SUPPLIER_FEED_TRANSPORT_REFUSED":
      return L(
        "Die Testquelle hat den Abruf abgelehnt.",
        "The test source refused the retrieval.",
      );
    case "SUPPLIER_FEED_PROFILE_STALE":
      return L(
        "Das Profil hat sich geändert. Lade es erneut.",
        "The profile changed. Reload it to continue.",
      );
    case "SUPPLIER_FEED_CONFIG_INVALID":
      return L(
        "Prüfe die Einstellungen des Abrufprofils.",
        "Check the feed profile settings.",
      );
    case "SUPPLIER_FEED_ROWS_INVALID":
      return L(
        "Prüfe die Datensätze und die Feldzuordnung.",
        "Check the data records and field mapping.",
      );
    case "SUPPLIER_FEED_FETCH_TEMPORARY":
      return L(
        "Ein vorübergehender Fehler hat den Abruf unterbrochen.",
        "A temporary error interrupted retrieval.",
      );
    case "PROJECT_PAUSED":
      return L(
        "Der Abruf wartet auf ein aktives Projekt.",
        "Retrieval is waiting for an active project.",
      );
    case "MODULE_DISABLED":
      return L(
        "Die für den Abruf benötigten Module müssen aktiv sein.",
        "The modules required for retrieval must be enabled.",
      );
  }
  return code.startsWith("SUPPLIER_XML_") || code.startsWith("SUPPLIER_CSV_")
    ? supplierImportError(problem, locale)
    : purchasingError(problem, locale);
}

function FeedRun({ run, locale }: { run: SupplierFeedRun; locale: Locale }) {
  const L = label(locale);
  const statuses: Record<RunStatus, string> = {
    queued: L("Eingeplant", "Queued"),
    running: L("Läuft", "Running"),
    retry_scheduled: L("Erneuter Versuch geplant", "Retry scheduled"),
    succeeded: L("Abgeschlossen", "Succeeded"),
    blocked_dependency: L("Voraussetzung fehlt", "Waiting on a dependency"),
    canceled: L("Abgebrochen", "Canceled"),
    failed: L("Fehlgeschlagen", "Failed"),
  };
  const tone =
    run.status === "succeeded"
      ? "success"
      : run.status === "failed"
        ? "danger"
        : "neutral";
  return (
    <div className={styles.field} aria-live="polite">
      <div className={styles.actions}>
        <span>{L("Letzter Abruf", "Latest retrieval")}</span>
        <Badge tone={tone}>{statuses[run.status]}</Badge>
        <time dateTime={run.queuedAt}>{timeLabel(run.queuedAt, locale)}</time>
        <span>
          {L("Versuche", "Attempts")} {run.attempts}
        </span>
      </div>
      {run.errorCode && (
        <small>{feedError(new ApiError(run.errorCode, 409), locale)}</small>
      )}
    </div>
  );
}

export function SupplierFeeds({
  supplierPath,
  supplierActive,
  onStockFetched,
  showUnavailable = false,
}: {
  supplierPath: string;
  supplierActive: boolean;
  onStockFetched: () => void;
  showUnavailable?: boolean;
}) {
  const { identity, locale } = useWorkspace();
  const purchasing = useModuleAccess("purchasing");
  const L = label(locale);
  const path = `${supplierPath}/feed-profiles`;
  const resource = useScopedResource<Profiles>(path);
  const { data, error, loading, refresh } = resource;
  const [lastLoaded, setLastLoaded] = useState<Profiles | null>(null);
  const lastStockRun = useRef<string | null>(null);
  const visible = data ?? (error ? null : lastLoaded);

  useEffect(() => {
    if (!data) return;
    setLastLoaded(data);
    const stockRun = data.profiles.find(
      (profile) => profile.kind === "stock",
    )?.lastRun;
    if (
      stockRun?.status === "succeeded" &&
      lastStockRun.current !== stockRun.id
    ) {
      lastStockRun.current = stockRun.id;
      onStockFetched();
    }
  }, [data, onStockFetched]);

  useEffect(() => {
    if (
      !data?.available ||
      !data.profiles.some(
        ({ lastRun }) => lastRun && activeRuns.includes(lastRun.status),
      )
    )
      return;
    const timer = window.setTimeout(refresh, 2500);
    return () => window.clearTimeout(timer);
  }, [data, refresh]);

  if (!visible?.available) {
    if (error) return <Alert kind="error">{feedError(error, locale)}</Alert>;
    if (showUnavailable && data && !data.available) {
      return (
        <Alert>
          {L(
            "Lieferantenabrufe sind derzeit nicht verfügbar.",
            "Supplier feeds are currently unavailable.",
          )}
        </Alert>
      );
    }
    return null;
  }
  return (
    <section className={styles.stack}>
      <h3>{L("Automatische Lieferantenabrufe", "Automatic supplier feeds")}</h3>
      <div>
        <Button
          type="button"
          variant="outline"
          disabled={loading}
          onClick={refresh}
        >
          {L("Abrufstatus aktualisieren", "Refresh retrieval status")}
        </Button>
      </div>
      {kinds.map((kind) => {
        const profile = visible.profiles.find(
          (candidate) => candidate.kind === kind,
        );
        return (
          <details key={kind}>
            <summary>
              {kind === "stock"
                ? L("Bestandsabruf", "Stock feed")
                : L("Preisabruf", "Price feed")}
            </summary>
            <FeedProfileEditor
              key={`${kind}:${profile?.version ?? 0}`}
              path={`${path}/${kind}`}
              requestKey={`orbit.supplier-feed:${identity.user.id}:${path}:${kind}:${profile?.version ?? 0}`}
              kind={kind}
              profile={profile}
              canConfigure={purchasing.owner && supplierActive}
              onChanged={refresh}
            />
          </details>
        );
      })}
    </section>
  );
}

function FeedProfileEditor({
  path,
  requestKey,
  kind,
  profile,
  canConfigure,
  onChanged,
}: {
  path: string;
  requestKey: string;
  kind: SupplierFeedKind;
  profile?: SupplierFeedProfile;
  canConfigure: boolean;
  onChanged: () => void;
}) {
  const { project, locale } = useWorkspace();
  const L = label(locale);
  const profileConfig = profile?.config;
  const savedSource = profileConfig?.transport?.kind ?? "file";
  const savedFormat = profileConfig?.format ?? "csv";
  const [source, setSource] = useState<FeedSource>(savedSource);
  const [format, setFormat] = useState(savedFormat);
  const isFixture = source !== "file";
  const isXml = format === "xml";
  const [delimiter, setDelimiter] = useState<FeedConfig["delimiter"]>(
    profileConfig?.delimiter ?? ",",
  );
  const [columns, setColumns] = useState<Partial<Record<ColumnName, string>>>(
    () =>
      profileConfig
        ? { ...profileConfig.columns }
        : {
            supplierSku: "supplierSku",
            unitCode: "unitCode",
            ...(kind === "stock"
              ? { quantity: "quantity" }
              : { net: "net", currency: "currency", validFrom: "validFrom" }),
          },
  );
  const [observed, setObserved] = useState(() =>
    localTime(
      profileConfig && "observedAt" in profileConfig
        ? new Date(profileConfig.observedAt)
        : new Date(),
    ),
  );
  const [interval, setIntervalValue] = useState(
    String(profile?.intervalMinutes ?? 60),
  );
  const [enabled, setEnabled] = useState(profile?.enabled ?? false);
  const [file, setFile] = useState<File | null>(null);
  const [uploadedFile, setUploadedFile] = useState<string | null>(null);
  const [run, setRun] = useState<SupplierFeedRun | null>(null);
  const [pending, setPending] = useState<"save" | "run" | null>(null);
  const [notice, setNotice] = useState<{
    kind: "success" | "error" | "info";
    text: string;
  } | null>(null);
  const [runRequest, setRunRequest] = useState(() =>
    readImportRequestId(requestKey),
  );
  const lock = useRef(false);
  const newestRun =
    run && (!profile?.lastRun || run.queuedAt > profile.lastRun.queuedAt)
      ? run
      : profile?.lastRun;
  const sourceLabels: Record<FeedSource, string> = {
    file: L("Direkte Datei", "Direct file"),
    api: L("API-Simulation", "API simulation"),
    sftp: L("SFTP-Simulation", "SFTP simulation"),
    edi: L("EDI-Simulation", "EDI simulation"),
  };
  const labels: Record<ColumnName, string> = isXml
    ? {
        supplierSku: L(
          "XML-Element für Lieferantenartikelnummer",
          "Supplier SKU XML element",
        ),
        gtin: L("XML-Element für GTIN", "GTIN XML element"),
        quantity: L("XML-Element für Menge", "Quantity XML element"),
        unitCode: L(
          "XML-Element für Einkaufseinheit",
          "Purchasing unit XML element",
        ),
        net: L("XML-Element für Nettopreis", "Net price XML element"),
        currency: L("XML-Element für Währung", "Currency XML element"),
        validFrom: L(
          "XML-Element für Gültigkeitsdatum",
          "Effective date XML element",
        ),
      }
    : {
        supplierSku: L(
          "Spalte für Lieferantenartikelnummer",
          "Supplier SKU column name",
        ),
        gtin: L("Spalte für GTIN", "GTIN column name"),
        quantity: L("Spalte für Menge", "Quantity column name"),
        unitCode: L(
          "Spalte für Einkaufseinheit",
          "Purchasing unit column name",
        ),
        net: L("Spalte für Nettopreis", "Net price column name"),
        currency: L("Spalte für Währung", "Currency column name"),
        validFrom: L(
          "Spalte für Gültigkeitsdatum",
          "Effective date column name",
        ),
      };
  const fileInputs = {
    csv: {
      extension: ".csv",
      accept: ".csv,text/csv",
      uploadType: "text/csv",
      name: L("Lokale UTF-8-CSV-Datei", "Local UTF-8 CSV file"),
      error: L(
        "Wähle eine UTF-8-CSV-Datei mit höchstens 128 KiB.",
        "Select a UTF-8 CSV file of up to 128 KiB.",
      ),
    },
    xml: {
      extension: ".xml",
      accept: ".xml,application/xml,text/xml",
      uploadType: "application/xml",
      name: L("Lokale UTF-8-XML-Datei", "Local UTF-8 XML file"),
      error: L(
        "Wähle eine UTF-8-XML-Datei mit höchstens 128 KiB.",
        "Select a UTF-8 XML file of up to 128 KiB.",
      ),
    },
    fixture: {
      extension: ".txt",
      accept: ".txt,text/plain",
      uploadType: "text/plain",
      name: L("Lokale Testdatei (.txt)", "Local test fixture (.txt)"),
      error: L(
        "Wähle eine gültige lokale Testdatei mit der Endung .txt.",
        "Select a valid local test fixture with the .txt extension.",
      ),
    },
  };
  const fileInput = fileInputs[isFixture ? "fixture" : format];
  const mappedColumns: ColumnName[] =
    kind === "stock"
      ? ["supplierSku", "gtin", "quantity", "unitCode"]
      : ["supplierSku", "gtin", "net", "currency", "unitCode", "validFrom"];

  function clearFileChoice() {
    setFile(null);
    setUploadedFile(null);
    setNotice(null);
  }

  function config(): FeedConfig | null {
    const document = {
      delimiter: isXml ? ("," as const) : delimiter,
      ...(isXml ? { format: "xml" as const } : {}),
      ...(source !== "file"
        ? { transport: { kind: source, version: 1 as const } }
        : {}),
    };
    const common = {
      ...(columns.supplierSku?.trim()
        ? { supplierSku: columns.supplierSku.trim() }
        : {}),
      ...(columns.gtin?.trim() ? { gtin: columns.gtin.trim() } : {}),
      unitCode: columns.unitCode?.trim() ?? "",
    };
    if (kind === "price")
      return {
        ...document,
        columns: {
          ...common,
          net: columns.net?.trim() ?? "",
          currency: columns.currency?.trim() ?? "",
          validFrom: columns.validFrom?.trim() ?? "",
        },
      };
    const time = new Date(observed);
    if (!Number.isFinite(time.getTime()) || time.getTime() > Date.now())
      return null;
    return {
      ...document,
      columns: { ...common, quantity: columns.quantity?.trim() ?? "" },
      observedAt: time.toISOString(),
    };
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (lock.current || !canConfigure) return;
    const sameSource = source === savedSource && format === savedFormat;
    const fixtureId =
      uploadedFile ?? (!file && sameSource ? profile?.fileId : undefined);
    const byteLimit = isFixture
      ? supplierFeedFixtureByteLimit
      : supplierCsvByteLimit;
    if (
      !fixtureId &&
      (!file ||
        file.size === 0 ||
        file.size > byteLimit ||
        !file.name.toLowerCase().endsWith(fileInput.extension))
    ) {
      setNotice({ kind: "error", text: fileInput.error });
      return;
    }
    const parsed = feedProfileDraft.safeParse({
      expectedVersion: profile?.version ?? 0,
      enabled,
      intervalMinutes: Number(interval),
      config: config(),
    });
    if (!parsed.success) {
      setNotice({
        kind: "error",
        text: L(
          "Prüfe Intervall, Feldzuordnung und gegebenenfalls den Meldezeitpunkt.",
          "Check the interval, field mapping and report time where applicable.",
        ),
      });
      return;
    }
    lock.current = true;
    setPending("save");
    setNotice(null);
    try {
      let fileId = fixtureId;
      if (!fileId && file) {
        const uploaded = await api<{ id: string }>(
          `/projects/${encodeURIComponent(project.id)}/files?module=purchasing`,
          {
            method: "POST",
            body: file,
            headers: {
              "Content-Type": "application/octet-stream",
              "X-File-Type": fileInput.uploadType,
              "X-File-Name": encodeURIComponent(file.name),
            },
          },
        );
        fileId = uploaded.id;
        setUploadedFile(uploaded.id);
      }
      if (!fileId) return;
      await put<SupplierFeedProfile>(path, { ...parsed.data, fileId });
      setNotice({
        kind: "success",
        text: L("Abrufprofil gespeichert.", "Feed profile saved."),
      });
      onChanged();
    } catch (problem) {
      setNotice({ kind: "error", text: feedError(problem, locale) });
    } finally {
      lock.current = false;
      setPending(null);
    }
  }

  async function queueRun() {
    if (lock.current || !canConfigure || !profile) return;
    lock.current = true;
    setPending("run");
    setNotice(null);
    const requestId = runRequest ?? crypto.randomUUID();
    setRunRequest(requestId);
    writeImportRequestId(requestKey, requestId);
    try {
      const queued = await post<SupplierFeedRun>(`${path}/run`, {
        expectedVersion: profile.version,
        requestId,
      });
      setRun(queued);
      setRunRequest(null);
      writeImportRequestId(requestKey, null);
      onChanged();
    } catch (problem) {
      if (supplierImportRequestUncertain(problem)) {
        setNotice({
          kind: "info",
          text: L(
            "Der Abruf konnte nicht bestätigt werden. Sende denselben Auftrag erneut.",
            "Retrieval could not be confirmed. Retry the same request.",
          ),
        });
      } else {
        setRunRequest(null);
        writeImportRequestId(requestKey, null);
        setNotice({ kind: "error", text: feedError(problem, locale) });
      }
      onChanged();
    } finally {
      lock.current = false;
      setPending(null);
    }
  }

  return (
    <div className={styles.stack}>
      {profile && (
        <div className={styles.actions}>
          <Badge tone={profile.enabled ? "success" : "neutral"}>
            {profile.enabled
              ? L("Zeitplan aktiv", "Schedule enabled")
              : L("Zeitplan pausiert", "Schedule paused")}
          </Badge>
          <span>
            {sourceLabels[savedSource]} · {savedFormat.toUpperCase()}
          </span>
          {profile.fileName && <span>{profile.fileName}</span>}
          {profile.nextFetchAt && (
            <span>
              {L("Nächster Abruf", "Next retrieval")}{" "}
              <time dateTime={profile.nextFetchAt}>
                {timeLabel(profile.nextFetchAt, locale)}
              </time>
            </span>
          )}
        </div>
      )}
      {newestRun && <FeedRun run={newestRun} locale={locale} />}
      {!profile && !canConfigure && (
        <p>
          {L(
            "Noch kein Abrufprofil vorhanden.",
            "No feed profile has been saved yet.",
          )}
        </p>
      )}
      {canConfigure && (
        <form className={styles.stack} onSubmit={save}>
          <fieldset className={styles.stack} disabled={Boolean(pending)}>
            <label className={styles.actions}>
              <input
                type="checkbox"
                checked={enabled}
                onChange={(event) => setEnabled(event.target.checked)}
              />
              {L(
                "Automatischen Zeitplan aktivieren",
                "Enable automatic schedule",
              )}
            </label>
            <div className={styles.formGrid}>
              <label className={styles.field}>
                <span className="field-label">
                  {L(
                    "Abrufintervall in Minuten",
                    "Retrieval interval in minutes",
                  )}
                </span>
                <Input
                  type="number"
                  required
                  min={1}
                  max={10080}
                  step={1}
                  value={interval}
                  onChange={(event) => setIntervalValue(event.target.value)}
                />
              </label>
              <label className={styles.field}>
                <span className="field-label">
                  {L("Abrufweg", "Retrieval method")}
                </span>
                <select
                  className="input"
                  value={source}
                  onChange={(event) => {
                    const nextSource = sources.find(
                      (item) => item === event.target.value,
                    );
                    if (!nextSource || nextSource === source) return;
                    setSource(nextSource);
                    clearFileChoice();
                  }}
                >
                  {sources.map((item) => (
                    <option key={item} value={item}>
                      {sourceLabels[item]}
                    </option>
                  ))}
                </select>
              </label>
              <label className={styles.field}>
                <span className="field-label">
                  {L("Datenformat", "Document format")}
                </span>
                <select
                  className="input"
                  value={format}
                  onChange={(event) => {
                    const nextFormat =
                      event.target.value === "xml" ? "xml" : "csv";
                    if (nextFormat === format) return;
                    setFormat(nextFormat);
                    clearFileChoice();
                  }}
                >
                  {supplierFeedFormat.options.map((item) => (
                    <option key={item} value={item}>
                      {item.toUpperCase()}
                    </option>
                  ))}
                </select>
              </label>
              <label className={styles.field}>
                <span className="field-label">{fileInput.name}</span>
                <Input
                  key={source + ":" + format}
                  type="file"
                  accept={fileInput.accept}
                  onChange={(event) => {
                    setFile(event.target.files?.[0] ?? null);
                    setUploadedFile(null);
                    setNotice(null);
                  }}
                />
              </label>
              {!isXml && (
                <label className={styles.field}>
                  <span className="field-label">
                    {L("Trennzeichen", "Delimiter")}
                  </span>
                  <select
                    className="input"
                    value={delimiter}
                    onChange={(event) =>
                      setDelimiter(
                        event.target.value as FeedConfig["delimiter"],
                      )
                    }
                  >
                    <option value=",">{L("Komma", "Comma")}</option>
                    <option value=";">{L("Semikolon", "Semicolon")}</option>
                    <option value={"\t"}>{L("Tabulator", "Tab")}</option>
                  </select>
                </label>
              )}
              {kind === "stock" && (
                <label className={styles.field}>
                  <span className="field-label">
                    {L(
                      "Meldezeitpunkt der Datei (Ortszeit)",
                      "File report time (local time)",
                    )}
                  </span>
                  <Input
                    required
                    type="datetime-local"
                    step={1}
                    value={observed}
                    onChange={(event) => setObserved(event.target.value)}
                  />
                </label>
              )}
              {mappedColumns.map((column) => (
                <label className={styles.field} key={column}>
                  <span className="field-label">{labels[column]}</span>
                  <Input
                    required={column !== "supplierSku" && column !== "gtin"}
                    maxLength={128}
                    value={columns[column] ?? ""}
                    onChange={(event) =>
                      setColumns((current) => ({
                        ...current,
                        [column]: event.target.value,
                      }))
                    }
                  />
                </label>
              ))}
            </div>
            {isFixture && (
              <p className="field-hint">
                {L(
                  "Wähle eine lokale Testdatei der Version 1 für den gewählten Abrufweg und das Datenformat.",
                  "Use a local version 1 test fixture for the selected retrieval method and document format.",
                )}
              </p>
            )}
            {isXml && (
              <p className="field-hint">
                {isFixture
                  ? L(
                      "Das XML-Dokument in der Testdatei enthält <supplierData> mit einem <row> je Datensatz.",
                      "The XML document in the test fixture uses <supplierData> with one <row> per record.",
                    )
                  : L(
                      "Das XML-Dokument beginnt mit der UTF-8-Deklaration und enthält <supplierData> mit einem <row> je Datensatz.",
                      "Use a UTF-8 XML declaration and a <supplierData> element with one <row> per record.",
                    )}
              </p>
            )}
          </fieldset>
          {notice && <Alert kind={notice.kind}>{notice.text}</Alert>}
          {pending && (
            <Loading
              label={
                pending === "save"
                  ? L("Speichert …", "Saving…")
                  : L("Plant Abruf …", "Queuing retrieval…")
              }
            />
          )}
          <div className={styles.actions}>
            <Button type="submit" disabled={Boolean(pending)}>
              {L("Abrufprofil speichern", "Save feed profile")}
            </Button>
            {profile && (
              <Button
                type="button"
                variant="outline"
                disabled={Boolean(pending)}
                onClick={queueRun}
              >
                {runRequest
                  ? L("Abruf erneut senden", "Retry retrieval request")
                  : L("Jetzt abrufen", "Retrieve now")}
              </Button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
