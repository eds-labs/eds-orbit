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
  supplierFeedProfiles,
  type SupplierFeedKind,
  type SupplierFeedProfile,
  type SupplierFeedRun,
} from "../../../../../packages/schemas/src/supplier-feed-profiles";
import { supplierCsvByteLimit } from "../../../../../packages/schemas/src/supplier-import-preview";
import type { z } from "zod";
import { label, purchasingError, useScopedResource } from "./requests";
import {
  readImportRequestId,
  supplierImportRequestUncertain,
  writeImportRequestId,
} from "./supplier-import-requests";
import styles from "./supplier-workspace.module.css";

type Profiles = z.output<typeof supplierFeedProfiles>;
type FeedConfig = SupplierFeedProfile["config"];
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
      return L(
        "Prüfe die gespeicherte CSV-Datei.",
        "Check the stored CSV file.",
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
        "Prüfe die Datenzeilen und Spaltenzuordnung der CSV-Datei.",
        "Check the CSV rows and column mapping.",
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
  return purchasingError(problem, locale);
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
}: {
  supplierPath: string;
  supplierActive: boolean;
  onStockFetched: () => void;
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
  const labels: Record<ColumnName, string> = {
    supplierSku: L(
      "Spalte für Lieferantenartikelnummer",
      "Supplier SKU column name",
    ),
    gtin: L("Spalte für GTIN", "GTIN column name"),
    quantity: L("Spalte für Menge", "Quantity column name"),
    unitCode: L("Spalte für Einkaufseinheit", "Purchasing unit column name"),
    net: L("Spalte für Nettopreis", "Net price column name"),
    currency: L("Spalte für Währung", "Currency column name"),
    validFrom: L("Spalte für Gültigkeitsdatum", "Effective date column name"),
  };
  const mappedColumns: ColumnName[] =
    kind === "stock"
      ? ["supplierSku", "gtin", "quantity", "unitCode"]
      : ["supplierSku", "gtin", "net", "currency", "unitCode", "validFrom"];

  function config(): FeedConfig | null {
    const common = {
      ...(columns.supplierSku?.trim()
        ? { supplierSku: columns.supplierSku.trim() }
        : {}),
      ...(columns.gtin?.trim() ? { gtin: columns.gtin.trim() } : {}),
      unitCode: columns.unitCode?.trim() ?? "",
    };
    if (kind === "price")
      return {
        delimiter,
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
      delimiter,
      columns: { ...common, quantity: columns.quantity?.trim() ?? "" },
      observedAt: time.toISOString(),
    };
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (lock.current || !canConfigure) return;
    const fixtureId = uploadedFile ?? (!file ? profile?.fileId : undefined);
    if (
      !fixtureId &&
      (!file || file.size === 0 || file.size > supplierCsvByteLimit)
    ) {
      setNotice({
        kind: "error",
        text: L(
          "Wähle eine UTF-8-CSV-Datei mit höchstens 128 KiB.",
          "Select a UTF-8 CSV file of up to 128 KiB.",
        ),
      });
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
          "Prüfe Intervall, Spaltennamen und gegebenenfalls den Meldezeitpunkt.",
          "Check the interval, column names and report time where applicable.",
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
              "X-File-Type": "text/csv",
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
                  {L("Lokale UTF-8-CSV-Datei", "Local UTF-8 CSV file")}
                </span>
                <Input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={(event) => {
                    setFile(event.target.files?.[0] ?? null);
                    setUploadedFile(null);
                  }}
                />
              </label>
              <label className={styles.field}>
                <span className="field-label">
                  {L("Trennzeichen", "Delimiter")}
                </span>
                <select
                  className="input"
                  value={delimiter}
                  onChange={(event) =>
                    setDelimiter(event.target.value as FeedConfig["delimiter"])
                  }
                >
                  <option value=",">{L("Komma", "Comma")}</option>
                  <option value=";">{L("Semikolon", "Semicolon")}</option>
                  <option value={"\t"}>{L("Tabulator", "Tab")}</option>
                </select>
              </label>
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
