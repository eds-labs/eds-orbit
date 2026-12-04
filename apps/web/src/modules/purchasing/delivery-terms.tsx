"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import {
  Alert,
  Button,
  Input,
  Modal,
  Textarea,
} from "@/components/ui/primitives";
import { patch, post, put } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type {
  DeliveryTerm,
  DeliveryTermPage,
  DeliveryTermSnapshot,
  SupplierDeliveryTermView,
} from "../../../../../packages/schemas/src/purchasing-delivery-terms";
import { label, purchasingError, useScopedResource } from "./requests";
import styles from "./supplier-workspace.module.css";

const inherited = "supplier-default";

export function DeliveryTermFields({
  term,
  locale,
}: {
  term: DeliveryTermSnapshot;
  locale: Locale;
}) {
  const L = label(locale);
  return (
    <div>
      <dt>{L("Lieferbedingungen", "Delivery terms")}</dt>
      <dd>
        <strong>
          {term.name} ({term.code})
        </strong>
        <div className="whitespace-pre-wrap break-words">{term.terms}</div>
      </dd>
    </div>
  );
}

export function useSupplierDeliveryTerm(path: string | null) {
  return useScopedResource<SupplierDeliveryTermView>(path);
}

function DeliveryTermPicker({
  path,
  state = "active",
  selected,
  value,
  leading,
  title,
  locale,
  changed,
}: {
  path: string;
  state?: "active" | "all";
  selected?: DeliveryTerm | null;
  value: string;
  leading: ReactNode;
  title: string;
  locale: Locale;
  changed: (value: string, term?: DeliveryTerm) => void;
}) {
  const L = label(locale);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const resource = useScopedResource<DeliveryTermPage>(
    `${path}?${new URLSearchParams({ q: query.trim(), page: String(page), state })}`,
  );
  const items =
    resource.error || resource.loading ? [] : (resource.data?.items ?? []);
  const visible =
    selected && !items.some((term) => term.id === selected.id)
      ? [selected, ...items]
      : items;

  return (
    <div className={styles.stack}>
      <label className={styles.field}>
        {L("Lieferbedingungen suchen", "Find delivery terms")}
        <Input
          type="search"
          value={query}
          maxLength={160}
          onChange={(event) => {
            setQuery(event.target.value);
            setPage(1);
          }}
        />
      </label>
      <label className={styles.field}>
        {title}
        <select
          className="input"
          value={value}
          onChange={(event) => {
            const id = event.target.value;
            changed(
              id,
              visible.find((term) => term.id === id),
            );
          }}
        >
          {leading}
          {visible.map((term) => (
            <option key={term.id} value={term.id}>
              {term.code} · {term.name}
              {term.active ? "" : L(" (archiviert)", " (archived)")}
            </option>
          ))}
        </select>
      </label>
      {(page > 1 || resource.data?.hasMore) && (
        <div className={styles.actions}>
          <Button
            type="button"
            variant="outline"
            disabled={page === 1 || resource.loading}
            onClick={() => setPage(page - 1)}
          >
            {L("Zurück", "Previous")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!resource.data?.hasMore || resource.loading}
            onClick={() => setPage(page + 1)}
          >
            {L("Weiter", "Next")}
          </Button>
        </div>
      )}
      {resource.error && (
        <Alert kind="error">
          {purchasingError(resource.error, locale)}{" "}
          <Button type="button" variant="outline" onClick={resource.refresh}>
            {L("Erneut laden", "Reload")}
          </Button>
        </Alert>
      )}
    </div>
  );
}

export function DraftDeliveryTermChoice({
  path,
  resource,
  selection,
  locale,
  change,
}: {
  path: string;
  resource: ReturnType<typeof useSupplierDeliveryTerm>;
  selection: DeliveryTerm | null | undefined;
  locale: Locale;
  change: (term: DeliveryTerm | null | undefined) => void;
}) {
  const L = label(locale);
  const defaultTerm = resource.data?.defaultTerm;
  const term = selection === undefined ? defaultTerm : selection;
  return (
    <div className={styles.stack}>
      <DeliveryTermPicker
        path={path}
        locale={locale}
        selected={selection}
        title={L(
          "Lieferbedingungen für den Entwurf",
          "Delivery terms for the draft",
        )}
        value={selection === undefined ? inherited : (selection?.id ?? "")}
        leading={
          <>
            <option value={inherited}>
              {L("Lieferantenstandard", "Supplier default")}
              {defaultTerm ? ` · ${defaultTerm.name}` : ""}
            </option>
            <option value="">
              {L("Ohne Lieferbedingungen", "No delivery terms")}
            </option>
          </>
        }
        changed={(value, item) => {
          if (value === inherited) change(undefined);
          else if (value === "") change(null);
          else if (item) change(item);
        }}
      />
      {term && (
        <dl className={styles.priceRevisionDetails}>
          <DeliveryTermFields locale={locale} term={term} />
        </dl>
      )}
      {term && !term.active && (
        <Alert kind="error">
          {L(
            "Die Lieferbedingungen sind archiviert. Wähle eine andere Option.",
            "These delivery terms are archived. Choose another option.",
          )}
        </Alert>
      )}
      {resource.error && selection === undefined && (
        <Alert kind="error">
          {purchasingError(resource.error, locale)}{" "}
          <Button type="button" variant="outline" onClick={resource.refresh}>
            {L("Standard erneut laden", "Reload default")}
          </Button>
        </Alert>
      )}
    </div>
  );
}

export function SupplierDeliveryTerms({
  base,
  supplierId,
  active,
  visible,
  locale,
  onSaved,
}: {
  base: string;
  supplierId: string;
  active: boolean;
  visible: boolean;
  locale: Locale;
  onSaved: () => void;
}) {
  const L = label(locale);
  const path = `${base}/suppliers/${supplierId}/delivery-term`;
  const catalog = `${base}/delivery-terms`;
  const resource = useSupplierDeliveryTerm(visible ? path : null);
  const [managing, setManaging] = useState(false);
  const [edit, setEdit] = useState<DeliveryTerm | null | undefined>(undefined);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [pickerVersion, setPickerVersion] = useState(0);
  const current = resource.data?.defaultTerm;
  const selected = edit === undefined ? current : edit;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (pending || resource.loading || !resource.data || edit === undefined)
      return;
    setError(null);
    setPending(true);
    try {
      await put(path, {
        supplierVersion: resource.data.supplierVersion,
        termId: edit?.id ?? null,
      });
      setEdit(undefined);
      resource.refresh();
      onSaved();
    } catch (reason) {
      setError(reason);
      resource.refresh();
    } finally {
      setPending(false);
    }
  }

  return (
    <section className={styles.stack}>
      <h4>{L("Lieferbedingungen", "Delivery terms")}</h4>
      {current && (
        <p>
          {L("Standard", "Default")}: {current.name}
          {current.active ? "" : L(" (archiviert)", " (archived)")}
        </p>
      )}
      {(resource.error || error) != null && (
        <Alert kind="error">
          {purchasingError(resource.error ?? error, locale)}
        </Alert>
      )}
      {resource.data && (
        <form className={styles.stack} onSubmit={save}>
          <fieldset
            className={styles.stack}
            disabled={pending || resource.loading}
          >
            <DeliveryTermPicker
              key={pickerVersion}
              path={catalog}
              selected={selected}
              value={selected?.id ?? ""}
              leading={
                <option value="">
                  {L("Kein Lieferantenstandard", "No supplier default")}
                </option>
              }
              title={L("Standard-Lieferbedingungen", "Default delivery terms")}
              locale={locale}
              changed={(value, term) => {
                if (value === "") setEdit(null);
                else if (term) setEdit(term);
              }}
            />
            <Button
              type="submit"
              disabled={
                edit === undefined ||
                edit?.id === current?.id ||
                (edit != null && (!active || !edit.active))
              }
            >
              {L("Standard speichern", "Save delivery default")}
            </Button>
          </fieldset>
        </form>
      )}
      <div>
        <Button
          type="button"
          variant="outline"
          onClick={() => setManaging(true)}
        >
          {L("Lieferbedingungen verwalten", "Manage delivery terms")}
        </Button>
      </div>
      {managing && (
        <DeliveryTermCatalog
          path={catalog}
          locale={locale}
          close={() => setManaging(false)}
          saved={() => {
            setPickerVersion((value) => value + 1);
            resource.refresh();
          }}
        />
      )}
    </section>
  );
}

function DeliveryTermCatalog({
  path,
  locale,
  close,
  saved,
}: {
  path: string;
  locale: Locale;
  close: () => void;
  saved: () => void;
}) {
  const L = label(locale);
  const [selected, setSelected] = useState<DeliveryTerm | null>(null);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [terms, setTerms] = useState("");
  const [active, setActive] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [refresh, setRefresh] = useState(0);
  function open(term: DeliveryTerm | null) {
    setSelected(term);
    setCode(term?.code ?? "");
    setName(term?.name ?? "");
    setTerms(term?.terms ?? "");
    setActive(term?.active ?? true);
    setError(null);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const row = selected
        ? await patch<DeliveryTerm>(`${path}/${selected.id}`, {
            name,
            terms,
            active,
            version: selected.version,
          })
        : await post<DeliveryTerm>(path, { code, name, terms });
      open(row);
      setRefresh((value) => value + 1);
      saved();
    } catch (reason) {
      setError(reason);
      setRefresh((value) => value + 1);
    } finally {
      setPending(false);
    }
  }
  return (
    <Modal
      title={L("Lieferbedingungen verwalten", "Manage delivery terms")}
      onClose={() => {
        if (!pending) close();
      }}
    >
      <form className={styles.stack} onSubmit={submit}>
        <fieldset className={styles.stack} disabled={pending}>
          <DeliveryTermPicker
            key={refresh}
            path={path}
            state="all"
            selected={selected}
            value={selected?.id ?? ""}
            leading={
              <option value="">
                {L("Neue Lieferbedingungen", "New delivery terms")}
              </option>
            }
            title={L("Vorlage bearbeiten", "Edit delivery terms")}
            locale={locale}
            changed={(value, term) => {
              if (value === "") open(null);
              else if (term) open(term);
            }}
          />
          <label className={styles.field}>
            {L("Code", "Code")}
            <Input
              required
              maxLength={32}
              pattern={"[A-Za-z0-9][A-Za-z0-9_\\-]{0,31}"}
              value={code}
              readOnly={selected !== null}
              onChange={(event) => setCode(event.target.value)}
            />
          </label>
          <label className={styles.field}>
            {L("Bezeichnung", "Name")}
            <Input
              required
              maxLength={160}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className={styles.field}>
            {L("Vereinbarter Text", "Agreed terms")}
            <Textarea
              required
              rows={4}
              maxLength={2000}
              value={terms}
              onChange={(event) => setTerms(event.target.value)}
            />
          </label>
          {selected && (
            <label>
              <input
                type="checkbox"
                checked={active}
                onChange={(event) => setActive(event.target.checked)}
              />{" "}
              {L("Aktiv", "Active")}
            </label>
          )}
          {error != null && (
            <Alert kind="error">{purchasingError(error, locale)}</Alert>
          )}
          <div className={styles.actions}>
            <Button type="submit">
              {L("Vorlage speichern", "Save delivery terms")}
            </Button>
            <Button type="button" variant="outline" onClick={close}>
              {L("Schließen", "Close")}
            </Button>
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}
