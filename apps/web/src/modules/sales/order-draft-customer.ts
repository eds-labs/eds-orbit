import type {
  SalesOrderDraftAddress,
  SalesOrderDraftCustomerDefaults,
  SalesOrderDraftInput,
  SalesOrderDraftTerms,
  SalesOrderDraftTermsInput,
} from "../../../../../packages/schemas/src/sales-order-draft";

export const draftAddressFields = [
  ["street", "Straße", "Street", "address-line1", true],
  ["houseNumber", "Hausnummer", "House number", "off", false],
  ["extra", "Adresszusatz", "Address line 2", "address-line2", false],
  ["postalCode", "Postleitzahl", "Postal code", "postal-code", true],
  ["city", "Ort", "City", "address-level2", true],
  ["region", "Region", "Region", "address-level1", false],
  ["countryCode", "Land (ISO-Code)", "Country code", "country", true],
] as const;

type AddressKey = (typeof draftAddressFields)[number][0];
export type DraftAddressFields = Record<AddressKey, string>;

export type DraftShippingAddress = DraftAddressFields | "billing" | null;

export type DraftPaymentChoice = {
  id: string;
  name: string;
  version?: number;
};

export type DraftCustomerValues = {
  address: DraftAddressFields;
  shippingAddress: DraftShippingAddress;
  currency: SalesOrderDraftInput["currency"];
  contentLanguage: string;
  paymentMethod: DraftPaymentChoice | null;
  paymentTerm: DraftPaymentChoice | null;
  shippingMethodId?: string;
  freight?: { packages: string; amount: string; basis: "net" | "gross"; reason: string };
  deliveryTerms: string;
  dispatchInstructions: string;
};

export type DraftCustomerField = keyof DraftCustomerValues;

export function draftAddressValues(
  address?: Partial<Record<AddressKey, string | null>>,
): DraftAddressFields {
  return Object.fromEntries(
    draftAddressFields.map(([key]) => [key, address?.[key] ?? ""]),
  ) as DraftAddressFields;
}

export function serializeDraftAddress(address: DraftAddressFields) {
  return {
    street: address.street.trim(),
    houseNumber: address.houseNumber.trim() || undefined,
    extra: address.extra.trim() || undefined,
    postalCode: address.postalCode.trim(),
    city: address.city.trim(),
    region: address.region.trim() || undefined,
    countryCode: address.countryCode.trim(),
  };
}

function paymentChoice(
  condition: { id: string; name: string; version: number } | undefined,
): DraftPaymentChoice | null {
  return condition
    ? { id: condition.id, name: condition.name, version: condition.version }
    : null;
}

export function draftCustomerValues(
  address?: SalesOrderDraftAddress,
  currency: DraftCustomerValues["currency"] = "EUR",
  terms?: SalesOrderDraftTerms,
): DraftCustomerValues {
  const shipping = terms?.shippingAddress;
  return {
    address: draftAddressValues(address),
    shippingAddress:
      shipping && shipping !== "billing"
        ? draftAddressValues(shipping)
        : (shipping ?? null),
    currency,
    contentLanguage: terms?.contentLanguage ?? "",
    paymentMethod: paymentChoice(terms?.paymentConditions?.method),
    paymentTerm: paymentChoice(terms?.paymentConditions?.term),
    shippingMethodId: terms?.deliveryDetails?.shippingMethod?.id,
    ...(terms?.freight && { freight: {
      packages: String(terms.freight.packageCount ?? ""),
      amount: terms.freight.manualPrice?.amount ?? "",
      basis: terms.freight.manualPrice?.basis ?? "net",
      reason: terms.freight.manualPrice?.reason ?? "",
    } }),
    deliveryTerms: terms?.deliveryDetails?.deliveryTerms ?? "",
    dispatchInstructions: terms?.deliveryDetails?.dispatchInstructions ?? "",
  };
}

export function applyDraftCustomerDefaults<T extends DraftCustomerValues>(
  values: T,
  defaults: SalesOrderDraftCustomerDefaults,
  held: readonly DraftCustomerField[],
  hasPrices: boolean,
  explicit: boolean,
): T {
  const offered = draftCustomerValues(
    defaults.address,
    defaults.currency,
    defaults.terms,
  );
  function pick<K extends DraftCustomerField>(
    key: K,
    available: boolean,
  ): DraftCustomerValues[K] {
    if (key === "currency" && hasPrices) return values[key];
    if (explicit) return available ? offered[key] : values[key];
    return held.includes(key) ? values[key] : offered[key];
  }
  return {
    ...values,
    address: pick("address", Boolean(defaults.address)),
    shippingAddress: pick(
      "shippingAddress",
      defaults.terms.shippingAddress != null,
    ),
    currency: pick("currency", Boolean(defaults.currency)),
    contentLanguage: pick("contentLanguage", Boolean(offered.contentLanguage)),
    paymentMethod: pick("paymentMethod", Boolean(offered.paymentMethod)),
    paymentTerm: pick("paymentTerm", Boolean(offered.paymentTerm)),
    deliveryTerms: pick("deliveryTerms", Boolean(offered.deliveryTerms)),
    dispatchInstructions: pick(
      "dispatchInstructions",
      Boolean(offered.dispatchInstructions),
    ),
  };
}

export function serializeDraftCustomerTerms(
  values: DraftCustomerValues,
): SalesOrderDraftTermsInput {
  const freight = values.freight;
  const amount = freight?.amount.trim();
  return {
    ...(values.shippingMethodId && freight && (freight.packages || amount || freight.reason.trim()) && {
      freight: {
        ...(freight.packages && { packageCount: Number(freight.packages) }),
        ...((amount || freight.reason.trim()) && { manualPrice: {
          amount: (amount ?? "").replace(",", "."), currency: values.currency,
          basis: freight.basis, reason: freight.reason.trim(),
        } }),
      },
    }),
    ...(values.contentLanguage && { contentLanguage: values.contentLanguage }),
    ...(values.shippingAddress && {
      shippingAddress:
        values.shippingAddress === "billing"
          ? "billing"
          : serializeDraftAddress(values.shippingAddress),
    }),
    ...(values.paymentMethod && { paymentMethodId: values.paymentMethod.id }),
    ...(values.paymentTerm && { paymentTermId: values.paymentTerm.id }),
    ...(values.shippingMethodId && { shippingMethodId: values.shippingMethodId }),
    ...(values.deliveryTerms.trim() || values.dispatchInstructions.trim()
      ? {
          deliveryDetails: {
            deliveryTerms: values.deliveryTerms.trim() || null,
            dispatchInstructions: values.dispatchInstructions.trim() || null,
          },
        }
      : {}),
  };
}

export function patchDraftCustomerTerms(
  current: SalesOrderDraftTermsInput | undefined,
  prior: SalesOrderDraftTermsInput | undefined,
  refreshPayment: boolean,
): SalesOrderDraftTermsInput {
  const deliveryTerms = current?.deliveryDetails?.deliveryTerms ?? null;
  const dispatchInstructions =
    current?.deliveryDetails?.dispatchInstructions ?? null;
  const deliveryDetails = {
    ...(deliveryTerms !== (prior?.deliveryDetails?.deliveryTerms ?? null) && {
      deliveryTerms,
    }),
    ...(dispatchInstructions !==
      (prior?.deliveryDetails?.dispatchInstructions ?? null) && {
      dispatchInstructions,
    }),
  };
  return {
    ...(current?.contentLanguage !== prior?.contentLanguage && {
      contentLanguage: current?.contentLanguage ?? null,
    }),
    ...(JSON.stringify(current?.shippingAddress) !==
      JSON.stringify(prior?.shippingAddress) && {
      shippingAddress: current?.shippingAddress ?? null,
    }),
    ...(current?.paymentMethodId !== prior?.paymentMethodId && {
      paymentMethodId: current?.paymentMethodId ?? null,
    }),
    ...(current?.paymentTermId !== prior?.paymentTermId && {
      paymentTermId: current?.paymentTermId ?? null,
    }),
    ...(current?.shippingMethodId !== prior?.shippingMethodId && { shippingMethodId: current?.shippingMethodId ?? null }),
    ...(JSON.stringify(current?.freight) !== JSON.stringify(prior?.freight) && {
      freight: current?.freight ?? null,
    }),
    ...(refreshPayment && { refreshPaymentConditions: true }),
    ...(Object.keys(deliveryDetails).length > 0 && { deliveryDetails }),
  };
}
