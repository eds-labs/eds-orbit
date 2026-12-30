import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { readFinanceSettings } from "../finance/contract.ts";
import { DomainError } from "../../shared.ts";

/** Project currency options for Logistics, through the Finance owner. */
export async function listShippingCurrencies(tx: DbTx, scope: Scope) {
  const { settings } = await readFinanceSettings(tx, scope);
  return { currencies: settings.currencies };
}

export async function assertShippingCurrencies(
  tx: DbTx,
  scope: Scope,
  codes: readonly (string | null | undefined)[],
) {
  if (codes.every((code) => !code)) return;
  const { currencies } = await listShippingCurrencies(tx, scope);
  if (
    codes.some(
      (code) => code && !currencies.some((currency) => currency === code),
    )
  )
    throw new DomainError("SHIPPING_TARIFF_CURRENCY_UNAVAILABLE", 409);
}
