"use client";

import {
  createContext,
  useContext,
  type ComponentProps,
  type ReactNode,
} from "react";
import { z } from "zod";
import { Button } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n";
import { AppLink } from "./app-link";

export type PartnerSalesHistoryReturnContext = {
  surface: "customer";
  id: string;
  mode: "quick" | "detail";
};

const customerHistoryId = "salesHistoryCustomer";
const customerHistoryMode = "salesHistoryMode";
export const salesHistoryResume = "salesHistory";

export function appendCustomerSalesContext(
  params: URLSearchParams,
  context: PartnerSalesHistoryReturnContext,
) {
  params.set(customerHistoryId, context.id);
  params.set(customerHistoryMode, context.mode);
}

export function readCustomerSalesContext(
  params: Pick<URLSearchParams, "get">,
): PartnerSalesHistoryReturnContext | undefined {
  const id = z
    .uuid()
    .toLowerCase()
    .safeParse(params.get(customerHistoryId)).data;
  const mode = params.get(customerHistoryMode);
  if (!id || (mode !== "quick" && mode !== "detail")) return undefined;
  return { surface: "customer", id, mode };
}

export function customerSalesHistoryReturnHref(
  customerPath: string,
  context: PartnerSalesHistoryReturnContext,
) {
  const { id, mode } = context;
  const query = new URLSearchParams({
    [mode === "detail" ? "customer" : "quickCustomer"]: id,
    [mode === "detail" ? "studioSection" : "studioTab"]: "documents",
    [salesHistoryResume]: "1",
  });
  return `${customerPath}?${query}`;
}

const CustomerSalesNavigation = createContext<{
  context: PartnerSalesHistoryReturnContext;
  beforeOpen?: () => void;
} | null>(null);

export function CustomerSalesDocumentNavigation({
  context,
  beforeOpen,
  children,
}: {
  context?: PartnerSalesHistoryReturnContext;
  beforeOpen?: () => void;
  children: ReactNode;
}) {
  return (
    <CustomerSalesNavigation.Provider
      value={context ? { context, beforeOpen } : null}
    >
      {children}
    </CustomerSalesNavigation.Provider>
  );
}

// Native Sales record links use the same validated customer return cue across
// related documents. Their record identity and existing navigation parameters remain intact.
export function CustomerSalesDocumentLink({
  href,
  ...props
}: Omit<ComponentProps<typeof AppLink>, "href" | "onNavigate"> & {
  href: string;
}) {
  const navigation = useContext(CustomerSalesNavigation);
  if (!navigation) return <AppLink {...props} href={href} />;

  const [record, hash] = href.split("#", 2);
  const [path, query] = record.split("?", 2);
  const params = new URLSearchParams(query);
  appendCustomerSalesContext(params, navigation.context);
  return (
    <AppLink
      {...props}
      href={`${path}?${params}${hash === undefined ? "" : `#${hash}`}`}
      onNavigate={navigation.beforeOpen}
    />
  );
}

export function BackToCustomerSales({
  href,
  locale,
}: {
  href?: string;
  locale: Locale;
}) {
  if (!href) return null;
  return (
    <Button asChild size="sm" variant="outline">
      <AppLink href={href}>
        {locale === "de"
          ? "Zurück zur Kundenübersicht"
          : "Back to customer sales"}
      </AppLink>
    </Button>
  );
}
