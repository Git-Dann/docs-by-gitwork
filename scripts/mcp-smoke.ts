// Smoke test for the in-app MCP handler's structural protocol bits.
// Run: npx tsx scripts/mcp-smoke.ts
//
// Covers protocol-level dispatch only — initialize, tools/list, malformed
// requests, notifications. Tool-call success paths hit the database and run
// end-to-end against a real deploy in Sitting 2's manual verification step.

import { dispatch, _testing } from "../src/server/mcp/handler";
import type { EffectiveUser } from "../src/server/auth/effective-user";

const FAKE_USER: EffectiveUser = {
  id: "cl_fake_user",
  email: "smoke@example.invalid",
  name: "Smoke Test",
  avatarUrl: null,
  role: "SUPER_ADMIN",
  permissions: [],
  workspaceId: "cl_fake_workspace",
  membershipId: "cl_fake_membership",
};

let failures = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    console.log(`  ✓ ${name}`);
  } else {
    failures++;
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function main() {
console.log("initialize");
{
  const res = await dispatch(FAKE_USER, {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {},
  });
  check("returns response", res !== null);
  if (res && "result" in res) {
    const r = res.result as Record<string, unknown>;
    check("has protocolVersion", typeof r.protocolVersion === "string");
    check(
      "advertises tools capability",
      typeof r.capabilities === "object" && r.capabilities !== null && "tools" in r.capabilities,
    );
    const info = r.serverInfo as { name: string; version: string } | undefined;
    check("serverInfo.name = 'foundry'", info?.name === "foundry");
    check("serverInfo.version present", typeof info?.version === "string");
  } else {
    check("response is a result, not an error", false, JSON.stringify(res));
  }
}

console.log("tools/list");
{
  const res = await dispatch(FAKE_USER, {
    jsonrpc: "2.0",
    id: 2,
    method: "tools/list",
    params: {},
  });
  if (res && "result" in res) {
    const tools = (res.result as { tools: Array<{ name: string; inputSchema: object }> }).tools;
    check("returns 285 tools", tools.length === 285, `got ${tools.length}`);
    const expected = [
      "list_clients",
      "create_client",
      "update_client",
      "add_platform",
      "list_platforms",
      "add_monitor",
      "list_monitors",
      "list_client_work",
      "list_integrations",
      "create_integration_link",
      "sync_integration",
      "collect_work_items",
      "list_integration_reviews",
      "decide_integration_reviews",
      "disconnect_integration",
      "summarise_monitors",
      "update_monitor",
      "check_monitor",
      "delete_monitor",
      "list_monitor_incidents",
      "update_monitor_incident",
      "create_course_request",
      "list_course_requests",
      "get_running_costs",
      "set_cost_line",
      "delete_cost_line",
      "set_running_costs_settings",
      "list_comparisons",
      "get_comparison",
      "create_comparison",
      "update_comparison",
      "add_comparison_columns",
      "rename_comparison_column",
      "remove_comparison_column",
      "add_comparison_rows",
      "set_comparison_cells",
      "delete_comparison",
      "enable_wiki_section",
      "add_changelog_entry",
      "list_wiki",
      "get_wiki_page",
      "get_text_page",
      "upsert_wiki_page",
      "delete_wiki_page",
      "set_client_status",
      "add_design",
      "list_tasks",
      "create_task",
      "list_releases",
      "create_release",
      "list_projects",
      "create_project",
      "sheets_to_board_plan",
      "sheets_to_board_apply",
      "forge_import_plan",
      "forge_import_apply",
      "update_task",
      "list_members",
      "find_meetings",
      "get_client_facts",
      "move_meeting",
      "add_to_client_team",
      "remove_from_client_team",
      "end_placement",
      "create_document",
      "update_document",
      "get_document",
      "set_press_content",
      "share_document",
      "export_document",
      "list_signature_requests",
      "get_document_analytics",
      "delete_document",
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
      "ask_dispatch",
      "decide_dispatch_action",
      "list_dispatch_conversations",
      "get_dispatch_conversation",
      "delete_dispatch_conversation",
      "rate_dispatch_answer",
      "list_dispatch_memories",
      "remember_for_dispatch",
      "forget_dispatch_memory",
      "get_dispatch_brief",
      "draft_task_with_dispatch",
      "get_dispatch_settings",
      "update_dispatch_settings",
      "get_dispatch_knowledge",
      "list_dispatch_library",
      "get_dispatch_library_file",
      "add_dispatch_library_link",
      "update_dispatch_library_file",
      "refresh_dispatch_library_file",
      "delete_dispatch_library_files",
      "list_dispatch_reviews",
      "get_dispatch_review",
      "review_dispatch_answer",
      "get_dispatch_tuning",
      "set_dispatch_vocabulary",
      "remove_dispatch_vocabulary",
      "set_dispatch_answer_rules",
      "set_dispatch_approved_answer",
      "remove_dispatch_approved_answer",
      "publish_dispatch_tuning",
      "discard_dispatch_tuning",
      "restore_dispatch_tuning",
      "list_dispatch_tests",
      "create_dispatch_test",
      "update_dispatch_test",
      "delete_dispatch_test",
      "run_dispatch_test",
      "search_knowledge",
      "list_leave",
      "get_leave_allowance",
      "request_leave",
      "update_leave",
      "cancel_leave",
      "decide_leave",
      "set_leave_allowance",
      "get_team_calendar",
      "list_staff",
      "get_staff_record",
      "update_staff_record",
      "update_employment",
      "list_staff_documents",
      "request_staff_document",
      "get_hr_overview",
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
      "duplicate_document",
      "archive_document",
      "add_document_to_wiki",
      "pulse_scan",
      "pulse_scan_result",
      "whoami",
      "get_task",
      "comment_task",
      "delete_task",
      "move_task",
      "bulk_update_tasks",
      "list_task_categories",
      "create_task_category",
      "update_task_category",
      "delete_task_category",
      "update_release",
      "delete_release",
      "list_documents",
      "list_pulse_scans",
      "get_client",
      "list_conversations",
      "list_estimates",
      "get_estimate",
      "create_estimate",
      "update_estimate",
      "delete_estimate",
      "list_charts",
      "get_chart",
      "upsert_chart",
      "delete_chart",
      "get_metrics",
      "update_metrics_settings",
      "refresh_metrics",
      "get_timeline",
      "upsert_milestone",
      "delete_milestone",
      "list_changelog",
      "update_changelog_entry",
      "approve_changelog_entry",
      "delete_changelog_entry",
      "upsert_text_page",
      "delete_text_page",
      "update_platform",
      "remove_platform",
      "update_design",
      "remove_design",
      "update_course_request",
      "delete_course_request",
      "list_resources",
      "add_resource",
      "update_resource",
      "delete_resource",
      "list_updates",
      "get_update",
      "draft_update",
      "publish_update",
      "update_update",
      "delete_update",
      "get_launchpad",
      "update_launchpad_item",
      "answer_launchpad_question",
      "add_launchpad_item",
      "delete_launchpad_item",
      "list_code_modules",
      "get_code_module",
      "upsert_code_module",
      "add_code_version",
      "update_code_version",
      "create_code_variant",
      "set_code_lock",
      "list_code_versions",
      "restore_code_version",
      "get_golf_data",
      "get_design_system",
      "set_design_system",
      "list_requests",
      "get_request",
      "create_request",
      "update_request",
      "delete_request",
      "comment_request",
      "promote_request",
      "list_request_categories",
    ];
    for (const name of expected) {
      check(`includes ${name}`, tools.some((t) => t.name === name));
    }
    check(
      "every tool has inputSchema",
      tools.every((t) => typeof t.inputSchema === "object"),
    );
  } else {
    check("tools/list returned a result", false, JSON.stringify(res));
  }
}

console.log("stripHeavyMedia (no base64 avatar bloat)");
{
  const bigDataUrl = "data:image/png;base64," + "A".repeat(100_000);
  const input = {
    tasks: [
      {
        id: "t1",
        title: "Do thing",
        assignees: [{ id: "u1", name: "Ada", avatarUrl: bigDataUrl }],
        createdBy: { id: "u2", name: "Bob", avatarUrl: bigDataUrl },
      },
    ],
    client: { name: "Acme", logoUri: bigDataUrl },
  };
  const cleaned = _testing.stripHeavyMedia(input) as typeof input;
  const serialized = JSON.stringify(cleaned);
  check("drops avatarUrl / logoUri keys", !serialized.includes("avatarUrl") && !serialized.includes("logoUri"));
  check("no base64 data: URL survives", !serialized.includes("data:image"));
  check("keeps non-media fields", cleaned.tasks[0].title === "Do thing" && cleaned.client.name === "Acme");
  check("small payload after strip", serialized.length < 1000, `got ${serialized.length}`);

  // Dates must survive (walker leaves non-plain objects alone).
  const withDate = _testing.stripHeavyMedia({ when: new Date("2026-07-14T00:00:00.000Z") }) as { when: Date };
  check("preserves Date objects", withDate.when instanceof Date);
}

console.log("notifications");
{
  const res = await dispatch(FAKE_USER, {
    jsonrpc: "2.0",
    method: "notifications/initialized",
    params: {},
  });
  check("notification returns null (no response)", res === null);
}

console.log("ping");
{
  const res = await dispatch(FAKE_USER, {
    jsonrpc: "2.0",
    id: 99,
    method: "ping",
    params: {},
  });
  check("ping returns empty result", !!(res && "result" in res));
}

console.log("error cases");
{
  const unknownMethod = await dispatch(FAKE_USER, {
    jsonrpc: "2.0",
    id: 3,
    method: "tools/notARealMethod",
  });
  check(
    "unknown method → error -32601",
    !!(unknownMethod && "error" in unknownMethod && unknownMethod.error.code === -32601),
  );

  const malformed = await dispatch(FAKE_USER, { not: "jsonrpc" });
  check(
    "malformed body → error -32600",
    !!(malformed && "error" in malformed && malformed.error.code === -32600),
  );

  const unknownTool = await dispatch(FAKE_USER, {
    jsonrpc: "2.0",
    id: 4,
    method: "tools/call",
    params: { name: "no_such_tool", arguments: {} },
  });
  check(
    "unknown tool → error -32601",
    !!(unknownTool && "error" in unknownTool && unknownTool.error.code === -32601),
  );

  const missingToolName = await dispatch(FAKE_USER, {
    jsonrpc: "2.0",
    id: 5,
    method: "tools/call",
    params: {},
  });
  check(
    "missing tool name → error -32602",
    !!(missingToolName && "error" in missingToolName && missingToolName.error.code === -32602),
  );
}

console.log();
if (failures > 0) {
  console.log(`✗ ${failures} assertion(s) failed.`);
  process.exit(1);
} else {
  console.log("✓ All assertions passed.");
}
}

main().catch((err) => {
  console.error("smoke test crashed:", err);
  process.exit(1);
});
