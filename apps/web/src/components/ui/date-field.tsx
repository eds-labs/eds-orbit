"use client";

import {
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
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
  defaultValue,
  form,
  onChange,
  ref,
  "aria-describedby": describedBy,
  ...props
}: DateInputProps) {
  const hintId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => inputRef.current!, []);
  const controlled = value !== undefined;
  const [uncontrolledValue, setUncontrolledValue] = useState(
    defaultValue ?? "",
  );
  const displayValue = controlled ? value : uncontrolledValue;

  useEffect(() => {
    const input = inputRef.current;
    if (controlled || !input) return;

    setUncontrolledValue(input.value);
    const owner = input.form;
    let pendingReset: ReturnType<typeof setTimeout> | undefined;
    const handleReset = () => {
      clearTimeout(pendingReset);
      // The form applies the native reset after dispatching the reset event.
      pendingReset = setTimeout(() => {
        if (inputRef.current === input) setUncontrolledValue(input.value);
      }, 0);
    };
    owner?.addEventListener("reset", handleReset);
    return () => {
      owner?.removeEventListener("reset", handleReset);
      clearTimeout(pendingReset);
    };
  }, [controlled, defaultValue, form]);

  const de = locale === "de";
  return (
    <>
      <Input
        {...props}
        type="date"
        lang={de ? "de-DE" : "en-US"}
        ref={inputRef}
        form={form}
        value={value}
        defaultValue={controlled ? undefined : defaultValue}
        onChange={(event) => {
          onChange?.(event);
          if (!controlled) setUncontrolledValue(event.currentTarget.value);
        }}
        aria-describedby={describedBy ? `${describedBy} ${hintId}` : hintId}
      />
      <FieldHint id={hintId}>
        {displayValue
          ? `${de ? "Datum in Orbit" : "Date in Orbit"}: ${formatDateOnly(displayValue, locale)}`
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
