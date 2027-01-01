"use client";

import { FormActions } from "@/platform/ui/layout-patterns";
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
import { post, when } from "@/lib/api";
import { useRecordTransition } from "@/platform/ui/record-transition";
import {
  logisticsReturnDisposition,
  logisticsReturnDispositionInput,
  type LogisticsReturnDetail,
  type LogisticsReturnDispositionInput,
} from "../../../../../packages/schemas/src/logistics-return";
import { useReturnOperation } from "./return-operations";

const labels = {
  de: {
    title: "Prüfung und Disposition",
    open: "Prüfen und disponieren",
    legacy:
      "Dieser historische Wareneingang bleibt in der Retourenakte sichtbar.",
    empty: "Keine Ware zur Prüfung offen.",
    pending: "Zur Prüfung offen",
    recorded: "Gebuchte Dispositionen",
    unnamed: "Originalposition",
    receivedLine: "Eingegangene Position",
    quantity: "Prüfmenge",
    result: "Prüfergebnis",
    decision: "Disposition",
    reason: "Begründung zur Disposition",
    choose: "Auswählen",
    good: "Einwandfrei",
    defective: "Defekt",
    restock: "Verkäuflich wiedereinlagern",
    keep_blocked: "Gesperrt behalten",
    dispose: "Abgang buchen",
    item: "Entscheidung",
    add: "Weitere Entscheidung hinzufügen",
    remove: "Entscheidung entfernen",
    review: "Disposition prüfen",
    reviewHeading: "Buchung prüfen",
    confirm: "Disposition bestätigen",
    confirmation: "Die ausgewiesenen Bestandswirkungen jetzt buchen.",
    edit: "Eingaben bearbeiten",
    cancel: "Abbrechen",
    busy: "Wird gebucht …",
    retry: "Dieselbe Disposition erneut versuchen",
    refresh: "Retoure neu laden",
    invalid:
      "Gib für jede Teilmenge die Menge, das Prüfergebnis, die Disposition und eine Begründung an.",
    amount:
      "Die Prüfmengen überschreiten die noch offene Menge eines Wareneingangs.",
    denied: "Die Disposition erfordert Buchungsrecht in Logistik und Bestand.",
    failed:
      "Die Disposition konnte nicht gebucht werden. Prüfe den aktuellen Stand.",
    uncertain:
      "Die Buchung konnte nicht bestätigt werden. Du kannst dieselbe Disposition erneut versuchen.",
    dirty: "Bestätige die Disposition oder verwirf deine Eingaben.",
  },
  en: {
    title: "Inspection and disposition",
    open: "Inspect and decide",
    legacy: "This historical receipt remains available in the return record.",
    empty: "No goods awaiting inspection.",
    pending: "Awaiting inspection",
    recorded: "Recorded dispositions",
    unnamed: "Original line",
    receivedLine: "Received line",
    quantity: "Inspection quantity",
    result: "Inspection result",
    decision: "Disposition",
    reason: "Disposition reason",
    choose: "Choose",
    good: "Good",
    defective: "Defective",
    restock: "Restock as sellable",
    keep_blocked: "Keep blocked",
    dispose: "Book disposal",
    item: "Decision",
    add: "Add another decision",
    remove: "Remove decision",
    review: "Review disposition",
    reviewHeading: "Review booking",
    confirm: "Confirm disposition",
    confirmation: "Book the listed stock changes now.",
    edit: "Edit decisions",
    cancel: "Cancel",
    busy: "Booking…",
    retry: "Retry the same disposition",
    refresh: "Reload return",
    invalid:
      "Enter the quantity, inspection result, disposition and reason for each decision.",
    amount: "Inspection quantities exceed the outstanding amount of a receipt.",
    denied: "Disposition requires booking access in Logistics and Inventory.",
    failed: "The disposition could not be booked. Check the current return.",
    uncertain:
      "The booking could not be confirmed. You can retry the same disposition.",
    dirty: "Confirm the disposition or discard your input.",
  },
} as const;

type Copy = (typeof labels)["de" | "en"];
type Decision = LogisticsReturnDispositionInput["lines"][number];

const sourceKey = (line: Pick<Decision, "receiptId" | "lineId">) =>
  `${line.receiptId}/${line.lineId}`;

function describeSources(record: LogisticsReturnDetail) {
  const claimed = new Map(record.lines.map((line) => [line.lineId, line]));
  const receipts = new Map(
    record.receipts.map((receipt) => [receipt.id, receipt]),
  );
  return (record.inspection?.lines ?? []).map((line) => ({
    ...line,
    key: sourceKey(line),
    description: claimed.get(line.lineId)?.description,
    unitCode: claimed.get(line.lineId)?.unitCode,
    receivedAt: receipts.get(line.receiptId)?.receivedAt,
  }));
}

export function ReturnInspection({
  record,
}: {
  record: LogisticsReturnDetail;
}) {
  const { locale, project } = useWorkspace();
  const copy = labels[locale];
  const pending = describeSources(record).filter(
    ({ availableQuantity }) => availableQuantity > 0,
  );
  const history = record.inspection?.dispositions ?? [];
  const lines = new Map(record.lines.map((line) => [line.lineId, line]));
  const number = new Intl.NumberFormat(locale);
  const historical =
    record.state === "received" && !record.inspection?.lines.length;

  return (
    <section
      className="work-stack min-w-0"
      data-testid="logistics-return-inspection"
    >
      <h3 className="font-semibold">{copy.title}</h3>
      {pending.length > 0 ? (
        <div className="work-stack min-w-0">
          <h4 className="font-medium">{copy.pending}</h4>
          <ul className="m-0 list-none space-y-[var(--ods-space-8)] p-0">
            {pending.map((source) => (
              <li
                key={source.key}
                className="grid gap-[var(--ods-space-4)] [overflow-wrap:anywhere]"
              >
                <span>
                  {source.description ?? copy.unnamed} ·{" "}
                  {number.format(source.availableQuantity)} {source.unitCode}
                </span>
                {source.receivedAt && (
                  <time
                    className="text-[length:var(--ods-font-size-metadata)] text-muted-foreground"
                    dateTime={source.receivedAt}
                  >
                    {when(source.receivedAt, locale, project.timezone)}
                  </time>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-[length:var(--ods-font-size-metadata)] text-muted-foreground">
          {historical ? copy.legacy : copy.empty}
        </p>
      )}
      {history.length > 0 && (
        <div className="work-stack min-w-0">
          <h4 className="font-medium">{copy.recorded}</h4>
          <ul className="m-0 list-none space-y-[var(--ods-space-12)] p-0">
            {history.map((entry) => (
              <li key={entry.id} className="grid gap-[var(--ods-space-4)]">
                <time dateTime={entry.decidedAt}>
                  {when(entry.decidedAt, locale, project.timezone)}
                </time>
                <ul className="m-0 list-none space-y-[var(--ods-space-8)] p-0">
                  {entry.lines.map((line, index) => {
                    const original = lines.get(line.lineId);
                    return (
                      <DecisionSummary
                        key={`${sourceKey(line)}/${index}`}
                        line={line}
                        description={original?.description}
                        unitCode={original?.unitCode}
                        copy={copy}
                        number={number}
                      />
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function DecisionSummary({
  line,
  description,
  unitCode,
  date,
  copy,
  number,
}: {
  line: Decision;
  description?: string;
  unitCode?: string | null;
  date?: { value: string; display: string };
  copy: Copy;
  number: Intl.NumberFormat;
}) {
  return (
    <li className="grid min-w-0 gap-[var(--ods-space-4)]">
      <span className="[overflow-wrap:anywhere]">
        {description ?? copy.unnamed} · {number.format(line.quantity)}{" "}
        {unitCode}
      </span>
      {date && (
        <time className="text-[length:var(--ods-font-size-metadata)] text-muted-foreground" dateTime={date.value}>
          {date.display}
        </time>
      )}
      <span>
        {copy[line.result]} · {copy[line.decision]}
      </span>
      <span className="text-[length:var(--ods-font-size-metadata)] text-muted-foreground [overflow-wrap:anywhere]">
        {line.reason}
      </span>
    </li>
  );
}

type DecisionDraft = {
  id: string;
  source: string;
  quantity: string;
  result: string;
  decision: string;
  reason: string;
};
type Source = ReturnType<typeof describeSources>[number];
const newDecision = (source = ""): DecisionDraft => ({
  id: crypto.randomUUID(),
  source,
  quantity: "",
  result: "",
  decision: "",
  reason: "",
});

function inspectionRequest(
  drafts: DecisionDraft[],
  sources: Source[],
  copy: Copy,
) {
  const sourcesByKey = new Map(sources.map((source) => [source.key, source]));
  const parsed = logisticsReturnDispositionInput.safeParse({
    requestId: crypto.randomUUID(),
    confirmed: true,
    lines: drafts.map(({ source, quantity, result, decision, reason }) => ({
      receiptId: sourcesByKey.get(source)?.receiptId,
      lineId: sourcesByKey.get(source)?.lineId,
      quantity: Number(quantity),
      result,
      decision,
      reason,
    })),
  });
  if (!parsed.success) return { error: copy.invalid };
  const totals = new Map<string, number>();
  for (const line of parsed.data.lines) {
    const key = sourceKey(line);
    const total = (totals.get(key) ?? 0) + line.quantity;
    if (total > (sourcesByKey.get(key)?.availableQuantity ?? 0))
      return { error: copy.amount };
    totals.set(key, total);
  }
  return { data: parsed.data };
}

export function ReturnDispositionAction({
  record,
  path,
  onBooked,
  refresh,
}: {
  record: LogisticsReturnDetail;
  path: string;
  onBooked: () => void;
  refresh: () => void;
}) {
  const { locale, project } = useWorkspace();
  const copy = labels[locale];
  const sources = describeSources(record).filter(
    ({ availableQuantity }) => availableQuantity > 0,
  );
  const [open, setOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [drafts, setDrafts] = useState<DecisionDraft[]>([]);
  const [preview, setPreview] =
    useState<LogisticsReturnDispositionInput | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const issue = useRef<HTMLDivElement>(null);
  const review = useRef<HTMLHeadingElement>(null);
  const operation = useReturnOperation<LogisticsReturnDispositionInput, void>();
  const transition = useRecordTransition({
    dirty: open && dirty && !operation.retry,
    saving: operation.busy,
    save: async () => false,
    discard: () => setDirty(false),
    locale,
    saveBlockReason: copy.dirty,
  });
  useEffect(() => {
    if (open && operation.error) issue.current?.focus();
  }, [open, operation.error]);
  useEffect(() => {
    if (open && preview) review.current?.focus();
  }, [open, preview]);

  function close() {
    if (operation.locked()) return;
    transition.run(() => {
      if (!operation.retry) {
        setPreview(null);
        setDirty(false);
        operation.setError(null);
      }
      setOpen(false);
      requestAnimationFrame(() => trigger.current?.focus());
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (operation.locked()) return;
    const request = operation.retry ?? preview;
    if (!request) {
      const proposed = inspectionRequest(drafts, sources, copy);
      if (proposed.error) operation.setError(proposed.error);
      else {
        operation.setError(null);
        setPreview(proposed.data ?? null);
      }
      return;
    }
    if (!operation.retry && !new FormData(event.currentTarget).has("confirmed"))
      return;
    void operation.run({
      request,
      send: async (body) => {
        const result = logisticsReturnDisposition.parse(
          await post<unknown>(`${path}/dispositions`, body),
        );
        if (result.returnCaseId !== record.id)
          throw new Error("Return disposition mismatch");
      },
      complete: () => {
        setDirty(false);
        setPreview(null);
        setOpen(false);
        onBooked();
      },
      failure: (error) =>
        [401, 403, 404].includes(error.status) ? copy.denied : copy.failed,
      uncertain: copy.uncertain,
    });
  }

  if (!record.inspection?.canBook || (!sources.length && !operation.retry))
    return null;
  const number = new Intl.NumberFormat(locale);
  return (
    <>
      <Button
        ref={trigger}
        type="button"
        size="sm"
        variant="outline"
        onClick={() => {
          if (!operation.retry) setDrafts([newDecision(sources[0]?.key)]);
          setOpen(true);
        }}
      >
        {copy.open}
      </Button>
      {open && (
        <Modal
          title={copy.title}
          description={record.reference}
          wide
          onClose={close}
        >
          <form
            className="work-stack min-w-0"
            data-testid="logistics-return-disposition"
            onSubmit={submit}
          >
            {operation.error && (
              <div ref={issue} tabIndex={-1} className="work-stack min-w-0">
                <Alert kind="error">{operation.error}</Alert>
                {!operation.retry && preview && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => transition.run(refresh)}
                  >
                    {copy.refresh}
                  </Button>
                )}
              </div>
            )}
            {preview ? (
              <fieldset
                disabled={operation.busy || Boolean(operation.retry)}
                className="work-stack min-w-0"
              >
                <h3 ref={review} tabIndex={-1} className="font-semibold">
                  {copy.reviewHeading}
                </h3>
                <ul className="m-0 list-none space-y-[var(--ods-space-8)] p-0">
                  {preview.lines.map((line, index) => {
                    const source = sources.find(
                      ({ key }) => key === sourceKey(line),
                    );
                    return (
                      <DecisionSummary
                        key={`${sourceKey(line)}/${index}`}
                        line={line}
                        description={source?.description}
                        unitCode={source?.unitCode}
                        date={
                          source?.receivedAt
                            ? {
                                value: source.receivedAt,
                                display: when(
                                  source.receivedAt,
                                  locale,
                                  project.timezone,
                                ),
                              }
                            : undefined
                        }
                        copy={copy}
                        number={number}
                      />
                    );
                  })}
                </ul>
                <label className="support-check">
                  <Checkbox name="confirmed" required />
                  {copy.confirmation}
                </label>
              </fieldset>
            ) : (
              <>
                {drafts.map((draft, index) => (
                  <DecisionFields
                    key={draft.id}
                    draft={draft}
                    index={index + 1}
                    sources={sources}
                    formatDate={(value) =>
                      when(value, locale, project.timezone)
                    }
                    copy={copy}
                    number={number}
                    onChange={(fields) => {
                      setDirty(true);
                      setDrafts((rows) =>
                        rows.map((row) =>
                          row.id === draft.id ? { ...row, ...fields } : row,
                        ),
                      );
                    }}
                    remove={
                      drafts.length > 1
                        ? () => {
                            setDirty(true);
                            setDrafts((rows) =>
                              rows.filter(({ id }) => id !== draft.id),
                            );
                          }
                        : undefined
                    }
                  />
                ))}
                {drafts.length < 100 && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setDirty(true);
                      setDrafts((rows) => [
                        ...rows,
                        newDecision(sources[0]?.key),
                      ]);
                    }}
                  >
                    {copy.add}
                  </Button>
                )}
              </>
            )}
            <FormActions>
              <Button
                type="button"
                variant="outline"
                disabled={operation.busy}
                onClick={close}
              >
                {copy.cancel}
              </Button>
              {preview && !operation.retry && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={operation.busy}
                  onClick={() => {
                    operation.setError(null);
                    setPreview(null);
                  }}
                >
                  {copy.edit}
                </Button>
              )}
              <Button type="submit" disabled={operation.busy}>
                {operation.busy
                  ? copy.busy
                  : operation.retry
                    ? copy.retry
                    : preview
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

function DecisionFields({
  draft,
  index,
  sources,
  formatDate,
  copy,
  number,
  onChange,
  remove,
}: {
  draft: DecisionDraft;
  index: number;
  sources: Source[];
  formatDate: (value: string) => string;
  copy: Copy;
  number: Intl.NumberFormat;
  onChange: (fields: Partial<DecisionDraft>) => void;
  remove?: () => void;
}) {
  const source = sources.find(({ key }) => key === draft.source);
  const noRestock = draft.result !== "good";
  return (
    <fieldset className="grid min-w-0 gap-[var(--ods-space-12)] rounded-[var(--ods-radius-control)] border p-[var(--ods-space-12)] sm:grid-cols-2">
      <legend className="px-[var(--ods-space-4)] font-medium">
        {copy.item} {index}
      </legend>
      <label className="grid min-w-0 gap-[var(--ods-space-4)] sm:col-span-2">
        {copy.receivedLine}
        <Select
          className="min-w-0"
          aria-label={`${copy.receivedLine} ${index}`}
          value={draft.source}
          onChange={(event) => onChange({ source: event.target.value })}
          required
        >
          <option value="">{copy.choose}</option>
          {sources.map((option) => (
            <option key={option.key} value={option.key}>
              {option.description ?? copy.unnamed}
              {option.receivedAt && ` · ${formatDate(option.receivedAt)}`}
              {` · ${number.format(option.availableQuantity)} ${option.unitCode ?? ""}`}
            </option>
          ))}
        </Select>
      </label>
      <label className="grid gap-[var(--ods-space-4)]">
        {copy.quantity}
        <Input
          type="number"
          aria-label={`${copy.quantity} ${index}`}
          min={1}
          max={source?.availableQuantity}
          value={draft.quantity}
          onChange={(event) => onChange({ quantity: event.target.value })}
          required
        />
      </label>
      <label className="grid gap-[var(--ods-space-4)]">
        {copy.result}
        <Select
          aria-label={`${copy.result} ${index}`}
          value={draft.result}
          onChange={(event) =>
            onChange({
              result: event.target.value,
              ...(event.target.value !== "good" && draft.decision === "restock"
                ? { decision: "" }
                : {}),
            })
          }
          required
        >
          <option value="">{copy.choose}</option>
          <option value="good">{copy.good}</option>
          <option value="defective">{copy.defective}</option>
        </Select>
      </label>
      <label className="grid gap-[var(--ods-space-4)]">
        {copy.decision}
        <Select
          aria-label={`${copy.decision} ${index}`}
          value={draft.decision}
          onChange={(event) => onChange({ decision: event.target.value })}
          required
        >
          <option value="">{copy.choose}</option>
          <option value="restock" disabled={noRestock}>
            {copy.restock}
          </option>
          <option value="keep_blocked">{copy.keep_blocked}</option>
          <option value="dispose">{copy.dispose}</option>
        </Select>
      </label>
      <label className="grid gap-[var(--ods-space-4)]">
        {copy.reason}
        <Textarea
          aria-label={`${copy.reason} ${index}`}
          value={draft.reason}
          onChange={(event) => onChange({ reason: event.target.value })}
          rows={2}
          maxLength={500}
          required
        />
      </label>
      {remove && (
        <Button type="button" size="sm" variant="outline" onClick={remove}>
          {copy.remove} {index}
        </Button>
      )}
    </fieldset>
  );
}
