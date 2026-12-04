import { z } from "zod";

export const financePartyNumberKind = z.enum(["debtor", "creditor"]);
const financePartyNumberCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_.-]{0,39}$/);

export const financePartyNumbers = z.strictObject({
  debtor: financePartyNumberCode.nullable(),
  creditor: financePartyNumberCode.nullable(),
});

export const financePartyNumberInput = z.strictObject({
  kind: financePartyNumberKind,
  code: financePartyNumberCode.optional(),
});

export type FinancePartyNumbers = z.output<typeof financePartyNumbers>;
export type FinancePartyNumberKind = z.output<typeof financePartyNumberKind>;
