import { z } from "zod";

export const commerceWorkspaceLists = [
  "stock-rules", "stock-allocations", "reservations", "stock-conflicts", "sync-errors", "clarifications", "open-follow-up",
] as const;
export type CommerceWorkspaceList = (typeof commerceWorkspaceLists)[number];

export const commerceWorkspaceSorts = ["date", "channelName", "reference", "status"] as const;
export const commerceWorkspaceQuery = z.strictObject({
  channelId: z.uuid().optional(),
  articleId: z.uuid().optional(),
  q: z.string().trim().max(120).optional(),
  status: z.string().max(100).optional(),
  source: z.enum(["import", "lifecycle"]).optional(),
  sort: z.enum(commerceWorkspaceSorts).default("date"),
  direction: z.enum(["asc", "desc"]).default("desc"),
  cursor: z.string().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type CommerceWorkspaceQuery = z.output<typeof commerceWorkspaceQuery>;

export type CommerceWorkspaceRow = {
  id: string;
  channelId: string;
  channelName: string;
  reference: string;
  status: string;
  date: string | null;
  articleId: string | null;
  listingId: string | null;
  receiptId: string | null;
  source: "import" | "lifecycle" | null;
  kind: string | null;
  reason: string | null;
  quantity: number | null;
  revision: number | null;
  nextRetryAt: string | null;
};
