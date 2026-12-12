"use client";

import { ExternalLink, FileCheck2, Save } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Empty,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { ApiError, api, patch, post, useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { useShell } from "@/platform/shell/shell-context";
import {
  ErpStudioLayoutTools,
  useErpStudioLayout,
} from "@/platform/studio/erp-layout";
import {
  studioNodeReachable,
  useStudioNavigation,
  type StudioAccess,
} from "@/platform/studio/layout-navigation";
import { StudioLayoutRuntime } from "@/platform/studio/layout-runtime";
import { StudioProfilePicker } from "@/platform/studio/profile-runtime";
import { AppLink } from "@/platform/ui/app-link";
import { PageHead, ResourceError } from "@/platform/ui/collection";
import { useRecordTransition } from "@/platform/ui/record-transition";
import { RecordWorkspace } from "@/platform/ui/record-workspace";
import { compareSalesQuantities } from "../../../../../packages/module-contracts/src/sales-quantities";
import {
  type SalesInvoiceDraft,
  type SalesInvoiceDraftContext,
  type SalesInvoiceDraftPreview,
  type SalesInvoiceDraftProposal,
} from "../../../../../packages/schemas/src/sales-invoice-draft";
import type {
  SalesInvoiceIssueBookInput,
  SalesInvoiceIssueReceipt,
} from "../../../../../packages/schemas/src/sales-invoice-issue";
import { walkStudioNodes } from "../../../../../packages/studio/src/layout";
import {
  salesInvoiceComponentIds,
  salesInvoiceDetailDraftStandardLayout,
  salesInvoiceDetailStudioView,
  salesInvoiceFieldIds,
  salesInvoiceQuickDraftStandardLayout,
  salesInvoiceQuickStudioView,
} from "../../../../../packages/studio/src/sales-invoices";
import { useFinanceAccess } from "./access";
import { financePath } from "./api";
import {
  InvoiceIssueDialog,
  readInvoiceIssueAttempt,
  storeInvoiceIssueAttempt,
} from "./invoice-issue";
import { invoiceRecordHref } from "./invoice-record";
import {
  displaySalesQuantity,
  parsePositionQuantity,
  type SalesQuantity,
} from "./sales-position-values";
import { SalesWorkTabs, useSalesWork, useWorkDraft } from "./work-tabs";

type Localize = (de: string, en: string) => string;
type QuantityInputs = Record<string, string>;
type DraftProps = {
  id?: string;
  deliveryId?: string;
  mode: "quick" | "detail";
  allowed: boolean;
  returnTo?: string;
  beforeOpenFull?: () => void;
  onSaved?: () => void;
  onDiscarded?: () => void;
};

function inputs(draft: SalesInvoiceDraft | null): QuantityInputs {
  return Object.fromEntries(
    (draft?.lines ?? []).map(({ lineId, quantity }) => [
      lineId,
      String(quantity),
    ]),
  );
}

function money(
  amount: string | null | undefined,
  currency: string | undefined,
  locale: Locale,
) {
  if (amount === null || amount === undefined) return "—";
  return [locale === "de" ? amount.replace(".", ",") : amount, currency]
    .filter(Boolean)
    .join(" ");
}

function quantityText(
  quantity: SalesQuantity | null | undefined,
  unit: string | null,
  locale: Locale,
) {
  if (quantity === null || quantity === undefined) return "—";
  return [displaySalesQuantity(quantity, locale), unit]
    .filter(Boolean)
    .join(" ");
}

function draftTitle(id: string | undefined, L: Localize) {
  const short = id?.slice(0, 8).toUpperCase();
  return short
    ? L(`Entwurf ${short}`, `Draft ${short}`)
    : L("Neuer Rechnungsentwurf", "New invoice draft");
}

function draftHref(base: string, id: string, resume: boolean) {
  return `${base}?${new URLSearchParams({
    kind: "invoice",
    mode: "draft",
    id,
    ...(resume ? { resumeInvoices: "1" } : {}),
  })}`;
}

function versionConflict(error: unknown) {
  return (
    error instanceof ApiError &&
    ["VERSION_CONFLICT", "SALES_INVOICE_DRAFT_CONFLICT"].includes(error.code)
  );
}

function describeError(error: unknown, L: Localize) {
  if (error instanceof ApiError) {
    if ([401, 403, 404].includes(error.status))
      return L(
        "Du hast keinen Zugriff auf diesen Entwurf oder seine Quelle.",
        "You do not have access to this draft or its source.",
      );
    if (versionConflict(error))
      return L(
        "Dieser Entwurf wurde inzwischen geändert. Lade die aktuelle Fassung.",
        "This draft has changed. Load the latest version.",
      );
    if (error.code === "RETRY_CONFLICT")
      return L(
        "Prüfe die Rechnungsliste, ob der letzte Speicherversuch einen Entwurf angelegt hat.",
        "Check the invoice list to see whether the last save created a draft.",
      );
    if (error.status === 409)
      return L(
        "Der Entwurf oder die abrechenbare Menge hat sich geändert. Prüfe die Quelle erneut.",
        "The draft or billable quantity has changed. Refresh the source and review the selection.",
      );
    if (error.status === 400 || error.status === 422)
      return L(
        "Prüfe die eingegebenen Mengen und Verkaufseinheiten.",
        "Check the entered quantities and sales units.",
      );
  }
  return L(
    "Die Anfrage konnte nicht abgeschlossen werden. Deine Eingaben bleiben erhalten.",
    "The request could not be completed. Your entries are preserved.",
  );
}

export function InvoiceDraftRecord(props: DraftProps) {
  const { project, locale } = useWorkspace();
  const base = `${financePath(project.id)}/sales`;
  const path =
    props.allowed && props.id ? `${base}/invoice-drafts/${props.id}` : null;
  const resource = useResource<SalesInvoiceDraft>(path);
  const loaded =
    path && resource.path === path && resource.data?.id === props.id
      ? resource.data
      : null;
  const error = path && resource.errorPath === path ? resource.error : null;
  const L: Localize = (de, en) => (locale === "de" ? de : en);

  if (!props.allowed || (!props.id && !props.deliveryId))
    return (
      <Alert>
        {L(
          "Dieser Rechnungsentwurf ist für dich nicht verfügbar.",
          "This invoice draft is unavailable to you.",
        )}
      </Alert>
    );
  if (error) return <ResourceError error={error} retry={resource.refresh} />;
  if (props.id && !loaded)
    return (
      <Loading label={L("Entwurf wird geladen …", "Loading invoice draft…")} />
    );
  const sourceId = loaded?.deliveryId ?? props.deliveryId!;
  return (
    <InvoiceDraftEditor
      key={loaded?.id ?? sourceId}
      {...props}
      base={base}
      sourceId={sourceId}
      initial={loaded}
    />
  );
}

function InvoiceDraftEditor({
  mode,
  sourceId,
  initial,
  base,
  returnTo,
  beforeOpenFull,
  onSaved,
  onDiscarded,
}: DraftProps & {
  sourceId: string;
  initial: SalesInvoiceDraft | null;
  base: string;
}) {
  const { identity, locale, project } = useWorkspace();
  const { features, hrefOf } = useShell();
  const pathname = usePathname();
  const params = useSearchParams();
  const router = useRouter();
  const { write } = useFinanceAccess();
  const quick = mode === "quick";
  const L: Localize = (de, en) => (locale === "de" ? de : en);
  const work = useSalesWork();
  const workKey = initial
    ? `invoice-draft:${initial.id}`
    : `invoice-draft:new:${sourceId}`;
  const [saved, setSaved] = useWorkDraft(workKey, "saved", initial);
  const [values, setValues] = useWorkDraft(workKey, "quantities", () =>
    inputs(initial),
  );
  const [requestId, setRequestId] = useWorkDraft<string | undefined>(
    workKey,
    "requestId",
    undefined,
  );
  const [saving, setSaving] = useState(false);
  const [issueOpen, setIssueOpen] = useState(false);
  const [issueBusy, setIssueBusy] = useState(false);
  const issueStorageKey = (draftId: string) =>
    ["sales:invoice-issue", identity.user.id, project.id, draftId].join(":");
  const [attempt, setAttempt] = useWorkDraft<SalesInvoiceIssueBookInput | null>(
    workKey,
    "issueAttempt",
    () =>
      initial?.status === "draft"
        ? readInvoiceIssueAttempt(issueStorageKey(initial.id))
        : null,
  );
  const busy = saving || issueBusy;
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [conflict, setConflict] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [preview, setPreview] = useState<{
    key: string;
    data?: SalesInvoiceDraftPreview;
    error?: string;
  }>();
  const [previewRevision, setPreviewRevision] = useState(0);
  const lock = useRef(false);
  const summary = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const issued = saved?.status === "issued";
  const closed = Boolean(saved && saved.status !== "draft");
  const canWrite = write && !closed && !attempt;
  const recordHref = hrefOf("sales-record");
  const listHref = `${hrefOf("sales-invoices")}?resumeInvoices=1`;
  const issuedHref =
    issued && saved?.issuedInvoiceId
      ? invoiceRecordHref(recordHref, saved.issuedInvoiceId, true)
      : undefined;
  const activeHref = params.size ? `${pathname}?${params}` : pathname;
  const persistedHref = saved
    ? draftHref(recordHref, saved.id, true)
    : undefined;
  const title = draftTitle(saved?.id, L);
  const sourcePath = `${base}/deliveries/${sourceId}`;
  const contextResource = useResource<SalesInvoiceDraftContext>(
    closed ? null : `${sourcePath}/invoice-draft-context`,
  );
  const fallbackContext =
    contextResource.path === `${sourcePath}/invoice-draft-context`
      ? contextResource.data
      : null;
  const baseline = inputs(saved);
  const dirty = Object.keys({ ...values, ...baseline }).some(
    (lineId) => (values[lineId] ?? "") !== (baseline[lineId] ?? ""),
  );

  const invalid = new Map<string, string>();
  const selections: SalesInvoiceDraftProposal["lines"] = [];
  for (const [lineId, raw] of Object.entries(values)) {
    const value = raw.trim();
    if (!value || /^0+(?:[.,]0{1,6})?$/u.test(value)) continue;
    const source = fallbackContext?.lines.find(
      (line) => line.lineId === lineId,
    );
    const quantity = parsePositionQuantity(value);
    if (quantity === undefined) {
      invalid.set(
        lineId,
        L("Gib eine gültige Menge ein.", "Enter a valid quantity."),
      );
    } else if (
      source &&
      compareSalesQuantities(quantity, source.available) > 0
    ) {
      invalid.set(
        lineId,
        L(
          "Die Menge ist größer als der verfügbare Rest.",
          "The quantity exceeds the available remainder.",
        ),
      );
    } else {
      selections.push({ lineId, quantity });
    }
  }
  // A reopened quick or full view can receive a new version while the shared draft is still in memory.
  useEffect(() => {
    if (!initial || !saved || initial.version <= saved.version || lock.current)
      return;
    if (dirty) {
      setConflict(true);
      return;
    }
    setSaved(initial);
    setValues(inputs(initial));
  }, [dirty, initial, saved, setSaved, setValues]);

  const currency = saved?.currency ?? fallbackContext?.currency;
  const payload =
    currency &&
    !invalid.size &&
    selections.length &&
    fallbackContext?.sourceStatus === "ready"
      ? { currency, lines: selections }
      : null;
  const previewBody = payload && canWrite ? JSON.stringify(payload) : null;
  const previewKey = previewBody ? `${previewRevision}:${previewBody}` : null;
  const result = preview?.key === previewKey ? preview : undefined;
  const previewPath = `${sourcePath}/invoice-draft-preview`;

  useEffect(() => {
    if (!previewBody || !previewKey) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void api<SalesInvoiceDraftPreview>(previewPath, {
        method: "POST",
        body: previewBody,
        signal: controller.signal,
      })
        .then((data) => {
          if (!controller.signal.aborted) setPreview({ key: previewKey, data });
        })
        .catch((failure: unknown) => {
          if (!controller.signal.aborted) {
            const message = describeError(failure, (de, en) =>
              locale === "de" ? de : en,
            );
            setPreview({ key: previewKey, error: message });
          }
        });
    }, 160);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [locale, previewBody, previewKey, previewPath]);

  useEffect(() => {
    if (quick || closed) return;
    work.remember({
      key: workKey,
      href: persistedHref ?? activeHref,
      title,
      dirty,
      saving: busy,
    });
  }, [
    activeHref,
    closed,
    dirty,
    persistedHref,
    quick,
    busy,
    title,
    work,
    workKey,
  ]);

  useEffect(() => {
    if (!quick) heading.current?.focus();
  }, [quick, workKey]);

  function report(failure: unknown) {
    setError(describeError(failure, L));
    setConflict(versionConflict(failure));
    requestAnimationFrame(() => summary.current?.focus());
  }

  function accept(draft: SalesInvoiceDraft) {
    setSaved(draft);
    setValues(inputs(draft));
    setError("");
    setConflict(false);
  }

  function discardLocal() {
    setValues(baseline);
    setNotice("");
    if (!conflict) setError("");
  }

  async function save(): Promise<SalesInvoiceDraft | null> {
    if (
      !payload ||
      !canWrite ||
      conflict ||
      issueOpen ||
      lock.current ||
      contextResource.loading
    )
      return null;
    const createRequest = requestId ?? crypto.randomUUID();
    lock.current = true;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      if (!saved) setRequestId(createRequest);
      const draft = saved
        ? await patch<SalesInvoiceDraft>(`${base}/invoice-drafts/${saved.id}`, {
            ...payload,
            expectedVersion: saved.version,
          })
        : await post<SalesInvoiceDraft>(`${base}/invoice-drafts`, {
            ...payload,
            deliveryId: sourceId,
            requestId: createRequest,
          });
      accept(draft);
      setNotice(L("Entwurf gespeichert.", "Draft saved."));
      setPreviewRevision((revision) => revision + 1);
      onSaved?.();
      return draft;
    } catch (failure) {
      report(failure);
      return null;
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }

  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });
  useEffect(
    () =>
      quick
        ? undefined
        : work.attachSave(workKey, async () =>
            Boolean(await saveRef.current()),
          ),
    [quick, work, workKey],
  );

  const transition = useRecordTransition({
    dirty: canWrite && dirty,
    saving: busy,
    save: async () => Boolean(await save()),
    discard: discardLocal,
    locale,
    preserveDraftOnHref: quick ? persistedHref : undefined,
    saveBlockReason: !canWrite
      ? L("Der Entwurf ist nicht bearbeitbar.", "The draft cannot be edited.")
      : conflict
        ? L(
            "Lade die aktuelle Fassung des Entwurfs.",
            "Load the latest draft version.",
          )
        : !payload
          ? L(
              "Prüfe die abrechenbaren Mengen.",
              "Check the billable quantities.",
            )
          : undefined,
  });

  async function submit() {
    const origin = window.location.pathname + window.location.search;
    const draft = await save();
    if (!draft || saved || quick) return;
    const href = draftHref(recordHref, draft.id, params.has("resumeInvoices"));
    work.close(workKey);
    work.remember({
      key: `invoice-draft:${draft.id}`,
      href,
      title: draftTitle(draft.id, L),
    });
    if (window.location.pathname + window.location.search === origin)
      router.replace(href);
  }

  function refreshSource() {
    contextResource.refresh();
    setPreviewRevision((revision) => revision + 1);
  }

  async function reload() {
    if (!saved || lock.current) return;
    lock.current = true;
    setSaving(true);
    try {
      accept(
        await api<SalesInvoiceDraft>(`${base}/invoice-drafts/${saved.id}`),
      );
      refreshSource();
      setNotice(
        L("Aktuelle Entwurfsfassung geladen.", "Latest draft version loaded."),
      );
    } catch (failure) {
      report(failure);
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }

  function rememberIssue(request: SalesInvoiceIssueBookInput | null) {
    if (!saved) return;
    storeInvoiceIssueAttempt(issueStorageKey(saved.id), request);
    setAttempt(request);
  }

  function openIssued(receipt: SalesInvoiceIssueReceipt) {
    if (!saved || receipt.draftId !== saved.id) return;
    setIssueOpen(false);
    work.close(workKey);
    accept({ ...saved, status: "issued", issuedInvoiceId: receipt.id });
    onSaved?.();
    const href = invoiceRecordHref(recordHref, receipt.id, true);
    if (quick) {
      beforeOpenFull?.();
      router.push(href);
    } else {
      router.replace(href);
    }
  }

  async function discardDraft() {
    if (!saved || !canWrite || lock.current) return;
    lock.current = true;
    setSaving(true);
    try {
      accept(
        await post<SalesInvoiceDraft>(
          `${base}/invoice-drafts/${saved.id}/discard`,
          {
            expectedVersion: saved.version,
          },
        ),
      );
      setConfirmDiscard(false);
      work.close(workKey);
      if (onDiscarded) onDiscarded();
      else if (!quick) router.replace(listHref);
    } catch (failure) {
      setConfirmDiscard(false);
      report(failure);
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }

  const view = quick
    ? salesInvoiceQuickStudioView
    : salesInvoiceDetailStudioView;
  const standard = quick
    ? salesInvoiceQuickDraftStandardLayout
    : salesInvoiceDetailDraftStandardLayout;
  const studio = useErpStudioLayout(
    project.id,
    features?.studioSalesWorkspaces === true,
    view,
    locale,
    standard,
  );
  const access: StudioAccess = {
    view,
    mode: saved ? "edit" : "create",
    canRead: (field) => field.readPermission === "sales.read",
    canReadComponent: (component) =>
      component.permission === "sales.read" ||
      component.permission === "sales.write",
  };
  const effective = studio.layout;
  const hasEditor =
    effective &&
    [...walkStudioNodes(effective.nodes)].some(
      ({ node, ancestors }) =>
        node.kind === "registered" &&
        node.componentId === salesInvoiceComponentIds.draftPositions &&
        [node, ...ancestors].every((placement) =>
          studioNodeReachable(placement, access),
        ),
    );
  const layout = hasEditor ? effective : standard(locale);
  const navigation = useStudioNavigation({
    layout,
    locale,
    canOpen: (node) => studioNodeReachable(node, access),
    syncUrl: false,
  });
  const context = result?.data?.context ?? fallbackContext;
  const previewTotals =
    result?.data?.totals ?? (!dirty ? saved?.totals : undefined);
  const source = context?.deliveryReference ?? saved?.deliveryReference;
  const customer = context?.customerName ?? saved?.customerName;
  const sourceHref = `${recordHref}?${new URLSearchParams({ kind: "delivery", id: sourceId })}`;
  const runtime = (
    <StudioLayoutRuntime
      {...access}
      layout={layout}
      locale={locale}
      navigation={quick ? undefined : navigation}
      canWrite={() => false}
      renderField={(node, field) => (
        <dl className="record-detail min-w-0">
          <div>
            <dt>{node.label ?? field.label[locale]}</dt>
            <dd className="[overflow-wrap:anywhere]">
              {field.id === salesInvoiceFieldIds.customerName
                ? (customer ?? "—")
                : money(previewTotals?.gross, currency, locale)}
            </dd>
          </div>
        </dl>
      )}
      renderComponent={(_node, component) => {
        if (component.id === salesInvoiceComponentIds.overview)
          return (
            source && (
              <dl className="record-detail min-w-0">
                <div>
                  <dt>{L("Quelllieferung", "Source delivery")}</dt>
                  <dd>
                    <AppLink
                      className="text-link [overflow-wrap:anywhere]"
                      href={sourceHref}
                    >
                      {source}
                    </AppLink>
                  </dd>
                </div>
                <div>
                  <dt>{L("Währung", "Currency")}</dt>
                  <dd>{currency}</dd>
                </div>
              </dl>
            )
          );
        if (component.id !== salesInvoiceComponentIds.draftPositions)
          return null;
        return (
          <DraftPositions
            locale={locale}
            L={L}
            context={context}
            saved={saved}
            values={values}
            invalid={invalid}
            preview={result?.data}
            loading={contextResource.loading}
            error={contextResource.error}
            previewError={result?.error}
            readOnly={!canWrite}
            saving={busy}
            refreshSource={refreshSource}
            onChange={(lineId, value) => {
              setValues((current) => ({ ...current, [lineId]: value }));
              if (!conflict) setError("");
              setNotice("");
            }}
          />
        );
      }}
    />
  );

  const editor = (
    <form
      className="work-stack min-w-0"
      data-testid="sales-invoice-draft"
      aria-label={L("Rechnungsentwurf", "Invoice draft")}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {!quick && (
        <PageHead title={L("Rechnungsentwurf", "Invoice draft")} description="">
          <Button asChild size="sm" variant="outline">
            <AppLink href={returnTo ?? listHref}>
              {saved
                ? L("Zurück zu Rechnungen", "Back to invoices")
                : L("Zurück zum Lieferschein", "Back to delivery note")}
            </AppLink>
          </Button>
        </PageHead>
      )}
      {!quick && (
        <SalesWorkTabs
          activeKey={workKey}
          showNewOrder={false}
          fallbackHref={listHref}
        />
      )}
      <div className="work-inline min-w-0">
        <h2
          tabIndex={-1}
          ref={heading}
          className="min-w-0 font-semibold [overflow-wrap:anywhere]"
        >
          {title}
        </h2>
        <Badge>
          {issued
            ? L("Ausgestellt", "Issued")
            : closed
              ? L("Verworfen", "Discarded")
              : L("Entwurf", "Draft")}
        </Badge>
        {!closed && canWrite && (
          <>
            <Button
              type="submit"
              disabled={
                !payload ||
                saving ||
                conflict ||
                contextResource.loading ||
                Boolean(saved && !dirty)
              }
            >
              <Save size={16} aria-hidden="true" />
              {L("Entwurf speichern", "Save draft")}
            </Button>
            {dirty && (
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={discardLocal}
              >
                {L("Änderungen verwerfen", "Discard changes")}
              </Button>
            )}
            {saved && (
              <Button
                type="button"
                variant="outline"
                disabled={saving || conflict}
                onClick={() => setConfirmDiscard(true)}
              >
                {L("Entwurf verwerfen", "Discard draft")}
              </Button>
            )}
          </>
        )}
        {saved?.status === "draft" && write && (
          <Button
            type="button"
            variant="outline"
            disabled={busy || (!attempt && (dirty || conflict))}
            onClick={() => setIssueOpen(true)}
          >
            <FileCheck2 size={16} aria-hidden="true" />
            {attempt
              ? L("Ausgabe fortsetzen", "Resume issuance")
              : L("Rechnung ausstellen", "Issue invoice")}
          </Button>
        )}
        {issuedHref && (
          <Button asChild size="sm" variant="outline">
            <AppLink
              href={issuedHref}
              onNavigate={() => {
                if (quick) beforeOpenFull?.();
              }}
            >
              <ExternalLink size={16} aria-hidden="true" />
              {L("Ausgestellte Rechnung öffnen", "Open issued invoice")}
            </AppLink>
          </Button>
        )}
        {quick && !closed && persistedHref && (
          <Button asChild size="sm" variant="outline" aria-disabled={busy}>
            <AppLink
              href={persistedHref}
              onNavigate={(event) => {
                if (busy) event.preventDefault();
                else beforeOpenFull?.();
              }}
            >
              <ExternalLink size={16} aria-hidden="true" />
              {L("Vollansicht bearbeiten", "Open full editor")}
            </AppLink>
          </Button>
        )}
        <ErpStudioLayoutTools
          projectId={project.id}
          locale={locale}
          viewKey={view.key}
          returnTo={activeHref}
          active={studio.active}
        />
        {studio.active && (
          <StudioProfilePicker projectId={project.id} locale={locale} />
        )}
      </div>
      {saved?.status === "draft" && canWrite && dirty && (
        <p className="muted text-sm">
          {L(
            "Speichere oder verwirf deine Änderungen vor der Rechnungsausgabe.",
            "Save or discard your changes before issuing the invoice.",
          )}
        </p>
      )}
      {(error || conflict) && (
        <div ref={summary} tabIndex={-1}>
          {error && <Alert kind="error">{error}</Alert>}
          {conflict && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={saving}
              onClick={() => transition.run(() => void reload())}
            >
              {L("Aktuelle Fassung laden", "Load latest version")}
            </Button>
          )}
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
      {quick ? (
        runtime
      ) : (
        <RecordWorkspace navigation={navigation.rail}>
          {runtime}
        </RecordWorkspace>
      )}
      {previewTotals && (
        <dl
          data-testid="sales-invoice-draft-totals"
          className="record-detail min-w-0"
          aria-label={
            result?.data
              ? L("Vorschausummen", "Preview totals")
              : L("Gespeicherte Beträge", "Saved amounts")
          }
          aria-live="polite"
        >
          <div>
            <dt>{L("Netto", "Net")}</dt>
            <dd>{money(previewTotals.net, currency, locale)}</dd>
          </div>
          <div>
            <dt>{L("Steuer", "Tax")}</dt>
            <dd>{money(previewTotals.tax, currency, locale)}</dd>
          </div>
          <div>
            <dt>{L("Brutto", "Gross")}</dt>
            <dd>{money(previewTotals.gross, currency, locale)}</dd>
          </div>
        </dl>
      )}
      {previewKey && !result && (
        <p role="status">
          {L("Vorschau wird berechnet …", "Calculating preview…")}
        </p>
      )}
      {confirmDiscard && (
        <Modal
          title={L("Entwurf verwerfen", "Discard draft")}
          onClose={() => !saving && setConfirmDiscard(false)}
          description={L(
            "Der Rechnungsentwurf wird verworfen. Die abrechenbaren Mengen bleiben verfügbar.",
            "The invoice draft will be discarded. Billable quantities remain available.",
          )}
        >
          <div className="work-inline">
            <Button
              type="button"
              disabled={saving}
              onClick={() => void discardDraft()}
            >
              {L("Endgültig verwerfen", "Confirm discard")}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => setConfirmDiscard(false)}
            >
              {L("Abbrechen", "Cancel")}
            </Button>
          </div>
        </Modal>
      )}
      {transition.dialog}
    </form>
  );

  return (
    <>
      {editor}
      {issueOpen && saved?.status === "draft" && write && (
        <InvoiceIssueDialog
          path={base + "/invoice-drafts/" + saved.id}
          draftId={saved.id}
          version={saved.version}
          attempt={attempt}
          onAttempt={rememberIssue}
          onBusy={setIssueBusy}
          onClose={() => setIssueOpen(false)}
          onReload={() => {
            setIssueOpen(false);
            void reload();
          }}
          onIssued={openIssued}
        />
      )}
    </>
  );
}

function DraftPositions({
  locale,
  L,
  context,
  saved,
  values,
  invalid,
  preview,
  loading,
  error,
  previewError,
  readOnly,
  saving,
  refreshSource,
  onChange,
}: {
  locale: Locale;
  L: Localize;
  context: SalesInvoiceDraftContext | null;
  saved: SalesInvoiceDraft | null;
  values: QuantityInputs;
  invalid: ReadonlyMap<string, string>;
  preview?: SalesInvoiceDraftPreview;
  loading: boolean;
  error: ApiError | null;
  previewError?: string;
  readOnly: boolean;
  saving: boolean;
  refreshSource: () => void;
  onChange: (lineId: string, value: string) => void;
}) {
  const rows = context?.lines ?? saved?.lines ?? [];
  const proposals = new Map(preview?.lines.map((row) => [row.lineId, row]));
  const snapshots = new Map(saved?.lines.map((row) => [row.lineId, row]));
  const blocked = context?.sourceStatus === "historical_source_uncertain";
  const labels = [
    L("Quellposition", "Source position"),
    L("Geliefert", "Delivered"),
    L("Berechnet", "Invoiced"),
    L("Verfügbar", "Available"),
    L("Entwurfsmenge", "Draft quantity"),
    L("Rest im Vorschlag", "Remaining in proposal"),
    L("Einzelpreis netto", "Net unit price"),
    L("Steuersatz", "Tax rate"),
    L("Netto im Entwurf", "Draft net"),
  ];
  return (
    <section
      className="work-stack min-w-0"
      data-testid="sales-invoice-draft-positions"
      aria-label={L("Abrechenbare Positionen", "Billable positions")}
    >
      {(!saved || saved.status === "draft") && (
        <p className="muted text-sm">
          {L(
            "Die Vorschau ist unverbindlich. Der Entwurf reserviert keine abrechenbaren Mengen.",
            "The preview is provisional. Saving a draft does not reserve billable quantities.",
          )}
        </p>
      )}
      {loading && (
        <Loading
          label={L(
            "Abrechenbare Positionen werden geladen …",
            "Loading billable positions…",
          )}
        />
      )}
      {error && <ResourceError error={error} retry={refreshSource} />}
      {blocked && (
        <Alert kind="warning">
          {L(
            "Die historische Rechnungszuordnung dieser Lieferung ist ungeklärt.",
            "The historical invoice allocation for this delivery is unresolved.",
          )}
        </Alert>
      )}
      {previewError && (
        <Alert kind="error">
          <p>{previewError}</p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={refreshSource}
          >
            {L("Quelle aktualisieren", "Refresh source")}
          </Button>
        </Alert>
      )}
      {!loading && !error && !rows.length && (
        <Empty
          title={L("Keine abrechenbaren Positionen", "No billable positions")}
        />
      )}
      {rows.length > 0 && (
        <div
          className="table-wrap max-w-full"
          role="region"
          aria-label={L("Mengen und Preise", "Quantities and prices")}
          tabIndex={0}
        >
          <table className="table-plain-head">
            <caption className="sr-only">
              {L("Abrechenbare Positionen", "Billable positions")}
            </caption>
            <thead>
              <tr>
                {labels.map((label) => (
                  <th scope="col" key={label}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const {
                  lineId,
                  orderReference,
                  orderRevision,
                  description,
                  unitCode,
                } = row;
                const delivered =
                  "delivered" in row ? row.delivered : undefined;
                const invoiced = "invoiced" in row ? row.invoiced : undefined;
                const available =
                  "available" in row ? row.available : undefined;
                const proposed = proposals.get(lineId);
                const raw = values[lineId] ?? "";
                const empty =
                  !raw.trim() || /^0+(?:[.,]0{1,6})?$/u.test(raw.trim());
                const remaining =
                  proposed?.remaining ?? (empty ? available : undefined);
                const rowError = invalid.get(lineId);
                const snapshot = snapshots.get(lineId);
                const amount =
                  proposed?.amount ??
                  (snapshot && raw === String(snapshot.quantity)
                    ? snapshot.amount
                    : undefined);
                const errorId = `invoice-quantity-error-${lineId}`;
                return (
                  <tr key={lineId} data-invoice-source-line={lineId}>
                    <th scope="row">
                      <div className="[overflow-wrap:anywhere]">
                        {row.articleName || description}
                      </div>
                      <small className="muted block [overflow-wrap:anywhere]">
                        {orderReference}
                        {orderRevision !== null ? ` · r${orderRevision}` : ""}
                      </small>
                    </th>
                    <td>{quantityText(delivered, unitCode, locale)}</td>
                    <td>{quantityText(invoiced, unitCode, locale)}</td>
                    <td>{quantityText(available, unitCode, locale)}</td>
                    <td>
                      {readOnly ||
                      blocked ||
                      (available !== undefined &&
                        compareSalesQuantities(available, 0) === 0 &&
                        empty) ? (
                        quantityText(
                          parsePositionQuantity(raw),
                          unitCode,
                          locale,
                        )
                      ) : (
                        <>
                          <Input
                            className="min-h-11 w-24 sm:min-h-9"
                            inputMode="decimal"
                            disabled={saving}
                            aria-label={L(
                              `Rechnungsmenge für ${description}`,
                              `Invoice quantity for ${description}`,
                            )}
                            aria-invalid={Boolean(rowError) || undefined}
                            aria-describedby={rowError ? errorId : undefined}
                            value={raw}
                            maxLength={14}
                            onChange={(event) =>
                              onChange(lineId, event.currentTarget.value)
                            }
                          />
                          {rowError && (
                            <p id={errorId} className="text-xs">
                              {rowError}
                            </p>
                          )}
                        </>
                      )}
                    </td>
                    <td>{quantityText(remaining, unitCode, locale)}</td>
                    <td>
                      {money(
                        row.unitNet,
                        context?.currency ?? saved?.currency,
                        locale,
                      )}
                    </td>
                    <td>
                      {new Intl.NumberFormat(locale, {
                        style: "percent",
                        maximumFractionDigits: 2,
                      }).format(row.taxBasisPoints / 10_000)}
                    </td>
                    <td>
                      {money(
                        amount,
                        context?.currency ?? saved?.currency,
                        locale,
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
