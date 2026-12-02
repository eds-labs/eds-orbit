import { z } from "zod";
import type { RouteContext } from "../../platform/http/routes.ts";
import { searchPartnerIdentities } from "../crm/contract.ts";
import { inModule } from "./http.ts";
import { registerDirectoryPreference, type InventoryRouteContract } from "./directory.ts";
import { READ, WRITE } from "./permissions.ts";
import { requireInventoryAccess } from "./service.ts";
import {
  brandPage,
  brandPreference,
  brandQuery,
  brandView,
  createBrand,
  createManufacturer,
  manufacturerMemberView,
  manufacturerPage,
  manufacturerPartnerQuery,
  manufacturerPartnerView,
  manufacturerPreference,
  manufacturerQuery,
  manufacturerView,
  patchBrand,
  patchManufacturer,
} from "./manufacturer-schemas.ts";
import * as manufacturers from "./manufacturers.ts";

export function registerManufacturerRoutes(
  { app, auth }: Pick<RouteContext, "app" | "auth">,
  base: string,
  contract: InventoryRouteContract,
) {
  const ids = z.uuid();
  const manufacturerBase = `${base}/manufacturers`;
  const brandBase = `${base}/brands`;
  app.get(
    manufacturerBase,
    contract(manufacturerPage, { querystring: manufacturerQuery }),
    (req) =>
      inModule(auth, req, READ, (tx, s) =>
        manufacturers.listManufacturers(
          tx,
          s,
          manufacturerQuery.parse(req.query),
        ),
      ),
  );
  app.get(`${manufacturerBase}/:id`, contract(manufacturerView), (req) =>
    inModule(auth, req, READ, (tx, s, p) =>
      manufacturers.manufacturerDetails(tx, s, ids.parse(p.id)),
    ),
  );
  app.post(
    manufacturerBase,
    contract(manufacturerView, { body: createManufacturer }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, s) => {
        await requireInventoryAccess(tx, s, true);
        return manufacturers.addManufacturer(
          tx,
          s,
          createManufacturer.parse(req.body),
        );
      }),
  );
  app.patch(
    `${manufacturerBase}/:id`,
    contract(manufacturerView, { body: patchManufacturer }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, s, p) => {
        await requireInventoryAccess(tx, s, true);
        return manufacturers.updateManufacturer(
          tx,
          s,
          ids.parse(p.id),
          patchManufacturer.parse(req.body),
        );
      }),
  );
  app.get(brandBase, contract(brandPage, { querystring: brandQuery }), (req) =>
    inModule(auth, req, READ, (tx, s) =>
      manufacturers.listBrands(tx, s, brandQuery.parse(req.query)),
    ),
  );
  app.get(`${brandBase}/:id`, contract(brandView), (req) =>
    inModule(auth, req, READ, (tx, s, p) =>
      manufacturers.brandDetails(tx, s, ids.parse(p.id)),
    ),
  );
  app.post(brandBase, contract(brandView, { body: createBrand }), (req) =>
    inModule(auth, req, WRITE, async (tx, s) => {
      await requireInventoryAccess(tx, s, true);
      return manufacturers.addBrand(tx, s, createBrand.parse(req.body));
    }),
  );
  app.patch(
    `${brandBase}/:id`,
    contract(brandView, { body: patchBrand }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, s, p) => {
        await requireInventoryAccess(tx, s, true);
        return manufacturers.updateBrand(
          tx,
          s,
          ids.parse(p.id),
          patchBrand.parse(req.body),
        );
      }),
  );
  app.get(
    `${base}/manufacturer-partners`,
    contract(manufacturerPartnerView, {
      querystring: manufacturerPartnerQuery,
    }),
    (req) =>
      inModule(auth, req, READ, async (tx, s) => ({
        items: await searchPartnerIdentities(
          tx,
          s,
          manufacturerPartnerQuery.parse(req.query).q,
        ),
      })),
  );
  app.get(
    `${base}/manufacturer-members`,
    contract(manufacturerMemberView),
    (req) =>
      inModule(auth, req, READ, async (_tx, s) => ({
        items: await manufacturers.manufacturerMembers(s),
      })),
  );

  registerDirectoryPreference(
    { app, auth },
    `${base}/manufacturer-list-preference`,
    "inventory.manufacturers",
    manufacturerPreference,
    contract,
  );
  registerDirectoryPreference(
    { app, auth },
    `${base}/brand-list-preference`,
    "inventory.brands",
    brandPreference,
    contract,
  );
}
