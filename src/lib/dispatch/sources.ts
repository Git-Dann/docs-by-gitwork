/**
 * Dispatch's knowledge sources (§244): the second brain's data pool, in one list. Dan, 9 Dec 2026:
 * "a knowledge base, a second brain of sorts, an ingest diagram, table and structure of how this
 * is all connected and working, and when it was last synced, where its integrations are… add
 * more/less integrations… a data pool".
 *
 * Every Dispatch tool belongs to exactly one source (a test keeps it so). Dispatch → Knowledge
 * base lists these, shows each one's state, and can switch one off; a switched-off source's tools
 * refuse, with the reason, so the model says what it can't reach. Pure.
 */

export type SourceId = "foundry" | "library" | "meetings" | "drive" | "gmail" | "slack" | "calendar" | "github" | "figma" | "web" | "memory";

export interface KnowledgeSource {
  id: SourceId;
  label: string;
  /** What's in it, in a line. */
  covers: string;
  /** How Dispatch gets at it: read live when asked, or synced into Foundry first. */
  how: "live" | "synced";
  /** Who it's read as: the asker's own account, or a workspace connection. */
  readAs: string;
  /** Where it's connected or changed. */
  connectAt: { label: string; href: string };
  /** False for Foundry itself: Dispatch can't run without it. */
  canSwitchOff: boolean;
  /** Dispatch's tools that read or act on it. */
  tools: readonly string[];
}

export const KNOWLEDGE_SOURCES: readonly KnowledgeSource[] = [
  {
    id: "foundry",
    label: "Foundry",
    covers: "Clients, tasks, releases, the Board, wiki, documents, requests, Launchpad, estimates, monitors, Pulse, code handover and the team. Admins reach every action.",
    how: "live",
    readAs: "The person asking, with their own permissions",
    connectAt: { label: "Always on", href: "/app/dispatch" },
    canSwitchOff: false,
    tools: [
      "project_overview", "my_work", "find_tasks", "get_task", "get_wiki_page", "get_document",
      "list_releases", "release_tasks", "my_clients", "switch_client", "person_work", "all_clients_overview", "client_work",
      "propose_tasks", "propose_subtasks", "propose_task_update", "propose_comment", "propose_flag",
      "foundry_find", "foundry", "client_timeline", "search_knowledge",
      // §374: the fact sheet, distilled from meetings and requests (Foundry's own records).
      "client_facts",
      "pulse_findings",
    ],
  },
  {
    id: "library",
    label: "Uploaded files",
    covers: "Files uploaded here by a Super Admin: policies, contracts, price lists, manuals, handbooks, spreadsheets, scans.",
    how: "synced",
    readAs: "Admins and Super Admins, or everyone at Gitwork, file by file",
    connectAt: { label: "Dispatch → Library", href: "/app/dispatch/library" },
    canSwitchOff: true,
    tools: ["library_search", "library_read"],
  },
  {
    id: "meetings",
    label: "Meeting notes",
    covers: "Google Meet notes (Gemini), summarised by Scribe into each client's meetings: decisions and action items.",
    how: "synced",
    readAs: "Synced into Foundry by Scribe; read with the person's permissions",
    connectAt: { label: "Portal → a client → Meetings", href: "/app/portal" },
    canSwitchOff: true,
    tools: ["get_meeting"],
  },
  {
    id: "drive",
    label: "Google Drive",
    covers: "Each client's Drive folder and its guide; for admins, everything in Drive they can open. Folders a client's wiki shows are also indexed, so search finds their text.",
    how: "live",
    readAs: "The person's own Google account, so Drive's sharing decides. The index reads only a folder the wiki already shows, as the wiki's Drive reader",
    connectAt: { label: "Account settings → Google", href: "/app/settings/account" },
    canSwitchOff: true,
    tools: ["search_drive", "read_drive_file", "client_guide", "drive_search", "drive_read"],
  },
  {
    id: "gmail",
    label: "Gmail",
    covers: "For admins, their own email: search it and read a thread. Never anyone else's mailbox, never in a channel.",
    how: "live",
    readAs: "The person's own Google account, their own mailbox only",
    connectAt: { label: "Account settings → Google", href: "/app/settings/account" },
    canSwitchOff: true,
    tools: ["gmail_search", "gmail_read"],
  },
  {
    id: "slack",
    label: "Slack",
    covers: "Each client's internal channel and the conversation around a question; for admins, every channel Foundry has been added to. The internal channels are also indexed, 90 days back, so search finds what was agreed there.",
    how: "live",
    readAs: "Foundry's Slack app, in channels it's a member of",
    connectAt: { label: "Settings → Integrations → Slack", href: "/app/settings/integrations" },
    canSwitchOff: true,
    tools: ["read_slack", "propose_slack_post", "slack_search", "slack_channel"],
  },
  {
    id: "calendar",
    label: "Google Calendar",
    covers: "The person's own upcoming meetings, and which are with the client.",
    how: "live",
    readAs: "The person's own Google account",
    connectAt: { label: "Account settings → Google", href: "/app/settings/account" },
    canSwitchOff: true,
    tools: ["my_calendar"],
  },
  {
    id: "github",
    label: "GitHub",
    covers: "Code in the repositories linked on each client's platforms: files, search, commits, changes.",
    how: "live",
    readAs: "Gitwork's GitHub account (the server's token)",
    connectAt: { label: "Portal → a client → Platforms", href: "/app/portal" },
    canSwitchOff: true,
    tools: ["repo_files", "read_code", "search_code", "recent_commits", "compare_code"],
  },
  {
    id: "figma",
    label: "Figma",
    covers: "The designs linked on each client in Portal: frames, their words, pictures of them.",
    how: "live",
    readAs: "The workspace's Figma token",
    connectAt: { label: "Dispatch → Knowledge base → Figma", href: "/app/dispatch/knowledge" },
    canSwitchOff: true,
    tools: ["figma_frames", "figma_image", "check_links"],
  },
  {
    id: "web",
    label: "Client websites",
    covers: "Screenshots of pages on a client's own live or staging site, to compare with the design.",
    how: "live",
    readAs: "A headless browser, only on the client's own addresses",
    connectAt: { label: "Portal → a client → Platforms", href: "/app/portal" },
    canSwitchOff: true,
    tools: ["capture_page"],
  },
  {
    id: "memory",
    label: "Memory",
    covers: "What each person asked Dispatch to remember, kept for their own chats.",
    how: "live",
    readAs: "Only ever the person's own notes",
    connectAt: { label: "The bookmark in the Dispatch panel", href: "/app" },
    canSwitchOff: true,
    tools: ["remember", "forget"],
  },
];

const BY_TOOL = new Map<string, SourceId>(KNOWLEDGE_SOURCES.flatMap((s) => s.tools.map((t) => [t, s.id] as const)));

/** The source a tool belongs to (Foundry for anything unlisted, which a test forbids). */
export function sourceOfTool(tool: string): SourceId {
  return BY_TOOL.get(tool) ?? "foundry";
}

/** The switched-off sources from stored config: known ids that may be switched off. */
export function disabledSources(raw: unknown): SourceId[] {
  const list = Array.isArray(raw) ? raw : [];
  const known = new Set(KNOWLEDGE_SOURCES.filter((s) => s.canSwitchOff).map((s) => s.id));
  return [...new Set(list.filter((x): x is SourceId => typeof x === "string" && known.has(x as SourceId)))];
}

/** What a tool says when its source is switched off. */
export function sourceOffMessage(id: SourceId): string {
  const s = KNOWLEDGE_SOURCES.find((x) => x.id === id);
  return `${s?.label ?? id} is switched off for Dispatch (Dispatch → Knowledge base). Say you can't look there right now, and that a Super Admin can switch it back on.`;
}

/**
 * Sources that aren't built yet. Dispatch → Knowledge base names them in one line under the
 * Sources table ("Planned: Notion, ClickUp, … Ask if you need one."); they were a grid of logo
 * tiles until the Dec 2026 Settings audit, which hid things that don't work yet. Building one means
 * a connection and tools, then moving it up into KNOWLEDGE_SOURCES.
 */
export interface PlannedSource {
  id: string;
  label: string;
  /** What Dispatch would read from it. */
  brings: string;
}

export const PLANNED_SOURCES: readonly PlannedSource[] = [
  { id: "notion", label: "Notion", brings: "Docs, wikis and project notes" },
  { id: "clickup", label: "ClickUp", brings: "Tasks, docs and goals" },
  { id: "asana", label: "Asana", brings: "Projects and tasks" },
  { id: "linear", label: "Linear", brings: "Issues and roadmaps" },
  { id: "trello", label: "Trello", brings: "Boards and cards" },
  { id: "confluence", label: "Confluence", brings: "Team wikis and specs" },
  { id: "hubspot", label: "HubSpot", brings: "Contacts, deals and emails" },
  { id: "dropbox", label: "Dropbox", brings: "Files and folders" },
  { id: "airtable", label: "Airtable", brings: "Bases and records" },
  { id: "miro", label: "Miro", brings: "Boards, workshops and flows" },
  { id: "loom", label: "Loom", brings: "Video walkthroughs, by their transcripts" },
  { id: "zoom", label: "Zoom", brings: "Call recordings and transcripts" },
  { id: "xero", label: "Xero", brings: "Invoices, bills and contacts" },
  { id: "intercom", label: "Intercom", brings: "Customer conversations" },
];
