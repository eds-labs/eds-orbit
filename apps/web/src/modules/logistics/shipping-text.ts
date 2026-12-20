import { shippingText as sharedShippingText } from "@/platform/ui/customer-shipping-text";

const own = {
  supplier_dispatched: ["Vom Lieferanten versandt", "Dispatched by supplier"],
  managed_pending: ["Manueller Versand vorbereitet", "Manual dispatch prepared"],
  managed_dispatched: ["Manuell versandt", "Dispatched manually"],
  pickup_pending: ["Abholung vorbereitet", "Pickup prepared"],
  pickup_completed: ["Abgeholt", "Picked up"],
} as const;

export const shippingText = (key: string, de: boolean) =>
  own[key as keyof typeof own]?.[de ? 0 : 1] ?? sharedShippingText(key, de);
