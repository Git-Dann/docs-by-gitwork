/** The cookie table in words, and as something to paste into a policy. Pure, for the page and the tests. */
import type { CookieInventory, StoredItem } from "@/types/pulse-privacy";

export const UNKNOWN_PURPOSE = "Unknown, ask your developer";

export function sayLifetime(item: Pick<StoredItem, "kind" | "lifetimeSeconds">): string {
  if (item.kind === "local-storage") return "Until it is cleared";
  const s = item.lifetimeSeconds;
  if (s === null) return "Not known";
  if (s <= 0) return "Until the browser closes";
  const say = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  if (s < 3_600) return say(Math.max(1, Math.round(s / 60)), "minute");
  if (s < 86_400 * 2) return say(Math.round(s / 3_600), "hour");
  const days = Math.round(s / 86_400);
  if (days < 60) return say(days, "day");
  const months = Math.round(days / 30.44);
  return months >= 24 && Math.abs(days / 365.25 - Math.round(days / 365.25)) < 0.05 ? say(Math.round(days / 365.25), "year") : say(months, "month");
}

export const sayOwner = (i: StoredItem): string => i.owner ?? (i.party === "first" ? "This site" : i.domain);
export const sayParty = (i: StoredItem): string => (i.party === "first" ? "First party" : "Third party");
export const sayWhen = (i: StoredItem): string => (i.when === "BEFORE_CHOICE" ? "Before any choice" : "After rejecting");
export const sayPurpose = (i: StoredItem): string => i.purpose ?? UNKNOWN_PURPOSE;
export const sayKind = (i: StoredItem): string => (i.kind === "cookie" ? "Cookie" : "Local storage");

const COLUMNS: { title: string; cell: (i: StoredItem) => string }[] = [
  { title: "Name", cell: (i) => i.name },
  { title: "Type", cell: sayKind },
  { title: "Set by", cell: sayOwner },
  { title: "Party", cell: sayParty },
  { title: "How long it lasts", cell: sayLifetime },
  { title: "Set", cell: sayWhen },
  { title: "What it is for", cell: sayPurpose },
];

/** What the list leaves out, in the words of whoever pastes it. */
export function tableCaveat(inventory: CookieInventory): string {
  return `Seen on ${inventory.pagesRead} page${inventory.pagesRead === 1 ? "" : "s"} without accepting cookies. Add any that are only set after a visitor accepts or signs in.`;
}

// A name on this list was chosen by the site or its suppliers, so it is escaped for wherever it is pasted.
const inMarkdown = (t: string) => t.replace(/[\r\n]+/g, " ").replace(/[\\`*_{}[\]<>|~]/g, "\\$&");
const inHtml = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export function cookieTableMarkdown(inventory: CookieInventory): string {
  const row = (cells: string[]) => `| ${cells.join(" | ")} |`;
  return [
    row(COLUMNS.map((c) => c.title)), row(COLUMNS.map(() => "---")),
    ...inventory.items.map((i) => row(COLUMNS.map((c) => inMarkdown(c.cell(i))))), "", tableCaveat(inventory), "",
  ].join("\n");
}

export function cookieTableHtml(inventory: CookieInventory): string {
  const head = COLUMNS.map((c) => `<th scope="col">${inHtml(c.title)}</th>`).join("");
  const rows = inventory.items.map((i) => `    <tr>${COLUMNS.map((c) => `<td>${inHtml(c.cell(i))}</td>`).join("")}</tr>`).join("\n");
  return `<table>\n  <thead>\n    <tr>${head}</tr>\n  </thead>\n  <tbody>\n${rows}\n  </tbody>\n</table>\n<p>${inHtml(tableCaveat(inventory))}</p>\n`;
}
