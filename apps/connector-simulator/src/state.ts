import { randomUUID } from "node:crypto";
import { closeSync, existsSync, openSync, chmodSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { Json, Mutation, Role } from "./protocol.ts";

export type FeedPosition = {
  cursor: string | null;
  pendingCheckpoint: boolean;
  snapshot: { key: string; id: string | null; baseCursor: string | null; nextPage: string | null } | null;
  authorized: boolean;
  revision: number | null;
};

type Entry = { resource: string; value: Json };
type Event = { resource: string; value: Json | undefined; revision: number };
export type Command = { id: string; role: Role; method: Mutation; path: string; body: Json };
type StoredCommand = Command & { idempotencyKey: string };

export class Store {
  private db: DatabaseSync;

  constructor(filename: string) {
    if (!existsSync(filename)) closeSync(openSync(filename, "wx", 0o600));
    chmodSync(filename, 0o600);
    this.db = new DatabaseSync(filename);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS feed (
        namespace TEXT PRIMARY KEY, position TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS local_item (
        namespace TEXT NOT NULL, staged INTEGER NOT NULL,
        resource TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (namespace, staged, resource)
      );
      CREATE TABLE IF NOT EXISTS command (
        sequence INTEGER PRIMARY KEY,
        channel TEXT NOT NULL, id TEXT NOT NULL, fingerprint TEXT NOT NULL,
        request TEXT NOT NULL, response TEXT,
        UNIQUE (channel, id)
      );
    `);
  }

  close() {
    this.db.close();
  }

  position(namespace: string): FeedPosition {
    const saved = this.db.prepare("SELECT position FROM feed WHERE namespace=?").get(namespace);
    if (saved) return JSON.parse(String(saved.position)) as FeedPosition;
    return { cursor: null, pendingCheckpoint: false, snapshot: null, authorized: false, revision: null };
  }

  private writePosition(namespace: string, position: FeedPosition) {
    this.db.prepare("INSERT INTO feed VALUES (?,?) ON CONFLICT(namespace) DO UPDATE SET position=excluded.position")
      .run(namespace, JSON.stringify(position));
  }

  private atomic<T>(action: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = action();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private update(namespace: string, previous: FeedPosition, next: FeedPosition, action?: () => void) {
    this.atomic(() => {
      if (JSON.stringify(this.position(namespace)) !== JSON.stringify(previous)) {
        throw new Error("The feed changed in another simulator process. Resume using its saved position.");
      }
      action?.();
      this.writePosition(namespace, next);
    });
  }

  beginSnapshot(namespace: string, previous: FeedPosition, revoke = false) {
    const snapshot = { key: randomUUID(), id: null, baseCursor: null, nextPage: null };
    this.update(namespace, previous, { ...previous, snapshot, authorized: revoke ? false : previous.authorized }, () => {
      this.db.prepare("DELETE FROM local_item WHERE namespace=? AND staged=1").run(namespace);
    });
    return snapshot;
  }

  acceptSnapshot(namespace: string, previous: FeedPosition, id: string, baseCursor: string) {
    if (!previous.snapshot) throw new Error("Snapshot has no local request");
    this.update(namespace, previous, { ...previous, snapshot: { ...previous.snapshot, id, baseCursor } });
  }

  private put(namespace: string, staged: number, entry: Entry) {
    this.db.prepare(`INSERT INTO local_item VALUES (?,?,?,?)
      ON CONFLICT(namespace,staged,resource) DO UPDATE SET value=excluded.value`)
      .run(namespace, staged, entry.resource, JSON.stringify(entry.value));
  }

  saveSnapshotPage(namespace: string, previous: FeedPosition, entries: Entry[], nextPage: string | null) {
    const snapshot = previous.snapshot;
    if (!snapshot?.id || !snapshot.baseCursor) throw new Error("Missing snapshot identity");
    const next = nextPage
      ? { ...previous, snapshot: { ...snapshot, nextPage } }
      : { cursor: snapshot.baseCursor, pendingCheckpoint: true, snapshot: null, authorized: true, revision: null };
    this.update(namespace, previous, next, () => {
      for (const entry of entries) this.put(namespace, 1, entry);
      if (nextPage === null) {
        this.db.prepare("DELETE FROM local_item WHERE namespace=? AND staged=0").run(namespace);
        this.db.prepare("UPDATE local_item SET staged=0 WHERE namespace=? AND staged=1").run(namespace);
      }
    });
  }

  saveDelta(namespace: string, previous: FeedPosition, events: Event[], cursor: string) {
    const revision = events.at(-1)?.revision ?? previous.revision;
    this.update(namespace, previous, { ...previous, cursor, revision, pendingCheckpoint: cursor !== previous.cursor }, () => {
      for (const { resource, value } of events) {
        if (value === undefined) this.db.prepare("DELETE FROM local_item WHERE namespace=? AND staged=0 AND resource=?").run(namespace, resource);
        else this.put(namespace, 0, { resource, value });
      }
    });
  }

  confirmCheckpoint(namespace: string, previous: FeedPosition) {
    this.update(namespace, previous, { ...previous, pendingCheckpoint: false });
  }

  revoke(namespace: string, previous: FeedPosition) {
    this.update(namespace, previous, { ...previous, authorized: false, snapshot: null });
  }

  items(namespace: string): Entry[] {
    if (!this.position(namespace).authorized) return [];
    return this.db.prepare("SELECT resource,value FROM local_item WHERE namespace=? AND staged=0 ORDER BY resource")
      .all(namespace).map(row => ({ resource: String(row.resource), value: JSON.parse(String(row.value)) as Json }));
  }

  enqueue(channel: string, event: Command) {
    this.atomic(() => {
      const fingerprint = JSON.stringify(event);
      const old = this.db.prepare("SELECT fingerprint FROM command WHERE channel=? AND id=?").get(channel, event.id);
      if (old) {
        if (old.fingerprint !== fingerprint) throw new Error("The command ID already belongs to a different request");
        return;
      }
      const request: StoredCommand = { ...event, idempotencyKey: randomUUID() };
      this.db.prepare("INSERT INTO command (channel,id,fingerprint,request) VALUES (?,?,?,?)")
        .run(channel, event.id, fingerprint, JSON.stringify(request));
    });
  }

  nextCommand(channel: string): StoredCommand | undefined {
    const row = this.db.prepare("SELECT request FROM command WHERE channel=? AND response IS NULL ORDER BY sequence LIMIT 1").get(channel);
    return row && JSON.parse(String(row.request)) as StoredCommand;
  }

  completeCommand(channel: string, id: string, response: Json) {
    this.db.prepare("UPDATE command SET response=? WHERE channel=? AND id=? AND response IS NULL").run(JSON.stringify(response), channel, id);
  }

  commandResults(channel: string) {
    return this.db.prepare("SELECT id,response FROM command WHERE channel=? ORDER BY sequence")
      .all(channel).map(row => ({ id: String(row.id), response: row.response === null ? null : JSON.parse(String(row.response)) as Json }));
  }
}
