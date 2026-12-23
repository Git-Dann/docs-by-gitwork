/**
 * Slack slash-command handler — `/desk <who> <what>` adds a reminder to a
 * teammate's On Your Desk list; `/desk <what>` (no resolvable name) lands on
 * the caller's own list.
 *
 * Resolution order for "who":
 *   1. An escaped Slack mention `<@U123|label>` (Slack sends this when the command
 *      has "Escape channels, users & links" on) → users.info → email → Foundry user.
 *      Most robust; disambiguates people who share a first name (Syed, Ali).
 *   2. A typed name — longest leading match (3→1 tokens) against the roster's
 *      canonical names / aliases, then a unique-first-name fallback ("@harry",
 *      "dan").
 *   3. Neither resolves → the caller themselves (self), body = the whole text.
 *
 * Read-only against Slack (users.info); the only write is a My work item (§282) on the
 * target. Returns the ephemeral reply text for the caller.
 */

import { prisma } from "@/lib/prisma";
import { createMyWorkItemFromSlack } from "@/server/my-work";
import { askerTimeZone } from "@/server/dispatch/assistant/time-zone";
import { TEAM_ROSTER, normalizeRosterName, findRosterByName } from "@/lib/team-roster-aliases";
import type { RosterEntry } from "@/lib/team-roster-aliases";
import { isGitworkWorkspace } from "@/server/workspaces/home";
import { ACTIVE_MEMBER } from "@/server/auth/member-status";

const SLACK_API = "https://slack.com/api";
const USAGE = "Try: `/desk chase the DPA` for yourself, or `/desk @harry chase the DPA` for a teammate.";

// Unique first-name → roster entry (ambiguous first names map to null so we don't
// guess between e.g. the two Syeds — those need an @mention or a fuller name).
const FIRST_NAME_INDEX: Map<string, RosterEntry | null> = (() => {
  const m = new Map<string, RosterEntry | null>();
  for (const entry of TEAM_ROSTER) {
    const first = normalizeRosterName(entry.name).split(" ")[0];
    if (!first) continue;
    m.set(first, m.has(first) ? null : entry);
  }
  return m;
})();

type Person = { name: string; email: string };

/** Who a typed name can mean: by full name or alias, or by a unique first name. */
export type DeskRoster = {
  byName: (name: string) => Person | null;
  byFirstName: (first: string) => Person | null;
};

const GITWORK_ROSTER: DeskRoster = {
  byName: (name) => findRosterByName(name),
  byFirstName: (first) => FIRST_NAME_INDEX.get(normalizeRosterName(first)) ?? null,
};

/**
 * The people `/desk` can name. Gitwork's is the hand-kept team roster, as before. Another business
 * has no entry there, so its own active members are the roster (§270): a name from Gitwork's team
 * never resolves in someone else's Slack.
 */
export async function deskRosterFor(workspaceId: string): Promise<DeskRoster> {
  if (await isGitworkWorkspace(workspaceId)) return GITWORK_ROSTER;
  const members = await prisma.workspaceMember.findMany({
    where: { workspaceId, ...ACTIVE_MEMBER },
    select: { user: { select: { name: true, email: true } } },
  });
  const full = new Map<string, Person>();
  const first = new Map<string, Person | null>();
  for (const { user } of members) {
    if (!user.name || !user.email) continue;
    const person = { name: user.name, email: user.email };
    const key = normalizeRosterName(user.name);
    if (!key) continue;
    full.set(key, person);
    const f = key.split(" ")[0];
    first.set(f, first.has(f) ? null : person);
  }
  return {
    byName: (name) => full.get(normalizeRosterName(name)) ?? null,
    byFirstName: (f) => first.get(normalizeRosterName(f)) ?? null,
  };
}

export async function handleDeskCommand(args: {
  workspaceId: string;
  text: string | null;
  callerName: string;
  callerSlackId: string | null;
  botToken: string | null;
}): Promise<string> {
  const trimmed = (args.text ?? "").trim();
  if (!trimmed) return USAGE;

  // §430: the caller must be an active Foundry member of this workspace before anything is
  // written, whoever it's for. Only the self path used to look the caller up, so anyone in the
  // Slack workspace (a Slack Connect guest, a leaver) could add to a teammate's My work.
  const callerEmail = args.botToken && args.callerSlackId
    ? await slackUserEmail(args.botToken, args.callerSlackId)
    : null;
  if (!callerEmail) return "Couldn't match your Slack account to Foundry.";
  const caller = await prisma.user.findFirst({
    where: {
      email: { equals: callerEmail, mode: "insensitive" },
      memberships: { some: { workspaceId: args.workspaceId, ...ACTIVE_MEMBER } },
    },
    select: { id: true },
  });
  if (!caller) return "Your Slack account isn't linked to an active Foundry account, so /desk can't add anything.";

  const roster = await deskRosterFor(args.workspaceId);
  let targetEmail: string | null = null;
  let body = "";
  let isSelf = false;

  // 1. Escaped Slack mention at the start → that teammate.
  const mention = trimmed.match(/^<@([A-Z0-9]+)(?:\|[^>]*)?>\s*([\s\S]*)$/);
  if (mention) {
    body = mention[2].trim();
    targetEmail = args.botToken ? await slackUserEmail(args.botToken, mention[1]) : null;
    if (!targetEmail) return "Couldn't match that person to a Foundry account.";
  } else {
    // 2. Typed name — longest leading match, then unique-first-name fallback.
    const tokens = trimmed.split(/\s+/);
    let entry: Person | null = null;
    let consumed = 0;
    for (const n of [3, 2, 1]) {
      if (tokens.length < n + 1) continue; // leave at least one token for the body
      const cand = roster.byName(tokens.slice(0, n).join(" "));
      if (cand) {
        entry = cand;
        consumed = n;
        break;
      }
    }
    if (!entry && tokens.length >= 2) {
      const byFirst = roster.byFirstName(tokens[0]);
      if (byFirst) {
        entry = byFirst;
        consumed = 1;
      }
    }
    if (entry) {
      targetEmail = entry.email;
      body = tokens.slice(consumed).join(" ").trim();
    } else {
      // 3. No teammate named → it's for the caller.
      isSelf = true;
      body = trimmed;
      targetEmail = callerEmail;
    }
  }

  if (!body) return "Add what to do, e.g. `/desk @harry chase the DPA`.";

  const target = await prisma.user.findFirst({
    where: {
      email: { equals: targetEmail, mode: "insensitive" },
      // §430: an archived member (a leaver) gets nothing added to their My work.
      memberships: { some: { workspaceId: args.workspaceId, ...ACTIVE_MEMBER } },
    },
    select: { id: true, name: true, email: true },
  });
  if (!target) {
    if (isSelf) return "Your Slack account isn't linked to a Foundry account.";
    const label = roster.byName(targetEmail)?.name ?? targetEmail;
    return `${label} isn't set up in Foundry yet.`;
  }

  // Own reminders are just the note; a reminder for someone else carries who asked.
  const note = isSelf ? body : `${body} — via Slack (@${args.callerName})`;
  // Into the person's My work (§282), read like its quick add: "fri 3pm" gives a day and time,
  // nothing puts it in Unsorted. "Today" is the recipient's own day, in their own timezone.
  const tz = await askerTimeZone({ id: target.id, workspaceId: args.workspaceId, email: target.email ?? "" });
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  await createMyWorkItemFromSlack({ workspaceId: args.workspaceId, userId: target.id, text: note, today });

  if (isSelf) return `✓ Added to your My work: “${body}”`;
  const first = (target.name ?? "their").trim().split(/\s+/)[0] || "their";
  return `✓ Added to ${first}'s My work: “${body}”`;
}

/** Resolve a Slack user id → email via users.info (needs the users:read.email scope,
 *  already granted for the mentions feature). Null on any failure. */
async function slackUserEmail(botToken: string, slackUserId: string): Promise<string | null> {
  try {
    const res = await fetch(`${SLACK_API}/users.info?user=${encodeURIComponent(slackUserId)}`, {
      headers: { Authorization: `Bearer ${botToken}` },
    });
    const data = (await res.json()) as { ok: boolean; user?: { profile?: { email?: string } } };
    return data.ok ? (data.user?.profile?.email ?? null) : null;
  } catch {
    return null;
  }
}
