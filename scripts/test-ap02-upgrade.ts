/** Synthetic preservation probe for a baseline database upgraded with AP02. */
import assert from "node:assert/strict";
import { Client } from "pg";

const mode = process.argv[2];
if (mode !== "seed" && mode !== "verify")
  throw new Error("Expected seed or verify");
const url = new URL(process.env.MIGRATION_DATABASE_URL ?? "");
if (
  url.hostname !== "127.0.0.1" ||
  url.port !== "55442" ||
  url.pathname !== "/orbit_ap02_upgrade"
)
  throw new Error("Dedicated AP02 upgrade database required");

const workspace = "10000000-0000-4000-8000-000000000001";
const project = "10000000-0000-4000-8000-000000000002";
const partner = "10000000-0000-4000-8000-000000000003";
const maker = "10000000-0000-4000-8000-000000000004";
const address = "10000000-0000-4000-8000-000000000005";
const contact = "10000000-0000-4000-8000-000000000006";
const company = "10000000-0000-4000-8000-000000000007";
const offer = "10000000-0000-4000-8000-000000000008";
const snapshot = {
  partnerName: "Historical AP02 synthetic partner",
  currency: "EUR",
  grossMinor: "12500",
};
const db = new Client({ connectionString: url.href });
await db.connect();
try {
  await db.query("BEGIN");
  await db.query(
    "SELECT set_config('app.workspace_id', $1, true), set_config('app.project_id', $2, true)",
    [workspace, project],
  );
  if (mode === "seed") {
    await db.query('INSERT INTO "Workspace"(id,name) VALUES($1,$2)', [
      workspace,
      "Synthetic AP02",
    ]);
    await db.query(
      'INSERT INTO "Project"(id,"workspaceId",name) VALUES($1,$2,$3)',
      [project, workspace, "Synthetic AP02 legacy project"],
    );
    await db.query(
      'INSERT INTO "FinanceCounterparty"(id,"workspaceId","projectId",name,"normalizedName",roles,"updatedAt") VALUES($1,$2,$3,$4,$5,$6,now())',
      [
        partner,
        workspace,
        project,
        snapshot.partnerName,
        "historicalap02syntheticpartner",
        ["customer", "supplier"],
      ],
    );
    await db.query(
      'INSERT INTO "InventoryManufacturer"(id,"workspaceId","projectId","partnerId") VALUES($1,$2,$3,$4)',
      [maker, workspace, project, partner],
    );
    await db.query(
      'INSERT INTO "BusinessPartnerAddress"(id,"workspaceId","projectId","partnerId",street,"postalCode",city,"countryCode") VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
      [
        address,
        workspace,
        project,
        partner,
        "Fixture Street",
        "00101",
        "Fixture City",
        "DE",
      ],
    );
    await db.query(
      'INSERT INTO "BusinessPartnerContact"(id,"workspaceId","projectId","partnerId",name,preferred) VALUES($1,$2,$3,$4,$5,true)',
      [contact, workspace, project, partner, "Fixture Contact"],
    );
    await db.query(
      'INSERT INTO "CrmCompany"(id,"workspaceId","projectId","counterpartyId","externalKey",name) VALUES($1,$2,$3,$4,$5,$6)',
      [
        company,
        workspace,
        project,
        partner,
        "fixture-company",
        "Historical CRM name",
      ],
    );
    await db.query(
      'INSERT INTO "FinanceSaleOffer"(id,"workspaceId","projectId","companyId",revision,"externalKey",snapshot) VALUES($1,$2,$3,$4,1,$5,$6)',
      [offer, workspace, project, company, "fixture-offer", snapshot],
    );
  } else {
    const { rows } = await db.query(
      `SELECT p.id, p.name, p.roles, m.id AS "makerId", a.id AS "addressId",
        a.audience AS "addressAudience", a."postalCode", c.id AS "contactId",
        c.audience AS "contactAudience", c.preferred, company.id AS "companyId",
        company.name AS "companyName", o.id AS "offerId", o.snapshot
      FROM "FinanceCounterparty" p
      JOIN "InventoryManufacturer" m ON m."projectId"=p."projectId" AND m."partnerId"=p.id
      JOIN "BusinessPartnerAddress" a ON a."projectId"=p."projectId" AND a."partnerId"=p.id
      JOIN "BusinessPartnerContact" c ON c."projectId"=p."projectId" AND c."partnerId"=p.id
      JOIN "CrmCompany" company ON company."projectId"=p."projectId" AND company."counterpartyId"=p.id
      JOIN "FinanceSaleOffer" o ON o."projectId"=company."projectId" AND o."companyId"=company.id
      WHERE p."workspaceId"=$1 AND p."projectId"=$2 AND p.id=$3`,
      [workspace, project, partner],
    );
    assert.deepEqual(rows, [
      {
        id: partner,
        name: snapshot.partnerName,
        roles: ["customer", "supplier"],
        makerId: maker,
        addressId: address,
        addressAudience: "inventory",
        postalCode: "00101",
        contactId: contact,
        contactAudience: "inventory",
        preferred: true,
        companyId: company,
        companyName: "Historical CRM name",
        offerId: offer,
        snapshot,
      },
    ]);
  }
  await db.query("COMMIT");
  console.log(
    mode === "seed"
      ? "Synthetic baseline records inserted."
      : "Partner, manufacturer, address, contact, CRM link and historical offer snapshot preserved.",
  );
} finally {
  await db.end();
}
