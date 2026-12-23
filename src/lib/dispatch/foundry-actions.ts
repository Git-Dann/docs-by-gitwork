/**
 * Dispatch for Admins and Super Admins (§243): every Foundry action the MCP server has, found by
 * what the person wants to do and run as them. Dan, 9 Dec 2026: "for ADMINS only I do need it to
 * become a bit of a second brain… read it all… create, edit, delete etc anything, run anything".
 *
 * Pure rules, tested: which actions only read (they run straight away) and which change
 * something (each becomes a Confirm card), which ones the client can see (the card says so), and
 * how an action is found from a few words.
 */

/** Names that only look things up. Everything else changes something and needs a click. */
const READ_NAME = /^(list_|get_|find_|summarise_|search_)|^(whoami|pulse_scan_result|check_monitor|draft_update|forge_import_plan|sheets_to_board_plan)$/;

export function isReadAction(name: string): boolean {
  return READ_NAME.test(name);
}

/** Actions that remove something for good. The card says it can't be undone. */
export function isDestructiveAction(name: string): boolean {
  return /^(delete_|remove_|end_)/.test(name) || name === "restore_code_version";
}

/** Actions whose result the client can see (their wiki, a shared document, a published update). */
const CLIENT_VISIBLE = new Set([
  "publish_update",
  "update_update",
  "delete_update",
  "send_press_for_signature",
  "add_document_to_wiki",
  "delete_changelog_entry",
  "share_document",
  "approve_changelog_entry",
  "add_changelog_entry",
  "update_changelog_entry",
  "comment_request",
  "answer_launchpad_question",
  "add_launchpad_item",
  "update_launchpad_item",
  "upsert_text_page",
  "upsert_wiki_page",
  "delete_wiki_page",
  "enable_wiki_section",
  "set_press_content",
  "upsert_chart",
  "add_resource",
  "update_resource",
]);

export function isClientVisibleAction(name: string): boolean {
  return CLIENT_VISIBLE.has(name);
}

export interface CatalogEntry {
  name: string;
  description: string;
}

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w.length > 1);

/**
 * The actions that best match a few words ("delete a task", "wiki page", "pulse scan"): the name's
 * words count most, then the description's. At most `limit`, best first.
 */
export function findActions(catalog: readonly CatalogEntry[], query: string, limit = 8): CatalogEntry[] {
  const q = words(query).map((w) => w.replace(/s$/, ""));
  if (!q.length) return [];
  const scored = catalog.map((t) => {
    const name = words(t.name.replace(/_/g, " "));
    const desc = new Set(words(t.description));
    let score = 0;
    for (const w of q) {
      if (name.some((n) => n === w || n.replace(/s$/, "") === w)) score += 5;
      else if (name.some((n) => n.startsWith(w) || w.startsWith(n))) score += 3;
      if (desc.has(w) || desc.has(`${w}s`)) score += 1;
    }
    return { t, score };
  });
  return scored
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.t.name.localeCompare(b.t.name))
    .slice(0, limit)
    .map((x) => x.t);
}
