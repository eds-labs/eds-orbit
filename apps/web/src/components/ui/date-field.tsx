"use client";

import { useId, type ComponentProps, type ReactNode } from "react";
import { formatDateOnly } from "@/lib/date-only";
import type { Locale } from "@/lib/i18n";
import { Field, FieldHint, FieldLabel, Input } from "./primitives";

type DateInputProps = Omit<
  ComponentProps<typeof Input>,
  "type" | "lang" | "value" | "defaultValue"
> & {
  locale: Locale;
  value?: string;
  defaultValue?: string;
};

/** Keeps the native picker and its ISO value while making the Orbit date readable in the UI language. */
export function DateInput({
  locale,
  value,
  "aria-describedby": describedBy,
  ...props
}: DateInputProps) {
  const hintId = useId();
  const de = locale === "de";
  return (
    <>
      <Input
        {...props}
        type="date"
        lang={de ? "de-DE" : "en-US"}
        value={value}
        aria-describedby={describedBy ? `${describedBy} ${hintId}` : hintId}
      />
      <FieldHint id={hintId}>
        {value
          ? `${de ? "Datum in Orbit" : "Date in Orbit"}: ${formatDateOnly(value, locale)}`
          : de
            ? "Das Datumsfeld folgt dem Browserformat. Orbit zeigt Datumswerte als TT.MM.JJJJ an."
            : "The date field follows the browser format. Orbit shows dates as MMM D, YYYY."}
      </FieldHint>
    </>
  );
}

export function DateField({
  label,
  id,
  fieldClassName,
  ...props
}: DateInputProps & {
  label: ReactNode;
  fieldClassName?: string;
}) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  return (
    <Field className={fieldClassName}>
      <FieldLabel htmlFor={inputId}>{label}</FieldLabel>
      <DateInput id={inputId} {...props} />
    </Field>
  );
}
