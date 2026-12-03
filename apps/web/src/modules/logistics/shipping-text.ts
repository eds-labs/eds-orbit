import { shippingText as sharedShippingText } from "@/platform/ui/customer-shipping-text";

export const shippingText = (key: string, de: boolean) =>
  key === "supplier_dispatched"
    ? de
      ? "Vom Lieferanten versandt"
      : "Dispatched by supplier"
    : sharedShippingText(key, de);
