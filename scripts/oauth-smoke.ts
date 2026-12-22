// Smoke test for Foundry's OAuth server and MCP endpoint.
//
// Offline (default) — the pure bits of src/server/oauth.ts. Touches no database:
//   npx tsx scripts/oauth-smoke.ts
//
// Live (§426) — the whole handshake a connector directory's reviewer (or Claude, or ChatGPT)
// goes through, against a running Foundry:
//   npx tsx scripts/oauth-smoke.ts --live http://localhost:3000
//   npx tsx scripts/oauth-smoke.ts --live https://foundry.gitwork.co.uk
//
//   1. discovery: /.well-known/oauth-protected-resource and /.well-known/oauth-authorization-server
//   2. /api/mcp without a token answers 401 and points at the resource metadata
//   3. dynamic client registration (RFC 7591), with a loopback redirect on this machine
//   4. authorize with PKCE (S256): the script prints a URL; open it, sign in to Foundry and
//      press Allow. The browser comes back to the script on 127.0.0.1, which reads the code.
//   5. token exchange, then MCP initialize, notifications/initialized, tools/list (every tool
//      has its annotations) and ping
//   6. refresh-token rotation, then revocation: the revoked token must stop working
//
// Options: --port <n> (default 8976), --open (try to open the browser for you).
// Against production it makes a real connection for the person who signs in; step 6 revokes it
// again, and it calls no tool beyond tools/list and ping, so it changes no data. The connection
// shows in Settings → Claude (MCP) as "Foundry smoke test" until revoked.
//
// Exits 0 on success, 1 on any assertion failure.

import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { verifyPkce, parseScope, formatScope, _testing } from "../src/server/oauth";

let failures = 0;

function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    console.log(`  ✓ ${name}`);
  } else {
    failures++;
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function offline() {
console.log("PKCE S256");
{
  const verifier = randomBytes(48).toString("base64url"); // valid: 64 chars in unreserved set
  const challenge = createHash("sha256").update(verifier, "ascii").digest("base64url");
  check("valid verifier passes", verifyPkce(verifier, challenge, "S256"));
  check("wrong verifier rejected", !verifyPkce("a".repeat(50), challenge, "S256"));
  check("plain method rejected", !verifyPkce(verifier, challenge, "plain"));
  check("short verifier rejected", !verifyPkce("a".repeat(10), challenge, "S256"));
  check("long verifier rejected", !verifyPkce("a".repeat(200), challenge, "S256"));
  check(
    "verifier with bad chars rejected",
    !verifyPkce("invalid+chars/here" + "a".repeat(40), challenge, "S256"),
  );
}

console.log("Scope parsing");
{
  check("empty defaults to mcp", JSON.stringify(parseScope("")) === '["mcp"]');
  check("null defaults to mcp", JSON.stringify(parseScope(null)) === '["mcp"]');
  check("'mcp' parsed", JSON.stringify(parseScope("mcp")) === '["mcp"]');
  check(
    "unknown scope dropped, falls back",
    JSON.stringify(parseScope("nope")) === '["mcp"]',
  );
  check("dedup", JSON.stringify(parseScope("mcp mcp")) === '["mcp"]');
  check(
    "formatScope roundtrip",
    formatScope(parseScope("mcp")) === "mcp",
  );
}

console.log("Token generation + hashing");
{
  const tok = _testing.randomToken("foundry_at_");
  check("prefix preserved", tok.startsWith("foundry_at_"));
  check("base64url-safe body", /^foundry_at_[A-Za-z0-9_-]+$/.test(tok));
  const hashA = _testing.sha256Hex(tok);
  const hashB = _testing.sha256Hex(tok);
  check("hash is deterministic", hashA === hashB);
  check("hash is 64 hex chars", /^[0-9a-f]{64}$/.test(hashA));
  const otherHash = _testing.sha256Hex(_testing.randomToken("foundry_at_"));
  check("different tokens hash differently", hashA !== otherHash);
}

}

// ── live handshake ─────────────────────────────────────────────────────────

function argValue(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function json(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { _raw: text.slice(0, 300) };
  }
}

/** Waits for the browser to come back to http://127.0.0.1:<port>/callback with ?code&state. */
function waitForCallback(port: number, timeoutMs: number): Promise<URLSearchParams> {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
      if (url.pathname !== "/callback") {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Foundry smoke test: you can close this tab and go back to the terminal.");
      clearTimeout(timer);
      server.close();
      resolve(url.searchParams);
    });
    const timer = setTimeout(() => {
      server.close();
      reject(new Error(`No callback within ${Math.round(timeoutMs / 1000)}s.`));
    }, timeoutMs);
    server.listen(port, "127.0.0.1");
  });
}

async function live(baseArg: string) {
  const base = baseArg.replace(/\/+$/, "");
  const port = Number(argValue("port") ?? 8976);
  const redirectUri = `http://127.0.0.1:${port}/callback`;
  const mcpUrl = `${base}/api/mcp`;

  console.log(`Discovery (${base})`);
  const prm = await json(await fetch(`${base}/.well-known/oauth-protected-resource`));
  check("protected-resource names /api/mcp", prm.resource === mcpUrl, JSON.stringify(prm.resource));
  const as = await json(await fetch(`${base}/.well-known/oauth-authorization-server`));
  for (const k of ["authorization_endpoint", "token_endpoint", "registration_endpoint", "revocation_endpoint"]) {
    check(`metadata has ${k}`, typeof as[k] === "string");
  }
  check("PKCE S256 advertised", Array.isArray(as.code_challenge_methods_supported) && (as.code_challenge_methods_supported as string[]).includes("S256"));

  console.log("Unauthenticated MCP");
  const anon = await fetch(mcpUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  check("401 without a token", anon.status === 401, String(anon.status));
  check("WWW-Authenticate points at resource metadata", /resource_metadata=/.test(anon.headers.get("www-authenticate") ?? ""));

  console.log("Dynamic client registration");
  const reg = await json(
    await fetch(String(as.registration_endpoint), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "Foundry smoke test",
        redirect_uris: [redirectUri],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      }),
    }),
  );
  const clientId = String(reg.client_id ?? "");
  check("client_id issued", clientId.length > 0, JSON.stringify(reg));
  if (!clientId) return;

  console.log("Authorize (PKCE S256)");
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier, "ascii").digest("base64url");
  const state = randomBytes(16).toString("hex");
  const authorizeUrl = new URL(String(as.authorization_endpoint));
  authorizeUrl.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: "mcp",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();
  console.log(`\n  Open this in a browser, sign in to Foundry and press Allow:\n\n  ${authorizeUrl}\n`);
  if (process.argv.includes("--open")) {
    const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
    spawn(opener, [authorizeUrl.toString()], { stdio: "ignore", detached: true }).on("error", () => {});
  }
  const params = await waitForCallback(port, 5 * 60_000);
  check("state comes back unchanged", params.get("state") === state);
  const code = params.get("code") ?? "";
  check("authorization code issued", code.length > 0, params.get("error") ?? "");
  if (!code) return;

  console.log("Token exchange");
  const tokenRes = await fetch(String(as.token_endpoint), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: clientId, code_verifier: verifier }),
  });
  const tokens = await json(tokenRes);
  const access = String(tokens.access_token ?? "");
  const refresh = String(tokens.refresh_token ?? "");
  check("access token issued", access.startsWith("foundry_at_"), JSON.stringify(tokens).slice(0, 200));
  check("refresh token issued", refresh.startsWith("foundry_rt_"));
  check("token_type is Bearer", String(tokens.token_type).toLowerCase() === "bearer");
  const replay = await fetch(String(as.token_endpoint), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: clientId, code_verifier: verifier }),
  });
  check("the code can't be used twice", replay.status >= 400, String(replay.status));
  if (!access) return;

  const rpc = (token: string, body: unknown) =>
    fetch(mcpUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });

  console.log("MCP handshake");
  const init = await json(
    await rpc(access, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "foundry-smoke", version: "1" } },
    }),
  );
  const initResult = (init.result ?? {}) as Record<string, unknown>;
  check("initialize answers a protocol version", typeof initResult.protocolVersion === "string", JSON.stringify(init).slice(0, 200));
  check("server advertises tools", Boolean((initResult.capabilities as Record<string, unknown> | undefined)?.tools));
  const initialized = await rpc(access, { jsonrpc: "2.0", method: "notifications/initialized" });
  check("notifications/initialized answers 202", initialized.status === 202, String(initialized.status));
  const list = await json(await rpc(access, { jsonrpc: "2.0", id: 2, method: "tools/list" }));
  const tools = (((list.result ?? {}) as Record<string, unknown>).tools ?? []) as Array<Record<string, unknown>>;
  check("tools/list returns tools", tools.length > 0, JSON.stringify(list).slice(0, 200));
  const missing = tools.filter((t) => {
    const a = t.annotations as Record<string, unknown> | undefined;
    return !a || typeof a.title !== "string" || ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"].some((k) => typeof a[k] !== "boolean");
  });
  check(`every one of ${tools.length} tools has annotations`, missing.length === 0, missing.map((t) => t.name).join(", "));
  const ping = await json(await rpc(access, { jsonrpc: "2.0", id: 3, method: "ping" }));
  check("ping", "result" in ping, JSON.stringify(ping));

  console.log("Refresh and revoke");
  const rotated = await json(
    await fetch(String(as.token_endpoint), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refresh, client_id: clientId }),
    }),
  );
  const access2 = String(rotated.access_token ?? "");
  const refresh2 = String(rotated.refresh_token ?? "");
  check("refresh issues a new access token", access2.startsWith("foundry_at_") && access2 !== access);
  check("the new access token works", (await rpc(access2, { jsonrpc: "2.0", id: 4, method: "ping" })).status === 200);
  await fetch(String(as.revocation_endpoint), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token: refresh2 || access2, client_id: clientId }),
  });
  const after = await rpc(access2, { jsonrpc: "2.0", id: 5, method: "ping" });
  check("a revoked connection is refused", after.status === 401, String(after.status));
}

async function main() {
  const liveBase = argValue("live");
  if (liveBase) await live(liveBase);
  else offline();
  console.log();
  if (failures > 0) {
    console.log(`✗ ${failures} assertion(s) failed.`);
    process.exit(1);
  }
  console.log("✓ All assertions passed.");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
