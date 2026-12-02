import { useWorkspace } from "@/components/workspace-context";
import { useShell } from "@/platform/shell/shell-context";

export function useInventoryAccess() {
  const { canEdit, isOwner } = useWorkspace();
  const module = useShell().modules.find(({ id }) => id === "inventory");
  const access = module?.access;
  return {
    settings: module?.enabled !== false && (access ? access === "owner" : isOwner),
    write:
      module?.enabled !== false &&
      (access ? access === "owner" || access === "editor" : canEdit),
  };
}
