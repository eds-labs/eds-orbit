"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Globe } from "lucide-react";
import { useWorkspace } from "@/components/workspace-context";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Field,
  FieldLabel,
  Input,
  Loading,
  Textarea,
} from "@/components/ui/primitives";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import { api, patch, post, useMutation, useResource } from "@/lib/api";
import { useRecordTransition } from "@/platform/ui/record-transition";
import type { Locale } from "@/lib/i18n";
import {
  analyticsPath,
  analyticsSiteLabel,
  measurementSite,
  dateLabel,
  parseOrigins,
  sitePath,
  validOrigins,
  type AnalyticsSite,
  type AnalyticsSites,
  type AnalyticsTestKind,
  type TrackingCode,
} from "./api";
import { analyticsText } from "./labels";
import styles from "./analytics.module.css";

type Mode = "sites" | "tracking" | "privacy";
export function AnalyticsAdministration({ mode = "sites" }: { mode?: Mode }) {
  const { project, locale } = useWorkspace();
  return (
    <SiteWorkspace
      key={`${project.id}:${locale}`}
      projectId={project.id}
      timezone={project.timezone}
      locale={locale}
      mode={mode}
    />
  );
}
function SiteWorkspace({
  projectId,
  timezone,
  locale,
  mode,
}: {
  projectId: string;
  timezone: string;
  locale: Locale;
  mode: Mode;
}) {
  const t = analyticsText(locale);
  const resource = useResource<AnalyticsSites>(
    analyticsPath(projectId, "/sites?trafficClass=all"),
  );
  const [selected, setSelected] = useState<AnalyticsSite | null>(null);
  const [editing, setEditing] = useState<AnalyticsSite | "new" | null>(null);
  const [editorRevision, setEditorRevision] = useState(0);
  const [saved, setSaved] = useState(false);
  const previousManage = useRef(false);
  const canManage =
    !resource.error &&
    (resource.data
      ? resource.data.canManage
      : resource.loading && previousManage.current);
  useEffect(() => {
    if (resource.data) previousManage.current = resource.data.canManage;
    if (resource.error) previousManage.current = false;
  }, [resource.data, resource.error]);
  useEffect(() => {
    if (!resource.data) return;
    setSelected(
      (previous) =>
        resource.data!.sites.find((site) => site.id === previous?.id) ??
        measurementSite(resource.data!.sites) ??
        null,
    );
  }, [resource.data]);
  useEffect(() => {
    if (resource.error) {
      setSelected(null);
      setEditing(null);
    }
  }, [resource.error]);
  useEffect(() => {
    if (!selected || editing) return;
    const timer = setInterval(() => {
      if (!document.hidden) resource.refresh();
    }, 30000);
    return () => clearInterval(timer);
  }, [selected?.id, selected?.sync.state, editing, resource.refresh]);
  function choose(id: string) {
    if (editing && !window.confirm(t.discard)) return;
    setEditing(null);
    setSaved(false);
    setSelected(resource.data?.sites.find((site) => site.id === id) ?? null);
  }
  function finished(site: AnalyticsSite) {
    setEditing(null);
    setSelected(site);
    setSaved(true);
    resource.refresh();
  }
  return (
    <div className={styles.workspace}>
      <PageHead
        title={
          mode === "sites"
            ? t.sites
            : mode === "tracking"
              ? t.tracking
              : t.privacy
        }
        description={t.intro}
      >
        <Button
          variant="outline"
          disabled={resource.loading}
          onClick={resource.refresh}
        >
          {t.refresh}
        </Button>
        {canManage && !editing && (
          <Button
            onClick={() => {
              setEditing("new");
              setSaved(false);
            }}
          >
            {t.create}
          </Button>
        )}
      </PageHead>
      <ResourceError error={resource.error} retry={resource.refresh} />
      {resource.loading && !selected && <Loading />}
      {resource.data && !canManage && (
        <p className="field-hint">{t.readonly}</p>
      )}
      {saved && <p role="status">{t.saved}</p>}
      {!!resource.data?.sites.length && (
        <Field>
          <FieldLabel htmlFor="analytics-site">{t.select}</FieldLabel>
          <select
            id="analytics-site"
            value={selected?.id ?? ""}
            onChange={(event) => choose(event.target.value)}
          >
            {resource.data.sites.map((site) => (
              <option key={site.id} value={site.id}>
                {analyticsSiteLabel(site, locale)} · {site.kind === "app" ? t.app : t.website}
              </option>
            ))}
          </select>
        </Field>
      )}
      {!resource.loading &&
        !resource.error &&
        resource.data?.sites.length === 0 &&
        !editing && <Empty icon={Globe} title={t.empty} />}
      {editing && canManage && (
        <SiteForm
          key={`${editing === "new" ? "new" : editing.id}:${editorRevision}`}
          projectId={projectId}
          site={editing === "new" ? undefined : editing}
          regularSites={resource.data?.sites.filter((site) => site.trafficClass !== "test")}
          timezone={timezone}
          locale={locale}
          onCancel={() => setEditing(null)}
          onReload={(site) => {
            setEditing(site);
            setSelected(site);
            setEditorRevision((value) => value + 1);
          }}
          onSaved={finished}
        />
      )}
      {selected && !editing && !resource.error && (
        <SiteDetails
          key={selected.id}
          site={selected}
          relatedSiteName={resource.data?.sites.find((site) => site.id === selected.measurementSiteId)?.name}
          projectId={projectId}
          locale={locale}
          mode={mode}
          canManage={canManage}
          onEdit={() => {
            setEditing(selected);
            setSaved(false);
          }}
          onChanged={(site) => {
            setSelected(site);
            resource.refresh();
          }}
        />
      )}
    </div>
  );
}

export function SiteForm({
  projectId,
  site,
  regularSites = [],
  timezone,
  locale,
  onCancel,
  onSaved,
  onReload,
}: {
  projectId: string;
  site?: AnalyticsSite;
  regularSites?: AnalyticsSite[];
  timezone: string;
  locale: Locale;
  onCancel(): void;
  onSaved(site: AnalyticsSite): void;
  onReload?(site: AnalyticsSite): void;
}) {
  const t = analyticsText(locale);
  const [name, setName] = useState(site?.name ?? "");
  const [kind, setKind] = useState<"website" | "app">(site?.kind ?? "website");
  const [origins, setOrigins] = useState(site?.allowedOrigins.join("\n") ?? "");
  const [zone, setZone] = useState(site?.timezone ?? timezone);
  const [enabled, setEnabled] = useState(site?.enabled ?? false);
  const [consent, setConsent] = useState(site?.consentRequired ?? true);
  const [days, setDays] = useState(site?.retentionDays ?? 90);
  const [testStream, setTestStream] = useState(false);
  const [testKind, setTestKind] = useState<AnalyticsTestKind>("test");
  const [measurementSiteId, setMeasurementSiteId] = useState("");
  const [validation, setValidation] = useState(false);
  const mutation = useMutation();
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (validation || mutation.error) errorRef.current?.focus();
  }, [validation, mutation.error]);
  const formRef = useRef<HTMLFormElement>(null);
  const dirty =
    testStream ||
    name !== (site?.name ?? "") ||
    kind !== (site?.kind ?? "website") ||
    origins !== (site?.allowedOrigins.join("\n") ?? "") ||
    zone !== (site?.timezone ?? timezone) ||
    enabled !== (site?.enabled ?? false) ||
    consent !== (site?.consentRequired ?? true) ||
    days !== (site?.retentionDays ?? 90);
  const transition = useRecordTransition({
    dirty,
    saving: mutation.pending,
    save: saveDraft,
    discard: () => {},
    locale,
  });
  async function saveDraft(): Promise<boolean> {
    if (!formRef.current?.reportValidity()) return false;
    const allowedOrigins = parseOrigins(origins);
    if (!validOrigins(allowedOrigins)) {
      setValidation(true);
      return false;
    }
    setValidation(false);
    const body = {
      name: name.trim(),
      kind,
      allowedOrigins,
      timezone: zone.trim(),
      enabled,
      consentRequired: consent,
      retentionDays: days,
    };
    const result = await mutation.run(() =>
      site
        ? patch<AnalyticsSite>(sitePath(projectId, site.id), {
            ...body,
            version: site.version,
          })
        : post<AnalyticsSite>(analyticsPath(projectId, "/sites"), {
            ...body,
            ...(testStream && { trafficClass: "test", testKind, measurementSiteId }),
          }),
    );
    if (result) onSaved(result);
    return Boolean(result);
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    void saveDraft();
  }
  return (
    <form
      ref={formRef}
      className={`panel ${styles.form}`}
      onSubmit={submit}
      aria-label={site ? t.edit : t.create}
    >
      <h2>{site ? t.edit : t.create}</h2>
      {(validation || mutation.error) && (
        <p role="alert" tabIndex={-1} ref={errorRef}>
          {validation ? t.invalidOrigins : t.failure}
        </p>
      )}
      <Field>
        <FieldLabel htmlFor="analytics-name">{t.name}</FieldLabel>
        <Input
          id="analytics-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          maxLength={120}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="analytics-kind">{t.kind}</FieldLabel>
        <select
          id="analytics-kind"
          value={kind}
          onChange={(e) => setKind(e.target.value as "website" | "app")}
        >
          <option value="website">{t.website}</option>
          <option value="app">{t.app}</option>
        </select>
      </Field>
      {!site && (
        <>
          <Field>
            <FieldLabel htmlFor="analytics-traffic-class">{t.trafficClass}</FieldLabel>
            <select
              id="analytics-traffic-class"
              value={testStream ? "test" : "measurement"}
              onChange={(event) => setTestStream(event.target.value === "test")}
            >
              <option value="measurement">{t.measurementTraffic}</option>
              <option value="test" disabled={!regularSites.length}>{t.testTraffic}</option>
            </select>
            {!regularSites.length && <p className="field-hint">{t.testUnavailable}</p>}
          </Field>
          {testStream && (
            <>
              <Field>
                <FieldLabel htmlFor="analytics-test-kind">{t.testKind}</FieldLabel>
                <select
                  id="analytics-test-kind"
                  value={testKind}
                  onChange={(event) => setTestKind(event.target.value as AnalyticsTestKind)}
                >
                  {Object.entries(t.testKinds).map(([key, label]) => (
                    <option key={key} value={key}>{label}</option>
                  ))}
                </select>
              </Field>
              <Field>
                <FieldLabel htmlFor="analytics-measurement-site">{t.measurementSite}</FieldLabel>
                <select
                  id="analytics-measurement-site"
                  value={measurementSiteId}
                  onChange={(event) => setMeasurementSiteId(event.target.value)}
                  required
                >
                  <option value="">{t.selectMeasurementSite}</option>
                  {regularSites.map((choice) => (
                    <option key={choice.id} value={choice.id}>{choice.name}</option>
                  ))}
                </select>
                <p className="field-hint">{t.testSetupHint} {t.testLocked}</p>
              </Field>
            </>
          )}
        </>
      )}
      <Field>
        <FieldLabel htmlFor="analytics-origins">{t.origins}</FieldLabel>
        <Textarea
          id="analytics-origins"
          rows={3}
          value={origins}
          onChange={(e) => setOrigins(e.target.value)}
          aria-describedby="analytics-origins-hint"
          required
        />
        <p id="analytics-origins-hint" className="field-hint">
          {t.originHint}
        </p>
      </Field>
      <Field>
        <FieldLabel htmlFor="analytics-timezone">{t.timezone}</FieldLabel>
        <Input
          id="analytics-timezone"
          value={zone}
          onChange={(e) => setZone(e.target.value)}
          required
          maxLength={100}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="analytics-retention">{t.retention}</FieldLabel>
        <Input
          id="analytics-retention"
          type="number"
          min={1}
          max={730}
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
          required
        />
        <p className="field-hint">{t.retentionHint}</p>
      </Field>
      <label className={styles.check}>
        <input
          type="checkbox"
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
        />
        {t.consent}
      </label>
      <p className="field-hint">{t.privacyHint}</p>
      <label className={styles.check}>
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
        />
        {t.enabled}
      </label>
      <div className={styles.actions}>
        <Button type="submit" disabled={mutation.pending}>
          {t.save}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={mutation.pending}
          onClick={() => transition.run(onCancel)}
        >
          {t.cancel}
        </Button>
      </div>
      {mutation.error && site && onReload && (
        <Button
          type="button"
          variant="outline"
          disabled={mutation.pending}
          onClick={() =>
            transition.run(() => {
              void mutation.run(async () => {
                const latest = await api<AnalyticsSites>(
                  analyticsPath(projectId, "/sites?trafficClass=all"),
                );
                const current = latest.sites.find(
                  (value) => value.id === site.id,
                );
                if (!current || !latest.canManage)
                  throw new Error("ANALYTICS_UNAVAILABLE");
                onReload(current);
              });
            })
          }
        >
          {t.reload}
        </Button>
      )}
      {transition.dialog}
    </form>
  );
}

/** Core intent and collector freshness are separate from effective capture. */
export function ConfigurationStatus({
  site,
  locale,
  now = Date.now(),
}: {
  site: Pick<AnalyticsSite, "enabled" | "sync">;
  locale: Locale;
  now?: number;
}) {
  const t = analyticsText(locale);
  const stale =
    site.sync.validUntil !== null && Date.parse(site.sync.validUntil) <= now;
  const requested = site.enabled ? t.requestedActive : t.requestedDisabled;
  return (
    <>
      <div className={styles.badges}>
        <Badge>
          {site.sync.state === "synced"
            ? site.enabled
              ? t.active
              : t.disabled
            : requested}
        </Badge>
        <Badge>{t[site.sync.state]}</Badge>
      </div>
      {stale && (
        <Alert kind="warning">
          <strong>{t.stale}</strong>
          <p>{t.staleHint}</p>
        </Alert>
      )}
    </>
  );
}

function SiteDetails({
  site,
  relatedSiteName,
  projectId,
  locale,
  mode,
  canManage,
  onEdit,
  onChanged,
}: {
  site: AnalyticsSite;
  relatedSiteName?: string;
  projectId: string;
  locale: Locale;
  mode: Mode;
  canManage: boolean;
  onEdit(): void;
  onChanged(site: AnalyticsSite): void;
}) {
  const t = analyticsText(locale);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className={styles.sections}>
      <section className="panel" aria-label={site.name}>
        <div className={`panel-head ${styles.heading}`}>
          <h2>{site.name}</h2>
          {canManage && (
            <Button variant="outline" onClick={onEdit}>
              {t.edit}
            </Button>
          )}
        </div>
        <div className={`panel-body ${styles.body}`}>
          <ConfigurationStatus site={site} locale={locale} now={now} />
          {site.trafficClass === "test" && (
            <p>
              <Badge>{t.testKinds[site.testKind ?? "test"]}</Badge>
            </p>
          )}
          <dl className={styles.facts}>
            {site.trafficClass === "test" && (
              <div>
                <dt>{t.measurementSite}</dt>
                <dd>{relatedSiteName ?? "—"}</dd>
              </div>
            )}
            <div>
              <dt>{t.trackingId}</dt>
              <dd>
                <code>{site.trackingId}</code>
              </dd>
            </div>
            <div>
              <dt>{t.origins}</dt>
              <dd>
                {site.allowedOrigins.map((origin) => (
                  <div key={origin}>{origin}</div>
                ))}
              </dd>
            </div>
            <div>
              <dt>{t.timezone}</dt>
              <dd>{site.timezone}</dd>
            </div>
            <div>
              <dt>{t.retention}</dt>
              <dd>{site.retentionDays}</dd>
            </div>
            <div>
              <dt>{t.consent}</dt>
              <dd>
                {site.consentRequired
                  ? locale === "de"
                    ? "Ja"
                    : "Yes"
                  : locale === "de"
                    ? "Nein"
                    : "No"}
              </dd>
            </div>
            <div>
              <dt>{t.lastSynced}</dt>
              <dd>{dateLabel(site.sync.lastSyncedAt, locale)}</dd>
            </div>
            <div>
              <dt>{t.validUntil}</dt>
              <dd>{dateLabel(site.sync.validUntil, locale)}</dd>
            </div>
          </dl>
          <p className="field-hint">{t.syncHint}</p>
          {site.sync.state === "error" && <p role="alert">{t.error}</p>}
        </div>
      </section>
      {mode === "privacy" && (
        <section className="panel">
          <h2>{t.privacy}</h2>
          <p>{t.privacyHint}</p>
          <p>{t.retentionHint}</p>
        </section>
      )}
      {mode !== "privacy" && (
        <Tracking site={site} projectId={projectId} locale={locale} />
      )}
      {canManage && (
        <Credentials
          key={site.id}
          site={site}
          projectId={projectId}
          locale={locale}
          onChanged={onChanged}
        />
      )}
    </div>
  );
}
function CopyText({
  value,
  label,
  locale,
}: {
  value: string;
  label: string;
  locale: Locale;
}) {
  const t = analyticsText(locale);
  const [state, setState] = useState<"copied" | "copyFailed" | null>(null);
  return (
    <div className={styles.copy}>
      <pre className={styles.code} tabIndex={0} aria-label={label}>
        {value}
      </pre>
      <Button
        variant="outline"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setState("copied");
          } catch {
            setState("copyFailed");
          }
        }}
      >
        {t.copy}
      </Button>
      {state && <p role="status">{t[state]}</p>}
    </div>
  );
}
function Tracking({
  site,
  projectId,
  locale,
}: {
  site: AnalyticsSite;
  projectId: string;
  locale: Locale;
}) {
  const t = analyticsText(locale);
  const resource = useResource<TrackingCode>(
    sitePath(projectId, site.id, `/tracking-code?version=${site.version}`),
  );
  return (
    <section className="panel" aria-label={t.tracking}>
      <h2>{t.tracking}</h2>
      <div className={`panel-body ${styles.body}`}>
        <ResourceError error={resource.error} retry={resource.refresh} />
        {resource.loading && <Loading />}
        {resource.data && (
          <>
            <p className="field-hint">{t.snippetHint}</p>
            {resource.data.collectorUrl ? (
              <CopyText
                value={resource.data.example}
                label={t.tracking}
                locale={locale}
              />
            ) : (
              <p>{t.notConfigured}</p>
            )}
          </>
        )}
      </div>
    </section>
  );
}
function Credentials({
  site,
  projectId,
  locale,
  onChanged,
}: {
  site: AnalyticsSite;
  projectId: string;
  locale: Locale;
  onChanged(site: AnalyticsSite): void;
}) {
  const t = analyticsText(locale);
  const [secret, setSecret] = useState<string | null>(null);
  const mutation = useMutation();
  useEffect(() => {
    const clear = () => {
      if (document.visibilityState === "hidden") setSecret(null);
    };
    document.addEventListener("visibilitychange", clear);
    return () => document.removeEventListener("visibilitychange", clear);
  }, []);
  async function issue() {
    if (site.serverCredentialConfigured && !window.confirm(t.confirmRotate))
      return;
    setSecret(null);
    const result = await mutation.run(() =>
      post<{ site: AnalyticsSite; secret: string }>(
        sitePath(projectId, site.id, "/server-credential"),
        { version: site.version },
      ),
    );
    if (result) {
      onChanged(result.site);
      setSecret(result.secret);
    }
  }
  async function revoke() {
    if (!window.confirm(t.confirmRevoke)) return;
    setSecret(null);
    const result = await mutation.run(() =>
      api<{ site: AnalyticsSite }>(
        sitePath(projectId, site.id, "/server-credential"),
        { method: "DELETE", body: JSON.stringify({ version: site.version }) },
      ),
    );
    if (result) onChanged(result.site);
  }
  return (
    <section className="panel" aria-label={t.credentials}>
      <h2>{t.credentials}</h2>
      <div className={`panel-body ${styles.body}`}>
        <p>
          {site.sync.state === "synced"
            ? site.serverCredentialConfigured
              ? t.configured
              : t.absent
            : site.serverCredentialConfigured
              ? t.requestedCredential
              : t.requestedNoCredential}
        </p>
        <p className="field-hint">{t.credentialHint}</p>
        {mutation.error && <Alert kind="error">{t.failure}</Alert>}
        <div className={styles.actions}>
          <Button disabled={mutation.pending} onClick={issue}>
            {site.serverCredentialConfigured ? t.rotate : t.issue}
          </Button>
          {site.serverCredentialConfigured && (
            <Button
              variant="outline"
              disabled={mutation.pending}
              onClick={revoke}
            >
              {t.revoke}
            </Button>
          )}
        </div>
        {secret && (
          <div role="region" aria-label={t.once}>
            <p>{t.once}</p>
            <CopyText value={secret} label={t.credentials} locale={locale} />
            <Button variant="outline" onClick={() => setSecret(null)}>
              {t.hide}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
