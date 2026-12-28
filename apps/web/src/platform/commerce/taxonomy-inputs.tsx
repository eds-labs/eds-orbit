"use client";

import type { z } from "zod";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/primitives";
import type { externalAttributeValue, taxonomyAttribute } from "../../../../../packages/schemas/src/commerce-content";

export function AttributeInput({ definition, value, disabled, onChange }: {
  definition: z.infer<typeof taxonomyAttribute>; value: z.infer<typeof externalAttributeValue>; disabled?: boolean;
  onChange: (value: z.infer<typeof externalAttributeValue>) => void;
}) {
  if ("optionIds" in value) {
    if (value.kind === "single") return <Select aria-label={definition.name} value={value.optionIds[0] ?? ""} disabled={disabled}
      onChange={(event) => onChange({ ...value, optionIds: event.currentTarget.value ? [event.currentTarget.value] : [] })}>
      <option value="">—</option>{definition.options.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
    </Select>;
    return <fieldset disabled={disabled}><legend>{definition.name}</legend>{definition.options.map(({ id, name }) => <label key={id}>
      <Checkbox checked={value.optionIds.includes(id)} onChange={(event) => onChange({ ...value,
        optionIds: event.currentTarget.checked ? [...value.optionIds, id] : value.optionIds.filter((entry) => entry !== id) })} /> {name}
    </label>)}</fieldset>;
  }
  if ("boolean" in value) return <Checkbox aria-label={definition.name} checked={value.boolean} disabled={disabled}
    onChange={(event) => onChange({ ...value, boolean: event.currentTarget.checked })} />;
  if ("text" in value) return <Textarea aria-label={definition.name} rows={value.kind === "text" ? 1 : 3} value={value.text} disabled={disabled}
    onChange={(event) => onChange({ ...value, text: event.currentTarget.value })} />;
  return <label><Input aria-label={definition.name} inputMode="decimal" value={value.number} disabled={disabled}
    onChange={(event) => onChange({ ...value, number: event.currentTarget.value })} /> {"unitCode" in value && value.unitCode}</label>;
}
