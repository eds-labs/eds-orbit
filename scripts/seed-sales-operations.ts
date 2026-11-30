/** Synthetic browser fixtures for EOP 36. Requires this worktree's isolated test DB. */
import { randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { loadWorktreeTestEnv } from "./test-database.ts";
import { authDb, scoped, closeDatabase } from "../packages/db/src/index.ts";
import type { Scope } from "../packages/schemas/src/index.ts";
import { registerModules } from "../apps/api/src/modules/registry.ts";
import { makeAuth } from "../apps/api/src/auth.ts";
import { emptyCompanyProfile } from "../packages/schemas/src/project-company-data.ts";
import { saveCompanyData } from "../apps/api/src/platform/management/company-data.ts";
import { storeFile } from "../apps/api/src/platform/files/files.ts";
import { applyFinanceTemplate } from "../apps/api/src/modules/finance/setup.ts";
import { releaseIssuer } from "../apps/api/src/modules/finance/sales/service.ts";
import * as contracts from "../apps/api/src/modules/finance/contracts.ts";
import * as hr from "../apps/api/src/modules/work/operations/personnel.ts";
import * as equipment from "../apps/api/src/modules/work/operations/equipment.ts";
import * as quality from "../apps/api/src/modules/work/operations/quality.ts";
if (
  !loadWorktreeTestEnv() ||
  process.env.EXECUTION_MODE !== "test" ||
  process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL
)
  throw new Error("Isolated worktree test configuration required");
registerModules();
const people: Record<string, { id: string; email: string; password: string }> =
  {};
for (const name of ["owner", "manager", "employee"]) {
  const email = `operations-${name}-${randomUUID()}@example.invalid`,
    password = randomBytes(24).toString("base64url");
  const { user } = await makeAuth().api.signUpEmail({
    body: { email, password, name: `Synthetic ${name}` },
  });
  people[name] = { id: user.id, email, password };
}
const workspace = await authDb.workspace.create({
  data: {
    name: "Synthetic operations acceptance",
    members: {
      create: Object.entries(people).map(([name, u]) => ({
        userId: u.id,
        role: name === "owner" ? "owner" : "viewer",
      })),
    },
  },
});
const project = await authDb.project.create({
  data: {
    workspaceId: workspace.id,
    name: "EOP 36 · Synthetic pilot",
    timezone: "Europe/Berlin",
    language: "en",
  },
});
for (const [name, u] of Object.entries(people))
  await authDb.projectMember.create({
    data: {
      workspaceId: workspace.id,
      projectId: project.id,
      userId: u.id,
      role: name === "owner" ? "owner" : "editor",
    },
  });
const scope = (who = "owner"): Scope => ({
  workspaceId: workspace.id,
  projectId: project.id,
  userId: people[who]!.id,
  role: who === "owner" ? "owner" : "editor",
});
const run = <T>(
  fn: (tx: Parameters<Parameters<typeof scoped>[2]>[0], s: Scope) => Promise<T>,
  who = "owner",
) => scoped(workspace.id, project.id, (tx) => fn(tx, scope(who)));
let companyId = "",
  categoryId = "",
  issuerId = "",
  documentId = "";
await run(async (tx, s) => {
  for (const moduleId of ["finance", "work"])
    await tx.projectModule.create({
      data: {
        workspaceId: s.workspaceId,
        projectId: s.projectId,
        moduleId,
        enabled: true,
        moduleVersion: "1.0.0",
        settings:
          moduleId === "finance"
            ? { baseCurrency: "EUR", currencies: ["EUR", "USD"] }
            : {},
      },
    });
  await applyFinanceTemplate(tx, s);
  categoryId = (
    await tx.financeCategory.findFirstOrThrow({
      where: { projectId: s.projectId, kind: "income" },
    })
  ).id;
  const partner = await tx.financeCounterparty.create({
    data: {
      id: randomUUID(),
      workspaceId: s.workspaceId,
      projectId: s.projectId,
      name: "Synthetic browser customer",
      normalizedName: "synthetic browser customer",
    },
  });
  companyId = (
    await tx.crmCompany.create({
      data: {
        id: randomUUID(),
        workspaceId: s.workspaceId,
        projectId: s.projectId,
        name: partner.name,
        externalKey: "browser-customer",
        counterpartyId: partner.id,
      },
    })
  ).id;
  await saveCompanyData(tx, s, {
    version: 0,
    profile: {
      ...emptyCompanyProfile,
      legalName: "Synthetic Orbit Pilot LLC",
      legalForm: "LLC",
      address: {
        ...emptyCompanyProfile.address,
        street: "1 Sample Avenue",
        city: "Test City",
        country: "US",
      },
      taxNumber: "SYNTHETIC-ONLY",
    },
  });
  issuerId = (
    await releaseIssuer(tx, s, {
      profileVersion: 1,
      confirmed: true,
      fields: ["legalName", "legalForm", "address", "taxNumber"],
      bankAccountIds: [],
      contact: "billing@example.invalid",
    })
  ).id;
  await hr.grantHr(tx, s, {
    userId: people.owner!.id,
    active: true,
    confirmed: true,
  });
  await hr.createEmployee(tx, s, {
    userId: people.employee!.id,
    managerId: people.manager!.id,
    timeZone: "Europe/Berlin",
    scheduledMinutes: 480,
    personnel: {
      displayName: "Synthetic night-shift employee",
      notes: "No real personnel data",
    },
  });
  await equipment.createEquipment(tx, s, {
    inventoryNumber: "SYNTHETIC-LAPTOP-001",
    serialNumber: "SAMPLE-ONLY-001",
    assetType:
      "Mobile test device with an intentionally long descriptive label",
    location: "Synthetic storage",
  });
});
const file = await storeFile(scope(), {
  moduleId: "finance",
  bytes: Buffer.from(
    "Synthetic approved instruction and contract. Check packaging and function.",
  ),
  mime: "text/plain",
  name: "synthetic-instruction.txt",
});
await run(async (tx, s) => {
  documentId = (
    await tx.clientDocument.create({
      data: {
        id: randomUUID(),
        workspaceId: s.workspaceId,
        projectId: s.projectId,
        companyId,
        title: "Synthetic contract and instruction",
        createdBy: s.userId,
      },
    })
  ).id;
  await tx.clientDocumentVersion.create({
    data: {
      id: randomUUID(),
      workspaceId: s.workspaceId,
      projectId: s.projectId,
      documentId,
      number: 1,
      fileId: file.id,
      released: true,
    },
  });
  const contract = await contracts.createContract(tx, s, {
    companyId,
    kind: "customer",
    title: "Synthetic license contract with a confirmed replacement deadline",
    responsibleId: s.userId,
    readerIds: [s.userId],
  });
  const rev = await contracts.approveContractRevision(tx, s, contract.id, {
    version: 1,
    documentId,
    documentNumber: 1,
    wording:
      "Cancellation deadline checked manually against the approved document.",
    deadlineLocal: "2027-01-20T09:00",
    timeZone: "Europe/Berlin",
    confirmed: true,
  });
  const sub = await contracts.createSubscription(tx, s, {
    contractId: contract.id,
    revisionId: rev.id,
    direction: "sale",
    product: "Synthetic ten-seat license",
    currency: "EUR",
    unitNet: "10.00",
    taxBasisPoints: 1900,
    categoryId,
    seatLimit: 10,
    intervalMonths: 1,
    startsOn: "2026-11-01",
  });
  await contracts.assignSeat(tx, s, sub.id, { holderId: people.employee!.id });
  await contracts.draftPeriod(tx, s, sub.id, { period: "2026-11" });
  await quality.releaseInstruction(tx, s, {
    instructionKey: "synthetic-check",
    title: "Device handover and packaging inspection",
    text: "Check the packaging and test the function before handing over the device.",
    steps: [
      { key: "packaging", label: "Packaging is undamaged" },
      { key: "function", label: "Function test passed" },
    ],
    documentId,
    documentNumber: 1,
    validFrom: "2026-01-01T00:00:00Z",
    confirmed: true,
  });
  await quality.startCheck(tx, s, { instructionKey: "synthetic-check" });
});
await run(async (tx, s) => {
  const a = await hr.recordAttendance(tx, s, {
    startsAt: "2026-11-28T08:00:00Z",
    endsAt: "2026-11-28T16:30:00Z",
    breaks: [
      { startsAt: "2026-11-28T12:00:00Z", endsAt: "2026-11-28T13:00:00Z" },
    ],
  });
  await hr.requestCorrection(tx, s, a.id, {
    expectedVersion: 1,
    reason: "Synthetic break correction for supervisor review",
    shift: {
      startsAt: "2026-11-28T08:00:00Z",
      endsAt: "2026-11-28T16:30:00Z",
      breaks: [
        { startsAt: "2026-11-28T12:00:00Z", endsAt: "2026-11-28T12:30:00Z" },
      ],
    },
  });
}, "employee");
writeFileSync(
  ".runtime/e2e-user.json",
  JSON.stringify({
    ...people.owner,
    projectId: project.id,
    workspaceId: workspace.id,
    companyId,
    categoryId,
    issuerId,
    documentId,
    people,
  }),
  { mode: 0o600 },
);
await closeDatabase();
console.log(
  "Synthetic operations browser fixtures created; credentials stay in ignored mode-0600 runtime file.",
);
