import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it } from "vitest";

it("spikes a single-use native loopback callback with synthetic issuer data", async () => {
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const fakeCode = "synthetic-authorization-code";
  let consumed = false;

  const listener = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (request.method !== "GET" || url.pathname !== "/desktop/callback") {
      response.writeHead(404).end();
      return;
    }
    if (
      consumed ||
      url.searchParams.get("state") !== state ||
      url.searchParams.get("code") !== fakeCode
    ) {
      response.writeHead(400).end();
      return;
    }
    consumed = true;
    response.writeHead(204, { "Cache-Control": "no-store" }).end();
  });

  listener.listen(0, "127.0.0.1");
  try {
    await once(listener, "listening");
    const address = listener.address() as AddressInfo;
    expect(address.address).toBe("127.0.0.1");
    expect(address.port).toBeGreaterThan(0);
    const callback = new URL(
      `http://127.0.0.1:${address.port}/desktop/callback`,
    );
    const authorization = new URL("https://synthetic-issuer.invalid/authorize");
    authorization.search = new URLSearchParams({
      response_type: "code",
      client_id: "orbit-packtisch-fixture",
      redirect_uri: callback.href,
      resource: "https://synthetic-issuer.invalid/api/desktop/v1",
      code_challenge_method: "S256",
      code_challenge: challenge,
      state,
    }).toString();

    expect(authorization.searchParams.get("code_challenge")).not.toBe(verifier);
    callback.search = new URLSearchParams({
      code: fakeCode,
      state: "wrong-state",
    }).toString();
    expect((await fetch(callback)).status).toBe(400);
    callback.searchParams.set("state", state);
    expect((await fetch(callback)).status).toBe(204);
    expect((await fetch(callback)).status).toBe(400);
  } finally {
    listener.close();
    listener.closeAllConnections();
  }
});
