import type {
  MatomoSegment,
  SavedMatomoRow,
} from "../../../../../packages/module-contracts/src/analytics-provider-comparison.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { ImportedRow } from "../../../../../packages/analytics-store/src/import-contract.ts";
export type HistorySourceBinding = { connectionId: string; siteId: string };
export type HistorySourceDescription = {
  binding: HistorySourceBinding;
  label: string;
  version: number;
  timezones: string[];
  goals: Array<{ externalGoalId: string; label: string }>;
  warnings: string[];
};
export type HistorySourceRequest = {
  startDate: string;
  endDate: string;
  timezone: string;
  afterId?: string | null;
  limit: number;
  reports?: Array<"daily" | "page" | "source" | "campaign" | "conversion">;
};
export type HistorySourcePage = {
  records: Array<{ id: string; row: ImportedRow }>;
  afterId: string | null;
  hasMore: boolean;
  totalRows: number;
  missingDays: string[];
};
export type SavedHistorySourceRequest = {
  startDate: string;
  endDate: string;
  timezone: string;
  segment: MatomoSegment;
  reportMethod?: string;
  limit: number;
  offset: number;
};
export type SavedHistorySourcePage = {
  rows: SavedMatomoRow[];
  totalRows: number;
  dataThrough: string | null;
  lastCheckedAt: string | null;
  storedCoverageConfirmed?: boolean;
  missingDays: string[];
};
export type AnalyticsHistorySource = {
  savedPage?(
    tx: DbTx,
    scope: Scope,
    binding: HistorySourceBinding,
    request: SavedHistorySourceRequest,
  ): Promise<SavedHistorySourcePage>;

  list(tx: DbTx, scope: Scope): Promise<HistorySourceDescription[]>;
  describe(
    tx: DbTx,
    scope: Scope,
    binding: HistorySourceBinding,
  ): Promise<HistorySourceDescription>;
  page(
    tx: DbTx,
    scope: Scope,
    binding: HistorySourceBinding,
    request: HistorySourceRequest,
  ): Promise<HistorySourcePage>;
};
