import {
  leadTimeDays,
  supplierLegalForm,
  supplierWebsite,
  type Supplier,
  type patchSupplier,
} from "../../../../../packages/schemas/src/purchasing";
import type { z } from "zod";

type DraftKey =
  | "active"
  | "groupId"
  | "ownCustomerNumber"
  | "defaultPurchaseCurrency"
  | "defaultPaymentTermId"
  | "defaultPaymentMethodId"
  | "legalForm"
  | "website"
  | "defaultLeadTimeDays";

export type SupplierProfileValues = Omit<
  Pick<Supplier, DraftKey>,
  "defaultLeadTimeDays"
> & {
  defaultLeadTimeDays: string | number | null;
};

export type SupplierProfileDraft = {
  basis: Supplier;
  changes: Partial<SupplierProfileValues>;
};

type Issue = "legalForm" | "website" | "defaultLeadTimeDays";
type SupplierPatch = z.input<typeof patchSupplier>;

export function supplierDraftPatch(
  draft: SupplierProfileDraft,
): { issue: Issue } | { patch: SupplierPatch | null } {
  const { basis, changes } = draft;
  const patch: SupplierPatch = { version: basis.version };

  for (const key of ["ownCustomerNumber", "legalForm", "website"] as const) {
    if (changes[key] === undefined) continue;
    const value = changes[key]?.trim() || null;
    if (value !== basis[key]) patch[key] = value;
  }
  if (patch.legalForm && !supplierLegalForm.safeParse(patch.legalForm).success)
    return { issue: "legalForm" };
  if (patch.website && !supplierWebsite.safeParse(patch.website).success)
    return { issue: "website" };

  if (changes.defaultLeadTimeDays !== undefined) {
    const raw = String(changes.defaultLeadTimeDays ?? "").trim();
    const value = raw === "" ? null : Number(raw);
    if (
      value !== null &&
      (!/^\d+$/.test(raw) || !leadTimeDays.safeParse(value).success)
    )
      return { issue: "defaultLeadTimeDays" };
    if (value !== basis.defaultLeadTimeDays) patch.defaultLeadTimeDays = value;
  }
  if (changes.active !== undefined && changes.active !== basis.active)
    patch.active = changes.active;
  for (const key of [
    "groupId",
    "defaultPurchaseCurrency",
    "defaultPaymentTermId",
    "defaultPaymentMethodId",
  ] as const) {
    const value = changes[key];
    if (value !== undefined && value !== basis[key]) patch[key] = value;
  }

  return { patch: Object.keys(patch).length > 1 ? patch : null };
}
