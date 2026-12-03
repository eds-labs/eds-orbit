"use client";

import { useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { ApiError, patch, post } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type {
  Supplier,
  SupplierGroup,
} from "../../../../../packages/schemas/src/purchasing";
import { label, purchasingError, useScopedResource } from "./requests";
import styles from "./supplier-workspace.module.css";

type Partner = { id: string; name: string };

export function RegisterSupplierDialog({
  base,
  locale,
  onClose,
  onCreated,
}: {
  base: string;
  locale: Locale;
  onClose: () => void;
  onCreated: (record: Supplier) => void;
}) {
  const L = label(locale);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [partnerId, setPartnerId] = useState("");
  const [mode, setMode] = useState<"existing" | "new">("existing");
  const [partnerName, setPartnerName] = useState("");
  const [nameConflict, setNameConflict] = useState(false);
  const [confirmDistinct, setConfirmDistinct] = useState(false);
  const [ownCustomerNumber, setOwnCustomerNumber] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const partners = useScopedResource<{ items: Partner[] }>(
    mode === "existing"
      ? `${base}/partners?${new URLSearchParams({ q: search })}`
      : null,
  );
  const allowSubmit =
    mode === "existing"
      ? !!partnerId
      : !!partnerName.trim() && (!nameConflict || confirmDistinct);
  const duplicateNames = new Set(
    partners.data?.items
      .filter(
        (partner, index, list) =>
          list.findIndex(({ name }) => name === partner.name) !== index,
      )
      .map(({ name }) => name),
  );

  function chooseMode(next: "existing" | "new") {
    setMode(next);
    setError(null);
    setNameConflict(false);
    setConfirmDistinct(false);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || !allowSubmit) return;
    setPending(true);
    setError(null);
    try {
      onCreated(
        await post<Supplier>(`${base}/suppliers`, {
          ...(mode === "existing"
            ? { partnerId }
            : { partnerName, confirmDistinct }),
          ownCustomerNumber: ownCustomerNumber.trim() || null,
        }),
      );
    } catch (reason) {
      setNameConflict(
        reason instanceof ApiError && reason.code === "PARTNER_NAME_CONFLICT",
      );
      setConfirmDistinct(false);
      setError(purchasingError(reason, locale));
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      title={L("Lieferant registrieren", "Register supplier")}
      onClose={() => {
        if (!pending) onClose();
      }}
    >
      <div className={styles.stack}>
        <div className={styles.actions}>
          <Button
            type="button"
            variant={mode === "existing" ? "outline" : "ghost"}
            disabled={pending}
            aria-pressed={mode === "existing"}
            onClick={() => chooseMode("existing")}
          >
            {L("Bestehenden Partner auswählen", "Select existing partner")}
          </Button>
          <Button
            type="button"
            variant={mode === "new" ? "outline" : "ghost"}
            disabled={pending}
            aria-pressed={mode === "new"}
            onClick={() => chooseMode("new")}
          >
            {L("Neuen Partner anlegen", "Create new partner")}
          </Button>
        </div>
        {mode === "existing" && (
          <form
            className={styles.search}
            onSubmit={(event) => {
              event.preventDefault();
              setPartnerId("");
              setSearch(query.trim());
            }}
          >
            <label className={styles.field}>
              <span className="field-label">
                {L("Geschäftspartner suchen", "Find business partner")}
              </span>
              <Input
                value={query}
                maxLength={120}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <Button type="submit" variant="outline" disabled={pending}>
              {L("Suchen", "Search")}
            </Button>
          </form>
        )}
        {mode === "existing" && partners.loading && (
          <Loading label={L("Lädt …", "Loading…")} />
        )}
        {!partners.loading && partners.error && (
          <Alert kind="error">{purchasingError(partners.error, locale)}</Alert>
        )}
        {!partners.loading && partners.data?.items.length === 0 && (
          <Alert>
            {L(
              "Keine passenden Geschäftspartner gefunden.",
              "No matching business partners found.",
            )}
          </Alert>
        )}
        <form className={styles.stack} onSubmit={submit}>
          {mode === "existing" ? (
            <label className={styles.field}>
              <span className="field-label">
                {L("Geschäftspartner", "Business partner")}
              </span>
              <select
                className="input"
                disabled={partners.loading || pending}
                required
                value={partnerId}
                onChange={(event) => setPartnerId(event.target.value)}
              >
                <option value="">
                  {L("Partner auswählen", "Select partner")}
                </option>
                {partners.data?.items.map((partner) => (
                  <option key={partner.id} value={partner.id}>
                    {duplicateNames.has(partner.name)
                      ? `${partner.name} · ${partner.id.slice(-8)}`
                      : partner.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label className={styles.field}>
              <span className="field-label">
                {L("Name des Geschäftspartners", "Business partner name")}
              </span>
              <Input
                required
                value={partnerName}
                maxLength={160}
                onChange={(event) => {
                  setPartnerName(event.target.value);
                  setNameConflict(false);
                  setConfirmDistinct(false);
                  setError(null);
                }}
              />
            </label>
          )}
          {mode === "new" && nameConflict && (
            <label>
              <input
                type="checkbox"
                checked={confirmDistinct}
                onChange={(event) => setConfirmDistinct(event.target.checked)}
              />{" "}
              {L(
                "Dies ist ein anderer Geschäftspartner.",
                "This is a different business partner.",
              )}
            </label>
          )}
          <label className={styles.field}>
            <span className="field-label">
              {L(
                "Eigene Kundennummer beim Lieferanten",
                "Your customer number with the supplier",
              )}
            </span>
            <Input
              value={ownCustomerNumber}
              maxLength={80}
              onChange={(event) => setOwnCustomerNumber(event.target.value)}
            />
          </label>
          {error && <Alert kind="error">{error}</Alert>}
          <div className={styles.actions}>
            <Button type="submit" disabled={pending || !allowSubmit}>
              {L("Registrieren", "Register")}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={onClose}
            >
              {L("Abbrechen", "Cancel")}
            </Button>
          </div>
        </form>
      </div>
    </Modal>
  );
}

export function SupplierGroupDialog({
  base,
  locale,
  group,
  onClose,
  onSaved,
}: {
  base: string;
  locale: Locale;
  group: SupplierGroup | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const L = label(locale);
  const [code, setCode] = useState(group?.code ?? "");
  const [name, setName] = useState(group?.name ?? "");
  const [active, setActive] = useState(group?.active ?? true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = group
    ? name.trim() !== group.name || active !== group.active
    : !!code.trim() && !!name.trim();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || !dirty) return;
    setPending(true);
    setError(null);
    try {
      const path = `${base}/supplier-groups`;
      if (group)
        await patch(`${path}/${group.id}`, {
          version: group.version,
          name,
          active,
        });
      else await post(path, { code, name });
      onSaved();
    } catch (reason) {
      setError(purchasingError(reason, locale));
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      title={
        group
          ? L("Gruppe bearbeiten", "Edit group")
          : L("Lieferantengruppe anlegen", "Create supplier group")
      }
      onClose={() => {
        if (!pending) onClose();
      }}
    >
      <form className={styles.stack} onSubmit={submit}>
        <label className={styles.field}>
          <span className="field-label">{L("Gruppencode", "Group code")}</span>
          <Input
            required
            readOnly={!!group}
            value={code}
            maxLength={32}
            pattern="[A-Za-z0-9][A-Za-z0-9_\\-]{0,31}"
            onChange={(event) => setCode(event.target.value)}
          />
        </label>
        <label className={styles.field}>
          <span className="field-label">{L("Name", "Name")}</span>
          <Input
            required
            value={name}
            maxLength={160}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        {group && (
          <label>
            <input
              type="checkbox"
              checked={active}
              onChange={(event) => setActive(event.target.checked)}
            />{" "}
            {L("Aktiv", "Active")}
          </label>
        )}
        {error && <Alert kind="error">{error}</Alert>}
        <div className={styles.actions}>
          <Button type="submit" disabled={pending || !dirty}>
            {L("Speichern", "Save")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={onClose}
          >
            {L("Abbrechen", "Cancel")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
