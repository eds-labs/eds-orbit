import { z } from "zod";
import type { RouteShorthandOptions } from "fastify";
import type { RouteContext } from "../../platform/http/routes.ts";
import { searchPartnerIdentities } from "../crm/contract.ts";
import { inModule } from "./http.ts";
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

type RouteContract = (
  response: z.ZodType,
  input?: { body: z.ZodType } | { querystring: z.ZodType },
) => RouteShorthandOptions;

export function registerManufacturerRoutes(
  { app, auth }: Pick<RouteContext, "app" | "auth">,
  base: string,
  contract: RouteContract,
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

  function preferences(
    path: string,
    listId: string,
    schema: typeof manufacturerPreference,
  ) {
    app.get(`${base}/${path}`, contract(schema), (req) =>
      inModule(
        auth,
        req,
        READ,
        async (tx, { projectId, userId }) => {
          const row = await tx.projectListPreference.findUnique({
            where: { projectId_userId_listId: { projectId, userId, listId } },
            select: { preferences: true },
          });
          const result = schema.safeParse({ preference: row?.preferences });
          return result.success ? result.data : { preference: null };
        },
        { personal: true },
      ),
    );
    app.put(`${base}/${path}`, contract(schema, { body: schema }), (req) =>
      inModule(
        auth,
        req,
        READ,
        async (tx, { workspaceId, projectId, userId }) => {
          const { preference } = schema.parse(req.body);
          const key = { projectId, userId, listId };
          if (preference === null)
            await tx.projectListPreference.deleteMany({ where: key });
          else
            await tx.projectListPreference.upsert({
              where: { projectId_userId_listId: key },
              create: { ...key, workspaceId, preferences: preference },
              update: { preferences: preference },
            });
          return { preference };
        },
        { personal: true },
      ),
    );
  }
  preferences(
    "manufacturer-list-preference",
    "inventory.manufacturers",
    manufacturerPreference,
  );
  preferences("brand-list-preference", "inventory.brands", brandPreference);
}
