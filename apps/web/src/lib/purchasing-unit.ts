import type { SourcePackagingUnit } from "../../../../packages/schemas/src/purchasing";

export function packagingConversion({
  unitCode,
  baseUnitCode,
  numerator,
  denominator,
}: SourcePackagingUnit) {
  const baseQuantity =
    denominator === "1" ? numerator : `${numerator}/${denominator}`;
  return `1 ${unitCode} = ${baseQuantity} ${baseUnitCode}`;
}
