(async () => {
  const result = new URL("/__packtisch_smoke", window.location.href);
  try {
    const readyBy = Date.now() + 10000;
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
