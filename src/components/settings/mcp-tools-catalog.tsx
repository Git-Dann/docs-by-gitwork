// What Claude can do in Foundry, as Settings → MCP shows it: a searchable list grouped by area,
// one line per tool, with examples to try when a row is opened.
//
// The source of truth is the tool registry (src/server/mcp/handler.ts and its *-tools.ts modules).
// The copy here is deliberately separate: these are user-facing words, not API metadata. Keep the
// list in step with the registry; src/server/mcp/__tests__/tool-catalog-parity.test.ts fails when
// they disagree. Areas and plain names are derived from each tool's name (./mcp/tool-areas.ts).

"use client";

import { useMemo, useState } from "react";
import { ChevronRightIcon } from "@heroicons/react/24/outline";
import { cn } from "@/lib/format";
import { OTHER_AREA, TOOL_AREAS, areaOf, splitBlurb, toolTitle, type ToolArea } from "@/components/settings/mcp/tool-areas";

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
    name: "list_client_work",
    blurb: "What's late, waiting on the client, answered by them, stuck or due this week, across every client you can open and whichever tool it's planned in.",
    examples: ["What's late across every client?", "Which clients are we waiting on, and for what?"],
  },
  {
    name: "list_integrations",
    blurb: "A client's connected tools (Jira, Linear, GitHub, Trello, Asana, ClickUp, a data feed, the AI collector): status, last sync, and what's waiting for review. Admins only.",
    examples: ["Is Acme's Linear still syncing?", "What's waiting for review from Acme's tools?"],
  },
  {
    name: "create_integration_link",
    blurb: "Make the link a client opens to connect one of their tools to their board. Nothing is sent to them. Admins only.",
    examples: ["Make a link for Acme to connect their Trello."],
  },
  {
    name: "sync_integration",
    blurb: "Sync one of a client's tools now, rather than on the five-minute schedule. Admins only.",
    examples: ["Sync Acme's ClickUp now."],
  },
  {
    name: "collect_work_items",
    blurb: "Send the AI to read links or pasted text and bring back the work it finds, for you to check before anything goes on the board. Uses AI budget. Admins only.",
    examples: ["Go through this roadmap page and bring back the work for Acme.", "Pull the to-dos for Acme out of this email."],
  },
  {
    name: "list_integration_reviews",
    blurb: "Items waiting for someone to say whether they're new or already on the board. Admins only.",
    examples: ["Show me what the collector found for Acme."],
  },
  {
    name: "decide_integration_reviews",
    blurb: "Link waiting items to cards, make new cards, or skip them. Admins only.",
    examples: ["Add the first three and skip the rest."],
  },
  {
    name: "disconnect_integration",
    blurb: "Stop a client's tool syncing and delete its key. The cards stay. Admins only.",
    examples: ["Disconnect Acme's old Trello board."],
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
    name: "list_leave",
    blurb:
      "List leave: your own, one person's, or everyone's whose leave you look after. Filter by status and dates. Approvers and HR see other people's.",
    examples: ["What leave have I booked this year?", "Show me everyone's pending leave.", "Is Harry off any time in January?"],
  },
  {
    name: "get_leave_allowance",
    blurb:
      "Someone's holiday allowance for their current holiday year: allocated, used, pending and left. Yours, or anyone's you look after.",
    examples: ["How many days holiday do I have left?", "What's Siân's allowance this year?"],
  },
  {
    name: "request_leave",
    blurb:
      "Book leave (annual, sick, unpaid or other) with half days and a reason. Weekends and public holidays don't count. An approver can book it for someone else and approve it at once.",
    examples: ["Book me annual leave 29–31 December.", "Book Harry a half day on Friday afternoon and approve it."],
  },
  {
    name: "update_leave",
    blurb: "Change a leave request's dates, type, half days, reason or whether it counts. Your own while pending; approvers can amend anyone's.",
    examples: ["Move my leave on the 24th to the 23rd.", "That sick day shouldn't count towards the allowance."],
  },
  {
    name: "cancel_leave",
    blurb: "Cancel a leave request, pending or approved. The days go back and it comes off the calendar.",
    examples: ["Cancel my half day on 11 November."],
  },
  {
    name: "decide_leave",
    blurb: "Approve or reject a pending leave request, with a note. Approvers only; the person is told.",
    examples: ["Approve Harry's leave for next week.", "Reject that request: we're short that week."],
  },
  {
    name: "set_leave_allowance",
    blurb: "Set someone's days of holiday a year, or put them back on the business default. Approvers and HR.",
    examples: ["Siân gets 25 days a year from now on.", "Put Harry back on the default allowance."],
  },
  {
    name: "get_team_calendar",
    blurb: "Who's off and which public holidays fall when, for a month or a single day.",
    examples: ["Who's off on Friday?", "Is anyone away the week of the 12th?", "What bank holidays are in December?"],
  },
  {
    name: "list_staff",
    blurb:
      "The people roster: job title, department, employment type, start date, manager and clients. Employees only, or contractors and developers. Never personal details.",
    examples: ["List our employees.", "Who are our contractors?", "Who reports to Harry?"],
  },
  {
    name: "get_staff_record",
    blurb:
      "One person's Staff record, and for HR their employment details. Date of birth, address, NI and ID numbers and emergency contacts never leave the Staff page.",
    examples: ["When did Siân start?", "When does Harry's probation end?"],
  },
  {
    name: "update_staff_record",
    blurb: "Change someone's job title, department, employment type, start date, manager, preferred name or pronouns. HR or whoever edits staff records.",
    examples: ["Harry's job title is now Head of Delivery.", "Set Siân's start date to 1 March 2025."],
  },
  {
    name: "update_employment",
    blurb: "Change someone's contract end, probation end, notice period or days a week. HR only, and written to their HR access log.",
    examples: ["Harry's probation ends on 31 January.", "Siân works four days a week."],
  },
  {
    name: "list_staff_documents",
    blurb: "Someone's HR documents: what's on file, asked for, required and missing, with expiry dates. Titles only; files open on the Staff page.",
    examples: ["What documents are we missing for Harry?", "Whose right to work expires soon?"],
  },
  {
    name: "request_staff_document",
    blurb: "Ask someone for an HR document, with a note. It shows on their profile and in Backstage until they add it. HR only.",
    examples: ["Ask Harry for his signed contract.", "Ask Siân for a copy of her right to work."],
  },
  {
    name: "get_hr_overview",
    blurb: "HR's reminders: contracts, probations, supplier renewals and right to work in the next 60 days, and records missing details. HR only.",
    examples: ["What does HR need to deal with this month?", "Which records are missing details?"],
  },
  {
    name: "get_leave_request",
    blurb: "One leave request in full: dates, working days, status, reason and who decided it.",
    examples: ["Show me the details of Harry's December leave request"],
  },
  {
    name: "list_absences",
    blurb: "Who's out today, or across a month: away, ill, working from home or at an appointment, with any cover arranged.",
    examples: ["Who's out today?", "Who was off ill in November?"],
  },
  {
    name: "mark_absence",
    blurb: "Mark someone away, ill, working from home or at an appointment, for a day or a run of days, and arrange a developer to cover a client.",
    examples: ["Mark me WFH tomorrow", "Hamza is ill today, Waqar covers Big Wedge"],
  },
  {
    name: "end_absence_cover",
    blurb: "End a cover early, so the work goes back to the person who was out.",
    examples: ["Hamza's back, end his cover"],
  },
  {
    name: "delete_absence",
    blurb: "Remove an absence marked by mistake, undoing any cover.",
    examples: ["Delete the absence I marked for Harry today"],
  },
  {
    name: "list_cover_options",
    blurb: "The clients someone has open work on, to arrange cover while they're out.",
    examples: ["Which clients would need cover if Waqar is off?"],
  },
  {
    name: "list_client_covers",
    blurb: "The covers running on a client right now.",
    examples: ["Is anyone covering on Pollen this week?"],
  },
  {
    name: "list_expenses",
    blurb: "Expense claims, your own or everyone's if you review them, by status, with totals.",
    examples: ["What expenses are waiting for review?", "How much has Siân claimed this year?"],
  },
  {
    name: "get_expense",
    blurb: "One expense claim in full.",
    examples: ["Show me that train fare claim"],
  },
  {
    name: "submit_expense",
    blurb: "Claim an expense: amount, currency, category, date, vendor and notes. The receipt goes on in Backstage.",
    examples: ["Claim £42.50 for the train to London today, travel"],
  },
  {
    name: "update_expense",
    blurb: "Change an expense claim before it's reviewed.",
    examples: ["Change my last claim to £45"],
  },
  {
    name: "delete_expense",
    blurb: "Withdraw an expense claim before it's reviewed.",
    examples: ["Withdraw my duplicate software claim"],
  },
  {
    name: "review_expense",
    blurb: "Approve, reject or mark an expense claim as reimbursed, with a note.",
    examples: ["Approve Siân's train fare", "Mark Dan's laptop claim as reimbursed"],
  },
  {
    name: "get_staffing_alerts",
    blurb: "Leave coming up, public holidays and who they affect, and days when several people are off at once.",
    examples: ["Any staffing clashes in the next month?"],
  },
  {
    name: "set_leave_approver",
    blurb: "Let someone approve leave, or take it away. Admins only.",
    examples: ["Let Siân approve leave"],
  },
  {
    name: "get_availability_digest",
    blurb: "Which Slack channel gets the morning post of who's off today.",
    examples: ["Where does the who's-off post go?"],
  },
  {
    name: "set_availability_digest",
    blurb: "Choose the Slack channel for the morning who's-off post, or turn it off. Admins only.",
    examples: ["Send the who's-off post to #general"],
  },
  {
    name: "get_delivery_timeline",
    blurb: "What each client is working on across a month: feature blocks with progress, and milestones. Admins only.",
    examples: ["What's every client delivering in January?"],
  },
  {
    name: "list_calendar_connections",
    blurb: "Whose Google Calendar can be overlaid on the team calendar.",
    examples: ["Whose calendars can I see?"],
  },
  {
    name: "get_calendar_events",
    blurb: "Events from connected Google Calendars for a month, by person.",
    examples: ["What's on Harry's calendar this month?"],
  },
  {
    name: "get_public_holidays",
    blurb: "Public holidays for a country, or the team's countries, over a year or dates.",
    examples: ["What are the UK bank holidays next year?", "Any holidays in Pakistan in March?"],
  },
  {
    name: "create_staff_record",
    blurb: "Add someone to Staff, link a record to a login, or make your own.",
    examples: ["Add Jo Smith to Staff as a contractor starting 5 January"],
  },
  {
    name: "archive_staff_record",
    blurb: "Archive the record of someone who has left, or bring it back.",
    examples: ["Archive the old record for the summer intern"],
  },
  {
    name: "merge_staff_records",
    blurb: "Merge two Staff records for the same person into one.",
    examples: ["Merge the two Shahab records"],
  },
  {
    name: "delete_staff_record",
    blurb: "Delete a Staff record made by mistake (refused for anyone with history).",
    examples: ["Delete the duplicate record for Waqar with no login"],
  },
  {
    name: "get_staff_activity",
    blurb: "What someone has been doing: tasks completed, placements, upcoming leave and allowance.",
    examples: ["What has Hassaan worked on this quarter?"],
  },
  {
    name: "get_staff_access_log",
    blurb: "Who looked at someone's personal details and what changed, by field. HR only.",
    examples: ["Who has looked at Dan's personal details?"],
  },
  {
    name: "add_staff_document_link",
    blurb: "Put a Google Drive document on someone's record, with expiry and visibility. HR only.",
    examples: ["Add Dan's contract from this Drive link"],
  },
  {
    name: "update_staff_document",
    blurb: "Accept or send back an upload, or change a document's title, expiry or visibility. HR only.",
    examples: ["Accept Harry's right to work upload"],
  },
  {
    name: "delete_staff_document",
    blurb: "Delete a document from someone's record. HR only.",
    examples: ["Delete the old NDA on Waqar's record"],
  },
  {
    name: "retry_staff_document_drive_copy",
    blurb: "Retry copying a document to Google Drive. HR only.",
    examples: ["Retry the Drive copy that failed"],
  },
  {
    name: "get_staff_document_settings",
    blurb: "Which document types people upload themselves, and whether files copy to Drive. HR only.",
    examples: ["Can people upload their own fit notes?"],
  },
  {
    name: "update_staff_document_settings",
    blurb: "Change which document types people upload themselves, and the Drive copy. HR only.",
    examples: ["Let people upload their own certificates"],
  },
  {
    name: "list_suppliers",
    blurb: "The companies people are supplied through, with renewals and headcount. HR only.",
    examples: ["When does our supplier agreement renew?"],
  },
  {
    name: "create_supplier",
    blurb: "Add a supplier company. HR only.",
    examples: ["Add Acme Dev Ltd as a supplier in Pakistan"],
  },
  {
    name: "update_supplier",
    blurb: "Change a supplier's details, or archive it. HR only.",
    examples: ["Set the supplier agreement renewal to 1 April"],
  },
  {
    name: "get_public_profile",
    blurb: "Someone's public profile page: what it says, whether it's live, and what's missing.",
    examples: ["What's missing from my public profile?"],
  },
  {
    name: "update_public_profile",
    blurb: "Edit a public profile page: headline, bio, links, achievements, testimonials.",
    examples: ["Update my profile headline to Head of Product"],
  },
  {
    name: "unpublish_public_profile",
    blurb: "Take someone's public profile page down.",
    examples: ["Take down the old profile page for the intern"],
  },
  {
    name: "get_my_developer_details",
    blurb: "Your GitHub handle, stacks, location and timezone on Staff.",
    examples: ["What's my GitHub handle on Foundry?"],
  },
  {
    name: "update_my_developer_details",
    blurb: "Fill in your own GitHub handle, stacks, location and timezone.",
    examples: ["Set my timezone to Europe/London"],
  },
  {
    name: "list_studio_options",
    blurb: "What Studio can make: Canvas sizes and templates, fonts, App Screenshots store sizes, devices, layouts, backgrounds and languages, and App Icons shapes and platforms.",
    examples: ["What sizes can Studio make?", "Which Canvas templates are there?"],
  },
  {
    name: "list_studio_brands",
    blurb: "The brands Studio can draw in: your house brand and every client with a design system.",
    examples: ["Which clients can I make Studio designs for?"],
  },
  {
    name: "get_studio_brand",
    blurb: "A client's Studio brand: colours, fonts and weights, logos and background swatches.",
    examples: ["What fonts and colours does Studio use for Wedge?"],
  },
  {
    name: "list_studio_designs",
    blurb: "Saved Studio designs for a client or the house brand: Canvas templates, App Screenshots and App Icons sets.",
    examples: ["What Studio designs do we have for Wedge?", "List every App Icons set"],
  },
  {
    name: "get_studio_design",
    blurb: "One saved Studio design, layer by layer or scene by scene, and the whole design if you ask.",
    examples: ["Show me the layers in the launch post"],
  },
  {
    name: "create_studio_canvas",
    blurb: "Make a Canvas design from a template, in a client's brand and at a size, with your own words. Download it from Studio.",
    examples: ["Make an Instagram post for Wedge announcing the new course finder"],
  },
  {
    name: "add_studio_layer",
    blurb: "Add text, a shape or a picture to a Canvas design.",
    examples: ["Add a 'Download now' line under the headline"],
  },
  {
    name: "update_studio_layer",
    blurb: "Change one layer of a Canvas design: words, font, colour, size, position, picture or order.",
    examples: ["Make the headline bigger and accent-coloured"],
  },
  {
    name: "remove_studio_layer",
    blurb: "Take a layer out of a Canvas design.",
    examples: ["Remove the logo from the quote card"],
  },
  {
    name: "set_studio_background",
    blurb: "Set a Canvas design's background, or an App Screenshots set's (or one scene's).",
    examples: ["Put the launch post on the brand's dark gradient"],
  },
  {
    name: "resize_studio_canvas",
    blurb: "Re-lay a Canvas design at another size, in place or as a copy.",
    examples: ["Make a LinkedIn banner version of the launch post"],
  },
  {
    name: "rebrand_studio_canvas",
    blurb: "Carry a Canvas design onto another client's brand, keeping your words and layout.",
    examples: ["Make a copy of our hiring post in Wedge's brand"],
  },
  {
    name: "check_studio_design",
    blurb: "Studio's checks on a design: brand checks for Canvas, store checks for App Screenshots, artwork and platforms for App Icons.",
    examples: ["Is the launch post on brand?", "Will the App Store accept these screenshots?"],
  },
  {
    name: "create_studio_screenshots",
    blurb: "Make an App Screenshots set: one scene per headline, in the brand, for the store sizes you choose.",
    examples: ["Make App Store screenshots for Wedge with these five headlines"],
  },
  {
    name: "update_studio_screenshots",
    blurb: "Change an App Screenshots set: sizes, device, layout, background, headlines, scenes and the app's own screenshots.",
    examples: ["Switch the set to the Pixel and add a Google Play feature graphic"],
  },
  {
    name: "set_studio_translations",
    blurb: "Write an App Screenshots set's headlines in another store language.",
    examples: ["Add German headlines to the launch screenshots"],
  },
  {
    name: "create_studio_icons",
    blurb: "Make an App Icons set: name, backgrounds, artwork, dark mode and platforms.",
    examples: ["Make an icon set for Wedge from this logo link, iOS and Android"],
  },
  {
    name: "update_studio_icons",
    blurb: "Change an App Icons set's name, backgrounds, artwork, dark mode or platforms.",
    examples: ["Add the web favicons to the Wedge icon set"],
  },
  {
    name: "save_studio_design",
    blurb: "Save a whole Studio design you have written yourself, for any of the three kinds.",
    examples: ["Save this Canvas doc as a template for Wedge"],
  },
  {
    name: "update_studio_design",
    blurb: "Rename a Studio design, or replace what it holds; pictures you leave as [image] are kept.",
    examples: ["Rename the launch post to 'v2 launch'"],
  },
  {
    name: "duplicate_studio_design",
    blurb: "Copy a Studio design, under the same client or another one.",
    examples: ["Copy the icon set to the house brand"],
  },
  {
    name: "delete_studio_design",
    blurb: "Delete a saved Studio design.",
    examples: ["Delete the old v1 screenshots"],
  },
  {
    name: "search_knowledge",
    blurb:
      "Search everything Foundry knows about a client, or every client you can see: meetings, wiki pages, Pages, tasks and documents, by meaning as well as by words. The same search Dispatch uses; prices stay hidden unless you can see costs.",
    examples: [
      "What did we agree with Big Wedge about the loyalty launch?",
      "Have we discussed offline mode with any client?",
      "Why did we decide to drop Android tablets for Pollen?",
    ],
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
    name: "get_client_facts",
    blurb:
      "A client's fact sheet and decisions log: short dated lines pulled from its meetings and request threads, each with its source.",
    examples: ["What have we agreed with Speakify?", "List the decisions on Big Wedge's fact sheet."],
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
      "Create a Press (Word) document as a DRAFT, with the house cover, header and footer, and its body written from markdown if you give one. Invoices, quotes and contracts start from create_press_from_template. Requires the 'Manage documents' permission.",
    examples: [
      "Create a Press document called 'Speakify Phase 2 plan' for Speakify, with this outline.",
      "Start a blank Press document for Big Wedge's analytics revamp.",
    ],
  },
  {
    name: "update_document",
    blurb:
      "Change a document's title, status, summary, labels or client, or archive it by status. Its words are written with set_press_content. Requires the 'Manage documents' permission.",
    examples: ["Mark the Speakify plan as approved.", "Move that draft to Big Wedge."],
  },
  {
    name: "list_documents",
    blurb:
      "List documents: Press (Word) documents, decks and older Blocks ones. Filter by client, type, status, or search. Only shows the document types your role can see.",
    examples: ["What quotes are out for Speakify?", "Show me every document in DRAFT."],
  },
  {
    name: "get_document",
    blurb: "Read one document: its details and, for a Press document, its words as plain text.",
    examples: ["Read me the Speakify plan.", "What does the Big Wedge contract say about payment?"],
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
    name: "share_document",
    blurb:
      "Turn a document's client share link on or off. The link is a credential — anyone holding it can read the document. Requires the 'Manage documents' permission.",
    examples: ["Share the Speakify proposal and give me the link.", "Revoke the share on that SOW."],
  },
  {
    name: "export_document",
    blurb:
      "Get a document's Word file (Press), mint its share link, or, for an older Blocks document, its PDF or print view. Requires the 'Manage documents' permission.",
    examples: ["Give me the Word file of the Big Wedge contract.", "Get the share link for that quote."],
  },
  {
    name: "get_document_analytics",
    blurb:
      "How a shared document has actually been read — views, unique visitors, total time, and which sections held attention.",
    examples: ["Has Speakify opened the proposal yet?", "Which sections did they spend longest on?"],
  },
  {
    name: "list_signature_requests",
    blurb: "Who has been asked to sign a document and who has. Read-only: send_press_for_signature sends one.",
    examples: ["Who still needs to sign the Big Wedge MSA?"],
  },
  {
    name: "delete_document",
    blurb:
      "Permanently delete a document and its history. Cannot be undone, and a signed, executed document is refused. Requires the 'Manage documents' permission.",
    examples: ["Delete that duplicate draft proposal."],
  },
  {
    name: "duplicate_document",
    blurb:
      "Copy a Press document into a new draft with its own number, for the same client or another. Requires the 'Manage documents' permission.",
    examples: ["Copy the Speakify quote for Big Wedge.", "Duplicate that contract as a starting point."],
  },
  {
    name: "archive_document",
    blurb: "Archive a document (it leaves the library, nothing is lost), or bring an archived one back. Requires the 'Manage documents' permission.",
    examples: ["Archive last year's Big Wedge proposals.", "Bring back the archived Speakify NDA."],
  },
  {
    name: "add_document_to_wiki",
    blurb: "Put a document in its client's wiki under Documents (it is shared), or take it out again. Needs permission to manage clients.",
    examples: ["Add the signed contract to Big Wedge's wiki.", "Take the old quote out of Speakify's wiki."],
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
      "Fetch the verdict for an existing Pulse scan by its id — handy to pull an in-app scan's findings into a chat. Ask for the handover to get what the product is, how to run it and what to work on.",
    examples: ["Summarise Pulse scan clx123 for me.", "Get the handover for Pulse scan clx123 and set the project up."],
  },
  {
    name: "list_pulse_scans",
    blurb:
      "List recent Pulse scans (score, status, date), optionally for one client. Requires the 'Manage Pulse' permission.",
    examples: ["What Pulse scans have we run for Big Wedge?", "Show me the latest scans and their scores."],
  },
  {
    name: "list_requests",
    blurb:
      "List a client's wiki Requests, newest first: type and category, status and the stage the client sees, priority, release, who raised it, replies, and the Board task it became. Filter by status, type, release or words.",
    examples: ["What open requests does Big Wedge have?", "Which of Wedge's requests are for v2.0.5?"],
  },
  {
    name: "get_request",
    blurb:
      "Read one request in full: its description, category, release, device and OS, links from the client's tracker, the Board task it became, and every reply. By id or exact title.",
    examples: ["Show me the \"Scores don't save\" request on Big Wedge.", "What has Luke said on that request?"],
  },
  {
    name: "create_request",
    blurb:
      "Raise a request on a client's wiki as the team, attributed to you. Pick one of the client's own categories and it sets the type.",
    examples: ["Raise a bug on Big Wedge: \"Leaderboard shows yesterday's round\".", "Log a design request for Campfire's onboarding."],
  },
  {
    name: "update_request",
    blurb:
      "Change a request's title, description, type, priority, status, label, release or who asked for it. Setting a release moves its Board task too, and the client's tracker is told, as in the app.",
    examples: ["Put Wedge's \"Dark mode\" request in v2.0.5.", "Mark the login request on Campfire as closed."],
  },
  {
    name: "delete_request",
    blurb:
      "Delete a request from a client's wiki for good, with its replies and screenshot. The Board task it became stays.",
    examples: ["Delete the duplicate \"Crash on launch\" request on Big Wedge."],
  },
  {
    name: "comment_request",
    blurb:
      "Reply on a request as the team, in plain text. The client sees it on their wiki and whoever raised it is emailed.",
    examples: ["Reply on Wedge's \"Dark mode\" request: it's in 2.0.5.", "Ask Luke which device the crash happened on."],
  },
  {
    name: "promote_request",
    blurb:
      "Put a request on the client's Board as a Backlog task, carrying its priority, label, release and screenshot, and optionally assign it. Admin or above.",
    examples: ["Promote Wedge's \"Scores don't save\" to the Board and give it to Sam.", "Turn every high-priority bug request on Campfire into tasks."],
  },
  {
    name: "list_request_categories",
    blurb: "List a client's own Requests categories and the type each one behaves as.",
    examples: ["What request categories does Big Wedge use?"],
  },
  {
    name: "list_resources",
    blurb:
      "List a client wiki's Resources: links, uploaded files and Foundry documents. Files show name and size only; Foundry documents show their id, never their share link. Can also list the Foundry documents you could add.",
    examples: ["What's in Big Wedge's Resources?", "Which Foundry docs could I add to Speakify's wiki?"],
  },
  {
    name: "add_resource",
    blurb:
      "Add a link (http(s) only) or a Foundry document to a client's Resources. Adding a document shares it publicly and assigns it to the client if it had none; an unshared document needs 'Share documents'. No file uploads. Gitwork team only.",
    examples: [
      "Add the brand guide Google Doc to Fellas' Resources.",
      "Put the Speakify handover document on their wiki.",
    ],
  },
  {
    name: "update_resource",
    blurb: "Rename a client's resource or change a link's URL. A file's link can't be changed. Gitwork team only.",
    examples: ["Rename 'Brand guide' to 'Brand book' on Fellas' wiki."],
  },
  {
    name: "delete_resource",
    blurb:
      "Remove a resource from a client's Resources. An uploaded file goes with it; a Foundry document stays in Docs and stays shared. Gitwork team only.",
    examples: ["Take the old proposal off Big Wedge's Resources."],
  },
  {
    name: "list_updates",
    blurb:
      "List the weekly updates published to a client's wiki, newest first. Can include the client's week-by-week timeline and what's in progress, up next and waiting on them.",
    examples: ["What updates have we sent Speakify?", "Show me Big Wedge's last few weeks as the client sees them."],
  },
  {
    name: "get_update",
    blurb: "Read one weekly update on a client's wiki in full, by id or by week.",
    examples: ["What did we tell Fellas the week of 30 November?"],
  },
  {
    name: "draft_update",
    blurb:
      "Draft this or last week's update email to a client from their board, releases, requests and meetings. Nothing is sent or saved. AI wording needs AI generation (admin+); otherwise you get the plain version. Gitwork team only.",
    examples: ["Draft this week's update for Big Wedge.", "Write last week's update for Speakify."],
  },
  {
    name: "publish_update",
    blurb:
      "Publish a weekly update to a client's wiki. It shows to the client straight away and replaces any update for that week. Nothing is emailed or posted to Slack. Requires 'Manage clients'.",
    examples: ["Publish that draft to Fellas' wiki."],
  },
  {
    name: "update_update",
    blurb:
      "Edit the subject or body of an update already on a client's wiki. The client sees the change straight away. Nothing is emailed. Requires 'Manage clients'.",
    examples: ["Fix the typo in this week's Big Wedge update."],
  },
  {
    name: "delete_update",
    blurb: "Unpublish a weekly update from a client's wiki. It's archived, not destroyed. Requires 'Manage clients'.",
    examples: ["Take last week's update off Speakify's wiki."],
  },
  {
    name: "list_changelog",
    blurb:
      "List a client's Changelog by version, newest first: each platform's entry, whether it's approved, and who approved it and when.",
    examples: ["What's in Campfire's changelog?", "Which Big Wedge releases are still waiting for approval?"],
  },
  {
    name: "update_changelog_entry",
    blurb:
      "Edit a Changelog entry by id, or by version and platform: version, title, notes, release date or status. Developer or above.",
    examples: ["Change the title of Campfire's 1.4.0 web release to \"Trends feed\".", "Set Speakify's 2.1.0 iOS entry back to pending."],
  },
  {
    name: "approve_changelog_entry",
    blurb:
      "Approve a release on the client's behalf, as a teammate can in the app. You're recorded as the approver and their Slack hears once. A version with no platform approves every platform still waiting. Developer or above.",
    examples: ["Approve Campfire's 1.4.0 release.", "Mark Big Wedge's 3.2.0 Android entry as approved."],
  },
  {
    name: "delete_changelog_entry",
    blurb:
      "Delete a Changelog entry by id, or by version and platform. Can't be undone. Developer or above.",
    examples: ["Delete the duplicate 1.4.0 web entry from Campfire's changelog."],
  },
  {
    name: "upsert_text_page",
    blurb:
      "Write one of a client wiki's free-text Pages in markdown: change one by id or title, or add a new one. teamOnly keeps it off the client's wiki. Developer or above.",
    examples: ["Add an FAQ page to Big Wedge's wiki.", "Update Speakify's \"Sources of truth\" page with the new API links."],
  },
  {
    name: "delete_text_page",
    blurb:
      "Delete one of a client wiki's free-text Pages, by id or title. The team can put it back from the wiki. Developer or above.",
    examples: ["Delete the old onboarding page from Campfire's wiki."],
  },
  {
    name: "update_platform",
    blurb:
      "Change a client's platform by id or name: type, URLs, notes, wiki header, renewal date, extra links. Logins and passwords stay in the app. Requires 'Manage clients'.",
    examples: ["Set Speakify's Vercel staging URL to staging.speakify.app.", "Note that Big Wedge's domain renews on 2027-03-01."],
  },
  {
    name: "remove_platform",
    blurb:
      "Remove a platform from a client, with the logins saved on it. Can't be undone. Requires 'Manage clients'.",
    examples: ["Remove the old Heroku platform from Campfire."],
  },
  {
    name: "update_design",
    blurb:
      "Change a design on a client's Designs card by id or name: its name, link or notes. Requires 'Manage clients'.",
    examples: ["Update the link for Speakify's \"Homepage v2\" design."],
  },
  {
    name: "remove_design",
    blurb:
      "Remove a design from a client's Designs card. Can't be undone. Requires 'Manage clients'.",
    examples: ["Remove the old moodboard from Big Wedge's designs."],
  },
  {
    name: "update_course_request",
    blurb:
      "Change a client's course request by id or course name: status (New, Sent, Added, Rejected), name, country or notes. Requires 'Manage clients'.",
    examples: ["Mark St Andrews as sent for Big Wedge.", "Big Wedge added Pebble Beach: set it to Added."],
  },
  {
    name: "delete_course_request",
    blurb:
      "Delete a client's course request by id or course name. Can't be undone; to decline one, set it to Rejected. Requires 'Manage clients'.",
    examples: ["Delete the duplicate Pebble Beach request from Big Wedge."],
  },
  {
    name: "list_estimates",
    blurb:
      "List a client's Estimates — how long each piece of work takes with 1, 2, 3… developers — with the duration, finish date and contingency the wiki shows for each team size. Says if the section is hidden from the client.",
    examples: ["What estimates does Speakify have?", "How long is the Big Wedge launch with two developers?"],
  },
  {
    name: "get_estimate",
    blurb:
      "One estimate in full: its phases and effort, its assumptions, and the plan for every team size compared, phase by phase with dates.",
    examples: ["Show me the phases of Speakify's MVP estimate.", "When does Build finish with three developers?"],
  },
  {
    name: "create_estimate",
    blurb:
      "Add an estimate to a client's wiki from the phases of the work and their effort in developer-days. The wiki works out every duration and date. Requires 'Manage clients'.",
    examples: ["Add an estimate for Speakify: Discovery 5 days, Build 40 days, Testing 10 days.", "Estimate Fellas' web app for teams of 1 to 3."],
  },
  {
    name: "update_estimate",
    blurb:
      "Change an estimate's title, start date, team sizes, recommended team, coordination, contingency or phases. Only what you pass changes. Requires 'Manage clients'.",
    examples: ["Set the start date on Speakify's MVP estimate to 5 January.", "Add 10 days of QA to the Big Wedge launch estimate."],
  },
  {
    name: "delete_estimate",
    blurb: "Remove one of a client's estimates. Cannot be undone. Requires 'Manage clients'.",
    examples: ["Delete the old Speakify estimate."],
  },
  {
    name: "list_charts",
    blurb:
      "List the charts and diagrams on a client's wiki — bar, pie, Venn and node — with what each holds, and whether the section is shown to the client.",
    examples: ["What charts are on Big Wedge's wiki?"],
  },
  {
    name: "get_chart",
    blurb: "One chart or diagram in full: its values, sets and items, or branches and leaves.",
    examples: ["Show me the platform split chart on Big Wedge's wiki."],
  },
  {
    name: "upsert_chart",
    blurb:
      "Create a bar, pie, Venn or node chart on a client's wiki, or change one. Only what you pass changes. Requires 'Manage clients'.",
    examples: [
      "Add a pie chart of installs to Big Wedge's wiki: iOS 60, Android 40.",
      "Rename the Speakify roadmap diagram to 'Phase 2'.",
    ],
  },
  {
    name: "delete_chart",
    blurb: "Remove a chart or diagram from a client's wiki. Cannot be undone. Requires 'Manage clients'.",
    examples: ["Delete the old sessions chart from Speakify's wiki."],
  },
  {
    name: "get_metrics",
    blurb:
      "A client's own product numbers from their wiki's Metrics section — users, subscriptions, revenue and the rest — with last month's figure, history, which are hidden from the client, the source and how fresh it is.",
    examples: ["How many users did Big Wedge have last month?", "What's Big Wedge's MRR?", "Which metrics are hidden from Fellas?"],
  },
  {
    name: "update_metrics_settings",
    blurb:
      "Turn a client's Metrics section on or off, hide metrics from the client, choose up to 3 for their dashboard, or pick the API Docs endpoint to read. Requires 'Manage clients'.",
    examples: ["Hide the debug count from Big Wedge's metrics.", "Feature users and MRR on Big Wedge's dashboard."],
  },
  {
    name: "refresh_metrics",
    blurb:
      "Read a client's metrics from their source now, as the Refresh button does, and say what was read and what failed. Requires 'Manage clients'.",
    examples: ["Refresh Big Wedge's metrics."],
  },
  {
    name: "get_timeline",
    blurb: "A client's Timeline as stored: its rows with dates and progress, and its milestones.",
    examples: ["What's on Speakify's timeline?", "When is Big Wedge's next milestone?"],
  },
  {
    name: "upsert_milestone",
    blurb: "Add a milestone to a client's Timeline, or move, rename or change one.",
    examples: ["Add a 'Beta' milestone on 1 February to Speakify.", "Move Big Wedge's launch milestone to 15 March."],
  },
  {
    name: "delete_milestone",
    blurb: "Remove a milestone from a client's Timeline. Cannot be undone.",
    examples: ["Delete the old launch milestone from Speakify."],
  },
  {
    name: "get_launchpad",
    blurb:
      "Read a client's Launchpad: each module, its requirements with status, link, note, owner and file names, the questions and their answers, the legal docs' status, and what's still outstanding.",
    examples: ["What are we still waiting on from Campfire?", "Show me Speakify's Launchpad."],
  },
  {
    name: "update_launchpad_item",
    blurb:
      "Move one Launchpad requirement: status (needed, provided, not needed), link, note, or who owns it. Adding a link marks it provided. Requires 'Manage clients'.",
    examples: ["Mark Campfire's Apple Developer account as provided.", "Set Speakify's app icons to not needed, with a note."],
  },
  {
    name: "answer_launchpad_question",
    blurb:
      "Fill in answers to a client's Launchpad questions, by question id or label. Each answer is checked first; if any is wrong, nothing is saved. Requires 'Manage clients'.",
    examples: ["Set Campfire's company name on the Launchpad to Campfire Ltd."],
  },
  {
    name: "add_launchpad_item",
    blurb:
      "Add a requirement to one client's Launchpad (never the template), in one of its modules, with a one-line why/how. Requires 'Manage clients'.",
    examples: ["Add 'Brand photography' to Campfire's Launchpad under Foundations."],
  },
  {
    name: "delete_launchpad_item",
    blurb:
      "Remove a requirement that was added for this client. Template requirements stay; mark one not needed instead. Anything the client sent is kept. Requires 'Manage clients'.",
    examples: ["Remove the 'Brand photography' requirement from Campfire's Launchpad."],
  },
  {
    name: "list_code_modules",
    blurb:
      "List a client's Code Handover modules: whether each is locked, its Master version, what's Live on each line, and its variants. No file contents.",
    examples: ["What code have we handed over to Pollen?"],
  },
  {
    name: "get_code_module",
    blurb:
      "Read one Code Handover module with its variants and versions. Ask for a version to see its files, capped at 20,000 characters a file and 60,000 in all.",
    examples: ["Show me Pollen's Receiver module.", "What's in v1.2 of Pollen's Sender code?"],
  },
  {
    name: "upsert_code_module",
    blurb:
      "Create a Code Handover module, or rename one or change its description. A locked module refuses changes.",
    examples: ["Add a 'Receiver' code module to Pollen's wiki."],
  },
  {
    name: "add_code_version",
    blurb:
      "Add a new version of a Code Handover module, with its files as text, to the Master line or a variant. It becomes Live unless you say not to. A locked module refuses it.",
    examples: ["Add v1.3 of Pollen's Receiver with this sketch.", "Add a version to the Old Trafford variant, not Live yet."],
  },
  {
    name: "update_code_version",
    blurb:
      "Change a Code Handover version's label, notes or files, or mark it Live or Master. The old copy is kept so it can be put back. A locked module refuses it.",
    examples: ["Make v1.2 Master for Pollen's Receiver.", "Make v1.1 Live again on the Sender."],
  },
  {
    name: "create_code_variant",
    blurb:
      "Make a variant of a Code Handover module (e.g. one venue's code) as a full copy of a Master-line version. A locked module refuses it.",
    examples: ["Make an 'Old Trafford' variant of Pollen's Receiver from v1.2."],
  },
  {
    name: "set_code_lock",
    blurb:
      "Lock a Code Handover module so nothing about it can change, or unlock it by typing \"Unlock Code\", as the wiki asks. Both are recorded under your name.",
    examples: ["Lock Pollen's Receiver code.", "Unlock the Sender module: Unlock Code."],
  },
  {
    name: "list_code_versions",
    blurb:
      "A Code Handover module's versions and its history: uploads, edits, Live and Master, locks, variants. Shows which earlier copies can be put back, without sending them.",
    examples: ["What's changed in Pollen's Receiver code?", "Who last edited the Sender?"],
  },
  {
    name: "restore_code_version",
    blurb:
      "Put a Code Handover version back to how it was before an edit. The current copy is kept, so it can be undone. A locked module refuses it.",
    examples: ["Put Receiver v1.2 back to how it was before yesterday's edit."],
  },
  {
    name: "get_golf_data",
    blurb:
      "Read Wedge's Golf Data console summary: status, headline figures, the course backend's numbers, data-quality issues, providers and datasets. Read-only; no credentials, jobs or user data.",
    examples: ["How's Wedge's golf data looking?", "How many courses are missing GPS?"],
  },
  {
    name: "get_design_system",
    blurb:
      "Read a client's design system: colours, typography, spacing, radius, buttons, logo rules and CSS variables, with its status. Never the public share link.",
    examples: ["What fonts and colours does Campfire use?"],
  },
  {
    name: "set_design_system",
    blurb:
      "Save a client's whole design system (the DesignTokens JSON), checked against the same schema Portal uses. Replaces what's there. Requires 'Manage clients'.",
    examples: ["Save this design system JSON to Campfire.", "Change Campfire's primary colour to #E4572E."],
  },
  {
    name: "list_press_templates",
    blurb:
      "The business suite's Press templates: invoices, quotes, contracts, letters and delivery documents, with what each is for. Admins and Super Admins only.",
    examples: ["What business-suite templates do we have?"],
  },
  {
    name: "create_press_from_template",
    blurb:
      "Make a Press document from a business-suite template, filled from the workspace and the client. A quote or an invoice takes priced lines and a VAT rate. Admins and Super Admins only.",
    examples: ["Make Big Wedge an invoice for 5 days at £600.", "Start an NDA for Campfire."],
  },
  {
    name: "create_press_follow_up",
    blurb:
      "Raise the next document from a suite one: invoice a quote, the next invoice, a payment reminder, a receipt or a credit note. Admins and Super Admins only.",
    examples: ["Invoice the Pollen quote.", "Send a reminder for invoice INV-0042."],
  },
  {
    name: "list_invoices",
    blurb:
      "Business-suite invoices with their total, due date and whether they're paid, overdue or due. Admins and Super Admins only.",
    examples: ["Which invoices are overdue?", "What does Big Wedge owe us?"],
  },
  {
    name: "set_invoice_paid",
    blurb:
      "Mark a business-suite invoice paid, or not paid. Admins and Super Admins only.",
    examples: ["Mark INV-0042 paid."],
  },
  {
    name: "read_press_text",
    blurb:
      "Read a Press document's text, its priced lines and totals, and who it asks to sign.",
    examples: ["What does the Campfire SOW say about hosting?"],
  },
  {
    name: "check_press_style",
    blurb:
      "Check a Press document against the house style: em dashes, \"free\", placeholders, taglines and American spellings, each with what to do.",
    examples: ["Check the Big Wedge proposal for house style."],
  },
  {
    name: "append_press_content",
    blurb:
      "Add markdown to the end of a Press document, keeping what's there, a .docx someone opened included. Requires 'Manage documents'.",
    examples: ["Add a next-steps section to the Pollen review."],
  },
  {
    name: "add_press_signature",
    blurb:
      "Add a DocuSeal signature block to the end of a Press document: for the client, for us, or both. Requires 'Manage documents'.",
    examples: ["Add signature fields for both parties to the MSA."],
  },
  {
    name: "set_press_cover",
    blurb:
      "Put a light, dark or simple front cover on a Press document, or swap the one it has. Requires 'Manage documents'.",
    examples: ["Give the handover document the light cover."],
  },
  {
    name: "replace_press_file",
    blurb:
      "Replace a Press document's Word file with a .docx you give, as File → Open does. Requires 'Manage documents'.",
    examples: ["Put this .docx into the Campfire contract."],
  },
  {
    name: "get_press_signing",
    blurb:
      "Who a Press document asks to sign, a suggested signer for each, and the request out now with each signer's status. Requires 'Share documents'.",
    examples: ["Has Campfire signed the MSA yet?"],
  },
  {
    name: "send_press_for_signature",
    blurb:
      "Send a Press document for signature through DocuSeal, one signer per role it asks for. Sending again withdraws the request out now. Requires 'Share documents'.",
    examples: ["Send the MSA to Jo at Campfire to sign, and me for Gitwork."],
  },
  {
    name: "ask_dispatch",
    blurb:
      "Ask Dispatch a question and get its whole answer, its sources and any change it proposes. It answers as you, with your permissions. Admins can ask about the whole company instead of one client.",
    examples: ["Ask Dispatch what's late for Big Wedge.", "Ask Dispatch who is working on Pollen this week.", "Ask Dispatch about the whole company: what's late across every client?"],
  },
  {
    name: "decide_dispatch_action",
    blurb:
      "Confirm or cancel a change Dispatch proposed, such as a task it would create. Nothing changes until you confirm.",
    examples: ["Confirm Dispatch's proposed task."],
  },
  {
    name: "list_dispatch_conversations",
    blurb:
      "Your own Dispatch chats, newest first, optionally for one client.",
    examples: ["What have I asked Dispatch about Campfire?"],
  },
  {
    name: "get_dispatch_conversation",
    blurb:
      "One of your Dispatch chats in full: questions, answers and proposed changes.",
    examples: ["Show me my last Dispatch chat."],
  },
  {
    name: "delete_dispatch_conversation",
    blurb:
      "Delete one of your own Dispatch chats.",
    examples: ["Delete that Dispatch chat."],
  },
  {
    name: "rate_dispatch_answer",
    blurb:
      "Rate one of Dispatch's answers up or down, with a note. The question and answer go to your Super Admins.",
    examples: ["Rate that answer down: it used last year's prices."],
  },
  {
    name: "list_dispatch_memories",
    blurb:
      "What Dispatch remembers about you. Only you see these.",
    examples: ["What does Dispatch remember about me?"],
  },
  {
    name: "remember_for_dispatch",
    blurb:
      "Tell Dispatch something to remember about you for later chats.",
    examples: ["Tell Dispatch I look after Pollen and Campfire."],
  },
  {
    name: "forget_dispatch_memory",
    blurb:
      "Make Dispatch forget one thing it remembers about you.",
    examples: ["Make Dispatch forget that I prefer bullet points."],
  },
  {
    name: "get_dispatch_brief",
    blurb:
      "The brief Dispatch opens on for a client: in progress, late, shipped this week, and questions to ask.",
    examples: ["What's Dispatch's brief for Big Wedge?"],
  },
  {
    name: "draft_task_with_dispatch",
    blurb:
      "Have Dispatch draft a task's description or acceptance criteria from what Foundry knows. Returned, not saved.",
    examples: ["Draft acceptance criteria for the login task."],
  },
  {
    name: "get_dispatch_settings",
    blurb:
      "Dispatch → Settings: whether it's on, the AI budget and spend, what's connected, and the last week in Slack. Super Admins only.",
    examples: ["How much of the Dispatch budget have we used?"],
  },
  {
    name: "update_dispatch_settings",
    blurb:
      "Switch Dispatch on or off for everyone, set its AI budget, and switch knowledge sources off. Never keys. Super Admins only.",
    examples: ["Switch Dispatch on for everyone.", "Set the Dispatch budget to $300."],
  },
  {
    name: "get_dispatch_knowledge",
    blurb:
      "Dispatch's knowledge base: each source, whether it's connected, on and up to date. Super Admins only.",
    examples: ["Is Dispatch reading Slack?"],
  },
  {
    name: "list_dispatch_library",
    blurb:
      "The files and links in Dispatch's library, with who reads each, its client and its weight. Super Admins only.",
    examples: ["What's in Dispatch's library?"],
  },
  {
    name: "get_dispatch_library_file",
    blurb:
      "One library file or link, with the start of the text Dispatch reads from it. Super Admins only.",
    examples: ["What does Dispatch read from the pricing sheet?"],
  },
  {
    name: "add_dispatch_library_link",
    blurb:
      "Add a link to Dispatch's library as a source of truth, for admins or everyone, tied to a client if it's about one. Super Admins only.",
    examples: ["Add our pricing page to Dispatch's library for everyone."],
  },
  {
    name: "update_dispatch_library_file",
    blurb:
      "Change a library file's title, who reads it, its client, its weight (pin, lower, exclude) or group. Super Admins only.",
    examples: ["Pin the pricing sheet in Dispatch's library."],
  },
  {
    name: "refresh_dispatch_library_file",
    blurb:
      "Have Dispatch read a library file again, or re-fetch a link now. Super Admins only.",
    examples: ["Re-read the handbook link in Dispatch's library."],
  },
  {
    name: "delete_dispatch_library_files",
    blurb:
      "Remove files or links from Dispatch's library. Super Admins only.",
    examples: ["Remove the old rate card from Dispatch's library."],
  },
  {
    name: "list_dispatch_reviews",
    blurb:
      "Rated and flagged Dispatch answers to review: to look at, no answer, low confidence, rated down or up, resolved. Super Admins only.",
    examples: ["Which Dispatch answers need reviewing?"],
  },
  {
    name: "get_dispatch_review",
    blurb:
      "One rated answer in full: question, answer, sources, rating and note. Super Admins only.",
    examples: ["Show me that rated-down answer."],
  },
  {
    name: "review_dispatch_answer",
    blurb:
      "Record why an answer went wrong, add a note, and resolve or reopen it. Super Admins only.",
    examples: ["Mark that review outdated and resolved."],
  },
  {
    name: "get_dispatch_tuning",
    blurb:
      "Tune Dispatch: the draft and live vocabulary, answer rules, approved answers, versions and tests. Super Admins only.",
    examples: ["What's unpublished in Tune Dispatch?"],
  },
  {
    name: "set_dispatch_vocabulary",
    blurb:
      "Add or change the words this business uses and what they mean, in the tuning draft. Super Admins only.",
    examples: ["Teach Dispatch that SOW means statement of work."],
  },
  {
    name: "remove_dispatch_vocabulary",
    blurb:
      "Remove terms from Dispatch's vocabulary, in the tuning draft. Super Admins only.",
    examples: ["Remove 'retainer' from Dispatch's vocabulary."],
  },
  {
    name: "set_dispatch_answer_rules",
    blurb:
      "Dispatch's answer rules: cite sources, never guess, flag old facts, be brief, British spelling, and your own rules. Super Admins only.",
    examples: ["Make Dispatch always cite its sources."],
  },
  {
    name: "set_dispatch_approved_answer",
    blurb:
      "Add or change an approved answer: the question and the answer Dispatch should give. Super Admins only.",
    examples: ["Approve this answer for 'what are our payment terms?'."],
  },
  {
    name: "remove_dispatch_approved_answer",
    blurb:
      "Remove an approved answer from the tuning draft. Super Admins only.",
    examples: ["Remove the old approved answer about hosting."],
  },
  {
    name: "publish_dispatch_tuning",
    blurb:
      "Publish the tuning draft so Dispatch uses it in the app and in Slack. Super Admins only.",
    examples: ["Publish Dispatch's tuning with the note 'new vocabulary'."],
  },
  {
    name: "discard_dispatch_tuning",
    blurb:
      "Throw the tuning draft away, back to what's live. Super Admins only.",
    examples: ["Discard the Dispatch tuning draft."],
  },
  {
    name: "restore_dispatch_tuning",
    blurb:
      "Put an earlier published tuning version back into the draft. Super Admins only.",
    examples: ["Put Dispatch's tuning back to version 3."],
  },
  {
    name: "list_dispatch_tests",
    blurb:
      "Dispatch's test questions, with what each answer must and must not include, and the last results. Super Admins only.",
    examples: ["Which Dispatch tests are failing?"],
  },
  {
    name: "create_dispatch_test",
    blurb:
      "Add a test question with phrases the answer must and must not include. Super Admins only.",
    examples: ["Add a test: 'who leads Pollen?' must include Sam."],
  },
  {
    name: "update_dispatch_test",
    blurb:
      "Change a test question. Super Admins only.",
    examples: ["Make the Pollen test also require 'Friday'."],
  },
  {
    name: "delete_dispatch_test",
    blurb:
      "Delete a test question. Super Admins only.",
    examples: ["Delete the old pricing test."],
  },
  {
    name: "run_dispatch_test",
    blurb:
      "Run a test question against the draft or live tuning and see whether it passes. Super Admins only.",
    examples: ["Run the Dispatch tests on the draft."],
  },
];

export const MCP_TOOL_COUNT = TOOLS.length;

type Entry = Tool & { title: string; lead: string; rest: string; haystack: string };

const GROUPS: { area: ToolArea; tools: Entry[] }[] = [...TOOL_AREAS, OTHER_AREA]
  .map((area) => ({
    area,
    tools: TOOLS.filter((t) => areaOf(t.name).id === area.id)
      .map((t): Entry => {
        const title = toolTitle(t.name);
        const { lead, rest } = splitBlurb(t.blurb);
        return {
          ...t,
          title,
          lead,
          rest,
          haystack: [title, t.name.replace(/_/g, " "), area.label, t.blurb, ...t.examples].join(" ").toLowerCase(),
        };
      })
      .sort((a, b) => a.title.localeCompare(b.title)),
  }))
  .filter((g) => g.tools.length > 0);

export function McpToolsCatalog() {
  const [query, setQuery] = useState("");
  const [openAreas, setOpenAreas] = useState<Set<string>>(() => new Set());
  const [openTool, setOpenTool] = useState<string | null>(null);

  const q = query.trim().toLowerCase();
  const searching = q.length > 0;
  const groups = useMemo(() => {
    if (!q) return GROUPS;
    const words = q.split(/\s+/);
    return GROUPS.map((g) => ({ ...g, tools: g.tools.filter((t) => words.every((w) => t.haystack.includes(w))) })).filter(
      (g) => g.tools.length > 0,
    );
  }, [q]);

  const toggleArea = (id: string) =>
    setOpenAreas((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div>
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search, e.g. tasks or monitors"
        aria-label="Search what Claude can do"
        className="app-input w-full text-base sm:max-w-sm sm:text-sm"
      />

      {groups.length === 0 ? (
        <p className="mt-3 text-sm text-[var(--text-3)]">Nothing matches &ldquo;{query.trim()}&rdquo;.</p>
      ) : (
        <ul className="mt-3 border-t border-[var(--border-1)]">
          {groups.map(({ area, tools }) => {
            const open = searching || openAreas.has(area.id);
            const listId = `mcp-area-${area.id}`;
            return (
              <li key={area.id} className="border-b border-[var(--border-1)]">
                {searching ? (
                  <div className="flex items-center gap-2 py-2.5">
                    <span className="flex-1 text-sm font-medium text-[var(--text-1)]">{area.label}</span>
                    <span className="text-[12px] tabular-nums text-[var(--text-3)]">{tools.length}</span>
                  </div>
                ) : (
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={listId}
                    onClick={() => toggleArea(area.id)}
                    className="flex w-full items-center gap-2 py-2.5 text-left"
                  >
                    <ChevronRightIcon
                      aria-hidden
                      className={cn("size-4 shrink-0 text-[var(--text-3)] transition-transform", open && "rotate-90")}
                    />
                    <span className="flex-1 text-sm font-medium text-[var(--text-1)]">{area.label}</span>
                    <span className="text-[12px] tabular-nums text-[var(--text-3)]">{tools.length}</span>
                  </button>
                )}
                {open ? (
                  <ul id={listId} className={cn("pb-2", !searching && "pl-6")}>
                    {tools.map((tool) => (
                      <ToolRow
                        key={tool.name}
                        tool={tool}
                        open={openTool === tool.name}
                        onToggle={() => setOpenTool((cur) => (cur === tool.name ? null : tool.name))}
                      />
                    ))}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function ToolRow({ tool, open, onToggle }: { tool: Entry; open: boolean; onToggle: () => void }) {
  const hasMore = tool.rest.length > 0 || tool.examples.length > 0;
  const line = (
    <span className="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-3">
      <span className="block text-sm text-[var(--text-1)] sm:w-56 sm:shrink-0">{tool.title}</span>
      <span className={cn("block text-[13px] leading-5 text-[var(--text-3)] sm:min-w-0 sm:flex-1", !open && "sm:truncate")}>{tool.lead}</span>
    </span>
  );
  return (
    <li className="border-t border-[var(--border-1)] first:border-t-0">
      {hasMore ? (
        <button type="button" aria-expanded={open} onClick={onToggle} className="flex w-full items-start gap-2 py-2 text-left">
          {line}
          <ChevronRightIcon
            aria-hidden
            className={cn("mt-0.5 size-4 shrink-0 text-[var(--text-3)] transition-transform", open && "rotate-90")}
          />
        </button>
      ) : (
        <div className="flex py-2">{line}</div>
      )}
      {open && hasMore ? (
        <div className="space-y-2 pb-3 pr-6 text-[13px] leading-5 sm:pl-[14.75rem]">
          {tool.rest ? <p className="text-[var(--text-2)]">{tool.rest}</p> : null}
          {tool.examples.length > 0 ? (
            <div>
              <p className="text-[12px] font-medium text-[var(--text-3)]">Try asking</p>
              <ul className="mt-1 space-y-0.5">
                {tool.examples.map((ex) => (
                  <li key={ex} className="text-[var(--text-2)]">
                    &ldquo;{ex}&rdquo;
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
