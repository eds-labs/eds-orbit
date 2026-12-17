/** Synthetic search cases, scoped to the isolated AP08 browser database. */
import { randomUUID } from "node:crypto";
import { scoped } from "../packages/db/src/index.ts";

type Tenant = { workspaceId: string; projectId: string };

export async function seedAp08Search(
  tenant: Tenant,
  sibling: Tenant,
  userId: string,
) {
  const size = 1_024;
  const releasedAt = new Date();
  const article = (sku: string, name: string, unit = "piece") => ({
    ...tenant,
    id: randomUUID(),
    sku,
    name,
    unit,
    releasedAt,
  });
  const unassigned = {
    ...article("UX11-MOUNT-204", "Mounting bracket ohne Lagerort"),
    ean: "4006381333931",
    manufacturerPartNumber: "HAN-MOUNT-204",
  };
  const zero = article("UX11-VARIANT-ZERO", "Workshop plate · Red");
  const available = article("UX11-VARIANT-AVAILABLE", "Workshop plate · Blue");
  const service = {
    ...article("UX11-SERVICE", "Installation service", "h"),
    articleType: "service",
    stockMode: "none",
  };
  const blocked = {
    ...article("UX11-BLOCKED", "Article blocked for sale"),
    salesEnabled: false,
  };
  const set = {
    ...article("UX11-SET", "Unallocated workshop kit"),
    articleType: "bundle",
    stockMode: "none",
    purchasingEnabled: false,
    baseUnitCode: "piece",
  };
  const foreign = {
    ...article("UX11-FOREIGN", "Article from the sibling project"),
    ...sibling,
  };
  const alternate = "ALT-MOUNT-204";
  const customers = Array.from({ length: size }, (_, index) => {
    const number = index + 2;
    const name = `UX11 Search Company ${String(number).padStart(4, "0")} GmbH`;
    const city = number === size + 1 ? "Wuppertal" : "Berlin";
    return {
      name,
      city,
      number,
      customerId: randomUUID(),
      partnerId: randomUUID(),
    };
  });
  const customer = customers.at(-1)!;
  await scoped(tenant.workspaceId, tenant.projectId, async (tx) => {
    await tx.inventoryUnit.create({
      data: {
        ...tenant,
        code: "piece",
        label: "Piece",
        dimension: "count",
        factorNumerator: "1",
        factorDenominator: "1",
      },
    });
    const taxClass = await tx.erpTaxClass.create({
      data: {
        ...tenant,
        id: randomUUID(),
        code: "UX11",
        name: "Synthetic search tax",
      },
    });
    await tx.inventoryArticle.createMany({
      data: [
        ...Array.from({ length: size }, (_, index) =>
          article(
            `UX11-BULK-${String(index + 1).padStart(4, "0")}`,
            `Synthetic search part ${index + 1}`,
          ),
        ),
        unassigned,
        zero,
        available,
        service,
        blocked,
        set,
      ].map((entry) => ({ ...entry, taxClassId: taxClass.id })),
    });
    await tx.inventoryArticleIdentifier.create({
      data: {
        ...tenant,
        id: randomUUID(),
        articleId: unassigned.id,
        kind: "alternate_sku",
        value: alternate,
      },
    });

    const attributeGroup = await tx.inventoryAttributeGroup.create({
      data: {
        ...tenant,
        id: randomUUID(),
        code: "UX11",
        name: "Synthetic search attributes",
      },
    });
    const attribute = await tx.inventoryAttributeDefinition.create({
      data: {
        ...tenant,
        id: randomUUID(),
        groupId: attributeGroup.id,
        code: "UX11-COLOR",
        name: "Color",
        kind: "single",
        variantAxis: true,
      },
    });
    const group = await tx.inventoryVariantGroup.create({
      data: {
        ...tenant,
        id: randomUUID(),
        code: "UX11-PLATES",
        name: "Workshop plates",
        baseUnitCode: "carton",
        axisIds: [attribute.id],
      },
    });
    for (const [entry, color, onHand, reserved] of [
      [zero, "Red", 0, 0],
      [available, "Blue", 12, 3],
    ] as const) {
      const option = await tx.inventoryAttributeOption.create({
        data: {
          ...tenant,
          id: randomUUID(),
          definitionId: attribute.id,
          code: color.toUpperCase(),
          name: color,
        },
      });
      await tx.inventoryVariant.create({
        data: {
          ...tenant,
          articleId: entry.id,
          groupId: group.id,
          optionIds: [option.id],
        },
      });
      await tx.financeStockItem.create({
        data: {
          ...tenant,
          id: randomUUID(),
          articleId: entry.id,
          sku: entry.sku,
          variant: entry.name,
          unit: entry.unit,
          location: "AP08 Berlin",
          onHand,
          reserved,
        },
      });
    }

    const definition = await tx.inventorySetDefinition.create({
      data: {
        ...tenant,
        id: randomUUID(),
        articleId: set.id,
        createdBy: userId,
      },
    });
    const version = await tx.inventorySetVersion.create({
      data: {
        ...tenant,
        id: randomUUID(),
        articleId: set.id,
        definitionId: definition.id,
        version: 1,
        createdBy: userId,
        updatedBy: userId,
      },
    });
    await tx.inventorySetComponent.create({
      data: {
        ...tenant,
        id: randomUUID(),
        setArticleId: set.id,
        versionId: version.id,
        articleId: unassigned.id,
        quantity: "2",
        unitCode: unassigned.unit,
        baseUnitCode: unassigned.unit,
        quantityPerSet: 2,
        sortOrder: 0,
      },
    });
    await tx.inventorySetVersion.update({
      where: { id: version.id },
      data: {
        validFrom: releasedAt,
        activatedAt: releasedAt,
        activatedBy: userId,
      },
    });

    await tx.financeCounterparty.createMany({
      data: customers.map(({ name, partnerId }) => ({
        ...tenant,
        id: partnerId,
        name,
        normalizedName: name.toLowerCase(),
        roles: ["customer"],
      })),
    });
    await tx.salesCustomerProfile.createMany({
      data: customers.map(({ customerId, partnerId, number }) => ({
        ...tenant,
        id: customerId,
        partnerId,
        number,
      })),
    });
    await tx.businessPartnerAddress.createMany({
      data: customers.map(({ partnerId, city }) => ({
        ...tenant,
        id: randomUUID(),
        partnerId,
        city,
        street: "1 Synthetic Street",
        postalCode: "10115",
        countryCode: "DE",
        audience: "crm",
        kind: "billing",
        isDefault: true,
      })),
    });
    await tx.salesCustomerNumber.update({
      where: { projectId: tenant.projectId },
      data: { lastNumber: customer.number },
    });
  });
  await scoped(sibling.workspaceId, sibling.projectId, async (tx) => {
    await tx.inventoryArticle.create({ data: foreign });
    const partner = await tx.financeCounterparty.create({
      data: {
        ...sibling,
        id: randomUUID(),
        name: "UX11 Foreign Customer",
        normalizedName: "ux11 foreign customer",
        roles: ["customer"],
      },
    });
    await tx.salesCustomerProfile.create({
      data: { ...sibling, id: randomUUID(), partnerId: partner.id, number: 1 },
    });
  });
  return {
    size,
    customer,
    alternate,
    unassigned,
    zero,
    available,
    service,
    blocked,
    set,
    foreign,
  };
}
