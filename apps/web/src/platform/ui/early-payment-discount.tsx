import type { Locale } from "@/lib/i18n";

export function EarlyPaymentDiscountFields({
  discount,
  locale,
}: {
  discount: { days: number; basisPoints: number; until?: string };
  locale: Locale;
}) {
  const { days, basisPoints, until } = discount;
  const german = locale === "de";
  const rate = new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 2,
  }).format(basisPoints / 10_000);
  return (
    <>
      <div>
        <dt>{german ? "Skonto" : "Early-payment discount"}</dt>
        <dd>{rate}</dd>
      </div>
      <div>
        <dt>
          {german
            ? "Skontofrist"
            : until
              ? "Discount deadline"
              : "Discount period"}
        </dt>
        <dd>
          {until ? (
            <time dateTime={until}>
              {new Intl.DateTimeFormat(locale, {
                dateStyle: "medium",
                timeZone: "UTC",
              }).format(new Date(until))}
            </time>
          ) : (
            new Intl.NumberFormat(locale, {
              style: "unit",
              unit: "day",
              unitDisplay: "long",
            }).format(days)
          )}
        </dd>
      </div>
    </>
  );
}
