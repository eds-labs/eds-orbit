import { expect, test } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";
import { browserHardware } from "@orbit/desktop-core";

const projectId = "00000000-0000-4000-8000-000000000001";
const orderId = "00000000-0000-4000-8000-000000000002";

test("connected station claims by barcode and reconciles ambiguous scans without replay", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(
    ({ projectId, orderId, hardwareSnapshot }) => {
      const uuid = (suffix: string) =>
        `00000000-0000-4000-8000-0000000000${suffix}`;
      const taskId = uuid("03");
      const sessionId = uuid("04");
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
      const station = {
        projectId,
        stationId: uuid("09"),
        warehouseId: uuid("10"),
        deviceId: uuid("11"),
        stationName: "Packtisch Nord",
        role: "operator",
      };
      const row = {
        id: taskId,
        orderReference: "SO-10512",
        customer: "Werkstatt Linden",
        methodName: "Paket",
        positionCount: 1,
        promisedDeliveryOn: "2026-12-29",
      };
      let revision = 1;
      let booked = 0;
      let claimCount = 0;
      let failure = "";
      let status = "active";
      let deliveryId: string | null = null;
      let dimensionsMm: number[] | null = null;
      let weightG: number | null = null;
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
              taskId,
              status,
              generation: 1,
              revision,
              leaseUntil: new Date(Date.now() + 120_000).toISOString(),
              deliveryId,
              observation,
              draft: {
                activePiece: pieceId,
                pieces: [
                  {
                    id: pieceId,
                    packagingId: null,
                    weightG,
                    dimensionsMm,
                    positions: booked
                      ? [
                          {
                            lineId: item.lineId,
                            itemId: item.itemId,
                            quantity: String(booked),
                          },
                        ]
                      : [],
                  },
                ],
              },
            });
            switch (request.type) {
              case "resume":
                return { signedIn: true };
              case "context":
                return {
                  ...station,
                  current: claimCount ? { id: sessionId, taskId } : null,
                };
              case "packaging":
              case "recoveries":
                return { items: [] };
              case "orders":
                return {
                  items: request.query === "unbekannt" ? [] : [row],
                  cursor: null,
                };
              case "claimBarcode":
                if (request.barcode !== `ORBIT:${orderId}`)
                  throw "PACKTISCH_ORDER_NOT_READY";
                claimCount++;
                return view();
              case "order":
                return {
                  reference: row.orderReference,
                  methodName: row.methodName,
                  groups: [{ positions: [item] }],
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
                  } else if (input.type === "check") {
                    if (booked !== 5 || !dimensionsMm || !weightG)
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
                  booked++;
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
  await page.getByLabel("Projekt-ID").fill(projectId);
  await page
    .getByRole("button", { name: "Gespeicherte Anmeldung verwenden" })
    .click();
  await expect(
    page.getByRole("cell", { name: "Werkstatt Linden" }),
  ).toBeVisible();
  expect(
    (
      await page
        .getByRole("button", { name: "Auftrag SO-10512 übernehmen" })
        .boundingBox()
    )?.height,
  ).toBeGreaterThanOrEqual(48);
  await page.screenshot({ path: testInfo.outputPath("auftragsliste.png") });

  await page.getByLabel("Aufträge suchen").fill("unbekannt");
  await page.getByRole("button", { name: "Suchen", exact: true }).click();
  await expect(
    page.getByText("Keine Aufträge zur Suche gefunden."),
  ).toBeVisible();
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

  const scanner = page.getByLabel("Artikelbarcode", { exact: true });
  const scan = async () => {
    await scanner.fill("0040101");
    await scanner.press("Enter");
  };
  await scan();
  await scan();
  await expect(page.getByText("Rest 3", { exact: true })).toBeVisible();
  expect((await scanner.boundingBox())!.y).toBeLessThan(600);
  await page.screenshot({
    path: testInfo.outputPath("packansicht.png"),
    fullPage: true,
  });

  const setFailure = (mode: string) =>
    page.evaluate((value) => {
      (
        window as unknown as { packtischTest: { failNext(mode: string): void } }
      ).packtischTest.failNext(value);
    }, mode);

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
  await expect(page.getByText("Rest 2", { exact: true })).toBeVisible();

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
  await expect(page.getByText("Rest 2", { exact: true })).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { packtischTest: { calls: string[] } })
          .packtischTest.calls,
    ),
  ).toEqual(["scan", "scan", "scan", "scan", "renew"]);

  await scan();
  await scan();
  await expect(page.getByText("Rest 0", { exact: true })).toBeVisible();
  for (const [label, value] of [
    ["Länge", "400"],
    ["Breite", "300"],
    ["Höhe", "200"],
    ["Gewicht", "750"],
  ]) {
    await page.getByLabel(new RegExp(label + " in ")).fill(value);
  }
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
  await page.getByLabel("Darstellung").selectOption("dark");
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
  await page.screenshot({
    path: testInfo.outputPath("druckstatus.png"),
    fullPage: true,
  });
});
