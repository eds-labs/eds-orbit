import { expect, test, type Page } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";
import { browserHardware } from "@orbit/desktop-core";

const projectId = "00000000-0000-4000-8000-000000000001";
const orderId = "00000000-0000-4000-8000-000000000002";

async function setupStation(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(
    ({ projectId, orderId, hardwareSnapshot }) => {
      const uuid = (suffix: string) =>
        `00000000-0000-4000-8000-0000000000${suffix}`;
      const taskId = uuid("03");
      let sessionId = uuid("04");
      const pieceId = uuid("05");
      const item = {
        lineId: uuid("06"),
        itemId: uuid("07"),
        articleId: uuid("08"),
        itemTitle: "Montagewinkel",
        sku: "0040101",
        quantity: "5",
        unitCode: "pcs",
      };
      const packedArticles = [
        {
          ...item,
          lineId: uuid("22"),
          itemId: uuid("23"),
          articleId: uuid("24"),
          itemTitle: "USB-C-Ladekabel, 2 m",
          sku: "USB-C-200",
          quantity: "2",
        },
        {
          ...item,
          lineId: uuid("25"),
          itemId: uuid("26"),
          articleId: uuid("27"),
          itemTitle: "Kabelhalter",
          sku: "KH-140",
          quantity: "1",
        },
        {
          ...item,
          lineId: uuid("28"),
          itemId: uuid("29"),
          articleId: uuid("30"),
          itemTitle: "Netzadapter 30 W",
          sku: "NA-030",
          quantity: "1",
        },
      ];
      const station = {
        projectId,
        stationId: uuid("09"),
        warehouseId: uuid("10"),
        deviceId: uuid("11"),
        stationName: "Packtisch Nord",
        role: "operator",
        multiParcel: true,
      };
      const row = {
        id: taskId,
        orderReference: "SO-10512",
        customer: "Werkstatt Linden",
        methodName: "DHL Paket",
        positionCount: 4,
        promisedDeliveryOn: "2026-12-29",
      };
      const rows = [
        row,
        {
          ...row,
          id: uuid("31"),
          orderReference: "SO-10518",
          customer: "Montage Nord",
          methodName: "UPS Standard",
        },
        {
          ...row,
          id: uuid("32"),
          orderReference: "SO-10521",
          customer: "Metallbau Hain",
          methodName: "DPD Classic",
          promisedDeliveryOn: "2026-12-30",
        },
        {
          ...row,
          id: uuid("33"),
          orderReference: "SO-10523",
          customer: "Technik Sonnberg",
          methodName: "DHL Paket",
          promisedDeliveryOn: "2026-12-30",
        },
        {
          ...row,
          id: uuid("34"),
          orderReference: "SO-10527",
          customer: "Werkservice Klee",
          methodName: "GLS Paket",
          promisedDeliveryOn: "2027-01-04",
        },
      ];
      let selectedRow = row;
      const secondPieceId = uuid("35");
      const articles = [item, ...packedArticles];
      const positionKey = ({
        lineId,
        itemId,
      }: {
        lineId: string;
        itemId: string;
      }) => `${lineId}:${itemId}`;
      const quantities = new Map([
        [pieceId, new Map<string, number>()],
        [
          secondPieceId,
          new Map(
            packedArticles.map((article) => [
              positionKey(article),
              Number(article.quantity),
            ]),
          ),
        ],
      ]);
      function piecePositions(id: string) {
        return articles.flatMap(({ lineId, itemId }) => {
          const quantity =
            quantities.get(id)?.get(positionKey({ lineId, itemId })) ?? 0;
          return quantity
            ? [{ lineId, itemId, quantity: String(quantity) }]
            : [];
        });
      }
      let revision = 1;
      let profile: {
        id: string; server: string; projectId: string | null; stationId: string | null;
        deviceId: string | null; stationName: string | null; hardwareReady: boolean;
        revokePending: boolean;
      } | null = null;
      const savedReceipts = new Map<string, unknown>();
      let claimCount = 0;
      let failure = "";
      let status = "active";
      let deliveryId: string | null = null;
      let dimensionsMm: number[] | null = [400, 300, 200];
      let weightG: number | null = 5200;
      let activePiece = pieceId;
      let shipmentReady = false;
      const shipmentId = uuid("12");
      const deliveryJob = uuid("13");
      const labelJob = uuid("14");
      const printStates = new Map<string, string>();
      const calls: string[] = [];
      const observations = new Map<
        string,
        { requestId: string; outcome: string }
      >();
      Object.assign(window, {
        isTauri: true,
        packtischTest: {
          calls,
          failNext(mode: string) {
            failure = mode;
          },
        },
        __TAURI_INTERNALS__: {
          async invoke(
            command: string,
            args: { request: Record<string, unknown> },
          ) {
            const request = args.request;
            if (command === "hardware_request") return hardwareSnapshot;
            const view = (observation?: object) => ({
              id: sessionId,
              taskId: selectedRow.id,
              status,
              generation: 1,
              revision,
              leaseUntil: new Date(Date.now() + 120_000).toISOString(),
              deliveryId,
              observation,
              draft: {
                activePiece,
                pieces: [
                  {
                    id: pieceId,
                    packagingId: null,
                    weightG,
                    dimensionsMm,
                    positions: piecePositions(pieceId),
                  },
                  {
                    id: secondPieceId,
                    packagingId: null,
                    dimensionsMm: [300, 200, 150],
                    weightG: 1300,
                    positions: piecePositions(secondPieceId),
                  },
                ],
              },
            });
            switch (request.type) {
              case "profile":
                return {
                  profile, version: "0.2.0-beta.1", bundleId: "com.edslabs.orbit.packtisch.beta",
                  channel: "beta", commit: null, build: null, platform: "browser", architecture: "fixture",
                };
              case "probe":
                return {
                  product: "Orbit ERP", serverVersion: "fixture", protocol: { min: 1, max: 1 },
                  minDesktopVersion: "0.2.0-beta.1",
                };
              case "signIn":
                profile = {
                  id: uuid("96"), server: String(request.server), projectId: null,
                  stationId: null, deviceId: null, stationName: null,
                  hardwareReady: false, revokePending: false,
                };
                return { signedIn: true };
              case "resume":
                return { signedIn: true };
              case "projects":
                return { items: [{ id: projectId, name: "Versand", workspaceName: "Pilot" }], cursor: null };
              case "selectProject":
                if (!profile || request.projectId !== projectId) throw "NOT_FOUND";
                profile.projectId = projectId;
                return { items: [{
                  id: station.stationId, name: station.stationName, site: "Standort Nord",
                  warehouseName: "Hauptlager",
                }] };
              case "enroll":
                if (!profile || request.stationId !== station.stationId) throw "NOT_FOUND";
                profile.stationId = station.stationId;
                profile.stationName = station.stationName;
                profile.deviceId = station.deviceId;
                return { stationId: station.stationId, deviceId: station.deviceId };
              case "finishHardware":
                if (!profile) throw "NOT_FOUND";
                profile.hardwareReady = true;
                return { ready: true };
              case "scanRecoveries":
                return { items: [...savedReceipts.values()] };
              case "saveScanRecovery":
                if (request.entry) savedReceipts.set(String(request.sessionId), request.entry);
                else savedReceipts.delete(String(request.sessionId));
                return null;
              case "context":
                return {
                  ...station,
                  current: claimCount && status !== "cancelled"
                    ? { id: sessionId, taskId: selectedRow.id }
                    : null,
                };
              case "packaging":
              case "recoveries":
                return { items: [] };
              case "orders": {
                const query =
                  typeof request.query === "string"
                    ? request.query.toLowerCase()
                    : "";
                return {
                  items: rows.filter((entry) =>
                    [
                      entry.orderReference,
                      entry.customer,
                      entry.methodName,
                    ].some((value) => value.toLowerCase().includes(query)),
                  ),
                  cursor: null,
                };
              }
              case "heartbeat":
                return { serverTime: new Date().toISOString() };
              case "claim": {
                const match = rows.find((entry) => entry.id === request.taskId);
                if (!match) throw "PACKTISCH_ORDER_NOT_READY";
                selectedRow = match;
                claimCount++;
                if (status === "cancelled") {
                  sessionId = uuid("39");
                  revision = 1;
                  status = "active";
                }
                return view();
              }
              case "claimBarcode":
                if (request.barcode !== `ORBIT:${orderId}`)
                  throw "PACKTISCH_ORDER_NOT_READY";
                selectedRow = row;
                claimCount++;
                return view();
              case "order":
                return {
                  reference: selectedRow.orderReference,
                  methodName: selectedRow.methodName,
                  groups: [{ positions: [item, ...packedArticles] }],
                };
              case "image":
                throw "NOT_FOUND";
              case "session":
                return view(observations.get(String(request.observationId)));
              case "shipments":
                return {
                  shipments: shipmentReady
                    ? [
                        {
                          shipmentId,
                          status: "label_created",
                          labelFileId: uuid("16"),
                          dispatchedAt: null,
                        },
                      ]
                    : [],
                  printJobs: [...printStates].map(([jobId, state]) => ({
                    id: jobId,
                    state,
                    kind: jobId === labelJob ? "label" : "delivery",
                    sourceId: jobId === labelJob ? shipmentId : deliveryId,
                  })),
                };
              case "prepareShipment":
                shipmentReady = true;
                return { shipmentId };
              case "queuePrint": {
                const input = request.input as { kind: string };
                return {
                  jobs: [
                    {
                      id: input.kind === "label" ? labelJob : deliveryJob,
                      state: "queued",
                    },
                  ],
                };
              }
              case "print": {
                const jobId = String(request.id);
                const state = jobId === labelJob ? "unknown" : "accepted";
                printStates.set(jobId, state);
                return { id: jobId, state };
              }
              case "action": {
                const input = request.input as Record<string, unknown>;
                if (input.revision !== revision)
                  throw "PACKTISCH_REVISION_CHANGED";
                calls.push(String(input.type));
                if (input.type !== "scan") {
                  if (input.type === "piece") {
                    dimensionsMm = input.dimensionsMm as number[];
                    weightG = input.weightG as number;
                  } else if (input.type === "active-piece") {
                    activePiece = String(input.pieceId);
                  } else if (input.type === "quantity") {
                    const key = positionKey(
                      input.position as { lineId: string; itemId: string },
                    );
                    quantities
                      .get(String(input.pieceId))!
                      .set(key, Number(input.quantity));
                  } else if (input.type === "move") {
                    const key = positionKey(
                      input.position as { lineId: string; itemId: string },
                    );
                    const from = quantities.get(String(input.sourcePieceId))!;
                    const to = quantities.get(String(input.targetPieceId))!;
                    const amount = Number((input.contents as { quantity: string }).quantity);
                    from.set(key, (from.get(key) ?? 0) - amount);
                    to.set(key, (to.get(key) ?? 0) + amount);
                    const observation = { requestId: String(input.requestId), outcome: "accepted" };
                    observations.set(observation.requestId, observation);
                    revision++;
                    if (failure === "accepted") {
                      failure = "";
                      throw "PACKTISCH_CONNECTION_LOST";
                    }
                    return view(observation);
                  } else if (input.type === "cancel") {
                    if (input.confirmed !== true || deliveryId) throw "PACKTISCH_CANCEL_UNAVAILABLE";
                    status = "cancelled";
                    dimensionsMm = null;
                    weightG = null;
                    for (const piece of quantities.values()) piece.clear();
                  } else if (input.type === "check") {
                    const allPacked = articles.every((article) => {
                      const key = positionKey(article);
                      const total = [...quantities.values()].reduce(
                        (sum, map) => sum + (map.get(key) ?? 0),
                        0,
                      );
                      return total === Number(article.quantity);
                    });
                    if (!allPacked || !dimensionsMm || !weightG)
                      throw "PACKTISCH_PARCEL_INPUT_REQUIRED";
                    status = "checked";
                  } else if (input.type === "book") {
                    if (status !== "checked") throw "PACKTISCH_CHECK_REQUIRED";
                    status = "booked";
                    deliveryId = uuid("15");
                  }
                  revision++;
                  return view();
                }
                await new Promise((resolve) => setTimeout(resolve, 220));
                const failureMode = failure;
                failure = "";
                const observation = {
                  requestId: String(input.requestId),
                  outcome: "accepted",
                };
                if (failureMode !== "missing") {
                  const piece = quantities.get(String(input.pieceId))!;
                  const key = positionKey(item);
                  piece.set(key, (piece.get(key) ?? 0) + 1);
                  revision++;
                  observations.set(observation.requestId, observation);
                }
                if (failureMode) throw "PACKTISCH_CONNECTION_LOST";
                return view(observation);
              }
              default:
                throw "PACKTISCH_RESPONSE_INVALID";
            }
          },
        },
      });
    },
    {
      projectId,
      orderId,
      hardwareSnapshot: await browserHardware().snapshot(),
    },
  );
  await page.goto("/");
  await page.getByLabel("Serveradresse").fill("https://example.invalid");
  await page.getByRole("button", { name: "Verbindung prüfen" }).click();
  await expect(page.getByText("Orbit ERP fixture · API kompatibel")).toBeVisible();
  await page.getByRole("button", { name: "Im Browser anmelden" }).click();
  await page.getByRole("combobox", { name: "Projekt", exact: true }).selectOption(projectId);
  await page.getByRole("combobox", { name: "Arbeitsplatz", exact: true }).selectOption({ label: "Hauptlager · Packtisch Nord" });
  await page.getByLabel("Aktivierungscode").fill("ORBIT-PACK-1:fixture");
  await page.getByRole("button", { name: "Arbeitsplatz aktivieren" }).click();
  await page.getByRole("button", { name: "Einrichtung abschließen" }).click();
}

test("cancels a captured pack session after confirmation and reopens an empty session", async ({ page }) => {
  await setupStation(page);
  const preview = page.getByRole("button", { name: "Auftrag ansehen · SO-10512" });
  await preview.click();
  await page.getByRole("button", { name: "Packen starten" }).click();
  const montage = page.getByRole("row", { name: /Montagewinkel/ });
  await montage.getByRole("button", { name: "Menge für Montagewinkel erhöhen" }).click();
  await expect(montage.getByRole("cell", { name: "Rest 4" })).toBeVisible();
  await page.getByRole("button", { name: "Packen abbrechen" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Abbruch bestätigen" }).click();
  await expect(page.getByText("Packen abgebrochen. Der Auftrag ist wieder packbereit.")).toBeVisible();
  await preview.click();
  await page.getByRole("button", { name: "Packen starten" }).click();
  await expect(montage.getByRole("cell", { name: "Rest 5" })).toBeVisible();
});

test("connected station claims by barcode and reconciles ambiguous scans without replay", async ({ page }, testInfo) => {
  await setupStation(page);
  await expect(
    page.getByRole("cell", { name: "Werkstatt Linden" }),
  ).toBeVisible();
  expect(
    (
      await page
        .getByRole("button", { name: "Auftrag ansehen · SO-10512" })
        .boundingBox()
    )?.height,
  ).toBeGreaterThanOrEqual(48);
  await page.screenshot({ path: testInfo.outputPath("auftragsliste.png") });

  await page.getByLabel("Aufträge suchen").fill("unbekannt");
  await page.getByRole("button", { name: "Suchen", exact: true }).click();
  await expect(
    page.getByText("Keine Aufträge zur Suche gefunden."),
  ).toBeVisible();
  await page.getByLabel("Aufträge suchen").clear();
  await page.getByRole("button", { name: "Suchen", exact: true }).click();
  await expect(
    page.getByRole("cell", { name: "Werkstatt Linden" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Auftrag ansehen · SO-10512" }).click();
  await expect(page.getByRole("heading", { name: "Auftrag SO-10512" })).toBeFocused();
  await expect(page.getByRole("button", { name: "Packen starten" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Packen abbrechen" })).toHaveCount(0);
  await page.getByRole("button", { name: "Zur Auftragsliste" }).click();
  await page.getByLabel("Auftragsbarcode").fill(`ORBIT:${orderId}`);
  await page.getByLabel("Auftragsbarcode").press("Enter");
  await expect(
    page.getByRole("heading", { name: "Auftrag SO-10512" }),
  ).toBeFocused();
  const axe = new AxeBuilder({ page }).withTags([
    "wcag2a",
    "wcag2aa",
    "wcag21a",
    "wcag21aa",
  ]);
  expect((await axe.analyze()).violations).toEqual([]);

  const manual = page.getByRole("button", { name: "Artikel manuell" });
  await manual.click();
  await expect(
    page.getByRole("combobox", { name: "Artikelposition" }),
  ).toBeFocused();
  await manual.click();
  await expect(
    page.getByRole("combobox", { name: "Artikelposition" }),
  ).toBeHidden();

  const montage = page.getByRole("row", { name: /Montagewinkel/ });
  const increment = montage.getByRole("button", {
    name: "Menge für Montagewinkel erhöhen",
  });
  const decrement = montage.getByRole("button", {
    name: "Menge für Montagewinkel verringern",
  });
  await expect(decrement).toBeDisabled();
  await increment.focus();
  await increment.press("Enter");
  await expect(montage.getByRole("cell", { name: "Rest 4" })).toBeVisible();
  await expect(increment).toBeFocused();
  await page.getByRole("button", { name: "Packen abbrechen" }).click();
  const cancel = page.getByRole("dialog", { name: "Packen abbrechen?" });
  await expect(cancel.getByText(/Erfasste Mengen/)).toBeVisible();
  await cancel.getByRole("button", { name: "Weiterarbeiten" }).click();
  await expect(montage.getByRole("cell", { name: "Rest 4" })).toBeVisible();
  await decrement.click();
  await expect(montage.getByRole("cell", { name: "Rest 5" })).toBeVisible();

  const cable = page.getByRole("row", { name: /USB-C-Ladekabel/ });
  const removeCable = cable.getByRole("button", { name: /verringern/ });
  const addCable = cable.getByRole("button", { name: /erhöhen/ });
  await expect(removeCable).toBeDisabled();
  await expect(addCable).toBeDisabled();
  await page.getByRole("button", { name: /Packstück 2.*cm/ }).click();
  await removeCable.click();
  await expect(cable.getByRole("cell", { name: "Rest 1" })).toBeVisible();
  await addCable.click();
  await expect(addCable).toBeDisabled();
  const moveCable = page.getByRole("button", { name: /USB-C-Ladekabel.*verschieben/ });
  await moveCable.click();
  const mover = page.getByRole("form", { name: "Inhalt verschieben" });
  await mover.getByLabel("Zielpackstück").selectOption({ label: "Packstück 1" });
  await mover.getByLabel("Menge verschieben").fill("3");
  await expect(mover.getByRole("button", { name: "Verschieben bestätigen" })).toBeDisabled();
  await mover.getByLabel("Menge verschieben").fill("1");
  await mover.getByRole("button", { name: "Verschieben bestätigen" }).click();
  await expect(
    page.getByRole("heading", { name: "Inhalt · Packstück 2" }),
  ).toBeFocused();
  await expect(cable.getByRole("cell", { name: "Rest 0" })).toBeVisible();
  await page.getByRole("button", { name: /Packstück 1.*cm/ }).click();
  await expect(page.getByText("USB-C-200 · USB-C-Ladekabel, 2 m · 1")).toBeVisible();

  const setFailure = (mode: string) =>
    page.evaluate((value) => {
      (
        window as unknown as { packtischTest: { failNext(mode: string): void } }
      ).packtischTest.failNext(value);
    }, mode);

  await moveCable.click();
  await mover.getByLabel("Zielpackstück").selectOption({ label: "Packstück 2" });
  await setFailure("accepted");
  await mover.getByRole("button", { name: "Verschieben bestätigen" }).click();
  await page.getByRole("button", { name: "Verbindung wiederherstellen" }).click();
  await expect(page.getByText("Die letzte Verschiebung ist im ERP bestätigt.")).toBeVisible();
  await expect(mover).toBeHidden();
  await expect(moveCable).toBeHidden();
  await expect(cable.getByRole("cell", { name: "Rest 0" })).toBeVisible();

  const scanner = page.getByLabel("Artikelbarcode", { exact: true });
  const scan = async () => {
    await scanner.fill("0040101");
    await scanner.press("Enter");
  };
  await scan();
  await scan();
  await expect(
    page.getByRole("cell", { name: "Rest 3", exact: true }),
  ).toBeVisible();
  expect((await scanner.boundingBox())!.y).toBeLessThan(600);
  await page.screenshot({
    path: testInfo.outputPath("packansicht.png"),
    fullPage: true,
  });



  await setFailure("accepted");
  await scan();
  await expect(
    page.getByText("Neue Scans sind pausiert.", { exact: false }),
  ).toBeVisible();
  await expect(scanner).toBeDisabled();
  await page
    .getByRole("button", { name: "Verbindung wiederherstellen" })
    .click();
  await expect(
    page.getByText("Der letzte Scan ist im ERP bestätigt."),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "Rest 2", exact: true }),
  ).toBeVisible();

  await setFailure("missing");
  await scan();
  await expect(scanner).toBeDisabled();
  await page.screenshot({
    path: testInfo.outputPath("verbindungsabbruch.png"),
  });
  await page
    .getByRole("button", { name: "Verbindung wiederherstellen" })
    .click();
  await expect(
    page.getByText(
      "Kein ERP-Beleg für den letzten Scan. Bitte den Artikel erneut scannen.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "Rest 2", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { packtischTest: { calls: string[] } })
          .packtischTest.calls,
    ),
  ).toEqual([
    "quantity",
    "quantity",
    "active-piece",
    "quantity",
    "quantity",
    "move",
    "active-piece",
    "move",
    "scan",
    "scan",
    "scan",
    "scan",
    "renew",
  ]);

  await scan();
  await scan();
  await expect(
    page
      .getByRole("row", { name: /Montagewinkel/ })
      .getByRole("cell", { name: "Rest 0", exact: true }),
  ).toBeVisible();
  await expect(increment).toBeDisabled();
  await page.getByRole("button", { name: "Packstück 1 bearbeiten" }).click();
  for (const [label, value] of [
    ["Länge", "40"],
    ["Breite", "30"],
    ["Höhe", "20"],
    ["Bruttogewicht", "0,75"],
  ]) {
    await page.getByLabel(new RegExp(label + " in ")).fill(value);
  }
  await page.getByRole("checkbox", { name: "Verpackung und Inhalt geprüft" }).check();
  await page.getByRole("button", { name: "Packstück speichern" }).click();
  await page.getByRole("button", { name: "Packabschluss prüfen" }).click();
  await page.getByRole("button", { name: "Lieferung buchen" }).click();
  await page.getByRole("button", { name: "Lieferschein drucken" }).click();
  await expect(
    page
      .locator(".pack-print-status")
      .getByText("Von der Druckwarteschlange angenommen"),
  ).toBeVisible();
  await page
    .getByRole("button", {
      name: "Geprüftes Packstück 1 für Versand vorbereiten",
    })
    .click();
  await page.getByRole("button", { name: "Etikett drucken" }).click();
  await expect(
    page
      .locator(".pack-print-status")
      .getByText("Druckausgang unklar. Bitte im ERP klären."),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Etikett drucken" }),
  ).toHaveCount(0);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.getByLabel("Ansicht und Bedienung").click();
  await page.getByLabel("Darstellung").selectOption("dark");
  await page.getByLabel("Ansicht und Bedienung").click();
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
  expect((await axe.analyze()).violations).toEqual([]);
  await page.screenshot({
    path: testInfo.outputPath("druckstatus.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 640, height: 780 });
  await expect(
    page.getByRole("region", { name: "Packstücke und Versand" }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    640,
  );
});
