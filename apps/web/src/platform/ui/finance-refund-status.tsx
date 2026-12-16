import { Badge } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";

const statuses = {
  prepared: { de: "Vorbereitet", en: "Prepared", tone: "neutral" },
  approved: { de: "Freigegeben", en: "Approved", tone: "neutral" },
  executed: { de: "Ausgeführt", en: "Executed", tone: "success" },
  failed: { de: "Fehlgeschlagen", en: "Failed", tone: "danger" },
  unknown: { de: "Ausgang unbekannt", en: "Outcome unknown", tone: "warning" },
} as const;

export function FinanceRefundStatus({
  status,
  locale,
}: {
  status: keyof typeof statuses;
  locale: Locale;
}) {
  const item = statuses[status];
  return <Badge tone={item.tone}>{item[locale]}</Badge>;
}
