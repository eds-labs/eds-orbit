"use client";

import { useResource } from "@/lib/api";

export function useShippingCurrencies(base: string | null) {
  return useResource<{ currencies: string[] }>(
    base ? base + "/tariffs/currencies" : null,
  );
}

export function shippingCurrencyOptions(
  currencies: readonly string[] | undefined,
  existing: string | null | undefined,
  L: (de: string, en: string) => string,
) {
  return [
    { value: "", label: L("Keine Auswahl", "No selection") },
    ...(currencies ?? []).map((currency) => ({
      value: currency,
      label: currency,
    })),
    ...(existing && !currencies?.includes(existing)
      ? [
          {
            value: existing,
            label: existing + L(" · bisherige Währung", " · existing currency"),
          },
        ]
      : []),
  ];
}
