import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { buildServer } from "../src/server.ts";
import { makeAuth } from "../src/auth.ts";
import { CLIENT_IP_HEADER } from "../src/client-ip.ts";
import { ingestMessage } from "../src/platform/email/inbound.ts";
import { registeredJobs } from "../src/platform/modules/contributions.ts";
import { processWorkMail } from "../src/modules/webmail/work-automation.ts";
import { create } from "../src/platform/shared.ts";
import {
  authDb,
  closeDatabase,
  scoped,
} from "../../../packages/db/src/index.ts";
import {
  setAutomationFetchForTests,
  signAutomationBody,
} from "../src/platform/automation/workflows.ts";

// n8n as a central automation connection (ADR 0014, WP3.7): signed,
// product-neutral triggers only from granted projects, signed callbacks,
// no payload kept, and a revoked grant ends both directions.

const enabled = Boolean(process.env.TEST_DATABASE_URL);
Object.assign(process.env, {
  ORBIT_ADMINISTRATION: "true",
  ORBIT_CONNECTIONS: "true",
  EXECUTION_MODE: "test",
  ENABLE_EXTERNAL_WRITES: "false",
});

describe.skipIf(!enabled)("Automation workflows (ADR 0014)", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  const origin = process.env.APP_ORIGIN!;
  const password = randomBytes(24).toString("base64url");
  const SIGNING = randomBytes(32).toString("hex");
  const API_KEY = `n8n-${randomBytes(12).toString("hex")}`;
  let cookie: string, userId: string, ws: string, p1: string, p2: string;
  let connectionId: string, bindingId: string, grantId: string, runId: string;
  const sent: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
  const ip = () => `198.18.${randomBytes(1)[0]}.${(randomBytes(1)[0]! % 254) + 1}`;
  const call = (
    method: "GET" | "POST" | "PUT" | "DELETE",
    url: string,
    payload?: unknown,
  ) =>
    app.inject({
      method,
      url,
      headers: { origin, [CLIENT_IP_HEADER]: ip(), cookie },
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
  const callback = (project: string, run: string, body: object, secret = SIGNING) => {
    const raw = JSON.stringify(body);
    const ts = String(Math.floor(Date.now() / 1000));
    return app.inject({
      method: "POST",
      url: `/api/automation/callbacks/${project}/${run}`,
      headers: {
        "content-type": "application/json",
        [CLIENT_IP_HEADER]: ip(),
        "x-orbit-timestamp": ts,
        "x-orbit-signature": signAutomationBody(secret, ts, raw),
      },
      payload: raw,
    });
  };

  beforeAll(async () => {
    app = await buildServer();
    const email = `${randomUUID()}@example.invalid`;
    const r = await makeAuth().api.signUpEmail({ body: { email, name: "Synthetic owner", password } });
    userId = r.user.id;
    const w = await authDb.workspace.create({
      data: {
        name: "Synthetic automation",
        members: { create: { userId, role: "owner" } },
        projects: { create: [{ name: "P1" }, { name: "P2" }] },
      },
      include: { projects: true },
    });
    ws = w.id;
    p1 = w.projects.find((p) => p.name === "P1")!.id;
    p2 = w.projects.find((p) => p.name === "P2")!.id;
    const s = await app.inject({
      method: "POST",
      url: "/api/auth/sign-in/email",
      headers: { origin, [CLIENT_IP_HEADER]: ip() },
      payload: { email, password },
    });
    const set = s.headers["set-cookie"];
    cookie = (Array.isArray(set) ? set : [set]).map((c) => c!.split(";")[0]).join("; ");
    const created = await call("POST", `/api/organizations/${ws}/connections`, {
      provider: "n8n",
      label: "Company n8n",
      config: { baseUrl: "https://n8n.example.invalid" },
      secret: JSON.stringify({ apiKey: API_KEY, signingSecret: SIGNING }),
    });
    expect(created.statusCode).toBe(201);
    connectionId = created.json().id;
    const binding = await call("POST", `/api/organizations/${ws}/connections/${connectionId}/workflows`, {
      contract: "automation.v1",
      workflowRef: "orbit/ticket-closed",
      label: "Ticket closed",
    });
    expect(binding.statusCode).toBe(201);
    bindingId = binding.json().id;
    grantId = (
      await call("POST", `/api/organizations/${ws}/connections/${connectionId}/grants`, {
        projectId: p1,
        purposes: ["automation"],
      })
    ).json().id;
  });
  afterAll(async () => {
    setAutomationFetchForTests(null);
    await authDb.workspace.deleteMany({ where: { id: ws } });
    await authDb.user.deleteMany({ where: { id: userId } });
    await app?.close();
    await closeDatabase();
  });

  it("offers the binding only to the granted project", async () => {
    expect((await call("GET", `/api/projects/${p1}/workflow-bindings`)).json().items).toMatchObject([
      { id: bindingId, label: "Ticket closed", contract: "automation.v1" },
    ]);
    expect((await call("GET", `/api/projects/${p2}/workflow-bindings`)).json().items).toEqual([]);
    expect(
      (await call("POST", `/api/projects/${p2}/workflow-runs`, { bindingId, event: "ticket.closed" })).statusCode,
    ).toBe(404);
  });

  it("sends nothing outside live mode", async () => {
    const r = await call("POST", `/api/projects/${p1}/workflow-runs`, { bindingId, event: "ticket.closed" });
    expect(r.json()).toMatchObject({ status: "test_receipt" });
  });

  it("sends a signed, product-neutral request and keeps no payload", async () => {
    Object.assign(process.env, { EXECUTION_MODE: "live", ENABLE_EXTERNAL_WRITES: "true" });
    setAutomationFetchForTests(async (url, init) => {
      sent.push({
        url: String(url),
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
        body: String(init?.body),
      });
      return new Response(JSON.stringify({ executionId: 4711 }), { status: 200 });
    });
    try {
      const r = await call("POST", `/api/projects/${p1}/workflow-runs`, {
        bindingId,
        event: "ticket.closed",
        payload: { ticketNumber: 42 },
      });
      expect(r.json()).toMatchObject({ status: "accepted", executionId: "4711" });
      runId = r.json().id;
    } finally {
      Object.assign(process.env, { EXECUTION_MODE: "test", ENABLE_EXTERNAL_WRITES: "false" });
    }
    const request = sent[0]!;
    expect(request.url).toBe("https://n8n.example.invalid/webhook/orbit/ticket-closed");
    expect(request.headers["x-orbit-signature"]).toBe(
      signAutomationBody(SIGNING, request.headers["x-orbit-timestamp"]!, request.body),
    );
    expect(JSON.parse(request.body)).toMatchObject({ contract: "automation.v1", event: "ticket.closed", runId });
    expect(request.body).not.toContain(API_KEY);
    expect(request.body).not.toContain(SIGNING);
    const runs = (await call("GET", `/api/projects/${p1}/workflow-runs`)).json().items;
    expect(JSON.stringify(runs)).not.toContain("ticketNumber");
  });

  it("accepts only correctly signed callbacks, once", async () => {
    expect((await callback(p1, runId, { status: "completed" }, "wrong-secret-wrong-secret-wrong-secret")).statusCode).toBe(404);
    const done = await callback(p1, runId, { status: "completed", executionId: "4711" });
    expect(done.json()).toEqual({ accepted: true });
    expect((await callback(p1, runId, { status: "failed" })).json()).toEqual({ accepted: true, unchanged: true });
    const runs = (await call("GET", `/api/projects/${p1}/workflow-runs`)).json().items;
    expect(runs.find((r: { id: string }) => r.id === runId)).toMatchObject({ status: "completed" });
  });


  it("deduplicates a Work mail, rejects without creating a task, and reconciles an ambiguous send by signed callback", async () => {
    const old = { ...process.env };
    Object.assign(process.env, {
      ORBIT_FILES: "true",
      FILES_BACKEND: "database",
      FILES_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
      ORBIT_WORK: "true",
      ORBIT_WEBMAIL: "true",
      ORBIT_MODULES: "true",
      WEBMAIL_ORIGIN: "https://webmail.example.invalid",
      WEBMAIL_BRIDGE_SECRET:
        "synthetic-mail-pilot-bridge-key-of-sufficient-length",
    });
    const scope = {
      workspaceId: ws,
      projectId: p1,
      userId,
      role: "owner" as const,
    };
    const base = "/api/projects/" + p1;
    try {
      for (const module of ["work", "webmail"])
        expect(
          (await call("PUT", base + "/modules/" + module, { enabled: true }))
            .statusCode,
        ).toBe(200);
      const { box, connection } = await scoped(ws, p1, async (tx) => {
        const connection = await create(tx, scope, "connectors", {
          provider: "email",
          status: "read_verified",
        });
        const box = await tx.webmailMailbox.create({
          data: {
            id: randomUUID(),
            workspaceId: ws,
            projectId: p1,
            emailConnectionId: connection.id,
            createdBy: userId,
          },
        });
        await tx.webmailMailboxGrant.create({
          data: {
            workspaceId: ws,
            projectId: p1,
            mailboxId: box.id,
            userId,
            grantedBy: userId,
            canRead: true,
            canConvert: true,
          },
        });
        return { box, connection };
      });
      const path = base + "/webmail/mailboxes/" + box.id;
      const config = await call("PUT", path + "/work-rule", { bindingId });
      expect(config.statusCode, config.body).toBe(200);
      let uid = 0;
      const incoming = (messageId: string) =>
        ingestMessage(
          scope,
          connection,
          {
            uid: ++uid,
            source: Buffer.from(
              [
                "From: Pilot <sender@example.invalid>",
                "To: team@example.invalid",
                "Message-ID: <" + messageId + "@example.invalid>",
                "Subject: [Work] Review estimate",
                "Content-Type: text/plain; charset=utf-8",
                "",
                "private body",
              ].join("\r\n"),
            ),
          },
          { uidValidity: "pilot", backlog: false },
          { shared: true },
        );
      const first = await incoming("pilot-1"),
        duplicate = await incoming("pilot-1");
      expect(first.stored).toBe(true);
      expect(duplicate).toMatchObject({ stored: false, rowId: first.rowId });
      const queued = await scoped(ws, p1, async (tx) => {
        const events = await tx.outbox.findMany({
          where: { projectId: p1, topic: "webmail_work_intake" },
        });
        expect(events).toHaveLength(1);
        return tx.entity.findUniqueOrThrow({
          where: { id: events[0]!.entityId },
        });
      });
      const worker = registeredJobs().get("webmail_work_intake")!;
      const dispatch = () =>
        worker.handler({
          scope: { ...scope, userId: "worker" },
          jobId: queued.id,
          job: queued.data as Record<string, unknown>,
          executionMode: "test",
        });
      await Promise.all([dispatch(), dispatch()]);
      const items = async () =>
        (await call("GET", path + "/work-intake")).json().items;
      const [proposal] = await items();
      expect(await items()).toHaveLength(1);
      expect(proposal.state).toBe("proposed");
      const review = (id: string, approve: boolean) =>
        call("POST", path + "/work-intake/" + id, { approve });
      expect((await review(proposal.id, false)).json()).toEqual({
        state: "rejected",
        taskId: null,
      });
      expect((await review(proposal.id, true)).json()).toEqual({
        state: "rejected",
        taskId: null,
      });
      expect(
        (await call("GET", base + "/work/tasks?q=estimate")).json().total,
      ).toBe(0);
      let calls = 0;
      setAutomationFetchForTests(async (_url, init) => {
        calls++;
        expect(String(init?.body)).not.toContain("private body");
        throw new Error("Synthetic timeout");
      });
      Object.assign(process.env, {
        EXECUTION_MODE: "live",
        ENABLE_EXTERNAL_WRITES: "true",
      });
      const second = await incoming("pilot-2");
      await processWorkMail(scope, second.rowId);
      await processWorkMail(scope, second.rowId);
      const pending = (await items()).find(
        (i: { state: string }) => i.state === "outcome_unknown",
      );
      expect(calls).toBe(1);
      expect((await review(pending.id, true)).statusCode).toBe(409);
      expect(
        (await callback(p1, pending.runId, { status: "completed" })).statusCode,
      ).toBe(200);
      const releases = await Promise.all([
        review(pending.id, true),
        review(pending.id, true),
      ]);
      expect(releases[0]!.json().taskId).toBeTruthy();
      expect(releases[1]!.json()).toEqual(releases[0]!.json());
      expect(
        (await call("GET", base + "/work/tasks?q=estimate")).json().total,
      ).toBe(1);
      await call(
        "DELETE",
        "/api/organizations/" + ws + "/connection-grants/" + grantId,
      );
      const third = await incoming("pilot-3");
      await expect(processWorkMail(scope, third.rowId)).rejects.toThrow(
        "NOT_FOUND",
      );
      expect(calls).toBe(1);
      grantId = (
        await call(
          "POST",
          "/api/organizations/" +
            ws +
            "/connections/" +
            connectionId +
            "/grants",
          { projectId: p1, purposes: ["automation"] },
        )
      ).json().id;
    } finally {
      for (const key of [
        "ORBIT_FILES",
        "FILES_BACKEND",
        "FILES_ENCRYPTION_KEY",
        "EXECUTION_MODE",
        "ENABLE_EXTERNAL_WRITES",
        "ORBIT_WORK",
        "ORBIT_WEBMAIL",
        "ORBIT_MODULES",
        "WEBMAIL_ORIGIN",
        "WEBMAIL_BRIDGE_SECRET",
      ])
        if (old[key] === undefined) delete process.env[key];
        else process.env[key] = old[key];
      setAutomationFetchForTests(null);
    }
  });
  it("ends triggers and callbacks once the grant is revoked", async () => {
    const trigger = await call("POST", `/api/projects/${p1}/workflow-runs`, { bindingId, event: "ticket.closed" });
    const pending = trigger.json().id;
    expect((await call("DELETE", `/api/organizations/${ws}/connection-grants/${grantId}`)).statusCode).toBe(204);
    expect((await call("POST", `/api/projects/${p1}/workflow-runs`, { bindingId, event: "ticket.closed" })).statusCode).toBe(404);
    expect((await callback(p1, pending, { status: "completed" })).statusCode).toBe(404);
  });
});
