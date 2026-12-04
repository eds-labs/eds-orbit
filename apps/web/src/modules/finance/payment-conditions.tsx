"use client";

import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  Alert,
  Badge,
  Button,
  Input,
  Skeleton,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { patch, post, useMutation, useResource } from "@/lib/api";
import { ResourceError } from "@/platform/ui/collection";
import { useRecordTransition } from "@/platform/ui/record-transition";
import {
  paymentConditionCreate,
  paymentConditionUpdate,
  type PaymentCondition,
} from "../../../../../packages/schemas/src/payment-conditions";
import { useFinanceAccess } from "./access";
import { financePath } from "./api";

export const paymentConditionText = {
  en: {
    title: "Payment methods and terms",
    description: "Manage project payment definitions and their validity dates.",
    method: "Payment methods",
    term: "Payment terms",
    kind: "Definition type",
    archives: "Show archived",
    archived: "Archived",
    empty: "No definitions on this page.",
    add: "New definition",
    edit: "Edit",
    archive: "Archive",
    archiveConfirm: "Confirm archive",
    dismiss: "Cancel",
    save: "Save definition",
    saved: "Definition saved.",
    archivedNotice: "Definition archived.",
    code: "Code",
    name: "Name",
    validFrom: "Valid from",
    validUntil: "Valid until",
    dueDays: "Net payment days",
    discount: "Early-payment discount",
    installments: "Installment plan",
    installmentDays: "Days",
    installmentPercent: "Share (%)",
    addInstallment: "Add installment",
    removeInstallment: "Remove last installment",
    invalidInstallments:
      "Enter increasing due days and shares that total 100%.",

    discountDays: "Discount deadline in days",
    percent: "Discount (%)",
    previous: "Previous page",
    next: "Next page",
    invalid:
      "Check the highlighted field. Dates must be in order and the discount deadline cannot be after the net deadline.",
    duplicate: "This code is already used, including by archived definitions.",
    conflict:
      "The definition changed. Your draft is still open. Cancel the draft and refresh to load the latest version.",
    failed: "The change could not be saved.",
    refresh: "Refresh definitions",
  },
  de: {
    title: "Zahlungsarten und Zahlungsbedingungen",
    description:
      "Zahlungsstammdaten und ihre Gültigkeit für dieses Projekt verwalten.",
    method: "Zahlungsarten",
    term: "Zahlungsbedingungen",
    kind: "Art des Stammdatums",
    archives: "Archivierte anzeigen",
    archived: "Archiviert",
    empty: "Auf dieser Seite gibt es keine Einträge.",
    add: "Neuer Eintrag",
    edit: "Bearbeiten",
    archive: "Archivieren",
    archiveConfirm: "Archivierung bestätigen",
    dismiss: "Abbrechen",
    save: "Eintrag speichern",
    saved: "Eintrag gespeichert.",
    archivedNotice: "Eintrag archiviert.",
    code: "Code",
    name: "Bezeichnung",
    validFrom: "Gültig ab",
    validUntil: "Gültig bis",
    dueDays: "Netto-Zahlungsziel in Tagen",
    discount: "Skonto",
    installments: "Ratenplan",
    installmentDays: "Tage",
    installmentPercent: "Anteil (%)",
    addInstallment: "Rate hinzufügen",
    removeInstallment: "Letzte Rate entfernen",
    invalidInstallments:
      "Gib aufsteigende Fristen und Anteile mit insgesamt 100 % ein.",

    discountDays: "Skontofrist in Tagen",
    percent: "Skonto (%)",
    previous: "Vorherige Seite",
    next: "Nächste Seite",
    invalid:
      "Prüfe das markierte Feld. Das Enddatum darf nicht vor dem Startdatum und die Skontofrist nicht nach dem Netto-Zahlungsziel liegen.",
    duplicate:
      "Dieser Code ist bereits vergeben. Auch archivierte Einträge behalten ihren Code.",
    conflict:
      "Der Eintrag wurde geändert. Dein Entwurf ist weiterhin offen. Brich ihn ab und lade die aktuelle Version.",
    failed: "Die Änderung konnte nicht gespeichert werden.",
    refresh: "Einträge aktualisieren",
  },
};

type Kind = PaymentCondition["kind"];
type Draft = {
  id?: string;
  version?: number;
  code: string;
  name: string;
  validFrom: string;
  validUntil: string;
  dueDays: string;
  hasDiscount: boolean;
  discountDays: string;
  discountPercent: string;
  installments: { days: string; percent: string }[] | null;
};

function makeDraft(record?: PaymentCondition): Draft {
  const terms = record?.kind === "term" ? record : null;
  const discount = terms?.discount;
  return {
    id: record?.id,
    version: record?.version,
    code: record?.code ?? "",
    name: record?.name ?? "",
    validFrom: record?.validFrom ?? "",
    validUntil: record?.validUntil ?? "",
    dueDays: String(terms?.dueDays ?? 0),
    hasDiscount: Boolean(discount),
    discountDays: String(discount?.days ?? 0),
    discountPercent: discount ? String(discount.basisPoints / 100) : "",
    installments:
      terms?.installments?.map(({ days, basisPoints }) => ({
        days: String(days),
        percent: String(basisPoints / 100),
      })) ?? null,
  };
}

function percentToBasisPoints(value: string) {
  const [whole, fraction = ""] = value.trim().replace(",", ".").split(".");
  if (!/^\d{1,3}([.,]\d{1,2})?$/.test(value.trim())) return NaN;
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

export function PaymentConditions() {
  const { locale, project } = useWorkspace();
  const { owner } = useFinanceAccess();
  const t = paymentConditionText[locale];
  const [kind, setKind] = useState<Kind>("method");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [pages, setPages] = useState<string[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [original, setOriginal] = useState<Draft | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [invalid, setInvalid] = useState<string | null>(null);
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  const base = financePath(project.id, "/payment-conditions");
  const query = new URLSearchParams({
    kind,
    includeArchived: String(includeArchived),
  });
  const cursor = pages.at(-1);
  if (cursor) query.set("after", cursor);
  const path = `${base}?${query}`;
  const list = useResource<{ items: PaymentCondition[]; next: string | null }>(
    path,
  );
  const records = list.path === path ? list.data : null;
  const action = useMutation(list.refresh);

  function open(record?: PaymentCondition) {
    const next = makeDraft(record);
    setDraft(next);
    setOriginal(next);
    setConfirming(null);
    setNotice("");
    setInvalid(null);
    action.clear();
    requestAnimationFrame(() =>
      form.current
        ?.querySelector<HTMLInputElement>("input:not([readonly])")
        ?.focus(),
    );
  }
  function close() {
    setDraft(null);
    setOriginal(null);
    setInvalid(null);
    action.clear();
  }
  async function save() {
    if (!draft || !owner) return false;
    if (!form.current?.reportValidity()) return false;
    const input = {
      kind,
      name: draft.name,
      validFrom: draft.validFrom || null,
      validUntil: draft.validUntil || null,
      ...(kind === "term"
        ? {
            dueDays: Number(draft.installments?.at(-1)?.days ?? draft.dueDays),
            installments:
              draft.installments?.map(({ days, percent }) => ({
                days: days.trim() ? Number(days) : NaN,
                basisPoints: percentToBasisPoints(percent),
              })) ?? null,
            discount: draft.hasDiscount
              ? {
                  days: Number(draft.discountDays),
                  basisPoints: percentToBasisPoints(draft.discountPercent),
                }
              : null,
          }
        : {}),
    };
    const parsed = draft.id
      ? paymentConditionUpdate.safeParse({ ...input, version: draft.version })
      : paymentConditionCreate.safeParse({ ...input, code: draft.code });
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path.join(".") || "name";
      setInvalid(field);
      form.current
        ?.querySelector<HTMLInputElement>(`[name="${field}"]`)
        ?.focus();
      return false;
    }
    setInvalid(null);
    const id = draft.id;
    const saved = await action.run(() =>
      id
        ? patch<PaymentCondition>(`${base}/${id}`, parsed.data)
        : post<PaymentCondition>(base, parsed.data),
    );
    if (!saved) return false;
    if (!id) setPages([]);
    close();
    setNotice(t.saved);
    return true;
  }

  const transition = useRecordTransition({
    dirty: draft !== null && JSON.stringify(draft) !== JSON.stringify(original),
    saving: action.pending,
    save,
    discard: close,
    locale,
  });
  const err = action.error?.replaceAll(" ", "_");
  const errorText =
    err === "PAYMENT_CONDITION_CODE_IN_USE"
      ? t.duplicate
      : err === "VERSION_CONFLICT" || err === "PAYMENT_CONDITION_ARCHIVED"
        ? t.conflict
        : err
          ? t.failed
          : null;

  const field = (label: string, name: string, control: ReactNode) => (
    <label key={name} htmlFor={`${formId}-${name}`}>
      <span>{label}</span>
      {control}
    </label>
  );
  function input(
    label: string,
    key: Exclude<
      keyof Draft,
      "id" | "version" | "hasDiscount" | "installments"
    >,
    props: React.ComponentProps<typeof Input> = {},
    name = key as string,
  ) {
    if (!draft) return null;
    return field(
      label,
      name,
      <Input
        id={`${formId}-${name}`}
        name={name}
        value={draft[key]}
        aria-invalid={invalid === name || undefined}
        onChange={(event) => {
          setInvalid(null);
          setDraft({ ...draft, [key]: event.target.value });
        }}
        {...props}
      />,
    );
  }

  return (
    <section className="panel" aria-labelledby={`${formId}-heading`}>
      <div className="panel-head">
        <h2 id={`${formId}-heading`}>{t.title}</h2>
      </div>
      <div className="settings-form">
        <label>
          <span>{t.kind}</span>
          <select
            className="input"
            value={kind}
            onChange={(event) => {
              const next = event.target.value as Kind;
              transition.run(() => {
                close();
                setKind(next);
                setPages([]);
                setConfirming(null);
                setNotice("");
              });
            }}
          >
            <option value="method">{t.method}</option>
            <option value="term">{t.term}</option>
          </select>
        </label>
        <label className="settings-check">
          <input
            type="checkbox"
            checked={includeArchived}
            onChange={(event) => {
              const next = event.target.checked;
              transition.run(() => {
                close();
                setIncludeArchived(next);
                setPages([]);
                setConfirming(null);
              });
            }}
          />
          {t.archives}
        </label>
        {owner && (
          <Button
            type="button"
            disabled={action.pending}
            onClick={() => transition.run(() => open())}
          >
            {t.add}
          </Button>
        )}
      </div>
      {invalid && <Alert kind="error">{t.invalid}</Alert>}
      {errorText && <Alert kind="error">{errorText}</Alert>}
      {notice && <Alert kind="success">{notice}</Alert>}
      {draft && owner && (
        <form
          ref={form}
          className="settings-form"
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            void save();
          }}
        >
          <fieldset disabled={action.pending}>
            <legend>{draft.id ? `${t.edit} ${draft.code}` : t.add}</legend>
            <div className="finance-inline">
              {input(t.code, "code", {
                required: true,
                readOnly: Boolean(draft.id),
                maxLength: 32,
                pattern: "[A-Za-z0-9][A-Za-z0-9_\\-]{0,31}",
              })}
              {input(t.name, "name", { required: true, maxLength: 160 })}
              {input(t.validFrom, "validFrom", {
                type: "date",
                max: draft.validUntil || undefined,
              })}
              {input(t.validUntil, "validUntil", {
                type: "date",
                min: draft.validFrom || undefined,
              })}
              {kind === "term" &&
                !draft.installments &&
                input(t.dueDays, "dueDays", {
                  type: "number",
                  min: 0,
                  max: 365,
                  required: true,
                })}
            </div>
            {kind === "term" && (
              <>
                <label className="settings-check">
                  <input
                    type="checkbox"
                    checked={draft.installments !== null}
                    onChange={(event) => {
                      setInvalid(null);
                      setDraft(
                        event.currentTarget.checked
                          ? {
                              ...draft,
                              hasDiscount: false,
                              installments: [
                                { days: "0", percent: "50" },
                                {
                                  days:
                                    Number(draft.dueDays) > 0
                                      ? draft.dueDays
                                      : "30",
                                  percent: "50",
                                },
                              ],
                            }
                          : { ...draft, installments: null },
                      );
                    }}
                  />
                  {t.installments}
                </label>
                {draft.installments && (
                  <div className="grid gap-3">
                    {invalid?.startsWith("installments") && (
                      <Alert kind="error">{t.invalidInstallments}</Alert>
                    )}
                    {draft.installments.map((entry, index) => (
                      <div className="grid grid-cols-2 gap-3" key={index}>
                        {(["days", "percent"] as const).map((part) => (
                          <label key={part} className="min-w-0">
                            {index + 1}.{" "}
                            {part === "days"
                              ? t.installmentDays
                              : t.installmentPercent}
                            <Input
                              name={
                                index === 0 && part === "days"
                                  ? "installments"
                                  : `installments-${index}-${part}`
                              }
                              type={part === "days" ? "number" : "text"}
                              inputMode={
                                part === "days" ? "numeric" : "decimal"
                              }
                              min={part === "days" ? 0 : undefined}
                              max={part === "days" ? 365 : undefined}
                              required
                              value={entry[part]}
                              onChange={(event) => {
                                const value = event.currentTarget.value;
                                setInvalid(null);
                                setDraft({
                                  ...draft,
                                  installments: draft.installments!.map(
                                    (row, position) =>
                                      position === index
                                        ? { ...row, [part]: value }
                                        : row,
                                  ),
                                });
                              }}
                            />
                          </label>
                        ))}
                      </div>
                    ))}
                    <div className="flex flex-wrap gap-2">
                      {draft.installments.length < 12 && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() =>
                            setDraft({
                              ...draft,
                              installments: [
                                ...draft.installments!,
                                { days: "", percent: "" },
                              ],
                            })
                          }
                        >
                          {t.addInstallment}
                        </Button>
                      )}
                      {draft.installments.length > 2 && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() =>
                            setDraft({
                              ...draft,
                              installments: draft.installments!.slice(0, -1),
                            })
                          }
                        >
                          {t.removeInstallment}
                        </Button>
                      )}
                    </div>
                  </div>
                )}
                {!draft.installments && (
                  <label className="settings-check">
                    <input
                      type="checkbox"
                      checked={draft.hasDiscount}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          hasDiscount: event.target.checked,
                        })
                      }
                    />
                    {t.discount}
                  </label>
                )}
                {!draft.installments && draft.hasDiscount && (
                  <div className="finance-inline">
                    {input(
                      t.discountDays,
                      "discountDays",
                      {
                        type: "number",
                        min: 0,
                        max: draft.dueDays,
                        required: true,
                      },
                      "discount.days",
                    )}
                    {input(
                      t.percent,
                      "discountPercent",
                      { inputMode: "decimal", required: true, maxLength: 6 },
                      "discount.basisPoints",
                    )}
                  </div>
                )}
              </>
            )}
            <div className="settings-actions">
              <Button type="submit">{t.save}</Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => transition.run(close)}
              >
                {t.dismiss}
              </Button>
            </div>
          </fieldset>
        </form>
      )}
      {list.error && list.errorPath === path && (
        <ResourceError error={list.error} retry={list.refresh} />
      )}
      {list.loading && <Skeleton />}
      {records && !list.loading && (
        <>
          {!records.items.length && <p className="panel-note">{t.empty}</p>}
          <ul className="settings-rows">
            {records.items.map((row) => (
              <li className="settings-row" key={row.id}>
                <div>
                  <strong>{row.name}</strong> · {row.code}{" "}
                  {row.archivedAt && <Badge>{t.archived}</Badge>}
                  <div className="muted">
                    {row.kind === "term" && (
                      <span>
                        {t.dueDays} {row.dueDays}
                        {row.installments &&
                          ` · ${t.installments} (${row.installments.length})`}
                        {row.discount &&
                          ` · ${t.discount} ${new Intl.NumberFormat(locale).format(row.discount.basisPoints / 100)} % · ${t.discountDays} ${row.discount.days}`}
                      </span>
                    )}
                    {row.validFrom && (
                      <span>
                        {" "}
                        · {t.validFrom} {row.validFrom}
                      </span>
                    )}
                    {row.validUntil && (
                      <span>
                        {" "}
                        · {t.validUntil} {row.validUntil}
                      </span>
                    )}
                  </div>
                </div>
                {!row.archivedAt && owner && (
                  <div className="settings-actions">
                    {confirming === row.id ? (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="destructive"
                          disabled={action.pending}
                          onClick={() => {
                            void action
                              .run(() =>
                                post<PaymentCondition>(
                                  `${base}/${row.id}/archive`,
                                  { version: row.version },
                                ),
                              )
                              .then((archived) => {
                                if (!archived) return;
                                setConfirming(null);
                                setNotice(t.archivedNotice);
                              });
                          }}
                        >
                          {t.archiveConfirm}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setConfirming(null)}
                        >
                          {t.dismiss}
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={action.pending}
                          aria-label={`${t.edit} ${row.name}`}
                          onClick={() => transition.run(() => open(row))}
                        >
                          {t.edit}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={action.pending}
                          aria-label={`${t.archive} ${row.name}`}
                          onClick={() =>
                            transition.run(() => {
                              close();
                              setNotice("");
                              setConfirming(row.id);
                            })
                          }
                        >
                          {t.archive}
                        </Button>
                      </>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
          <div className="settings-actions">
            {pages.length > 0 && (
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  transition.run(() => {
                    close();
                    setPages(pages.slice(0, -1));
                  })
                }
              >
                {t.previous}
              </Button>
            )}
            {records.next && (
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  transition.run(() => {
                    close();
                    setPages([...pages, records.next!]);
                  })
                }
              >
                {t.next}
              </Button>
            )}
            {err && !draft && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  action.clear();
                  list.refresh();
                }}
              >
                {t.refresh}
              </Button>
            )}
          </div>
        </>
      )}
      {transition.dialog}
    </section>
  );
}
