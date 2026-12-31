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
  type SalesInvoiceDraftGroups,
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
import { invoiceHeaderAmount } from "./billing-header";
import { DocumentHeader } from "./document-header";
import { financePath, salesOrdersResume, salesOrdersVisit } from "./api";
import { resumeDeliveries } from "./delivery-record";
import { FollowupMetrics } from "./followup-review";
import {
  InvoiceAdvanceApplication,
  InvoiceAdvanceApplicationFallback,
} from "./invoice-advance-application";
import {
  InvoiceIssueDialog,
  readInvoiceIssueAttempt,
  storeInvoiceIssueAttempt,
} from "./invoice-issue";
import {
  invoiceIssueHandoff,
  invoiceRecordHref,
  resumeInvoices,
  serviceProofOrderHref,
} from "./invoice-record";
import {
  MilestoneBillingProjection,
  useDraftMilestoneBilling,
  useOrderMilestoneBilling,
} from "./milestone-billing";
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
  deliveryIds?: string[];
  serviceProofId?: string;
  mode: "quick" | "detail";
  allowed: boolean;
  returnTo?: string;
  returnToDeliveryList?: boolean;
  returnToDeliveryId?: string;
  returnToOrderId?: string;
  beforeOpenFull?: () => void;
  draftOnly?: boolean;
  onSaved?: () => void;
  onDiscarded?: () => void;
};

function sourcePositionKey({
  lineId,
  deliveryId,
}: {
  lineId: string;
  deliveryId?: string;
}) {
  return deliveryId ? deliveryId + ":" + lineId : lineId;
}

function sourceGroupKey(deliveryIds: readonly string[]) {
  return [...deliveryIds].sort().join(",");
}

function inputs(draft: SalesInvoiceDraft | null): QuantityInputs {
  return Object.fromEntries(
    (draft?.lines ?? []).map((line) => [
      sourcePositionKey(line),
      String(line.quantity),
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

function draftHref(base: string, id: string, origin?: URLSearchParams) {
  const params = new URLSearchParams(origin);
  params.set("kind", "invoice");
  params.set("mode", "draft");
  params.set("id", id);
  return base + "?" + params;
}

function versionConflict(error: unknown) {
  return (
    error instanceof ApiError &&
    [
      "VERSION_CONFLICT",
      "SALES_INVOICE_DRAFT_CONFLICT",
      "SALES_INVOICE_DRAFT_ALREADY_ISSUED",
      "SALES_INVOICE_DRAFT_DISCARDED",
    ].includes(error.code)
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
    if (error.code === "SALES_INVOICE_DRAFT_GROUP_INCOMPATIBLE")
      return L(
        "Diese Quelllieferungen können nicht mehr gemeinsam berechnet werden.",
        "These source deliveries can no longer be invoiced together.",
      );
    if (error.code === "SALES_INVOICE_DRAFT_GROUP_SELECTION_REQUIRED")
      return L(
        "Wähle mindestens eine Rechnungsmenge je Lieferung.",
        "Set at least one invoice quantity for each delivery.",
      );
    if (
      error.code === "SALES_MILESTONE_BILLING_FULL_AMOUNT_REQUIRED" ||
      error.code === "SALES_MILESTONE_BILLING_AMOUNT_MISMATCH"
    )
      return L(
        "Übernimm den Meilenstein vollständig mit dem freigegebenen Nettobetrag.",
        "Include the complete milestone at its approved net amount.",
      );
    if (error.code === "SALES_MILESTONE_BILLING_SOURCE_CHANGED")
      return L(
        "Prüfe die Meilensteinabnahme in Orbit Work und lade die Quelle erneut.",
        "Review milestone acceptance in Orbit Work and reload the source.",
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

  const serviceProofId = loaded?.serviceProof?.id ?? props.serviceProofId;
  const immediateSaleId = loaded?.immediateSale?.id;
  const sourceId =
    immediateSaleId ??
    serviceProofId ??
    loaded?.deliveryId ??
    props.deliveryId ??
    props.deliveryIds?.[0];
  if (!props.allowed || (!props.id && !sourceId))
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
  if (!sourceId) return null;
  const sourceKey = immediateSaleId
    ? "immediate-sale:" + immediateSaleId
    : serviceProofId
      ? "service:" + serviceProofId
      : sourceGroupKey(props.deliveryIds ?? [sourceId]);
  return (
    <InvoiceDraftEditor
      key={loaded?.id ?? sourceKey}
      {...props}
      base={base}
      sourceId={sourceId}
      sourceKey={sourceKey}
      serviceProofId={serviceProofId}
      immediateSaleId={immediateSaleId}
      initial={loaded}
    />
  );
}

function InvoiceDraftEditor({
  mode,
  deliveryIds,
  serviceProofId,
  immediateSaleId,
  sourceId,
  sourceKey,
  initial,
  base,
  returnTo,
  returnToDeliveryList,
  returnToDeliveryId,
  returnToOrderId,
  beforeOpenFull,
  draftOnly = false,
  onSaved,
  onDiscarded,
}: DraftProps & {
  immediateSaleId?: string;
  sourceId: string;
  sourceKey: string;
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
    : `invoice-draft:new:${sourceKey}`;
  const [saved, setSaved] = useWorkDraft(workKey, "saved", initial);
  const [quantityEdits, setValues] = useWorkDraft<QuantityInputs | null>(
    workKey,
    "quantities",
    null,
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
  const canWrite = write && !closed && !attempt && !immediateSaleId;
  const recordHref = hrefOf("sales-record");
  const listHref = `${hrefOf("sales-invoices")}?resumeInvoices=1`;
  const fallbackHref =
    (returnToOrderId || returnToDeliveryId || returnToDeliveryList) && returnTo ? returnTo : listHref;
  const origin = new URLSearchParams(
    returnToOrderId
      ? {
          order: returnToOrderId,
          ...(immediateSaleId && { directSale: "1" }),
          ...(params.has(salesOrdersResume) && { [salesOrdersResume]: "1" }),
          ...(params.get(salesOrdersVisit) && { [salesOrdersVisit]: params.get(salesOrdersVisit)! }),
          ...(params.get("orderBilling") === "1" && { orderBilling: "1" }),
        }
      : returnToDeliveryId
        ? { fromDelivery: returnToDeliveryId, [resumeDeliveries]: "1" }
        : { [returnToDeliveryList ? resumeDeliveries : resumeInvoices]: "1" },
  );
  const issuedHrefOf = (id: string) =>
    invoiceRecordHref(recordHref, id) + "&" + origin;
  const issuedHref =
    issued && saved?.issuedInvoiceId
      ? issuedHrefOf(saved.issuedInvoiceId)
      : undefined;
  const activeHref = params.size ? `${pathname}?${params}` : pathname;
  const persistedHref = saved
    ? draftHref(recordHref, saved.id, origin)
    : undefined;
  const title = draftTitle(saved?.id, L);
  const sourceKind = immediateSaleId
    ? "immediate-sales"
    : serviceProofId
      ? "service-proofs"
      : "deliveries";
  const sourcePath = `${base}/${sourceKind}/${sourceId}`;
  const groupDeliveryIds =
    saved?.deliverySources?.map((row) => row.deliveryId) ?? deliveryIds ?? [];
  const grouped = groupDeliveryIds.length > 1;
  const groupKey = sourceGroupKey(groupDeliveryIds);
  const contextPath = grouped
    ? base +
      "/invoice-drafts/group-context?" +
      new URLSearchParams({ deliveryIds: groupKey })
    : sourcePath + "/invoice-draft-context";
  const contextResource = useResource<
    SalesInvoiceDraftContext | SalesInvoiceDraftGroups
  >(closed ? null : contextPath);
  const currentContext =
    contextResource.path === contextPath ? contextResource.data : null;
  const groups =
    currentContext && "groups" in currentContext ? currentContext : null;
  const compatible = groups?.groups.find(
    (group) => sourceGroupKey(group.deliveryIds) === groupKey,
  );
  const fallbackContext = grouped
    ? (compatible?.context ?? null)
    : currentContext && "lines" in currentContext
      ? currentContext
      : null;
  const groupUnavailable = Boolean(
    groups && (!compatible || groups.unavailable.length),
  );
  const sourceLines = fallbackContext?.lines ?? [];
  const baseline = saved
    ? inputs(saved)
    : canWrite && !groupUnavailable && fallbackContext?.sourceStatus === "ready"
      ? Object.fromEntries(
          sourceLines
            .filter(({ available }) => compareSalesQuantities(available, 0) > 0)
            .map((line) => [sourcePositionKey(line), String(line.available)]),
        )
      : {};
  const values = quantityEdits ?? baseline;
  const dirty =
    quantityEdits !== null &&
    Object.keys({ ...values, ...baseline }).some(
      (key) => (values[key] ?? "") !== (baseline[key] ?? ""),
    );

  const sourceRows = new Map(
    sourceLines.map((line) => [sourcePositionKey(line), line]),
  );
  const invalid = new Map<string, string>();
  const selections: SalesInvoiceDraftProposal["lines"] = [];
  for (const [key, raw] of Object.entries(values)) {
    const value = raw.trim();
    if (!value || /^0+(?:[.,]0{1,6})?$/u.test(value)) continue;
    const source = sourceRows.get(key);
    const quantity = parsePositionQuantity(value);
    if (quantity === undefined) {
      invalid.set(
        key,
        L("Gib eine gültige Menge ein.", "Enter a valid quantity."),
      );
    } else if (
      source &&
      compareSalesQuantities(quantity, source.available) > 0
    ) {
      invalid.set(
        key,
        L(
          "Die Menge ist größer als der verfügbare Rest.",
          "The quantity exceeds the available remainder.",
        ),
      );
    } else if (
      fallbackContext &&
      (!source || (grouped && !source.deliveryId))
    ) {
      invalid.set(
        key,
        L(
          "Die Quellposition ist nicht verfügbar.",
          "This source position is unavailable.",
        ),
      );
    } else {
      selections.push({
        lineId: source?.lineId ?? key,
        ...(grouped && source?.deliveryId && { deliveryId: source.deliveryId }),
        quantity,
      });
    }
  }
  const selectedSources = new Set(selections.map((line) => line.deliveryId));
  const allSourcesSelected =
    !grouped || groupDeliveryIds.every((id) => selectedSources.has(id));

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
    selections.length <= 100 &&
    allSourcesSelected &&
    !groupUnavailable &&
    fallbackContext?.sourceStatus === "ready"
      ? {
          currency,
          lines: selections,
          ...(grouped && { deliveryIds: groupDeliveryIds }),
        }
      : null;
  const previewBody = payload && canWrite ? JSON.stringify(payload) : null;
  const previewKey = previewBody ? `${previewRevision}:${previewBody}` : null;
  const result = preview?.key === previewKey ? preview : undefined;
  const previewPending = Boolean(previewKey && !result);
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
    setValues(null);
    setNotice("");
    if (!conflict) setError("");
  }

  async function save(): Promise<SalesInvoiceDraft | null> {
    if (
      !payload ||
      !result?.data ||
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
            ...(serviceProofId ? { serviceProofId } : { deliveryId: sourceId }),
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
          : !result?.data
            ? L(
                "Warte auf eine gültige Vorschau oder aktualisiere die Quelle.",
                "Wait for a valid preview or refresh the source.",
              )
            : undefined,
  });

  async function submit() {
    const originPath = window.location.pathname + window.location.search;
    const draft = await save();
    if (!draft || saved || quick) return;
    const href = draftHref(
      recordHref,
      draft.id,
      returnToOrderId || returnToDeliveryId || returnToDeliveryList || params.has(resumeInvoices)
        ? origin
        : undefined,
    );
    work.close(workKey);
    work.remember({
      key: `invoice-draft:${draft.id}`,
      href,
      title: draftTitle(draft.id, L),
    });
    if (window.location.pathname + window.location.search === originPath)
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
    work.write<SalesInvoiceIssueReceipt | null>(
      invoiceIssueHandoff,
      "latest",
      receipt,
      null,
    );
    work.close(workKey);
    accept({ ...saved, status: "issued", issuedInvoiceId: receipt.id });
    onSaved?.();
    const href = issuedHrefOf(receipt.id);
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
      else if (!quick) router.replace(fallbackHref);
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
  const advanceApplication = result?.data
    ? result.data.advanceApplication
    : !dirty && !result?.error
      ? saved?.advanceApplication
      : undefined;
  const context = result?.data?.context ?? fallbackContext;
  const serviceProof = context?.serviceProof ?? saved?.serviceProof;
  const draftMilestone = useDraftMilestoneBilling(
    !closed && serviceProofId ? saved?.id : undefined,
  );
  const orderMilestone = useOrderMilestoneBilling(
    serviceProof?.orderId ?? "",
    Boolean(!closed && !saved && serviceProof),
  );
  const milestoneItem = saved
    ? draftMilestone.view?.item
    : orderMilestone.view?.items.find(
        (item) => item.serviceProofId === serviceProof?.id,
      );
  const milestoneProjection = milestoneItem ? (
    <MilestoneBillingProjection items={[milestoneItem]} invoice />
  ) : null;
  const access: StudioAccess = {
    view,
    mode: saved ? "edit" : "create",
    canRead: (field) => field.readPermission === "sales.read",
    canReadComponent: (component) => {
      if (component.id === salesInvoiceComponentIds.advanceApplication)
        return Boolean(advanceApplication);
      if (component.id === salesInvoiceComponentIds.milestoneBilling)
        return Boolean(milestoneItem);
      return (
        component.permission === "sales.read" ||
        component.permission === "sales.write"
      );
    },
  };
  const effective = studio.layout;
  const reachableComponents = effective
    ? [...walkStudioNodes(effective.nodes)].flatMap(({ node, ancestors }) =>
        node.kind === "registered" &&
        [node, ...ancestors].every((placement) =>
          studioNodeReachable(placement, access),
        )
          ? [node.componentId]
          : [],
      )
    : [];
  const layout =
    effective &&
    reachableComponents.includes(salesInvoiceComponentIds.draftPositions)
      ? effective
      : standard(locale);
  const fallbackSources =
    layout === effective &&
    !reachableComponents.includes(salesInvoiceComponentIds.draftSources);
  const fallbackAdvance =
    layout === effective &&
    !reachableComponents.includes(salesInvoiceComponentIds.advanceApplication);
  const navigation = useStudioNavigation({
    layout,
    locale,
    viewKey: access.view.key,
    canOpen: (node) => studioNodeReachable(node, access),
    syncUrl: false,
  });
  const fallbackMilestone =
    layout === effective &&
    !reachableComponents.includes(salesInvoiceComponentIds.milestoneBilling);
  const previewTotals =
    result?.data?.totals ?? (!dirty ? saved?.totals : undefined);
  const source = context?.deliveryReference ?? saved?.deliveryReference;
  const customer = context?.customerName ?? saved?.customerName;
  const deliverySources = context?.deliverySources ?? saved?.deliverySources;
  const directSale = context?.immediateSale ?? saved?.immediateSale;
  const sources = directSale ? (
    <DraftImmediateSale sale={directSale} recordHref={recordHref} L={L} />
  ) : serviceProof ? (
    <DraftServiceProof proof={serviceProof} recordHref={recordHref} L={L} />
  ) : deliverySources ? (
    <DraftSources sources={deliverySources} recordHref={recordHref} L={L} />
  ) : null;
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
            (source || serviceProof || directSale) && (
              <dl className="record-detail min-w-0">
                {source && !grouped && !serviceProof && !directSale && (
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
                )}
                <div>
                  <dt>{L("Währung", "Currency")}</dt>
                  <dd>{currency}</dd>
                </div>
              </dl>
            )
          );
        if (component.id === salesInvoiceComponentIds.draftSources)
          return sources;
        if (component.id === salesInvoiceComponentIds.milestoneBilling)
          return milestoneProjection;
        if (component.id === salesInvoiceComponentIds.advanceApplication)
          return (
            advanceApplication && (
              <InvoiceAdvanceApplication
                application={advanceApplication}
                locale={locale}
                preview
              />
            )
          );
        if (component.id !== salesInvoiceComponentIds.draftPositions)
          return null;
        return (
          <DraftPositions
            locale={locale}
            L={L}
            context={context}
            serviceProofId={serviceProofId}
            directSale={Boolean(immediateSaleId)}
            saved={saved}
            values={values}
            invalid={invalid}
            preview={result?.data}
            loading={contextResource.loading}
            error={
              contextResource.errorPath === contextPath
                ? contextResource.error
                : null
            }
            previewError={result?.error}
            readOnly={
              !canWrite || (grouped && (!fallbackContext || groupUnavailable))
            }
            saving={busy}
            refreshSource={refreshSource}
            onChange={(key, value) => {
              setValues((current) => ({
                ...(current ?? baseline),
                [key]: value,
              }));
              if (!conflict) setError("");
              setNotice("");
            }}
          />
        );
      }}
    />
  );

  const saveDisabled =
    !payload ||
    !result?.data ||
    saving ||
    conflict ||
    contextResource.loading ||
    Boolean(saved && !dirty);
  const saveAction = canWrite && (
    <Button
      type="submit"
      size="sm"
      variant={saveDisabled ? "outline" : undefined}
      disabled={saveDisabled}
    >
      <Save size={16} aria-hidden="true" />
      {L("Entwurf speichern", "Save draft")}
    </Button>
  );
  // A retry replays the original request, even if it already consumed the balance.
  const issueReady =
    !draftOnly &&
    !busy &&
    (Boolean(attempt) ||
      (!dirty && !conflict && Boolean(payload) && !contextResource.loading));
  const issueAction = !draftOnly && saved?.status === "draft" && write && (
    <Button
      type="button"
      size="sm"
      variant={issueReady ? undefined : "outline"}
      disabled={!issueReady}
      onClick={() => setIssueOpen(true)}
    >
      <FileCheck2 size={16} aria-hidden="true" />
      {attempt
        ? L("Ausgabe fortsetzen", "Resume issuance")
        : L("Rechnung ausstellen", "Issue invoice")}
    </Button>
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
              {returnToOrderId
                ? L("Zurück zum Auftrag", "Back to order")
                : returnToDeliveryId
                  ? L("Zurück zum Lieferschein", "Back to delivery note")
                  : returnToDeliveryList
                  ? L("Zurück zu Lieferscheinen", "Back to delivery notes")
                  : saved || serviceProofId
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
          fallbackHref={fallbackHref}
        />
      )}
      <DocumentHeader
        kind="invoice"
        quick={quick}
        headingRef={heading}
        reference={title}
        customer={customer}
        badges={
          <Badge>
            {issued
              ? L("Ausgestellt", "Issued")
              : closed
                ? L("Verworfen", "Discarded")
                : L("Entwurf", "Draft")}
          </Badge>
        }
        facts={[
          ...(saved
            ? [
                {
                  label: L("Zuletzt gespeichert", "Last saved"),
                  value: (
                    <time dateTime={saved.updatedAt}>
                      {new Intl.DateTimeFormat(locale, {
                        dateStyle: "medium",
                        timeZone: project.timezone,
                      }).format(new Date(saved.updatedAt))}
                    </time>
                  ),
                },
              ]
            : []),
          {
            label: result?.data
              ? L("Vorschau brutto", "Gross preview")
              : L("Gesamt (brutto)", "Gross total"),
            value: invoiceHeaderAmount(previewTotals?.gross, currency, locale),
          },
        ]}
        primary={
          issuedHref ? (
            <Button asChild size="sm">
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
          ) : saveAction && !saveDisabled ? (
            saveAction
          ) : issueReady ? (
            issueAction
          ) : null
        }
        blocker={
          !closed && !write
            ? L(
                "Nur Lesezugriff. Für die Rechnungsausgabe ist eine Schreibberechtigung erforderlich.",
                "Read-only access. Issuing an invoice requires write access.",
              )
            : !closed &&
                !attempt &&
                context?.sourceStatus === "historical_source_uncertain"
              ? L(
                  "Die historischen Mengen sind unklar. Prüfe die ursprünglichen Belege.",
                  "Historical quantities are uncertain. Check the original documents.",
                )
              : saved?.status === "draft" && canWrite && dirty
                ? L(
                    "Speichere oder verwirf deine Änderungen vor der Rechnungsausgabe.",
                    "Save or discard your changes before issuing the invoice.",
                  )
                : canWrite &&
                    !payload &&
                    !contextResource.loading &&
                    fallbackContext &&
                    !groupUnavailable
                  ? L(
                      "Prüfe die verfügbaren Mengen und gib die Rechnungsmenge ein.",
                      "Check the available quantities and enter the quantity to invoice.",
                    )
                  : null
        }
        openRecord={
          quick &&
          !closed &&
          persistedHref && (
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
          )
        }
        links={
          <>
            {saveDisabled && saveAction}
            {!issueReady && issueAction}
            {canWrite && dirty && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={saving}
                onClick={discardLocal}
              >
                {L("Änderungen verwerfen", "Discard changes")}
              </Button>
            )}
            {canWrite && saved && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={saving || conflict}
                onClick={() => setConfirmDiscard(true)}
              >
                {L("Entwurf verwerfen", "Discard draft")}
              </Button>
            )}
          </>
        }
        studio={
          <>
            <ErpStudioLayoutTools
              projectId={project.id}
              locale={locale}
              viewKey={view.key}
              returnTo={activeHref}
              active={studio.active}
            />
            {!quick && studio.active && (
              <StudioProfilePicker projectId={project.id} locale={locale} />
            )}
          </>
        }
      />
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
      {groupUnavailable && (
        <Alert kind="warning">
          <p>
            {groups?.unavailable.some(
              ({ reason }) => reason === "fully_invoiced",
            )
              ? L(
                  "Mindestens eine Quelllieferung wurde inzwischen vollständig berechnet.",
                  "At least one source delivery has already been fully invoiced.",
                )
              : L(
                  "Diese Quelllieferungen können nicht mehr gemeinsam berechnet werden.",
                  "These source deliveries can no longer be invoiced together.",
                )}
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={refreshSource}
          >
            {L("Quellen aktualisieren", "Refresh sources")}
          </Button>
        </Alert>
      )}
      {grouped &&
        canWrite &&
        !groupUnavailable &&
        fallbackContext &&
        !allSourcesSelected && (
          <p className="muted text-ods-label">
            {L(
              "Wähle mindestens eine Rechnungsmenge je Lieferung.",
              "Set at least one invoice quantity for each delivery.",
            )}
          </p>
        )}
      {selections.length > 100 && (
        <Alert kind="warning">
          {L(
            "Wähle höchstens 100 Rechnungspositionen je Entwurf.",
            "Select up to 100 invoice positions per draft.",
          )}
        </Alert>
      )}
      {(context?.crossBorderTreatment ?? saved?.crossBorderTreatment) && (
        <Alert kind="info">
          {(context?.crossBorderTreatment ?? saved?.crossBorderTreatment) === "intra_community"
            ? L("Innergemeinschaftliche Lieferung. Die steuerfreie Ausstellung setzt bestätigte Liefer- und USt-IdNr.-Nachweise voraus.", "Intra-Community supply. VAT-exempt issuance requires confirmed transport and VAT ID evidence.")
            : L("Ausfuhrlieferung. Die steuerfreie Ausstellung setzt einen bestätigten Ausfuhrnachweis voraus.", "Export. VAT-exempt issuance requires confirmed export evidence.")}
        </Alert>
      )}
      {previewTotals && (
        <section
          data-testid="sales-invoice-draft-totals"
          aria-label={
            result?.data
              ? L("Vorschausummen", "Preview totals")
              : L("Gespeicherte Beträge", "Saved amounts")
          }
          aria-live="polite"
        >
          <FollowupMetrics
            items={[
              {
                label: L("Positionen", "Positions"),
                value: result?.data?.lines.length ?? saved?.lines.length,
              },
              {
                label: L("Netto", "Net"),
                value: money(previewTotals.net, currency, locale),
              },
              {
                label: L("Steuer", "Tax"),
                value: money(previewTotals.tax, currency, locale),
              },
              {
                label: L("Brutto", "Gross"),
                value: money(previewTotals.gross, currency, locale),
              },
            ]}
          />
        </section>
      )}
      {previewPending && (
        <p role="status">
          {L("Vorschau wird berechnet …", "Calculating preview…")}
        </p>
      )}
      {(grouped || serviceProofId || immediateSaleId) &&
        fallbackSources &&
        sources}
      {fallbackMilestone && milestoneProjection}
      {quick ? (
        runtime
      ) : (
        <RecordWorkspace navigation={navigation.rail}>
          {runtime}
        </RecordWorkspace>
      )}
      {advanceApplication && fallbackAdvance && (
        <InvoiceAdvanceApplicationFallback
          application={advanceApplication}
          locale={locale}
          preview
        />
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
      {!draftOnly && issueOpen && saved?.status === "draft" && write && (
        <InvoiceIssueDialog
          path={base + "/invoice-drafts/" + saved.id}
          draftId={saved.id}
          serviceProofId={serviceProofId}
          immediateSaleId={immediateSaleId}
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

function DraftSources({
  sources,
  recordHref,
  L,
}: {
  sources: NonNullable<SalesInvoiceDraft["deliverySources"]>;
  recordHref: string;
  L: Localize;
}) {
  return (
    <section
      className="work-stack min-w-0"
      aria-label={L("Quelllieferungen", "Source deliveries")}
      data-testid="sales-invoice-draft-sources"
    >
      <h3 className="[font-weight:var(--ods-weight-semibold)]">
        {L("Quelllieferungen", "Source deliveries")}
      </h3>
      <ul className="work-stack min-w-0">
        {sources.map(({ deliveryId, deliveryReference, deliveredOn }) => (
          <li className="work-inline min-w-0" key={deliveryId}>
            <AppLink
              className="text-link [overflow-wrap:anywhere]"
              href={
                recordHref +
                "?" +
                new URLSearchParams({ kind: "delivery", id: deliveryId })
              }
            >
              {deliveryReference}
            </AppLink>
            <time className="muted text-ods-label" dateTime={deliveredOn}>
              {deliveredOn}
            </time>
          </li>
        ))}
      </ul>
    </section>
  );
}

function DraftImmediateSale({
  sale,
  recordHref,
  L,
}: {
  sale: NonNullable<SalesInvoiceDraft["immediateSale"]>;
  recordHref: string;
  L: Localize;
}) {
  return (
    <section
      className="work-stack min-w-0"
      aria-label={L("Direktverkauf", "Direct sale")}
      data-testid="sales-invoice-draft-immediate-sale"
    >
      <h3 className="[font-weight:var(--ods-weight-semibold)]">{L("Direktverkauf", "Direct sale")}</h3>
      <dl className="record-detail min-w-0">
        <div>
          <dt>{L("Auftrag", "Order")}</dt>
          <dd>
            <AppLink
              className="text-link [overflow-wrap:anywhere]"
              href={
                recordHref +
                "?" +
                new URLSearchParams({ kind: "order", id: sale.orderId })
              }
            >
              {sale.orderReference}
            </AppLink>
          </dd>
        </div>
        <div>
          <dt>{L("Verkaufsdatum", "Sold on")}</dt>
          <dd>
            <time dateTime={sale.soldOn}>{sale.soldOn}</time>
          </dd>
        </div>
      </dl>
    </section>
  );
}

function DraftServiceProof({
  proof,
  recordHref,
  L,
}: {
  proof: NonNullable<SalesInvoiceDraft["serviceProof"]>;
  recordHref: string;
  L: Localize;
}) {
  return (
    <section
      className="work-stack min-w-0"
      aria-label={L("Leistungsnachweis", "Service proof")}
      data-testid="sales-invoice-draft-service-proof"
    >
      <h3 className="[font-weight:var(--ods-weight-semibold)]">
        {L("Leistungsnachweis", "Service proof")}
      </h3>
      <dl className="record-detail min-w-0">
        <div>
          <dt>{L("Nachweis", "Proof reference")}</dt>
          <dd className="[overflow-wrap:anywhere]">{proof.reference}</dd>
        </div>
        <div>
          <dt>{L("Auftrag", "Order")}</dt>
          <dd>
            <AppLink
              className="text-link [overflow-wrap:anywhere]"
              href={serviceProofOrderHref(recordHref, proof.orderId)}
            >
              {proof.orderReference}
            </AppLink>
          </dd>
        </div>
        <div>
          <dt>{L("Erbracht am", "Performed on")}</dt>
          <dd>
            <time dateTime={proof.performedOn}>{proof.performedOn}</time>
          </dd>
        </div>
      </dl>
    </section>
  );
}

function DraftPositions({
  locale,
  L,
  context,
  serviceProofId,
  directSale,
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
  serviceProofId?: string;
  directSale: boolean;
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
  onChange: (key: string, value: string) => void;
}) {
  const rows = context?.lines ?? saved?.lines ?? [];
  const proposals = new Map(
    preview?.lines.map((row) => [sourcePositionKey(row), row]),
  );
  const snapshots = new Map(
    saved?.lines.map((row) => [sourcePositionKey(row), row]),
  );
  const blocked = context?.sourceStatus === "historical_source_uncertain";
  const labels = [
    L("Quellposition", "Source position"),
    directSale
      ? L("Verkauft", "Sold")
      : serviceProofId
        ? L("Erbracht", "Performed")
        : L("Geliefert", "Delivered"),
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
        <p className="muted text-ods-label">
          {directSale
            ? L(
                "Die Mengen stammen aus dem gebuchten Direktverkauf.",
                "The quantities come from the booked direct sale.",
              )
            : L(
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
                  deliveryId,
                  deliveryReference,
                  serviceProofReference,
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
                const positionKey = sourcePositionKey(row);
                const proposed = proposals.get(positionKey);
                const raw = values[positionKey] ?? "";
                const empty =
                  !raw.trim() || /^0+(?:[.,]0{1,6})?$/u.test(raw.trim());
                const remaining =
                  proposed?.remaining ?? (empty ? available : undefined);
                const rowError = invalid.get(positionKey);
                const snapshot = snapshots.get(positionKey);
                const amount =
                  proposed?.amount ??
                  (snapshot && raw === String(snapshot.quantity)
                    ? snapshot.amount
                    : undefined);
                const errorId = "invoice-quantity-error-" + positionKey;
                const quantityLabel = deliveryReference
                  ? L(
                      `Rechnungsmenge für ${description} aus ${deliveryReference}`,
                      `Invoice quantity for ${description} from ${deliveryReference}`,
                    )
                  : L(
                      `Rechnungsmenge für ${description}`,
                      `Invoice quantity for ${description}`,
                    );
                return (
                  <tr
                    key={positionKey}
                    data-invoice-source-line={lineId}
                    data-invoice-source-delivery={deliveryId}
                    data-service-proof-id={row.serviceProofId ?? serviceProofId}
                  >
                    <th scope="row">
                      <div className="[overflow-wrap:anywhere]">
                        {row.articleName || description}
                      </div>
                      <small className="muted block [overflow-wrap:anywhere]">
                        {deliveryReference && deliveryReference + " · "}
                        {serviceProofReference && serviceProofReference + " · "}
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
                            className="min-h-[var(--ods-mobile-touch-target)] w-24 orbit-shipment-parcel-wide:min-h-[var(--ods-button-height-small)]"
                            inputMode="decimal"
                            disabled={saving}
                            aria-label={quantityLabel}
                            aria-invalid={Boolean(rowError) || undefined}
                            aria-describedby={rowError ? errorId : undefined}
                            value={raw}
                            maxLength={14}
                            onChange={(event) =>
                              onChange(positionKey, event.currentTarget.value)
                            }
                          />
                          {rowError && (
                            <p id={errorId} className="text-ods-metadata">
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
