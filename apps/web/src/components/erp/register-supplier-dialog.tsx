"use client";

import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  Alert,
  Button,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { ApiError, post, useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type { Supplier } from "../../../../../packages/schemas/src/purchasing";
import type { PartnerProfileChoice } from "../../../../../packages/schemas/src/partner-profile-picker";

type SupplierRegistrationProps = {
  base: string;
  locale: Locale;
  initialPartnerId?: string;
  onClose: () => void;
  onCreated: (record: Supplier) => void;
  onOpen: (id: string, name: string) => void;
  selecting?: boolean;
  classes?: { stack: string; field: string; actions: string };
  formatError: (reason: unknown, locale: Locale) => string;
  onDraftStateChange?: (state: { dirty: boolean; saving: boolean }) => void;
};

export function RegisterSupplierDialog(props: SupplierRegistrationProps) {
  const { locale, selecting } = props;
  const [saving, setSaving] = useState(false);
  return (
    <Modal
      closeLabel={locale === "de" ? "Dialog schließen" : "Close dialog"}
      title={
        selecting
          ? locale === "de"
            ? "Lieferant hinzufügen"
            : "Add supplier"
          : locale === "de"
            ? "Lieferant anlegen"
            : "Create supplier"
      }
      onClose={() => {
        if (!saving) props.onClose();
      }}
    >
      <SupplierSelectionForm
        {...props}
        onDraftStateChange={(state) => {
          setSaving(state.saving);
          props.onDraftStateChange?.(state);
        }}
      />
    </Modal>
  );
}

export function SupplierSelectionForm({
  base,
  locale,
  initialPartnerId,
  onClose,
  onCreated,
  onOpen,
  selecting = false,
  classes = {
    stack: "work-stack",
    field: "grid gap-1",
    actions: "work-actions",
  },
  formatError,
  onDraftStateChange,
}: SupplierRegistrationProps) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const [partnerName, setPartnerName] = useState("");
  const [search, setSearch] = useState("");
  const [partnerKind, setPartnerKind] = useState<"business" | "person">(
    "business",
  );
  const [chosenId, setChosenId] = useState(initialPartnerId ?? "");
  const [nameConflict, setNameConflict] = useState(false);
  const [confirmDistinct, setConfirmDistinct] = useState(false);
  const [ownCustomerNumber, setOwnCustomerNumber] = useState("");
  const posting = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = partnerName.trim();
  const linked = Boolean(initialPartnerId) && !name;
  const dirty = Boolean(
    partnerName || ownCustomerNumber || chosenId !== (initialPartnerId ?? ""),
  );

  const reportDraft = useEffectEvent(
    (state: { dirty: boolean; saving: boolean }) => onDraftStateChange?.(state),
  );
  useEffect(() => {
    reportDraft({ dirty, saving: pending });
  }, [dirty, pending]);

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
  const path = query ? base + "/partner-choices?" + query : null;
  const partners = useResource<{ items: PartnerProfileChoice[] }>(path);
  const partnerData = path && partners.path === path ? partners.data : null;
  const partnerError =
    path && partners.errorPath === path ? partners.error : null;
  const items = partnerData?.items ?? [];
  const chosen = items.find((item) => item.id === chosenId);
  const conflict = nameConflict || items.some((item) => item.exactMatch);
  const checking =
    Boolean(name && name !== search) ||
    Boolean(query && !partnerData && !partnerError);
  const suggestedPath =
    selecting && !name ? base + "/suppliers?state=active&pageSize=8" : null;
  const suggestions = useResource<{ items: Supplier[] }>(suggestedPath);
  const suggestedSuppliers =
    suggestedPath && suggestions.path === suggestedPath
      ? (suggestions.data?.items.filter(({ blocked }) => !blocked) ?? [])
      : [];
  const allowSubmit = chosen
    ? !chosen.profile && !chosen.blocked
    : Boolean(
        name &&
        !checking &&
        !partnerError &&
        (!conflict || (!selecting && confirmDistinct)),
      );

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (posting.current || !allowSubmit) return;
    posting.current = true;
    setPending(true);
    setError(null);
    try {
      onCreated(
        await post<Supplier>(base + "/suppliers", {
          ...(chosen
            ? { partnerId: chosen.id }
            : {
                partnerName: name,
                partnerKind,
                confirmDistinct: !selecting && confirmDistinct,
              }),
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
      setError(formatError(reason, locale));
    } finally {
      posting.current = false;
      setPending(false);
    }
  }

  return (
    <form className={classes.stack} onSubmit={submit}>
      <label className={classes.field}>
        <span className="field-label">{L("Name", "Name")}</span>
        <Input
          value={partnerName}
          placeholder={
            selecting
              ? L(
                  "Lieferant suchen oder neuen Namen eingeben",
                  "Search suppliers or enter a new name",
                )
              : undefined
          }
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
      {suggestedSuppliers.length > 0 && (
        <fieldset className={classes.stack}>
          <legend>{L("Vorhandene Lieferanten", "Existing suppliers")}</legend>
          {suggestedSuppliers.map((supplier) => (
            <div key={supplier.id} className={classes.actions}>
              <span>
                {supplier.name} ·{" "}
                {supplier.formattedNumber ??
                  supplier.legacyNumber ??
                  supplier.number}
              </span>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpen(supplier.id, supplier.name)}
              >
                {L("Lieferant auswählen", "Select supplier")}
              </Button>
            </div>
          ))}
        </fieldset>
      )}
      {checking && (
        <Loading
          label={L(
            "Suche nach Geschäftspartnern …",
            "Looking for business partners…",
          )}
        />
      )}
      {!checking && partnerError && (
        <Alert kind="error">
          {formatError(partnerError, locale)}
          <Button type="button" variant="outline" onClick={partners.refresh}>
            {L("Erneut versuchen", "Try again")}
          </Button>
        </Alert>
      )}
      {!checking && partnerData && !items.length && (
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
        <fieldset className={classes.stack}>
          <legend>
            {L("Vorhandene Geschäftspartner", "Existing business partners")}
          </legend>
          {items.map((partner) => (
            <div key={partner.id} className={classes.actions}>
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
                    L("Geschäftspartner gesperrt", "Business partner blocked")}
              </span>
              {partner.profile ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => onOpen(partner.profile!.id, partner.name)}
                  disabled={
                    pending ||
                    (selecting && (!partner.profile.active || partner.blocked))
                  }
                >
                  {selecting
                    ? L("Lieferant auswählen", "Select supplier")
                    : L("Lieferant öffnen", "Open supplier")}
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  aria-pressed={chosenId === partner.id}
                  onClick={() => setChosenId(partner.id)}
                  disabled={pending || partner.blocked}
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
      {!chosen && name && (!selecting || !conflict) && (
        <label className={classes.field}>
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
      {!chosen && conflict && !checking && selecting && (
        <p role="status">
          {L(
            "Wähle den vorhandenen Lieferanten oder übernimm den passenden Geschäftspartner.",
            "Select the existing supplier or use the matching business partner.",
          )}
        </p>
      )}
      {!chosen && conflict && !checking && !selecting && (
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
        <label className={classes.field}>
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
      <div className={classes.actions}>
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
  );
}
