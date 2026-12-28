import {
  HardwareError,
  printDefaults,
  newDeviceRequestId,
  stationConfig,
  type DeviceProfile,
  type DeviceState,
  type DiagnosticSample,
  type HardwareEvent,
  type HardwarePorts,
  type PrintAttempt,
  type StationConfig,
  type WeightReading,
} from "./hardware";

const browserKey = "orbit-packtisch-ap02-browser-fixture";
const newId = newDeviceRequestId;

function demoProfile(
  id: string,
  name: string,
  kind: DeviceProfile["class"],
  protocol: DeviceProfile["protocol"],
  transport: DeviceProfile["transport"] = "simulated",
): DeviceProfile {
  return {
    id,
    name,
    class: kind,
    protocol,
    transport,
    schemaVersion: 1,
    version: 1,
    manufacturer: null,
    model: null,
    serial: null,
    frame:
      kind === "printer"
        ? null
        : {
            prefix: "",
            terminator: "enter",
            encoding: "ascii",
            maxBytes: 256,
            timeoutMs: 500,
            gs1Escape: null,
          },
    scale:
      kind === "scale"
        ? {
            defaultUnit: "kg",
            stabilitySamples: 3,
            stabilityWindowMs: 1500,
            stabilityDeltaMg: 2000,
            staleAfterMs: 3000,
            pollIntervalMs: 500,
          }
        : null,
  };
}

function demoConfig(stationId: string = newId(), revision = 1): StationConfig {
  return {
    schemaVersion: 1,
    stationId,
    revision,
    routes: [],
    profiles: [
      demoProfile("sim-scanner", "Scanner-Simulation", "scanner", "barcode"),
      demoProfile("sim-scale", "Waagen-Simulation", "scale", "weightStream"),
      demoProfile("sim-pdf", "PDF-Simulation", "printer", "pdf"),
      demoProfile("sim-zpl", "ZPL-Simulation", "printer", "zpl"),
      demoProfile(
        "builtin-wedge",
        "Keyboard-Wedge",
        "scanner",
        "barcode",
        "keyboardWedge",
      ),
    ],
    devices: [
      {
        id: "demo-scanner",
        name: "Simulierter Scanner",
        profileId: "sim-scanner",
        profileVersion: 1,
        targetId: null,
        enabled: true,
      },
      {
        id: "demo-scale",
        name: "Simulierte Waage",
        profileId: "sim-scale",
        profileVersion: 1,
        targetId: null,
        enabled: true,
      },
      {
        id: "demo-printer",
        name: "Simulierter PDF-Drucker",
        profileId: "sim-pdf",
        profileVersion: 1,
        targetId: null,
        enabled: true,
      },
    ],
    defaults: {
      scanner: "demo-scanner",
      scale: "demo-scale",
      printer: "demo-printer",
    },
  };
}

function loadConfig() {
  try {
    const saved = stationConfig.safeParse(
      JSON.parse(localStorage.getItem(browserKey) ?? "null"),
    );
    if (saved.success) return saved.data;
  } catch {
    // The browser fixture can still run when storage is disabled.
  }
  return demoConfig();
}

export function browserHardware(): HardwarePorts {
  let config = loadConfig();
  let backup = config;
  let cursor = 0;
  let events: HardwareEvent[] = [];
  const attempts: PrintAttempt[] = [];
  const errors = new Set<string>();
  const samples = new Map<string, DiagnosticSample>();

  function device(id: string) {
    const device = config.devices.find((entry) => entry.id === id);
    const profile = config.profiles.find(
      (entry) =>
        entry.id === device?.profileId &&
        entry.version === device.profileVersion,
    );
    if (!device || !profile) throw new HardwareError("NOT_FOUND");
    return { device, profile };
  }

  function states(): DeviceState[] {
    return config.devices.map((entry) => {
      const { profile } = device(entry.id);
      return {
        deviceId: entry.id,
        class: profile.class,
        simulated: profile.transport === "simulated",
        generation: config.revision,
        connection: !entry.enabled
          ? "notConfigured"
          : errors.has(entry.id)
            ? "error"
            : "ready",
        error: errors.has(entry.id) ? "CONNECTION_LOST" : null,
      };
    });
  }

  function publish(id: string, observation: HardwareEvent["observation"]) {
    events = [
      ...events.slice(-511),
      {
        sequence: ++cursor,
        atMs: Date.now(),
        deviceId: id,
        generation: config.revision,
        observation,
      },
    ];
  }

  const printable = (attempt: PrintAttempt) => ({
    ...attempt,
    state: "simulated" as const,
  });

  return {
    async snapshot(after) {
      const gap =
        after !== undefined &&
        (after > cursor || after + 1 < (events[0]?.sequence ?? 0));
      const weights: Record<string, WeightReading> = {};
      for (const event of events) {
        if (
          event.observation.type !== "weight" ||
          event.generation !== config.revision ||
          errors.has(event.deviceId)
        )
          continue;
        const reading = event.observation.data;
        const staleAfter =
          device(event.deviceId).profile.scale?.staleAfterMs ?? 3000;
        weights[event.deviceId] =
          Date.now() - reading.atMs >= staleAfter
            ? { ...reading, status: "stale" }
            : reading;
      }
      return {
        config,
        states: states(),
        cursor,
        gap,
        recoveredConfig: false,
        events:
          after !== undefined && !gap
            ? events.filter((event) => event.sequence > after)
            : [],
        weights,
        attempts: [...attempts].reverse().slice(0, 40),
      };
    },
    async discover() {
      return [];
    },
    async configure(revision, change) {
      if (config.revision !== revision) throw new HardwareError("CONFLICT");
      const next = structuredClone(
        change.type === "reset"
          ? demoConfig(config.stationId)
          : change.type === "restore"
            ? backup
            : config,
      );
      next.revision = revision + 1;
      if (
        change.type === "profile" ||
        change.type === "import" ||
        change.type === "importSettings"
      ) {
        const profiles =
          change.type === "importSettings"
            ? change.settings.profiles
            : change.type === "profile"
              ? [change.profile]
              : change.profiles;
        for (const profile of profiles) {
          const existing = next.profiles.find(
            (entry) =>
              entry.id === profile.id && entry.version === profile.version,
          );
          if (existing && JSON.stringify(existing) !== JSON.stringify(profile))
            throw new HardwareError("CONFLICT");
          if (!existing) next.profiles.push(profile);
        }
      }
      if (change.type === "importSettings") {
        for (const document of change.settings.documents) {
          const prior = next.routes.find(
            (route) => route.documentType === document.documentType,
          );
          const id = prior?.deviceId ?? next.defaults.printer;
          if (!id) throw new HardwareError("NOT_FOUND");
          const { profile } = device(id);
          if (profile.protocol !== document.parameters.format)
            throw new HardwareError("INVALID_INPUT");
          next.routes = next.routes.filter(
            (route) => route.documentType !== document.documentType,
          );
          next.routes.push({ ...document, deviceId: id });
        }
      }
      if (change.type === "device") {
        if (change.device.targetId) throw new HardwareError("UNSUPPORTED");
        next.devices = [
          ...next.devices.filter((entry) => entry.id !== change.device.id),
          change.device,
        ];
      }
      if (change.type === "remove")
        next.devices = next.devices.filter((entry) => entry.id !== change.id);
      if (change.type === "default") {
        if (change.id === null) delete next.defaults[change.class];
        else next.defaults[change.class] = change.id;
      }
      if (change.type === "route")
        next.routes = [
          ...next.routes.filter(
            (entry) => entry.documentType !== change.route.documentType,
          ),
          change.route,
        ];
      for (const kind of Object.keys(
        next.defaults,
      ) as (keyof StationConfig["defaults"])[]) {
        if (
          !next.devices.some(
            (entry) => entry.id === next.defaults[kind] && entry.enabled,
          )
        )
          delete next.defaults[kind];
      }
      next.routes = next.routes.filter((entry) =>
        next.devices.some((item) => item.id === entry.deviceId && item.enabled),
      );
      const parsed = stationConfig.safeParse(next);
      if (!parsed.success) throw new HardwareError("INVALID_INPUT");
      backup = config;
      config = parsed.data;
      try {
        localStorage.setItem(browserKey, JSON.stringify(config));
      } catch {
        // Keep the fixture usable without browser storage.
      }
      return config;
    },
    async wedge(id, input, observationId) {
      const { device: entry, profile } = device(id);
      const frame = profile.frame;
      if (
        !entry.enabled ||
        profile.transport !== "keyboardWedge" ||
        !frame ||
        !input.startsWith(frame.prefix) ||
        new TextEncoder().encode(input).length > frame.maxBytes
      ) {
        throw new HardwareError("INVALID_FRAME");
      }
      let code = input.slice(frame.prefix.length);
      if (frame.gs1Escape) code = code.replaceAll(frame.gs1Escape, "\u001d");
      if (!code || [...code].some((char) => char < " " && char !== "\u001d"))
        throw new HardwareError("INVALID_FRAME");
      const seen = events.find(
        (event) =>
          event.observation.type === "scan" &&
          event.observation.data.id === observationId,
      );
      if (seen?.observation.type === "scan") {
        if (seen.deviceId !== id || seen.observation.data.code !== code)
          throw new HardwareError("CONFLICT");
        return seen.observation.data;
      }
      const scan = { id: observationId, code };
      samples.set(id, {
        raw: JSON.stringify(input).slice(1, -1),
        framing: frame,
        atMs: Date.now(),
      });
      publish(id, { type: "scan", data: scan });
      return scan;
    },
    async sample(id) {
      return samples.get(id) ?? null;
    },
    async simulate(id, input, fault) {
      const { device: entry, profile } = device(id);
      if (!entry.enabled || profile.transport !== "simulated")
        throw new HardwareError("INVALID_INPUT");
      if (fault) {
        errors.add(id);
        publish(id, { type: "error", data: "CONNECTION_LOST" });
        return;
      }
      errors.delete(id);
      if (input === null) return;
      samples.set(id, {
        raw: JSON.stringify(input).slice(1, -1),
        framing: profile.frame,
        atMs: Date.now(),
      });
      if (profile.class === "scanner") {
        if (!input || input.length > 256)
          throw new HardwareError("INVALID_FRAME");
        publish(id, { type: "scan", data: { id: newId(), code: input } });
      }
      if (profile.class === "scale") {
        const amount = input.match(
          /^(?:(ST|US)[, ] *)?(-?[0-9]+(?:[.,][0-9]+)?) *(kg|g)?$/,
        );
        const unit = amount?.[3] === "g" ? "g" : "kg";
        const value = amount ? Number(amount[2]?.replace(",", ".")) : NaN;
        publish(id, {
          type: "weight",
          data: {
            id: newId(),
            unit,
            atMs: Date.now(),
            milligrams: Number.isFinite(value)
              ? Math.round(value * (unit === "kg" ? 1_000_000 : 1000))
              : null,
            status:
              input === "OL"
                ? "overload"
                : !Number.isFinite(value)
                  ? "invalid"
                  : value < 0
                    ? "negative"
                    : amount?.[1] === "ST"
                      ? "stable"
                      : "unstable",
          },
        });
      }
    },
    async reconnect(id) {
      errors.delete(id);
    },
    async testPrint(requestId, documentType, target, fault) {
      const prior = attempts.find((attempt) => attempt.requestId === requestId);
      if (prior) return prior;
      const route = config.routes.find(
        (entry) => entry.documentType === documentType,
      );
      const id = target ?? route?.deviceId ?? config.defaults.printer;
      if (!id) throw new HardwareError("NOT_FOUND");
      const { device: entry, profile } = device(id);
      if (
        !entry.enabled ||
        profile.class !== "printer" ||
        profile.transport !== "simulated"
      )
        throw new HardwareError("UNSUPPORTED");
      const parameters =
        route?.deviceId === id
          ? route.parameters
          : {
              ...printDefaults(documentType),
              format:
                profile.protocol === "zpl"
                  ? ("zpl" as const)
                  : ("pdf" as const),
            };
      const artifact = new TextEncoder().encode(
        JSON.stringify([documentType, parameters]),
      );
      const digest = new Uint8Array(
        await crypto.subtle.digest("SHA-256", artifact),
      );
      const attempt = printable({
        id: newId(),
        jobId: newId(),
        deviceId: id,
        documentType,
        parameters,
        requestId,
        artifactSha256: Array.from(digest, (byte) =>
          byte.toString(16).padStart(2, "0"),
        ).join(""),
        state: "waiting",
        spoolId: null,
        error: null,
        reason: null,
        resolution: null,
        createdMs: Date.now(),
        updatedMs: Date.now(),
      });
      const result: PrintAttempt =
        fault === "unknown"
          ? { ...attempt, state: "unknown", error: "SPOOL_UNKNOWN" }
          : fault === "rejected"
            ? { ...attempt, state: "failed", error: "SPOOL_REJECTED" }
            : attempt;
      attempts.push(result);
      return result;
    },
    async reprint(attemptId, requestId, reason) {
      const prior = attempts.find((attempt) => attempt.requestId === requestId);
      if (prior) return prior;
      const original = attempts.find((attempt) => attempt.id === attemptId);
      if (!original || !reason.trim() || reason.length > 160)
        throw new HardwareError("INVALID_INPUT");
      if (original.state === "unknown" && !original.resolution)
        throw new HardwareError("RECONCILIATION_REQUIRED");
      const attempt = printable({
        ...original,
        id: newId(),
        requestId,
        reason,
        createdMs: Date.now(),
        updatedMs: Date.now(),
      });
      attempts.push(attempt);
      return attempt;
    },
    async resolve(id, reason) {
      const entry = attempts.find((attempt) => attempt.id === id);
      if (
        !entry ||
        entry.state !== "unknown" ||
        entry.resolution ||
        !reason.trim()
      )
        throw new HardwareError("INVALID_INPUT");
      entry.resolution = reason;
      return { ...entry };
    },
    async reconcile() {
      throw new HardwareError("UNSUPPORTED");
    },
    async report() {
      return {
        schemaVersion: 1,
        runtime: "browser",
        architecture: "fixture",
        version: "0.1.0",
        devices: states().map((state) => {
          const { profile } = device(state.deviceId);
          return {
            class: state.class,
            transport: profile.transport,
            profileVersion: profile.version,
            simulated: state.simulated,
            connection: state.connection,
            error: state.error,
          };
        }),
        interfaces: { serial: 0, printer: 0 },
      };
    },
  };
}
