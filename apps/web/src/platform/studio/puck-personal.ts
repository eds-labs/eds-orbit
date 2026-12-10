import type { Config, Fields } from "@puckeditor/core";
import {
  type StudioLayout,
  walkStudioNodes,
} from "../../../../../packages/studio/src/layout.ts";
import type { StudioDetail, StudioPersonalDetail } from "./api";
import { puckChildrenSlot, puckKind, puckType } from "./puck-layout-data";

type Selection = Pick<StudioPersonalDetail, "policy" | "baseNodeIds">;

export type PersonalPuckOptions = {
  policy: Selection["policy"];
  shared: ReadonlySet<string>;
  locked: ReadonlySet<string>;
  anchored: ReadonlySet<string>;
  optionalFieldTypes: ReadonlySet<string>;
};

export function personalPuckOptions(
  detail: StudioDetail,
  layout: StudioLayout,
  { policy, baseNodeIds }: Selection,
): PersonalPuckOptions {
  const locked = new Set(policy.lockedNodeIds);
  const anchored = new Set<string>();
  for (const { node, ancestors } of walkStudioNodes(layout.nodes)) {
    if (ancestors.some(({ id }) => locked.has(id))) locked.add(node.id);
    if (locked.has(node.id)) ancestors.forEach(({ id }) => anchored.add(id));
  }
  const required = new Set(
    Object.values(detail.definition?.conditionallyRequiredFields ?? {}).flat(),
  );
  const optionalFieldTypes = new Set(
    detail.fields
      .filter(
        (field) =>
          field.status === "active" &&
          !field.requiredIn.length &&
          !required.has(field.id),
      )
      .map((field) => puckType("field", field.id)),
  );
  return {
    policy,
    shared: new Set(baseNodeIds),
    locked,
    anchored,
    optionalFieldTypes,
  };
}

function customRegion(type: string) {
  const kind = puckKind(type);
  return kind === "group" || kind === "tab" || kind === "tabContent";
}

export function personalPuckCanInsert(
  options: PersonalPuckOptions,
  type: string,
) {
  return (
    (options.policy.optionalVisibility &&
      options.optionalFieldTypes.has(type)) ||
    (options.policy.customGroups && customRegion(type))
  );
}

export function personalPuckOperations(
  options: PersonalPuckOptions,
  type: string,
  id: string,
) {
  const { policy, shared, locked, anchored } = options;
  const fixed = locked.has(id) || anchored.has(id);
  const kind = puckKind(type);
  const field = kind === "field";
  const privateRegion =
    !shared.has(id) && policy.customGroups && customRegion(type);
  const width = field && !fixed && policy.fieldOrder;
  return {
    width,
    editRegion: privateRegion && !fixed,
    drag:
      !fixed && (width || (kind === "tab" && policy.tabOrder) || privateRegion),
    allowMoveAcross: width || (!fixed && privateRegion),
    delete:
      !fixed &&
      ((field &&
        policy.optionalVisibility &&
        options.optionalFieldTypes.has(type)) ||
        privateRegion),
  };
}

/** Keep the registered Puck model, with personal edit affordances only. */
export function applyPersonalPuckControls(
  config: Config,
  options: PersonalPuckOptions,
): Config {
  for (const [type, registration] of Object.entries(config.components)) {
    const fields = registration.fields ?? {};
    registration.permissions = {
      insert: personalPuckCanInsert(options, type),
      duplicate: false,
    };
    registration.resolveFields = ({ props }) => {
      const edit = personalPuckOperations(options, type, props.id);
      const keys = [puckChildrenSlot];
      if (edit.width || edit.editRegion) keys.push("span");
      if (edit.editRegion)
        keys.push("title", "description", "appearance", "icon");
      return Object.fromEntries(
        keys.filter((key) => fields[key]).map((key) => [key, fields[key]]),
      ) as Fields;
    };
    registration.resolvePermissions = ({ props }) => {
      const edit = personalPuckOperations(options, type, props.id);
      return {
        drag: edit.drag,
        delete: edit.delete,
        duplicate: false,
        edit: edit.width || edit.editRegion,
      };
    };
  }
  return config;
}
