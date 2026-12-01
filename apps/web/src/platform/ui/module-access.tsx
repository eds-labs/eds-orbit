"use client";
import { useWorkspace } from "@/components/workspace-context";
import { useShell } from "@/platform/shell/shell-context";
import { useResource } from "@/lib/api";
export type ModuleMember = {
  userId: string;
  name: string;
  role: "owner" | "editor" | "viewer";
};
export const modulePath = (projectId: string, moduleId: string, suffix = "") =>
  `/projects/${encodeURIComponent(projectId)}/${moduleId}${suffix}`;
export function useModuleAccess(id: string) {
  const state = useShell().modules.find((m) => m.id === id);
  const owner = state?.enabled === true && state.access === "owner";
  return {
    owner,
    write:
      state?.enabled === true &&
      ["owner", "editor"].includes(state.access ?? ""),
    remove: owner,
  };
}
export function useModuleMembers(id: string) {
  const { project } = useWorkspace();
  const resource = useResource<{ items: ModuleMember[] }>(
    modulePath(project.id, id, "/members"),
  );
  return { ...resource, members: resource.data?.items ?? [] };
}
