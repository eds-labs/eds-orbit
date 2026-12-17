import { randomUUID } from "node:crypto";
import { scoped } from "../packages/db/src/index.ts";

/** Synthetic native Sales and CRM records for one isolated browser workspace. */
export async function seedAp08Ux13(tenant: {
  workspaceId: string;
  projectId: string;
}) {
  return scoped(tenant.workspaceId, tenant.projectId, async (tx) => {
    const name = "UX13 Workshop Distribution GmbH";
    const partner = await tx.financeCounterparty.create({
      data: {
        ...tenant,
        id: randomUUID(),
        name,
        normalizedName: name.toLowerCase(),
        roles: ["customer"],
      },
    });
    const methodId = randomUUID();
    const termId = randomUUID();
    await tx.financePaymentCondition.createMany({
      data: [
        {
          ...tenant,
          id: methodId,
          kind: "method",
          code: "UX13-BANK",
          name: "Bank transfer",
        },
        {
          ...tenant,
          id: termId,
          kind: "term",
          code: "UX13-N30",
          name: "Net 30 days",
          dueDays: 30,
        },
      ],
    });
    const customer = await tx.salesCustomerProfile.create({
      data: {
        ...tenant,
        id: randomUUID(),
        partnerId: partner.id,
        number: 2,
        defaultCurrency: "USD",
        defaultPaymentMethodId: methodId,
        defaultPaymentTermId: termId,
        deliveryTerms: "Delivery by appointment",
        dispatchInstructions: "Use receiving entrance B",
      },
    });
    const billing = {
      street: "Workshop Accounts Avenue",
      houseNumber: "9",
      postalCode: "10115",
      city: "Berlin",
      countryCode: "DE",
    };
    const shipping = {
      street: "Receiving Park Lane",
      houseNumber: "24",
      postalCode: "20095",
      city: "Hamburg",
      countryCode: "DE",
    };
    await tx.businessPartnerAddress.createMany({
      data: [
        { ...billing, kind: "billing" },
        { ...shipping, kind: "shipping" },
        {
          ...shipping,
          kind: "shipping",
          audience: "inventory",
          city: "Restricted stock location",
        },
      ].map((address) => ({
        ...tenant,
        id: randomUUID(),
        partnerId: partner.id,
        audience: "crm",
        isDefault: true,
        ...address,
      })),
    });
    const noPrice = await tx.inventoryArticle.create({
      data: {
        ...tenant,
        id: randomUUID(),
        sku: "UX13-UNPRICED-KIT",
        name: "Unpriced Workshop Kit",
        unit: "piece",
        releasedAt: new Date(),
      },
    });
    await tx.inventoryArticleUnit.create({
      data: {
        ...tenant,
        articleId: noPrice.id,
        unitCode: "carton",
        roles: ["sale"],
        numerator: "10",
        denominator: "1",
      },
    });
    await tx.salesCustomerNumber.update({
      where: { projectId: tenant.projectId },
      data: { lastNumber: 2 },
    });
    return {
      customerId: customer.id,
      name,
      billing,
      shipping,
      methodId,
      termId,
      noPrice,
    };
  });
}
