import { useWorkspace } from "@/components/workspace-context";
import { useShell } from "@/platform/shell/shell-context";

export function useInventoryAccess() {
  const { canEdit } = useWorkspace();
  const module = useShell().modules.find(({ id }) => id === "inventory");
  const access = module?.access;
  return {
    write:
      module?.enabled !== false &&
      (access ? access === "owner" || access === "editor" : canEdit),
  };
}
