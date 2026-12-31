"use client";
import { Fragment, useId, useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Checkbox,
  Field,
  FieldGroup,
  FieldHint,
  FieldLabel,
  Input,
  Select,
  Textarea,
} from "@/components/ui/primitives";
import type { Text } from "@/lib/i18n";
import { FormActions } from "./layout-patterns";
export type FormField = {
  name: string;
  label: string;
  type?:
    | "text"
    | "email"
    | "password"
    | "number"
    | "datetime-local"
    | "url"
    | "file"
    | "textarea"
    | "select"
    | "checkbox";
  required?: boolean;
  options?: Array<{ value: string; label: string }>;
  value?: string | number | boolean;
  hint?: string;
  min?: number;
  max?: number;
  step?: string;
  placeholder?: string;
  accept?: string;
  showWhen?: { name: string; values: string[] };
  /** HTML pattern the whole value must match. */
  pattern?: string;
  inputMode?: "numeric";
  maxLength?: number;
  autoComplete?: "one-time-code";
  /** Shown, not edited (such as a callback URL to copy). */
  readOnly?: boolean;
  /** Adds a button that copies the value, with this label. */
  copyLabel?: string;
  /** Optional section heading rendered above this field. */
  heading?: string;
};
export type FormValues = Record<string, string | boolean | File>;
/** The form's current values, read from its elements. */
function formValues(form: HTMLFormElement, fields: FormField[]): FormValues {
  const f = new FormData(form),
    values: FormValues = {};
  for (const field of fields)
    values[field.name] =
      field.type === "checkbox"
        ? f.has(field.name)
        : field.type === "file"
          ? (f.get(field.name) as File)
          : String(f.get(field.name) || "");
  return values;
}
/** The values a form starts with (no file chosen yet). */
function initialValues(fields: FormField[]): FormValues {
  return Object.fromEntries(
    fields
      .filter((field) => field.type !== "file")
      .map((field) => [
        field.name,
        field.type === "checkbox"
          ? Boolean(field.value)
          : String(field.value ?? ""),
      ]),
  );
}
export function DataForm({
  fields,
  onSubmit,
  pending,
  error,
  submitLabel = "Save",
  onCancel,
  t,
  canSubmit,
  cancelLabel,
}: {
  fields: FormField[];
  onSubmit: (values: FormValues) => void | Promise<void>;
  pending: boolean;
  error?: string | null;
  submitLabel?: string;
  onCancel?: () => void;
  t?: Text;
  /** The cancel button's words; else `t("cancel")`, else "Cancel" as before. */
  cancelLabel?: string;
  /**
   * A rule across fields that HTML validation cannot express: submit stays
   * disabled while it returns false for the current values.
   */
  canSubmit?: (values: FormValues) => boolean;
}) {
  const formId = useId();
  const [invalid, setInvalid] = useState(false);
  const [ready, setReady] = useState(
    () => !canSubmit || canSubmit(initialValues(fields)),
  );
  const [selected, setSelected] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      fields
        .filter((f) => f.type === "select")
        .map((f) => [f.name, String(f.value ?? "")]),
    ),
  );
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    setInvalid(false);
    const values = formValues(e.currentTarget, fields);
    if (canSubmit && !canSubmit(values)) return;
    void onSubmit(values);
  }
  return (
    <form
      onSubmit={submit}
      onInvalid={() => setInvalid(true)}
      onChange={(e) => {
        if (canSubmit)
          setReady(canSubmit(formValues(e.currentTarget, fields)));
      }}
    >
      <FieldGroup>
        {fields
          .filter(
            (field) =>
              !field.showWhen ||
              field.showWhen.values.includes(
                selected[field.showWhen.name] || "",
              ),
          )
          .map((field) => (
            <Fragment key={field.name}>
              {field.heading && (
                <h3 className="field-heading">{field.heading}</h3>
              )}
              <Field
                data-invalid={invalid || undefined}
                className={field.type === "checkbox" ? "field-check" : ""}
              >
                <FieldLabel htmlFor={`${formId}-${field.name}`}>
                  {field.label}
                  {field.required && <span aria-hidden="true"> *</span>}
                </FieldLabel>
                {field.type === "textarea" ? (
                  <Textarea
                    id={`${formId}-${field.name}`}
                    aria-describedby={field.hint ? `${formId}-${field.name}-hint` : undefined}
                    name={field.name}
                    defaultValue={String(field.value ?? "")}
                    required={field.required}
                    placeholder={field.placeholder}
                    minLength={field.min}
                    maxLength={field.max}
                  />
                ) : field.type === "select" ? (
                  <Select
                    id={`${formId}-${field.name}`}
                    aria-describedby={field.hint ? `${formId}-${field.name}-hint` : undefined}
                    name={field.name}
                    defaultValue={String(field.value ?? "")}
                    required={field.required}
                    onChange={(event) =>
                      setSelected((current) => ({
                        ...current,
                        [field.name]: event.target.value,
                      }))
                    }
                  >
                    {!field.value &&
                      !field.options?.some((o) => o.value === "") && (
                        <option value="">
                          {field.required ? t?.("required") || "Select…" : "—"}
                        </option>
                      )}
                    {field.options?.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </Select>
                ) : field.type === "checkbox" ? (
                  <Checkbox
                    id={`${formId}-${field.name}`}
                    aria-describedby={field.hint ? `${formId}-${field.name}-hint` : undefined}
                    name={field.name}
                    defaultChecked={Boolean(field.value)}
                    required={field.required}
                  />
                ) : (
                  <Input
                    id={`${formId}-${field.name}`}
                    aria-describedby={field.hint ? `${formId}-${field.name}-hint` : undefined}
                    type={field.type || "text"}
                    name={field.name}
                    defaultValue={
                      typeof field.value === "boolean" ? "" : field.value
                    }
                    required={field.required}
                    min={field.min}
                    max={field.max}
                    step={field.step}
                    placeholder={field.placeholder}
                    accept={field.accept}
                    pattern={field.pattern}
                    inputMode={field.inputMode}
                    maxLength={field.maxLength}
                    readOnly={field.readOnly}
                    spellCheck={field.type === "password" || field.pattern ? false : undefined}
                    autoComplete={
                      field.autoComplete ?? (field.type === "password"
                        ? "new-password"
                        : field.type === "email"
                          ? "email"
                          : "off")
                    }
                  />
                )}{" "}
                {field.copyLabel && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void navigator.clipboard?.writeText(String(field.value ?? ""))}
                  >
                    {field.copyLabel}
                  </Button>
                )}
                {field.hint && <FieldHint id={`${formId}-${field.name}-hint`}>{field.hint}</FieldHint>}
              </Field>
            </Fragment>
          ))}
      </FieldGroup>
      {error && <Alert kind="error">{error}</Alert>}
      <FormActions>
        {onCancel && (
          <Button variant="outline" type="button" onClick={onCancel}>
            {cancelLabel || t?.("cancel") || "Cancel"}
          </Button>
        )}
        <Button type="submit" disabled={!ready} loading={pending}>
          {submitLabel}
        </Button>
      </FormActions>
    </form>
  );
}
export const str = (v: FormValues, key: string) => String(v[key] ?? "").trim();
export const num = (v: FormValues, key: string) => Number(v[key]);
export const iso = (v: FormValues, key: string) =>
  new Date(str(v, key)).toISOString();
export const csv = (v: FormValues, key: string) =>
  str(v, key)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
export const dateField = (
  name: string,
  label: string,
  required = true,
): FormField => ({ name, label, type: "datetime-local", required });
export const options = (values: string[]) =>
  values.map((value) => ({ value, label: value.replaceAll("_", " ") }));
