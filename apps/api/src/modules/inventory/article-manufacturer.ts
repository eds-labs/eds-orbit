import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";

type LinkChange = { manufacturerId?: string | null; brandId?: string | null };
type LinkView = { id: string; name: string; active: boolean };

export async function validateNewArticleMakerLinks(
  tx: DbTx,
  { workspaceId, projectId }: Scope,
  next: LinkChange,
  previous?: LinkChange,
) {
  const manufacturerId = next.manufacturerId;
  if (manufacturerId && manufacturerId !== previous?.manufacturerId) {
    const manufacturer = await tx.inventoryManufacturer.findFirst({
      where: { workspaceId, projectId, id: manufacturerId },
      select: { active: true },
    });
    if (!manufacturer)
      throw new DomainError("ARTICLE_MANUFACTURER_INVALID", 404);
    if (!manufacturer.active)
      throw new DomainError("ARTICLE_MANUFACTURER_INACTIVE", 409);
  }
  const brandId = next.brandId;
  if (brandId && brandId !== previous?.brandId) {
    const brand = await tx.inventoryBrand.findFirst({
      where: { workspaceId, projectId, id: brandId },
      select: { active: true },
    });
    if (!brand) throw new DomainError("ARTICLE_BRAND_INVALID", 404);
    if (!brand.active) throw new DomainError("ARTICLE_BRAND_INACTIVE", 409);
  }
}

export async function readArticleMakerLinks(
  tx: DbTx,
  scope: Scope,
  { manufacturerId, brandId }: LinkChange,
) {
  const { workspaceId, projectId } = scope;
  let manufacturer: LinkView | null = null;
  let brand: LinkView | null = null;
  let brandManufacturerMismatch = false;
  if (manufacturerId) {
    const [row] = await tx.$queryRaw<LinkView[]>`
      SELECT maker.id, COALESCE(maker."displayName", partner.name) AS name, maker.active
      FROM "InventoryManufacturer" maker
      JOIN "FinanceCounterparty" partner
        ON (partner."workspaceId", partner."projectId", partner.id) =
           (maker."workspaceId", maker."projectId", maker."partnerId")
      WHERE (maker."workspaceId", maker."projectId", maker.id) =
            (${workspaceId}::uuid, ${projectId}::uuid, ${manufacturerId}::uuid)
    `;
    manufacturer = row ?? null;
  }
  if (brandId) {
    brand = await tx.inventoryBrand.findFirst({
      where: { workspaceId, projectId, id: brandId },
      select: { id: true, name: true, active: true },
    });
    if (manufacturerId && brand) {
      // A catalog with incomplete relationships should only warn when the
      // brand has known manufacturers and this selection is outside that set.
      const [relation] = await tx.$queryRaw<
        { known: boolean; allowed: boolean }[]
      >`
        SELECT count(*) > 0 AS known,
               coalesce(bool_or(link."manufacturerId" = ${manufacturerId}::uuid), false) AS allowed
        FROM "InventoryManufacturerBrand" link
        WHERE link."workspaceId" = ${workspaceId}::uuid AND link."projectId" = ${projectId}::uuid
          AND link."brandId" = ${brandId}::uuid
      `;
      brandManufacturerMismatch = Boolean(relation?.known && !relation.allowed);
    }
  }
  return { manufacturer, brand, brandManufacturerMismatch };
}
