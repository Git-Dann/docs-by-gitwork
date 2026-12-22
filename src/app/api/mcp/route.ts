// In-app MCP route — Streamable HTTP transport, stateless JSON mode.
//
//   POST /api/mcp
//     Authorization: Bearer foundry_at_<...>
//     Content-Type: application/json
//     { "jsonrpc": "2.0", "id": 1, "method": "tools/list" }
//
// Every request:
//   1. Validates the bearer (foundry's OAuth access token).
//   2. Resolves the user to an EffectiveUser → per-user scoping is automatic.
//   3. Caps each token at 120 requests a minute (429 with Retry-After, §426).
//   4. Dispatches the JSON-RPC request via the shared handler.
//   5. Returns the JSON-RPC response (or 202 for notifications).
//
// No session state, no SSE — each Claude tool call is one HTTP request.

import { NextResponse } from "next/server";
import { validateMcpBearer } from "@/server/mcp/auth";
import { dispatch } from "@/server/mcp/handler";
import { assertMcpEnabled, OAuthError } from "@/server/oauth";
import { originFrom } from "@/lib/request-origin";
import { assertWorkspaceUsable, isWorkspaceGateError } from "@/server/workspaces/gate";
import { bearerToken, MCP_RATE_LIMIT, mcpRateLimited } from "@/server/mcp/rate-limit";

/** The most JSON-RPC messages one batch may carry. */
const MAX_BATCH = 20;

export const dynamic = "force-dynamic";

const COMMON_HEADERS = {
  "Cache-Control": "no-store",
  "Content-Type": "application/json",
} as const;

function unauthorized(request: Request) {
  const origin = originFrom(request);
  return new NextResponse(
    JSON.stringify({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32001, message: "Unauthorized: invalid or missing bearer token." },
    }),
    {
      status: 401,
      headers: {
        ...COMMON_HEADERS,
        // RFC 6750 §3 + RFC 9728 §5.1 — point clients at the OAuth flow AND the protected-resource
        // metadata so they can auto-discover the authorization server from this endpoint.
        "WWW-Authenticate": `Bearer realm="Foundry MCP", error="invalid_token", resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
      },
    },
  );
}

export async function POST(request: Request) {
  // Workspace-level kill switch.
  try {
    await assertMcpEnabled();
  } catch (e) {
    if (e instanceof OAuthError) {
      return new NextResponse(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32000, message: e.description },
        }),
        { status: e.status, headers: COMMON_HEADERS },
      );
    }
    throw e;
  }

  const user = await validateMcpBearer(request);
  if (!user) return unauthorized(request);

  // 120 requests a minute per token (§426), checked only once the token is known to be good.
  const retryAfter = await mcpRateLimited(bearerToken(request) ?? "");
  if (retryAfter !== null) {
    return new NextResponse(
      JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: {
          code: -32003,
          message: `Too many requests: Foundry allows ${MCP_RATE_LIMIT.max} a minute for each connection. Try again in ${retryAfter} seconds.`,
        },
      }),
      { status: 429, headers: { ...COMMON_HEADERS, "Retry-After": String(retryAfter) } },
    );
  }

  // The workspace gate (§368), on every request: a suspended business is refused before any
  // method runs. Reads stay open to a business that is read-only for billing; each tool call
  // checks its own write in the handler (src/server/mcp/handler.ts).
  try {
    await assertWorkspaceUsable(user.workspaceId, { use: "read" });
  } catch (e) {
    if (!isWorkspaceGateError(e)) throw e;
    return new NextResponse(
      JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32002, message: e.message } }),
      { status: e.status, headers: COMMON_HEADERS },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return new NextResponse(
      JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error." },
      }),
      { status: 400, headers: COMMON_HEADERS },
    );
  }

  // MCP Streamable HTTP allows a batch (array) of requests in one body —
  // common when Claude sends initialize + the notifications/initialized
  // follow-up in the same call. Respond with an array iff the input was one.
  if (Array.isArray(body)) {
    // A batch is a handful of messages (initialize + its notification), not a way to run
    // hundreds of tool calls at once past every per-request limit.
    if (body.length > MAX_BATCH) {
      return new NextResponse(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32600, message: `A batch can hold at most ${MAX_BATCH} requests.` },
        }),
        { status: 400, headers: COMMON_HEADERS },
      );
    }
    const responses = await Promise.all(body.map((b) => dispatch(user, b)));
    const filtered = responses.filter((r): r is NonNullable<typeof r> => r !== null);
    if (filtered.length === 0) {
      // All-notifications batch — no body.
      return new NextResponse(null, { status: 202 });
    }
    return new NextResponse(JSON.stringify(filtered), { status: 200, headers: COMMON_HEADERS });
  }

  const response = await dispatch(user, body);
  if (response === null) {
    // Single notification — no body per JSON-RPC spec.
    return new NextResponse(null, { status: 202 });
  }
  return new NextResponse(JSON.stringify(response), { status: 200, headers: COMMON_HEADERS });
}

// MCP clients sometimes probe with GET first (e.g. for SSE). We don't support
// streaming — return 405 with the supported method so the client falls back.
export async function GET() {
  return new NextResponse(
    JSON.stringify({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32000, message: "Use POST for MCP requests; SSE is not supported." },
    }),
    { status: 405, headers: { ...COMMON_HEADERS, Allow: "POST" } },
  );
}
