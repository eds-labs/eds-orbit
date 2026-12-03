"use client";

import { useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Badge,
  Button,
  Input,
  Loading,
  Modal,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { put } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  supplierDropshippingUpdate,
  type SupplierDropshippingView,
} from "../../../../../packages/schemas/src/purchasing-dropshipping";
import type { SupplierDropshippingFeeView } from "../../../../../packages/schemas/src/purchasing-dropshipping-fee";
import { label, purchasingError, useScopedResource } from "./requests";
import {
  formatSupplierDropshippingFee,
  SupplierDropshippingFeeDialog,
} from "./supplier-dropshipping-fee";
import styles from "./supplier-workspace.module.css";

export function SupplierDropshipping({
  base,
  supplierId,
  active,
  canManage,
  visible,
  onSaved,
}: {
  base: string;
  supplierId: string;
  active: boolean;
  canManage: boolean;
  visible: boolean;
  onSaved: () => void;
}) {
  const { locale } = useWorkspace();
  const L = label(locale);
  const path = `${base}/suppliers/${supplierId}/dropshipping`;
  const policy = useScopedResource<SupplierDropshippingView>(
    visible ? path : null,
  );
  const feePath = `${path}-fee`;
  const fee = useScopedResource<SupplierDropshippingFeeView>(
    visible && canManage ? feePath : null,
  );
  const [editor, setEditor] = useState<SupplierDropshippingView | null>(null);
  const [feeEditor, setFeeEditor] =
    useState<SupplierDropshippingFeeView | null>(null);

  function refreshSupplier() {
    policy.refresh();
    if (canManage) fee.refresh();
    onSaved();
  }

  return (
    <div className={styles.stack}>
      {policy.error && (
        <Alert kind="error">{purchasingError(policy.error, locale)}</Alert>
      )}
      {policy.loading && (
        <Loading
          label={L(
            "Dropshipping-Freigabe wird geladen …",
            "Loading dropshipping approval…",
          )}
        />
      )}
      {policy.data && (
        <>
          <div className={styles.actions}>
            <Badge tone={policy.data.enabled && active ? "success" : "neutral"}>
              {policy.data.enabled && active
                ? L("Freigegeben", "Approved")
                : L("Gesperrt", "Unavailable")}
            </Badge>
            {canManage && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditor(policy.data)}
              >
                {L("Freigabe bearbeiten", "Edit approval")}
              </Button>
            )}
          </div>
          <div className={styles.field}>
            <span className="field-label">
              {L("Zugelassene Zielländer", "Approved destination countries")}
            </span>
            <span>
              {policy.data.countries.length
                ? policy.data.countries.join(", ")
                : L("Keine Länder eingetragen", "No countries listed")}
            </span>
          </div>
        </>
      )}
      {canManage && (
        <section className={styles.stack}>
          <h3>{L("Dropshipping-Gebühr", "Dropshipping fee")}</h3>
          {fee.error && (
            <Alert kind="error">{purchasingError(fee.error, locale)}</Alert>
          )}
          {fee.loading && (
            <Loading label={L("Gebühr wird geladen …", "Loading fee…")} />
          )}
          {fee.data && (
            <div className={styles.actions}>
              <span aria-live="polite">
                {fee.data.fee
                  ? formatSupplierDropshippingFee(fee.data.fee, locale)
                  : L("Keine Gebühr hinterlegt", "No fee configured")}
              </span>
              {(active || fee.data.fee) && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={fee.loading}
                  onClick={() => setFeeEditor(fee.data)}
                >
                  {L("Gebühr bearbeiten", "Edit fee")}
                </Button>
              )}
            </div>
          )}
        </section>
      )}
      {canManage && feeEditor && (
        <SupplierDropshippingFeeDialog
          path={feePath}
          policy={feeEditor}
          active={active}
          locale={locale}
          close={() => setFeeEditor(null)}
          saved={() => {
            setFeeEditor(null);
            refreshSupplier();
          }}
        />
      )}
      {canManage && editor && (
        <ApprovalDialog
          path={path}
          policy={editor}
          active={active}
          locale={locale}
          close={() => setEditor(null)}
          saved={() => {
            setEditor(null);
            refreshSupplier();
          }}
        />
      )}
    </div>
  );
}

function ApprovalDialog({
  path,
  policy,
  active,
  locale,
  close,
  saved,
}: {
  path: string;
  policy: SupplierDropshippingView;
  active: boolean;
  locale: Locale;
  close: () => void;
  saved: () => void;
}) {
  const L = label(locale);
  const [enabled, setEnabled] = useState(policy.enabled);
  const [destinations, setDestinations] = useState(policy.countries.join(", "));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current) return;
    const countries = destinations
      .trim()
      .split(/[\s,;]+/)
      .filter(Boolean);
    const parsed = supplierDropshippingUpdate.safeParse({
      enabled,
      countries,
      version: policy.version,
    });
    if (!parsed.success) {
      setError(
        L(
          "Gib gültige ISO-Ländercodes ohne Duplikate ein. Für die Freigabe ist mindestens ein Zielland erforderlich.",
          "Enter valid ISO country codes with no duplicates. Approval requires at least one destination.",
        ),
      );
      return;
    }
    saving.current = true;
    setPending(true);
    setError(null);
    try {
      await put(path, parsed.data);
      saved();
    } catch (reason) {
      setError(purchasingError(reason, locale));
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  return (
    <Modal
      title={L("Dropshipping-Freigabe", "Dropshipping approval")}
      onClose={() => {
        if (!pending) close();
      }}
    >
      <form className={styles.stack} onSubmit={submit}>
        <label>
          <input
            type="checkbox"
            checked={enabled}
            disabled={pending || (!active && !enabled)}
            onChange={(event) => setEnabled(event.target.checked)}
          />{" "}
          {L(
            "Dropshipping für diesen Lieferanten freigeben",
            "Approve dropshipping for this supplier",
          )}
        </label>
        <label className={styles.field}>
          <span className="field-label">
            {L(
              "Zugelassene Zielländer (ISO-Codes)",
              "Approved destination countries (ISO codes)",
            )}
          </span>
          <Input
            value={destinations}
            maxLength={1494}
            placeholder="DE, AT"
            autoCapitalize="characters"
            disabled={pending}
            onChange={(event) => setDestinations(event.target.value)}
          />
        </label>
        {error && <Alert kind="error">{error}</Alert>}
        <div className={styles.actions}>
          <Button type="submit" disabled={pending || (!active && enabled)}>
            {L("Speichern", "Save")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={close}
          >
            {L("Abbrechen", "Cancel")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
