import type { SalesLineLocalizedTexts } from "../../../../../packages/schemas/src/sales-line.ts";

/** Hidden locale entries survive edits of the currently displayed language. */
export function mergeSalesLineTexts(
  previous: SalesLineLocalizedTexts | undefined,
  changes: SalesLineLocalizedTexts | undefined,
) {
  if (!changes) return previous;
  const texts = { ...previous };
  for (const [locale, text] of Object.entries(changes))
    texts[locale] = { ...texts[locale], ...text };
  return texts;
}
