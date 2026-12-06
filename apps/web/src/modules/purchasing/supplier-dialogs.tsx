"use client";

import { useEffect, useState, type FormEvent } from "react";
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
import type { PartnerProfileChoice } from "../../../../../packages/schemas/src/partner-profile-picker";
import { label, purchasingError, useScopedResource } from "./requests";
import styles from "./supplier-workspace.module.css";

export function RegisterSupplierDialog({
  base,
  locale,
  initialPartnerId,
  onClose,
  onCreated,
  onOpen,
}: {
  base: string;
  locale: Locale;
  initialPartnerId?: string;
  onClose: () => void;
  onCreated: (record: Supplier) => void;
  onOpen: (id: string) => void;
}) {
  const L = label(locale);
  const [partnerName, setPartnerName] = useState("");
  const [search, setSearch] = useState("");
  const [partnerKind, setPartnerKind] = useState<"business" | "person">(
    "business",
  );
  const [chosenId, setChosenId] = useState(initialPartnerId ?? "");
  const [nameConflict, setNameConflict] = useState(false);
  const [confirmDistinct, setConfirmDistinct] = useState(false);
  const [ownCustomerNumber, setOwnCustomerNumber] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = partnerName.trim();
  const linked = Boolean(initialPartnerId) && !name;

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(name), 220);
    return () => window.clearTimeout(timer);
  }, [name]);

  const query =
    linked && initialPartnerId
      ? new URLSearchParams({ partnerId: initialPartnerId })
      : name && name === search
        ? new URLSearchParams({ q: search })
        : null;
  const partners = useScopedResource<{ items: PartnerProfileChoice[] }>(
    query ? base + "/partner-choices?" + query : null,
  );
  const items = partners.data?.items ?? [];
  const chosen = items.find((item) => item.id === chosenId);
  const conflict = nameConflict || items.some((item) => item.exactMatch);
  const checking =
    Boolean(name && name !== search) ||
    Boolean(query && !partners.data && !partners.error);
  const allowSubmit = chosen
    ? !chosen.profile
    : Boolean(
        name && !checking && !partners.error && (!conflict || confirmDistinct),
      );

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || !allowSubmit) return;
    setPending(true);
    setError(null);
    try {
      onCreated(
        await post<Supplier>(base + "/suppliers", {
          ...(chosen
            ? { partnerId: chosen.id }
            : { partnerName: name, partnerKind, confirmDistinct }),
          ownCustomerNumber: ownCustomerNumber.trim() || null,
        }),
      );
    } catch (reason) {
      const code = reason instanceof ApiError ? reason.code : "";
      setNameConflict(code === "PARTNER_NAME_CONFLICT");
      setConfirmDistinct(false);
      if (
        code === "PARTNER_NAME_CONFLICT" ||
        code === "SUPPLIER_ALREADY_REGISTERED"
      )
        partners.refresh();
      setError(purchasingError(reason, locale));
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      title={L("Lieferant anlegen", "Create supplier")}
      onClose={() => {
        if (!pending) onClose();
      }}
    >
      <form className={styles.stack} onSubmit={submit}>
        <label className={styles.field}>
          <span className="field-label">{L("Name", "Name")}</span>
          <Input
            value={partnerName}
            maxLength={160}
            disabled={pending}
            onChange={(event) => {
              setPartnerName(event.target.value);
              setChosenId("");
              setNameConflict(false);
              setConfirmDistinct(false);
              setError(null);
            }}
          />
        </label>
        {checking && (
          <Loading
            label={L(
              "Suche nach Geschäftspartnern …",
              "Looking for business partners…",
            )}
          />
        )}
        {!checking && partners.error && (
          <Alert kind="error">
            {purchasingError(partners.error, locale)}
            <Button type="button" variant="outline" onClick={partners.refresh}>
              {L("Erneut versuchen", "Try again")}
            </Button>
          </Alert>
        )}
        {!checking && partners.data && !items.length && (
          <p role="status">
            {linked
              ? L(
                  "Der Geschäftspartner ist nicht verfügbar.",
                  "The business partner is unavailable.",
                )
              : L(
                  "Keine passenden Geschäftspartner gefunden.",
                  "No matching business partners found.",
                )}
          </p>
        )}
        {!checking && items.length > 0 && (
          <fieldset className={styles.stack}>
            <legend>
              {L("Vorhandene Geschäftspartner", "Existing business partners")}
            </legend>
            {items.map((partner) => (
              <div key={partner.id} className={styles.actions}>
                <span>
                  <strong>{partner.name}</strong>
                  {partner.kind === "business" &&
                    " · " + L("Unternehmen", "Business")}
                  {partner.kind === "person" && " · " + L("Person", "Person")}
                  {items.some(
                    (item) =>
                      item.id !== partner.id && item.name === partner.name,
                  ) && " · " + partner.id.slice(-8)}
                  {partner.profile &&
                    " · " +
                      (partner.profile.formattedNumber ??
                        partner.profile.legacyNumber ??
                        partner.profile.number)}
                  {partner.profile &&
                    !partner.profile.active &&
                    " · " + L("Lieferant archiviert", "Supplier archived")}
                  {partner.blocked &&
                    " · " +
                      L(
                        "Geschäftspartner gesperrt",
                        "Business partner blocked",
                      )}
                </span>
                {partner.profile ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => onOpen(partner.profile!.id)}
                    disabled={pending}
                  >
                    {L("Lieferant öffnen", "Open supplier")}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    aria-pressed={chosenId === partner.id}
                    onClick={() => setChosenId(partner.id)}
                    disabled={pending}
                  >
                    {chosenId === partner.id
                      ? L("Ausgewählt", "Selected")
                      : L("Als Lieferant übernehmen", "Use as supplier")}
                  </Button>
                )}
              </div>
            ))}
            {chosen && !linked && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => setChosenId("")}
                disabled={pending}
              >
                {L("Auswahl aufheben", "Clear selection")}
              </Button>
            )}
          </fieldset>
        )}
        {!chosen && name && (
          <label className={styles.field}>
            <span className="field-label">{L("Typ", "Type")}</span>
            <select
              className="input"
              value={partnerKind}
              disabled={pending}
              onChange={(event) =>
                setPartnerKind(
                  event.target.value === "person" ? "person" : "business",
                )
              }
            >
              <option value="business">{L("Unternehmen", "Business")}</option>
              <option value="person">{L("Person", "Person")}</option>
            </select>
          </label>
        )}
        {!chosen && conflict && !checking && (
          <label>
            <input
              type="checkbox"
              checked={confirmDistinct}
              disabled={pending}
              onChange={(event) => setConfirmDistinct(event.target.checked)}
            />{" "}
            {L(
              "Das ist ein anderer Geschäftspartner mit ähnlichem Namen.",
              "This is a different business partner with a similar name.",
            )}
          </label>
        )}
        {!chosen?.profile && (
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
              disabled={pending}
              onChange={(event) => setOwnCustomerNumber(event.target.value)}
            />
          </label>
        )}
        {error && <Alert kind="error">{error}</Alert>}
        <div className={styles.actions}>
          <Button type="submit" disabled={pending || !allowSubmit}>
            {L("Lieferant anlegen", "Create supplier")}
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
