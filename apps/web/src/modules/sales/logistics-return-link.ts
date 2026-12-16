"use client";

import { accessReaches, moduleUsable } from "@/platform/shell/routes";
import { useShell } from "@/platform/shell/shell-context";

export function useLogisticsReturnsHref() {
  const { modules, hrefOf } = useShell();
  const logistics = modules.find(({ id }) => id === "logistics");
  if (
    !logistics ||
    !moduleUsable(logistics) ||
    !accessReaches(logistics.access, "editor")
  )
    return null;
  return hrefOf("logistics");
}

export function logisticsReturnHref(base: string, id: string) {
  return `${base}?${new URLSearchParams({ view: "returns", return: id })}`;
}
