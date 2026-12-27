"use client";

import {
  closestCenter,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  sortableKeyboardCoordinates,
  SortableContext,
  useSortable,
} from "@dnd-kit/sortable";
import {
  ArrowDown,
  ArrowUp,
  GitBranch,
  GripVertical,
  Plus,
  Trash2,
} from "lucide-react";
import { useId, useRef, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  FieldLabel,
  IconButton,
  Select,
} from "@/components/ui/primitives";
import {
  erpWorkflowAction,
  erpWorkflowDiagnostics,
  erpWorkflowGuidedBranchDepth,
  erpWorkflowGuidedNodeLimit,
  type ErpWorkflowAction,
} from "../../../../../../packages/schemas/src/erp-workflow";
import {
  conditionText,
  editPath,
  guidedPaths,
  insertNode,
  moveNode,
  newAction,
  newBranch,
  pathKey,
  type GuidedConfig,
  type GuidedNode,
  type Path,
  type Placement,
  type WorkflowCatalog,
} from "./designer-model";
import {
  ActionHint,
  BranchSettings,
  DiagnosticMessage,
  ManualHandoff,
  StartMarker,
} from "./designer-fields";
import styles from "./designer.module.css";
import {
  availableWorkflowAction,
  OutputStepFields,
  type RuleChoice,
} from "./output-fields";
import { ParcelSettings } from "./parcel-settings";
import { workflowAction, type Localize } from "./text";

type Diagnostic = ReturnType<typeof erpWorkflowDiagnostics>[number];
type Source =
  | { kind: "node"; node: GuidedNode; from: Placement }
  | { kind: "palette"; action: ErpWorkflowAction };
type Destination =
  | { kind: "insert"; to: Placement; node?: undefined }
  | { kind: "node"; to: Placement; node: GuidedNode }
  | { kind: "remove" };

function branchDepth(node: GuidedNode): number {
  return node.kind === "branch"
    ? 1 + Math.max(0, ...[...node.yes, ...node.no].map(branchDepth))
    : 0;
}

function countNodes(nodes: GuidedNode[]): number {
  return nodes.reduce(
    (count, node) =>
      count +
      1 +
      (node.kind === "branch" ? countNodes(node.yes) + countNodes(node.no) : 0),
    0,
  );
}

function canMove(node: GuidedNode, to: Path) {
  return (
    to.length + branchDepth(node) <= erpWorkflowGuidedBranchDepth &&
    !to.some(({ nodeId }) => nodeId === node.id)
  );
}

function nodeName(node: GuidedNode, L: Localize, catalog?: WorkflowCatalog) {
  return node.kind === "action"
    ? workflowAction(node.step.action, L)
    : conditionText(node.condition, L, catalog);
}

const editorCollision: CollisionDetection = (args) => {
  const source = args.active.data.current as Source | undefined;
  if (!source) return [];
  const droppableContainers = args.droppableContainers.filter(({ data }) => {
    const target = data.current as Destination | undefined;
    if (!target) return false;
    if (target.kind === "remove") return source.kind === "node";
    return source.kind === "palette" || canMove(source.node, target.to.path);
  });
  const options = { ...args, droppableContainers };
  return args.pointerCoordinates
    ? pointerWithin(options)
    : closestCenter(options);
};

export function WorkflowDesigner({
  config,
  onChange,
  catalog,
  outputEnabled = false,
  rules = [],
  L,
}: {
  config: GuidedConfig;
  onChange: (config: GuidedConfig) => void;
  catalog?: WorkflowCatalog;
  outputEnabled?: boolean;
  rules?: RuleChoice[];
  L: Localize;
}) {
  const editorId = useId();
  const root = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<Source>();
  const [announcement, setAnnouncement] = useState("");
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  const actions = erpWorkflowAction.options.filter((action) =>
    availableWorkflowAction(action, outputEnabled),
  );
  const diagnostics = erpWorkflowDiagnostics(config);
  const paths = guidedPaths(config.nodes, L);
  const atLimit = countNodes(config.nodes) >= erpWorkflowGuidedNodeLimit;

  function changeNodes(nodes: GuidedNode[]) {
    if (nodes !== config.nodes) onChange({ ...config, nodes });
  }

  function focus(id: string) {
    requestAnimationFrame(() => {
      const target = document.getElementById(id);
      if (target instanceof HTMLElement && root.current?.contains(target))
        target.focus();
    });
  }

  function add(node: GuidedNode, to: Placement) {
    if (atLimit || !canMove(node, to.path)) return;
    changeNodes(insertNode(config.nodes, node, to));
    setAnnouncement(L("Schritt hinzugefügt", "Step added"));
    focus(`${editorId}-${node.id}-handle`);
  }

  function move(node: GuidedNode, from: Placement, to: Placement) {
    if (!canMove(node, to.path)) return;
    const next = moveNode(config.nodes, node, from, to);
    if (next === config.nodes) return;
    changeNodes(next);
    setAnnouncement(L("Schritt verschoben", "Step moved"));
    focus(`${editorId}-${node.id}-handle`);
  }

  function remove(node: GuidedNode, from: Placement) {
    changeNodes(
      editPath(config.nodes, from.path, (items) =>
        items.filter((item) => item.id !== node.id),
      ),
    );
    setAnnouncement(L("Schritt entfernt", "Step removed"));
    focus(`${editorId}-${pathKey(from.path)}-add`);
  }

  function dragEnd(event: DragEndEvent) {
    const source = event.active.data.current as Source | undefined;
    const target = event.over?.data.current as Destination | undefined;
    setActive(undefined);
    if (!source || !target) return;
    if (source.kind === "palette") {
      if (target.kind !== "remove") add(newAction(source.action), target.to);
      return;
    }
    if (target.kind === "remove") {
      remove(source.node, source.from);
      return;
    }
    if (target.node?.id === source.node.id) return;
    const sameSequence = pathKey(source.from.path) === pathKey(target.to.path);
    const after =
      target.node && sameSequence && source.from.index < target.to.index;
    move(source.node, source.from, {
      ...target.to,
      index: target.to.index + (after ? 1 : 0),
    });
  }

  const render = {
    actions,
    outputEnabled,
    rules,
    editorId,
    paths,
    diagnostics,
    atLimit,
    catalog,
    L,
    add,
    move,
    remove,
    replace: (node: GuidedNode, path: Path) =>
      changeNodes(
        editPath(config.nodes, path, (items) =>
          items.map((item) => (item.id === node.id ? node : item)),
        ),
      ),
  };

  return (
    <div
      ref={root}
      className="work-stack min-w-0"
      data-testid="workflow-designer"
    >
      <p className="text-ods-body">
        {L(
          "Der Workflow legt den Ja- oder Nein-Pfad einmal beim Start fest. Schritte unter einer Verzweigung gelten wieder für beide Pfade.",
          "The workflow selects the Yes or No path once at start. Steps after a branch apply to both paths.",
        )}
      </p>
      <DndContext
        id={editorId}
        sensors={sensors}
        collisionDetection={editorCollision}
        onDragStart={({ active: item }) =>
          setActive(item.data.current as Source)
        }
        onDragCancel={() => setActive(undefined)}
        onDragEnd={dragEnd}
        accessibility={{
          screenReaderInstructions: {
            draggable: L(
              "Mit Leertaste aufnehmen, mit Pfeiltasten verschieben und mit Leertaste ablegen. Escape bricht ab. Für alle Ziele gibt es auch die Schaltflächen und Auswahlfelder.",
              "Press Space to pick up, use the arrows to move, press Space to drop, or Escape to cancel. All targets are also available through buttons and selects.",
            ),
          },
          announcements: {
            onDragStart: () => L("Schritt aufgenommen", "Item picked up"),
            onDragOver: ({ over }) =>
              over
                ? L("Über einem Ablageziel", "Over a drop target")
                : undefined,
            onDragEnd: ({ over }) =>
              over
                ? L("Schritt abgelegt", "Item dropped")
                : L("Verschieben abgebrochen", "Move cancelled"),
            onDragCancel: () => L("Verschieben abgebrochen", "Move cancelled"),
          },
        }}
      >
        <details>
          <summary className="cursor-pointer text-ods-label">
            {L("Aktionspalette zum Ziehen", "Drag actions from the palette")}
          </summary>
          <div className="mt-ods-8 flex flex-wrap gap-ods-8">
            {actions.map((action) => (
              <PaletteAction
                key={action}
                action={action}
                disabled={atLimit}
                L={L}
              />
            ))}
          </div>
        </details>
        <StartMarker config={config} L={L} />
        <Sequence nodes={config.nodes} path={[]} render={render} />
        {config.handoff && (
          <div className={styles.marker}>
            <ManualHandoff handoff={config.handoff} L={L} />
          </div>
        )}
        {active?.kind === "node" && (
          <DropZone id="remove" destination={{ kind: "remove" }}>
            {L("Zum Entfernen hier ablegen", "Drop here to remove")}
          </DropZone>
        )}
        <DragOverlay dropAnimation={null}>
          {active && (
            <div className={styles.marker}>
              {active.kind === "node"
                ? nodeName(active.node, L, catalog)
                : workflowAction(active.action, L)}
            </div>
          )}
        </DragOverlay>
      </DndContext>
      <span className="sr-only" role="status">
        {announcement}
      </span>
      {diagnostics
        .filter(({ nodeId }) => !nodeId)
        .map((diagnostic) => (
          <DiagnosticMessage
            key={diagnostic.code}
            diagnostic={diagnostic}
            L={L}
          />
        ))}
      {atLimit && (
        <Alert kind="warning">
          {L(
            `Dieser Entwurf hat die Höchstzahl von ${erpWorkflowGuidedNodeLimit} Schritten erreicht.`,
            `This draft has reached the limit of ${erpWorkflowGuidedNodeLimit} steps.`,
          )}
        </Alert>
      )}
      <FieldLabel className="grid gap-ods-4">
        {L("Manuelle Übergabe am Ende", "Manual handoff at the end")}
        <Select
          value={config.handoff ?? ""}
          onChange={(event) => {
            const value = event.currentTarget.value;
            onChange({
              ...config,
              handoff:
                value === "pickup" || value === "digital" ? value : undefined,
            });
          }}
        >
          <option value="">{L("Keine Übergabe", "No handoff")}</option>
          <option value="pickup">{L("Selbstabholung", "Pickup")}</option>
          <option value="digital">
            {L("Digitaler Artikel", "Digital item")}
          </option>
        </Select>
      </FieldLabel>
    </div>
  );
}

type Render = {
  actions: ErpWorkflowAction[];
  outputEnabled: boolean;
  rules: RuleChoice[];
  editorId: string;
  paths: ReturnType<typeof guidedPaths>;
  diagnostics: Diagnostic[];
  atLimit: boolean;
  catalog?: WorkflowCatalog;
  L: Localize;
  add: (node: GuidedNode, to: Placement) => void;
  move: (node: GuidedNode, from: Placement, to: Placement) => void;
  remove: (node: GuidedNode, from: Placement) => void;
  replace: (node: GuidedNode, path: Path) => void;
};

function Sequence({
  nodes,
  path,
  render,
}: {
  nodes: GuidedNode[];
  path: Path;
  render: Render;
}) {
  const { add, editorId, atLimit, L, actions } = render;
  const id = pathKey(path);
  const end = { path, index: nodes.length };
  return (
    <div className={styles.sequence}>
      <SortableContext items={nodes.map(({ id }) => id)} id={id}>
        {nodes.length > 0 && (
          <ol className={styles.sequence}>
            {nodes.map((node, index) => (
              <NodeEditor
                key={node.id}
                node={node}
                location={{ path, index }}
                length={nodes.length}
                render={render}
              />
            ))}
          </ol>
        )}
      </SortableContext>
      <DropZone id={`end:${id}`} destination={{ kind: "insert", to: end }}>
        {L("Aktion hier ablegen", "Drop an action here")}
      </DropZone>
      <div className="flex min-w-0 flex-wrap items-end gap-ods-8">
        <FieldLabel className="grid min-w-0 gap-ods-4">
          {L("Aktion hinzufügen", "Add action")}
          <Select
            id={`${editorId}-${id}-add`}
            className="max-w-full"
            value=""
            disabled={atLimit}
            onChange={(event) => {
              const action = erpWorkflowAction.safeParse(
                event.currentTarget.value,
              );
              if (action.success) add(newAction(action.data), end);
            }}
          >
            <option value="">{L("Aktion auswählen", "Select action")}</option>
            {actions.map((action) => (
              <option key={action} value={action}>
                {workflowAction(action, L)}
              </option>
            ))}
          </Select>
        </FieldLabel>
        {path.length < erpWorkflowGuidedBranchDepth && (
          <Button
            type="button"
            variant="secondary"
            disabled={atLimit}
            onClick={() => add(newBranch(), end)}
          >
            <GitBranch aria-hidden="true" />
            {L("Bedingung hinzufügen", "Add condition")}
          </Button>
        )}
      </div>
    </div>
  );
}

function NodeEditor({
  node,
  location,
  length,
  render,
}: {
  node: GuidedNode;
  location: Placement;
  length: number;
  render: Render;
}) {
  const { catalog, L, editorId, move, remove, replace, paths, diagnostics } =
    render;
  const name = nodeName(node, L, catalog);
  const { setNodeRef, setActivatorNodeRef, listeners, attributes, isOver } =
    useSortable({
      id: node.id,
      data: { kind: "node", node, from: location, to: location },
    });
  const path = location.path;
  const destinations = paths.filter(
    ({ path: to }) => pathKey(path) !== pathKey(to) && canMove(node, to),
  );
  const issues = diagnostics.filter(({ nodeId }) => nodeId === node.id);
  const branch = node.kind === "branch";
  const issueId = `${editorId}-${node.id}-issues`;

  return (
    <li className="work-stack min-w-0" data-testid={`workflow-node-${node.id}`}>
      <div
        ref={setNodeRef}
        className={`${styles.node} work-stack`}
        data-over={isOver || undefined}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-ods-8">
          <IconButton
            {...attributes}
            {...listeners}
            id={`${editorId}-${node.id}-handle`}
            ref={setActivatorNodeRef}
            variant="ghost"
            className={styles.handle}
            aria-label={L(`Verschieben: ${name}`, `Drag: ${name}`)}
          >
            <GripVertical aria-hidden="true" />
          </IconButton>
          <strong className="min-w-0 flex-1 wrap-anywhere">{name}</strong>
          <div className="flex flex-wrap gap-ods-4">
            <IconButton
              variant="ghost"
              aria-label={L(`${name} nach oben`, `Move ${name} up`)}
              disabled={location.index === 0}
              onClick={() =>
                move(node, location, { path, index: location.index - 1 })
              }
            >
              <ArrowUp aria-hidden="true" />
            </IconButton>
            <IconButton
              variant="ghost"
              aria-label={L(`${name} nach unten`, `Move ${name} down`)}
              disabled={location.index === length - 1}
              onClick={() =>
                move(node, location, { path, index: location.index + 2 })
              }
            >
              <ArrowDown aria-hidden="true" />
            </IconButton>
            <IconButton
              variant="ghost"
              aria-label={L(`${name} entfernen`, `Remove ${name}`)}
              onClick={() => remove(node, location)}
            >
              <Trash2 aria-hidden="true" />
            </IconButton>
          </div>
        </div>
        {destinations.length > 0 && (
          <FieldLabel className="grid min-w-0 gap-ods-4 text-ods-label">
            {L("Verschieben nach", "Move to")}
            <Select
              className="max-w-full"
              value=""
              onChange={(event) => {
                const destination = destinations.find(
                  ({ path }) => pathKey(path) === event.currentTarget.value,
                );
                if (destination)
                  move(node, location, {
                    path: destination.path,
                    index: destination.length,
                  });
              }}
            >
              <option value="">
                {L("Ziel auswählen", "Select a destination")}
              </option>
              {destinations.map(({ path, label }) => (
                <option key={pathKey(path)} value={pathKey(path)}>
                  {label}
                </option>
              ))}
            </Select>
          </FieldLabel>
        )}
        {branch && (
          <BranchSettings
            node={node}
            catalog={catalog}
            L={L}
            issueId={issues.length > 0 ? issueId : undefined}
            onChange={(value) => replace(value, path)}
          />
        )}
        {!branch && node.step.action === "prepare_shipment" && (
          <ParcelSettings
            parcel={node.step.parcel}
            L={L}
            onChange={(parcel) =>
              replace({ ...node, step: { ...node.step, parcel } }, path)
            }
          />
        )}
        {!branch && render.outputEnabled && (
          <OutputStepFields
            step={node.step}
            rules={render.rules}
            L={L}
            onChange={(step) => replace({ ...node, step }, path)}
          />
        )}
        {!branch && (
          <ActionHint
            action={node.step.action}
            managedPrint={!!node.step.print}
            L={L}
          />
        )}
        {issues.length > 0 && (
          <ul id={issueId} className="grid gap-ods-4">
            {issues.map((issue, index) => (
              <li key={`${issue.code}-${issue.predecessor ?? ""}-${index}`}>
                <DiagnosticMessage diagnostic={issue} L={L} />
              </li>
            ))}
          </ul>
        )}
      </div>
      {branch && (
        <>
          <div className={styles.laneGroup}>
            {(["yes", "no"] as const).map((branch) => {
              const label = branch === "yes" ? L("Ja", "Yes") : L("Nein", "No");
              return (
                <section
                  key={branch}
                  className={`${styles.lane} work-stack`}
                  aria-label={`${label} · ${name}`}
                >
                  <p className="text-ods-label">
                    <Badge tone="blue">{label}</Badge>
                  </p>
                  <Sequence
                    nodes={node[branch]}
                    path={[...path, { nodeId: node.id, branch }]}
                    render={render}
                  />
                </section>
              );
            })}
          </div>
          <p className={`${styles.connector} text-ods-label`}>
            <ArrowDown aria-hidden="true" />
            {L("Gemeinsame Fortsetzung", "Shared continuation")}
          </p>
        </>
      )}
    </li>
  );
}

function PaletteAction({
  action,
  disabled,
  L,
}: {
  action: ErpWorkflowAction;
  disabled: boolean;
  L: Localize;
}) {
  const { attributes, listeners, setNodeRef } = useDraggable({
    id: `palette:${action}`,
    disabled,
    data: { kind: "palette", action },
  });
  return (
    <Button
      {...attributes}
      {...listeners}
      ref={setNodeRef}
      data-testid={`workflow-palette-action-${action}`}
      type="button"
      variant="secondary"
      className={styles.handle}
      disabled={disabled}
    >
      <Plus aria-hidden="true" />
      {workflowAction(action, L)}
    </Button>
  );
}

function DropZone({
  id,
  destination,
  children,
}: {
  id: string;
  destination: Destination;
  children: string;
}) {
  const { setNodeRef, isOver } = useDroppable({ id, data: destination });
  return (
    <div
      ref={setNodeRef}
      data-testid={`workflow-drop-${id}`}
      className={`${styles.dropZone} text-ods-label`}
      data-over={isOver || undefined}
    >
      {children}
    </div>
  );
}
