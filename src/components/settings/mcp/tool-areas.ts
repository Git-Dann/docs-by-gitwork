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
  // §375: one search over what Foundry knows, the one Dispatch uses; §374: a client's facts and decisions.
  { id: "search", label: "Search and facts", match: /^(search_knowledge|get_client_facts)$/ },
  // §405–§406: Backstage (leave, absences and cover, expenses, the team calendar) and HR's records.
  {
    id: "backstage",
    label: "Backstage: leave, absences, expenses and calendar",
    match: /leave|absence|cover_options|client_covers|expense|team_calendar|calendar_|staffing_alerts|availability_digest|delivery_timeline|public_holidays/,
  },
  {
    id: "people",
    label: "People and HR",
    match: /^(?!.*staffing_alerts).*(staff|employment|hr_overview|supplier|public_profile|developer_details)/,
  },
  // §445: a client's own tools, feeding their board.
  { id: "integrations", label: "Integrations", match: /integration|collect_work_items/ },
  // "draft_task_with_dispatch" and "list_dispatch_conversations" are Dispatch's, so Tasks and Care skip "dispatch" (§345).
  { id: "dispatch", label: "Dispatch", match: /dispatch/ },
  { id: "tasks", label: "Tasks and Timeline", match: /^(?!.*(dispatch|delivery_timeline)).*(task|client_work|release|project|milestone|timeline|sheets_to_board|forge_import)/ },
  {
    id: "requests",
    label: "Requests",
    match: /^((list|get|create|update|delete|comment|promote)_requests?|list_request_categories)$/,
  },
  // A staff member's HR documents are People's, not Docs' (§405).
  { id: "docs", label: "Docs", match: /^(?!.*staff).*(document|signature_requests|press|invoice)/ },
  // add_document_to_wiki is a Docs action (§409).
  { id: "wiki", label: "Wiki pages", match: /^(?!.*document).*(wiki|text_page|resource|chart)/ },
  { id: "changelog", label: "Changelog and updates", match: /changelog|_updates?$/ },
  { id: "meetings", label: "Meetings", match: /meeting/ },
  { id: "monitors", label: "Monitors", match: /monitor/ },
  { id: "pulse", label: "Pulse", match: /pulse/ },
  { id: "launchpad", label: "Launchpad", match: /launchpad/ },
  { id: "platforms", label: "Platforms and designs", match: /^(?!.*studio).*(platform|design)/ },
  // §407: Studio's saved designs, brands and checks.
  { id: "studio", label: "Studio", match: /studio/ },
  { id: "comparisons", label: "Comparisons", match: /comparison/ },
  { id: "estimates", label: "Estimates and running costs", match: /estimate|cost/ },
  { id: "metrics", label: "Metrics", match: /metrics/ },
  { id: "code", label: "Code Handover", match: /^[a-z]+_code_/ },
  { id: "care", label: "Care", match: /^(?!.*dispatch).*conversation/ },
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
  duplicate_document: "Copy a document",
  archive_document: "Archive or restore a document",
  add_document_to_wiki: "Put a document in a client's wiki",
  set_grid_content: "Write a Grid spreadsheet",
  set_running_costs_settings: "Set running-cost settings",
  get_running_costs: "Read running costs",
  update_update: "Edit update",
  answer_launchpad_question: "Answer Launchpad questions",
  enable_wiki_section: "Turn a wiki section on or off",
  list_wiki: "Read wiki overview",
  set_code_lock: "Lock or unlock code",
  promote_request: "Move request to the Board",
  ask_dispatch: "Ask Dispatch",
  search_knowledge: "Search what Foundry knows",
  get_client_facts: "Read a client's facts and decisions",
  remember_for_dispatch: "Tell Dispatch to remember",
  draft_task_with_dispatch: "Draft a task with Dispatch",
  decide_dispatch_action: "Confirm or cancel a Dispatch change",
  set_invoice_paid: "Mark an invoice paid",
  create_press_from_template: "Create Press from a template",
  send_press_for_signature: "Send Press for signature",
  decide_leave: "Approve or reject leave",
  get_hr_overview: "Read HR reminders",
  get_team_calendar: "Read the team calendar",
  list_staff: "List people",
  get_staff_record: "Read a Staff record",
  update_staff_record: "Edit a Staff record",
  request_staff_document: "Ask for an HR document",
  get_leave_request: "Read a leave request",
  mark_absence: "Mark someone out",
  end_absence_cover: "End a cover",
  list_cover_options: "List cover options",
  list_client_covers: "List a client's covers",
  submit_expense: "Claim an expense",
  review_expense: "Review an expense",
  get_staffing_alerts: "Read staffing alerts",
  set_leave_approver: "Choose who approves leave",
  get_availability_digest: "Read the who's-off post channel",
  set_availability_digest: "Set the who's-off post channel",
  get_delivery_timeline: "Read the delivery timeline",
  list_calendar_connections: "List connected calendars",
  get_calendar_events: "Read calendar events",
  get_staff_activity: "Read someone's activity",
  get_staff_access_log: "Read an HR access log",
  add_staff_document_link: "Add an HR document link",
  update_staff_document: "Edit or review an HR document",
  delete_staff_document: "Delete an HR document",
  retry_staff_document_drive_copy: "Retry an HR document's Drive copy",
  get_staff_document_settings: "Read HR document settings",
  update_staff_document_settings: "Edit HR document settings",
  get_my_developer_details: "Read your developer details",
  update_my_developer_details: "Edit your developer details",
  // §407: Studio
  list_studio_options: "What Studio can make",
  list_studio_brands: "List Studio brands",
  get_studio_brand: "Read a Studio brand",
  create_studio_canvas: "Make a Canvas design",
  add_studio_layer: "Add a Canvas layer",
  update_studio_layer: "Edit a Canvas layer",
  remove_studio_layer: "Remove a Canvas layer",
  set_studio_background: "Set a Studio background",
  resize_studio_canvas: "Resize a Canvas design",
  rebrand_studio_canvas: "Rebrand a Canvas design",
  check_studio_design: "Check a Studio design",
  create_studio_screenshots: "Make App Screenshots",
  update_studio_screenshots: "Edit App Screenshots",
  set_studio_translations: "Translate App Screenshots",
  create_studio_icons: "Make App Icons",
  update_studio_icons: "Edit App Icons",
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
  dispatch: "Dispatch",
  grid: "Grid",
  studio: "Studio",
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
