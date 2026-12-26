import { useId, type Ref } from "react";
import {
  Checkbox,
  Field,
  FieldHint,
  FieldLabel,
  Input,
  Select,
} from "@/components/ui/primitives";
import type { StudioField, StudioSpan } from "../../../../../packages/studio/src/layout";

/** Render the registered control with synthetic data and no business event handlers. */
export function StudioFieldSample({
  label,
  value,
  helpText,
  required,
  control,
  span,
  className,
  ref,
}: {
  label: string;
  value: string;
  helpText?: string;
  required: boolean;
  control: StudioField["control"];
  span?: StudioSpan;
  className?: string;
  ref?: Ref<HTMLDivElement>;
}) {
  const id = useId();
  const field = {
    id,
    "aria-describedby": helpText ? `${id}-hint` : undefined,
    "aria-required": required || undefined,
  };
  return (
    <Field
      className={className}
      data-studio-field-sample=""
      data-span={span}
      ref={ref}
    >
      <FieldLabel htmlFor={id}>
        {label}
        {required && <span aria-hidden="true"> *</span>}
      </FieldLabel>
      {control === "checkbox" ? (
        <Checkbox {...field} checked={value === "true"} disabled />
      ) : control === "select" || control === "reference" ? (
        <Select {...field} value={value} disabled>
          <option value={value}>{value}</option>
        </Select>
      ) : (
        <Input
          {...field}
          value={value}
          readOnly
          tabIndex={-1}
          inputMode={control === "number" ? "decimal" : undefined}
        />
      )}
      {helpText && <FieldHint id={`${id}-hint`}>{helpText}</FieldHint>}
    </Field>
  );
}
