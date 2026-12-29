(async () => {
  const result = new URL("/__packtisch_smoke", window.location.href);
  try {
    const readyBy = Date.now() + 10000;
    const buttonByText = (text) =>
      Array.from(document.querySelectorAll("button")).find(
        (button) => button.textContent.trim() === text,
      );
    let demo;
    while (!(demo = buttonByText("Demo öffnen"))) {
      if (Date.now() > readyBy) throw new Error("connected-station-ui");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const fixtureId = "00000000-0000-4000-8000-000000000001";
    for (const request of [
      { type: "context" },
      { type: "orders", cursor: "sample", query: "00042" },
      { type: "claimBarcode", barcode: `ORBIT:${fixtureId}` },
      { type: "session", id: fixtureId, observationId: fixtureId },
    ]) {
      await window.__TAURI_INTERNALS__.invoke("orbit_request", { request }).then(
        () => { throw new Error(`unsigned-${request.type}`); },
        (error) => {
          if (!String(error).includes("PACKTISCH_SIGN_IN_REQUIRED")) throw error;
        },
      );
    }
    demo.click();
    while (!document.body.textContent.includes("Orbit Core · Bereit")) {
      if (Date.now() > readyBy) throw new Error("station-status-ui");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const invoke = (command, args) =>
      window.__TAURI_INTERNALS__.invoke(command, args);
    const input = { disconnected: false };
    const station = await invoke("station_status", input);
    if (station.core !== "ready") throw new Error("station-ipc");
    const reading = await invoke("mock_scan", { ...input, fixture: "widget" });
    if (reading.code !== "0040101") throw new Error("scanner-ipc");

    async function expectDenied(command, args) {
      const rejected = await invoke(command, args).then(
        () => false,
        () => true,
      );
      if (!rejected) throw new Error("unexpected-native-access");
    }
    await expectDenied("plugin:window|set_title", { value: "Disallowed" });
    await expectDenied("mock_print", { ...input, fixture: "invalid" });

    const hardware = (request) => invoke("hardware_request", { request });
    const snapshot = await hardware({ type: "snapshot" });
    if (
      snapshot.config.schemaVersion !== 1 ||
      !snapshot.states.every((entry) => entry.simulated)
    ) {
      throw new Error("hardware-contract");
    }
    await expectDenied("hardware_request", {
      request: { type: "openFile", path: "not-an-authorized-command" },
    });
    await expectDenied("hardware_request", {
      request: { type: "snapshot", padding: "x".repeat(66_000) },
    });
    await expectDenied("hardware_request", {
      request: {
        type: "testPrint",
        documentType: "shippingLabel",
        requestId: "smoke-missing-target",
        deviceId: "unconfigured-target",
      },
    });
    const started = await hardware({
      type: "testPrint",
      documentType: "shippingLabel",
      requestId: "smoke-print",
    });
    if (started.state !== "waiting" || started.spoolId !== null)
      throw new Error("test-print-reservation");
    while (true) {
      const current = await hardware({ type: "snapshot" });
      if (
        current.attempts.some(
          (attempt) =>
            attempt.id === started.id && attempt.state === "simulated",
        )
      )
        break;
      if (Date.now() > readyBy) throw new Error("fixture-print-dispatch");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    const open = Array.from(document.querySelectorAll("button")).find(
      (button) => button.textContent.trim() === "DEMO-101 öffnen",
    );
    if (!open) throw new Error("queue-mount");
    open.click();
    while (!document.body.textContent.includes("Auftrag DEMO-101 packen")) {
      if (Date.now() > readyBy) throw new Error("pack-view");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    result.search = "passed";
  } catch (error) {
    result.searchParams.set("failed", error.message);
  }
  window.location.assign(result.href);
})();
