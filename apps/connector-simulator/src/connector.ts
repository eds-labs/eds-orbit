import { createHash, randomUUID } from "node:crypto";
import { ApiError, OrbitClient, asArray, asObject, asString, feedProtocol, feedResource, type Feed, type ObjectValue, type Role } from "./protocol.ts";
import { Store, type Command, type FeedPosition } from "./state.ts";

export type Channel = {
  project: string;
  installationId: string;
  channelId: string;
  externalChannelId: string;
  type: "b2b" | "b2c" | "marketplace";
  keys: Partial<Record<Role, string>>;
};

export class Connector {
  readonly path: string;
  readonly namespace: string;
  private readonly origin: string;

  constructor(private readonly store: Store, private readonly endpoint: string, private readonly channel: Channel, private readonly request = fetch) {
    for (const id of [channel.installationId, channel.channelId]) {
      if (!/^[\da-f-]{36}$/i.test(id)) throw new Error("Expected an Orbit UUID");
    }
    this.origin = new URL(endpoint).origin;
    this.path = "/api/v1/commerce/channels/" + channel.channelId;
    this.namespace = createHash("sha256").update(JSON.stringify([this.origin, channel.project, channel.installationId, channel.channelId])).digest("hex");
  }

  private scope(feed: Feed) {
    return this.namespace + ":" + feed;
  }

  private client(role: Role) {
    const name = this.channel.keys[role];
    if (!name || !/^[A-Z_][A-Z0-9_]*$/.test(name)) throw new Error("Missing environment variable name for " + role);
    return new OrbitClient(this.endpoint, process.env[name] ?? "", this.request);
  }

  async confirmIdentity() {
    const client = this.client("publication");
    const installation = asObject(await client.send("/api/v1/commerce/installation"));
    const channel = asObject(await client.send(this.path));
    if (installation.id !== this.channel.installationId || installation.status !== "active"
        || channel.id !== this.channel.channelId || channel.externalChannelId !== this.channel.externalChannelId
        || channel.status !== "active") throw new Error("Orbit returned an unexpected installation or channel identity");
  }

  enqueue(command: Command) {
    if (!command.id || !["POST", "PUT", "PATCH", "DELETE"].includes(command.method)) throw new Error("Invalid command");
    this.pathForCommand(command);
    this.store.enqueue(this.namespace, command);
  }

  private pathForCommand(command: Command) {
    if (command.path.startsWith("/installation/") && command.role === "publication") {
      return "/api/v1/commerce" + command.path;
    }
    if (!command.path.startsWith("/") || command.path.startsWith("//")) throw new Error("Expected a channel-relative v1 path");
    const expected = new URL(this.path + command.path, this.origin);
    if (!expected.pathname.startsWith(this.path + "/")) throw new Error("Command path escapes its channel");
    return this.path + command.path;
  }

  async drain() {
    for (let command = this.store.nextCommand(this.namespace); command; command = this.store.nextCommand(this.namespace)) {
      const result = await this.client(command.role).send(this.pathForCommand(command), command);
      this.store.completeCommand(this.namespace, command.id, result);
    }
    return this.store.commandResults(this.namespace);
  }

  read(role: Role, relativePath: string) {
    const path = this.pathForCommand({ id: "read", role, method: "POST", path: relativePath, body: null });
    return this.client(role).send(path);
  }

  dump(feed: Feed) {
    return this.store.items(this.scope(feed));
  }

  private async checkpoint(namespace: string, feed: Feed, client: OrbitClient, path: string, position: FeedPosition) {
    if (!position.pendingCheckpoint || !position.cursor) return;
    const checkpointRef = "checkpoint:" + position.cursor;
    const body = { ...this.streamBody(feed), appliedCursor: position.cursor, checkpointRef };
    await client.send(path + "/checkpoints", { method: "POST", body, idempotencyKey: checkpointRef });
    this.store.confirmCheckpoint(namespace, position);
  }

  private streamBody(feed: Feed): ObjectValue {
    return feedProtocol(feed).pageCursor === "after" ? {} : { stream: feed };
  }

  async sync(feed: Feed, options: { rebuild?: boolean; pageBudget?: number } = {}) {
    const protocol = feedProtocol(feed);
    const namespace = this.scope(feed);
    const client = this.client(protocol.role);
    const path = this.path + "/" + protocol.route;
    if (options.rebuild && !this.store.position(namespace).snapshot) this.store.beginSnapshot(namespace, this.store.position(namespace));
    let pages = 0;
    let recovered = false;
    while (pages < (options.pageBudget ?? Infinity)) {
      let position = this.store.position(namespace);
      try {
        if (!position.snapshot && (!position.cursor || !position.authorized)) {
          this.store.beginSnapshot(namespace, position, !position.authorized);
          position = this.store.position(namespace);
        }
        if (position.snapshot) {
          if (!position.snapshot.id) {
            const payload = {
              ...this.streamBody(feed),
              ...(protocol.full && { schemaRevision: 1 }),
            };
            const created = asObject(await client.send(path + "/snapshots", {
              method: "POST", body: payload, idempotencyKey: position.snapshot.key,
            }));
            if (created.state !== "applied" || created.schemaRevision !== 1) throw new Error("Unexpected v1 snapshot state");
            this.store.acceptSnapshot(namespace, position, asString(created.id), asString(created.baseCursor));
            continue;
          }
          const query = new URLSearchParams({ limit: String(protocol.pageSize) });
          if (position.snapshot.nextPage) query.set(protocol.pageCursor, position.snapshot.nextPage);
          const data = asObject(await client.send(path + "/snapshots/" + encodeURIComponent(position.snapshot.id) + protocol.pages + "?" + query));
          const entries = asArray(data.items).map(raw => {
            const value = asObject(raw);
            return { resource: feedResource(feed, value), value };
          });
          const next = data.nextCursor === null ? null : asString(data.nextCursor);
          if (next !== null && next === position.snapshot.nextPage) throw new Error("Snapshot cursor did not move");
          this.store.saveSnapshotPage(namespace, position, entries, next);
          pages++;
          continue;
        }
        await this.checkpoint(namespace, feed, client, path, position);
        position = this.store.position(namespace);
        const query = new URLSearchParams({ cursor: position.cursor!, limit: String(protocol.pageSize) });
        if (protocol.deltaStream) query.set("stream", feed);
        const data = asObject(await client.send(path + "/changes?" + query));
        const cursor = asString(data.highWatermark);
        const next = data.nextCursor === null ? null : asString(data.nextCursor);
        if ((next !== null && next !== cursor) || (next !== null && cursor === position.cursor)) {
          throw new Error("Inconsistent delta cursor");
        }
        let revision = position.revision ?? 0;
        const events = asArray(data.items).map(raw => {
          const item = asObject(raw);
          asString(item.eventId);
          const { operation } = item;
          if (!["upsert", "tombstone"].includes(String(operation)) || typeof item.revision !== "number"
              || !Number.isSafeInteger(item.revision) || item.revision <= revision) throw new Error("Out-of-order or invalid v1 delta");
          revision = item.revision;
          const resource = feedResource(feed, item);
          const value = operation === "upsert" ? asObject(item.payload) : undefined;
          if (value && feedResource(feed, value) !== resource) throw new Error("Delta identity does not match its payload");
          return { resource, value, revision };
        });
        if (events.length && cursor === position.cursor) throw new Error("Delta events did not advance the cursor");
        this.store.saveDelta(namespace, position, events, cursor);
        await this.checkpoint(namespace, feed, client, path, this.store.position(namespace));
        pages++;
        if (next === null) return { complete: true, pages };
      } catch (error) {
        if (error instanceof ApiError && error.status === 410 && !recovered) {
          recovered = true;
          this.store.beginSnapshot(namespace, this.store.position(namespace), true);
          continue;
        }
        if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
          this.store.revoke(namespace, this.store.position(namespace));
        }
        throw error;
      }
    }
    return { complete: false, pages };
  }

  async reconcile(feed: Feed) {
    const protocol = feedProtocol(feed);
    if (!protocol.reconcile) return this.sync(feed, { rebuild: true });
    const appliedCursor = this.store.position(this.scope(feed)).cursor;
    const reconciliationRef = randomUUID();
    const response = asObject(await this.client(protocol.role).send(this.path + "/" + protocol.route + "/reconciliations", {
      method: "POST", idempotencyKey: reconciliationRef,
      body: { ...this.streamBody(feed), reconciliationRef, ...(appliedCursor && { appliedCursor }) },
    }));
    const result = asObject(response.result);
    if (typeof result.needsSnapshot !== "boolean" || typeof result.behind !== "boolean") {
      throw new Error("Invalid v1 reconciliation response");
    }
    if (result.needsSnapshot || result.behind) return this.sync(feed, { rebuild: result.needsSnapshot });
    return { complete: true, pages: 0 };
  }
}
