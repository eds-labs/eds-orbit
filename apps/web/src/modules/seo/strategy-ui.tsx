"use client";

import { useId, type ComponentProps, type ReactNode } from "react";
import {
  Alert,
  Button,
  Field,
  FieldLabel,
  Input,
  Modal,
  Textarea,
} from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { ApiError, useMutation } from "@/lib/api";
import { useRecordTransition } from "@/platform/ui/record-transition";
import { strategyText } from "./strategy-labels";
import styles from "./seo.module.css";

export const formValue = (data: FormData, key: string) =>
  String(data.get(key) ?? "").trim();

export function useStrategyMutation(onSuccess?: () => void) {
  const { locale } = useWorkspace();
  const t = strategyText(locale);
  const mutation = useMutation(onSuccess);
  return {
    ...mutation,
    run<T>(task: () => Promise<T>) {
      return mutation.run(async () => {
        try {
          return await task();
        } catch (error) {
          if (!(error instanceof ApiError)) throw error;
          const messages: Record<
            string,
            "assessmentPeriods" | "assessmentSource"
          > = {
            SEO_MEASURE_PERIODS_NOT_COMPARABLE: "assessmentPeriods",
            SEO_MEASURE_SOURCE_CALENDAR_UNAVAILABLE: "assessmentSource",
          };
          const key = messages[error.code];
          const message = key
            ? t(key)
            : error.status === 409
              ? t("staleVersion")
              : error.status === 400 || error.status === 422
                ? t("invalidFields")
                : t("genericError");
          throw new Error(message);
        }
      });
    },
  };
}

export function StrategyInput({
  label,
  ...props
}: { label: string } & ComponentProps<"input">) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input {...props} id={id} />
    </Field>
  );
}

export function StrategyTextarea({
  label,
  ...props
}: { label: string } & ComponentProps<"textarea">) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Textarea rows={3} {...props} id={id} />
    </Field>
  );
}

export function StrategySelect({
  label,
  children,
  ...props
}: { label: string } & ComponentProps<"select">) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <select {...props} id={id} className="input">
        {children}
      </select>
    </Field>
  );
}

export function StrategyFormActions({
  pending,
  error,
  onCancel,
  label,
  disabled = false,
}: {
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  label?: string;
  disabled?: boolean;
}) {
  const { locale } = useWorkspace();
  const t = strategyText(locale);
  return (
    <>
      {error && <Alert kind="error">{error}</Alert>}
      <div className={styles.actions}>
        <Button type="submit" disabled={pending || disabled}>
          {label ?? t("save")}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={onCancel}
        >
          {t("cancel")}
        </Button>
      </div>
    </>
  );
}

export function StrategyEditor({
  title,
  description,
  dirty,
  pending,
  onClose,
  children,
}: {
  title: string;
  description?: string;
  dirty: boolean;
  pending: boolean;
  onClose: () => void;
  children: (close: () => void) => ReactNode;
}) {
  const { locale } = useWorkspace();
  const guard = useRecordTransition({
    dirty,
    saving: pending,
    locale,
    save: async () => false,
    discard: () => {},
    saveBlockReason:
      locale === "de"
        ? "Speichere den Entwurf im Formular oder verwirf deine Änderungen."
        : "Save the draft in the form or discard your changes.",
  });
  const close = () => guard.run(onClose);
  return (
    <>
      <Modal title={title} description={description} onClose={close} wide>
        {children(close)}
      </Modal>
      {guard.dialog}
    </>
  );
}

export function StrategyDefinitionList({
  entries,
}: {
  entries: [string, ReactNode][];
}) {
  return (
    <dl className={styles.details}>
      {entries.map(([label, content]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{content ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}
