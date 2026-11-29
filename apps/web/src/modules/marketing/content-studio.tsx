"use client";
import { Fragment, useState } from "react";
import { ArrowRight, ChevronDown, ChevronRight } from "lucide-react";
import { value, when, type Entity } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { fieldLabel } from "@/lib/field-text";
import { statusLabel } from "@/lib/status-text";
import { Badge, Button, Status } from "@/components/ui/primitives";
import { baseContentId } from "./approval-lists";
import { ChannelLabel, channelInfo, type ChannelEntry } from "./channel-names";
import { PlatformMark } from "@/platform/ui/platform-mark";
import { marketingText } from "./labels";

// Content Studio rows (WP3, 2026-11-10): one row per post with its channel
// versions inside (R76 copies carry `sharedFrom.contentId`), channel names
// instead of stored ids, and replaced versions behind a toggle.

/** A revision superseded it or the owner retried its run (draft-state.ts). */
export const replacedContent = (row: Entity) =>
  Boolean(row.data.supersededBy || row.data.retiredWithRunId);

export type ContentGroup = {
  baseId: string;
  /** The row the group is named after: the original when listed, else the first. */
  lead: Entity;
  /** Every listed version of the post, the original first. */
  variants: Entity[];
};

/** Groups content by its original, leaving replaced versions out unless asked. */
export function contentGroups(
  items: Entity[],
  options: { showReplaced?: boolean } = {},
): { groups: ContentGroup[]; replaced: number } {
  const replaced = items.filter(replacedContent).length;
  const shown = options.showReplaced
    ? items
    : items.filter((row) => !replacedContent(row));
  const byBase = new Map<string, Entity[]>();
  for (const row of shown) {
    const key = baseContentId(row);
    byBase.set(key, [...(byBase.get(key) ?? []), row]);
  }
  const groups = [...byBase.entries()].map(([baseId, rows]) => {
    const variants = [...rows].sort(
      (a, b) => Number(a.id !== baseId) - Number(b.id !== baseId),
    );
    return { baseId, lead: variants[0]!, variants };
  });
  return { groups, replaced };
}

/**
 * Each distinct status of a group's versions once, with how many versions
 * share it, in the order the versions list them ("Reviewed · 2", not two
 * equal badges).
 */
export function statusCounts(variants: readonly Entity[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const row of variants) {
    const status = String(row.data.status ?? "unknown");
    counts.set(status, (counts.get(status) ?? 0) + 1);
  }
  return [...counts.entries()];
}

/** The table of grouped content; a group with several channels expands. */
export function ContentGroupRows({
  groups,
  channels,
  locale,
  timezone,
  onSelect,
}: {
  groups: ContentGroup[];
  channels: ReadonlyMap<string, ChannelEntry>;
  locale: Locale;
  timezone: string;
  onSelect: (row: Entity) => void;
}) {
  const words = marketingText(locale).content;
  const [open, setOpen] = useState<string[]>([]);
  const typeLabel = (row: Entity) => {
    const type = String(row.data.type ?? "");
    return marketingText(locale).contentTypes[type] ?? (type || "—");
  };
  const title = (row: Entity) => value(row, "title", value(row, "body"));
  const latest = (rows: Entity[]) =>
    rows.reduce((a, b) => (String(b.updatedAt) > String(a.updatedAt) ? b : a))
      .updatedAt;
  const channel = (row: Entity) => (
    <ChannelLabel info={channelInfo(row.data.channel, channels, locale)} />
  );
  return (
    <div className="table-wrap">
      <table className="table-plain-head stacked-table" role="table">
        <caption className="sr-only">{words.caption}</caption>
        <thead role="rowgroup">
          <tr role="row">
            <th scope="col" role="columnheader">
              {fieldLabel(locale, "title")}
            </th>
            <th scope="col" role="columnheader">
              {words.format}
            </th>
            <th scope="col" role="columnheader">
              {words.channels}
            </th>
            <th scope="col" role="columnheader">
              {fieldLabel(locale, "status")}
            </th>
            <th scope="col" role="columnheader">
              {fieldLabel(locale, "updatedAt")}
            </th>
            <th
              className="stacked-table-action"
              scope="col"
              role="columnheader"
            >
              <span className="sr-only">{words.openColumn}</span>
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {groups.map((group) => {
            const many = group.variants.length > 1;
            const expanded = open.includes(group.baseId);
            const name = title(group.lead);
            return (
              <Fragment key={group.baseId}>
                <tr role="row">
                  <td role="cell">
                    <button
                      className="row-button"
                      onClick={() => onSelect(group.lead)}
                    >
                      {name}
                    </button>
                    {replacedContent(group.lead) && (
                      <>
                        {" "}
                        <Badge tone="neutral">{words.replaced}</Badge>
                      </>
                    )}
                  </td>
                  <td role="cell">{typeLabel(group.lead)}</td>
                  <td role="cell">
                    {many ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="content-group-toggle"
                        aria-expanded={expanded}
                        onClick={() =>
                          setOpen((ids) =>
                            expanded
                              ? ids.filter((id) => id !== group.baseId)
                              : [...ids, group.baseId],
                          )
                        }
                      >
                        {expanded ? <ChevronDown /> : <ChevronRight />}
                        {group.variants.map((row) => (
                          <PlatformMark
                            key={row.id}
                            platform={
                              channelInfo(row.data.channel, channels, locale)
                                .platform
                            }
                          />
                        ))}
                        {words.variants(group.variants.length)}
                        <span className="sr-only">: {words.expand(name)}</span>
                      </Button>
                    ) : (
                      channel(group.lead)
                    )}
                  </td>
                  <td className="stacked-table-status" role="cell">
                    {many ? (
                      <span className="approval-item-meta">
                        {statusCounts(group.variants).map(([status, count]) => (
                          <Status
                            key={status}
                            value={status}
                            label={
                              count > 1
                                ? `${statusLabel(locale, status)} · ${count}`
                                : undefined
                            }
                          />
                        ))}
                      </span>
                    ) : (
                      <Status value={group.lead.data.status} />
                    )}
                  </td>
                  <td className="stacked-table-date" role="cell">
                    {when(latest(group.variants), locale, timezone)}
                  </td>
                  <td className="stacked-table-action" role="cell">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={words.open(name)}
                      onClick={() => onSelect(group.lead)}
                    >
                      <ArrowRight />
                    </Button>
                  </td>
                </tr>
                {many &&
                  expanded &&
                  group.variants.map((row) => (
                    <tr key={row.id} className="content-variant-row" role="row">
                      <td role="cell">
                        <button
                          className="row-button"
                          onClick={() => onSelect(row)}
                        >
                          {channel(row)}
                        </button>
                        {replacedContent(row) && (
                          <>
                            {" "}
                            <Badge tone="neutral">{words.replaced}</Badge>
                          </>
                        )}
                      </td>
                      <td role="cell">{typeLabel(row)}</td>
                      <td className="content-variant-channel" role="cell">
                        {channel(row)}
                      </td>
                      <td className="stacked-table-status" role="cell">
                        <Status value={row.data.status} />
                      </td>
                      <td className="stacked-table-date" role="cell">
                        {when(row.updatedAt, locale, timezone)}
                      </td>
                      <td className="stacked-table-action" role="cell">
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={words.open(
                            `${name} · ${channelInfo(row.data.channel, channels, locale).label}`,
                          )}
                          onClick={() => onSelect(row)}
                        >
                          <ArrowRight />
                        </Button>
                      </td>
                    </tr>
                  ))}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
