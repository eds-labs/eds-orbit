import type {
  SalesPositionUnitOption,
  SalesQuantitySnapshot,
} from "./sales-position-unit";
import {
  parsePositionTerms,
  type SalesQuantity,
} from "./sales-position-values";
import { formText as t } from "@/platform/ui/action-form";
import type { selectedPaymentConditions } from "../../../../../packages/schemas/src/payment-conditions";
import type { SalesDeliveryDetails } from "../../../../../packages/schemas/src/sales-delivery-details";
import type { SalesDocumentAddresses } from "../../../../../packages/schemas/src/sales-document-addresses";
import type { OfferContext } from "../../../../../packages/schemas/src/sales-offer-context";
import type { SalesOfferStatus } from "../../../../../packages/schemas/src/sales-offer-list";
import type { z } from "zod";
import {
  offerReference,
  type Localize,
  type SuggestedSelection,
} from "./offer-suggestions";

export type LineText = {
  description: string;
  articleName?: string | null;
  salesDescription?: string | null;
};

type StoredLine = LineText & {
  id?: string;
  quantity: SalesQuantity;
  itemId?: string | null;
  articleId?: string | null;
  setLocation?: string;
  unitNet: string;
  unit?: string;
  unitCode?: string;
  unitSnapshot?: SalesQuantitySnapshot;
  taxBasisPoints: number;
  discountBasisPoints?: number;
  priceSource?: "manual";
  localizedTexts?: Record<string, Text>;
  categoryId?: string | null;
};

export type Destination = {
  kind: "delivery" | "pickup" | "service";
  country: string;
};

export type Offer = {
  id: string;
  companyId: string;
  externalKey: string;
  revision: number;
  acceptedAt: string | null;
  validThrough?: string | null;
  deliveryDetails?: SalesDeliveryDetails | null;
  status?: SalesOfferStatus;
  isCurrentRevision?: boolean;
  snapshot: {
    recipient: { name: string; address: string; country: string };
    destination?: Destination;
    currency: string;
    businessType: string;
    paymentConditions?: z.infer<typeof selectedPaymentConditions>;
    documentAddresses?: SalesDocumentAddresses;
    contentLanguage?: string;
    lines: StoredLine[];
  };
};

export type { OfferContext } from "../../../../../packages/schemas/src/sales-offer-context";

type CustomerChoice = {
  key: string;
  name: string;
  number: string | null;
  reference: { customerId: string } | { companyId: string };
};

function nativeCustomerChoice(
  customer: OfferContext["customers"][number],
): CustomerChoice {
  return {
    key: `customer:${customer.customerId}`,
    name: customer.name,
    number: customer.formattedNumber ?? String(customer.number),
    reference: { customerId: customer.customerId },
  };
}

export function offerCustomerChoices(
  context: OfferContext | null,
): CustomerChoice[] {
  const companies = context?.companies ?? [];
  const customers = context?.customers ?? [];
  const linkedCustomers = new Map(
    customers.map((customer) => [customer.companyId, customer]),
  );
  return [
    ...companies.map((company) => {
      const customer = linkedCustomers.get(company.id);
      return customer
        ? nativeCustomerChoice(customer)
        : {
            key: `company:${company.id}`,
            name: company.name,
            number: null,
            reference: { companyId: company.id },
          };
    }),
    ...customers
      .filter(({ companyId }) => !companyId)
      .map(nativeCustomerChoice),
  ];
}

export type OfferCatalog = {
  items: Array<{
    id: string;
    sku: string;
    variant: string;
    location: string;
    unit?: string;
    baseUnitCode?: string;
    units?: SalesPositionUnitOption[];
  }>;
  nonstockArticles?: Array<{
    id: string;
    sku: string;
    name: string;
    unit?: string;
    baseUnitCode?: string;
    units?: SalesPositionUnitOption[];
  }>;
  setArticles?: Array<{
    id: string;
    sku: string;
    name: string;
    locations: string[];
    unit?: string;
    baseUnitCode?: string;
    units?: SalesPositionUnitOption[];
  }>;
  contentLanguages: { defaultLanguage: string; languages: string[] };
};

export type Text = { articleName?: string; salesDescription?: string | null };
export type DraftLine = {
  key: string;
  id: string;
  source: string;
  location: string;
  quantity: string;
  unitNet: string;
  unit: string;
  unitCode?: string;
  tax: string;
  discount: string;
  discountChanged?: boolean;
  priceSource?: "manual";
  categoryId: string;
  description: string;
  texts: Record<string, Text>;
  suggestion?: SuggestedSelection;
  operation?: string;
};
type Choice = {
  value: string;
  label: string;
  unit?: string;
  baseUnitCode?: string;
  units?: SalesPositionUnitOption[];
  locations?: string[];
  stockLocation?: string;
};
export type EditorContext = {
  base: string;
  language: string;
  L: Localize;
  locale: import("@/lib/i18n").Locale;
  choices: Choice[];
  locations?: readonly string[];
  categories: OfferContext["categories"];
  currency: string;
  decimals: number | undefined;
};

export const MAX_OFFER_LINES = 100;
export const emptyTerms = {
  quantity: "",
  unitNet: "",
  unit: "",
  unitCode: undefined,
  tax: "",
  discount: "",
  discountChanged: undefined,
  priceSource: undefined,
  categoryId: "",
};
export const manual = (key: string): DraftLine => ({
  key,
  id: crypto.randomUUID(),
  source: "",
  location: "",
  description: "",
  texts: {},
  ...emptyTerms,
});

export function restoreLine(
  line: StoredLine,
  index: number,
  language: string,
): DraftLine {
  const source = line.itemId
    ? `stock:${line.itemId}`
    : line.articleId
      ? `${line.setLocation ? "bundle" : "article"}:${line.articleId}`
      : "";
  return {
    key: `line-${index}`,
    id: line.id ?? crypto.randomUUID(),
    source,
    location: line.setLocation ?? "",
    quantity: String(line.quantity),
    unitNet: line.unitNet,
    unit: line.unit ?? line.unitSnapshot?.unitCode ?? "",
    unitCode: line.unitCode,
    tax: String(line.taxBasisPoints / 100),
    discount:
      line.discountBasisPoints === undefined
        ? ""
        : String(line.discountBasisPoints / 100),
    priceSource: line.priceSource,
    categoryId: line.categoryId ?? "",
    description: line.description,
    texts: {
      ...line.localizedTexts,
      ...(source &&
        line.articleName && {
          [language]: {
            ...line.localizedTexts?.[language],
            articleName: line.articleName,
            salesDescription: line.salesDescription ?? null,
          },
        }),
    },
  };
}

export function catalogChoices(
  catalog: Pick<OfferCatalog, "items" | "nonstockArticles" | "setArticles">,
  L: Localize,
): Choice[] {
  return [
    ...catalog.items.map((row) => ({
      value: `stock:${row.id}`,
      label: `${row.sku} · ${row.variant} · ${row.location}`,
      unit: row.unit,
      stockLocation: row.location,
      baseUnitCode: row.baseUnitCode,
      units: row.units,
    })),
    ...(catalog.setArticles ?? []).map((row) => ({
      value: `bundle:${row.id}`,
      label: `${row.sku} · ${row.name} (${L("Handelsset", "Bundle")})`,
      unit: row.unit,
      baseUnitCode: row.baseUnitCode,
      units: row.units,
      locations: row.locations,
    })),
    ...(catalog.nonstockArticles ?? []).map((row) => ({
      value: `article:${row.id}`,
      label: `${row.sku} · ${row.name} (${L("ohne Bestand", "nonstock")})`,
      unit: row.unit,
      baseUnitCode: row.baseUnitCode,
      units: row.units,
    })),
  ];
}

export function getChoice(line: DraftLine, choices: Choice[]) {
  return choices.find(({ value }) => value === line.source);
}

export function isBundle(line: DraftLine) {
  return line.source.startsWith("bundle:");
}

export function offerPositionTerms(
  line: DraftLine,
  decimals: number | undefined,
) {
  return parsePositionTerms(
    {
      quantity: line.quantity,
      unitNet: line.unitNet,
      taxRate: line.tax,
      discount:
        line.discount.trim() || (line.discountChanged ? "0" : undefined),
    },
    decimals,
  );
}

export function validTerms(line: DraftLine, decimals: number | undefined) {
  return Boolean(offerPositionTerms(line, decimals));
}

export function positionQuoteReference(line: {
  id: string;
  source: string;
  location: string;
  unit?: string;
  unitCode?: string;
}) {
  const reference = offerReference(line.source);
  const unit = line.unit?.trim();
  return {
    id: line.id,
    ...(reference ?? {}),
    ...(line.source.startsWith("bundle:") &&
      line.location && {
        setLocation: line.location,
      }),
    ...(unit && { unit }),
    ...(line.unitCode && { unitCode: line.unitCode }),
  };
}

export function snapshotLine(
  form: FormData,
  line: DraftLine,
  { L, decimals, choices, language }: EditorContext,
) {
  const reference = offerReference(line.source);
  const articleName = t(form, `${line.key}-name`);
  if (reference && !articleName.trim()) {
    throw new Error(
      L("Lade zuerst die Artikeltexte.", "Load the item texts first."),
    );
  }
  if (isBundle(line) && !line.location) {
    throw new Error(
      L(
        "Wähle einen Lagerort für das Handelsset.",
        "Choose a stock location for the bundle.",
      ),
    );
  }
  if (!reference && !line.description.trim()) {
    throw new Error(
      L("Gib eine Leistungsbeschreibung ein.", "Enter a service description."),
    );
  }
  const terms = offerPositionTerms(line, decimals);
  if (!terms) {
    throw new Error(
      L(
        "Prüfe Menge, Nettopreis, Rabatt und Steuersatz je Position.",
        "Check the quantity, net price, discount and tax rate for each line.",
      ),
    );
  }
  const unit =
    line.unit.trim() || line.suggestion?.unit || getChoice(line, choices)?.unit;
  const salesDescription =
    t(form, `${line.key}-null-description`) === "1"
      ? null
      : t(form, `${line.key}-description`);
  const localizedTexts = Object.fromEntries(
    Object.entries({
      ...line.texts,
      ...(reference &&
        language && { [language]: { articleName, salesDescription } }),
    }).filter(([key]) => key !== ""),
  );
  return {
    id: line.id,
    ...(reference ?? {}),
    ...(isBundle(line) ? { setLocation: line.location } : {}),
    ...terms,
    ...(unit && { unit }),
    ...(line.unitCode && { unitCode: line.unitCode }),
    ...(line.priceSource && { priceSource: line.priceSource }),
    categoryId: line.categoryId || null,
    ...(reference
      ? {
          articleName,
          salesDescription,
          ...(Object.keys(localizedTexts).length > 0 && { localizedTexts }),
        }
      : { description: line.description }),
  };
}

export function operationKey(lineKey: string, selection: SuggestedSelection) {
  return JSON.stringify([lineKey, selection.source, selection.location]);
}
