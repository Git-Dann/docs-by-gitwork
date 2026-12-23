/**
 * Every MCP tool is accounted for: it asserts authority itself, or it hands the caller to a
 * function on GATED_CALLEES, or it has a VERDICT saying why it needs neither (§436).
 *
 * The REST routes got this gate in §435, and the MCP had nothing like it: the per-tool scope
 * tests (mcp-tools-scope, document-tools-scope, pulse-tools-scope …) pin the behaviour of the
 * tools they name and say nothing about the other ~270, and the catalog-parity checks grep a
 * handful of writers for `assertCan(`. A new tool that resolved the caller and handed them to a
 * function that only scoped to the workspace would have passed every one of them.
 *
 * ⚠️ "Passes `user` on" is not enough by itself, the same lesson as §435. A callee counts only
 * when it is on GATED_CALLEES, the tool's file really reaches it in the file the entry names
 * (defined there, imported from there, or injected from handler.ts), and a test below reads that
 * function's own source and fails unless it asserts authority or calls another listed callee.
 *
 * ⚠️ SCOPING IS NOT AUTHORITY. `user.workspaceId` answers whose data; it never answers may you.
 * The workspace gate (§368) and the module gate (§270) run in `handleToolCall` for every tool,
 * and say nothing about the person, so neither counts here.
 *
 * ⚠️ Per tool, never per file: one file holds dozens of tools, and a gated writer must not vouch
 * for an ungated reader beside it.
 */
import { existsSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { readSource as readUncached, sawFiles } from "@/testing/source";

const sourceCache = new Map<string, string>();
/** Comments stripped once per file: the sweep below asks for the same files thousands of times. */
function readSource(file: string): string {
  let src = sourceCache.get(file);
  if (src === undefined) sourceCache.set(file, (src = readUncached(file)));
  return src;
}

const DIR = "src/server/mcp";
const HANDLER = `${DIR}/handler.ts`;

/**
 * Answers WHAT the caller may do. The route test's list (§435), plus `if (isExternalRole(user.role)`,
 * which is how the MCP files refuse a client or guest. Anchored on the `if`: `actorFor` in
 * delivery-kit-tools reads the same call only to label who made a change, and refuses nothing. A role check on `user.` is authority here:
 * the MCP's user is re-read from the database on every call (`resolveMcpActor`, §110), never a
 * token's copy.
 */
const AUTHORITY =
  /\b(assertCan|assertAtLeast\w+|assertSuperAdmin\w*|assertInternal|assertCanApprove\w+|requireDocumentInWorkspace|requireRowOf\w+|assertClient\w+|requireClientIdForSlug|requireWorkspaceClientInWorkspace|assertPulseScanAccess|assertEntryInWiki|can[A-Z]\w+)\s*\(|\b(isAtLeast|isSuperAdmin)\s*\(\s*(user|actor)[.)]|\bif\s*\(\s*isExternalRole\s*\(\s*(user|actor)\.role\s*\)|\bcan\s*\(\s*(user|actor)\b/;

type Tool = { name: string; file: string; body: string };

const toolFiles = sawFiles(
  readdirSync(DIR).filter((f) => f.endsWith(".ts")).map((f) => `${DIR}/${f}`),
  15,
  "MCP source files",
);

/** Each tool's object literal, from its `name:` to the next tool's (or the end of its array). */
function allTools(): Tool[] {
  const out: Tool[] = [];
  for (const file of toolFiles) {
    const src = readSource(file);
    const marks = [...src.matchAll(/^(\s+)name: "([a-z_]+)",\s*$/gm)];
    marks.forEach((m, i) => {
      let body = src.slice(m.index, i + 1 < marks.length ? marks[i + 1].index : src.length);
      // Stop at the first column-0 line: the end of TOOLS, or of a factory.
      const end = body.slice(1).search(/^\S/m);
      if (end >= 0) body = body.slice(0, end + 1);
      if (/\bhandler:/.test(body)) out.push({ name: m[2], file, body });
    });
  }
  return out;
}

const TOOLS = allTools();

/** `@/server/x` (or `./x` inside src/server/mcp) → the files that path can mean. */
function moduleFiles(spec: string, from: string): string[] {
  let base: string;
  if (spec.startsWith("@/")) base = `src/${spec.slice(2)}`;
  else if (spec.startsWith("./")) base = `${from.slice(0, from.lastIndexOf("/"))}/${spec.slice(2)}`;
  else return [];
  return [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`].filter((f) => existsSync(f));
}

const importCache = new Map<string, Map<string, string[]>>();
function importsOf(file: string): Map<string, string[]> {
  const hit = importCache.get(file);
  if (hit) return hit;
  const out = new Map<string, string[]>();
  for (const m of readSource(file).matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/g)) {
    for (const part of m[1].split(",")) {
      const [orig, local] = part.replace(/^\s*type\s+/, "").split(/\s+as\s+/).map((x) => x.trim());
      if (orig) out.set(local || orig, moduleFiles(m[2], file));
    }
  }
  importCache.set(file, out);
  return out;
}

const DECL = (name: string) =>
  new RegExp(`^(\\s*)(export )?(async )?function ${name}\\b|^(\\s*)(export )?const ${name}\\s*=\\s*(async\\s*)?\\(`, "m");

/** The files a call to `name` made from `file` can mean: defined there, imported, or injected. */
function filesFor(name: string, file: string): string[] {
  if (DECL(name).test(readSource(file))) return [file];
  const imported = importsOf(file).get(name);
  if (imported) return imported;
  // Factories in their own modules get handler.ts's helpers as deps (`resolveClient`).
  const src = readSource(file);
  const injected = new RegExp(`\\bdeps\\.${name}\\b|\\{[^}]*\\b${name}\\b[^}]*\\}\\s*:\\s*\\w*Deps\\b`);
  if (file !== HANDLER && injected.test(src)) return [HANDLER];
  return [];
}

/**
 * The source of one function, at any indentation: from its declaration to the line at the same
 * indentation that closes it, or just the one line for a one-line arrow. Not a parser; Prettier's
 * output is regular enough.
 */
function functionSource(file: string, name: string): string | null {
  const lines = readSource(file).split("\n");
  const decl = DECL(name);
  const start = lines.findIndex((l) => decl.test(l));
  if (start === -1) return null;
  if (/;\s*$/.test(lines[start])) return lines[start];
  const indent = /^\s*/.exec(lines[start])![0];
  const close = new RegExp(`^${indent}\\}`);
  let end = start + 1;
  while (end < lines.length && !close.test(lines[end])) end++;
  return lines.slice(start, end + 1).join("\n");
}

/**
 * Functions verified to assert authority themselves. Keyed `name@file`, because three MCP files
 * each have their own `assertTeam` and they say different things.
 *
 * ⚠️ Each `why` names the check and what it refuses — never what the function does.
 */
const GATED_CALLEES: Record<string, string> = {
  "resolveClient@src/server/mcp/handler.ts": "Narrows the clients searched to the caller's assigned ones unless canSeeAllClients(), so another client's slug or id is not found; the same rule as assertClientReader on the matching /api/clients/[slug] routes.",
  "getTask@src/server/tasks.ts": "assertClientInScope on the task's client: a developer off that client is refused before the task or its comments are read.",
  "addTaskComment@src/server/tasks.ts": "assertClientInScope on the task's client before the comment is written, as POST /api/tasks/[id]/comments does through it.",
  "moveTask@src/server/tasks.ts": "assertClientInScope on the task's client before its column or order changes.",
  "updateTask@src/server/tasks.ts": "assertClientInScope on the task's client (and on a new client, if it moves) before anything is written.",
  "batchUpdateTasks@src/server/tasks.ts": "Loads every task through loadTasksInScope(), so a task on a client the caller can't see is refused before any is changed.",
  "loadTasksInScope@src/server/tasks.ts": "canSeeAllClients() or the caller's assigned clients decide which of the ids are theirs; any other id refuses the whole batch.",
  "assertAssistantAvailable@src/server/dispatch/assistant/access-gate.ts": "Throws DispatchAccessError unless assistantAvailable(): canUseDispatch() and the business's Dispatch switch for this person.",
  "assistantAvailable@src/server/dispatch/assistant/access-gate.ts": "canUseDispatch() first, then the workspace's Dispatch rollout for anyone who is not a Super Admin.",
  "draftTaskField@src/server/dispatch/assistant/draft.ts": "assertAssistantAvailable() refuses anyone Dispatch is off for before a draft is read or an AI call is made.",
  "reachable@src/server/mcp/document-tools.ts": "canReachDocument() (client scope plus §279 visibility) and allowedDocTypesForUser() (a developer never opens an admin type); anything else reads as not found.",
  "assertCanManage@src/server/mcp/document-tools.ts": "canManageDocs(): without the 'Manage documents' permission every Docs write is refused, whatever the caller can read.",
  "pressFile@src/server/mcp/press-tools.ts": "Goes through reachable() first, so a Press file is only read from a document the caller can reach and whose type they may open.",
  "assertSuite@src/server/mcp/press-tools.ts": "canUseBusinessSuite(): the invoices, quotes and contracts of the business suite are Admin and Super Admin only (§337).",
  "assertMonitorsReader@src/server/mcp/monitor-tools.ts": "Refuses an external role, and anyone without canViewMonitors(), as the Monitors page does (§108).",
  "assertTeam@src/server/mcp/monitor-tools.ts": "Refuses an external role: a client or guest never acts on incidents through the MCP.",
  "assertTeam@src/server/mcp/planning-tools.ts": "Refuses an external role: the planning tools (estimates, charts, timeline, milestones) are the Gitwork team's.",
  "assertManager@src/server/mcp/planning-tools.ts": "assertTeam() then assertCan(canManageClients): estimates, charts and metrics settings need 'Manage clients', as their routes do.",
  "assertTeam@src/server/mcp/request-tools.ts": "Refuses an external role before a request is created, changed or deleted on a client's wiki.",
  "assertTeam@src/server/mcp/resource-update-tools.ts": "Refuses an external role before a wiki resource or weekly update is written or drafted.",
  "assertTeamWriter@src/server/mcp/delivery-kit-tools.ts": "Refuses an external role before any Code Handover, Launchpad or design-system write.",
  "assertDeveloperWriter@src/server/mcp/wiki-content-tools.ts": "assertTeamWriter() and then isAtLeast(user.role, DEVELOPER), as the Pages routes require.",
  "assertTeamWriter@src/server/mcp/wiki-content-tools.ts": "Refuses an external role before a changelog entry, Page or wiki row is written.",
  "assertStudio@src/server/studio-templates.ts": "canUseStudio(): the same `studio` permission the /app/studio page needs, else ForbiddenError.",
  "assertStudio@src/server/studio-brand.ts": "canUseStudio(): the same `studio` permission the /app/studio page needs, else ForbiddenError.",
  "listStudioBrands@src/server/studio-brand.ts": "assertStudio() first: nobody without the Studio permission lists the client brands it offers.",
  "studioBrandForClientId@src/server/studio-brand.ts": "assertStudio() first, then the client's brand only through client access.",
  "listStudioDesigns@src/server/studio-templates.ts": "assertStudio(), then assertClientAccess() on each client's designs, so another client's designs never list.",
  "getStudioTemplate@src/server/studio-templates.ts": "assertStudio(), then assertClientAccess() on the design's client before it is returned.",
  "createStudioTemplate@src/server/studio-templates.ts": "assertStudio(), then client access for a client's design, before anything is saved.",
  "updateStudioTemplate@src/server/studio-templates.ts": "assertStudio(), then client access on the design being changed.",
  "deleteStudioTemplate@src/server/studio-templates.ts": "assertStudio(), then client access on the design being deleted.",
  "findDesign@src/server/mcp/studio-tools.ts": "Reads a design only through getStudioTemplate() or listStudioDesigns(), both Studio-permission and client-access gated.",
  "brandFor@src/server/mcp/studio-tools.ts": "Reads the brand only through studioBrandForClientId(), which asserts the Studio permission and client access first.",
  "canvasOf@src/server/mcp/studio-tools.ts": "Reaches the design only through findDesign(), so the Studio permission and client access apply first.",
};

/**
 * Tools that need no authority check, and why. Own data, or nothing of the business's at all.
 * ⚠️ "The callee checks it" is never a verdict: list the callee above instead, where its source
 * is read.
 */
const VERDICTS: Record<string, string> = {
  "list_studio_options": "A fixed catalogue compiled into the code (sizes, fonts, store languages, icon platforms). It reads nothing of the business, so there is nothing to refuse; every Studio tool that makes or reads a design checks the Studio permission itself.",
  "delete_dispatch_conversation": "The caller's own chat only: getOwnConversation() matches on userId and workspaceId, so anyone else's id reads as not found. DELETE /api/dispatch/conversations/[id] does exactly the same, and lets someone tidy their own chats after Dispatch is switched off for them.",
};

const calleeName = (key: string) => key.split("@")[0];
const calleeFile = (key: string) => key.split("@")[1];

/** The GATED_CALLEES entries a piece of source calls, resolved from the file it lives in. */
function gatedCallsIn(body: string, file: string): string[] {
  return Object.keys(GATED_CALLEES).filter((key) => {
    const name = calleeName(key);
    return new RegExp(`\\b${name}\\s*\\(`).test(body) && filesFor(name, file).includes(calleeFile(key));
  });
}

describe("MCP tool authorization (§436)", () => {
  it("finds the tools — a broken matcher would pass everything", () => {
    expect(TOOLS.length).toBeGreaterThan(250);
    expect(new Set(TOOLS.map((t) => t.name)).size).toBe(TOOLS.length);
  });

  it("every tool asserts authority, reaches a gated callee, or has a verdict", () => {
    const ungated = TOOLS.filter(
      (t) => !AUTHORITY.test(t.body) && gatedCallsIn(t.body, t.file).length === 0 && !VERDICTS[t.name],
    ).map((t) => `${t.file.slice(DIR.length + 1)} ${t.name}`);
    expect(ungated, "Assert authority in the tool, list the callee that does, or give a verdict").toEqual([]);
  });

  it("a verdict is only for a tool that really asserts nothing, and argues its case", () => {
    for (const [name, why] of Object.entries(VERDICTS)) {
      const tool = TOOLS.find((t) => t.name === name);
      expect(tool, `${name}: no such tool`).toBeDefined();
      expect(why.length, `${name}: say why`).toBeGreaterThan(40);
      expect(AUTHORITY.test(tool!.body) || gatedCallsIn(tool!.body, tool!.file).length > 0, `${name} is gated: drop its verdict`).toBe(false);
    }
  });

  it("every listed callee really asserts authority, in its own source", () => {
    for (const [key, why] of Object.entries(GATED_CALLEES)) {
      expect(why.length, `${key}: say which check`).toBeGreaterThan(40);
      const src = functionSource(calleeFile(key), calleeName(key));
      expect(src, `${key}: not found in that file`).not.toBeNull();
      const chained = gatedCallsIn(src!.split("\n").slice(1).join("\n"), calleeFile(key)).filter((k) => k !== key);
      expect(AUTHORITY.test(src!) || chained.length > 0, `${key} asserts nothing: it is not a gate`).toBe(true);
    }
  });

  it("every listed callee is still reached by a tool or another callee", () => {
    const reached = new Set<string>();
    for (const t of TOOLS) for (const k of gatedCallsIn(t.body, t.file)) reached.add(k);
    for (const key of Object.keys(GATED_CALLEES)) {
      const src = functionSource(calleeFile(key), calleeName(key)) ?? "";
      for (const k of gatedCallsIn(src.split("\n").slice(1).join("\n"), calleeFile(key))) reached.add(k);
    }
    const stale = Object.keys(GATED_CALLEES).filter((k) => !reached.has(k));
    expect(stale, "Nothing calls these any more: remove them").toEqual([]);
  });
});

