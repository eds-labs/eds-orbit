import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesTaxPreviewInput,
  type SalesLineTaxEvidence,
  type SalesTaxContext,
} from "../../../../../packages/schemas/src/sales-tax.ts";
import { DomainError } from "../../shared.ts";
import {
  assertOfferReferences,
  resolveTaxClassRate,
  salesPricingArticles,
  type PricingArticle,
} from "../inventory/contract.ts";
import {
  assertManagedTaxJurisdiction,
  previewExemptSalesTax,
} from "./cross-border-tax.ts";
import { offerCustomerPartnerId } from "./offer-customer.ts";

type Destination = { country: string; kind: "delivery" | "pickup" | "service" };
type TaxLine = {
  articleId?: string | null | undefined;
  itemId?: string | null | undefined;
  taxBasisPoints: number;
  taxEvidence?: SalesLineTaxEvidence | undefined;
};
type TaxInput = {
  taxContext?: SalesTaxContext | null | undefined;
  partnerId: string;
  businessType: string;
  destination?: Destination | undefined;
};

export async function resolveDocumentTaxes<Line extends TaxLine>(
  tx: DbTx,
  s: Scope,
  { taxContext, partnerId, businessType, destination }: TaxInput,
  lines: readonly Line[],
): Promise<(Line & { taxEvidence?: SalesLineTaxEvidence })[]> {
  const cleanLines = lines.map((line) => {
    const { taxEvidence: _previous, ...fields } = line;
    return fields as Line;
  });
  if (!taxContext) return cleanLines;
  const references = cleanLines.map(({ itemId, articleId }) =>
    itemId
      ? { itemId: itemId.toLowerCase() }
      : articleId
        ? { articleId: articleId.toLowerCase() }
        : null,
  );
  const treatment = taxContext.treatment ?? "taxable";
  const evidence = {
    countryCode: taxContext.countryCode,
    on: taxContext.on,
    treatment,
  };
  if (treatment !== "taxable") {
    const goods = references.filter((reference) => reference !== null);
    if (!goods.length || goods.length !== lines.length)
      throw new DomainError("SALES_TAX_EXEMPT_GOODS_REQUIRED", 422);
    const types = await assertOfferReferences(tx, s, goods, "accept");
    if (types.some((type) => type !== "stock" && type !== "bundle"))
      throw new DomainError("SALES_TAX_EXEMPT_GOODS_REQUIRED", 422);
    const { status } = await previewExemptSalesTax(tx, s, {
      taxContext,
      partnerId,
      businessType,
      destination,
    });
    return cleanLines.map((line) => ({
      ...line,
      taxBasisPoints: status === "missing" ? line.taxBasisPoints : 0,
      taxEvidence: {
        ...evidence,
        status,
        basisPoints: status === "missing" ? line.taxBasisPoints : 0,
      },
    }));
  }

  if (taxContext.dispatchCountry && destination)
    assertManagedTaxJurisdiction({
      origin: taxContext.dispatchCountry,
      destination: destination.country,
      taxCountry: taxContext.countryCode,
      kind: destination.kind,
      businessType,
    });

  const catalogReferences = references.filter(
    (reference) => reference !== null,
  );
  const articles: (PricingArticle | null)[] = [];
  for (let index = 0; index < catalogReferences.length; index += 50) {
    articles.push(
      ...(await salesPricingArticles(
        tx,
        s,
        catalogReferences.slice(index, index + 50),
      )),
    );
  }
  const rates = new Map<
    string,
    Awaited<ReturnType<typeof resolveTaxClassRate>>
  >();
  for (const { taxClassId } of articles.filter((article) => article !== null)) {
    if (taxClassId && !rates.has(taxClassId))
      rates.set(
        taxClassId,
        await resolveTaxClassRate(tx, s, {
          taxClassId,
          countryCode: taxContext.countryCode,
          on: taxContext.on,
        }),
      );
  }
  let index = 0;
  return cleanLines.map((line, position) => {
    if (!references[position]) return line;
    const classId = articles[index++]?.taxClassId;
    const rate = classId ? rates.get(classId) : undefined;
    if (!rate)
      return {
        ...line,
        taxEvidence: {
          ...evidence,
          status: "missing",
          basisPoints: line.taxBasisPoints,
          ...(classId && { classId }),
        },
      };
    return {
      ...line,
      taxBasisPoints: rate.basisPoints,
      taxEvidence: {
        ...evidence,
        basisPoints: rate.basisPoints,
        classId: rate.taxClassId,
        rateId: rate.rateId,
        status: "resolved",
      },
    };
  });
}

export function assertDocumentTaxReady(
  saved: readonly TaxLine[],
  current = saved,
) {
  for (const [index, line] of current.entries()) {
    const tax = line.taxEvidence;
    if (tax?.status === "missing")
      throw new DomainError(
        tax.treatment === "taxable"
          ? "SALES_TAX_RATE_MISSING"
          : "SALES_TAX_EXEMPT_VAT_ID_REQUIRED",
        422,
      );
    const previous = saved[index]?.taxEvidence;
    if (
      tax?.treatment === "taxable" &&
      (tax.rateId !== previous?.rateId ||
        tax.basisPoints !== previous?.basisPoints)
    )
      throw new DomainError("SALES_TAX_REVIEW_REQUIRED", 409);
  }
}

export async function previewDocumentTax(tx: DbTx, s: Scope, raw: unknown) {
  const { taxContext, reference, businessType, destination, lines } =
    salesTaxPreviewInput.parse(raw);
  const partnerId = await offerCustomerPartnerId(tx, s, reference);
  const profile = businessType
    ? null
    : await tx.salesCustomerProfile.findFirst({
        where: {
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          partnerId,
        },
        select: { defaultBusinessType: true },
      });
  return {
    lines: (
      await resolveDocumentTaxes(
        tx,
        s,
        {
          taxContext,
          partnerId,
          businessType: businessType ?? profile?.defaultBusinessType ?? "B2B",
          destination,
        },
        lines,
      )
    ).map(({ id, taxBasisPoints, taxEvidence }) => ({
      id,
      taxBasisPoints,
      taxEvidence,
    })),
  };
}
