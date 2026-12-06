"use client";

import Link from "next/link";
import { createContext, useContext, type ComponentProps } from "react";

export const ErpViewOpen = createContext<
  ((href: string, reopen: boolean) => void) | null
>(null);

/** Reopening a canonical view also discards extra list filters held in memory. */
export function ErpViewLink({
  href,
  ...props
}: Omit<ComponentProps<typeof Link>, "href" | "onNavigate"> & {
  href: string;
}) {
  const open = useContext(ErpViewOpen);
  return (
    <Link
      {...props}
      href={href}
      data-record-navigation="reset"
      onNavigate={(event) => {
        if (!open) return;
        const reopen =
          href === window.location.pathname + window.location.search;
        if (reopen) event.preventDefault();
        open(href, reopen);
      }}
    />
  );
}
