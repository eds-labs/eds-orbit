import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  defaultSalesDocumentAddress,
  type SalesDocumentAddress,
  type SalesDocumentAddressSnapshot,
} from "../../../../../packages/schemas/src/sales-document-addresses.ts";
import {
  salesOrderDraftAddress,
  salesOrderDraftCurrency,
  type SalesOrderDraftAddress,
  type SalesOrderDraftCustomerDefaults,
  type SalesOrderDraftSnapshot,
  type SalesOrderDraftTerms,
  type SalesOrderDraftTermsInput,
} from "../../../../../packages/schemas/src/sales-order-draft.ts";
import { DomainError } from "../../shared.ts";
import {
  requireCommercialPartner,
  salesPartnerDocumentAddressProjection,
} from "../crm/contract.ts";
import { offerContentLanguages } from "../inventory/contract.ts";
import { selectOfferPaymentConditions } from "./customer-conditions.ts";
import { configuredDeliveryDefaults, resolveSalesShippingMethod } from "./delivery-details.ts";
import { requireModule } from "./gate.ts";

export async function readOrderDraftCustomer(tx: DbTx, s: Scope, id: string) {
  const profile = await tx.salesCustomerProfile.findFirst({
    where: { workspaceId: s.workspaceId, projectId: s.projectId, id },
    select: {
      partnerId: true,
      active: true,
      version: true,
      defaultCurrency: true,
      defaultPaymentMethodId: true,
      defaultPaymentTermId: true,
      deliveryTerms: true,
      dispatchInstructions: true,
    },
  });
  if (!profile) throw new DomainError("NOT_FOUND", 404);
  if (!profile.active) throw new DomainError("CUSTOMER_PROFILE_ARCHIVED", 409);
  const partner = await requireCommercialPartner(tx, s, profile.partnerId);
  return { profile, partner };
}

function draftAddress(address: SalesDocumentAddress | undefined) {
  if (!address) return;
  const { street, houseNumber, extra, postalCode, city, region, countryCode } =
    address;
  return salesOrderDraftAddress.safeParse({
    street,
    postalCode,
    city,
    countryCode,
    houseNumber: houseNumber ?? undefined,
    extra: extra ?? undefined,
    region: region ?? undefined,
  }).data;
}

async function availableDefaultCondition(
  tx: DbTx,
  s: Scope,
  id: string | null,
  kind: "method" | "term",
) {
  if (!id) return;
  try {
    return await selectOfferPaymentConditions(
      tx,
      s,
      kind === "method" ? { methodId: id } : { termId: id },
    );
  } catch (error) {
    if (
      error instanceof DomainError &&
      (error.status === 404 || error.code === "PAYMENT_CONDITION_UNAVAILABLE")
    )
      return;
    throw error;
  }
}

/** Project-scoped suggestions. The CRM master and saved drafts are never changed here. */
export async function getOrderDraftCustomerDefaults(
  tx: DbTx,
  s: Scope,
  customerId: string,
): Promise<SalesOrderDraftCustomerDefaults> {
  await requireModule(tx, s);
  const { profile, partner } = await readOrderDraftCustomer(tx, s, customerId);
  const directory = await salesPartnerDocumentAddressProjection(
    tx,
    s,
    partner.id,
  );
  const { defaultLanguage } = await offerContentLanguages(tx, s);
  const method = await availableDefaultCondition(
    tx,
    s,
    profile.defaultPaymentMethodId,
    "method",
  );
  const term = await availableDefaultCondition(
    tx,
    s,
    profile.defaultPaymentTermId,
    "term",
  );
  const defaults = configuredDeliveryDefaults(profile);
  const address = draftAddress(
    defaultSalesDocumentAddress(directory.items, "billing"),
  );
  const shipping = draftAddress(
    defaultSalesDocumentAddress(directory.items, "shipping"),
  );
  const currency = salesOrderDraftCurrency.safeParse(
    profile.defaultCurrency,
  ).data;
  return {
    ...(address && { address }),
    ...(currency && { currency }),
    terms: {
      contentLanguage: defaultLanguage,
      ...(shipping
        ? { shippingAddress: shipping }
        : address
          ? { shippingAddress: "billing" }
          : {}),
      ...((method || term) && { paymentConditions: { ...method, ...term } }),
      ...(defaults && {
        deliveryDetails: {
          deliveryTerms: defaults.deliveryTerms,
          dispatchInstructions: defaults.dispatchInstructions,
        },
      }),
    },
  };
}

export async function resolveOrderDraftTerms(
  tx: DbTx,
  s: Scope,
  input: SalesOrderDraftTermsInput | undefined,
  previous?: SalesOrderDraftTerms,
): Promise<SalesOrderDraftTerms | undefined> {
  if (!input) return previous;
  const {
    contentLanguage,
    freight,
    shippingAddress,
    paymentMethodId,
    paymentTermId,
    deliveryDetails,
    shippingMethodId,
    refreshPaymentConditions,
  } = input;
  if (contentLanguage && contentLanguage !== previous?.contentLanguage) {
    const { languages } = await offerContentLanguages(tx, s);
    if (!languages.includes(contentLanguage))
      throw new DomainError("CONTENT_LANGUAGE_DISABLED", 400);
  }
  const savedMethod = previous?.paymentConditions?.method;
  const savedTerm = previous?.paymentConditions?.term;
  const methodId =
    paymentMethodId === undefined ? savedMethod?.id : paymentMethodId;
  const termId = paymentTermId === undefined ? savedTerm?.id : paymentTermId;
  const resolveMethod = Boolean(
    methodId && (refreshPaymentConditions || methodId !== savedMethod?.id),
  );
  const resolveTerm = Boolean(
    termId && (refreshPaymentConditions || termId !== savedTerm?.id),
  );
  const selected =
    resolveMethod || resolveTerm
      ? await selectOfferPaymentConditions(tx, s, {
          methodId: resolveMethod ? methodId! : undefined,
          termId: resolveTerm ? termId! : undefined,
        })
      : undefined;
  const method = methodId ? (selected?.method ?? savedMethod) : undefined;
  const term = termId ? (selected?.term ?? savedTerm) : undefined;
  const paymentConditions =
    method || term
      ? { ...(method && { method }), ...(term && { term }) }
      : undefined;
  const shippingMethod = await resolveSalesShippingMethod(
    tx, s, shippingMethodId, previous?.deliveryDetails?.shippingMethod,
  );
  const delivery = deliveryDetails || shippingMethodId !== undefined
    ? {
        deliveryTerms: previous?.deliveryDetails?.deliveryTerms ?? null,
        dispatchInstructions:
          previous?.deliveryDetails?.dispatchInstructions ?? null,
        ...deliveryDetails,
        ...(shippingMethod !== undefined && { shippingMethod }),
      }
    : previous?.deliveryDetails;
  const language =
    contentLanguage === undefined ? previous?.contentLanguage : contentLanguage;
  const shipping =
    shippingAddress === undefined ? previous?.shippingAddress : shippingAddress;
  return {
    ...(language && { contentLanguage: language }),
    ...(freight !== undefined ? { freight } : previous?.freight !== undefined ? { freight: previous.freight } : {}),
    ...(shipping !== undefined && { shippingAddress: shipping }),
    ...(paymentConditions && { paymentConditions }),
    ...(delivery && { deliveryDetails: delivery }),
  };
}

export function orderDraftDocumentAddresses(
  orderId: string,
  draft: SalesOrderDraftSnapshot,
) {
  if (!draft.terms) return;
  function freeze(
    kind: "billing" | "shipping",
    address: SalesOrderDraftAddress,
  ): SalesDocumentAddressSnapshot {
    return {
      id: orderId,
      name: draft.customerName,
      kind,
      label: null,
      ...address,
      houseNumber: address.houseNumber ?? null,
      extra: address.extra ?? null,
      region: address.region ?? null,
    };
  }
  const shipment = draft.terms.shippingAddress;
  return {
    billing: freeze("billing", draft.address),
    ...(shipment && {
      shipping: freeze(
        "shipping",
        shipment === "billing" ? draft.address : shipment,
      ),
    }),
  };
}
