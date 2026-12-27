import { Checkbox, Field, FieldLabel, Input } from "@/components/ui/primitives";
import { useId } from "react";
import type { ErpWorkflowStepConfig } from "../../../../../../packages/schemas/src/erp-workflow";
import type { Localize } from "./text";

const parcelFields = [
  ["weightGrams", 70000, "Gewicht (g)", "Weight (g)"],
  ["lengthMm", 3000, "Länge (mm)", "Length (mm)"],
  ["widthMm", 3000, "Breite (mm)", "Width (mm)"],
  ["heightMm", 3000, "Höhe (mm)", "Height (mm)"],
] as const;

const emptyParcel = { weightGrams: 0, lengthMm: 0, widthMm: 0, heightMm: 0 };

type Parcel = ErpWorkflowStepConfig["parcel"];

export function ParcelSettings({
  parcel,
  onChange,
  L,
}: {
  parcel: Parcel;
  onChange: (parcel: Parcel) => void;
  L: Localize;
}) {
  const id = useId();
  return (
    <div className="work-stack">
      <FieldLabel className="flex items-start gap-ods-8">
        <Checkbox
          checked={!!parcel}
          onChange={(event) =>
            onChange(event.currentTarget.checked ? emptyParcel : undefined)
          }
        />
        {L(
          "Standardpaket mit festen Maßen verwenden",
          "Use a standard parcel with fixed dimensions",
        )}
      </FieldLabel>
      {parcel && (
        <div className="grid gap-ods-8 orbit-shipment-parcel-wide:grid-cols-2">
          {parcelFields.map(([key, max, de, en]) => (
            <Field key={key}>
              <FieldLabel htmlFor={`${id}-${key}`}>{L(de, en)}</FieldLabel>
              <Input
                id={`${id}-${key}`}
                type="number"
                min={1}
                max={max}
                step={1}
                required
                value={parcel[key] || ""}
                onChange={(event) =>
                  onChange({
                    ...parcel,
                    [key]: Number(event.currentTarget.value),
                  })
                }
              />
            </Field>
          ))}
        </div>
      )}
    </div>
  );
}
