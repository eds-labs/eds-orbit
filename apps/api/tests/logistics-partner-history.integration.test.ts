import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authDb, scoped, type DbTx } from "../../../packages/db/src/index.ts";
import type { Scope } from "../../../packages/schemas/src/index.ts";
import {
  logisticsPartnerHistoryDetailView,
  logisticsPartnerHistoryView,
} from "../../../packages/schemas/src/logistics-partner-history.ts";
import { shippingClassView } from "../../../packages/schemas/src/logistics-shipping-classes.ts";
import { makeAuth } from "../src/auth.ts";
import { registeredValidateShippingClass } from "../src/platform/modules/contributions.ts";
import { createStockItem } from "../src/modules/inventory/contract.ts";
import {
  createReturn,
  createShipment,
  receiveReturn,
  recordTracking,
} from "../src/modules/logistics/contract.ts";
import {
  defaultEntitlements,
  setEntitlementsResolver,
} from "../src/platform/entitlements/entitlements.ts";
import { storeGeneratedPdf } from "../src/platform/files/files.ts";
import { buildServer } from "../src/server.ts";

const privateMarker =
  "synthetic restricted parcel, return and tracking content";
const actors = ["owner", "editor", "viewer", "customer"] as const;
type Actor = (typeof actors)[number];
const trackingAt = "2026-03-06T14:13:00.090Z";

async function partner(
  tx: DbTx,
  tenant: Pick<Scope, "workspaceId" | "projectId">,
  key: string,
) {
  const identity = await tx.financeCounterparty.create({
    data: {
      ...tenant,
      id: randomUUID(),
      name: `Fixture business ${key}`,
      normalizedName: `fixture business ${key}`,
      roles: ["customer"],
      taxId: privateMarker,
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
  return { partnerId: identity.id, companyId: company.id };
}

async function nativeDelivery(
  tx: DbTx,
  tenant: Pick<Scope, "workspaceId" | "projectId">,
  companyId: string,
  itemId: string,
  key: string,
) {
  const offer = await tx.financeSaleOffer.create({
    data: {
      ...tenant,
      id: randomUUID(),
      companyId,
      externalKey: `offer-${key}`,
      revision: 1,
      snapshot: { address: privateMarker },
    },
  });
  const order = await tx.financeSaleOrder.create({
    data: {
      ...tenant,
      id: randomUUID(),
      offerId: offer.id,
      externalKey: `order-${key}`,
    },
  });
  const line = await tx.financeSaleLine.create({
    data: {
      ...tenant,
      id: randomUUID(),
      orderId: order.id,
      itemId,
      position: 0,
      quantity: 3,
      delivered: 3,
      unitNet: "1",
      taxBasisPoints: 1900,
      description: privateMarker,
    },
  });
  const delivery = await tx.financeDelivery.create({
    data: {
      ...tenant,
      id: randomUUID(),
      orderId: order.id,
      externalKey: `delivery-${key}`,
      requestHash: privateMarker,
      deliveredOn: new Date("2026-03-01T00:00:00.000Z"),
      lines: [{ lineId: line.id, quantity: 3 }],
    },
  });
  return { deliveryId: delivery.id, lines: [{ lineId: line.id, quantity: 1 }] };
}

async function storeBookedFixture(tx: DbTx, scope: Scope, id: string) {
  // Persist the dispatch evidence locally without invoking any carrier.
  const label = await storeGeneratedPdf(tx, scope, {
    moduleId: "logistics",
    bytes: Buffer.from(`%PDF-1.7 ${privateMarker}`),
    name: "fixture-label.pdf",
  });
  await tx.financeShipment.update({
    where: { id },
    data: {
      labelFileId: label.id,
      bookingId: `${privateMarker} booking`,
      trackingNumber: `${privateMarker} tracking`,
      costMinor: 1234,
      currency: "EUR",
      bookingState: "booked",
      status: "label_created",
    },
  });
}

describe.skipIf(
  !process.env.TEST_DATABASE_URL || !process.env.TEST_AUTH_DATABASE_URL,
)("AP02 Logistics history by partner", () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let scope: Scope;
  let sibling: string;
  let disabled: string;
  let foreign: string;
  let target: Awaited<ReturnType<typeof partner>>;
  let unrelated: Awaited<ReturnType<typeof partner>>;
  let siblingPartner: Awaited<ReturnType<typeof partner>>;
  let foreignPartner: Awaited<ReturnType<typeof partner>>;
  let outboundId: string;
  let tiedOutboundId: string;
  let unrelatedShipmentId: string;
  let returnedShipmentId: string;
  let returnId: string;
  let invalidCompanyReturnId: string;
  let invalidDeliveryReturnId: string;
  let outboundCreatedAt: string;
  let receivedAt: string;
  const outboundEvents: string[] = [];
  let inboundEventId: string;
  const people = new Map<
    Actor,
    { id: string; email: string; cookie: string }
  >();
  const workspaces: string[] = [];

  function history(
    query: string,
    {
      recordId,
      actor = "owner",
      projectId = scope.projectId,
      partnerId = target.partnerId,
    }: {
      recordId?: string;
      actor?: Actor;
      projectId?: string;
      partnerId?: string;
    } = {},
  ) {
    const path = `/api/projects/${projectId}/finance/shipping/partners/${partnerId}/history`;
    return app.inject({
      method: "GET",
      url: `${path}${recordId ? `/${recordId}` : ""}?${query}`,
      headers: {
        origin: process.env.APP_ORIGIN!,
        cookie: people.get(actor)!.cookie,
      },
    });
  }

  type HistoryResponse = Awaited<ReturnType<typeof history>>;
  function success(result: HistoryResponse) {
    expect(result.statusCode, result.body).toBe(200);
    expect(result.headers["cache-control"]).toBe("private, no-store");
    expect(result.body).not.toContain(privateMarker);
    return result.json() as unknown;
  }

  beforeAll(async () => {
    for (const [key, value] of Object.entries({
      ORBIT_MODULES: "true",
      ORBIT_MODULE_ROLES: "true",
      ORBIT_LOGISTICS: "true",
      ORBIT_INVENTORY: "true",
      ORBIT_SALES: "true",
      ORBIT_CRM: "false",
      ORBIT_FINANCE: "false",
      ORBIT_ENTITLEMENT_MODE: "internal",
      ORBIT_FILES: "true",
      FILES_BACKEND: "database",
      FILES_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
      EXECUTION_MODE: "test",
      ENABLE_EXTERNAL_WRITES: "false",
    }))
      vi.stubEnv(key, value);
    app = await buildServer();

    for (const [index, actor] of actors.entries()) {
      const email = `ap02-logistics-history-${randomUUID()}@example.invalid`;
      const password = randomBytes(24).toString("base64url");
      const { user } = await makeAuth().api.signUpEmail({
        body: { email, password, name: `Logistics fixture ${actor}` },
      });
      const result = await app.inject({
        method: "POST",
        url: "/api/auth/sign-in/email",
        remoteAddress: `198.18.96.${index + 60}`,
        headers: { origin: process.env.APP_ORIGIN! },
        payload: { email, password },
      });
      expect(result.statusCode).toBe(200);
      const cookies = result.headers["set-cookie"];
      people.set(actor, {
        id: user.id,
        email,
        cookie: (Array.isArray(cookies) ? cookies : [cookies])
          .map((cookie) => cookie!.split(";")[0])
          .join("; "),
      });
    }
    const workspace = await authDb.workspace.create({
      data: {
        name: "AP02 Logistics fixture",
        members: {
          create: (["owner", "editor", "viewer"] as const).map((role) => ({
            userId: people.get(role)!.id,
            role: role === "owner" ? "owner" : "viewer",
          })),
        },
      },
    });
    workspaces.push(workspace.id);

    async function project(name: string, enabled: boolean, seedSource = false) {
      const { id } = await authDb.project.create({
        data: {
          workspaceId: workspace.id,
          name,
          members: {
            create: (["editor", "viewer"] as const).map((role) => ({
              userId: people.get(role)!.id,
              role,
            })),
          },
        },
      });
      await scoped(workspace.id, id, (tx) =>
        tx.projectModule.createMany({
          data: [
            { moduleId: "logistics", enabled },
            ...(seedSource
              ? [
                  { moduleId: "sales", enabled: true },
                  { moduleId: "inventory", enabled: true },
                ]
              : []),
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

    scope = {
      workspaceId: workspace.id,
      projectId: await project("Logistics history", true, true),
      userId: people.get("owner")!.id,
      role: "owner",
    };
    sibling = await project("Sibling project", true);
    disabled = await project("Disabled Logistics", false);
    const outsider = await authDb.workspace.create({
      data: {
        name: "Foreign Logistics tenant",
        projects: { create: { name: "Foreign Logistics" } },
      },
      include: { projects: true },
    });
    workspaces.push(outsider.id);
    foreign = outsider.projects[0]!.id;
    siblingPartner = await scoped(scope.workspaceId, sibling, (tx) =>
      partner(
        tx,
        { workspaceId: scope.workspaceId, projectId: sibling },
        "sibling",
      ),
    );
    foreignPartner = await scoped(outsider.id, foreign, (tx) =>
      partner(tx, { workspaceId: outsider.id, projectId: foreign }, "foreign"),
    );

    const tenant = {
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
    };
    await scoped(scope.workspaceId, scope.projectId, async (tx) => {
      target = await partner(tx, tenant, "target");
      unrelated = await partner(tx, tenant, "unrelated");
      const stock = await createStockItem(tx, scope, {
        sku: "AP02-LOGISTICS-HISTORY",
        variant: "Synthetic dispatch product",
        unit: "piece",
        location: "test",
      });
      const delivery = await nativeDelivery(
        tx,
        tenant,
        target.companyId,
        stock.id,
        "target",
      );
      const otherDelivery = await nativeDelivery(
        tx,
        tenant,
        unrelated.companyId,
        stock.id,
        "unrelated",
      );
      const address = {
        name: privateMarker,
        street: privateMarker,
        postalCode: "12345",
        city: "Berlin",
        country: "DE",
      };
      const packageInfo = {
        carrier: "local-fixture",
        service: privateMarker,
        parcel: {
          sender: address,
          recipient: address,
          weightGrams: 500,
          lengthMm: 200,
          widthMm: 100,
          heightMm: 80,
        },
      };
      const outbound = await createShipment(tx, scope, {
        externalKey: "outbound-original",
        ...delivery,
        ...packageInfo,
      });
      outboundId = outbound.id;
      outboundCreatedAt = outbound.createdAt.toISOString();
      await storeBookedFixture(tx, scope, outboundId);
      for (let index = 0; index < 27; index++) {
        const event = await recordTracking(tx, scope, outboundId, {
          externalKey: `${privateMarker}-event-${index}`,
          state: index === 26 ? "delivered" : "in_transit",
          occurredAt: trackingAt,
        });
        outboundEvents.push(event.id);
      }

      const ret = await createReturn(tx, scope, outboundId, {
        externalKey: "return-native",
        reason: privateMarker,
        customerMessage: privateMarker,
      });
      returnId = ret.id;
      returnedShipmentId = ret.shipmentId;
      await storeBookedFixture(tx, scope, returnedShipmentId);
      inboundEventId = (
        await recordTracking(tx, scope, returnedShipmentId, {
          externalKey: privateMarker,
          state: "delivered",
          occurredAt: trackingAt,
        })
      ).id;
      const received = await receiveReturn(tx, scope, returnId);
      receivedAt = received.receivedAt!.toISOString();

      // Match the native row timestamp exactly to exercise UUID tie paging.
      const seededShipment = (
        externalKey: string,
        {
          companyId,
          deliveryId,
          originShipmentId,
        }: {
          companyId: string;
          deliveryId: string;
          originShipmentId?: string;
        },
      ) =>
        tx.financeShipment.create({
          data: {
            ...tenant,
            id: randomUUID(),
            companyId,
            deliveryId,
            originShipmentId: originShipmentId ?? null,
            externalKey,
            requestHash: privateMarker,
            providerReference: `${privateMarker}-${externalKey}`,
            ...packageInfo,
            lines: delivery.lines,
            createdAt: outbound.createdAt,
          },
        });
      tiedOutboundId = (
        await seededShipment("outbound-tied", {
          ...delivery,
          companyId: target.companyId,
        })
      ).id;
      unrelatedShipmentId = (
        await createShipment(tx, scope, {
          ...otherDelivery,
          externalKey: "outbound-unrelated",
          ...packageInfo,
        })
      ).id;
      const wrongCompanyInbound = await seededShipment(
        "wrong-company-inbound",
        {
          ...otherDelivery,
          companyId: unrelated.companyId,
          originShipmentId: unrelatedShipmentId,
        },
      );
      const wrongDeliveryInbound = await seededShipment(
        "wrong-delivery-inbound",
        {
          ...otherDelivery,
          companyId: target.companyId,
          originShipmentId: tiedOutboundId,
        },
      );
      const inconsistent = (
        key: string,
        originShipmentId: string,
        shipmentId: string,
      ) =>
        tx.financeReturnCase.create({
          data: {
            ...tenant,
            id: randomUUID(),
            companyId: target.companyId,
            originShipmentId,
            shipmentId,
            externalKey: key,
            requestHash: privateMarker,
            reason: privateMarker,
            customerMessage: privateMarker,
            createdBy: scope.userId,
          },
        });
      invalidCompanyReturnId = (
        await inconsistent(
          "return-wrong-company",
          unrelatedShipmentId,
          wrongCompanyInbound.id,
        )
      ).id;
      invalidDeliveryReturnId = (
        await inconsistent(
          "return-wrong-delivery",
          tiedOutboundId,
          wrongDeliveryInbound.id,
        )
      ).id;
      for (const shipmentId of [
        wrongCompanyInbound.id,
        wrongDeliveryInbound.id,
      ]) {
        await tx.financeTrackingEvent.create({
          data: {
            ...tenant,
            id: randomUUID(),
            shipmentId,
            externalKey: privateMarker,
            state: "in_transit",
            occurredAt: new Date(trackingAt),
            notified: false,
          },
        });
      }

      const customer = people.get("customer")!;
      const contact = await tx.crmContact.create({
        data: {
          ...tenant,
          id: randomUUID(),
          companyId: target.companyId,
          name: "Portal-only contact",
          email: customer.email,
        },
      });
      await tx.customerPortalMember.create({
        data: {
          ...tenant,
          id: randomUUID(),
          companyId: target.companyId,
          contactId: contact.id,
          email: customer.email,
          tokenHash: randomBytes(32).toString("hex"),
          expiresAt: new Date(Date.now() + 60_000),
          redeemedAt: new Date(),
          userId: customer.id,
          createdBy: scope.userId,
        },
      });
      await tx.financeCounterparty.update({
        where: { id: target.partnerId },
        data: { blockedAt: new Date() },
      });
      await tx.projectModule.updateMany({
        where: { ...tenant, moduleId: { in: ["sales", "inventory"] } },
        data: { enabled: false },
      });
    });
    vi.stubEnv("ORBIT_SALES", "false");
    vi.stubEnv("ORBIT_INVENTORY", "false");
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

  it("manages stable Logistics classes with project, role, audit and version guards", async () => {
    function request({
      method = "GET",
      actor = "owner",
      projectId = scope.projectId,
      id,
      payload,
    }: {
      method?: "GET" | "POST" | "PATCH";
      actor?: Actor;
      projectId?: string;
      id?: string;
      payload?: Record<string, unknown>;
    } = {}) {
      return app.inject({
        method,
        url: `/api/projects/${projectId}/finance/shipping/classes${id ? `/${id}` : ""}`,
        headers: {
          origin: process.env.APP_ORIGIN!,
          cookie: people.get(actor)!.cookie,
        },
        payload,
      });
    }

    const input = {
      code: "  standard  ",
      name: "Standard parcel",
      kind: "standard",
    };
    const write = { method: "POST" as const, payload: input };
    expect((await request({ ...write, actor: "editor" })).statusCode).toBe(403);
    expect((await request({ actor: "viewer" })).statusCode).toBe(403);
    expect((await request({ projectId: foreign })).statusCode).toBe(404);
    expect((await request({ projectId: disabled })).statusCode).toBe(404);
    const create = await request(write);
    expect(create.statusCode, create.body).toBe(200);
    const item = shippingClassView.parse(create.json());
    expect(item).toMatchObject({ code: "STANDARD", active: true, version: 1 });
    expect((await request(write)).json()).toEqual(item);
    expect(
      (await request({ ...write, payload: { ...input, name: "Different" } }))
        .statusCode,
    ).toBe(409);
    const listing = await request({ actor: "editor" });
    expect(listing.headers["cache-control"]).toBe("private, no-store");
    expect(listing.json()).toEqual({ items: [item] });
    expect((await request({ projectId: sibling })).json()).toEqual({
      items: [],
    });

    const validate = registeredValidateShippingClass()!;
    await scoped(scope.workspaceId, scope.projectId, (tx) =>
      validate(tx, scope, item.id),
    );
    await expect(
      scoped(scope.workspaceId, sibling, (tx) =>
        validate(tx, { ...scope, projectId: sibling }, item.id),
      ),
    ).rejects.toThrow("SHIPPING_CLASS_UNAVAILABLE");
    const patch = {
      method: "PATCH" as const,
      id: item.id,
      payload: { version: item.version, active: false, kind: "bulky" },
    };
    const revisions = await Promise.all([request(patch), request(patch)]);
    expect(revisions.map((revision) => revision.statusCode).sort()).toEqual([
      200, 409,
    ]);
    expect(
      revisions.find((revision) => revision.statusCode === 200)!.json(),
    ).toEqual({
      ...item,
      active: false,
      kind: "bulky",
      version: 2,
    });
    await expect(
      scoped(scope.workspaceId, scope.projectId, (tx) =>
        validate(tx, scope, item.id),
      ),
    ).rejects.toThrow("SHIPPING_CLASS_UNAVAILABLE");
    const actions = await scoped(scope.workspaceId, scope.projectId, (tx) =>
      tx.auditEvent.findMany({
        where: { resourceId: item.id },
        select: { action: true, actorId: true },
      }),
    );
    expect(actions.sort((a, b) => a.action.localeCompare(b.action))).toEqual([
      { action: "logistics.shipping-class.created", actorId: scope.userId },
      { action: "logistics.shipping-class.updated", actorId: scope.userId },
    ]);
  });

  it("pages only the archived partner's outbound shipments and separately lists native returns", async () => {
    const first = logisticsPartnerHistoryView.parse(
      success(await history("kind=shipment&limit=1", { actor: "editor" })),
    );
    const [row] = first.items;
    expect(row).toBeDefined();
    expect(first.next).toEqual({ createdAt: outboundCreatedAt, id: row!.id });
    const after = new URLSearchParams({
      kind: "shipment",
      limit: "1",
      afterCreatedAt: first.next!.createdAt,
      afterId: first.next!.id,
    });
    const second = logisticsPartnerHistoryView.parse(
      success(await history(after.toString())),
    );
    expect(second.next).toBeNull();
    expect(
      new Set([...first.items, ...second.items].map(({ id }) => id)),
    ).toEqual(new Set([outboundId, tiedOutboundId]));
    expect(
      [...first.items, ...second.items].find(({ id }) => id === outboundId),
    ).toStrictEqual({
      id: outboundId,
      reference: "outbound-original",
      createdAt: outboundCreatedAt,
      kind: "shipment",
      state: "delivered",
      bookingState: "booked",
      lastEventAt: trackingAt,
    });
    const returns = logisticsPartnerHistoryView.parse(
      success(await history("kind=return")),
    );
    expect(returns.items).toHaveLength(3);
    expect(returns.items.find(({ id }) => id === returnId)).toMatchObject({
      kind: "return",
      state: "received",
      receivedAt,
    });
    expect((await history("kind=shipment&limit=101")).statusCode).toBe(400);
    expect(
      (await history(`kind=shipment&afterId=${outboundId}`)).statusCode,
    ).toBe(400);
  });

  it("returns scoped tracking and proves inbound return provenance before projection", async () => {
    const detail = async (recordId: string, kind: string) =>
      logisticsPartnerHistoryDetailView.parse(
        success(await history(`kind=${kind}`, { recordId })),
      );
    const outbound = await detail(outboundId, "shipment");
    expect(outbound.origin).toBeNull();
    expect(outbound.tracking).toHaveLength(25);
    expect(outbound.hasEarlierTracking).toBe(true);
    expect(outbound.tracking.map(({ id }) => id)).toEqual(
      [...outboundEvents].sort().reverse().slice(0, 25),
    );

    const returned = await detail(returnId, "return");
    expect(returned).toMatchObject({
      record: { id: returnId, state: "received", receivedAt },
      origin: { id: outboundId, kind: "shipment" },
      tracking: [
        { id: inboundEventId, state: "delivered", occurredAt: trackingAt },
      ],
      hasEarlierTracking: false,
    });
    const wrongCompany = await detail(invalidCompanyReturnId, "return");
    expect(wrongCompany).toMatchObject({
      origin: null,
      tracking: [],
      hasEarlierTracking: false,
    });
    const wrongDelivery = await detail(invalidDeliveryReturnId, "return");
    expect(wrongDelivery).toMatchObject({
      origin: { id: tiedOutboundId },
      tracking: [],
      hasEarlierTracking: false,
    });

    for (const [recordId, kind] of [
      [outboundId, "return"],
      [returnId, "shipment"],
      [returnedShipmentId, "shipment"],
      [unrelatedShipmentId, "shipment"],
      [randomUUID(), "return"],
    ] as const) {
      expect((await history(`kind=${kind}`, { recordId })).statusCode).toBe(
        404,
      );
    }
    expect(
      (
        await history("kind=shipment", {
          partnerId: unrelated.partnerId,
          recordId: outboundId,
        })
      ).statusCode,
    ).toBe(404);
  });

  it("denies missing project, portal and source rights on both routes, including after a same-session revoke", async () => {
    for (const recordId of [undefined, outboundId]) {
      for (const partnerId of [
        siblingPartner.partnerId,
        foreignPartner.partnerId,
        randomUUID(),
      ]) {
        const response = await history("kind=shipment", {
          partnerId,
          recordId,
        });
        expect(response.statusCode).toBe(404);
        expect(response.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
      }
      expect(
        (await history("kind=shipment", { actor: "viewer", recordId }))
          .statusCode,
      ).toBe(403);
      expect(
        (await history("kind=shipment", { actor: "customer", recordId }))
          .statusCode,
      ).toBe(404);
      expect(
        (await history("kind=shipment", { projectId: foreign, recordId }))
          .statusCode,
      ).toBe(404);
      const off = await history("kind=shipment", {
        projectId: disabled,
        recordId,
      });
      expect(off.statusCode).toBe(404);
      expect(off.json()).toMatchObject({ error: { code: "MODULE_DISABLED" } });
    }
    success(
      await history("kind=shipment", { actor: "editor", recordId: outboundId }),
    );
    const member = {
      projectId: scope.projectId,
      userId: people.get("editor")!.id,
      moduleId: "logistics",
    };
    await authDb.projectMemberModuleRole.create({
      data: { ...member, workspaceId: scope.workspaceId, role: "viewer" },
    });
    try {
      expect(
        (await history("kind=shipment", { actor: "editor" })).statusCode,
      ).toBe(403);
      expect(
        (
          await history("kind=shipment", {
            actor: "editor",
            recordId: outboundId,
          })
        ).statusCode,
      ).toBe(403);
    } finally {
      await authDb.projectMemberModuleRole.delete({
        where: { projectId_userId_moduleId: member },
      });
    }

    const grant = defaultEntitlements();
    const { logistics: _logistics, ...modules } = grant.license!.modules;
    setEntitlementsResolver(() => ({
      ...grant,
      modulesAllowed: new Set(
        [...grant.modulesAllowed!].filter((module) => module !== "logistics"),
      ),
      license: { ...grant.license!, modules },
    }));
    try {
      expect((await history("kind=shipment")).statusCode).toBe(403);
      expect(
        (await history("kind=shipment", { recordId: outboundId })).statusCode,
      ).toBe(403);
    } finally {
      setEntitlementsResolver();
    }
  });
});
