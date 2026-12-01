import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type {
  CustomerObject,
  CustomerObjectKind,
  CustomerTarget,
} from "../../../../../packages/module-contracts/src/customer-objects.ts";
import { assertModuleEnabled } from "./enforcement.ts";
import { DomainError } from "../shared.ts";
export type CustomerObjectProvider = {
  kind: CustomerObjectKind;
  resolve(
    tx: DbTx,
    s: Scope,
    companyId: string,
    id: string,
    grantorId: string,
  ): Promise<CustomerObject>;
  list(tx: DbTx, s: Scope): Promise<CustomerTarget[]>;
  assertGrantable?(tx: DbTx, s: Scope, id: string): Promise<void>;
  accept?(tx: DbTx, s: Scope, id: string): Promise<unknown>;
};
let providers: ReadonlyArray<{
  owner: string;
  provider: CustomerObjectProvider;
}> = [];
export function registerCustomerObjectProviders(
  entries: ReadonlyArray<{ owner: string; provider: CustomerObjectProvider }>,
) {
  const kinds = new Set<string>();
  for (const entry of entries) {
    if (kinds.has(entry.provider.kind))
      throw new Error("DUPLICATE_CUSTOMER_OBJECT_PROVIDER");
    kinds.add(entry.provider.kind);
  }
  providers = [...entries];
}
export async function customerObjectProvider(
  tx: DbTx,
  s: Scope,
  kind: CustomerObjectKind,
) {
  const entry = providers.find((p) => p.provider.kind === kind);
  if (!entry) throw new DomainError("NOT_FOUND", 404);
  await assertModuleEnabled(tx, s, entry.owner);
  return entry.provider;
}
export async function customerObjectTargets(tx: DbTx, s: Scope) {
  const targets: CustomerTarget[] = [];
  for (const entry of providers) {
    try {
      await assertModuleEnabled(tx, s, entry.owner);
      targets.push(...(await entry.provider.list(tx, s)));
    } catch (e) {
      if (
        !(e instanceof DomainError) ||
        (![403, 404].includes(e.status) &&
          e.code !== "MODULE_DEPENDENCY_DISABLED")
      )
        throw e;
    }
  }
  return targets;
}
