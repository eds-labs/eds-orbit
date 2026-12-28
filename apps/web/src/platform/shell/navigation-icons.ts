import {
  Activity,
  ContactRound,
  ShoppingCart,
  ShoppingBasket,
  Store,
  Package,
  Truck,
  FileCheck,
  Wrench,
  ClipboardCheck,
  MessagesSquare,
  BookOpen,
  BrainCircuit,
  Building2,
  Cable,
  ChartNoAxesCombined,
  Database,
  Inbox,
  Kanban,
  LayoutGrid,
  PanelsTopLeft,
  LifeBuoy,
  Link2,
  ListChecks,
  Megaphone,
  Newspaper,
  Plug,
  Settings,
  Share2,
  ShieldCheck,
  Sparkles,
  Target,
  UserRound,
  Users,
  UsersRound,
  Wallet,
  type LucideIcon,
} from "lucide-react";

const moduleIcons: Readonly<Record<string, LucideIcon>> = {
  marketing: Megaphone,
  cms: Newspaper,
  social: Share2,
  ads: Target,
  seo: ChartNoAxesCombined,
  analytics: ChartNoAxesCombined,
  work: Kanban,
  support: LifeBuoy,
  webmail: Inbox,
  knowledge: BookOpen,
  issues: ListChecks,
  finance: Wallet,
  crm: ContactRound,
  sales: ShoppingCart,
  inventory: Package,
  purchasing: ShoppingBasket,
  commerce: Store,
  logistics: Truck,
  contracts: FileCheck,
  hr: Users,
  assets: Wrench,
  quality: ClipboardCheck,
  collaboration: MessagesSquare,
  "customer-portal": UserRound,
};

/** Business areas are a presentation layer, independent of module licensing. */
const businessIcons: Readonly<Record<string, LucideIcon>> = {
  marketing: Megaphone,
  communication: MessagesSquare,
  "support-service": LifeBuoy,
  "erp-inventory": Package,
  "finance-contracts": Wallet,
  "project-management": Kanban,
  people: Users,
  "operations-quality": ClipboardCheck,
  "knowledge-documents": BookOpen,
  "ai-automation": BrainCircuit,
  system: Settings,
};

export function businessGroupIcon(
  id: string,
  fallback: LucideIcon = LayoutGrid,
): LucideIcon {
  return businessIcons[id] ?? moduleIcons[id] ?? fallback;
}

const settingsIcons: Readonly<Record<string, LucideIcon>> = {
  overview: Activity,
  users: Users,
  organizations: Building2,
  integrations: Plug,
  ai: BrainCircuit,
  mcp: Cable,
  security: ShieldCheck,
  members: Users,
  policies: ShieldCheck,
  profile: UserRound,
  modules: LayoutGrid,
  data: Database,
  connections: Link2,
  assistant: Sparkles,
  studio: PanelsTopLeft,
};

export function workspaceGroupIcon(
  id: string,
  fallback: LucideIcon,
): LucideIcon {
  return id === "project" ? Settings : (moduleIcons[id] ?? fallback);
}

export function settingsGroupIcon(id: string): LucideIcon {
  return moduleIcons[id] ?? settingsIcons[id] ?? Settings;
}

/** Shared workspaces use the same icon regardless of the available default view. */
export const businessWorkspaceIcons = {
  "customers-suppliers": UsersRound,
};
