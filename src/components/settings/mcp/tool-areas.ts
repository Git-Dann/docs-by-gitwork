// How Settings → MCP shows the tools catalogue: which area each tool sits under, the plain name a
// person reads ("List clients", not `list_clients`), and the one-line description.
//
// Derived from the tool's name rather than stored on each of the ~145 entries in
// mcp-tools-catalog.tsx, so a new tool needs no extra field. A name that matches no area lands in
// "Other", and `__tests__/tool-areas.test.ts` fails on that, so the catalogue can't quietly grow
// an unsorted pile.

export type ToolArea = { id: string; label: string; match: RegExp };

/** In the order the page shows them: the areas people reach for most come first. */
export const TOOL_AREAS: ToolArea[] = [
  {
    id: "clients",
    label: "Clients and team",
    match: /^(list_clients|create_client|update_client|set_client_status|get_client|add_to_client_team|remove_from_client_team|end_placement|list_members|whoami)$/,
  },
  { id: "tasks", label: "Tasks and Timeline", match: /task|release|project|milestone|timeline|sheets_to_board|forge_import/ },
  {
    id: "requests",
    label: "Requests",
    match: /^((list|get|create|update|delete|comment|promote)_requests?|list_request_categories)$/,
  },
  { id: "docs", label: "Docs", match: /document|signature_requests|_(press|grid)_content$/ },
  { id: "wiki", label: "Wiki pages", match: /wiki|text_page|resource|chart/ },
  { id: "changelog", label: "Changelog and updates", match: /changelog|_updates?$/ },
  { id: "meetings", label: "Meetings", match: /meeting/ },
  { id: "monitors", label: "Monitors", match: /monitor/ },
  { id: "pulse", label: "Pulse", match: /pulse/ },
  { id: "launchpad", label: "Launchpad", match: /launchpad/ },
  { id: "platforms", label: "Platforms and designs", match: /platform|design/ },
  { id: "comparisons", label: "Comparisons", match: /comparison/ },
  { id: "estimates", label: "Estimates and running costs", match: /estimate|cost/ },
  { id: "metrics", label: "Metrics", match: /metrics/ },
  { id: "code", label: "Code Handover", match: /^[a-z]+_code_/ },
  { id: "care", label: "Care", match: /conversation/ },
  { id: "golf", label: "Course requests and golf data", match: /course_request|golf_data/ },
];

export const OTHER_AREA: ToolArea = { id: "other", label: "Other", match: /$^/ };

export function areaOf(toolName: string): ToolArea {
  return TOOL_AREAS.find((a) => a.match.test(toolName)) ?? OTHER_AREA;
}

// ── plain names ─────────────────────────────────────────────────────────────

/** Names that read badly word by word. */
const TITLE_OVERRIDES: Record<string, string> = {
  whoami: "Who am I",
  bulk_update_tasks: "Edit many tasks",
  comment_task: "Comment on task",
  comment_request: "Comment on request",
  pulse_scan: "Run a Pulse scan",
  pulse_scan_result: "Read a Pulse scan",
  sheets_to_board_plan: "Preview moving Sheets to the Board",
  sheets_to_board_apply: "Move Sheets to the Board",
  forge_import_plan: "Preview a Forge import",
  forge_import_apply: "Run a Forge import",
  set_press_content: "Write a Press document",
  set_grid_content: "Write a Grid spreadsheet",
  set_running_costs_settings: "Set running-cost settings",
  get_running_costs: "Read running costs",
  update_update: "Edit update",
  answer_launchpad_question: "Answer Launchpad questions",
  enable_wiki_section: "Turn a wiki section on or off",
  list_wiki: "Read wiki overview",
  set_code_lock: "Lock or unlock code",
  promote_request: "Move request to the Board",
};

/** The verb a person would use, for the API verbs that aren't one. */
const VERBS: Record<string, string> = {
  get: "Read",
  update: "Edit",
  upsert: "Add or edit",
};

/** Product and section names keep their capital. */
const PROPER: Record<string, string> = {
  pulse: "Pulse",
  launchpad: "Launchpad",
  changelog: "Changelog",
  timeline: "Timeline",
  press: "Press",
  grid: "Grid",
};

export function toolTitle(name: string): string {
  const override = TITLE_OVERRIDES[name];
  if (override) return override;
  const [verb, ...rest] = name.split("_");
  const first = VERBS[verb] ?? verb.charAt(0).toUpperCase() + verb.slice(1);
  return [first, ...rest.map((w) => PROPER[w] ?? w)].join(" ");
}

/**
 * The first sentence of a blurb, for the one-line description; the rest shows when the row is
 * opened. A full stop only ends a sentence when a capital or a quote follows, so "e.g. one
 * venue's code" stays whole.
 */
export function splitBlurb(blurb: string): { lead: string; rest: string } {
  const m = /\.\s+(?=[A-Z'"(])/.exec(blurb);
  if (!m) return { lead: blurb, rest: "" };
  return { lead: blurb.slice(0, m.index + 1), rest: blurb.slice(m.index + m[0].length) };
}
