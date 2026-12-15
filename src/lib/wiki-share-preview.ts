/**
 * What a pasted wiki link previews as in Slack, Teams, WhatsApp and iMessage (CLAUDE.md §240): the
 * client, the page the link opens on, and that page's headline. A link to the Plan says which
 * release is next, when it's due and how far along it is, which is what the person pasting it is
 * usually asking about.
 *
 * Only what the client already sees on that link: the caller passes the sections the share shows
 * (`clientVisibleSections`, or the one section of a one-page share), and nothing is read from a
 * section outside them. Pure, so the rules can be tested without a database.
 */
import { compareVersions } from "@/lib/tasks/releases";
import type { WikiBoardRelease } from "@/types/wiki-board";

/** Each page's name as the client's sidebar shows it. */
export const WIKI_SHARE_SECTION_LABELS: Record<string, string> = {
  dashboard: "Dashboard",
  timeline: "Timeline",
  monitors: "Monitors",
  documents: "Resources",
  intake: "Requests",
  launchpad: "Launchpad",
  insights: "Charts",
  costs: "Running costs",
  estimates: "Estimates",
  comparisons: "Comparisons",
  pages: "Pages",
  board: "Plan",
  roundup: "RoundUp",
  updates: "Updates",
  delivery: "Delivery",
  team: "Team",
  support: "Support",
  metrics: "Metrics",
  meetings: "Meetings",
  platforms: "Platforms",
  "code-handover": "Code Handover",
  "design-system": "Design System",
  ia: "Information Architecture",
  "dev-guide": "Developer Guide",
  "api-docs": "API Docs",
  architecture: "Architecture",
  runbook: "Runbook",
  "data-model": "Data Model",
  changelog: "Changelog",
  "course-requests": "Course Requests",
};

export interface WikiSharePreviewInput {
  clientName: string;
  /** The sections this link shows the client. */
  visible: readonly string[];
  /** The page the link opens on: a one-page share's section, or a `?section=` deep link. */
  section: string | null;
  releases: readonly WikiBoardRelease[];
  changelog: ReadonlyArray<{ version: string; title: string; status: string; releasedAt: string | null }>;
  requests: ReadonlyArray<{ type: string; status: string }>;
  now: Date;
}

export interface WikiSharePreview {
  clientName: string;
  /** The page the link opens on, or null for the wiki as a whole. */
  section: string | null;
  sectionLabel: string;
  /** Small caps over the title ("Next release"). */
  kicker: string | null;
  /** The card's big line. */
  title: string;
  subtitle: string | null;
  /** Short facts, shown as chips ("Due Mon 14 Dec", "8 of 12 done"). */
  facts: string[];
  /** 0–1, drawn as a bar; null draws none. */
  progress: number | null;
}

const DAY_MS = 86_400_000;
const utcDay = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
const daysUntil = (iso: string, now: Date) => Math.round((utcDay(new Date(iso)) - utcDay(now)) / DAY_MS);

/** "Mon 14 Dec", in UK time, which is how the team and Wedge talk about dates. */
export function shareDay(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Europe/London" })
    .format(new Date(iso))
    .replace(",", "");
}

interface ReleaseGroup {
  version: string;
  name: string | null;
  endDate: string | null;
  cards: number;
  done: number;
}

/**
 * Releases sharing a version are one release (Wedge's v2.0.4 is four week-long sessions, §214):
 * merged, it ends when its last session does and counts every session's cards.
 */
function groupReleases(releases: readonly WikiBoardRelease[]): ReleaseGroup[] {
  const groups = new Map<string, ReleaseGroup & { names: Set<string> }>();
  for (const r of releases) {
    if (r.hidden) continue;
    const version = (r.version ?? r.label).trim();
    const g = groups.get(version) ?? { version, name: null, endDate: null, cards: 0, done: 0, names: new Set<string>() };
    if (r.name?.trim()) g.names.add(r.name.trim());
    if (r.endDate && (!g.endDate || r.endDate > g.endDate)) g.endDate = r.endDate;
    g.cards += r.cards;
    g.done += r.done;
    groups.set(version, g);
  }
  return [...groups.values()].map(({ names, ...g }) => ({ ...g, name: names.size === 1 ? [...names][0]! : null }));
}

/**
 * The release a Plan link is about: the one on now or next (soonest end date from today, not
 * finished), else the most recent one still unfinished past its date. Null when there's neither.
 */
export function shareRelease(releases: readonly WikiBoardRelease[], now: Date): ReleaseGroup | null {
  const open = groupReleases(releases).filter((g) => g.endDate && (g.cards === 0 || g.done < g.cards));
  const byEnd = (a: ReleaseGroup, b: ReleaseGroup) => a.endDate!.localeCompare(b.endDate!);
  const upcoming = open.filter((g) => daysUntil(g.endDate!, now) >= 0).sort(byEnd);
  if (upcoming[0]) return upcoming[0];
  const late = open.filter((g) => daysUntil(g.endDate!, now) < 0).sort(byEnd);
  return late[late.length - 1] ?? null;
}

function releasePreview(g: ReleaseGroup, now: Date): Pick<WikiSharePreview, "kicker" | "title" | "subtitle" | "facts" | "progress"> {
  const days = daysUntil(g.endDate!, now);
  const due = days < 0 ? `Was due ${shareDay(g.endDate!)}` : days === 0 ? "Due today" : `Due ${shareDay(g.endDate!)}`;
  const facts = [due];
  if (g.cards > 0) facts.push(`${g.done} of ${g.cards} done`);
  return {
    kicker: days < 0 ? "Release" : "Next release",
    title: g.version,
    subtitle: g.name,
    facts,
    progress: g.cards > 0 ? g.done / g.cards : null,
  };
}

const OPEN_REQUEST = new Set(["NEW", "TRIAGED", "PROMOTED"]);

export function buildWikiSharePreview(input: WikiSharePreviewInput): WikiSharePreview {
  const { clientName, visible, now } = input;
  // A section the link doesn't show is no page at all: the link opens on the wiki as a whole.
  const section = input.section && input.section !== "dashboard" && visible.includes(input.section) ? input.section : null;
  const sectionLabel = section ? WIKI_SHARE_SECTION_LABELS[section] ?? "Wiki" : "Wiki";
  const base: WikiSharePreview = {
    clientName,
    section,
    sectionLabel,
    kicker: null,
    title: section ? sectionLabel : clientName,
    subtitle: section ? clientName : "Project wiki",
    facts: [],
    progress: null,
  };

  // The Plan (and the wiki as a whole, which opens on its dashboard) leads with the release.
  const planShown = visible.includes("board");
  if ((section === null || section === "board" || section === "timeline") && planShown) {
    const release = shareRelease(input.releases, now);
    if (release) return { ...base, ...releasePreview(release, now) };
  }

  if (section === "changelog") {
    const latest = [...input.changelog].sort((a, b) => compareVersions(b.version, a.version))[0];
    if (latest) {
      const facts =
        latest.status === "APPROVED"
          ? [latest.releasedAt ? `Released ${shareDay(latest.releasedAt)}` : "Approved"]
          : ["Waiting for sign-off"];
      return { ...base, kicker: "Latest version", title: /^v/i.test(latest.version) ? latest.version : `v${latest.version}`, subtitle: latest.title || null, facts };
    }
  }

  if (section === "intake") {
    const open = input.requests.filter((r) => OPEN_REQUEST.has(r.status));
    const bugs = open.filter((r) => r.type === "BUG").length;
    const facts = [`${open.length} open`];
    if (bugs > 0) facts.push(`${bugs} ${bugs === 1 ? "bug" : "bugs"}`);
    return { ...base, facts };
  }

  return base;
}

/** The link's title: "Big Wedge Golf · Plan · v2.0.5". */
export function wikiShareTitle(p: WikiSharePreview): string {
  const parts = [p.clientName, p.section ? p.sectionLabel : "Wiki"];
  if (p.kicker && p.title !== p.sectionLabel && p.title !== p.clientName) parts.push(p.title);
  return parts.join(" · ");
}

/** The link's description: one plain sentence from the same facts as the card. */
export function wikiShareDescription(p: WikiSharePreview): string {
  if (p.kicker) {
    const what = [p.title, p.subtitle].filter(Boolean).join(" · ");
    return `${p.kicker}: ${what}. ${p.facts.join(", ")}.`;
  }
  if (p.facts.length) return `${p.clientName}'s ${p.sectionLabel}: ${p.facts.join(", ")}.`;
  return p.section
    ? `${p.clientName}'s ${p.sectionLabel}, in their Foundry wiki.`
    : `${p.clientName}'s project wiki: plan, releases, requests and updates.`;
}

/** Where a wiki link's share image is served, for the page's metadata. */
export function wikiShareImagePath(slug: string, token: string, section: string | null): string {
  const base = `/wiki/${encodeURIComponent(slug)}/${encodeURIComponent(token)}/share-image`;
  return section ? `${base}?section=${encodeURIComponent(section)}` : base;
}
