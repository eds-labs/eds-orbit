import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped, type DbTx } from "../../../packages/db/src/index.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import {
  supportPartnerHistoryView,
  supportPartnerTicketLinkView,
  type SupportPartnerHistory,
  type SupportPartnerTicketLink,
} from "../../../packages/schemas/src/support-partner-history.ts";
import { makeAuth } from "../src/auth.ts";
import { createTicket } from "../src/modules/support/tickets.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { buildServer } from "../src/server.ts";
import { createMailInbox } from "./fixtures/mailbox.ts";

const actors = ["owner", "editor", "viewer", "outsider"] as const;
type Actor = (typeof actors)[number];
const at = "2026-03-15T10:11:12.123Z";
const contactEmail = "synthetic-ticket-customer@example.invalid";
const privateText = "synthetic confidential correspondence and internal note";
const linkType = {
  sourceType: "support.ticket",
  targetType: "crm.partner",
  relation: "relates_to",
  createdByKind: "user",
} as const;

async function partner(
  tx: DbTx,
  tenant: Pick<Scope, "workspaceId" | "projectId">,
  key: string,
) {
  const identity = await tx.financeCounterparty.create({
    data: {
      ...tenant,
      id: randomUUID(),
      name: `Synthetic support partner ${key}`,
      normalizedName: `synthetic support partner ${key}`,
      roles: ["customer"],
    },
  });
  const company = await tx.crmCompany.create({
    data: {
      ...tenant,
      id: randomUUID(),
      counterpartyId: identity.id,
      externalKey: key,
      name: identity.name,
    },
  });
  await tx.crmContact.create({
    data: {
      ...tenant,
      id: randomUUID(),
      companyId: company.id,
      name: "Synthetic support contact",
      email: contactEmail,
    },
  });
  return identity.id;
}

describe.skipIf(
  !process.env.TEST_DATABASE_URL || !process.env.TEST_AUTH_DATABASE_URL,
)("AP02 Support ticket history by partner", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let owner: Scope;
  let primary: string;
  let secondary: string;
  let siblingPartner: string;
  let foreignPartner: string;
  let foreignProject: string;
  let disabledSupport: string;
  let disabledCrm: string;
  let inboxId: string;
  const people = new Map<Actor, { id: string; cookie: string }>();
  const workspaces: string[] = [];

  const run = <T>(work: (tx: DbTx) => Promise<T>) =>
    scoped(owner.workspaceId, owner.projectId, work);

  function call(
    method: "GET" | "POST" | "DELETE" | "PATCH",
    path: string,
    {
      actor = "owner",
      projectId = owner.projectId,
      payload,
    }: { actor?: Actor; projectId?: string; payload?: object } = {},
  ) {
    return app.inject({
      method,
      url: `/api/projects/${projectId}/support${path}`,
      headers: {
        origin: process.env.APP_ORIGIN!,
        cookie: people.get(actor)!.cookie,
      },
      ...(payload ? { payload } : {}),
    });
  }
  function history(
    partnerId = primary,
    query = "",
    options: { actor?: Actor; projectId?: string } = {},
  ) {
    return call(
      "GET",
      `/partners/${partnerId}/history${query ? `?${query}` : ""}`,
      options,
    );
  }
  function link(
    partnerId: string,
    ticketNumber: number,
    actor: Actor = "editor",
  ) {
    return call("POST", `/partners/${partnerId}/tickets`, {
      actor,
      payload: { ticketNumber },
    });
  }
  function unlink(partnerId: string, linkId: string, actor: Actor = "editor") {
    return call("DELETE", `/partners/${partnerId}/tickets/${linkId}`, {
      actor,
    });
  }
  async function responsePage(
    response: ReturnType<typeof history>,
  ): Promise<SupportPartnerHistory> {
    const result = await response;
    expect(result.statusCode, result.body).toBe(200);
    expect(result.headers["cache-control"]).toBe("private, no-store");
    expect(result.body).not.toContain(privateText);
    expect(result.body).not.toContain(contactEmail);
    expect(result.body).not.toContain(inboxId);
    return supportPartnerHistoryView.parse(result.json());
  }
  async function responseLink(
    response: ReturnType<typeof link>,
  ): Promise<SupportPartnerTicketLink> {
    const result = await response;
    expect(result.statusCode, result.body).toBe(200);
    expect(result.headers["cache-control"]).toBe("private, no-store");
    return supportPartnerTicketLinkView.parse(result.json());
  }

  function ticket(subject: string, now = new Date(at), email = contactEmail) {
    return run((tx) =>
      createTicket(tx, owner, {
        inboxId,
        channel: "email",
        now,
        import: { source: "mailbox_import" },
        inbound: {
          externalId: `<${randomUUID()}@mail.example.invalid>`,
          contact: { email, name: "Synthetic support contact" },
          subject,
          bodyText: privateText,
          attachments: [],
        },
      }),
    );
  }

  beforeAll(async () => {
    for (const [key, value] of Object.entries({
      ORBIT_MODULES: "true",
      ORBIT_MODULE_ROLES: "true",
      ORBIT_SUPPORT: "true",
      ORBIT_CRM: "true",
      ORBIT_FINANCE: "false",
      ORBIT_ENTITLEMENT_MODE: "internal",
      EXECUTION_MODE: "test",
      ENABLE_EXTERNAL_WRITES: "false",
    }))
      vi.stubEnv(key, value);
    app = await buildServer();

    for (const [index, actor] of actors.entries()) {
      const email = `ap02-support-history-${randomUUID()}@example.invalid`;
      const password = randomBytes(24).toString("base64url");
      const { user } = await makeAuth().api.signUpEmail({
        body: { email, password, name: `Support history ${actor}` },
      });
      const result = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        remoteAddress: `198.18.96.${index + 80}`,
        headers: { origin: process.env.APP_ORIGIN! },
        payload: { email, password },
      });
      expect(result.statusCode, result.body).toBe(200);
      const cookies = result.headers["set-cookie"];
      people.set(actor, {
        id: user.id,
        cookie: (Array.isArray(cookies) ? cookies : [cookies])
          .map((cookie) => cookie!.split(";")[0])
          .join("; "),
      });
    }
    const administrator = people.get("owner")!.id;
    const editor = people.get("editor")!.id;
    const viewer = people.get("viewer")!.id;
    const workspace = await authDb.workspace.create({
      data: {
        name: "Synthetic Support history workspace",
        members: {
          create: [
            { userId: administrator, role: "owner" },
            { userId: editor, role: "viewer" },
            { userId: viewer, role: "viewer" },
          ],
        },
      },
    });
    workspaces.push(workspace.id);

    async function project(name: string, support: boolean, crm: boolean) {
      const { id } = await authDb.project.create({
        data: {
          workspaceId: workspace.id,
          name,
          members: {
            create: [
              { userId: editor, role: "editor" },
              { userId: viewer, role: "viewer" },
            ],
          },
        },
      });
      await scoped(workspace.id, id, (tx) =>
        tx.projectModule.createMany({
          data: [
            { moduleId: "support", enabled: support },
            { moduleId: "crm", enabled: crm },
          ].map((module) => ({
            ...module,
            workspaceId: workspace.id,
            projectId: id,
            moduleVersion: "1.0.0",
          })),
        }),
      );
      return id;
    }

    owner = {
      workspaceId: workspace.id,
      projectId: await project("Support history", true, true),
      userId: administrator,
      role: "owner",
    };
    const siblingProject = await project("Sibling project", true, true);
    disabledSupport = await project("Support disabled", false, true);
    disabledCrm = await project("CRM disabled", true, false);
    const foreign = await authDb.workspace.create({
      data: {
        name: "Foreign Support tenant",
        projects: { create: { name: "Foreign Support project" } },
      },
      include: { projects: true },
    });
    workspaces.push(foreign.id);
    foreignProject = foreign.projects[0]!.id;
    siblingPartner = await scoped(owner.workspaceId, siblingProject, (tx) =>
      partner(
        tx,
        { workspaceId: owner.workspaceId, projectId: siblingProject },
        "sibling",
      ),
    );
    foreignPartner = await scoped(foreign.id, foreignProject, (tx) =>
      partner(
        tx,
        { workspaceId: foreign.id, projectId: foreignProject },
        "foreign",
      ),
    );
    await run(async (tx) => {
      const tenant = {
        workspaceId: owner.workspaceId,
        projectId: owner.projectId,
      };
      primary = await partner(tx, tenant, "primary");
      secondary = await partner(tx, tenant, "secondary");
      inboxId = (
        await createMailInbox(tx, owner, {
          name: "Synthetic restricted mailbox",
          channels: ["email"],
          emailAddress: "support@example.invalid",
        })
      ).inbox.id;
    });
  }, 30_000);

  afterAll(async () => {
    await app?.close();
    await authDb.workspace.deleteMany({ where: { id: { in: workspaces } } });
    await authDb.user.deleteMany({
      where: { id: { in: [...people.values()].map(({ id }) => id) } },
    });
    setEntitlementsResolver();
    vi.unstubAllEnvs();
  });

  it("uses only explicit user links before paging, including closed tickets and blocked partners", async () => {
    const first = await ticket("First explicitly linked complaint");
    const second = await ticket("Second explicitly linked complaint");
    const unrelated = await ticket("One unlinked ticket with the same contact");
    expect(first.contactId).toBe(unrelated.contactId);
    expect((await responsePage(history())).items).toEqual([]);

    const firstLink = await responseLink(link(primary, first.number));
    await responseLink(link(primary, second.number));

    const closed = await call("PATCH", `/tickets/${first.ticketId}`, {
      payload: { status: "closed" },
    });
    expect(closed.statusCode, closed.body).toBe(200);
    const note = await call("POST", `/tickets/${second.ticketId}/notes`, {
      payload: { bodyText: privateText },
    });
    expect(note.statusCode, note.body).toBe(200);

    await run(async (tx) => {
      await tx.financeCounterparty.update({
        where: { id: primary },
        data: { blockedAt: new Date(at) },
      });
      const tenant = {
        workspaceId: owner.workspaceId,
        projectId: owner.projectId,
      };
      await tx.objectLink.createMany({
        data: [
          {
            sourceId: unrelated.ticketId,
            targetId: primary,
            createdByKind: "system",
          },
          {
            sourceId: unrelated.ticketId,
            targetId: primary,
            relation: "implements",
          },
          {
            sourceType: "crm.partner",
            sourceId: primary,
            targetType: "support.ticket",
            targetId: unrelated.ticketId,
          },
          { sourceId: randomUUID(), targetId: primary },
        ].map((row) => ({ ...tenant, id: randomUUID(), ...linkType, ...row })),
      });
    });

    const pageOne = await responsePage(history(primary, "limit=1"));
    const newest = pageOne.items[0]!;
    expect(pageOne.next).toEqual({ createdAt: at, id: newest.id });
    const query = new URLSearchParams({
      limit: "1",
      afterCreatedAt: at,
      afterId: newest.id,
    });
    const pageTwo = await responsePage(history(primary, query.toString()));
    expect(pageTwo.next).toBeNull();
    const rows = [...pageOne.items, ...pageTwo.items];
    expect(rows.map(({ id }) => id)).toEqual(
      [first.ticketId, second.ticketId].sort().reverse(),
    );
    const closedItem = rows.find(({ id }) => id === first.ticketId)!;
    expect(closedItem).toStrictEqual({
      id: first.ticketId,
      linkId: firstLink.linkId,
      number: first.number,
      subject: "First explicitly linked complaint",
      status: "closed",
      createdAt: at,
      updatedAt: expect.any(String),
    });
  });

  it("serializes competing partners, replays a stable link and fences stale unlink operations", async () => {
    const created = await ticket("Competing link fixture");
    const [left, right] = await Promise.all([
      link(primary, created.number),
      link(secondary, created.number),
    ]);
    const winner = left.statusCode === 200 ? primary : secondary;
    const loser = winner === primary ? secondary : primary;
    const conflict = winner === primary ? right : left;
    const first = await responseLink(
      Promise.resolve(winner === primary ? left : right),
    );
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json()).toMatchObject({
      error: { code: "SUPPORT_TICKET_PARTNER_CONFLICT" },
    });
    expect(conflict.body).not.toContain(winner);
    expect(await responseLink(link(winner, created.number))).toEqual(first);
    expect(
      await responseLink(link(winner.toUpperCase(), created.number)),
    ).toEqual(first);
    const events = await run((tx) =>
      tx.domainEvent.findMany({
        where: { type: "platform.link.created", subjectId: first.linkId },
      }),
    );
    expect(events).toHaveLength(1);
    expect(events[0]!.data).toEqual({
      sourceType: linkType.sourceType,
      sourceId: created.ticketId,
      targetType: linkType.targetType,
      targetId: winner,
      relation: linkType.relation,
    });
    expect((await unlink(loser, first.linkId)).statusCode).toBe(404);

    const removed = await unlink(winner, first.linkId);
    expect(removed.statusCode, removed.body).toBe(200);
    expect(removed.headers["cache-control"]).toBe("private, no-store");
    expect(removed.json()).toEqual({ linkId: first.linkId, removed: true });
    const replacement = await responseLink(link(loser, created.number));
    expect(replacement.linkId).not.toBe(first.linkId);
    expect((await unlink(winner, first.linkId)).statusCode).toBe(404);
    expect(
      (await responsePage(history(loser))).items.find(
        ({ id }) => id === created.ticketId,
      )?.linkId,
    ).toBe(replacement.linkId);
    expect((await unlink(loser, replacement.linkId)).statusCode).toBe(200);
  });

  it("keeps an explicit merged source in history without transferring the link", async () => {
    const source = await ticket("Explicitly linked before merge");
    const target = await ticket("Unlinked merge destination");
    const neverLinked = await ticket("Never explicitly linked");
    const linked = await responseLink(link(primary, source.number));
    for (const id of [source.ticketId, neverLinked.ticketId]) {
      const response = await call("POST", `/tickets/${id}/merge`, {
        actor: "editor",
        payload: { intoTicketId: target.ticketId },
      });
      expect(response.statusCode, response.body).toBe(200);
    }

    const page = await responsePage(history());
    expect(page.items.find(({ id }) => id === source.ticketId)).toMatchObject({
      id: source.ticketId,
      status: "closed",
    });
    expect(page.items.map(({ id }) => id)).not.toContain(target.ticketId);
    const nativeDetail = await call("GET", `/tickets/${source.ticketId}`, {
      actor: "editor",
    });
    expect(nativeDetail.statusCode, nativeDetail.body).toBe(200);
    expect(nativeDetail.headers["cache-control"]).toBe("private, no-store");
    expect(nativeDetail.json()).toMatchObject({
      ticket: { id: source.ticketId, mergedIntoTicketId: target.ticketId },
    });
    expect(await responseLink(link(primary, source.number))).toEqual(linked);
    const refused = await link(primary, neverLinked.number);
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ error: { code: "TICKET_MERGED" } });
  });

  it("tombstones the native partner link when the Support contact is erased", async () => {
    const created = await ticket(
      "Synthetic contract-linked ticket to erase",
      new Date(at),
      "synthetic-ticket-erasure@example.invalid",
    );
    const linkRow = await responseLink(link(secondary, created.number));
    expect((await responsePage(history(secondary))).items).toMatchObject([
      { id: created.ticketId, linkId: linkRow.linkId },
    ]);

    const erased = await call("POST", `/contacts/${created.contactId}/erase`);
    expect(erased.statusCode, erased.body).toBe(200);
    expect(erased.json()).toMatchObject({ tickets: 1 });
    expect((await responsePage(history(secondary))).items).toEqual([]);
    expect((await call("GET", `/tickets/${created.ticketId}`)).statusCode).toBe(
      404,
    );

    const row = await run((tx) =>
      tx.objectLink.findFirst({ where: { id: linkRow.linkId } }),
    );
    expect(row).toMatchObject({
      ...linkType,
      sourceId: created.ticketId,
      targetId: secondary,
      removedAt: expect.any(Date),
    });
  });

  it("checks source permissions independently, including live role changes and foreign scope", async () => {
    const created = await ticket("Rights fixture");
    const linked = await responseLink(link(primary, created.number));
    for (const options of [
      { partnerId: siblingPartner },
      { partnerId: foreignPartner },
      { partnerId: randomUUID() },
      { projectId: foreignProject },
      { actor: "outsider" as const },
    ]) {
      const { partnerId, ...scope } = options;
      expect((await history(partnerId ?? primary, "", scope)).statusCode).toBe(
        404,
      );
    }
    expect((await history(primary, "", { actor: "viewer" })).statusCode).toBe(
      403,
    );
    expect((await link(primary, created.number, "viewer")).statusCode).toBe(
      403,
    );
    expect((await unlink(primary, linked.linkId, "viewer")).statusCode).toBe(
      403,
    );
    for (const projectId of [disabledSupport, disabledCrm])
      expect((await history(primary, "", { projectId })).statusCode).toBe(404);
    for (const query of [
      "limit=101",
      "limit=0",
      `afterId=${created.ticketId}`,
      `afterCreatedAt=0000-01-01T00:00:00.000Z&afterId=${created.ticketId}`,
    ])
      expect((await history(primary, query)).statusCode).toBe(400);
    expect((await link(primary, 2_147_483_648)).statusCode).toBe(400);
    expect((await link(primary, 2_147_483_647)).statusCode).toBe(404);

    const editor = people.get("editor")!.id;
    for (const moduleId of ["support", "crm"]) {
      const member = { projectId: owner.projectId, userId: editor, moduleId };
      await authDb.projectMemberModuleRole.create({
        data: { ...member, workspaceId: owner.workspaceId, role: "viewer" },
      });
      try {
        expect((await link(primary, created.number)).statusCode).toBe(403);
        expect((await unlink(primary, linked.linkId)).statusCode).toBe(403);
        if (moduleId === "support") {
          await responsePage(history(primary, "", { actor: "editor" }));
          await authDb.projectMemberModuleRole.update({
            where: { projectId_userId_moduleId: member },
            data: { role: "none" },
          });
          expect(
            (
              await call("GET", `/tickets/${created.ticketId}`, {
                actor: "editor",
              })
            ).statusCode,
          ).toBe(404);
        } else {
          expect(
            (
              await call("GET", `/tickets/${created.ticketId}`, {
                actor: "editor",
              })
            ).statusCode,
          ).toBe(200);
        }
        expect(
          (await history(primary, "", { actor: "editor" })).statusCode,
        ).toBe(moduleId === "support" ? 404 : 403);
      } finally {
        await authDb.projectMemberModuleRole.delete({
          where: { projectId_userId_moduleId: member },
        });
      }
    }

    const grant = defaultEntitlements();
    for (const moduleId of ["support", "crm"]) {
      const { [moduleId]: _disabled, ...modules } = grant.license!.modules;
      setEntitlementsResolver(() => ({
        ...grant,
        modulesAllowed: new Set(
          [...grant.modulesAllowed!].filter((allowed) => allowed !== moduleId),
        ),
        license: { ...grant.license!, modules },
      }));
      try {
        expect((await history()).statusCode).toBe(403);
      } finally {
        setEntitlementsResolver();
      }
    }
  });
});
