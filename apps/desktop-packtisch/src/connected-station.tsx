import { invoke } from "@tauri-apps/api/core";
import { Button, IconButton } from "@orbit/design-system";
import {
  ArrowLeft,
  ArrowRight,
  Barcode,
  CalendarDays,
  Check,
  CircleAlert,
  CircleCheck,
  Minus,
  MonitorCog,
  Package,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Scale,
  Search,
  Settings,
  Truck,
  UserRound,
  Wifi,
} from "lucide-react";
import {
  desktopInformation,
  orbitCompatibility,
  workstationProfile,
  type HardwareSnapshot,
} from "@orbit/desktop-core";
import {
  configuredDevice,
  deviceStatusText,
  weightText,
  useHardwareSnapshot,
  WedgeCapture,
} from "./hardware-ui";
import { hardwarePorts } from "./native";
import { HardwareSettings } from "./hardware-settings";
import { PackPieceContents, packPieceNumber } from "./pack-piece-contents";
import { packFeedback, quantityText, quantityUnits } from "./pack-feedback";
import type { AppearanceMode } from "@orbit/design-system/appearance";
import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { z } from "zod";

const id = z.uuid();
const context = z.object({
  stationName: z.string(),
  warehouseId: id,
  projectId: id,
  stationId: id,
  deviceId: id,
  role: z.enum(["operator", "supervisor"]),
  multiParcel: z.boolean().optional(),
  hasPendingPrint: z.boolean().optional(),
  current: z.object({ id, taskId: id }).nullable(),
});
const order = z.object({
  id,
  orderReference: z.string(),
  customer: z.string().nullable().optional(),
  methodName: z.string().nullable().optional(),
  positionCount: z.number().optional(),
  promisedDeliveryOn: z.string().nullable(),
});
const recoveries = z.object({
  items: z.array(
    z.object({
      id,
      taskId: id,
      reference: z.string(),
      generation: z.number(),
      revision: z.number(),
      status: z.enum(["paused", "booked"]),
    }),
  ),
});
type Recovery = z.infer<typeof recoveries>["items"][number];
const queue = z.object({
  items: z.array(order),
  cursor: z.string().nullable(),
});
const session = z.object({
  id,
  taskId: id,
  status: z.string(),
  generation: z.number(),
  revision: z.number(),
  leaseUntil: z.string(),
  deliveryId: id.nullable(),
  observation: z
    .object({
      requestId: id,
      outcome: z.enum(["accepted", "rejected"]),
      reason: z.string().optional(),
    })
    .optional(),
  draft: z.object({
    activePiece: id,
    pieces: z.array(
      z.object({
        id,
        number: z.number().int().positive().optional(),
        packagingId: id.nullable(),
        dimensionsMm: z.tuple([z.number(), z.number(), z.number()]).nullable(),
        weightG: z.number().nullable(),
        weightSource: z.enum(["scale", "manual"]).optional(),
        inspectionCurrent: z.boolean().optional(),
        material: z.object({ itemId: id, traceId: id.optional() }).optional(),
        positions: z.array(
          z.object({
            lineId: id,
            itemId: id,
            quantity: z.string(),
            traces: z.array(z.object({
              traceId: id,
              quantity: z.string(),
              confirmedExpiryDate: z.string().optional(),
            })).optional(),
          }),
        ),
      }),
    ),
  }),
});
const detail = z.object({
  reference: z.string().nullable(),
  methodName: z.string().nullable().optional(),
  weightRequired: z.boolean().default(true),
  blocker: z.string().nullish(),
  groups: z.array(
    z.object({
      positions: z.array(
        z.object({
          lineId: id,
          itemId: id,
          articleId: id,
          itemTitle: z.string(),
          sku: z.string(),
          quantity: z.string(),
          unitCode: z.string(),
          traceId: z.string().nullable().optional(),
          lotNumber: z.string().nullable().optional(),
          serialNumber: z.string().nullable().optional(),
          expiryDate: z.string().nullable().optional(),
        }),
      ),
    }),
  ),
});
const stationPrint = z.object({
  id,
  kind: z.enum(["label", "delivery"]),
  sourceId: id,
  state: z.string(),
});
type StationPrint = z.infer<typeof stationPrint>;
const shipping = z.object({
  printJobs: z.array(stationPrint).optional(),
  pieces: z.array(z.object({
    pieceId: id,
    shipmentId: id.nullable(),
    cancellationState: z.string().nullable(),
  })).optional(),
  shipments: z.array(
    z.object({
      shipmentId: id,
      status: z.string(),
      labelFileId: id.nullable(),
      dispatchedAt: z.string().nullable(),
    }),
  ),
});
const packagingOptions = z.object({
  items: z.array(
    z.object({
      id,
      code: z.string(),
      name: z.string(),
      outerLengthMm: z.number(),
      outerWidthMm: z.number(),
      outerHeightMm: z.number(),
      version: z.number().int().positive().optional(),
      tareGrams: z.number().optional(),
      maxPayloadGrams: z.number().optional(),
      trackMaterial: z.boolean().optional(),
    }),
  ),
});
const packagingMaterial = z.object({
  positions: z.array(z.object({
    itemId: id,
    available: z.number(),
    traceRequired: z.boolean(),
    locationCode: z.string(),
  })),
  traces: z.array(z.object({
    traceId: id,
    serialNumber: z.string().nullable(),
    lotCode: z.string().nullable(),
    expiresOn: z.string().nullable(),
    available: z.number(),
  })),
});
const printJob = z.object({ id, state: z.string() });
const printJobs = z.object({ jobs: z.array(printJob) });
type Session = z.infer<typeof session>;
const pendingReceipt = z.object({
  id,
  requestId: id,
  generation: z.number(),
  revision: z.number(),
  unsent: z.number().int().nonnegative().optional(),
  operation: z.literal("move").optional(),
});
type PendingScan = z.infer<typeof pendingReceipt>;
type QueuedScan = {
  sessionId: string;
  pieceId: string;
  requestId: string;
  code: string;
};
const scanQueueLimit = 32;
const projectList = z.object({
  items: z.array(z.object({ id, name: z.string(), workspaceName: z.string() })),
  cursor: id.nullable(),
});
const stationChoices = z.object({
  items: z.array(z.object({ id, name: z.string(), warehouseName: z.string(), site: z.string() })),
});

async function storedReceipt(sessionId: string) {
  const { items } = await native("scanRecoveries", z.object({ items: z.array(pendingReceipt) }));
  return items.find((item) => item.id === sessionId);
}

async function persistReceipt(entry: PendingScan | undefined, sessionId: string) {
  await native("saveScanRecovery", z.null(), { sessionId, entry: entry ?? null });
}

function native<T extends z.ZodType>(
  type: string,
  schema: T,
  fields: Record<string, unknown> = {},
): Promise<z.output<T>> {
  return invoke("orbit_request", { request: { type, ...fields } }).then(
    (result) => schema.parse(result),
  );
}

const freshRequest = () => crypto.randomUUID();
const quantityStep = quantityUnits("1");

type PiecePosition = Session["draft"]["pieces"][number]["positions"][number];

function packedPositionQuantity(
  positions: readonly PiecePosition[] | undefined,
  lineId: string,
  itemId: string,
) {
  return quantityUnits(
    positions?.find(
      (position) => position.lineId === lineId && position.itemId === itemId,
    )?.quantity ?? "0",
  );
}

function section(heading: string, children: ReactNode) {
  return (
    <section className="station-panel">
      <h2>{heading}</h2>
      {children}
    </section>
  );
}

const stationMark = new URL("../src-tauri/icons/icon.png", import.meta.url)
  .href;
const dateLabel = new Intl.DateTimeFormat("de-DE", {
  dateStyle: "medium",
  timeZone: "UTC",
});
const kgLabel = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 3 });
const cmLabel = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 });

function scaledMeasure(value: string, precision: number) {
  const match = /^(\d{1,5})(?:[,.](\d{1,3}))?$/.exec(value.trim());
  if (!match || (match[2]?.length ?? 0) > precision) return null;
  const amount = Number(match[1]) * 10 ** precision +
    Number((match[2] ?? "").padEnd(precision, "0"));
  return amount > 0 ? amount : null;
}

function formatDay(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : dateLabel.format(date);
}

function formatUnit(value: string) {
  return ["PCS", "PCE"].includes(value.toUpperCase()) ? "Stk." : value;
}

function StationBadge({
  tone = "neutral",
  children,
}: {
  tone?: "neutral" | "ready" | "notice" | "current";
  children: ReactNode;
}) {
  return (
    <span className="pack-badge" data-tone={tone}>
      {children}
    </span>
  );
}

export function ConnectedStation({
  onDemo,
  appearance,
  onAppearance,
}: {
  onDemo?: () => void;
  appearance: AppearanceMode;
  onAppearance: (mode: AppearanceMode) => void;
}) {
  const [hardware] = useState(hardwarePorts);
  const [server, setServer] = useState("");
  const [profile, setProfile] = useState<z.infer<typeof workstationProfile> | null>(null);
  const [appInfo, setAppInfo] = useState<z.infer<typeof desktopInformation>>();
  const [compatibility, setCompatibility] = useState<z.infer<typeof orbitCompatibility>>();
  const [projects, setProjects] = useState<z.infer<typeof projectList>>({ items: [], cursor: null });
  const [choices, setChoices] = useState<z.infer<typeof stationChoices>["items"]>();
  const [chosenStation, setChosenStation] = useState("");
  const [hardwareSetup, setHardwareSetup] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [station, setStation] = useState<z.infer<typeof context>>();
  const [orders, setOrders] = useState<z.infer<typeof queue>>({
    items: [],
    cursor: null,
  });
  const [search, setSearch] = useState("");
  const appliedSearch = useRef("");
  const pageCursors = useRef<(string | undefined)[]>([undefined]);
  const [pageIndex, setPageIndex] = useState(0);
  const [orderScan, setOrderScan] = useState("");
  const [selectedOrder, setSelectedOrder] = useState<string>();
  const [weightRequired, setWeightRequired] = useState(true);
  const [selectedMethod, setSelectedMethod] = useState<string>();
  const [selectedQueueRow, setSelectedQueueRow] =
    useState<z.infer<typeof order>>();
  const [preview, setPreview] = useState<{ row: z.infer<typeof order>; info: z.infer<typeof detail> }>();
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const cancelDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (preview) previewHeading.current?.focus();
  }, [preview]);
  const [manualOpen, setManualOpen] = useState(false);
  const [pieceEditorOpen, setPieceEditorOpen] = useState(false);
  const [moveRecovery, setMoveRecovery] = useState(0);
  const articleSelect = useRef<HTMLSelectElement>(null);
  const pieceEditorToggle = useRef<HTMLButtonElement>(null);
  const [recoverable, setRecoverable] = useState<Recovery[]>([]);
  const [positions, setPositions] = useState<z.infer<typeof detail>["groups"]>(
    [],
  );
  const [pack, renderPack] = useState<Session>();
  const currentPack = useRef<Session | undefined>(undefined);
  function setPack(value: Session | undefined) {
    if (value?.status === "cancelled") value = undefined;
    const previous = currentPack.current;
    if (
      previous?.id !== value?.id ||
      previous?.draft.activePiece !== value?.draft.activePiece
    )
      scanStartedAt.current = Date.now();
    if (previous?.id !== value?.id) setShipmentPieces(undefined);
    currentPack.current = value;
    renderPack(value);
  }
  const [shipments, setShipments] = useState<
    z.infer<typeof shipping>["shipments"]
  >([]);
  const [shipmentPieces, setShipmentPieces] = useState<z.infer<typeof shipping>["pieces"]>();
  const [code, setCode] = useState("");
  const [scan, setScan] = useState("");
  const [reason, setReason] = useState("");
  const [tracking, setTracking] = useState<Record<string, string>>({});
  const [pieceSize, setPieceSize] = useState(["", "", ""]);
  const [weight, setWeight] = useState("");
  const [weightSource, setWeightSource] = useState<"scale" | "manual">("manual");
  const [inspectedContents, setInspectedContents] = useState<string>();
  const [packaging, setPackaging] = useState("");
  const [materialItemId, setMaterialItemId] = useState("");
  const [materialTraceId, setMaterialTraceId] = useState("");
  const [materialOptions, setMaterialOptions] = useState<z.infer<typeof packagingMaterial>>();
  const [materialError, setMaterialError] = useState("");
  const [packageTypes, setPackageTypes] = useState<
    z.infer<typeof packagingOptions>["items"]
  >([]);
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});
  const loadedThumbnails = useRef(new Set<string>());
  const [positionKey, setPositionKey] = useState("");
  const [manualQuantity, setManualQuantity] = useState("");
  const positionMap = new Map<
    string,
    (typeof positions)[number]["positions"][number]
  >();
  const targets = new Map<string, bigint>();
  for (const item of positions.flatMap((group) => group.positions)) {
    const key = `${item.lineId}:${item.itemId}`;
    const previous = positionMap.get(key);
    positionMap.set(
      key,
      previous?.traceId ||
        previous?.lotNumber ||
        previous?.serialNumber ||
        previous?.expiryDate
        ? previous
        : item,
    );
    targets.set(key, (targets.get(key) ?? 0n) + quantityUnits(item.quantity));
  }
  const items = [...positionMap.values()];
  const totals = new Map<string, bigint>();
  for (const entry of pack?.draft.pieces.flatMap((piece) => piece.positions) ??
    []) {
    const key = `${entry.lineId}:${entry.itemId}`;
    totals.set(key, (totals.get(key) ?? 0n) + quantityUnits(entry.quantity));
  }
  const completedPositions = [...targets].filter(
    ([key, target]) => (totals.get(key) ?? 0n) === target,
  ).length;
  const homogeneousUnit =
    items.length > 0 &&
    items.every((item) => item.unitCode === items[0]!.unitCode);
  const targetUnits = [...targets.values()].reduce(
    (sum, units) => sum + units,
    0n,
  );
  const confirmedUnits = [...totals.values()].reduce(
    (sum, units) => sum + units,
    0n,
  );
  const progressLabel = homogeneousUnit
    ? `${quantityText(confirmedUnits)} von ${quantityText(targetUnits)} ${formatUnit(items[0]!.unitCode)} bestätigt`
    : `${completedPositions} von ${targets.size} Positionen vollständig bestätigt`;
  const confirmedProgress = homogeneousUnit
    ? Number(confirmedUnits)
    : completedPositions;
  const targetProgress = homogeneousUnit ? Number(targetUnits) : targets.size;
  const taskId = pack?.taskId;
  const thumbnailIds = [
    ...new Set(
      [
        ...items.slice(0, 4).map(({ articleId }) => articleId),
        items[Number(positionKey)]?.articleId,
      ].filter((value): value is string => !!value),
    ),
  ].join(",");
  const piece = pack?.draft.pieces.find(
    (entry) => entry.id === pack.draft.activePiece,
  );

  useEffect(() => {
    setPackaging(piece?.packagingId ?? "");
    setMaterialItemId(piece?.material?.itemId ?? "");
    setMaterialTraceId(piece?.material?.traceId ?? "");
    setPieceSize(piece?.dimensionsMm?.map((value) => String(value / 10)) ?? ["", "", ""]);
    setWeight(piece?.weightG ? String(piece.weightG / 1_000) : "");
    setWeightSource(piece?.weightSource ?? "manual");
    setInspectedContents(undefined);
  }, [pack?.id, piece?.id, piece?.inspectionCurrent]);

  const selectedPackaging = packageTypes.find((option) => option.id === packaging);
  const dimensionsMm = pieceSize.map((value) => scaledMeasure(value, 1));
  const weightG = scaledMeasure(weight, 3);
  const pieceWeightRequired = weightRequired || !!packaging;
  const invalidMeasures = dimensionsMm.some(
    (value, index) => !!pieceSize[index] && (value === null || value > 3_000),
  ) || (!!weight && (weightG === null || weightG > 70_000));
  const selectedMaterial = materialOptions?.positions.find((option) => option.itemId === materialItemId);
  const hasSelectedMaterial = !selectedPackaging?.trackMaterial || (!!selectedMaterial &&
    (!selectedMaterial.traceRequired || !!materialOptions?.traces.some((trace) => trace.traceId === materialTraceId)));
  const packedContents = JSON.stringify(piece?.positions);
  const inspectionConfirmed = inspectedContents !== undefined && inspectedContents === packedContents;
  const canInspect = !!piece?.positions.length && !invalidMeasures && hasSelectedMaterial &&
    dimensionsMm.every((value) => value !== null) && (!pieceWeightRequired || weightG !== null) &&
    (!packaging || selectedPackaging?.version !== undefined);

  const [busy, setBusy] = useState(false);
  const [online, renderOnline] = useState(true);
  const connection = useRef(true);
  useEffect(() => {
    setMaterialError("");
    if (!station?.multiParcel || !pieceEditorOpen || !selectedPackaging?.trackMaterial || !online) {
      setMaterialOptions(undefined);
      return;
    }
    let cancelled = false;
    void native("packagingMaterial", packagingMaterial, {
      id: packaging,
      ...(materialItemId && { itemId: materialItemId }),
    }).then((result) => {
      if (!cancelled) setMaterialOptions(result);
    }).catch((error: unknown) => {
      if (!cancelled) {
        setMaterialOptions(undefined);
        setMaterialError(packFeedback(typeof error === "string" ? error : "PACKTISCH_RESPONSE_INVALID"));
      }
    });
    return () => { cancelled = true; };
  }, [station?.multiParcel, pieceEditorOpen, selectedPackaging?.trackMaterial, online, packaging, materialItemId]);
  function setOnline(value: boolean) {
    connection.current = value;
    renderOnline(value);
  }
  useEffect(() => {
    if (!taskId || !thumbnailIds || busy || !online) return;
    let cancelled = false;
    async function loadThumbnails() {
      for (const articleId of thumbnailIds.split(",")) {
        if (cancelled || working.current) return;
        if (loadedThumbnails.current.has(articleId)) continue;
        try {
          const image = await native(
            "image",
            z.object({ mime: z.literal("image/jpeg"), data: z.base64() }),
            {
              taskId,
              articleId,
            },
          );
          if (cancelled) return;
          setThumbnails((previous) => ({
            ...previous,
            [articleId]: image.data,
          }));
          loadedThumbnails.current.add(articleId);
        } catch (error) {
          if (cancelled || error === "PACKTISCH_CONNECTION_LOST") return;
          loadedThumbnails.current.add(articleId);
        }
      }
    }
    void loadThumbnails();
    return () => {
      cancelled = true;
    };
  }, [taskId, thumbnailIds, online, busy]);
  const [message, setMessage] = useState("");
  const [documentPrints, setDocumentPrints] = useState<StationPrint[]>([]);
  const [reprintTarget, setReprintTarget] = useState<StationPrint>();
  const [reprintReason, setReprintReason] = useState("");
  const working = useRef(false);
  const pendingScan = useRef<PendingScan | undefined>(undefined);
  const queuedScans = useRef<QueuedScan[]>([]);
  const seenObservations = useRef(new Set<string>());
  const [sound, setSound] = useState(false);
  const [showHardware, setShowHardware] = useState(false);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const audio = useRef<AudioContext | undefined>(undefined);
  useEffect(
    () => () => {
      void audio.current?.close();
    },
    [],
  );
  function pickSound(enabled: boolean) {
    if (enabled && window.AudioContext) {
      audio.current ??= new AudioContext();
      void audio.current.resume().catch(() => undefined);
    }
    setSound(enabled);
  }
  function playScanTone() {
    const context = audio.current;
    if (context?.state !== "running") return;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = 880;
    gain.gain.value = 0.06;
    gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.1);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.1);
  }
  const [outstanding, setOutstanding] = useState(0);
  const [recoveryNotice, setRecoveryNotice] = useState("");
  const listHeading = useRef<HTMLHeadingElement>(null);
  const packHeading = useRef<HTMLHeadingElement>(null);
  const manualScanInput = useRef<HTMLInputElement>(null);
  const lastView = useRef<string | undefined>(undefined);
  const claiming = useRef(false);
  const attempts = useRef(new Map<string, string>());
  const scanStartedAt = useRef(Date.now());
  const { snapshot, error: hardwareProblem } = useHardwareSnapshot(
    hardware,
    observeHardware,
    !!station,
  );
  const scanner = configuredDevice(snapshot, "scanner");
  const scannerState = snapshot?.states.find(
    (state) => state.deviceId === scanner?.device.id,
  );
  const scale = configuredDevice(snapshot, "scale");
  const scaleState = snapshot?.states.find(
    (state) => state.deviceId === scale?.device.id,
  );
  const reading =
    scale && !scaleState?.simulated
      ? snapshot?.weights[scale.device.id]
      : undefined;

  const freshWeight =
    (scaleState?.connection === "connected" || scaleState?.connection === "ready") &&
    reading?.status === "stable" &&
    reading.milligrams !== null &&
    reading.milligrams > 0 &&
    Date.now() - reading.atMs <= 3000 &&
    Date.now() >= reading.atMs;
  const printer = configuredDevice(snapshot, "printer");
  const printerState = snapshot?.states.find(
    (state) => state.deviceId === printer?.device.id,
  );

  useEffect(() => {
    scanStartedAt.current = Date.now();
    const view = pack?.id;
    if (lastView.current === view) return;
    lastView.current = view;
    if (view) packHeading.current?.focus();
    else listHeading.current?.focus();
  }, [pack?.id, online, pack?.status]);

  function observeHardware(next: HardwareSnapshot) {
    if (!station || !connection.current || showHardware) return;
    const source = configuredDevice(next, "scanner");
    if (source?.profile.transport !== "serial") return;
    const state = next.states.find(
      (item) => item.deviceId === source.device.id,
    );
    if (!state || state.simulated) return;
    for (const event of next.events) {
      if (
        event.atMs < scanStartedAt.current ||
        event.deviceId !== source.device.id ||
        event.generation !== state.generation ||
        event.observation.type !== "scan"
      )
        continue;
      const { code, id } = event.observation.data;
      if (currentPack.current) receiveArticle(code, id);
      else if (!claiming.current) void captureOrder(code);
      else
        setRecoveryNotice(
          "Weiterer Auftragsbarcode empfangen. Bitte nach der Übernahme prüfen.",
        );
    }
    if (next.gap)
      setRecoveryNotice("Scannereingaben prüfen. Geräteereignisse fehlen.");
  }

  function discardQueued() {
    const count = queuedScans.current.length;
    queuedScans.current = [];
    setOutstanding(0);
    if (count) {
      const current = pendingScan.current;
      if (current) {
        pendingScan.current = { ...current, unsent: count };
        void persistReceipt(pendingScan.current, current.id).catch(() =>
          setRecoveryNotice("Nicht gesendete Scans müssen erneut erfasst werden."),
        );
      }
      setRecoveryNotice(`${count} ungesendete Scans bitte erneut erfassen.`);
    }
  }

  async function run(
    work: () => Promise<void>,
    quiet = false,
    background = false,
  ) {
    if (working.current) {
      if (!quiet) setMessage("Eine ERP-Aktion läuft. Bitte kurz warten.");
      return;
    }
    working.current = true;
    if (!background) setBusy(true);
    if (!quiet) setMessage("");
    try {
      await work();
    } catch (error) {
      const code =
        typeof error === "string" ? error : "PACKTISCH_RESPONSE_INVALID";
      if (["PACKTISCH_CONNECTION_LOST", "PACKTISCH_TLS_FAILED", "PACKTISCH_DNS_FAILED",
        "PACKTISCH_NETWORK_TIMEOUT", "PACKTISCH_DEVICE_REQUIRED", "PACKTISCH_SERVER_UPGRADE_REQUIRED",
        "PACKTISCH_CLIENT_UPGRADE_REQUIRED", "MODULE_ENTITLEMENT_REQUIRED",
        "MODULE_DISABLED", "ORGANIZATION_MODULE_DISABLED", "MODULE_DEPENDENCY_DISABLED",
        "UNAUTHENTICATED", "FORBIDDEN", "NOT_FOUND"].includes(code) || pendingScan.current) {
        setOnline(false);
        discardQueued();
      }
      if (code === "UNAUTHENTICATED" || code === "PACKTISCH_SIGN_IN_REQUIRED") {
        setSignedIn(false);
        setStation(undefined);
      }
      setMessage(packFeedback(code));
    } finally {
      working.current = false;
      if (!background) setBusy(false);
      void drainScans();
    }
  }

  async function loadQueue(index = pageIndex) {
    const result = await native("orders", queue, {
      cursor: pageCursors.current[index],
      query: appliedSearch.current || undefined,
    });
    setOrders(result);
    setPageIndex(index);
  }

  async function refreshLists() {
    await loadQueue();
    setRecoverable((await native("recoveries", recoveries)).items);
  }

  async function openRecovered(entry: Recovery) {
    const next =
      entry.status === "booked"
        ? await native("session", session, { id: entry.id })
        : await native("resolve", session, {
            id: entry.id,
            input: {
              requestId: freshRequest(),
              revision: entry.revision,
              generation: entry.generation,
              action: "takeover",
              reason,
            },
          });
    await openPack(next);
    setReason("");
  }

  async function openPack(next: Session) {
    const info = await native("order", detail, { id: next.taskId });
    setPreview(undefined);
    setWeightRequired(info.weightRequired);
    setPack(next);
    setSelectedOrder(
      info.reference ??
        orders.items.find((row) => row.id === next.taskId)?.orderReference,
    );
    setSelectedMethod(
      info.methodName ??
        orders.items.find((row) => row.id === next.taskId)?.methodName ??
        undefined,
    );
    setSelectedQueueRow(orders.items.find((row) => row.id === next.taskId));
    setManualOpen(false);
    setPieceEditorOpen(false);
    setPositions(info.groups);
    setPositionKey(
      info.groups.some((group) => group.positions.length) ? "0" : "",
    );
    setManualQuantity("");
    loadedThumbnails.current.clear();
    setThumbnails({});
    await reconcileScan(next);
    if (next.deliveryId) await refreshShipment(next.id);
  }

  async function openCurrent() {
    if (!station?.current) return;
    await openPack(
      await native("session", session, { id: station.current.id }),
    );
  }

  async function loadContext(restore = false) {
    const current = await native("context", context);
    setStation(current);
    await native("heartbeat", z.object({ serverTime: z.string() }));
    setPackageTypes((await native("packaging", packagingOptions)).items);
    setOnline(true);
    if (restore && current.current && !currentPack.current) {
      await openPack(await native("session", session, { id: current.current.id }));
    } else if (!currentPack.current) {
      await refreshLists();
    }
  }

  async function loadProjects(cursor?: string) {
    const page = await native("projects", projectList, { cursor });
    setProjects((previous) => ({
      items: cursor ? [...previous.items, ...page.items] : page.items,
      cursor: page.cursor,
    }));
  }

  async function readProfile() {
    const value = await native("profile", desktopInformation);
    setAppInfo(value);
    setProfile(value.profile);
    if (value.profile) {
      setServer(value.profile.server);
      onAppearance(value.profile.appearance);
    }
    return value.profile;
  }

  async function authenticate(interactive: boolean) {
    try {
      await native(interactive ? "signIn" : "resume", z.object({ signedIn: z.boolean() }),
        interactive ? { server } : {});
    } catch (error) {
      await readProfile();
      throw error;
    }
    setSignedIn(true);
    const saved = await readProfile();
    if (saved?.stationId) {
      setHardwareSetup(!saved.hardwareReady);
      await loadContext(saved.hardwareReady);
    } else {
      await loadProjects();
    }
  }

  const restoreProfile = useEffectEvent(() =>
    run(async () => {
      const saved = await readProfile();
      if (saved) {
        try {
          await authenticate(false);
        } catch (error) {
          if (error !== "PACKTISCH_SIGN_IN_REQUIRED") throw error;
        }
      }
    }),
  );
  useEffect(() => { void restoreProfile(); }, []);

  const tick = useEffectEvent(() => {
    void run(
      async () => {
        await native("heartbeat", z.object({ serverTime: z.string() }));
        const stationStatus = await native("context", context);
        setStation(stationStatus);
        const current = currentPack.current;
        if (current && ["active", "checked"].includes(current.status))
          await action({ type: "renew" });
        else if (!current) await refreshLists();
        if (current?.deliveryId) await refreshShipment(current.id);
      },
      true,
      true,
    );
  });
  useEffect(() => {
    if (!station || !online) return;
    const timer = setInterval(tick, 20_000);
    return () => clearInterval(timer);
  }, [station?.stationId, online]);

  async function claim(
    type: "claim" | "claimBarcode",
    fields: Record<string, unknown>,
  ) {
    if (station?.current) {
      setRecoveryNotice(
        "Bitte zuerst den offenen Vorgang fortsetzen oder freigeben.",
      );
      return;
    }
    const claimed = await native(type, session, fields);
    await openPack(claimed);
  }

  async function captureOrder(value: string) {
    if (!connection.current || !value) return;
    if (working.current || claiming.current) {
      setRecoveryNotice(
        "Auftragsübernahme läuft. Bitte diesen Auftragsbarcode erneut scannen.",
      );
      return;
    }
    if (!/^ORBIT:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) {
      setMessage("Bitte den Auftragsbarcode der Orbit-Pickliste scannen.");
      return;
    }
    claiming.current = true;
    await run(() => claim("claimBarcode", { barcode: value }));
    claiming.current = false;
  }

  async function refreshShipment(sessionId: string) {
    const result = await native("shipments", shipping, { id: sessionId });
    setShipments(result.shipments);
    setShipmentPieces(result.pieces);
    setDocumentPrints(result.printJobs ?? []);
  }

  function sendAction(
    current: Session,
    input: Record<string, unknown>,
    requestId = freshRequest(),
  ) {
    return native("action", session, {
      id: current.id,
      input: {
        ...input,
        ...(station?.multiParcel && { contractVersion: 4 }),
        requestId,
        revision: current.revision,
        generation: current.generation,
      },
    });
  }

  async function action(input: Record<string, unknown>) {
    const current = currentPack.current;
    if (!current || !connection.current) return;
    const updated = await sendAction(current, input);
    setPack(updated);
    if (updated.deliveryId) await refreshShipment(updated.id);
  }

  async function cancelPack() {
    const current = currentPack.current;
    if (!current || !connection.current || pendingScan.current || queuedScans.current.length)
      return;
    const result = await sendAction(current, { type: "cancel", confirmed: true });
    if (result.status !== "cancelled") throw "PACKTISCH_RESPONSE_INVALID";
    setPack(undefined);
    setRecoveryNotice("");
    await loadContext();
    setMessage("Packen abgebrochen. Der Auftrag ist wieder packbereit.");
  }

  async function moveContents(input: Record<string, unknown>, onSuccess: () => void) {
    const current = currentPack.current;
    if (!current || !connection.current) return;
    const receipt = {
      id: current.id,
      requestId: freshRequest(),
      generation: current.generation,
      revision: current.revision,
      operation: "move",
    } as const;
    pendingScan.current = receipt;
    await persistReceipt(receipt, receipt.id);
    const result = await sendAction(current, input, receipt.requestId);
    setPack(result);
    await persistReceipt(undefined, receipt.id);
    pendingScan.current = undefined;
    if (result.observation?.outcome !== "accepted") {
      setMessage(packFeedback(result.observation?.reason ?? "PACKTISCH_RESPONSE_INVALID"));
      return;
    }
    onSuccess();
    setMessage("Packstückinhalt vom ERP aktualisiert.");
  }

  async function adjustQuantity(
    { lineId, itemId }: Pick<PiecePosition, "lineId" | "itemId">,
    target: bigint,
    direction: -1 | 1,
  ) {
    const current = currentPack.current;
    if (!current || current.status !== "active" || !connection.current) return;
    const pieceId = current.draft.activePiece;
    const active = current.draft.pieces.find((piece) => piece.id === pieceId);
    if (!active) return;

    const activeQuantity = packedPositionQuantity(
      active.positions,
      lineId,
      itemId,
    );
    const total = current.draft.pieces.reduce(
      (sum, piece) =>
        sum + packedPositionQuantity(piece.positions, lineId, itemId),
      0n,
    );
    const available = direction > 0 ? target - total : activeQuantity;
    if (available <= 0n) return;
    const step = available < quantityStep ? available : quantityStep;
    const next = activeQuantity + BigInt(direction) * step;

    await action({
      type: "quantity",
      pieceId,
      position: { lineId, itemId },
      quantity: quantityText(next).replace(",", "."),
    });
    setMessage("Menge vom ERP bestätigt.");
  }

  function submitScan(event: FormEvent) {
    event.preventDefault();
    receiveArticle(scan);
    setScan("");
  }

  function receiveArticle(code: string, sourceId?: string) {
    if (cancelDialog.current?.open) return;
    const current = currentPack.current;
    if (!current || current.status !== "active" || !connection.current || !code)
      return;
    if (sourceId && seenObservations.current.has(sourceId)) return;
    if (code.length > 256 || queuedScans.current.length >= scanQueueLimit) {
      setRecoveryNotice(
        code.length > 256
          ? "Artikelbarcode ist zu lang. Bitte den Code prüfen."
          : "Scanpuffer voll. Bitte diesen Artikel nach dem Abgleich erneut scannen.",
      );
      return;
    }
    let requestId: string = freshRequest();
    if (sourceId) {
      const normalized = sourceId.replace(
        /^(\w{8})(\w{4})(\w{4})(\w{4})(\w{12})$/,
        "$1-$2-$3-$4-$5",
      );
      if (id.safeParse(normalized).success) requestId = normalized;
      const observed = seenObservations.current;
      observed.add(sourceId);
      if (observed.size > 256) observed.delete(observed.values().next().value!);
    }
    queuedScans.current.push({
      sessionId: current.id,
      pieceId: current.draft.activePiece,
      requestId,
      code,
    });
    if (pendingScan.current) {
      pendingScan.current = {
        ...pendingScan.current,
        unsent: queuedScans.current.length,
      };

    }
    setOutstanding(queuedScans.current.length + Number(!!pendingScan.current));
    void drainScans();
  }

  async function drainScans() {
    if (
      working.current ||
      !connection.current ||
      pendingScan.current ||
      !queuedScans.current.length
    )
      return;
    await run(async () => {
      while (connection.current && queuedScans.current.length) {
        let current = currentPack.current;
        const next = queuedScans.current[0]!;
        if (
          !current ||
          current.id !== next.sessionId ||
          current.status !== "active" ||
          current.draft.activePiece !== next.pieceId
        ) {
          discardQueued();
          break;
        }
        if (Date.parse(current.leaseUntil) - Date.now() < 20_000) {
          current = await sendAction(current, { type: "renew" });
          setPack(current);
        }
        queuedScans.current.shift();
        const receipt = {
          id: current.id,
          requestId: next.requestId,
          revision: current.revision,
          generation: current.generation,
          unsent: queuedScans.current.length,
        };
        pendingScan.current = receipt;
        await persistReceipt(receipt, receipt.id);
        const result = await native("action", session, {
          id: current.id,
          input: {
            type: "scan",
            requestId: receipt.requestId,
            revision: receipt.revision,
            generation: receipt.generation,
            pieceId: next.pieceId,
            code: next.code,
          },
        });
        setPack(result);
        await persistReceipt(undefined, receipt.id);
        pendingScan.current = undefined;
        setOutstanding(queuedScans.current.length);
        if (result.observation?.outcome === "accepted") {
          setMessage("Artikel erfasst und vom ERP bestätigt.");
          if (sound) playScanTone();
        } else {
          const rejection = packFeedback(
            result.observation?.reason ?? "PACKTISCH_SCAN_REJECTED",
          );
          setMessage(rejection);
          setRecoveryNotice(rejection);
        }
      }
    }, true);
  }

  async function reconcileScan(restored: Session) {
    const prior =
      pendingScan.current?.id === restored.id
        ? pendingScan.current
        : await storedReceipt(restored.id);
    if (!prior) return;
    pendingScan.current = prior;
    const inspect = () =>
      native("session", session, {
        id: prior.id,
        observationId: prior.requestId,
      });
    let outcome = await inspect();
    const stillCurrent =
      outcome.generation === prior.generation &&
      outcome.revision === prior.revision;
    if (!outcome.observation && stillCurrent && outcome.status === "active") {
      // Fence any late observation carrying the original revision.
      try {
        await sendAction(outcome, { type: "renew" });
      } catch (error) {
        if (
          error !== "PACKTISCH_REVISION_CHANGED" &&
          error !== "PACKTISCH_LEASE_EXPIRED"
        )
          throw error;
      }
      outcome = await inspect();
    }
    if (
      !outcome.observation &&
      outcome.status === "active" &&
      outcome.generation === prior.generation &&
      outcome.revision === prior.revision
    )
      throw "PACKTISCH_REVISION_CHANGED";
    setPack(outcome);
    await persistReceipt(undefined, prior.id);
    pendingScan.current = undefined;
    const moving = prior.operation === "move";
    if (moving) setMoveRecovery((previous) => previous + 1);
    const message =
      outcome.observation?.outcome === "accepted"
        ? moving ? "Die letzte Verschiebung ist im ERP bestätigt." : "Der letzte Scan ist im ERP bestätigt."
        : outcome.observation?.reason
          ? packFeedback(outcome.observation.reason)
          : moving
            ? "Kein ERP-Beleg für die letzte Verschiebung. Bitte die Packstückinhalte prüfen."
            : "Kein ERP-Beleg für den letzten Scan. Bitte den Artikel erneut scannen.";
    setRecoveryNotice(
      prior.unsent
        ? `${message} ${prior.unsent} ungesendete Scans bitte ebenfalls erneut erfassen.`
        : message,
    );
  }

  async function reconnect() {
    const current = currentPack.current;
    if (current) {
      const restored = await native("session", session, { id: current.id });
      setPack(restored);
      await reconcileScan(restored);
      if (restored.deliveryId) await refreshShipment(restored.id);
    }
    await loadContext();
  }

  async function output(sourceId: string, kind: "label" | "delivery") {
    const current = currentPack.current;
    if (!current) return;
    const source = `${kind}:${sourceId}`;
    const requestId = attempts.current.get(source) ?? freshRequest();
    attempts.current.set(source, requestId);
    const result = await native("queuePrint", printJobs, {
      input: { requestId, sourceId, kind },
    });
    for (const job of result.jobs) await finishPrint(job, requestId);
    await refreshShipment(current.id);
  }

  async function finishPrint(job: z.infer<typeof printJob>, requestId: string) {
    const receipt =
      job.state === "queued" || job.state === "claimed"
        ? await native("print", printJob, { id: job.id, requestId })
        : job;
    setMessage(printStatusText(receipt.state));
  }

  async function reprint() {
    const current = currentPack.current;
    if (!current || !reprintTarget || reprintReason.trim().length < 3) return;
    const attemptKey = `reprint:${reprintTarget.id}`;
    const requestId = attempts.current.get(attemptKey) ?? freshRequest();
    attempts.current.set(attemptKey, requestId);
    const job = await native("reprint", printJob, {
      id: reprintTarget.id,
      input: { requestId, reason: reprintReason.trim() },
    });
    await finishPrint(job, requestId);
    await refreshShipment(current.id);
    setReprintTarget(undefined);
    setReprintReason("");
  }

  function printStatusText(state?: string) {
    const labels: Record<string, string> = {
      blocked: "Druckroute gesperrt",
      queued: "Bereit zur Druckübergabe",
      claimed: "Wird an die Druckwarteschlange übergeben",
      accepted: "Von der Druckwarteschlange angenommen",
      printed: "Ausgabe bestätigt",
      failed: "Druckübergabe fehlgeschlagen",
      unknown: "Druckausgang unklar. Bitte im ERP klären.",
    };
    return state
      ? (labels[state] ?? "Druckstatus prüfen")
      : "Noch kein Druckauftrag";
  }

  function printDocument(
    kind: "label" | "delivery",
    sourceId: string,
    available = true,
  ) {
    const job = documentPrints.find(
      (entry) => entry.kind === kind && entry.sourceId === sourceId,
    );
    const label = kind === "label" ? "Etikett" : "Lieferschein";
    return (
      <div className="pack-print-status">
        <strong>{label}</strong>
        <span>
          {available ? printStatusText(job?.state) : "Versand-PDF erforderlich"}
        </span>
        {available && (!job || job.state === "queued") && (
          <Button
            disabled={busy || !online}
            variant="outline"
            onClick={() => void run(() => output(sourceId, kind))}
          >
            {label} drucken
          </Button>
        )}
        {job &&
          station?.role === "supervisor" &&
          ["printed", "failed"].includes(job.state) && (
            <Button
              variant="outline"
              disabled={busy || !online}
              onClick={() => {
                setReprintTarget(job);
                setReprintReason("");
              }}
            >
              {label} erneut drucken
            </Button>
          )}
      </div>
    );
  }

  if (showHardware)
    return (
      <main className="station-panel">
        <HardwareSettings
          ports={hardware}
          snapshot={snapshot}
          error={hardwareProblem}
          sound={sound}
          onSound={pickSound}
          onBack={() => {
            scanStartedAt.current = Date.now();
            setShowHardware(false);
            requestAnimationFrame(() => settingsButton.current?.focus());
          }}
        />
      </main>
    );

  return (
    <main className="station-panel pack-workspace">
      <header className="pack-shellbar">
        <div className="pack-brand">
          <img src={stationMark} width={32} height={32} alt="" />
          <div className="pack-brand-text">
            <strong>
              EDS Orbit <span>Packtisch</span>
            </strong>
            <small>{station?.stationName ?? "ERP-Verbindung"}</small>
          </div>
        </div>
        {station && (
          <ul className="pack-device-bar" aria-label="Gerätestatus">
            <li>
              <StationBadge tone={online ? "ready" : "notice"}>
                <Wifi aria-hidden="true" />
                {online ? "ERP verbunden" : "ERP-Verbindung unterbrochen"}
              </StationBadge>
            </li>
            <li>
              <StationBadge
                tone={
                  scannerState?.connection === "connected" ||
                  scannerState?.connection === "ready"
                    ? "ready"
                    : "neutral"
                }
              >
                <Barcode aria-hidden="true" /> Scanner ·{" "}
                {deviceStatusText(scannerState)}
              </StationBadge>
            </li>
            <li>
              <StationBadge
                tone={
                  scaleState?.connection === "connected" ||
                  scaleState?.connection === "ready"
                    ? "ready"
                    : "neutral"
                }
              >
                <Scale aria-hidden="true" /> Waage ·{" "}
                {deviceStatusText(scaleState)}
              </StationBadge>
            </li>
            <li>
              <StationBadge
                tone={
                  printerState?.connection === "connected" ||
                  printerState?.connection === "ready"
                    ? "ready"
                    : "neutral"
                }
              >
                <Printer aria-hidden="true" /> Drucker ·{" "}
                {deviceStatusText(printerState)}
              </StationBadge>
            </li>
            {station.hasPendingPrint && <li>
              <StationBadge tone="notice">Druckvorgänge ausstehend</StationBadge>
            </li>}
          </ul>
        )}
        <div className="pack-shell-actions">
          <Button
            variant="outline"
            size="icon"
            className="pack-icon-button"
            aria-label="Geräteeinstellungen"
            title="Geräteeinstellungen"
            ref={settingsButton}
            disabled={busy || !station}
            onClick={() => setShowHardware(true)}
          >
            <Settings aria-hidden="true" />
          </Button>
          <details className="pack-preferences">
            <summary
              aria-label="Ansicht und Bedienung"
              title="Ansicht und Bedienung"
            >
              <MonitorCog aria-hidden="true" />
            </summary>
            <div className="pack-preferences-content">
              <label>
                Darstellung
                <select
                  value={appearance}
                  onChange={(event) => {
                    const mode = event.currentTarget.value as AppearanceMode;
                    onAppearance(mode);
                    if (profile) void run(async () => { await native("appearance", z.null(), { mode }); });
                  }}
                >
                  <option value="system">System</option>
                  <option value="light">Hell</option>
                  <option value="dark">Dunkel</option>
                </select>
              </label>
              <label className="pack-audio">
                <input
                  type="checkbox"
                  checked={sound}
                  onChange={(event) => pickSound(event.currentTarget.checked)}
                />
                Scanton
              </label>
              {appInfo && (
                <div>
                  <strong>Orbit Packtisch {appInfo.version}</strong>
                  <p>{appInfo.channel} · {appInfo.platform}/{appInfo.architecture}</p>
                  {appInfo.commit && <p>Build {appInfo.build} · {appInfo.commit.slice(0, 12)}</p>}
                  <p>Sprache · Deutsch</p>
                  <p>Software-Updates sind deaktiviert.</p>
                  {profile && <p>{profile.server} · {profile.stationName ?? "Einrichtung"}</p>}
                </div>
              )}
              {onDemo && <Button variant="ghost" disabled={busy} onClick={onDemo}>Demo öffnen</Button>}
              {profile && (
                <Button variant="ghost" disabled={busy || !!pack || (!!profile.stationId && !signedIn)}
                  onClick={() => void run(async () => {
                    await native("clearProfile", z.object({ profile: z.null() }));
                    setStation(undefined);
                    setSignedIn(false);
                    setServer("");
                    setCompatibility(undefined);
                    setChoices(undefined);
                    setChosenStation("");
                    setCode("");
                    await readProfile();
                  })}>
                  Verbindung oder Arbeitsplatz wechseln
                </Button>
              )}
              {signedIn && (
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const result = await native("signOut", z.object({
                        signedIn: z.boolean(), revocationPending: z.boolean(),
                      }));
                      setSignedIn(false);
                      setStation(undefined);
                      setPack(undefined);
                      pendingScan.current = undefined;
                      discardQueued();
                      setRecoveryNotice("");
                      await readProfile();
                      if (result.revocationPending) setMessage(packFeedback("PACKTISCH_REVOKE_PENDING"));
                    })
                  }
                >
                  Abmelden
                </Button>
              )}
            </div>
          </details>
        </div>
      </header>
      {hardwareProblem && <p role="status">{hardwareProblem}</p>}
      <p className="pack-feedback" role="status">
        {message}
      </p>
      {recoveryNotice && (
        <div className="pack-notice" role="status">
          <span>{recoveryNotice}</span>
          <Button
            type="button"
            variant="ghost"
            onClick={() => setRecoveryNotice("")}
          >
            Hinweis schließen
          </Button>
        </div>
      )}
      {!online && (
        <p role="status">
          Die Verbindung ist unterbrochen. Neue Scans sind pausiert.{" "}
          <Button disabled={busy} onClick={() => void run(reconnect)}>
            Verbindung wiederherstellen
          </Button>
        </p>
      )}
      {!signedIn &&
        section("Mit Orbit verbinden", <>
          <label>
            Serveradresse
            <input type="url" value={server} readOnly={!!profile} autoComplete="url"
              onChange={(event) => {
                setServer(event.currentTarget.value);
                setCompatibility(undefined);
              }} />
          </label>
          <div className="pack-actions">
            <Button variant="outline" disabled={busy || !server}
              onClick={() => void run(async () => {
                setCompatibility(undefined);
                setCompatibility(await native("probe", orbitCompatibility, { server }));
              })}>
              Verbindung prüfen
            </Button>
            <Button disabled={busy || (!profile && !compatibility)}
              onClick={() => void run(() => authenticate(true))}>
              Im Browser anmelden
            </Button>
            {profile && <Button variant="ghost" disabled={busy}
              onClick={() => void run(() => authenticate(false))}>Anmeldung wiederherstellen</Button>}
          </div>
          {compatibility && (
            <p role="status">{compatibility.product} {compatibility.serverVersion} · API kompatibel</p>
          )}
          {profile?.revokePending && <p>{packFeedback("PACKTISCH_REVOKE_PENDING")}</p>}
        </>)}
      {signedIn && !station && !profile?.stationId &&
        section("Projekt und Lizenz prüfen", <>
          <label>
            Projekt
            <select value={profile?.projectId ?? ""} disabled={busy}
              onChange={(event) => {
                const projectId = event.currentTarget.value;
                setChoices(undefined);
                setChosenStation("");
                setCode("");
                if (!projectId) return;
                void run(async () => {
                  const setup = await native("selectProject", stationChoices, { projectId });
                  setChoices(setup.items);
                  await readProfile();
                });
              }}>
              <option value="">Projekt auswählen</option>
              {projects.items.map((project) => (
                <option key={project.id} value={project.id}>{project.workspaceName} · {project.name}</option>
              ))}
            </select>
          </label>
          {projects.cursor && <Button variant="ghost" disabled={busy}
            onClick={() => void run(() => loadProjects(projects.cursor!))}>Weitere Projekte laden</Button>}
          {!projects.items.length && <p>Keine freigegebenen Projekte vorhanden.</p>}
        </>)}
      {signedIn && !station && choices &&
        section("Arbeitsplatz registrieren", <>
          {choices.length ? <>
            <label>
              Arbeitsplatz
              <select value={chosenStation} disabled={busy}
                onChange={(event) => setChosenStation(event.currentTarget.value)}>
                <option value="">Arbeitsplatz auswählen</option>
                {choices.map((item) => <option key={item.id} value={item.id}>
                  {item.warehouseName} · {item.name}
                </option>)}
              </select>
            </label>
            <label>
              Aktivierungscode
              <input type="password" autoComplete="off" maxLength={100} value={code}
                onChange={(event) => setCode(event.currentTarget.value)} />
            </label>
            <Button disabled={busy || !chosenStation || !code}
              onClick={() => void run(async () => {
                const activation = code;
                setCode("");
                await native("enroll", z.object({ stationId: id, deviceId: id }), {
                  stationId: chosenStation, activation,
                });
                await readProfile();
                setHardwareSetup(true);
                await loadContext();
              })}>Arbeitsplatz aktivieren</Button>
          </> : <p>Für dieses Projekt ist kein Arbeitsplatz für dein Konto freigegeben.</p>}
        </>)}
      {station && hardwareSetup &&
        section("Hardware einrichten", <>
          <p>Scanner, Waage und Drucker lassen sich hier prüfen. Manuelle Eingabe und simulierte Geräte sind verfügbar.</p>
          <Button variant="outline" onClick={() => setShowHardware(true)}>Geräte konfigurieren und testen</Button>
          <Button disabled={busy} onClick={() => void run(async () => {
            await native("finishHardware", z.object({ ready: z.literal(true) }));
            setHardwareSetup(false);
            await readProfile();
            await loadContext(true);
          })}>Einrichtung abschließen</Button>
        </>)}
      {station && !hardwareSetup && !pack && (
        !preview && <section
          className="station-panel pack-queue-panel"
          aria-labelledby="pack-queue-title"
        >
          <div className="pack-queue-heading">
            <div className="pack-section-heading">
              <span className="pack-heading-mark">
                <Package aria-hidden="true" />
              </span>
              <h1 id="pack-queue-title" ref={listHeading} tabIndex={-1}>
                Versandbereite Aufträge
              </h1>
            </div>
            <div className="pack-queue-tools">
              <form
                className="pack-tool-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void captureOrder(orderScan);
                  setOrderScan("");
                }}
              >
                <label className="pack-tool-field">
                  <Barcode aria-hidden="true" />
                  <span className="pack-sr-only">Auftragsbarcode</span>
                  <input
                    autoComplete="off"
                    maxLength={48}
                    value={orderScan}
                    placeholder="Auftragsbarcode scannen"
                    onChange={(event) =>
                      setOrderScan(event.currentTarget.value)
                    }
                  />
                </label>
                {orderScan && (
                  <Button
                    variant="outline"
                    type="submit"
                    disabled={!online || !!station.current}
                  >
                    Übernehmen
                  </Button>
                )}
              </form>
              <form
                className="pack-tool-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void run(async () => {
                    appliedSearch.current = search.trim();
                    pageCursors.current = [undefined];
                    await loadQueue(0);
                  });
                }}
              >
                <label className="pack-tool-field">
                  <Search aria-hidden="true" />
                  <span className="pack-sr-only">Aufträge suchen</span>
                  <input
                    type="search"
                    value={search}
                    maxLength={120}
                    placeholder="Auftrag, Kunde oder Versandart"
                    onChange={(event) => setSearch(event.currentTarget.value)}
                  />
                </label>
                <Button
                  variant="outline"
                  size="icon"
                  type="submit"
                  className="pack-icon-button"
                  aria-label="Suchen"
                  title="Suchen"
                  disabled={busy || !online}
                >
                  <ArrowRight aria-hidden="true" />
                </Button>
              </form>
            </div>
          </div>
          {station.current && (
            <div className="pack-notice">
              <span>Ein Packvorgang ist an diesem Arbeitsplatz offen.</span>
              <Button
                disabled={busy || !online}
                onClick={() => void run(openCurrent)}
              >
                Vorgang fortsetzen
              </Button>
            </div>
          )}
          {online &&
            scanner?.profile.transport === "keyboardWedge" &&
            scanner.profile.frame &&
            scannerState &&
            !scannerState.simulated &&
            !station.current && (
              <WedgeCapture
                device={scanner.device}
                framing={scanner.profile.frame}
                ports={hardware}
                autoStart
                onScan={(value) => void captureOrder(value)}
                onError={setRecoveryNotice}
              />
            )}
          {orders.items.length > 0 ? (
            <div
              className="pack-queue-table"
              tabIndex={0}
              role="region"
              aria-label="Auftragsliste"
            >
              <table>
                <thead>
                  <tr>
                    <th scope="col">Auftrag</th>
                    <th scope="col">Kunde</th>
                    <th scope="col">Versandart</th>
                    <th scope="col">Artikel</th>
                    <th scope="col" aria-sort="ascending">
                      Liefertermin
                    </th>
                    <th scope="col">Status</th>
                    <th scope="col">
                      <span className="pack-sr-only">Aktion</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {orders.items.map((row) => (
                    <tr key={row.id}>
                      <th scope="row">
                        <span className="pack-table-icon">
                          <Package aria-hidden="true" /> {row.orderReference}
                        </span>
                      </th>
                      <td>
                        <span className="pack-table-icon">
                          {row.customer && <UserRound aria-hidden="true" />}
                          {row.customer ?? "–"}
                        </span>
                      </td>
                      <td>
                        <span className="pack-table-icon">
                          {row.methodName && <Truck aria-hidden="true" />}
                          {row.methodName ?? "–"}
                        </span>
                      </td>
                      <td>
                        {row.positionCount === undefined
                          ? "–"
                          : `${row.positionCount} ${row.positionCount === 1 ? "Position" : "Positionen"}`}
                      </td>
                      <td>
                        {row.promisedDeliveryOn ? (
                          <span className="pack-due">
                            <time dateTime={row.promisedDeliveryOn}>
                              {formatDay(row.promisedDeliveryOn)}
                            </time>
                            {row.promisedDeliveryOn <=
                              new Date().toLocaleDateString("sv-SE") && (
                              <StationBadge tone="notice">Fällig</StationBadge>
                            )}
                          </span>
                        ) : (
                          "–"
                        )}
                      </td>
                      <td>
                        <StationBadge tone="ready">
                          <CircleCheck aria-hidden="true" /> Bereit zum Packen
                        </StationBadge>
                      </td>
                      <td>
                        <Button
                          aria-label={`Auftrag ansehen · ${row.orderReference}`}
                          disabled={busy || !online}
                          onClick={() =>
                            void run(async () => {
                              const info = await native("order", detail, { id: row.id });
                              setPreview({ row, info });
                            })
                          }
                        >
                          <ArrowRight aria-hidden="true" /> Auftrag ansehen
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p>
              {appliedSearch.current
                ? "Keine Aufträge zur Suche gefunden."
                : "Für diesen Arbeitsplatz sind keine Aufträge bereit."}
            </p>
          )}
          <div className="station-actions pack-pagination">
            <Button
              variant="ghost"
              disabled={busy || !online}
              onClick={() => void run(refreshLists)}
            >
              <RefreshCw aria-hidden="true" /> Aktualisieren
            </Button>
            <Button
              variant="outline"
              disabled={busy || !online || pageIndex === 0}
              onClick={() => void run(() => loadQueue(pageIndex - 1))}
            >
              Zurück
            </Button>
            <span>Seite {pageIndex + 1}</span>
            <Button
              variant="outline"
              disabled={busy || !online || !orders.cursor}
              onClick={() =>
                void run(async () => {
                  pageCursors.current[pageIndex + 1] =
                    orders.cursor ?? undefined;
                  await loadQueue(pageIndex + 1);
                })
              }
            >
              Weiter
            </Button>
          </div>
        </section>
      )}
      {station &&
        !pack &&
        recoverable.length > 0 &&
        section(
          "Packvorgänge zur Weiterbearbeitung",
          <>
            {recoverable.some((entry) => entry.status === "paused") && (
              <label>
                Grund der geprüften Übernahme{" "}
                <input
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </label>
            )}
            <ul>
              {recoverable.map((entry) => (
                <li key={entry.id}>
                  <Button
                    disabled={
                      busy ||
                      !online ||
                      (entry.status === "paused" && reason.trim().length < 3)
                    }
                    onClick={() => void run(() => openRecovered(entry))}
                  >
                    {entry.reference}{" "}
                    {entry.status === "paused"
                      ? "geprüft übernehmen"
                      : "Versand und Druck öffnen"}
                  </Button>
                </li>
              ))}
            </ul>
          </>,
        )}
      {preview && !pack && (
        <section className="station-panel pack-queue-panel" aria-labelledby="pack-preview-title">
          <div className="pack-record-bar">
            <Button variant="ghost" onClick={() => setPreview(undefined)}>
              <ArrowLeft aria-hidden="true" /> Zur Auftragsliste
            </Button>
            <h1 id="pack-preview-title" ref={previewHeading} tabIndex={-1}>
              Auftrag {preview.row.orderReference}
            </h1>
          </div>
          <p>{[preview.row.customer, preview.info.methodName].filter(Boolean).join(" · ")}</p>
          <ul>
            {preview.info.groups.flatMap((group) => group.positions).map((position, index) => (
              <li key={`${position.lineId}:${position.itemId}:${index}`}>
                {position.itemTitle} · {position.sku} · {position.quantity} {formatUnit(position.unitCode)}
              </li>
            ))}
          </ul>
          {preview.info.blocker && <p role="status">{packFeedback(preview.info.blocker)}</p>}
          <Button
            disabled={busy || !online || !!station?.current || !!preview.info.blocker}
            onClick={() => void run(() => claim("claim", { taskId: preview.row.id }))}
          >
            Packen starten
          </Button>
        </section>
      )}
      {pack && (
        <section className="pack-work" aria-labelledby="pack-work-title">
          <div className="pack-record-bar">
            <Button
              variant="ghost"
              disabled={busy || !online}
              onClick={() =>
                void run(async () => {
                  setPack(undefined);
                  setShipments([]);
                  setDocumentPrints([]);
                  setReprintTarget(undefined);
                  setReprintReason("");
                  setRecoveryNotice("");
                  await loadContext();
                })
              }
            >
              <ArrowLeft aria-hidden="true" /> Zur Auftragsliste
            </Button>
            <div className="pack-section-heading">
              <Package aria-hidden="true" />
              <h1 id="pack-work-title" ref={packHeading} tabIndex={-1}>
                {selectedOrder
                  ? `Auftrag ${selectedOrder}`
                  : "Übernommener Auftrag"}
              </h1>
              <StationBadge
                tone={
                  pack.status === "booked"
                    ? "ready"
                    : pack.status === "paused"
                      ? "notice"
                      : "current"
                }
              >
                {(
                  {
                    active: "In Bearbeitung",
                    checked: "Geprüft",
                    paused: "Pausiert",
                    booked: "Lieferung gebucht",
                  } as Record<string, string>
                )[pack.status] ?? pack.status}
              </StationBadge>
            </div>
            <div className="pack-record-meta">
              {selectedQueueRow?.customer && (
                <span>
                  <UserRound aria-hidden="true" />
                  {selectedQueueRow.customer}
                </span>
              )}
              {selectedQueueRow?.promisedDeliveryOn && (
                <span>
                  <CalendarDays aria-hidden="true" />
                  Liefertermin {formatDay(selectedQueueRow.promisedDeliveryOn)}
                </span>
              )}
              <span>
                <Package aria-hidden="true" />
                {targets.size} {targets.size === 1 ? "Position" : "Positionen"}
              </span>
            </div>
          </div>
          <div className="packing-grid pack-erp-grid">
            <section className="station-panel" aria-label="Artikelerfassung">
              <div className="pack-section-heading">
                <Barcode aria-hidden="true" />
                <h2>Artikel erfassen</h2>
              </div>
              {pack.status === "active" && (
                <>
                  {online &&
                    scanner?.profile.transport === "keyboardWedge" &&
                    scanner.profile.frame &&
                    scannerState &&
                    !scannerState.simulated && (
                      <WedgeCapture
                        key={`${scanner.device.id}:${scanner.profile.version}:${pack.id}:${pack.draft.activePiece}`}
                        device={scanner.device}
                        framing={scanner.profile.frame}
                        ports={hardware}
                        autoStart
                        onScan={receiveArticle}
                        onError={setRecoveryNotice}
                      />
                    )}
                  <div className="pack-scan-tools">
                    <form
                      className="pack-tool-form"
                      onSubmit={(event) => void submitScan(event)}
                    >
                      <label className="pack-tool-field pack-scan-field">
                        <Barcode aria-hidden="true" />
                        <span className="pack-sr-only">Artikelbarcode</span>
                        <input
                          ref={manualScanInput}
                          autoComplete="off"
                          maxLength={256}
                          placeholder="Artikelbarcode scannen"
                          value={scan}
                          onChange={(event) => setScan(event.target.value)}
                          disabled={!online}
                        />
                      </label>
                      {scan && (
                        <Button
                          variant="outline"
                          type="submit"
                          disabled={!online}
                        >
                          Erfassen
                        </Button>
                      )}
                    </form>
                    <Button
                      variant="outline"
                      disabled={!online}
                      aria-expanded={manualOpen}
                      aria-controls="pack-manual-entry"
                      onClick={() => {
                        setManualOpen(!manualOpen);
                        if (!manualOpen)
                          requestAnimationFrame(() =>
                            articleSelect.current?.focus(),
                          );
                      }}
                    >
                      <Plus aria-hidden="true" /> Artikel manuell
                    </Button>
                  </div>
                  <div
                    id="pack-manual-entry"
                    className="station-actions pack-inline-editor"
                    hidden={!manualOpen}
                  >
                    <label>
                      Artikelposition{" "}
                      <select
                        ref={articleSelect}
                        value={positionKey}
                        onChange={(event) => {
                          const value = event.target.value;
                          setPositionKey(value);
                          const item = items[Number(value)];
                          const existing =
                            value &&
                            item &&
                            piece?.positions.find(
                              (entry) =>
                                entry.lineId === item.lineId &&
                                entry.itemId === item.itemId,
                            );
                          setManualQuantity(existing ? existing.quantity : "");
                        }}
                        disabled={busy || !online}
                      >
                        <option value="">Auswählen</option>
                        {items.map((item, index) => (
                          <option key={index} value={String(index)}>
                            {item.itemTitle} · {item.sku}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Erfasste Menge im Packstück{" "}
                      <input
                        inputMode="decimal"
                        value={manualQuantity}
                        onChange={(event) =>
                          setManualQuantity(event.target.value)
                        }
                        disabled={!online || busy}
                      />
                    </label>
                    <Button
                      disabled={
                        !positionKey ||
                        !manualQuantity ||
                        !online ||
                        busy ||
                        !!(
                          items[Number(positionKey)]?.traceId ||
                          items[Number(positionKey)]?.lotNumber ||
                          items[Number(positionKey)]?.serialNumber ||
                          items[Number(positionKey)]?.expiryDate
                        )
                      }
                      onClick={() =>
                        void run(async () => {
                          const item = items[Number(positionKey)];
                          if (!item) return;
                          await action({
                            type: "quantity",
                            pieceId: pack.draft.activePiece,
                            position: {
                              lineId: item.lineId,
                              itemId: item.itemId,
                            },
                            quantity: manualQuantity.replace(",", "."),
                          });
                          setManualOpen(false);
                          manualScanInput.current?.focus();
                        })
                      }
                    >
                      Menge speichern
                    </Button>
                  </div>
                </>
              )}
              <div
                className="pack-table-scroll pack-article-table"
                role="region"
                aria-label="Artikelpositionen"
                tabIndex={0}
              >
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Artikel</th>
                      <th scope="col" className="pack-number">
                        Soll
                      </th>
                      <th scope="col" className="pack-number">
                        Ist
                      </th>
                      <th scope="col" className="pack-number">
                        Rest
                      </th>
                      <th scope="col">Details / Prüfung</th>
                      <th scope="col">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item, index) => {
                      const key = `${item.lineId}:${item.itemId}`;
                      const target = targets.get(key) ?? 0n;
                      const done = totals.get(key) ?? 0n;
                      const rest = quantityText(
                        target > done ? target - done : 0n,
                      );
                      const checked = target === done;
                      const required = [
                        item.lotNumber && "Charge",
                        item.serialNumber && "Seriennummer",
                        item.expiryDate && "Mindesthaltbarkeit",
                      ]
                        .filter(Boolean)
                        .join(", ");
                      const trace = Boolean(required || item.traceId);
                      const activeQuantity = packedPositionQuantity(
                        piece?.positions,
                        item.lineId,
                        item.itemId,
                      );
                      const manualUnavailable =
                        busy || !online || trace || !piece;
                      const article = (
                        <>
                          <span className="pack-thumbnail">
                            {thumbnails[item.articleId] ? (
                              <img
                                src={`data:image/jpeg;base64,${thumbnails[item.articleId]}`}
                                alt=""
                              />
                            ) : (
                              <Package aria-hidden="true" />
                            )}
                          </span>
                          <span className="pack-article-identity">
                            <strong>{item.itemTitle}</strong>
                            <small>
                              {item.sku} · {formatUnit(item.unitCode)}
                            </small>
                          </span>
                        </>
                      );
                      return (
                        <tr
                          key={key}
                          data-selected={
                            manualOpen && positionKey === String(index)
                          }
                        >
                          <th scope="row">
                            {pack.status === "active" ? (
                              <Button
                                variant="ghost"
                                className="pack-item-button"
                                onClick={() => {
                                  setPositionKey(String(index));
                                  const stored = piece?.positions.find(
                                    (entry) =>
                                      `${entry.lineId}:${entry.itemId}` === key,
                                  );
                                  setManualQuantity(stored?.quantity ?? "");
                                  setManualOpen(true);
                                  requestAnimationFrame(() =>
                                    articleSelect.current?.focus(),
                                  );
                                }}
                              >
                                {article}
                              </Button>
                            ) : (
                              <span className="pack-article-label">
                                {article}
                              </span>
                            )}
                          </th>
                          <td className="pack-number">
                            {quantityText(target)}
                          </td>
                          <td className="pack-number pack-quantity-cell">
                            {pack.status === "active" ? (
                              <div
                                className="pack-quantity-controls"
                                role="group"
                                aria-label={`Ist-Menge für ${item.itemTitle}`}
                              >
                                <IconButton
                                  variant="outline"
                                  aria-label={`Menge für ${item.itemTitle} verringern`}
                                  aria-disabled={
                                    manualUnavailable || activeQuantity <= 0n
                                  }
                                  onClick={() =>
                                    void run(() =>
                                      adjustQuantity(item, target, -1),
                                    )
                                  }
                                >
                                  <Minus aria-hidden="true" />
                                </IconButton>
                                <StationBadge
                                  tone={checked ? "ready" : "neutral"}
                                >
                                  {quantityText(done)}
                                </StationBadge>
                                <IconButton
                                  aria-label={`Menge für ${item.itemTitle} erhöhen`}
                                  aria-disabled={
                                    manualUnavailable || done >= target
                                  }
                                  onClick={() =>
                                    void run(() =>
                                      adjustQuantity(item, target, 1),
                                    )
                                  }
                                >
                                  <Plus aria-hidden="true" />
                                </IconButton>
                              </div>
                            ) : (
                              <StationBadge
                                tone={checked ? "ready" : "neutral"}
                              >
                                {quantityText(done)}
                              </StationBadge>
                            )}
                          </td>
                          <td
                            className="pack-number"
                            aria-label={`Rest ${rest}`}
                          >
                            {rest}
                          </td>
                          <td>
                            {trace ? (
                              <span className="pack-trace">
                                <CircleAlert aria-hidden="true" />
                                <span>
                                  {required || "Rückverfolgung"}
                                  <small>Im ERP prüfen</small>
                                </span>
                              </span>
                            ) : (
                              <span className="pack-quiet">–</span>
                            )}
                          </td>
                          <td>
                            <StationBadge
                              tone={
                                checked
                                  ? "ready"
                                  : done > 0n
                                    ? "current"
                                    : "neutral"
                              }
                            >
                              {checked && <Check aria-hidden="true" />}
                              {checked
                                ? "Erfasst"
                                : done > 0n
                                  ? "Teilweise"
                                  : "Offen"}
                            </StationBadge>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {outstanding > 0 && (
                <p role="status">
                  {outstanding} Scans warten auf ERP-Bestätigung.
                </p>
              )}
              <label className="pack-progress">
                <span>
                  <strong>Packfortschritt</strong>
                  <small>{progressLabel}</small>
                </span>
                <progress
                  value={confirmedProgress}
                  max={Math.max(1, targetProgress)}
                />
              </label>
            </section>
            <section
              className="station-panel"
              aria-label="Packstücke und Versand"
            >
              <div className="pack-section-heading">
                <Package aria-hidden="true" />
                <h2>Packstücke und Versand</h2>
              </div>
              <div className="pack-piece-heading">
                <h3>Packstücke ({pack.draft.pieces.length})</h3>
                {pack.status === "active" && (
                  <Button
                    variant="outline"
                    disabled={busy || !online}
                    onClick={() =>
                      void run(() =>
                        action({
                          type: "piece",
                          pieceId: freshRequest(),
                          packagingId: null,
                          dimensionsMm: null,
                          weightG: null,
                        }),
                      )
                    }
                  >
                    <Plus aria-hidden="true" /> Packstück hinzufügen
                  </Button>
                )}
              </div>
              <ul className="pack-piece-list" aria-label="Packstückübersicht">
                {pack.draft.pieces.map((entry, index) => {
                  const active = entry.id === pack.draft.activePiece;
                  const packageName = packageTypes.find(
                    (option) => option.id === entry.packagingId,
                  )?.name;
                  const label = `Packstück ${packPieceNumber(entry, index)}`;
                  const pieceName = (
                    <>
                      <Package aria-hidden="true" />
                      <span>
                        <strong>
                          {label}
                          {packageName ? ` · ${packageName}` : ""}
                        </strong>
                        <small>
                          {entry.dimensionsMm
                            ? `${entry.dimensionsMm.map((value) => cmLabel.format(value / 10)).join(" × ")} cm`
                            : "Maße offen"}
                          {station?.multiParcel && entry.positions.length > 0 &&
                            (entry.inspectionCurrent ? " · Verpackung geprüft" : " · Verpackungsprüfung offen")}
                        </small>
                      </span>
                    </>
                  );
                  return (
                    <li key={entry.id} data-active={active}>
                      {pack.status === "active" ? (
                        <Button
                          variant="ghost"
                          className="pack-piece-label"
                          aria-pressed={active}
                          disabled={busy || !online}
                          onClick={() => {
                            if (active) return;
                            void run(async () => {
                              await action({
                                type: "active-piece",
                                pieceId: entry.id,
                              });
                              setPieceEditorOpen(false);
                            });
                          }}
                        >
                          {pieceName}
                        </Button>
                      ) : (
                        <span className="pack-piece-label">{pieceName}</span>
                      )}
                      <StationBadge
                        tone={entry.weightG ? "current" : "neutral"}
                      >
                        <Scale aria-hidden="true" />{" "}
                        {entry.weightG
                          ? `${kgLabel.format(entry.weightG / 1_000)} kg`
                          : weightRequired || entry.packagingId ? "Gewicht offen" : "Ohne Gewicht"}
                      </StationBadge>
                      {pack.status === "active" && (
                        <Button
                          ref={active ? pieceEditorToggle : undefined}
                          variant="outline"
                          size="icon"
                          className="pack-icon-button"
                          aria-label={`${label} bearbeiten`}
                          aria-expanded={active && pieceEditorOpen}
                          aria-controls="pack-piece-editor"
                          disabled={busy || !online}
                          onClick={() => {
                            if (active) setPieceEditorOpen(!pieceEditorOpen);
                            else
                              void run(async () => {
                                await action({
                                  type: "active-piece",
                                  pieceId: entry.id,
                                });
                                setPieceEditorOpen(true);
                              });
                          }}
                        >
                          <Pencil aria-hidden="true" />
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
              {station?.multiParcel && piece && (
                <PackPieceContents
                  key={`${pack.id}:${piece.id}:${moveRecovery}`}
                  piece={piece}
                  pieces={pack.draft.pieces}
                  canMove={pack.status === "active"}
                  disabled={busy || !online}
                  positionLabel={(position) => {
                    const item = positionMap.get(`${position.lineId}:${position.itemId}`);
                    return item ? `${item.sku} · ${item.itemTitle}` : "Position";
                  }}
                  traceLabel={(traceId) => {
                    const trace = positions
                      .flatMap((group) => group.positions)
                      .find((item) => item.traceId === traceId);
                    if (trace?.serialNumber) return `Seriennummer ${trace.serialNumber}`;
                    if (trace?.lotNumber) return `Charge ${trace.lotNumber}`;
                    return "Erfasster Bestand";
                  }}
                  onMove={(targetPieceId, position, contents, onSuccess) =>
                    void run(() => moveContents({
                      type: "move",
                      sourcePieceId: piece.id,
                      targetPieceId,
                      position,
                      contents,
                    }, onSuccess))
                  }
                />
              )}
              {pack.status === "active" && (
                <div
                  className="pack-inline-editor pack-piece-editor"
                  id="pack-piece-editor"
                  hidden={!pieceEditorOpen}
                >
                  <label>
                    Verpackung
                    <select
                      value={packaging}
                      onChange={(event) => {
                        const selected = packageTypes.find(
                          (item) => item.id === event.target.value,
                        );
                        setPackaging(event.target.value);
                        setMaterialItemId("");
                        setMaterialTraceId("");
                        setMaterialOptions(undefined);
                        setInspectedContents(undefined);
                        if (selected)
                          setPieceSize(
                            [
                              selected.outerLengthMm,
                              selected.outerWidthMm,
                              selected.outerHeightMm,
                            ].map((value) => String(value / 10)),
                          );
                      }}
                    >
                      <option value="">Freie Maße</option>
                      {packageTypes.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.code} · {option.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {station?.multiParcel && selectedPackaging?.trackMaterial && (
                    <div className="pack-piece-position">
                      <label>
                        Materialposition
                        <select
                          value={materialItemId}
                          disabled={busy || !online}
                          onChange={(event) => {
                            setMaterialItemId(event.currentTarget.value);
                            setMaterialTraceId("");
                            setMaterialOptions((current) => current && ({ ...current, traces: [] }));
                            setInspectedContents(undefined);
                          }}
                        >
                          <option value="">Materialposition auswählen</option>
                          {materialOptions?.positions.map((entry) => (
                            <option key={entry.itemId} value={entry.itemId}>
                              {entry.locationCode} · {entry.available} verfügbar
                            </option>
                          ))}
                        </select>
                      </label>
                      {selectedMaterial?.traceRequired && (
                        <label>
                          Charge oder Seriennummer
                          <select
                            value={materialTraceId}
                            disabled={busy || !online}
                            onChange={(event) => {
                              setMaterialTraceId(event.currentTarget.value);
                              setInspectedContents(undefined);
                            }}
                          >
                            <option value="">Trace auswählen</option>
                            {materialOptions?.traces.map((trace) => (
                              <option key={trace.traceId} value={trace.traceId}>
                                {trace.serialNumber ?? trace.lotCode} · {trace.available} verfügbar
                                {trace.expiresOn && ` · MHD ${formatDay(trace.expiresOn)}`}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      {materialError && <p role="status">{materialError}</p>}
                      {materialOptions?.positions.length === 0 && (
                        <p role="status">Für diese Verpackung ist im Stationslager kein freier Bestand vorhanden.</p>
                      )}
                    </div>
                  )}
                  {selectedPackaging?.tareGrams !== undefined && (
                    <p className="pack-quiet">
                      Eigengewicht {kgLabel.format(selectedPackaging.tareGrams / 1_000)} kg
                      {selectedPackaging.maxPayloadGrams !== undefined &&
                        ` · Nutzlast bis ${kgLabel.format(selectedPackaging.maxPayloadGrams / 1_000)} kg`}
                    </p>
                  )}
                  <div className="pack-dimensions">
                    {pieceSize.map((value, index) => (
                      <label key={index}>
                        {["Länge", "Breite", "Höhe"][index]} in cm
                        <input
                          inputMode="decimal"
                          maxLength={8}
                          value={value}
                          aria-invalid={!!value && (dimensionsMm[index] === null || dimensionsMm[index]! > 3_000)}
                          onChange={(event) => {
                            setInspectedContents(undefined);
                            setPieceSize((previous) =>
                              previous.map((entry, pos) =>
                                pos === index ? event.target.value : entry,
                              ),
                            );
                          }}
                        />
                      </label>
                    ))}
                  </div>
                  <label>
                    Bruttogewicht in kg{pieceWeightRequired ? " (erforderlich)" : " (optional)"}
                    <input
                      inputMode="decimal"
                      maxLength={9}
                      value={weight}
                      aria-invalid={!!weight && (weightG === null || weightG > 70_000)}
                      onChange={(event) => {
                        setWeight(event.target.value);
                        setWeightSource("manual");
                        setInspectedContents(undefined);
                      }}
                    />
                  </label>
                  {invalidMeasures && (
                    <p role="status">Bitte Gewicht und Maße prüfen. Zulässig sind höchstens 70 kg und 300 cm je Seite.</p>
                  )}
                  {station?.multiParcel && (
                    <label className="pack-inspection-choice">
                      <input
                        type="checkbox"
                        checked={inspectionConfirmed && canInspect}
                        disabled={!canInspect || busy || !online}
                        onChange={(event) => setInspectedContents(event.target.checked ? packedContents : undefined)}
                      />
                      Verpackung und Inhalt geprüft
                    </label>
                  )}
                  <Button
                    disabled={busy || !online || invalidMeasures}
                    onClick={() =>
                      void run(async () => {
                        await action({
                          type: "piece",
                          pieceId: pack.draft.activePiece,
                          packagingId: packaging || null,
                          dimensionsMm: dimensionsMm.every((value) => value !== null)
                            ? dimensionsMm
                            : null,
                          weightG,
                          ...(station?.multiParcel && weightG !== null && { weightSource }),
                          ...(station?.multiParcel && selectedPackaging?.trackMaterial && materialItemId && {
                            material: { itemId: materialItemId, traceId: materialTraceId || undefined },
                          }),
                          ...(station?.multiParcel && inspectionConfirmed && canInspect && {
                            inspectionConfirmed: true,
                            expectedPackagingVersion: selectedPackaging?.version,
                          }),
                        });
                        setInspectedContents(undefined);
                        setPieceEditorOpen(false);
                        requestAnimationFrame(() =>
                          pieceEditorToggle.current?.focus(),
                        );
                      })
                    }
                  >
                    Packstück speichern
                  </Button>

                  {pack.draft.pieces.length > 1 &&
                    piece?.positions.length === 0 && (
                      <Button
                        variant="ghost"
                        disabled={busy || !online}
                        onClick={() =>
                          void run(async () => {
                            await action({
                              type: "remove-piece",
                              pieceId: piece.id,
                            });
                            setPieceEditorOpen(false);
                          })
                        }
                      >
                        Leeres Packstück entfernen
                      </Button>
                    )}
                </div>
              )}
              <div className="pack-weight-summary">
                <div>
                  <span className="pack-quiet">Gesamtgewicht</span>
                  <strong className="pack-weight-value">
                    <Scale aria-hidden="true" />
                    {pack.draft.pieces.some((entry) => entry.weightG)
                      ? `${kgLabel.format(pack.draft.pieces.reduce((sum, entry) => sum + (entry.weightG ?? 0), 0) / 1_000)} kg`
                      : "–"}
                  </strong>
                  {pack.draft.pieces.some((entry) => !entry.weightG) && (
                    <small>
                      {
                        pack.draft.pieces.filter((entry) => entry.weightG)
                          .length
                      }{" "}
                      von {pack.draft.pieces.length} gewogen
                    </small>
                  )}
                </div>
                <div>
                  <span className="pack-quiet">Waage</span>
                  <strong>{reading ? weightText(reading) : "Manuelle Erfassung verfügbar"}</strong>
                  {pack.status === "active" && reading && (
                    <Button
                      variant="outline"
                      type="button"
                      disabled={!online || busy || !freshWeight}
                      onClick={() => {
                        if (
                          Date.now() - reading.atMs > 3000 ||
                          reading.milligrams === null
                        ) {
                          setMessage(
                            "Bitte ein aktuelles stabiles Gewicht erfassen.",
                          );
                          return;
                        }
                        setWeight(String(Math.round(reading.milligrams / 1_000) / 1_000));
                        setWeightSource("scale");
                        setInspectedContents(undefined);
                        setPieceEditorOpen(true);
                      }}
                    >
                      Waagengewicht übernehmen
                    </Button>
                  )}
                </div>
              </div>
              {selectedMethod && (
                <div className="pack-method">
                  <span className="pack-quiet">Versandart</span>
                  <strong>
                    <Truck aria-hidden="true" /> {selectedMethod}
                  </strong>
                </div>
              )}
              {["active", "checked", "paused"].includes(pack.status) && !pack.deliveryId && (
                <>
                  <Button
                    variant="ghost"
                    disabled={busy || !online || outstanding > 0}
                    onClick={() => cancelDialog.current?.showModal()}
                  >
                    Packen abbrechen
                  </Button>
                  <dialog ref={cancelDialog} className="station-panel pack-cancel-dialog" aria-labelledby="pack-cancel-title">
                    <h2 id="pack-cancel-title">Packen abbrechen?</h2>
                    <p>
                      Erfasste Mengen, Seriennummern, Chargen und Packstückdaten werden verworfen.
                      Der Auftrag erscheint wieder als packbereit.
                    </p>
                    <p>Lege bereits gepackte Ware zurück, bevor du den Auftrag freigibst.</p>
                    <div className="pack-actions">
                      <Button variant="ghost" autoFocus onClick={() => cancelDialog.current?.close()}>
                        Weiterarbeiten
                      </Button>
                      <Button
                        disabled={busy || !online || outstanding > 0}
                        onClick={() => {
                          cancelDialog.current?.close();
                          void run(cancelPack);
                        }}
                      >
                        Abbruch bestätigen
                      </Button>
                    </div>
                  </dialog>
                </>
              )}
              {["active", "checked"].includes(pack.status) && (
                <div className="pack-shipping-actions">
                  <Button
                    variant="ghost"
                    disabled={busy || !online}
                    onClick={() => void run(() => action({ type: "pause" }))}
                  >
                    Pausieren
                  </Button>
                  {pack.status === "active" ? (
                    <Button
                      disabled={busy || !online}
                      onClick={() => void run(() => action({ type: "check" }))}
                    >
                      <CircleCheck aria-hidden="true" /> Packabschluss prüfen
                    </Button>
                  ) : (
                    <Button
                      disabled={busy || !online}
                      onClick={() => void run(() => action({ type: "book" }))}
                    >
                      <Check aria-hidden="true" /> Lieferung buchen
                    </Button>
                  )}
                </div>
              )}
              {pack.status === "paused" && (
                <>
                  <label>
                    Grund der Wiederaufnahme oder Freigabe{" "}
                    <input
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </label>
                  <Button
                    disabled={busy || !online || reason.trim().length < 3}
                    onClick={() =>
                      void run(async () => {
                        setPack(
                          await native("resolve", session, {
                            id: pack.id,
                            input: {
                              requestId: freshRequest(),
                              revision: pack.revision,
                              generation: pack.generation,
                              action: "resume",
                              reason,
                            },
                          }),
                        );
                      })
                    }
                  >
                    Fortsetzen
                  </Button>
                  {station?.role === "supervisor" && (
                    <Button
                      disabled={busy || !online || reason.trim().length < 3}
                      onClick={() =>
                        void run(async () => {
                          setPack(
                            await native("resolve", session, {
                              id: pack.id,
                              input: {
                                requestId: freshRequest(),
                                revision: pack.revision,
                                generation: pack.generation,
                                action: "release",
                                reason,
                              },
                            }),
                          );
                        })
                      }
                    >
                      Für Webversand freigeben
                    </Button>
                  )}
                </>
              )}
              {pack.deliveryId && (
                <>
                  <p>Lieferbeleg {pack.deliveryId}</p>
                  {printDocument("delivery", pack.deliveryId)}
                  {reprintTarget && (
                    <form
                      className="station-actions"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void run(reprint);
                      }}
                    >
                      <label>
                        Grund für Nachdruck
                        <input
                          autoFocus
                          value={reprintReason}
                          maxLength={400}
                          onChange={(event) =>
                            setReprintReason(event.currentTarget.value)
                          }
                        />
                      </label>
                      <Button
                        variant="ghost"
                        type="button"
                        onClick={() => {
                          setReprintTarget(undefined);
                          setReprintReason("");
                        }}
                      >
                        Abbrechen
                      </Button>
                      <Button
                        type="submit"
                        disabled={
                          busy || !online || reprintReason.trim().length < 3
                        }
                      >
                        Nachdruck auslösen
                      </Button>
                    </form>
                  )}
                  {shipmentPieces && (
                    <ul className="pack-piece-list" aria-label="Versandstatus je Packstück">
                      {pack.draft.pieces.map((piece, index) => {
                        const link = shipmentPieces.find(({ pieceId }) => pieceId === piece.id);
                        const shipment = shipments.find(({ shipmentId }) => shipmentId === link?.shipmentId);
                        const cancelled = !!link?.cancellationState && link.cancellationState !== "active";
                        return (
                          <li key={piece.id}>
                            <div className="pack-piece-position">
                              <strong>Packstück {packPieceNumber(piece, index)}</strong>
                              <span>
                                {cancelled ? "Sendung gesperrt. Bitte im ERP klären."
                                  : shipment?.labelFileId ? "Etikett im ERP gespeichert · Sichtabgleich offen"
                                  : shipment ? "Sendung erstellt · Versandetikett fehlt"
                                  : "Sendung noch offen"}
                              </span>
                              <details>
                                <summary>Inhalt von Packstück {packPieceNumber(piece, index)}</summary>
                                <ul>
                                  {piece.positions.map((position) => {
                                    const key = `${position.lineId}:${position.itemId}`;
                                    const article = positionMap.get(key);
                                    return (
                                      <li key={key}>
                                        {article?.itemTitle ?? "Position"} · {quantityText(quantityUnits(position.quantity))}
                                      </li>
                                    );
                                  })}
                                </ul>
                              </details>
                            </div>
                            {!link?.shipmentId && (
                              <Button
                                variant="outline"
                                disabled={busy || !online}
                                onClick={() => void run(async () => {
                                  await native("prepareShipment", z.object({ shipmentId: id }), {
                                    id: pack.id, pieceId: piece.id, packagingReviewed: false,
                                  });
                                  await refreshShipment(pack.id);
                                })}
                              >
                                Packstück {packPieceNumber(piece, index)} vorbereiten
                              </Button>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {!shipmentPieces && pack.draft.pieces.map((piece, index) => (
                    <Button
                      key={piece.id}
                      disabled={busy || !online}
                      onClick={() =>
                        void run(async () => {
                          await native(
                            "prepareShipment",
                            z.object({ shipmentId: id }),
                            {
                              id: pack.id,
                              pieceId: piece.id,
                              packagingReviewed: !station?.multiParcel && !!piece.packagingId,
                            },
                          );
                          await refreshShipment(pack.id);
                        })
                      }
                    >
                      {!station?.multiParcel && piece.packagingId
                        ? `Verpackung von Packstück ${packPieceNumber(piece, index)} bestätigen und Versand vorbereiten`
                        : `Geprüftes Packstück ${packPieceNumber(piece, index)} für Versand vorbereiten`}
                    </Button>
                  ))}
                  <Button
                    variant="ghost"
                    disabled={busy || !online}
                    onClick={() =>
                      void run(async () => {
                        await refreshShipment(pack.id);
                      })
                    }
                  >
                    Sendungen und PDF-Status aktualisieren
                  </Button>
                  {!shipmentPieces && shipments.map((shipment) => (
                    <div key={shipment.shipmentId}>
                      <p>Sendung {shipment.status}</p>
                      {!shipment.labelFileId && (
                        <p>Versand-PDF in der Sendung im ERP hinterlegen.</p>
                      )}
                      {printDocument(
                        "label",
                        shipment.shipmentId,
                        shipment.labelFileId !== null,
                      )}
                      {!shipment.dispatchedAt && (
                        <>
                          <label>
                            Sendungsnummer{" "}
                            <input
                              value={tracking[shipment.shipmentId] ?? ""}
                              onChange={(event) => {
                                const value = event.target.value;
                                setTracking((current) => ({
                                  ...current,
                                  [shipment.shipmentId]: value,
                                }));
                              }}
                            />
                          </label>
                          <Button
                            disabled={busy || !online || !shipment.labelFileId}
                            onClick={() =>
                              void run(async () => {
                                await native(
                                  "handover",
                                  z.object({ shipmentId: id }),
                                  {
                                    id: pack.id,
                                    input: {
                                      shipmentId: shipment.shipmentId,
                                      requestId: shipment.shipmentId,
                                      confirmed: true,
                                      labelFileId: shipment.labelFileId,
                                      ...(tracking[shipment.shipmentId]
                                        ? {
                                            trackingNumber:
                                              tracking[shipment.shipmentId],
                                          }
                                        : {}),
                                    },
                                  },
                                );
                                await refreshShipment(pack.id);
                              })
                            }
                          >
                            Übergabe bestätigen
                          </Button>
                        </>
                      )}
                    </div>
                  ))}
                </>
              )}
            </section>
          </div>
        </section>
      )}
    </main>
  );
}
