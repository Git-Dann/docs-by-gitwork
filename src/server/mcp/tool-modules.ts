/**
 * Which workspace module each MCP tool belongs to (CLAUDE.md §270).
 *
 * The middleware checks a workspace's modules for browser sessions only, and the MCP endpoint is
 * one route for every tool, so a business without Pulse could still call `pulse_scan`. Each tool
 * call is checked against this map instead. Gitwork is unrestricted, so nothing changes for it.
 *
 * Almost every tool works on clients, their wikis and tasks, so a tool not listed below belongs to
 * Portal (`clients`). That is the safe default: a new tool is refused to a business without
 * Portal until someone decides otherwise here. The Dispatch tools (§345) are left there on purpose:
 * Dispatch reads Portal, and its own permission needs Portal too.
 */

import { prisma } from "@/lib/prisma";
import { WORKSPACE_MODULES, resolveWorkspaceModules, workspaceHasModule } from "@/lib/workspace-modules";

const TOOLS_BY_MODULE: Record<string, readonly string[]> = {
  pulse: ["list_pulse_scans", "pulse_scan", "pulse_scan_result"],
  proposals: [
    "create_document",
    "delete_document",
    "duplicate_document",
    "archive_document",
    "add_document_to_wiki",
    "export_document",
    "get_document",
    "get_document_analytics",
    "list_documents",
    "list_signature_requests",
    "set_press_content",
    "list_press_templates",
    "create_press_from_template",
    "create_press_follow_up",
    "list_invoices",
    "set_invoice_paid",
    "read_press_text",
    "check_press_style",
    "append_press_content",
    "add_press_signature",
    "set_press_cover",
    "replace_press_file",
    "get_press_signing",
    "send_press_for_signature",
    "share_document",
    "update_document",
  ],
  support: ["list_conversations"],
  // §405: leave and the team calendar are Backstage's; employee records are Staff's (`codeclear`).
  backstage: [
    "list_leave",
    "get_leave_allowance",
    "request_leave",
    "update_leave",
    "cancel_leave",
    "decide_leave",
    "set_leave_allowance",
    "get_team_calendar",
    "get_leave_request",
    "list_absences",
    "mark_absence",
    "end_absence_cover",
    "delete_absence",
    "list_cover_options",
    "list_client_covers",
    "list_expenses",
    "get_expense",
    "submit_expense",
    "update_expense",
    "delete_expense",
    "review_expense",
    "get_staffing_alerts",
    "set_leave_approver",
    "get_availability_digest",
    "set_availability_digest",
    "get_delivery_timeline",
    "list_calendar_connections",
    "get_calendar_events",
    "get_public_holidays",
  ],
  codeclear: [
    "list_staff",
    "get_staff_record",
    "update_staff_record",
    "update_employment",
    "list_staff_documents",
    "request_staff_document",
    "get_hr_overview",
    "create_staff_record",
    "archive_staff_record",
    "merge_staff_records",
    "delete_staff_record",
    "get_staff_activity",
    "get_staff_access_log",
    "add_staff_document_link",
    "update_staff_document",
    "delete_staff_document",
    "retry_staff_document_drive_copy",
    "get_staff_document_settings",
    "update_staff_document_settings",
    "list_suppliers",
    "create_supplier",
    "update_supplier",
    "get_public_profile",
    "update_public_profile",
    "unpublish_public_profile",
    "get_my_developer_details",
    "update_my_developer_details",
  ],
  // §407: Studio sits in Labs (/app/studio, /api/studio).
  labs: [
    "list_studio_options",
    "list_studio_brands",
    "get_studio_brand",
    "list_studio_designs",
    "get_studio_design",
    "create_studio_canvas",
    "add_studio_layer",
    "update_studio_layer",
    "remove_studio_layer",
    "set_studio_background",
    "resize_studio_canvas",
    "rebrand_studio_canvas",
    "check_studio_design",
    "create_studio_screenshots",
    "update_studio_screenshots",
    "set_studio_translations",
    "create_studio_icons",
    "update_studio_icons",
    "save_studio_design",
    "update_studio_design",
    "duplicate_studio_design",
    "delete_studio_design",
  ],
};

/** Shared ground: who you are, and who's in your workspace. */
const SHARED_TOOLS = new Set(["whoami", "list_members"]);

/** The module a tool belongs to, or null for shared ground. */
export function mcpToolModule(name: string): string | null {
  if (SHARED_TOOLS.has(name)) return null;
  for (const [moduleId, names] of Object.entries(TOOLS_BY_MODULE)) {
    if (names.includes(name)) return moduleId;
  }
  return "clients";
}

/** The workspace's modules: null when unrestricted (Gitwork, and every older workspace). */
export async function mcpWorkspaceModules(workspaceId: string): Promise<string[] | null> {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { modulesRestricted: true, enabledModules: true, disabledModules: true },
  });
  return resolveWorkspaceModules(ws);
}

/** Does a workspace with these modules get this tool? */
export function mcpToolAllowed(name: string, modules: readonly string[] | null): boolean {
  const moduleId = mcpToolModule(name);
  return moduleId === null || workspaceHasModule(moduleId, modules);
}

/** What to tell the caller when a tool is refused. */
export function mcpToolRefusal(name: string): string {
  const moduleId = mcpToolModule(name);
  const label = WORKSPACE_MODULES.find((m) => m.id === moduleId)?.label ?? moduleId;
  return `${name} is part of ${label}, which this workspace doesn't have.`;
}

// ─── Read or write (§368) ────────────────────────────────────────────────────

/** Tool-name prefixes that only read. Everything else counts as a write. */
const READ_TOOL_PREFIXES = ["list_", "get_", "read_", "find_"] as const;

/** Reads whose names don't start with a read prefix. Dry runs write nothing; a style check reads. */
const READ_TOOLS = new Set([
  "whoami",
  "pulse_scan_result",
  "check_press_style",
  "summarise_monitors",
  "forge_import_plan",
  "sheets_to_board_plan",
  // §375: a search, so a business read-only for billing keeps it.
  "search_knowledge",
  // §407: runs Studio's checks, changes nothing.
  "check_studio_design",
]);

/**
 * Does this tool only read? A business that is read-only for billing (§272) keeps its reads
 * through the MCP, as it does in the browser; every other tool is a write and is refused. Deny
 * by default: a new tool counts as a write until someone decides otherwise here.
 */
export function mcpToolUse(name: string): "read" | "write" {
  if (READ_TOOLS.has(name) || READ_TOOL_PREFIXES.some((p) => name.startsWith(p))) return "read";
  return "write";
}
