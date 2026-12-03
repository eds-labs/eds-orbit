import type { Locale } from "@/lib/i18n";
import type { IsoWeekday } from "../../../../../packages/schemas/src/purchasing-delivery-days";

const weekdayNames: Record<Locale, Record<IsoWeekday, string>> = {
  de: {
    1: "Montag",
    2: "Dienstag",
    3: "Mittwoch",
    4: "Donnerstag",
    5: "Freitag",
    6: "Samstag",
    7: "Sonntag",
  },
  en: {
    1: "Monday",
    2: "Tuesday",
    3: "Wednesday",
    4: "Thursday",
    5: "Friday",
    6: "Saturday",
    7: "Sunday",
  },
};

export function deliveryWeekdayLabel(day: IsoWeekday, locale: Locale) {
  return weekdayNames[locale][day];
}

export function deliveryWeekdayList(
  days: readonly IsoWeekday[],
  locale: Locale,
) {
  return new Intl.ListFormat(locale).format(
    days.map((day) => deliveryWeekdayLabel(day, locale)),
  );
}
