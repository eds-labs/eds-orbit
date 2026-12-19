"use client";

import { useState, type ComponentProps, type FormEvent } from "react";
import { Alert, Button, Input, Modal } from "@/components/ui/primitives";
import { patch, post } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type { SupplierGroup } from "../../../../../packages/schemas/src/purchasing";
import { RegisterSupplierDialog as SharedRegisterSupplierDialog } from "@/components/erp/register-supplier-dialog";
import { label, purchasingError } from "./requests";
import styles from "./supplier-workspace.module.css";

export function RegisterSupplierDialog(
  props: Omit<
    ComponentProps<typeof SharedRegisterSupplierDialog>,
    "classes" | "formatError"
  >,
) {
  return (
    <SharedRegisterSupplierDialog
      {...props}
      classes={{
        stack: styles.stack,
        field: styles.field,
        actions: styles.actions,
      }}
      formatError={purchasingError}
    />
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
