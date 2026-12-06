import { parseAmount } from "../../../../../packages/money/src/index";
import { formText as t } from "@/platform/ui/action-form";
import type { selectedPaymentConditions } from "../../../../../packages/schemas/src/payment-conditions";
import type { SalesDocumentAddresses } from "../../../../../packages/schemas/src/sales-document-addresses";
import type { OfferContext } from "../../../../../packages/schemas/src/sales-offer-context";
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
  quantity: number;
  itemId?: string | null;
  articleId?: string | null;
  setLocation?: string;
  unitNet: string;
  taxBasisPoints: number;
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
  }>;
  nonstockArticles?: Array<{
    id: string;
    sku: string;
    name: string;
    unit?: string;
  }>;
  setArticles?: Array<{
    id: string;
    sku: string;
    name: string;
    locations: string[];
    unit?: string;
  }>;
  contentLanguages: { defaultLanguage: string; languages: string[] };
};

export type Text = { articleName?: string; salesDescription?: string | null };
export type DraftLine = {
  key: string;
  source: string;
  location: string;
  quantity: string;
  unitNet: string;
  tax: string;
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
  locations?: string[];
};
export type EditorContext = {
  base: string;
  language: string;
  L: Localize;
  choices: Choice[];
  categories: OfferContext["categories"];
  currency: string;
  decimals: number | undefined;
};

export const MAX_SALES_QUANTITY = 1_000_000;
export const MAX_OFFER_LINES = 100;
export const emptyTerms = {
  quantity: "",
  unitNet: "",
  tax: "",
  categoryId: "",
};
export const manual = (key: string): DraftLine => ({
  key,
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
    source,
    location: line.setLocation ?? "",
    quantity: String(line.quantity),
    unitNet: line.unitNet,
    tax: String(line.taxBasisPoints / 100),
    categoryId: line.categoryId ?? "",
    description: line.description,
    texts:
      source && line.articleName
        ? {
            [language]: {
              articleName: line.articleName,
              salesDescription: line.salesDescription ?? null,
            },
          }
        : {},
  };
}

export function catalogChoices(catalog: OfferCatalog, L: Localize): Choice[] {
  return [
    ...catalog.items.map((row) => ({
      value: `stock:${row.id}`,
      label: `${row.sku} · ${row.variant} · ${row.location}`,
      unit: row.unit,
    })),
    ...(catalog.setArticles ?? []).map((row) => ({
      value: `bundle:${row.id}`,
      label: `${row.sku} · ${row.name} (${L("Handelsset", "Bundle")})`,
      unit: row.unit,
      locations: row.locations,
    })),
    ...(catalog.nonstockArticles ?? []).map((row) => ({
      value: `article:${row.id}`,
      label: `${row.sku} · ${row.name} (${L("ohne Bestand", "nonstock")})`,
      unit: row.unit,
    })),
  ];
}

export function getChoice(line: DraftLine, choices: Choice[]) {
  return choices.find(({ value }) => value === line.source);
}

export function isBundle(line: DraftLine) {
  return line.source.startsWith("bundle:");
}

export function validTerms(line: DraftLine, decimals: number | undefined) {
  const quantity = Number(line.quantity);
  const tax = Number(line.tax);
  if (
    decimals === undefined ||
    !Number.isInteger(quantity) ||
    quantity <= 0 ||
    quantity > MAX_SALES_QUANTITY ||
    !line.tax ||
    !Number.isFinite(tax) ||
    tax < 0 ||
    tax > 100 ||
    Math.abs(Math.round(tax * 100) - tax * 100) > 1e-8
  )
    return false;
  try {
    return parseAmount(line.unitNet, decimals) > 0n;
  } catch {
    return false;
  }
}

export function snapshotLine(
  form: FormData,
  line: DraftLine,
  { L, decimals }: EditorContext,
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
  if (!validTerms(line, decimals)) {
    throw new Error(
      L(
        "Gib für jede Position Menge, Nettopreis und Steuersatz ein.",
        "Enter the quantity, net price and tax rate for each line.",
      ),
    );
  }
  return {
    ...(reference ?? {}),
    ...(isBundle(line) ? { setLocation: line.location } : {}),
    quantity: Number(line.quantity),
    unitNet: line.unitNet.trim(),
    taxBasisPoints: Math.round(Number(line.tax) * 100),
    categoryId: line.categoryId || null,
    ...(reference
      ? {
          articleName,
          salesDescription:
            t(form, `${line.key}-null-description`) === "1"
              ? null
              : t(form, `${line.key}-description`),
        }
      : { description: line.description }),
  };
}

export function operationKey(lineKey: string, selection: SuggestedSelection) {
  return JSON.stringify([lineKey, selection.source, selection.location]);
}
