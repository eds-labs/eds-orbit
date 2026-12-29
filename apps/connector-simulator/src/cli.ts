import { readFileSync } from "node:fs";
import { deepStrictEqual } from "node:assert";
import { Connector, type Channel } from "./connector.ts";
import { ApiError, asObject, feeds, type Feed, type Json, type Role } from "./protocol.ts";
import { Store, type Command } from "./state.ts";

type Manifest = {
  endpoint: string;
  state: string;
  channels: Record<string, Channel>;
};
const help = "Usage: simulate MANIFEST CHANNEL identify|sync|reconcile|dump|assert|enqueue|drain|read [arguments]";
const load = (path: string) => JSON.parse(readFileSync(path, "utf8")) as Json;

async function execute() {
  const [config, name, action, arg, extra] = process.argv.slice(2);
  if (!config || !name || !action) throw new Error(help);
  const manifest = load(config) as unknown as Manifest;
  const channel = manifest.channels[name];
  if (!channel || !Object.hasOwn(manifest.channels, name)) throw new Error("Unknown synthetic channel");
  const store = new Store(manifest.state);
  try {
    const connector = new Connector(store, manifest.endpoint, channel);
    switch (action) {
      case "identify":
        await connector.confirmIdentity();
        return { channel: channel.externalChannelId };
      case "enqueue":
        if (!arg) throw new Error("Expected a command file");
        connector.enqueue(load(arg) as unknown as Command);
        return { queued: true };
      case "drain": return await connector.drain();
      case "read":
        if (!arg || !extra) throw new Error("Expected a credential role and a v1 path");
        return await connector.read(arg as Role, extra);
      default: {
        const feed = arg as Feed;
        if (!feeds.includes(feed)) throw new Error("Expected a known v1 stream");
        switch (action) {
          case "dump": return connector.dump(feed);
          case "sync": return await connector.sync(feed, { rebuild: extra === "--rebuild" });
          case "reconcile": return await connector.reconcile(feed);
          case "assert": {
            if (!extra) throw new Error("Expected the file containing the external state oracle");
            const oracle = asObject(load(extra));
            deepStrictEqual(Object.fromEntries(connector.dump(feed).map(({ resource, value }) => [resource, value])), oracle);
            return { matched: true, resources: Object.keys(oracle).length };
          }
          default: throw new Error(help);
        }
      }
    }
  } finally {
    store.close();
  }
}

try {
  console.log(JSON.stringify(await execute(), null, 2));
} catch (error) {
  // Avoid printing response bodies, headers, SQLite records or configured credential values.
  console.error(error instanceof ApiError ? error.message : "Simulator command failed. Check the manifest, request, or expected state.");
  process.exitCode = 1;
}
