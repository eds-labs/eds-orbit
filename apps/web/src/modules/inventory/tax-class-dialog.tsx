"use client";

import { useId, useState } from "react";
import {
  Alert,
  Button,
  Field,
  FieldLabel,
  Input,
  Modal,
} from "@/components/ui/primitives";
import { ApiError, useMutation } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  articleMasterMessage,
  createTaxClass,
  patchTaxClass,
  taxClassLabel,
  type TaxClass,
} from "./article-master-api";
import styles from "./article-details.module.css";

export function TaxClassDialog({
  base,
  locale,
  record,
  onClose,
  onSaved,
}: {
  base: string;
  locale: Locale;
  record: TaxClass | null;
  onClose: () => void;
  onSaved: (item: TaxClass) => void;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const id = useId();
  const [code, setCode] = useState(record?.code ?? "");
  const [name, setName] = useState(record?.name ?? "");
  const [active, setActive] = useState(record?.active ?? true);
  const [rate, setRate] = useState(
    record?.pricePreviewTaxBasisPoints == null
      ? ""
      : String(record.pricePreviewTaxBasisPoints / 100).replace(
          ".",
          locale === "de" ? "," : ".",
        ),
  );
  const normalizedRate = rate.trim().replace(",", ".");
  const basisPoints =
    normalizedRate === "" ? null : Math.round(Number(normalizedRate) * 100);
  const invalidRate =
    basisPoints !== null &&
    (!/^\d{1,3}(?:\.\d{1,2})?$/.test(normalizedRate) || basisPoints > 10_000);
  const mutation = useMutation();

  async function save() {
    if (invalidRate) return;
    const saved = await mutation.run(async () => {
      try {
        return record
          ? await patchTaxClass(base, record.id, {
              version: record.version,
              ...(record.managedKind ? {} : { name: name.trim(), active }),
              pricePreviewTaxBasisPoints: basisPoints,
            })
          : await createTaxClass(base, {
              code: code.trim().toUpperCase(),
              name: name.trim(),
              pricePreviewTaxBasisPoints: basisPoints,
            });
      } catch (error) {
        if (error instanceof ApiError)
          throw new Error(articleMasterMessage(error.code, locale));
        throw error;
      }
    });
    if (saved) onSaved(saved);
  }

  return (
    <Modal
      title={
        record
          ? L("Steuerklasse bearbeiten", "Edit tax class")
          : L("Steuerklasse anlegen", "Create tax class")
      }
      onClose={() => {
        if (!mutation.pending) onClose();
      }}
    >
      <div className={styles.stack}>
        <Field>
          <FieldLabel htmlFor={id + "-code"}>
            {L("Steuerklassencode", "Tax class code")}
          </FieldLabel>
          <Input
            id={id + "-code"}
            value={code}
            onChange={(event) => setCode(event.currentTarget.value)}
            readOnly={!!record}
            maxLength={32}
            disabled={mutation.pending}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={id + "-name"}>
            {L("Name der Steuerklasse", "Tax class name")}
          </FieldLabel>
          <Input
            id={id + "-name"}
            value={record?.managedKind ? taxClassLabel(record, locale) : name}
            onChange={(event) => setName(event.currentTarget.value)}
            readOnly={!!record?.managedKind}
            maxLength={160}
            disabled={mutation.pending}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={id + "-preview-rate"}>
            {L(
              "Steuersatz für die Preisvorschau (%)",
              "VAT rate for price previews (%)",
            )}
          </FieldLabel>
          <Input
            id={id + "-preview-rate"}
            inputMode="decimal"
            maxLength={6}
            value={rate}
            onChange={(event) => setRate(event.currentTarget.value)}
            aria-invalid={invalidRate}
            aria-describedby={
              invalidRate ? id + "-preview-rate-error" : undefined
            }
            disabled={mutation.pending}
          />
          {invalidRate && (
            <small id={id + "-preview-rate-error"}>
              {L(
                "Gib einen Steuersatz von 0 bis 100 % ein.",
                "Enter a rate between 0 and 100%.",
              )}
            </small>
          )}
        </Field>
        {record && !record.managedKind && (
          <label>
            <input
              type="checkbox"
              checked={active}
              onChange={(event) => setActive(event.currentTarget.checked)}
              disabled={mutation.pending}
            />{" "}
            {L("Steuerklasse aktiv", "Tax class active")}
          </label>
        )}
        {mutation.error && <Alert kind="error">{mutation.error}</Alert>}
        <div className={styles.actions}>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={mutation.pending}
          >
            {L("Abbrechen", "Cancel")}
          </Button>
          <Button
            type="button"
            onClick={() => void save()}
            disabled={
              mutation.pending ||
              invalidRate ||
              !name.trim() ||
              (!record &&
                !/^[A-Z0-9][A-Z0-9._-]{0,31}$/.test(code.trim().toUpperCase()))
            }
          >
            {mutation.pending
              ? L("Wird gespeichert …", "Saving…")
              : L("Steuerklasse speichern", "Save tax class")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
