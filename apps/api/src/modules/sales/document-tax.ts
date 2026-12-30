import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesTaxContext,
  type SalesLineTaxEvidence,
  type SalesTaxContext,
} from "../../../../../packages/schemas/src/sales-tax.ts";
import { salesTaxAndFreightPreviewInput } from "../../../../../packages/schemas/src/sales-shipping-tax.ts";
import { salesLineAmounts } from "./line-amounts.ts";
import { allocateShippingTax } from "./shipping-tax.ts";
import { isErpCountryCode } from "../../../../../packages/module-contracts/src/countries.ts";
import { salesOrderConfirmationIssuer } from "../../../../../packages/schemas/src/sales-order-confirmation.ts";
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
  isEuVatCountry,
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

export async function shippingMethodDispatchCountry(
  tx: DbTx, s: Scope, shippingMethodId: string,
) {
  const scope = { projectId: s.projectId, workspaceId: s.workspaceId };
  const method = await tx.logisticsShippingMethod.findFirst({
    where: { ...scope, id: shippingMethodId, active: true },
    select: { senderProfileId: true },
  });
  const sender = method && await tx.logisticsSenderProfile.findFirst({
    where: { ...scope, id: method.senderProfileId, active: true },
    select: { address: true },
  });
  const address = sender?.address;
  if (address && typeof address === "object" && "country" in address &&
      typeof address.country === "string")
    return address.country;
}

export async function issuerDispatchCountry(
  tx: DbTx, { projectId, workspaceId }: Pick<Scope, "projectId" | "workspaceId">,
) {
  const release = await tx.financeIssuerRelease.findFirst({
    where: { projectId, workspaceId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { snapshot: true },
  });
  return salesOrderConfirmationIssuer.safeParse(release?.snapshot)
    .data?.address.country;
}

export async function automaticDocumentTaxContext(
  tx: DbTx,
  s: Scope,
  destination: Destination | undefined,
  businessType: string,
  shippingMethodId?: string | null,
): Promise<SalesTaxContext> {
  if (!destination || !isErpCountryCode(destination.country))
    throw new DomainError("SALES_TAX_DESTINATION_REQUIRED", 422);
  const dispatchCountry = shippingMethodId
    ? await shippingMethodDispatchCountry(tx, s, shippingMethodId)
    : await issuerDispatchCountry(tx, s);
  if (!dispatchCountry || !isErpCountryCode(dispatchCountry))
    throw new DomainError("SALES_TAX_DISPATCH_REQUIRED", 422);
  const countryCode = destination.kind === "pickup" ? dispatchCountry : destination.country;
  let treatment: SalesTaxContext["treatment"] = "taxable";
  if (destination.kind === "delivery" && dispatchCountry !== countryCode &&
      isEuVatCountry(dispatchCountry)) {
    if (!isEuVatCountry(countryCode)) treatment = "export";
    else if (businessType === "B2B") treatment = "intra_community";
  }
  return salesTaxContext.parse({
    countryCode,
    on: new Date().toISOString().slice(0, 10),
    treatment,
    dispatchCountry,
    automatic: true,
  });
}

/** Check the live route while retaining the historical valuation date. */
export async function assertAutomaticDocumentTaxRoute(
  tx: DbTx,
  s: Scope,
  saved: SalesTaxContext,
  destination: Destination | undefined,
  businessType: string,
  shippingMethodId?: string | null,
) {
  if (!saved.automatic) return;
  const current = await automaticDocumentTaxContext(
    tx, s, destination, businessType, shippingMethodId,
  );
  if (current.dispatchCountry !== saved.dispatchCountry ||
      current.countryCode !== saved.countryCode ||
      current.treatment !== saved.treatment)
    throw new DomainError("SALES_TAX_REVIEW_REQUIRED", 409);
}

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
      destination: taxContext.automatic && destination.kind === "pickup"
        ? taxContext.dispatchCountry
        : destination.country,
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
    const reference = references[position];
    if (!reference && !taxContext.automatic) return line;
    const classId = reference ? articles[index++]?.taxClassId : undefined;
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
  const { taxContext, reference, businessType, destination: requestedDestination, shippingMethodId, lines, freight } =
    salesTaxAndFreightPreviewInput.parse(raw);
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
  const effectiveBusinessType = businessType ?? profile?.defaultBusinessType ?? "B2B";
  let destination: Destination | undefined;
  if (requestedDestination) {
    let kind = requestedDestination.kind;
    if (!kind) {
      const references = lines.flatMap<{ itemId: string } | { articleId: string }>(
        ({ itemId, articleId }) => itemId ? [{ itemId }] : articleId ? [{ articleId }] : [],
      );
      const types = await assertOfferReferences(tx, s, references, "accept");
      kind = types.some((type) => type === "stock" || type === "bundle") ? "delivery" : "service";
    }
    destination = { country: requestedDestination.country, kind };
  }
  const context = taxContext ?? await automaticDocumentTaxContext(
    tx, s, destination, effectiveBusinessType, shippingMethodId,
  );
  const resolved = await resolveDocumentTaxes(
    tx, s,
    { taxContext: context, partnerId, businessType: effectiveBusinessType, destination },
    lines,
  );
  let freightTax;
  if (freight) {
    const { goods, ...price } = freight;
    const sources = new Map(resolved.map((line) => [line.id, line]));
    const references = goods.flatMap<{ itemId: string } | { articleId: string }>(
      ({ lineId }) => {
        const source = sources.get(lineId);
        return source?.itemId ? [{ itemId: source.itemId }]
          : source?.articleId ? [{ articleId: source.articleId }] : [];
      },
    );
    const physical = shippingMethodId && destination?.kind === "delivery" && sources.size === resolved.length &&
      references.length === goods.length && (await assertOfferReferences(tx, s, references, "accept"))
        .every((type) => type === "stock" || type === "bundle");
    freightTax = allocateShippingTax(price, physical ? goods.map((line) => {
      const source = sources.get(line.lineId)!;
      return {
        lineId: line.lineId,
        net: salesLineAmounts(price.currency, { ...line, taxBasisPoints: source.taxBasisPoints }).net,
        evidence: source.taxEvidence,
      };
    }) : []);
  }
  return {
    ...(!taxContext && { taxContext: context }),
    lines: resolved.map(({ id, taxBasisPoints, taxEvidence }) => ({ id, taxBasisPoints, taxEvidence })),
    ...(freightTax && { freight: freightTax }),
  };
}
