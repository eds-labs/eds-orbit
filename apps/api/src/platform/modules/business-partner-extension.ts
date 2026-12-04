import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { PartnerChangeOperation } from "../../../../../packages/schemas/src/crm-partner-history.ts";
import { DomainError } from "../shared.ts";
export type PartnerChangeSource = {
  resourceId: string;
  operations: Readonly<Record<string, PartnerChangeOperation>>;
};
export type BusinessPartnerExtension = {
  validateDefaults?(
    tx: DbTx,
    s: Scope,
    input: { categoryId?: string | null; allocation?: unknown },
  ): Promise<void>;
  changeSource?(
    tx: DbTx,
    s: Scope,
    partnerId: string,
  ): Promise<PartnerChangeSource | null>;
  assertUnreferenced(tx: DbTx, s: Scope, id: string): Promise<void>;
};
let extensions: readonly BusinessPartnerExtension[] = [];
export function registerBusinessPartnerExtensions(
  values: readonly BusinessPartnerExtension[],
) {
  extensions = [...values];
}
export async function validateBusinessPartnerDefaults(
  tx: DbTx,
  s: Scope,
  input: { categoryId?: string | null; allocation?: unknown },
) {
  if (
    !extensions.some((extension) => extension.validateDefaults) &&
    (input.categoryId || input.allocation)
  )
    throw new DomainError("PARTNER_DEFAULTS_UNAVAILABLE", 409);
  for (const extension of extensions)
    await extension.validateDefaults?.(tx, s, input);
}
export async function assertBusinessPartnerUnreferenced(
  tx: DbTx,
  s: Scope,
  id: string,
) {
  for (const extension of extensions)
    await extension.assertUnreferenced(tx, s, id);
}

export async function businessPartnerChangeSources(
  tx: DbTx,
  s: Scope,
  partnerId: string,
) {
  const sources: PartnerChangeSource[] = [];
  for (const extension of extensions) {
    const source = await extension.changeSource?.(tx, s, partnerId);
    if (source) sources.push(source);
  }
  return sources;
}
