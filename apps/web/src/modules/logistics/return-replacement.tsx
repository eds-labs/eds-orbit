"use client";

import { FormActions } from "@/platform/ui/layout-patterns";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Checkbox,
  Input,
  Modal,
  Select,
  Textarea,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { ApiError, post, when } from "@/lib/api";
import { accessReaches, moduleUsable } from "@/platform/shell/routes";
import { useShell } from "@/platform/shell/shell-context";
import { AppLink } from "@/platform/ui/app-link";
import { CustomerReplacementList } from "@/platform/ui/customer-replacement-list";
import { useRecordTransition } from "@/platform/ui/record-transition";
import {
  customerReplacement,
  customerReplacementPreview,
  customerReplacementProposal,
  type CustomerReplacementApproval,
  type CustomerReplacementContext,
  type CustomerReplacementPreview,
} from "../../../../../packages/schemas/src/customer-return-replacement";
import { useReturnOperation } from "./return-operations";

const labels = {
  de: {
    title: "Ersatzlieferungen",
    open: "Ersatz freigeben",
    empty:
      "Für diese Retoure steht noch keine geprüfte Menge für Ersatz zur Verfügung.",
    inspected: "Geprüfte Position",
    available: "Für Ersatz verfügbar",
    good: "Einwandfrei",
    defective: "Defekt",
    quantity: "Ersatzmenge",
    resolution: "Auflösung",
    replacement_only: "Nur kostenfreier Ersatz",
    replacement_and_correction:
      "Kostenfreier Ersatz und separate Korrektur ausdrücklich erlaubt",
    reason: "Freigabegrund",
    review: "Ersatz prüfen",
    reviewTitle: "Ersatzfreigabe prüfen",
    originalOrder: "Originalauftrag",
    confirm: "Ersatz bestätigen",
    confirmation: "Diesen kostenfreien Ersatz jetzt freigeben.",
    pending: "Wird verarbeitet …",
    edit: "Angaben bearbeiten",
    close: "Schließen",
    cancel: "Abbrechen",
    retry: "Dieselbe Ersatzfreigabe erneut versuchen",
    invalid: "Gib eine gültige Menge und einen Freigabegrund an.",
    selectLine: "Geprüfte Position auswählen",
    excessive: "Die Ersatzmenge überschreitet die verfügbare geprüfte Menge.",
    denied: "Dir fehlt der Zugriff, um diesen Ersatz freizugeben.",
    previewFailed:
      "Die Freigabe konnte nicht geprüft werden. Prüfe den aktuellen Retourenstand.",
    failed:
      "Der Ersatz konnte nicht freigegeben werden. Prüfe den aktuellen Stand und erstelle eine neue Vorschau.",
    uncertain:
      "Die Freigabe konnte nicht bestätigt werden. Du kannst dieselbe Freigabe erneut versuchen.",
    dirty: "Bestätige die Ersatzfreigabe oder verwirf deine Eingaben.",
    conflict:
      "Für diese Position liegt bereits eine finanzielle Korrektur vor. Eine gemeinsame Auflösung muss ausdrücklich erlaubt sein.",
    inspectionRequired: "Diese Position erfordert eine gebuchte Prüfung.",
    resolutionConflict:
      "Für diese Position wurde bereits eine andere Auflösung freigegeben.",
    noChargeHelp:
      "Die Freigabe erzeugt einen eigenen kostenfreien Lieferauftrag. Eine finanzielle Korrektur ist eine separate Aktion.",
    paid: "Kostenpflichtige Neubestellung",
    paidHelp: "Öffnet einen normalen Auftragsentwurf.",
  },
  en: {
    title: "Replacements",
    open: "Approve replacement",
    empty: "No inspected quantity is available for replacement on this return.",
    inspected: "Inspected line",
    available: "Available for replacement",
    good: "Good",
    defective: "Defective",
    quantity: "Replacement quantity",
    resolution: "Resolution",
    replacement_only: "No-charge replacement only",
    replacement_and_correction:
      "No-charge replacement and separate correction explicitly allowed",
    reason: "Approval reason",
    review: "Review replacement",
    reviewTitle: "Review replacement approval",
    originalOrder: "Original order",
    confirm: "Confirm replacement",
    confirmation: "Approve this no-charge replacement now.",
    pending: "Processing…",
    edit: "Edit details",
    close: "Close",
    cancel: "Cancel",
    retry: "Retry the same replacement approval",
    invalid: "Enter a valid replacement quantity and an approval reason.",
    selectLine: "Select an inspected line",
    excessive:
      "The replacement quantity exceeds the available inspected quantity.",
    denied: "You do not have access to approve this replacement.",
    previewFailed:
      "The approval could not be reviewed. Check the current return.",
    failed:
      "The replacement could not be approved. Check the current return and review it again.",
    uncertain:
      "The approval could not be confirmed. You can retry the same approval.",
    dirty: "Confirm the replacement approval or discard your input.",
    conflict:
      "A financial correction already exists for this position. A combined resolution needs explicit approval.",
    inspectionRequired: "This position requires a recorded inspection.",
    resolutionConflict:
      "A different resolution was already approved for this position.",
    noChargeHelp:
      "Approval creates a separate no-charge delivery order. A financial correction is a separate action.",
    paid: "Start a paid new order",
    paidHelp: "Opens a standard order draft.",
  },
} as const;

function availableReplacementLines(
  replacement: CustomerReplacementContext,
  locale: "de" | "en",
  timezone: string,
) {
  const copy = labels[locale];
  const lines = replacement.eligible
    .filter(({ availableQuantity }) => availableQuantity > 0)
    .map((line) => ({
      ...line,
      label: [
        line.description,
        line.inspectionResult && copy[line.inspectionResult],
        line.inspectedAt && when(line.inspectedAt, locale, timezone),
      ]
        .filter(Boolean)
        .join(" · "),
    }));
  const counts = new Map<string, number>();
  for (const { label } of lines)
    counts.set(label, (counts.get(label) ?? 0) + 1);
  return lines.map((line) => ({
    ...line,
    label:
      (counts.get(line.label) ?? 0) > 1
        ? `${line.label} · ${line.dispositionLineId.slice(-8)}`
        : line.label,
  }));
}

export function ReturnReplacementDetails({
  replacement,
}: {
  replacement: CustomerReplacementContext;
}) {
  const { locale, project, canEdit } = useWorkspace();
  const router = useRouter();
  const { hrefOf, modules } = useShell();
  const copy = labels[locale];
  const sales = modules.find(({ id }) => id === "sales");
  const salesRecordHref = hrefOf("sales-record");
  const canReadOrders = sales && moduleUsable(sales) && sales.access !== "none";
  const canCreateOrder =
    canReadOrders &&
    (sales.access ? accessReaches(sales.access, "editor") : canEdit);
  const number = new Intl.NumberFormat(locale);
  const available = availableReplacementLines(
    replacement,
    locale,
    project.timezone,
  );
  const paidPath = new URLSearchParams({
    kind: "order",
    mode: "create",
    resumeOrders: "1",
  });

  return (
    <section
      aria-label={copy.title}
      className="work-stack min-w-0"
      data-testid="logistics-return-replacements"
    >
      <h3 className="font-semibold">{copy.title}</h3>
      {available.length > 0 && (
        <ul className="m-0 list-none space-y-[var(--ods-space-8)] p-0">
          {available.map((line) => (
            <li
              key={line.dispositionLineId}
              className="flex flex-wrap items-baseline justify-between gap-x-[var(--ods-space-16)] gap-y-[var(--ods-space-4)]"
            >
              <span className="font-medium [overflow-wrap:anywhere]">
                {line.label}
              </span>
              <span>
                {copy.available} {number.format(line.availableQuantity)}{" "}
                {line.unitCode}
              </span>
            </li>
          ))}
        </ul>
      )}
      {canReadOrders && replacement.approvals.length > 0 && (
        <CustomerReplacementList
          approvals={replacement.approvals}
          locale={locale}
          salesRecordHref={salesRecordHref}
        />
      )}
      {available.length === 0 && replacement.approvals.length === 0 && (
        <p className="text-[length:var(--ods-font-size-metadata)] text-muted-foreground">{copy.empty}</p>
      )}
      {canCreateOrder && (
        <div className="flex flex-wrap items-center gap-x-[var(--ods-space-8)] gap-y-[var(--ods-space-4)]">
          <Button
            asChild
            size="sm"
            variant="outline"
          >
            <AppLink
              href={`${salesRecordHref}?${paidPath}`}
              prefetch={false}
              onNavigate={(event) => {
                event.preventDefault();
                const path = new URLSearchParams(paidPath);
                path.set("work", crypto.randomUUID());
                router.push(`${salesRecordHref}?${path}`);
              }}
            >
              {copy.paid}
            </AppLink>
          </Button>
          <span className="text-[length:var(--ods-font-size-metadata)] text-muted-foreground">{copy.paidHelp}</span>
        </div>
      )}
    </section>
  );
}

function replacementError(
  error: ApiError,
  copy: (typeof labels)["de" | "en"],
  fallback: string,
) {
  switch (error.code) {
    case "RETURN_REPLACEMENT_INSPECTION_REQUIRED":
      return copy.inspectionRequired;
    case "RETURN_REPLACEMENT_QUANTITY_EXCEEDED":
      return copy.excessive;
    case "RETURN_REPLACEMENT_RESOLUTION_CONFLICT":
      return copy.resolutionConflict;
    case "RETURN_REPLACEMENT_CORRECTION_CONFLICT":
      return copy.conflict;
    default:
      return [401, 403, 404].includes(error.status) ? copy.denied : fallback;
  }
}

const emptyDraft = {
  dispositionLineId: "",
  quantity: "",
  reason: "",
  resolution: "replacement_only",
};

type Review = {
  response: CustomerReplacementPreview;
  approval: CustomerReplacementApproval;
  description: string;
  unitCode: string | null;
};

export function ReturnReplacementAction({
  replacement,
  caseId,
  reference,
  path,
  onApproved,
}: {
  replacement: CustomerReplacementContext;
  caseId: string;
  reference: string;
  path: string;
  onApproved: () => void;
}) {
  const { locale, project } = useWorkspace();
  const copy = labels[locale];
  const sources = availableReplacementLines(
    replacement,
    locale,
    project.timezone,
  );
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(emptyDraft);
  const [review, setReview] = useState<Review | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const reviewingRef = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const announcement = useRef<HTMLDivElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const operation = useReturnOperation<CustomerReplacementApproval, void>();
  const saving = operation.busy || reviewing;
  const transition = useRecordTransition({
    dirty: open && dirty && !operation.retry,
    saving,
    save: async () => false,
    discard: () => setDirty(false),
    locale,
    saveBlockReason: copy.dirty,
  });

  useEffect(() => {
    if (open && operation.error) announcement.current?.focus();
  }, [open, operation.error]);
  useEffect(() => {
    if (open && review) reviewHeading.current?.focus();
  }, [open, review]);

  function close() {
    if (reviewingRef.current || operation.locked()) return;
    transition.run(() => {
      if (!operation.retry) {
        setReview(null);
        setDirty(false);
        operation.setError(null);
      }
      setOpen(false);
      requestAnimationFrame(() => trigger.current?.focus());
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (reviewingRef.current || operation.locked()) return;
    const values = new FormData(event.currentTarget);
    const approved = operation.retry ?? review?.approval;
    if (approved) {
      if (!operation.retry && !values.has("confirmed")) return;
      await operation.run({
        request: approved,
        send: async (body) => {
          const approval = customerReplacement.parse(
            await post<unknown>(path, body),
          );
          if (approval.returnCaseId !== caseId)
            throw new Error("Return mismatch");
        },
        complete: () => {
          setDirty(false);
          setReview(null);
          setOpen(false);
          onApproved();
        },
        failure: (error) => replacementError(error, copy, copy.failed),
        uncertain: copy.uncertain,
      });
      return;
    }

    const proposed = customerReplacementProposal.safeParse({
      ...draft,
      quantity: Number(draft.quantity),
      resolution: replacement.canCombine
        ? draft.resolution
        : "replacement_only",
    });
    if (!proposed.success) {
      operation.setError(copy.invalid);
      return;
    }
    const source = sources.find(
      ({ dispositionLineId }) =>
        dispositionLineId === proposed.data.dispositionLineId,
    );
    if (!source || proposed.data.quantity > source.availableQuantity) {
      operation.setError(copy.excessive);
      return;
    }

    reviewingRef.current = true;
    setReviewing(true);
    operation.setError(null);
    try {
      const response = customerReplacementPreview.parse(
        await post<unknown>(`${path}/preview`, proposed.data),
      );
      const { dispositionLineId, quantity, resolution, reason, approvalHash } =
        response;
      if (
        dispositionLineId !== proposed.data.dispositionLineId ||
        quantity !== proposed.data.quantity ||
        resolution !== proposed.data.resolution ||
        reason !== proposed.data.reason
      ) {
        operation.setError(copy.previewFailed);
        return;
      }
      setReview({
        response,
        approval: {
          dispositionLineId,
          quantity,
          resolution,
          reason,
          approvalHash,
          requestId: crypto.randomUUID(),
          confirmed: true,
        },
        description: source.label,
        unitCode: source.unitCode,
      });
    } catch (error) {
      operation.setError(
        error instanceof ApiError
          ? replacementError(error, copy, copy.previewFailed)
          : copy.previewFailed,
      );
    } finally {
      reviewingRef.current = false;
      setReviewing(false);
    }
  }

  if (!replacement.canApprove || (!sources.length && !operation.retry))
    return null;

  const blocked =
    !!review?.response.financialConflict &&
    review.approval.resolution === "replacement_only";
  const number = new Intl.NumberFormat(locale);
  return (
    <>
      <Button
        ref={trigger}
        type="button"
        size="sm"
        variant="outline"
        onClick={() => {
          if (!operation.retry)
            setDraft({
              ...emptyDraft,
              dispositionLineId: sources[0]?.dispositionLineId ?? "",
            });
          setOpen(true);
        }}
      >
        {copy.open}
      </Button>
      {open && (
        <Modal title={copy.open} description={reference} onClose={close}>
          <form
            className="work-stack min-w-0"
            data-testid="logistics-return-replacement-approval"
            onSubmit={(event) => void submit(event)}
            onChange={() => setDirty(true)}
          >
            <p className="text-[length:var(--ods-font-size-metadata)] text-muted-foreground">{copy.noChargeHelp}</p>
            {operation.error && (
              <div ref={announcement} tabIndex={-1}>
                <Alert kind="error">{operation.error}</Alert>
              </div>
            )}
            {review ? (
              <fieldset
                disabled={saving || Boolean(operation.retry)}
                className="work-stack min-w-0"
              >
                <h3 ref={reviewHeading} tabIndex={-1} className="font-semibold">
                  {copy.reviewTitle}
                </h3>
                <dl className="record-detail min-w-0">
                  <div>
                    <dt>{copy.originalOrder}</dt>
                    <dd>{review.response.originalOrderReference}</dd>
                  </div>
                  <div>
                    <dt>{copy.inspected}</dt>
                    <dd className="[overflow-wrap:anywhere]">
                      {review.description}
                    </dd>
                  </div>
                  <div>
                    <dt>{copy.quantity}</dt>
                    <dd>
                      {number.format(review.approval.quantity)}{" "}
                      {review.unitCode}
                    </dd>
                  </div>
                  <div>
                    <dt>{copy.resolution}</dt>
                    <dd>{copy[review.approval.resolution]}</dd>
                  </div>
                  <div>
                    <dt>{copy.reason}</dt>
                    <dd className="[overflow-wrap:anywhere]">
                      {review.approval.reason}
                    </dd>
                  </div>
                </dl>
                {blocked ? (
                  <Alert kind="error">{copy.conflict}</Alert>
                ) : (
                  <label className="support-check">
                    <Checkbox name="confirmed" required />
                    {copy.confirmation}
                  </label>
                )}
              </fieldset>
            ) : (
              <fieldset disabled={saving} className="work-stack min-w-0">
                <label className="work-stack">
                  <span>{copy.inspected}</span>
                  <Select
                    name="dispositionLineId"
                    value={draft.dispositionLineId}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        dispositionLineId: event.target.value,
                      })
                    }
                    required
                  >
                    <option value="">{copy.selectLine}</option>
                    {sources.map((line) => (
                      <option
                        key={line.dispositionLineId}
                        value={line.dispositionLineId}
                      >
                        {line.label} · {copy.available}{" "}
                        {number.format(line.availableQuantity)} {line.unitCode}
                      </option>
                    ))}
                  </Select>
                </label>
                <label className="work-stack">
                  <span>{copy.quantity}</span>
                  <Input
                    name="quantity"
                    type="number"
                    min={1}
                    step={1}
                    value={draft.quantity}
                    onChange={(event) =>
                      setDraft({ ...draft, quantity: event.target.value })
                    }
                    required
                  />
                </label>
                {replacement.canCombine && (
                  <label className="work-stack">
                    <span>{copy.resolution}</span>
                    <Select
                      name="resolution"
                      value={draft.resolution}
                      onChange={(event) =>
                        setDraft({ ...draft, resolution: event.target.value })
                      }
                    >
                      <option value="replacement_only">
                        {copy.replacement_only}
                      </option>
                      <option value="replacement_and_correction">
                        {copy.replacement_and_correction}
                      </option>
                    </Select>
                  </label>
                )}
                <label className="work-stack">
                  <span>{copy.reason}</span>
                  <Textarea
                    name="reason"
                    maxLength={500}
                    value={draft.reason}
                    onChange={(event) =>
                      setDraft({ ...draft, reason: event.target.value })
                    }
                    required
                  />
                </label>
              </fieldset>
            )}
            <FormActions>
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={close}
              >
                {operation.retry ? copy.close : copy.cancel}
              </Button>
              {review && !operation.retry && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={saving}
                  onClick={() => {
                    setReview(null);
                    operation.setError(null);
                  }}
                >
                  {copy.edit}
                </Button>
              )}
              <Button type="submit" disabled={saving || blocked}>
                {saving
                  ? copy.pending
                  : operation.retry
                    ? copy.retry
                    : review
                      ? copy.confirm
                      : copy.review}
              </Button>
            </FormActions>
          </form>
        </Modal>
      )}
      {transition.dialog}
    </>
  );
}
