import { describe, expect, it } from "vitest";
import type { WebmailMailbox } from "./api";
import { inboxMailboxProjection } from "./inbox-home";

function mailbox(id: string): WebmailMailbox {
  return {
    id,
    address: id + "@example.invalid",
    displayName: null,
    sensitive: false,
    capabilities: {
      read: true,
      send: false,
      organize: false,
      convert: false,
      manage: false,
    },
    status: "ok",
    sync: "ok",
    lastError: null,
  };
}

describe("Webmail dashboard access", () => {
  const mailboxList = [mailbox("first"), mailbox("second")];
  const count = { total: 14, complete: true, counts: { first: 12, second: 2 } };
  const withdrawn = new Set(["first"]);

  it("omits a denied mailbox and suppresses stale totals even if the fetched list still includes it", () => {
    const { readable, visibleUnread } = inboxMailboxProjection(
      mailboxList,
      count,
      withdrawn,
      false,
    );
    expect(readable.map(({ address }) => address)).toEqual([
      "second@example.invalid",
    ]);
    expect(visibleUnread).toBeUndefined();
  });

  it("permits recovery after a fresh explicit access check without restoring withheld counts before inbox verification", () => {
    expect(inboxMailboxProjection(mailboxList, count, withdrawn, true)).toEqual(
      {
        readable: mailboxList,
        visibleUnread: undefined,
      },
    );
    expect(
      inboxMailboxProjection(mailboxList, count, new Set(), true).visibleUnread,
    ).toEqual(count);
  });

  it("accepts a fresh aggregate for the remaining authorized mailbox", () => {
    const fresh = { total: 2, complete: true, counts: { second: 2 } };
    expect(
      inboxMailboxProjection(mailboxList, fresh, withdrawn, false)
        .visibleUnread,
    ).toEqual(fresh);
    expect(
      inboxMailboxProjection(
        mailboxList,
        { total: 0, counts: {}, complete: true },
        withdrawn,
        false,
      ).visibleUnread,
    ).toBeUndefined();
  });
});
