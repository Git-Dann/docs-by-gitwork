/**
 * A chat about the whole company, not one client (§346). Admins and Super Admins choose it from
 * the client picker ("Whole company"), so an answer about the business as a whole isn't filed under
 * a client.
 *
 * Stored as a conversation whose `clientId` is the empty string, so no column changes: everything
 * that reads a chat's client treats "" as "none" (ratings already store `clientId || null`).
 * Pure, so the panel and the server agree.
 */

/** The `clientId` a whole-company chat is stored under. */
export const COMPANY_CLIENT_ID = "";

/** The slug the picker and the API use for it. Not a valid client slug, so it can't clash. */
export const COMPANY_SLUG = "_company";

export const COMPANY_LABEL = "Whole company";

export function isCompanyChat(clientId: string | null | undefined): boolean {
  return clientId === COMPANY_CLIENT_ID;
}

/**
 * The tools a whole-company chat may use: the ones that don't work on one client. Everything else
 * looks at "the current client", and there isn't one. The tool list sent to the model is unchanged
 * (it is the cached prefix); the others refuse when called.
 */
export const COMPANY_TOOLS: ReadonlySet<string> = new Set([
  "my_clients",
  "person_work",
  "all_clients_overview",
  "client_work",
  "my_calendar",
  "remember",
  "forget",
  "foundry_find",
  "foundry",
  "drive_search",
  "drive_read",
  "slack_search",
  "slack_channel",
  "gmail_search",
  "gmail_read",
  "library_search",
  "library_read",
  // §364: across every client the asker can see.
  "search_knowledge",
]);

export const COMPANY_TOOL_REFUSAL =
  "This chat is about the whole company, not one client, so that lookup isn't available. Use search_knowledge (everything Foundry holds on every client you can see), foundry_find and foundry (every client's tasks, documents and wiki), all_clients_overview, person_work, the library, Drive, Slack or Gmail. If the person wants to work on one client, they can choose it in the picker at the top of the panel; don't switch for them.";
