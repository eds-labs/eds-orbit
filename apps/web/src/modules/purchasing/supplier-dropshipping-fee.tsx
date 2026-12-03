"use client";

import { useRef, useState, type FormEvent } from "react";
import { Alert, Button, Input, Modal } from "@/components/ui/primitives";
import { put } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  supplierDropshippingFeeUpdate,
  type DropshippingFee,
  type SupplierDropshippingFeeView,
} from "../../../../../packages/schemas/src/purchasing-dropshipping-fee";
import { label, purchasingError } from "./requests";
import styles from "./supplier-workspace.module.css";

const formatNet = (net: string, locale: Locale) =>
  locale === "de" ? net.replace(".", ",") : net;

export function formatSupplierDropshippingFee(
  fee: DropshippingFee,
  locale: Locale,
) {
  return `${formatNet(fee.net, locale)} ${fee.currency}`;
}

export function SupplierDropshippingFeeDialog({
  path,
  policy,
  active,
  locale,
  close,
  saved,
}: {
  path: string;
  policy: SupplierDropshippingFeeView;
  active: boolean;
  locale: Locale;
  close: () => void;
  saved: () => void;
}) {
  const L = label(locale);
  const [enabled, setEnabled] = useState(policy.fee !== null);
  const [net, setNet] = useState(formatNet(policy.fee?.net ?? "", locale));
  const [currency, setCurrency] = useState(policy.fee?.currency ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current || (!active && enabled)) return;
    const parsed = supplierDropshippingFeeUpdate.safeParse({
      version: policy.version,
      fee: enabled ? { net: net.trim().replace(",", "."), currency } : null,
    });
    if (!parsed.success) {
      setError(
        L(
          "Gib einen Nettobetrag ab null mit bis zu sechs Nachkommastellen und einen gültigen Währungscode ein.",
          "Enter a nonnegative net amount with up to six decimal places and a valid currency code.",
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
      title={L("Dropshipping-Gebühr", "Dropshipping fee")}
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
          {L("Gebühr pro Bestellung berechnen", "Charge a fee per order")}
        </label>
        {enabled && (
          <div className={styles.formGrid}>
            <label className={styles.field}>
              <span className="field-label">
                {L("Nettogebühr pro Bestellung", "Net fee per order")}
              </span>
              <Input
                inputMode="decimal"
                maxLength={19}
                value={net}
                required
                disabled={pending || !active}
                onChange={(event) => setNet(event.target.value)}
              />
            </label>
            <label className={styles.field}>
              <span className="field-label">
                {L("Währungscode", "Currency code")}
              </span>
              <Input
                maxLength={4}
                placeholder="EUR"
                autoCapitalize="characters"
                value={currency}
                required
                disabled={pending || !active}
                onChange={(event) => setCurrency(event.target.value)}
              />
            </label>
          </div>
        )}
        {error && <Alert kind="error">{error}</Alert>}
        <div className={styles.actions}>
          <Button type="submit" disabled={pending || (!active && enabled)}>
            {L("Gebühr speichern", "Save fee")}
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
