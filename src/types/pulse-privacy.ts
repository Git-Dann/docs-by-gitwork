// What Pulse saw a live site put on a visitor's device. Names only: a value is never read into
// this shape, stored or printed. Stored on `agentData.cookies`.

export type StoredWhen = "BEFORE_CHOICE" | "AFTER_REJECT";
export type StoredKind = "cookie" | "local-storage";

export interface StoredItem {
  kind: StoredKind;
  name: string;
  /** Whose address it is kept under: the cookie's domain, or the frame's host for storage. */
  domain: string;
  party: "first" | "third";
  /** The company whose cookie it is, where the name or the address settles it. */
  owner: string | null;
  /** Which script put it there, or "This site's server". Null when nothing was seen setting it. */
  setBy: string | null;
  /** Seconds it was set to last. 0: until the browser closes. Null: could not be read, or local storage. */
  lifetimeSeconds: number | null;
  when: StoredWhen;
  /** From the curated list, with where that is published. Null: not known. */
  purpose: string | null;
  source: string | null;
  use: "necessary" | "analytics" | "advertising" | "functional" | null;
  /** Named on the site's own cookie policy. Null: Pulse did not read one it could compare with. */
  inPolicy: boolean | null;
}

export interface CookieInventory {
  v: 1;
  items: StoredItem[];
  pagesRead: number;
  /** The site's cookie policy, when one was opened. */
  policyUrl: string | null;
  /** Did the page have an Accept button? Cookies set after pressing it are not in the list. */
  acceptSeen: boolean;
  rejectPressed: boolean;
  notes: string[];
}
