"use client";

import { useEffect, useRef, useState } from "react";
import { Alert, Badge, Button, Modal } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { ApiError, post, useResource } from "@/lib/api";
import {
  salesXRechnungArtifact,
  salesXRechnungView,
  type SalesXRechnungArtifact,
  type SalesXRechnungView,
} from "../../../../../packages/schemas/src/sales-xrechnung";
import { financePath } from "./api";

export function useSalesXRechnung(invoiceId: string | undefined) {
  const { project, revision } = useWorkspace();
  const path = invoiceId
    ? `${financePath(project.id)}/sales/invoices/${encodeURIComponent(invoiceId)}/xrechnung`
    : null;
  const { data, path: loadedPath, refresh } = useResource<unknown>(path);
  const lastRevision = useRef(revision);
  const [updates, setUpdates] = useState<{
    path: string;
    revision: number;
    artifacts: Record<string, SalesXRechnungArtifact>;
  }>();
  useEffect(() => {
    if (revision !== lastRevision.current) {
      lastRevision.current = revision;
      refresh();
    }
  }, [revision, refresh]);
  const result =
    path && loadedPath === path ? salesXRechnungView.safeParse(data) : null;
  const view =
    result?.success &&
    result.data.active &&
    result.data.invoice.kind === "invoice" &&
    result.data.invoice.documentId === invoiceId
      ? result.data
      : null;
  const artifacts =
    updates?.path === path && updates.revision === revision
      ? updates.artifacts
      : {};
  const current = (artifact: SalesXRechnungArtifact) =>
    artifacts[artifact.documentId] ?? artifact;
  return {
    path,
    view: view && {
      ...view,
      invoice: current(view.invoice),
      corrections: view.corrections.map(current),
    },
    refresh,
    onExported(artifact: SalesXRechnungArtifact) {
      if (!path) return;
      setUpdates((previous) => ({
        path,
        revision,
        artifacts: {
          ...(previous?.path === path && previous.revision === revision
            ? previous.artifacts
            : {}),
          [artifact.documentId]: artifact,
        },
      }));
    },
  };
}

const statuses = {
  not_exported: ["Noch nicht validiert", "Not yet validated", "neutral"],
  valid: ["Validiert", "Validated", "success"],
  invalid: ["Validierung fehlgeschlagen", "Validation failed", "danger"],
  not_eligible: [
    "Für den Pilotexport nicht vorgesehen",
    "Ineligible for pilot export",
    "warning",
  ],
} as const;

type Localize = (de: string, en: string) => string;

function exportError(cause: unknown, label: Localize) {
  switch (cause instanceof ApiError ? cause.code : undefined) {
    case "SALES_XRECHNUNG_SOURCE_INELIGIBLE":
      return label(
        "Dieser Beleg erfüllt das freigegebene synthetische Exportprofil nicht.",
        "This document does not meet the approved synthetic export profile.",
      );
    case "SALES_XRECHNUNG_VALIDATOR_UNAVAILABLE":
      return label(
        "Der lokale KoSIT-Validator ist derzeit nicht verfügbar. Wiederhole die Prüfung, sobald er bereitsteht.",
        "The local KoSIT validator is unavailable. Retry validation once it is ready.",
      );
    case "SALES_XRECHNUNG_ARCHIVE_CONFLICT":
      return label(
        "Der archivierte Export stimmt mit der gespeicherten Quelle oder Prüfsumme nicht überein.",
        "The archived export does not match the stored source or checksum.",
      );
    case "SALES_XRECHNUNG_PILOT_UNAVAILABLE":
    case "SALES_XRECHNUNG_EXPORT_NOT_AVAILABLE":
      return label(
        "Der XRechnungsexport ist für diesen Beleg nicht verfügbar.",
        "XRechnung export is unavailable for this document.",
      );
    default:
      return label(
        "Der Export konnte nicht bestätigt werden. Wiederhole die Prüfung, um das gespeicherte Ergebnis abzurufen.",
        "The export could not be confirmed. Retry validation to retrieve the stored result.",
      );
  }
}

function DocumentStatus({
  artifact,
  showIssues,
}: {
  artifact: SalesXRechnungArtifact;
  showIssues?: boolean;
}) {
  const { locale } = useWorkspace();
  const [de, en, tone] = statuses[artifact.status];
  return (
    <div
      className="work-stack min-w-0"
      data-testid="sales-xrechnung-document-status"
      data-xrechnung-status={artifact.status}
    >
      <div role="status">
        <Badge tone={tone}>{locale === "de" ? de : en}</Badge>
      </div>
      {showIssues && artifact.issues.length > 0 && (
        <ul className="work-stack min-w-0 ps-ods-20">
          {artifact.issues.map(({ code, message, severity }, index) => (
            <li
              key={`${code}-${index}`}
              className="[overflow-wrap:anywhere]"
              data-rule-code={code}
              data-rule-severity={severity}
            >
              <strong>{code}</strong>{" "}
              {locale === "de"
                ? severity === "error"
                  ? "Fehler"
                  : "Warnung"
                : severity === "error"
                  ? "Error"
                  : "Warning"}{" "}
              <span>{message}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function SalesXRechnungStatus({
  profile,
  invoice,
  corrections,
}: {
  profile: SalesXRechnungView["profile"];
  invoice: SalesXRechnungArtifact;
  corrections: { reference: string; artifact: SalesXRechnungArtifact }[];
}) {
  const { locale } = useWorkspace();
  return (
    <section
      className="work-stack min-w-0"
      data-testid="sales-xrechnung-studio-status"
    >
      <h3 className="[font-weight:var(--ods-weight-semibold)]">{profile}</h3>
      <dl className="record-detail min-w-0">
        <div>
          <dt>{locale === "de" ? "Rechnung" : "Invoice"}</dt>
          <dd>
            <DocumentStatus artifact={invoice} />
          </dd>
        </div>
        {corrections.map(({ reference, artifact }) => (
          <div key={artifact.documentId}>
            <dt className="[overflow-wrap:anywhere]">
              {locale === "de" ? "Korrektur" : "Correction"} {reference}
            </dt>
            <dd>
              <DocumentStatus artifact={artifact} />
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function SalesXRechnungAction({
  path,
  profile,
  artifact,
  reference,
  write,
  onExported,
  refresh,
}: {
  path: string;
  profile: SalesXRechnungView["profile"];
  artifact: SalesXRechnungArtifact;
  reference: string;
  write: boolean;
  onExported: (artifact: SalesXRechnungArtifact) => void;
  refresh: () => void;
}) {
  const { locale } = useWorkspace();
  const label = (de: string, en: string) => (locale === "de" ? de : en);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef(false);
  const artifactPath = `${path}/${artifact.kind}/${encodeURIComponent(artifact.documentId)}`;

  async function exportDocument() {
    if (!write || artifact.status !== "not_exported" || request.current) return;
    request.current = true;
    setBusy(true);
    setError("");
    try {
      const result = salesXRechnungArtifact.parse(
        await post<unknown>(artifactPath, {}),
      );
      if (
        result.kind !== artifact.kind ||
        result.documentId !== artifact.documentId ||
        (result.status !== "valid" && result.status !== "invalid")
      ) {
        throw new Error("Unexpected XRechnung outcome");
      }
      onExported(result);
    } catch (cause) {
      if (cause instanceof ApiError && [401, 403, 404].includes(cause.status))
        refresh();
      setError(exportError(cause, label));
    } finally {
      request.current = false;
      setBusy(false);
    }
  }

  function close() {
    if (request.current) return;
    setError("");
    setOpen(false);
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="min-h-[var(--ods-mobile-touch-target)] orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)]"
        data-testid={`sales-xrechnung-open-${artifact.kind}`}
        onClick={() => setOpen(true)}
      >
        {label("XRechnung öffnen", "Open XRechnung")}
      </Button>
      {open && (
        <Modal title={profile} onClose={close}>
          <div className="work-stack min-w-0" aria-busy={busy || undefined}>
            <p className="[font-weight:var(--ods-weight-semibold)] [overflow-wrap:anywhere]">
              {reference}
            </p>
            <DocumentStatus artifact={artifact} showIssues />
            {error && <Alert kind="error">{error}</Alert>}
            {artifact.status === "not_eligible" && (
              <p>
                {label(
                  "Die XRechnungsdaten werden bei der Rechnungsausgabe festgeschrieben. Der Pilot unterstützt deutsche B2B-Warenrechnungen in EUR und referenzierte Mengenkorrekturen.",
                  "XRechnung details are frozen at invoice issuance. The pilot supports domestic German B2B goods invoices in EUR and linked quantity corrections.",
                )}
              </p>
            )}
            <div className="work-inline">
              {write && artifact.status === "not_exported" && (
                <Button
                  type="button"
                  disabled={busy}
                  onClick={() => void exportDocument()}
                  data-testid="sales-xrechnung-export"
                >
                  {busy
                    ? label("Prüfung läuft …", "Validating…")
                    : label(
                        "Exportieren und validieren",
                        "Export and validate",
                      )}
                </Button>
              )}
              {artifact.status === "valid" && (
                <Button asChild variant="outline">
                  <a
                    href={`/api${artifactPath}/xml`}
                    data-testid="sales-xrechnung-xml"
                  >
                    {label("XML herunterladen", "Download XML")}
                  </a>
                </Button>
              )}
              <Button
                type="button"
                disabled={busy}
                variant="outline"
                onClick={close}
              >
                {label("Schließen", "Close")}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
