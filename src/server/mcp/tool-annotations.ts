/**
 * MCP tool annotations (spec 2025-06-18, `Tool.annotations`), for every tool in one place.
 *
 * Claude, ChatGPT and the other MCP clients read these to decide how to treat a tool: whether to
 * ask before running it, whether a retry is safe, whether it reaches outside Foundry. The
 * connector directories (Anthropic's and OpenAI's) review them, and a tool with none is treated
 * as the worst case: a destructive write to the open world.
 *
 * They are derived from the tool's name, the same convention `mcpToolUse` (tool-modules.ts)
 * already relies on for the billing gate, with the exceptions listed by name below. Deny by
 * default: a new write tool counts as destructive and not idempotent until someone says
 * otherwise here, which is the spec's own default and the safe one.
 *
 * Hints, not a security boundary. What a tool may do is decided by the person's permissions in
 * the handler, never by these.
 */

import { mcpToolUse } from "@/server/mcp/tool-modules";

export type ToolAnnotations = {
  title: string;
  /** Changes nothing in Foundry or anywhere else. */
  readOnlyHint: boolean;
  /** May delete or overwrite something (only meaningful when not read-only). */
  destructiveHint: boolean;
  /** Calling it again with the same arguments has no further effect. */
  idempotentHint: boolean;
  /** Reaches outside Foundry: the web, email, Slack, Google, DocuSeal or a client's own systems. */
  openWorldHint: boolean;
};

/**
 * Write nothing, although the billing gate counts them as writes (they spend the AI budget, so a
 * business that is read-only for billing doesn't get them). Their descriptions say "Nothing is
 * sent or saved".
 */
const READ_ONLY_EXTRA = new Set(["draft_update", "draft_task_with_dispatch"]);

/** Writes that only add: a new record, a comment, a run. Nothing existing is lost. */
const ADDITIVE_PREFIXES = ["create_", "add_", "comment_", "submit_", "request_", "duplicate_", "remember_"] as const;
const ADDITIVE_TOOLS = new Set([
  "ask_dispatch",
  "run_dispatch_test",
  "pulse_scan",
  "mark_absence",
  "promote_request",
  "approve_changelog_entry",
  "decide_leave",
  "decide_dispatch_action",
  "review_expense",
  "review_dispatch_answer",
  "rate_dispatch_answer",
  "check_monitor",
  "refresh_metrics",
  "refresh_dispatch_library_file",
  "retry_staff_document_drive_copy",
  "export_document",
  // Both say they only create cards and fill empty fields; never delete, archive or move.
  "forge_import_apply",
  "sheets_to_board_apply",
  "append_press_content",
  "enable_wiki_section",
  // Makes review items only; the board is untouched.
  "collect_work_items",
  // Links or creates; the card linked to isn't changed.
  "decide_integration_reviews",
]);

/** Writes that leave the same end state however often they run with the same arguments. */
const IDEMPOTENT_PREFIXES = [
  "set_",
  "update_",
  "upsert_",
  "delete_",
  "remove_",
  "archive_",
  "unpublish_",
  "enable_",
  "rename_",
  "resize_",
  "move_",
  "end_",
  "forget_",
  "discard_",
  "cancel_",
] as const;
const IDEMPOTENT_TOOLS = new Set([
  "bulk_update_tasks",
  "replace_press_file",
  "approve_changelog_entry",
  // "publishing a week that already has one replaces it"
  "publish_update",
]);
/** Match an idempotent prefix but add something on each call. */
const NOT_IDEMPOTENT = new Set([
  // Without an id these make a new one every time.
  "set_dispatch_approved_answer",
  "upsert_chart",
  "upsert_milestone",
  // Each edit adds an entry to the module's history.
  "update_code_version",
]);

/** Reach outside Foundry. Everything else works on Foundry's own database only. */
const OPEN_WORLD_TOOLS = new Set([
  // Fetch a URL, an app store listing or a GitHub repo.
  "pulse_scan",
  "check_monitor",
  "add_dispatch_library_link",
  "collect_work_items",
  "refresh_dispatch_library_file",
  // Call a client's own systems.
  "refresh_metrics",
  "get_golf_data",
  "sync_integration",
  "forge_import_plan",
  "forge_import_apply",
  "update_request",
  // Google.
  "get_calendar_events",
  "delete_staff_document",
  "retry_staff_document_drive_copy",
  // Email or Slack someone.
  "comment_request",
  "add_changelog_entry",
  "approve_changelog_entry",
  "update_changelog_entry",
  "request_leave",
  "decide_leave",
  "review_expense",
  "publish_dispatch_tuning",
  // DocuSeal and an email to the signer.
  "send_press_for_signature",
  // Dispatch reads Slack, Drive, Gmail, GitHub and Figma as well as Foundry.
  "ask_dispatch",
  "run_dispatch_test",
]);

/** Words that keep their capitals, or read better spelled out, in a title. */
const TITLE_WORDS: Record<string, string> = {
  pulse: "Pulse",
  dispatch: "Dispatch",
  press: "Press",
  studio: "Studio",
  hr: "HR",
  launchpad: "Launchpad",
  changelog: "Changelog",
  forge: "Forge",
  wiki: "wiki",
  absence: "absence",
};

/** Titles that the name alone would make awkward. */
const TITLE_OVERRIDES: Record<string, string> = {
  whoami: "Who am I",
  pulse_scan: "Run a Pulse scan",
  pulse_scan_result: "Get a Pulse scan result",
  forge_import_plan: "Plan an import from Forge",
  forge_import_apply: "Import from Forge",
  sheets_to_board_plan: "Plan moving Sheets to the Board",
  sheets_to_board_apply: "Move Sheets to the Board",
  bulk_update_tasks: "Update several tasks",
  get_my_developer_details: "Get my developer details",
  update_my_developer_details: "Update my developer details",
  ask_dispatch: "Ask Dispatch",
  draft_task_with_dispatch: "Draft a task with Dispatch",
  remember_for_dispatch: "Tell Dispatch to remember",
  search_knowledge: "Search what Foundry knows",
  summarise_monitors: "Summarise monitors",
  retry_staff_document_drive_copy: "Retry a staff document's Drive copy",
};

/** "list_dispatch_library" → "List Dispatch library". */
export function toolTitle(name: string): string {
  if (TITLE_OVERRIDES[name]) return TITLE_OVERRIDES[name];
  const words = name.split("_").filter(Boolean).map((w) => TITLE_WORDS[w] ?? w);
  if (!words.length) return name;
  const [first, ...rest] = words;
  return [first.charAt(0).toUpperCase() + first.slice(1), ...rest].join(" ");
}

export function toolAnnotations(name: string): ToolAnnotations {
  const readOnly = mcpToolUse(name) === "read" || READ_ONLY_EXTRA.has(name);
  const additive = ADDITIVE_TOOLS.has(name) || ADDITIVE_PREFIXES.some((p) => name.startsWith(p));
  const idempotent =
    readOnly ||
    (!NOT_IDEMPOTENT.has(name) && (IDEMPOTENT_TOOLS.has(name) || IDEMPOTENT_PREFIXES.some((p) => name.startsWith(p))));
  return {
    title: toolTitle(name),
    readOnlyHint: readOnly,
    destructiveHint: !readOnly && !additive,
    idempotentHint: idempotent,
    openWorldHint: OPEN_WORLD_TOOLS.has(name),
  };
}

/** What tools/list says about one tool: its name, a title, the description, the schema and hints. */
export function listedTool(tool: { name: string; description: string; inputSchema: Record<string, unknown> }) {
  const annotations = toolAnnotations(tool.name);
  return {
    name: tool.name,
    title: annotations.title,
    description: tool.description,
    inputSchema: tool.inputSchema,
    annotations,
  };
}
