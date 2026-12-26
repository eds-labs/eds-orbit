"use client";
import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Field,
  FieldLabel,
  Loading,
} from "@/components/ui/primitives";
import { put, useMutation, useResource } from "@/lib/api";
import { ResourceError } from "@/platform/ui/collection";
import { useRecordTransition } from "@/platform/ui/record-transition";
import type { AnalyticsBinding } from "@/platform/analytics/website-analytics";
import { sitePath } from "./api";
import type { ImportSource, ProviderComparison } from "./import-api";
import { importText } from "./import-labels";
import styles from "./reports.module.css";
type Selection = {
  siteId: string;
  version: number;
  selection: AnalyticsBinding | null;
  canManage: boolean;
  acceptanceRequired?: boolean;
  review: unknown;
};
type ProductionAcceptance = {
  version: number;
  pilot: { active: boolean } | null;
  latest: {
    ready: boolean;
    fingerprint: string;
    startDate: string;
    endDate: string;
  } | null;
};
export function PrimaryProviderSelection({
  projectId,
  siteId,
  sources,
  review,
  locale,
}: {
  projectId: string;
  siteId: string;
  sources: ImportSource[];
  review: ProviderComparison | null;
  locale: "de" | "en";
}) {
  const resource = useResource<Selection>(
    sitePath(projectId, siteId, "/provider-selection"),
  );
  return (
    <>
      <ResourceError error={resource.error} retry={resource.refresh} />
      {resource.loading && <Loading />}
      {resource.data && !resource.error && (
        <SelectionEditor
          key={`${siteId}:${resource.data.version}`}
          initial={resource.data}
          projectId={projectId}
          sources={sources}
          review={review}
          locale={locale}
          reload={resource.refresh}
        />
      )}
    </>
  );
}
function SelectionEditor({
  initial,
  projectId,
  sources,
  review,
  locale,
  reload,
}: {
  initial: Selection;
  projectId: string;
  sources: ImportSource[];
  review: ProviderComparison | null;
  locale: "de" | "en";
  reload: () => void;
}) {
  const t = importText(locale);
  const [selection, setSelection] = useState<AnalyticsBinding | null>(
    initial.selection,
  );
  const [acknowledged, setAcknowledged] = useState(false);
  const mutation = useMutation();
  const acceptance = useResource<ProductionAcceptance>(
    initial.acceptanceRequired
      ? sitePath(projectId, initial.siteId, "/production-acceptance")
      : null,
  );
  const acceptedRun =
    !acceptance.loading &&
    !acceptance.error &&
    acceptance.data?.version === initial.version &&
    acceptance.data.pilot?.active &&
    acceptance.data.latest?.ready
      ? acceptance.data.latest
      : null;
  const dirty = JSON.stringify(selection) !== JSON.stringify(initial.selection);
  const nativeAllowed = initial.acceptanceRequired
    ? acceptedRun !== null
    : review?.gate.minimumWindowMet === true &&
      review.gate.consecutiveDays >= 7;
  const nativePending = initial.acceptanceRequired
    ? locale === "de"
      ? "Die AP05-Produktionsabnahme steht aus."
      : "AP05 production acceptance is pending."
    : t.gatePending;
  useEffect(
    () => setAcknowledged(false),
    [acceptedRun?.fingerprint, review?.fingerprint],
  );
  const transition = useRecordTransition({
    dirty,
    saving: mutation.pending,
    save: saveSelection,
    discard: () => {},
    locale,
    saveBlockReason:
      selection?.provider === "native" && (!nativeAllowed || !acknowledged)
        ? nativePending
        : undefined,
  });
  async function saveSelection() {
    if (
      !initial.canManage ||
      !dirty ||
      (selection?.provider === "native" && (!nativeAllowed || !acknowledged)) ||
      (selection?.provider === "matomo" &&
        !sources.some(
          (source) =>
            source.binding.connectionId === selection.connectionId &&
            source.binding.siteId === selection.siteId,
        ))
    )
      return false;
    const result = await mutation.run(() =>
      put<Selection>(
        sitePath(projectId, initial.siteId, "/provider-selection"),
        {
          version: initial.version,
          selection,
          ...(selection?.provider === "native" &&
          initial.acceptanceRequired &&
          acceptedRun
            ? {
                productionAcceptance: {
                  fingerprint: acceptedRun.fingerprint,
                  acknowledged: true,
                },
              }
            : {}),
          ...(selection?.provider === "native" &&
          !initial.acceptanceRequired &&
          review
            ? {
                review: {
                  importId: review.importId,
                  startDate: review.period.startDate,
                  endDate: review.period.endDate,
                  fingerprint: review.fingerprint,
                  acknowledged: true,
                },
              }
            : {}),
        },
      ),
    );
    if (result) reload();
    return Boolean(result);
  }
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>{t.primary}</h2>
      </div>
      <div className={`panel-body ${styles.body}`}>
        <p>
          {locale === "de"
            ? "Diese Auswahl steuert ausschließlich die Leser des Primary-Report-Endpunkts. Matomo erfasst weiter; bestehende ausdrückliche SEO-Bindings bleiben unverändert."
            : "This selection only controls consumers of the primary-report endpoint. Matomo keeps collecting; existing explicit SEO bindings remain unchanged."}
        </p>
        <form
          className={styles.body}
          onSubmit={(event) => {
            event.preventDefault();
            void saveSelection();
          }}
        >
          <Field>
            <FieldLabel htmlFor="primary-provider">{t.primary}</FieldLabel>
            <select
              id="primary-provider"
              disabled={!initial.canManage || mutation.pending}
              value={selection?.provider ?? ""}
              onChange={(event) => {
                setAcknowledged(false);
                setSelection(
                  event.target.value === "native"
                    ? { provider: "native", siteId: initial.siteId }
                    : event.target.value === "matomo"
                      ? { provider: "matomo", connectionId: "", siteId: "" }
                      : null,
                );
              }}
            >
              <option value="">
                {locale === "de" ? "Nicht konfiguriert" : "Not configured"}
              </option>
              <option value="native" disabled={!nativeAllowed}>
                Orbit Native Analytics
              </option>
              <option value="matomo">Matomo</option>
            </select>
          </Field>
          {selection?.provider === "matomo" && (
            <Field>
              <FieldLabel htmlFor="primary-matomo">
                {t.connection} · {t.sourceSite}
              </FieldLabel>
              <select
                id="primary-matomo"
                disabled={!initial.canManage || mutation.pending}
                required
                value={
                  selection.connectionId
                    ? `${selection.connectionId}:${selection.siteId}`
                    : ""
                }
                onChange={(event) => {
                  const source = sources.find(
                    (source) =>
                      `${source.binding.connectionId}:${source.binding.siteId}` ===
                      event.target.value,
                  );
                  if (source)
                    setSelection({ provider: "matomo", ...source.binding });
                }}
              >
                <option value="">{t.choose}</option>
                {selection.connectionId &&
                  !sources.some(
                    (source) =>
                      source.binding.connectionId === selection.connectionId &&
                      source.binding.siteId === selection.siteId,
                  ) && (
                    <option
                      value={`${selection.connectionId}:${selection.siteId}`}
                      disabled
                    >
                      {selection.siteId}
                    </option>
                  )}
                {sources.map((source) => (
                  <option
                    key={`${source.binding.connectionId}:${source.binding.siteId}`}
                    value={`${source.binding.connectionId}:${source.binding.siteId}`}
                  >
                    {source.label} · {source.binding.siteId}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {initial.acceptanceRequired && (
            <ResourceError
              error={acceptance.error}
              retry={acceptance.refresh}
            />
          )}
          {!nativeAllowed && <p className="field-hint">{nativePending}</p>}
          {acceptedRun && (
            <p className="field-hint">
              {locale === "de"
                ? "AP05-Abnahme bestanden"
                : "AP05 acceptance passed"}{" "}
              ({acceptedRun.startDate} – {acceptedRun.endDate})
            </p>
          )}
          {selection?.provider === "native" && dirty && (
            <label>
              <input
                type="checkbox"
                required
                checked={acknowledged}
                disabled={
                  !initial.canManage || mutation.pending || !nativeAllowed
                }
                onChange={(event) => setAcknowledged(event.target.checked)}
              />
              {initial.acceptanceRequired
                ? locale === "de"
                  ? "Ich habe die AP05-Abnahme geprüft und bestätige die Provider-Auswahl ausdrücklich."
                  : "I have reviewed AP05 acceptance and explicitly confirm the provider selection."
                : locale === "de"
                  ? "Ich habe den angezeigten Vergleich und die methodischen Unterschiede geprüft und bestätige diese Auswahl ausdrücklich."
                  : "I have reviewed the displayed comparison and methodological differences and explicitly confirm this selection."}
            </label>
          )}
          {initial.canManage && (
            <div className={styles.actions}>
              <Button
                type="submit"
                disabled={
                  mutation.pending ||
                  !dirty ||
                  (selection?.provider === "native" &&
                    (!nativeAllowed || !acknowledged))
                }
              >
                {locale === "de"
                  ? "Provider-Auswahl speichern"
                  : "Save provider selection"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={mutation.pending}
                onClick={() =>
                  transition.run(() => {
                    reload();
                    if (initial.acceptanceRequired) acceptance.refresh();
                  })
                }
              >
                {t.refresh}
              </Button>
            </div>
          )}
          {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
        </form>
        {transition.dialog}
      </div>
    </section>
  );
}
