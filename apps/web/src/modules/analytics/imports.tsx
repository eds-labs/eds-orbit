"use client";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  Alert,
  Badge,
  Button,
  Field,
  FieldLabel,
  Loading,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { post, useMutation, useResource } from "@/lib/api";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import { requestRecordNavigation } from "@/platform/ui/record-transition";
import { analyticsImportsTable } from "../../../../../packages/studio/src/table-references";
import {
  analyticsPath,
  dateLabel,
  sitePath,
  type AnalyticsSite,
  type AnalyticsSites,
} from "./api";
import type { ConversionConfiguration } from "./conversion-api";
import { AnalyticsProfileTable } from "./conversion-table";
import { ImportSetup } from "./import-setup";
import { ImportHistory } from "./import-history";
import { PrimaryProviderSelection } from "./provider-selection";
import { ImportComparison } from "./import-comparison";
import { importText } from "./import-labels";
import { reasonText } from "./report-labels";
import type {
  ImportSource,
  ImportPreview,
  ImportRequest,
  ImportRun,
  ProviderComparison,
} from "./import-api";
import styles from "./reports.module.css";
export function AnalyticsImports() {
  const { project } = useWorkspace();
  return <ImportsWorkspace key={project.id} />;
}
function ImportsWorkspace() {
  const { project, locale } = useWorkspace();
  const search = useSearchParams();
  const t = importText(locale);
  const sites = useResource<AnalyticsSites>(
    analyticsPath(project.id, "/sites"),
  );
  const [selected, setSelected] = useState(search?.get("site") ?? "");
  const site = sites.data?.sites.find((site) => site.id === selected);
  return (
    <div className={styles.workspace}>
      <PageHead title={t.title} description={t.intro} />
      <ResourceError error={sites.error} retry={sites.refresh} />
      {sites.loading && !sites.data && <Loading />}
      <Field>
        <FieldLabel htmlFor="import-target">{t.target}</FieldLabel>
        <select
          id="import-target"
          value={selected}
          onChange={(event) => {
            const value = event.target.value;
            requestRecordNavigation(() => setSelected(value), "in-place");
          }}
        >
          <option value="">{t.choose}</option>
          {selected && !site && (
            <option value={selected} disabled>
              {t.sourceRevoked}
            </option>
          )}
          {sites.data?.sites.map((site) => (
            <option key={site.id} value={site.id}>
              {site.name}
            </option>
          ))}
        </select>
      </Field>
      {site && !sites.error && <ScopedImports key={site.id} site={site} />}
      <p className="field-hint">{t.noPrimarySwitch}</p>
    </div>
  );
}
type ImportList = { imports: ImportRun[]; canManage: boolean };
function ScopedImports({ site }: { site: AnalyticsSite }) {
  const { project, locale } = useWorkspace();
  const t = importText(locale);
  const base = sitePath(project.id, site.id, "/imports");
  const resource = useResource<ImportList>(base);
  const [listing, setListing] = useState<ImportList | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [selected, setSelected] = useState("");
  const [generation, setGeneration] = useState(0);
  const [comparison, setComparison] = useState<ProviderComparison | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const mutation = useMutation();
  const canManage = listing?.canManage === true && !blocked && !resource.error;
  const sources = useResource<{ sources: ImportSource[] }>(
    canManage ? `${base}/sources` : null,
  );
  const config = useResource<ConversionConfiguration>(
    canManage ? sitePath(project.id, site.id, "/conversion-config") : null,
  );
  const detail = useResource<ImportRun>(
    selected ? `${base}/${encodeURIComponent(selected)}` : null,
  );
  const [retainedRun, setRetainedRun] = useState<ImportRun | null>(null);
  const run =
    retainedRun?.id === selected && !detail.error ? retainedRun : null;
  useEffect(() => {
    if (resource.data) setListing(resource.data);
    if (resource.error?.status === 403) setBlocked(true);
  }, [resource.data, resource.error]);
  useEffect(() => {
    if (detail.data) setRetainedRun(detail.data);
  }, [detail.data]);
  useEffect(() => {
    if (
      !listing?.imports.some((run) =>
        ["queued", "running", "retry_scheduled"].includes(run.status),
      )
    )
      return;
    const timer = setInterval(() => {
      if (!document.hidden) {
        resource.refresh();
        if (selected) detail.refresh();
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [listing, resource.refresh, detail.refresh, selected]);
  async function execute<T>(task: () => Promise<T>) {
    return mutation.run(async () => {
      try {
        return await task();
      } catch (error) {
        if ((error as { status?: number }).status === 403) {
          setBlocked(true);
          setPreview(null);
        }
        if ((error as { status?: number }).status === 409) {
          setPreview(null);
          throw new Error(t.fingerprintChanged);
        }
        throw error;
      }
    });
  }
  async function previewImport(input: ImportRequest) {
    setPreview(null);
    const result = await execute(() =>
      post<ImportPreview>(`${base}/preview`, input),
    );
    if (result) setPreview(result);
  }
  async function start() {
    if (!preview || !canManage) return;
    const result = await execute(() =>
      post<ImportRun>(base, {
        ...preview.input,
        fingerprint: preview.fingerprint,
      }),
    );
    if (result) {
      setSelected(result.id);
      setRetainedRun(result);
      setPreview(null);
      setGeneration((value) => value + 1);
      resource.refresh();
    }
  }
  async function retry() {
    if (!run || !run.canRetry || !canManage) return;
    const result = await execute(() =>
      post<ImportRun>(`${base}/${encodeURIComponent(run.id)}/retry`, {
        version: run.version,
      }),
    );
    if (result) {
      setRetainedRun(result);
      resource.refresh();
    }
  }
  const status = (value: string) => t[value as keyof typeof t] ?? value;
  if (resource.error?.status === 403 || resource.error?.status === 404)
    return <ResourceError error={resource.error} retry={resource.refresh} />;
  return (
    <>
      <ResourceError error={resource.error} retry={resource.refresh} />
      {!listing && resource.loading && <Loading />}
      {listing && !canManage && (
        <Alert kind={blocked ? "warning" : undefined}>
          {blocked ? t.sourceRevoked : t.readOnly}
        </Alert>
      )}
      {canManage && (
        <section className="panel">
          <div className="panel-head">
            <h2>{t.source}</h2>
          </div>
          <div className={`panel-body ${styles.body}`}>
            <p className="field-hint">{t.previewHint}</p>
            <ResourceError
              error={sources.error || config.error}
              retry={() => {
                sources.refresh();
                config.refresh();
              }}
            />
            {(sources.loading || config.loading) && <Loading />}
            {sources.data && config.data && !sources.error && !config.error && (
              <ImportSetup
                key={generation}
                sources={sources.data.sources}
                goals={config.data.goals.filter(
                  (goal) => goal.kind !== "business",
                )}
                timezone={site.timezone}
                locale={locale}
                canManage={canManage}
                busy={mutation.pending}
                onPreview={(input) => void previewImport(input)}
                onInvalidate={() => setPreview(null)}
              />
            )}
          </div>
        </section>
      )}
      {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
      {preview && canManage && (
        <section className="panel">
          <div className="panel-head">
            <h2>{t.previewTitle}</h2>
          </div>
          <div className={`panel-body ${styles.body}`}>
            <p>
              {preview.source.label} · {preview.input.matomoSiteId} →{" "}
              {preview.target.name}
            </p>
            <p>
              {preview.input.startDate} – {preview.input.endDate} ·{" "}
              {preview.input.timezone}
            </p>
            <p>
              {t.total}: {preview.coverage.totalRows} · {t.rows}:{" "}
              {preview.coverage.previewRows}
            </p>
            <p>
              {locale === "de"
                ? "Tage ohne Beobachtungen"
                : "Days without observations"}
              : {preview.coverage.missingDays.length}
            </p>
            <ul>
              {preview.warnings.map((reason) => (
                <li key={reason}>{reasonText(reason, locale)}</li>
              ))}
            </ul>
            <p className="field-hint">{t.aggregatesOnly}</p>
            <Alert>
              {locale === "de"
                ? `Die Zielwebsite bewahrt Daten ${site.retentionDays} Tage auf. Auch importierte Kopien unterliegen dieser Frist und können danach gelöscht werden. Die ursprüngliche Matomo-/Core-Historie bleibt unverändert. Die Frist wird durch diesen Import nicht erhöht.`
                : `The target site retains data for ${site.retentionDays} days. Imported copies follow this policy and may be deleted afterward. Original Matomo/Core history remains unchanged. This import does not extend retention.`}
            </Alert>
            <Button disabled={mutation.pending} onClick={() => void start()}>
              {t.startImport}
            </Button>
          </div>
        </section>
      )}
      <section className="panel">
        <div className="panel-head">
          <h2>{t.runs}</h2>
          <Button variant="outline" onClick={resource.refresh}>
            {t.refresh}
          </Button>
        </div>
        {listing?.imports.length ? (
          <AnalyticsProfileTable
            definition={analyticsImportsTable}
            projectId={project.id}
            locale={locale}
            rows={listing.imports}
            rowKey={(run) => run.id}
            cell={(item, column) =>
              column === "id" ? (
                <Button
                  variant="ghost"
                  onClick={() => setSelected(item.id)}
                  aria-label={`${t.details}: ${item.id}`}
                >
                  {item.id.slice(0, 8)}
                </Button>
              ) : column === "status" ? (
                status(item.status)
              ) : column === "updatedAt" ? (
                dateLabel(item.updatedAt, locale)
              ) : column === "startDate" || column === "endDate" ? (
                item.spec[column]
              ) : (
                (item.progress[column as "processedRows" | "totalRows"] ?? "—")
              )
            }
          />
        ) : (
          <p className="panel-note">{t.noRuns}</p>
        )}
      </section>
      <PrimaryProviderSelection
        projectId={project.id}
        siteId={site.id}
        sources={sources.data?.sources ?? []}
        review={comparison}
        locale={locale}
      />
      <ResourceError error={detail.error} retry={detail.refresh} />
      {selected && detail.loading && !run && <Loading />}
      {run && (
        <>
          <section className="panel">
            <div className="panel-head">
              <h2>
                {t.run} · {run.id.slice(0, 8)}
              </h2>
              <Badge>{status(run.status)}</Badge>
            </div>
            <div className={`panel-body ${styles.body}`}>
              <p>
                {run.spec.startDate} – {run.spec.endDate} · {run.spec.timezone}
              </p>
              <p>
                {t.sourceDefinition}: {run.spec.metricDefinition}
                <br />
                {t.sourceSite}: {run.spec.externalSiteId} · {t.connection}:{" "}
                {run.spec.connectionId}
              </p>
              <p>
                {t.progress}: {run.progress.processedRows} /{" "}
                {run.progress.totalRows} · {t.checkpoint}:{" "}
                {run.progress.checkpoint}
              </p>
              <p className="field-hint">
                {t.updated}: {dateLabel(run.updatedAt, locale)}
              </p>
              {run.error && (
                <Alert kind="warning">{reasonText(run.error, locale)}</Alert>
              )}
              {canManage && run.canRetry && (
                <>
                  <p className="field-hint">{t.checkpointHelp}</p>
                  <Button
                    disabled={mutation.pending}
                    onClick={() => void retry()}
                  >
                    {t.retry}
                  </Button>
                </>
              )}
            </div>
          </section>
          <ImportHistory
            key={`history:${run.id}`}
            projectId={project.id}
            run={run}
            locale={locale}
          />
          <ImportComparison
            key={`comparison:${run.id}`}
            projectId={project.id}
            site={site}
            importId={run.id}
            locale={locale}
            onReview={setComparison}
          />
        </>
      )}
    </>
  );
}
