import {
  localizePartnerContactStandard,
  partnerContactStudioView,
} from "./crm.ts";
import {
  partnerDetailStandardLayout,
  partnerDetailStudioView,
  partnerQuickEditStandardLayout,
  partnerQuickEditStudioView,
} from "./crm-partner.ts";
import {
  quickPartnerStandardLayout,
  quickPartnerStudioView,
} from "./crm-quick.ts";
import {
  articlePricingGroup,
  fullArticleStandardLayout,
  fullArticleStudioView,
} from "./inventory-full.ts";
import {
  quickArticleStandardLayout,
  quickArticleStudioView,
} from "./inventory-quick.ts";
import { dispatchQuickStandardLayout, dispatchQuickStudioView } from "./logistics-dispatch.ts";
import {
  logisticsReturnDetailStandardLayout,
  logisticsReturnDetailStudioView,
  logisticsReturnQuickStandardLayout,
  logisticsReturnQuickStudioView,
} from "./logistics-returns.ts";
import {
  supplierDetailStudioView,
  supplierQuickStudioView,
  supplierStandardLayout,
} from "./purchasing-supplier.ts";
import {
  customerDetailStandardLayout,
  customerDetailStudioView,
  customerQuickStandardLayout,
  customerQuickStudioView,
} from "./sales-customer.ts";
import {
  salesDeliveryDetailStandardLayout,
  salesDeliveryDetailStudioView,
  salesDeliveryQuickStandardLayout,
  salesDeliveryQuickStudioView,
} from "./sales-deliveries.ts";
import {
  salesInvoiceDetailDraftStandardLayout,
  salesInvoiceDetailStandardLayout,
  salesInvoiceDetailStudioView,
  salesInvoiceQuickDraftStandardLayout,
  salesInvoiceQuickStandardLayout,
  salesInvoiceQuickStudioView,
} from "./sales-invoices.ts";
import {
  salesOfferDetailStudioView,
  salesOfferDraftStandardLayout,
  salesOfferQuickDraftStandardLayout,
  salesOfferQuickStandardLayout,
  salesOfferQuickStudioView,
  salesOfferRecordStandardLayout,
} from "./sales-offer-editor.ts";
import {
  salesOrderConfirmationStandardLayout,
  salesOrderConfirmationStudioView,
} from "./sales-order-confirmation.ts";
import {
  salesOrderDetailStandardLayout,
  salesOrderDetailStudioView,
  salesOrderDraftStandardLayout,
  salesOrderQuickDraftStandardLayout,
  salesOrderQuickStandardLayout,
  salesOrderQuickStudioView,
} from "./sales-order-record.ts";
import {
  studioComponents,
  walkStudioNodes,
  type StudioLayout,
  type StudioNodeKind,
  type StudioText,
  type StudioTitleSource,
} from "./layout.ts";

type Locale = keyof StudioText;
type Standard = (locale: Locale) => StudioLayout;

// Index the same shipped layouts used by records and by profile starters.
const standards = new Map<string, readonly Standard[]>([
  [fullArticleStudioView.key, [fullArticleStandardLayout]],
  [dispatchQuickStudioView.key, [dispatchQuickStandardLayout]],
  [quickArticleStudioView.key, [quickArticleStandardLayout]],
  [
    partnerContactStudioView.key,
    [
      (locale) =>
        localizePartnerContactStandard(
          partnerContactStudioView.standardLayout,
          locale,
        ),
    ],
  ],
  [quickPartnerStudioView.key, [quickPartnerStandardLayout]],
  [partnerDetailStudioView.key, [partnerDetailStandardLayout]],
  [partnerQuickEditStudioView.key, [partnerQuickEditStandardLayout]],
  [customerDetailStudioView.key, [customerDetailStandardLayout]],
  [customerQuickStudioView.key, [customerQuickStandardLayout]],
  [
    salesOrderDetailStudioView.key,
    [salesOrderDetailStandardLayout, salesOrderDraftStandardLayout],
  ],
  [
    salesOrderQuickStudioView.key,
    [salesOrderQuickStandardLayout, salesOrderQuickDraftStandardLayout],
  ],
  [
    salesOfferDetailStudioView.key,
    [salesOfferRecordStandardLayout, salesOfferDraftStandardLayout],
  ],
  [
    salesOfferQuickStudioView.key,
    [salesOfferQuickStandardLayout, salesOfferQuickDraftStandardLayout],
  ],
  [
    salesOrderConfirmationStudioView.key,
    [salesOrderConfirmationStandardLayout],
  ],
  [salesDeliveryDetailStudioView.key, [salesDeliveryDetailStandardLayout]],
  [salesDeliveryQuickStudioView.key, [salesDeliveryQuickStandardLayout]],
  [
    salesInvoiceDetailStudioView.key,
    [salesInvoiceDetailStandardLayout, salesInvoiceDetailDraftStandardLayout],
  ],
  [
    salesInvoiceQuickStudioView.key,
    [salesInvoiceQuickStandardLayout, salesInvoiceQuickDraftStandardLayout],
  ],
  [logisticsReturnDetailStudioView.key, [logisticsReturnDetailStandardLayout]],
  [logisticsReturnQuickStudioView.key, [logisticsReturnQuickStandardLayout]],
  [
    supplierDetailStudioView.key,
    [(locale) => supplierStandardLayout(locale, "detail")],
  ],
  [
    supplierQuickStudioView.key,
    [(locale) => supplierStandardLayout(locale, "quick")],
  ],
]);

const defaultTitles = new Map(
  studioComponents.map(({ kind, label }) => [kind, label]),
);
type RegisteredTitle = { kind: StudioNodeKind; text: StudioText };
const knownTitles = new Map<string, Map<string, RegisteredTitle[]>>();
const articlePricingIds = new Set(
  [...walkStudioNodes([articlePricingGroup("en")])].flatMap(({ node }) =>
    "title" in node ? [node.id] : [],
  ),
);
const supplementaryArticleTitles = new Map<string, StudioText>([
  ["article-layout", { de: "Artikeldetails", en: "Article details" }],
  [
    "article-additional-sections",
    { de: "Weitere Artikelbereiche", en: "More article sections" },
  ],
]);
const legacyArticlePricingTitles = new Map<string, StudioText>([
  [
    "pricing-group",
    { de: "Preise und Kalkulation", en: "Prices and calculation" },
  ],
  [
    "pricing-sales",
    {
      de: "Verkaufspreislisten und Staffeln",
      en: "Sales price lists and tiers",
    },
  ],
]);
const puckDefaultTitleKinds = new Set<StudioNodeKind>([
  "navItem",
  "navHeading",
  "navGroup",
  "tab",
  "heading",
]);
const puckIdSuffix = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const overviewTab = { de: "Übersicht", en: "Overview" };

function titles(viewKey: string) {
  const cached = knownTitles.get(viewKey);
  if (cached) return cached;
  const indexed = new Map<string, RegisteredTitle[]>();
  for (const standard of standards.get(viewKey) ?? []) {
    const german = new Map(
      [...walkStudioNodes(standard("de").nodes)].flatMap(({ node }) =>
        "title" in node && node.title ? [[node.id, node.title] as const] : [],
      ),
    );
    for (const { node } of walkStudioNodes(standard("en").nodes)) {
      const de = german.get(node.id);
      if (!de || !("title" in node) || !node.title) continue;
      const variants = indexed.get(node.id) ?? [];
      variants.push({ kind: node.kind, text: { de, en: node.title } });
      indexed.set(node.id, variants);
    }
  }
  knownTitles.set(viewKey, indexed);
  return indexed;
}

type TitledPlacement = {
  id: string;
  kind: StudioNodeKind;
  title?: string;
  titleSource?: StudioTitleSource;
};

function matches(pair: StudioText, title: string) {
  return pair.en === title || pair.de === title;
}

function compatibleKind(
  kind: StudioNodeKind,
  standard: StudioNodeKind,
  articlePricing: boolean,
) {
  if (kind === standard) return true;
  if (standard === "tab" && kind === "navItem") return true;
  if (standard === "tabContent" && kind === "section") return true;
  if (
    standard === "navItem" &&
    (kind === "tab" || (articlePricing && kind === "collapse"))
  )
    return true;
  return articlePricing && standard === "navGroup" && kind === "section";
}

/** Resolve display text only. Stored layouts remain the source for edits and revision comparisons. */
export function studioPlacementTitle(
  viewKey: string | undefined,
  node: TitledPlacement,
  locale: Locale,
): string | undefined {
  const title = node.title;
  if (!title || node.titleSource === "custom") return title;
  const component = defaultTitles.get(node.kind);
  if (node.titleSource === "component" && component) return component[locale];

  const puckPrefix = `layout-${node.kind}-`;
  if (
    component &&
    puckDefaultTitleKinds.has(node.kind) &&
    node.id.startsWith(puckPrefix) &&
    puckIdSuffix.test(node.id.slice(puckPrefix.length)) &&
    matches(component, title)
  )
    return component[locale];

  let id = node.id;
  const articleDetail = viewKey === fullArticleStudioView.key;
  if (articleDetail) {
    // Older price insertions add a numeric suffix only when the default ID was already taken.
    const baseId = id.replace(/-[1-9]\d*$/, "");
    if (articlePricingIds.has(baseId) || supplementaryArticleTitles.has(baseId))
      id = baseId;
    const supplement = supplementaryArticleTitles.get(id);
    if (supplement && matches(supplement, title)) return supplement[locale];
  }
  const legacy = articleDetail ? legacyArticlePricingTitles.get(id) : undefined;
  const translations = new Set(
    (viewKey ? (titles(viewKey).get(id) ?? []) : [])
      .filter(
        ({ kind, text }) =>
          compatibleKind(
            node.kind,
            kind,
            articleDetail && articlePricingIds.has(id),
          ) &&
          (matches(text, title) || (legacy && matches(legacy, title))),
      )
      .map(({ text }) => text[locale]),
  );
  if (translations.size === 1) return translations.values().next().value;
  if (
    (node.kind === "tab" || node.kind === "navItem") &&
    /^tab-\d+$/.test(id) &&
    matches(overviewTab, title)
  )
    return overviewTab[locale];
  return title;
}
