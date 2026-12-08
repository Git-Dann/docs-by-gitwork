// Shared display of the MCP tools — rendered on both the admin and the
// per-user panels so each audience sees exactly what Claude can do before
// they enable / connect. Source of truth lives next to the tool registry
// (src/server/mcp/handler.ts); duplicate copy here is intentional — these
// strings are user-facing prose, not API metadata. Keep this list in step
// with TOOLS in handler.ts (the mcp-smoke test guards the count there).

"use client";

type Tool = {
  name: string;
  blurb: string;
  examples: string[];
};

const TOOLS: Tool[] = [
  {
    name: "list_clients",
    blurb:
      "List the clients you can see in Portal: current ones, or pass a status (ALL includes archived and leads). Honors your existing client scoping — Developers only see clients they're assigned to.",
    examples: ["What clients do I have in Foundry?", "Show me clients matching 'Big'.", "Show me archived clients."],
  },
  {
    name: "create_client",
    blurb:
      "Add a new client with any of its fields — contact, full address, legal/company, links, retainer, and lead fields. Set status to LEAD for a prospect. Requires 'Manage clients'.",
    examples: [
      "Add a new client 'Speakify', website speakify.com, based in Rochdale.",
      "Create a lead 'Acme Co', source LinkedIn, est. value £20k.",
    ],
  },
  {
    name: "update_client",
    blurb:
      "Edit any of a client's fields — name, contact, address, legal/company, links, retainer, lead detail. Only what you pass changes. Requires 'Manage clients'.",
    examples: [
      "Set Speakify's address to 818 Manchester Road, Rochdale, OL11 3AW.",
      "Update Big Wedge's primary contact email and retainer to 5 days.",
    ],
  },
  {
    name: "set_client_status",
    blurb:
      "Move a client through its lifecycle — current (ACTIVE), lead, pending, paused (INACTIVE), or archived. Converts leads, parks clients, brings them back. Requires 'Manage clients'.",
    examples: [
      "Convert the Acme lead to an active client.",
      "Pause Speakify until September with a note.",
    ],
  },
  {
    name: "add_platform",
    blurb:
      "Add a platform to a client's Platforms block (hosting, CMS, repo, tools). Credentials stay UI-only. Requires 'Manage clients'.",
    examples: ["Add a WordPress platform for Big Wedge at bigwedge.golf."],
  },
  {
    name: "list_platforms",
    blurb: "List a client's platforms (name, type, URLs, whether creds are on file — never the secrets).",
    examples: ["What platforms does Speakify have?"],
  },
  {
    name: "add_design",
    blurb:
      "Add a design link to a client's Designs card (Figma file, mockup, moodboard) — distinct from Platforms. Requires 'Manage clients'.",
    examples: ["Add the Figma link to Speakify's designs.", "Save the Big Wedge brand kit to Designs."],
  },
  {
    name: "list_course_requests",
    blurb:
      "List a client's course requests — the golf courses their users have asked for, with status and how many people asked.",
    examples: ["What courses have Big Wedge's players asked for?", "Which course requests are still New?"],
  },
  {
    name: "create_course_request",
    blurb: "File a course request against a client. Requires 'Manage clients'.",
    examples: ["Add Wentworth to Big Wedge's course requests."],
  },
  {
    name: "get_running_costs",
    blurb:
      "What a client's app costs to RUN and the cost per end user — totals, the 0 → 1,000,000 growth curve, anything priced as an option, and the figures the model cannot establish. Not Docs costing: this is what the client pays monthly to keep it up.",
    examples: [
      "What does Speakify's app cost to run per user?",
      "What would Big Wedge cost at 50,000 users?",
      "What does it cost before launch, with no users?",
    ],
  },
  {
    name: "set_cost_line",
    blurb:
      "Add or update one line in a client's running-cost model — flat fee, per-seat, metered usage or plan bands. Set it as an OPTION to price something without counting it, which is how you compare providers. Requires 'Manage clients'.",
    examples: [
      "Add Supabase at £25/mo to Speakify's running costs.",
      "Price Claude Haiku and Sonnet as options for Speakify at 40k tokens per user.",
      "Move the Haiku option into the total.",
    ],
  },
  {
    name: "delete_cost_line",
    blurb: "Remove a line from a client's running-cost model. Requires 'Manage clients'.",
    examples: ["Drop the old Mailgun line from Speakify's costs."],
  },
  {
    name: "set_running_costs_settings",
    blurb:
      "Set the currency, the head count the cost-per-user banner is worked out at (0 is valid — pre-launch), the note shown to the client, or switch the section on/off. Requires 'Manage clients'.",
    examples: [
      "Work Speakify's costs out at 25,000 users.",
      "Set Big Wedge's running costs to 0 users so we can see the pre-launch burn.",
    ],
  },
  {
    name: "list_comparisons",
    blurb:
      "List a client's wiki comparison tables — plan tables (Free vs Premium vs Pro) or the product against competitors — with their columns and row counts.",
    examples: ["What comparison tables does Northwind have?"],
  },
  {
    name: "get_comparison",
    blurb: "Read one comparison table in full — every feature row and what each column includes.",
    examples: ["Show me what's in each of Speakify's plans."],
  },
  {
    name: "create_comparison",
    blurb:
      "Create a comparison table on a client's wiki — up to 45 columns, features as rows, group headings, a featured column, and cells as yes / no / partial / a short value like '10 GB'. Requires 'Manage clients'.",
    examples: [
      "Make a Free vs Premium vs Pro table for Speakify's v2 release.",
      "Compare Big Wedge against Golfshot, 18Birdies and Hole19 on these features.",
    ],
  },
  {
    name: "update_comparison",
    blurb:
      "Rename a comparison table, change its description, or replace its columns or rows wholesale (columns that keep their title keep their cells). Requires 'Manage clients'.",
    examples: ["Rename Speakify's plan table to 'What's in v2.1'."],
  },
  {
    name: "add_comparison_columns",
    blurb: "Add columns to a comparison table — a new plan, release or competitor. Up to 45 in total. Requires 'Manage clients'.",
    examples: ["Add Strava as a column to Northwind's competitor table."],
  },
  {
    name: "rename_comparison_column",
    blurb:
      "Rename a column, set its subtitle (e.g. a price), or feature it as the recommended plan or the client's own product. Requires 'Manage clients'.",
    examples: ["Feature the Premium column and give it the subtitle £6.99/mo."],
  },
  {
    name: "remove_comparison_column",
    blurb: "Remove a column, and every cell under it, from a comparison table. Requires 'Manage clients'.",
    examples: ["Drop Competitor B from the table."],
  },
  {
    name: "add_comparison_rows",
    blurb:
      "Add features or group headings to a comparison table, with what each column includes. Requires 'Manage clients'.",
    examples: ["Add 'Offline mode' — yes on Pro, partial on Premium, no on Free."],
  },
  {
    name: "set_comparison_cells",
    blurb:
      "Set many cells at once — yes, no, partial, blank, or a short value like '£9/mo'. All-or-nothing: one unknown row or column refuses the batch. Requires 'Manage clients'.",
    examples: ["Mark Apple Watch support as yes for Northwind and Peloton, no for the rest."],
  },
  {
    name: "delete_comparison",
    blurb: "Delete a comparison table from a client's wiki. Requires 'Manage clients'.",
    examples: ["Delete the old v1 plans table from Speakify's wiki."],
  },
  {
    name: "enable_wiki_section",
    blurb:
      "Switch one of a client's optional wiki sections on or off — comparisons, Pages, board, charts, running costs, estimates, delivery, support, RoundUp, meetings, platforms, metrics, Launchpad, Requests, Updates, Resources, monitors, Code Handover. Content is kept when off. Requires 'Manage clients'.",
    examples: ["Turn on the Comparisons section for Speakify.", "Switch on Launchpad and Requests for Campfire."],
  },
  {
    name: "add_changelog_entry",
    blurb:
      "Add a release note to a client's Changelog, which makes the section appear. Pending entries ask the client to approve, as in the app. Developer or above.",
    examples: ["Add 1.4.0 \"Trends feed and Rising Creators\" to Campfire's changelog for web."],
  },
  {
    name: "list_wiki",
    blurb:
      "Overview of a client's wiki — which pages exist, which of the 11 page types are still empty, section counts (changelog, monitors, docs, requests, team), and its free-text Pages.",
    examples: ["What's on Big Wedge's wiki?", "Which wiki pages does Speakify still need?"],
  },
  {
    name: "get_wiki_page",
    blurb:
      "Read the full content of one wiki page (runbook, architecture, API docs, app-store listing, etc.).",
    examples: ["Show me Big Wedge's runbook.", "Read Speakify's architecture page."],
  },
  {
    name: "get_text_page",
    blurb:
      "Read one of a client wiki's free-text Pages (FAQs, descriptions, sources of truth), by id or title. Says when a page is team-only.",
    examples: ["What does Big Wedge's FAQ page say?", "Read Campfire's Sources of truth page."],
  },
  {
    name: "upsert_wiki_page",
    blurb:
      "Create or update ANY of the 11 wiki page types (IA guide, dev/API guide, API docs, architecture, runbook, data model, app-store iOS/Android/Firestick, system status, custom). Requires 'Manage clients'.",
    examples: [
      "Write a runbook for Big Wedge covering deploys and rollbacks.",
      "Draft Speakify's iOS App Store listing page.",
    ],
  },
  {
    name: "delete_wiki_page",
    blurb:
      "Remove a wiki page and hide its sidebar section until re-added. Requires 'Manage clients'.",
    examples: ["Delete the data-model page from Big Wedge's wiki."],
  },
  {
    name: "add_monitor",
    blurb:
      "Add an uptime monitor (HTTP, TCP or a job heartbeat) to a client's Monitors, in production, staging, development or testing; runs an immediate probe. Only production shows to the client. Requires 'Manage clients'.",
    examples: [
      "Monitor bigwedge.golf every 5 minutes.",
      "Add Fellas' staging API as a staging monitor.",
      "Add a heartbeat for Big Wedge's nightly course import.",
    ],
  },
  {
    name: "list_monitors",
    blurb: "List a client wiki's uptime monitors — environment, status, latency, and uptime % (24h/7d/30d).",
    examples: ["Is Big Wedge up?", "Show me Speakify's monitor uptime this week."],
  },
  {
    name: "summarise_monitors",
    blurb:
      "Summarise every client's monitors at once: the headline, what's down or slow and why, open incidents, and who isn't monitored. Filter by environment. Requires 'Monitors'.",
    examples: ["Is anything down right now?", "Summarise all monitors.", "How's staging looking across clients?"],
  },
  {
    name: "update_monitor",
    blurb:
      "Change a monitor: name, address, environment, pause/resume, interval, checks, or a maintenance window. Requires 'Manage clients'.",
    examples: ["Move Fellas' 'API' monitor to staging.", "Put Big Wedge's API in maintenance for 2 hours."],
  },
  {
    name: "check_monitor",
    blurb: "Check one monitor right now and return its fresh status. Requires 'Manage clients'.",
    examples: ["Check Northwind's website now."],
  },
  {
    name: "delete_monitor",
    blurb: "Remove a monitor and its history (to pause instead, use update_monitor). Requires 'Manage clients'.",
    examples: ["Remove the old staging monitor from Speakify."],
  },
  {
    name: "list_monitor_incidents",
    blurb: "List open uptime incidents across every client, or one client's including recently resolved ones.",
    examples: ["What incidents are open?", "Show Fellas' incidents from this month."],
  },
  {
    name: "update_monitor_incident",
    blurb:
      "Acknowledge an incident, or post an update (shown to the client unless kept internal); 'resolved' closes it.",
    examples: ["Acknowledge the Big Wedge API incident.", "Tell Fellas we've identified the cause and are deploying a fix."],
  },
  {
    name: "get_client",
    blurb:
      "Open one client's profile — contact, website, active devs, who's on its team, links, and counts. Financials show only if you can see them; never returns bank or credentials.",
    examples: ["Give me the rundown on Big Wedge.", "Who's working on Speakify and what's the drive link?"],
  },
  {
    name: "list_conversations",
    blurb:
      "List a Care client's support conversations (subject, customer, status, priority, sentiment). Requires the 'Manage Care' permission.",
    examples: ["What's open in Care for Fellas?", "Show me urgent conversations for Big Wedge."],
  },
  {
    name: "list_tasks",
    blurb: "List tasks. Filter by client, status, or assignee.",
    examples: [
      "What's on Speakify's board?",
      "Show me all tasks in DOING status.",
      "What tasks are assigned to Harry?",
    ],
  },
  {
    name: "create_task",
    blurb:
      "Create a task on a client's board, with any of its fields: status, priority, assignees, due date, category, release, project, label, or as a subtask of another task. Defaults to BACKLOG / MEDIUM priority.",
    examples: [
      "Create a task on Big Wedge: 'review onboarding copy', priority high.",
      "Add a TODO to Speakify called 'audit the analytics pipeline' in the Build category, due Friday.",
      "Add a subtask 'write the copy' under the onboarding task.",
    ],
  },
  {
    name: "update_task",
    blurb:
      "Update any field of an existing task: status, priority, assignees, due date, category, release, project, label, blocked, archived. '' clears a field. Respects client scoping.",
    examples: [
      "Mark task abc123 as done.",
      "Assign the onboarding task to Harry and move its due date to 12 December.",
      "Archive the old analytics task.",
    ],
  },
  {
    name: "list_releases",
    blurb: "List a client's releases (version, name, dates and progress) in release order.",
    examples: ["What releases does Big Wedge have?", "How far along is v2.0.0?"],
  },
  {
    name: "create_release",
    blurb: "Add a release to a client, with optional start and end dates. Put tasks in it with create_task or update_task.",
    examples: ["Add release v2.1.0 'Q1 Social' to Big Wedge, 5–19 January.", "Put the onboarding task in v2.1.0."],
  },
  {
    name: "list_projects",
    blurb:
      "List a client's projects with their dates and how far the work has got. Budget against spend shows only for people who can see client financials.",
    examples: ["What projects does Northwind have?", "Is the platform build on budget?"],
  },
  {
    name: "create_project",
    blurb:
      "Add a project to a client, optionally linked to the accepted proposal it came from, which sets its budget. Requires 'Manage clients'.",
    examples: ["Add a project 'Members app, phase 2' to Northwind starting 1 December, from the accepted SOW."],
  },
  {
    name: "sheets_to_board_plan",
    blurb:
      "Dry run of moving a client's old wiki Sheets onto their Board: each row becomes a card in a list named after its sheet, with every cell carried. Writes nothing. Requires 'Manage clients'.",
    examples: ["What would moving Big Wedge's sheets onto the board do?"],
  },
  {
    name: "sheets_to_board_apply",
    blurb:
      "Move a client's old wiki Sheets onto their Board as the dry run described, screenshots included. Only creates and links; a re-run does only what's left. Requires 'Manage clients'.",
    examples: ["Move Big Wedge's sheets onto the board."],
  },
  {
    name: "forge_import_plan",
    blurb: "Dry run of importing a client's plan from their planning tool (Big Wedge's Forge board). Writes nothing. Admins only.",
    examples: ["Show me the dry run of Big Wedge's import.", "What would the Wedge import create?"],
  },
  {
    name: "forge_import_apply",
    blurb: "Run that import once its dry run has been approved. Only creates and links; never deletes or moves a task. Admins only.",
    examples: ["Run the Big Wedge import with these decisions."],
  },
  {
    name: "list_members",
    blurb:
      "List Gitwork workspace members. Useful for finding the user id Claude needs when assigning tasks.",
    examples: ["Who's in the workspace?", "Find Harry's user id."],
  },
  {
    name: "whoami",
    blurb:
      "Tells Claude which Foundry account it's acting as, your role, and what you're allowed to do. Handy so 'assign it to me' just works.",
    examples: ["Who am I in Foundry?", "What can I do here?"],
  },
  {
    name: "get_task",
    blurb:
      "Open one task in full — description, acceptance criteria, subtasks, and the comment thread.",
    examples: ["Show me the full detail of that onboarding task.", "What are the acceptance criteria on task abc123?"],
  },
  {
    name: "comment_task",
    blurb:
      "Add a note or comment to a task's thread (you can @mention teammates).",
    examples: ["Comment on task abc123: 'blocked on design sign-off'.", "Leave a note on the analytics task @Harry to review."],
  },
  {
    name: "delete_task",
    blurb: "Delete a task for good, with its subtasks and comments. To keep it but take it off the board, archive it instead.",
    examples: ["Delete the duplicate 'audit analytics' task."],
  },
  {
    name: "move_task",
    blurb: "Move a task to a status or to one of the client's own board columns (like 'QA'), at the top or bottom.",
    examples: ["Move the onboarding task into QA.", "Put task abc123 at the bottom of In review."],
  },
  {
    name: "bulk_update_tasks",
    blurb: "Make the same change to many tasks at once: status, priority, assignees, due date, category, release, or archive.",
    examples: ["Move every Build task that's done into release v2.1.0.", "Archive these six tasks."],
  },
  {
    name: "list_task_categories",
    blurb: "List a client's task categories: the rows of their Timeline, with dates, task counts and progress.",
    examples: ["What categories does Campfire's timeline have?"],
  },
  {
    name: "create_task_category",
    blurb: "Add a task category (a Timeline row) to a client, with optional start and end dates.",
    examples: ["Add a 'Launch' category to Campfire, 5 to 19 January."],
  },
  {
    name: "update_task_category",
    blurb: "Rename a task category or change its description, dates or colour.",
    examples: ["Rename Campfire's 'Build' category to 'Build: phase 1' and end it on 20 December."],
  },
  {
    name: "delete_task_category",
    blurb: "Delete a task category. Its tasks are kept, uncategorised.",
    examples: ["Delete the empty 'Misc' category on Campfire."],
  },
  {
    name: "update_release",
    blurb: "Change a release's version, name or dates, or hide it from the Board Timeline.",
    examples: ["Move v2.1.0 to start on 12 January.", "Hide v1.9.0 from Big Wedge's timeline."],
  },
  {
    name: "delete_release",
    blurb: "Delete a release. Its tasks are kept, out of any release.",
    examples: ["Delete the duplicate v2.0.1 release."],
  },
  {
    name: "find_meetings",
    blurb:
      "Search Scribe meeting notes for a client. Returns titles, dates, AI summary, decisions, and action items.",
    examples: [
      "What did we agree with Speakify last week?",
      "Show me decisions from the Big Wedge kickoff call.",
      "Search After Desk meetings for 'onboarding'.",
    ],
  },
  {
    name: "move_meeting",
    blurb: "File a Scribe meeting under a different client (or none) when it landed in the wrong place.",
    examples: ["Kernel's July check-in is filed under Gitwork: move it to Kernel."],
  },
  {
    name: "add_to_client_team",
    blurb:
      "Put a member on a client's team, so they can work on it and Dispatch counts them. Optionally list them as a lead on its wiki header. Requires 'Manage clients'.",
    examples: ["Add Hassaan to Wedge's team.", "Put Harry on Kernel's team and its wiki header."],
  },
  {
    name: "remove_from_client_team",
    blurb: "Take a member off a client's team and its wiki header. Requires 'Manage clients'.",
    examples: ["Take Nasir off Speakify's team."],
  },
  {
    name: "end_placement",
    blurb: "End a developer's placement on a client from today; their history stays. Requires 'Manage Code'.",
    examples: ["End Abdullah's placement on KitFlare."],
  },
  {
    name: "create_document",
    blurb:
      "Create a new document (proposal, SOW, SLA, NDA, etc.) as DRAFT with default sections. Requires the 'Manage documents' permission.",
    examples: [
      "Create a new proposal called 'Speakify Phase 2' for Speakify.",
      "Start an SOW titled 'Big Wedge analytics revamp' for Big Wedge.",
    ],
  },
  {
    name: "update_document",
    blurb:
      "Fill in or edit a document's content — title, status, summary, and section bodies. Requires the 'Manage documents' permission.",
    examples: [
      "Draft the scope and pricing sections of that Speakify proposal.",
      "Mark the Big Wedge SOW as SENT.",
    ],
  },
  {
    name: "list_documents",
    blurb:
      "List documents (proposals, SOWs, contracts, …). Filter by client, type, status, or search. Only shows the document types your role can see.",
    examples: [
      "What proposals are out for Speakify?",
      "Show me every document in DRAFT.",
    ],
  },
  {
    name: "get_document",
    blurb:
      "Read one document in full — its sections and their content, status, client, and whether it has been shared, signed or exported.",
    examples: ["Read me the scope section of the Speakify proposal.", "What's in the Big Wedge SOW?"],
  },
  {
    name: "set_press_content",
    blurb:
      "Write the body of a Press (Word) document from markdown — headings, paragraphs, bullets and emphasis. The Gitwork cover, header and footer are kept. Requires the 'Manage documents' permission.",
    examples: [
      "Write up the handover notes in that Press document.",
      "Replace the body of the Big Wedge review with these findings.",
    ],
  },
  {
    name: "set_grid_content",
    blurb:
      "Write the contents of a Grid spreadsheet — rows of values per sheet, formulas included. Replaces the whole workbook. Requires the 'Manage documents' permission.",
    examples: [
      "Put last quarter's hours into that Grid, one row per developer.",
      "Build me a Grid budget with a SUM row at the bottom.",
    ],
  },
  {
    name: "share_document",
    blurb:
      "Turn a document's client share link on or off. The link is a credential — anyone holding it can read the document. Requires the 'Manage documents' permission.",
    examples: ["Share the Speakify proposal and give me the link.", "Revoke the share on that SOW."],
  },
  {
    name: "export_document",
    blurb:
      "Export a document as a PDF or for print, or mint its share link. Requires the 'Manage documents' permission.",
    examples: ["Export the Big Wedge proposal as a PDF."],
  },
  {
    name: "get_document_analytics",
    blurb:
      "How a shared document has actually been read — views, unique visitors, total time, and which sections held attention.",
    examples: ["Has Speakify opened the proposal yet?", "Which sections did they spend longest on?"],
  },
  {
    name: "list_signature_requests",
    blurb: "Who has been asked to sign a document and who has. Read-only — sending for signature is still done in Docs.",
    examples: ["Who still needs to sign the Big Wedge MSA?"],
  },
  {
    name: "delete_document",
    blurb:
      "Permanently delete a document and its history. Cannot be undone, and a signed, executed document is refused. Requires the 'Manage documents' permission.",
    examples: ["Delete that duplicate draft proposal."],
  },
  {
    name: "pulse_scan",
    blurb:
      "Run a Pulse production-readiness + security scan on a URL or GitHub repo and get a compact verdict — health score, confirmed issues, security/TLS/accessibility grades, and top fixes. Add a client to also save it as a full in-app scan on that client. Requires the 'Manage Pulse' permission.",
    examples: [
      "Run a Pulse scan on https://speakify.com and summarise the risks.",
      "Scan the Git-Dann/Fellas-AndroidMobileApp repo and save it to Fellas Loaded.",
      "Is app.bigwedge.golf ready to ship? Scan it for EU + UK.",
    ],
  },
  {
    name: "pulse_scan_result",
    blurb:
      "Fetch the verdict for an existing Pulse scan by its id — handy to pull an in-app scan's findings into a chat.",
    examples: ["Summarise Pulse scan clx123 for me."],
  },
  {
    name: "list_pulse_scans",
    blurb:
      "List recent Pulse scans (score, status, date), optionally for one client. Requires the 'Manage Pulse' permission.",
    examples: ["What Pulse scans have we run for Big Wedge?", "Show me the latest scans and their scores."],
  },
];

export function McpToolsCatalog({ variant }: { variant: "admin" | "user" }) {
  return (
    <div className="space-y-3">
      <p className="text-sm text-[var(--text-2)]">
        {variant === "admin"
          ? "When enabled, every connected user can use these tools — each call is bound by that user's existing Foundry permissions, so Claude can't exceed what the user can do signed in."
          : "Once Claude is connected, try asking it to do any of these. Every call runs as you and respects your existing permissions."}
      </p>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {TOOLS.map((tool) => (
          <div
            key={tool.name}
            className="rounded-md border border-[var(--border-1)] bg-[var(--surface-1)] px-4 py-3"
          >
            <code className="font-mono text-[11px] uppercase tracking-wide text-[var(--text-1)]">
              {tool.name}
            </code>
            <p className="mt-1.5 text-sm leading-snug text-[var(--text-2)]">{tool.blurb}</p>
            {variant === "user" && tool.examples.length > 0 ? (
              <ul className="mt-2 space-y-0.5 border-t border-[var(--border-1)] pt-2">
                {tool.examples.map((ex) => (
                  <li
                    key={ex}
                    className="text-[12px] italic leading-snug text-[var(--text-3)] before:mr-1 before:content-['›']"
                  >
                    “{ex}”
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}
