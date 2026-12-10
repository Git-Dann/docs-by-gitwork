/**
 * Reading one person's year, source by source (§292). Each reader returns a plain-text section,
 * already summarised (counts, months, a sample of titles) and capped, so the write-up sees the
 * shape of the year without the model reading every message. A source that can't be read says so
 * in plain words and the review goes on without it.
 *
 * Access is the person's own, exactly as in Dispatch:
 *  - Foundry: only the clients they can open (ownClients).
 *  - Calendar, Gmail and Drive: their own Google account, so Google's sharing decides.
 *  - Slack: the channels Foundry's app is in; a channel shared with a client is counted, not read.
 *  - GitHub: only the repositories on their clients' platforms.
 */

import { google } from "googleapis";
import { prisma } from "@/lib/prisma";
import type { EffectiveUser } from "@/server/auth/effective-user";
import type { DocumentType } from "@prisma/client";
import { capText, type ReviewSection, type ReviewSource } from "@/lib/dispatch/year-review";
import type { OwnClientRow } from "@/server/dispatch/assistant/own-clients";

export interface GatherInput {
  user: EffectiveUser;
  clients: OwnClientRow[];
  documentTypes: DocumentType[];
  from: Date;
  to: Date;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const month = (d: Date | string | null | undefined) => (d ? MONTHS[new Date(d).getUTCMonth()] : "?");
const quarter = (d: Date) => `Q${Math.floor(d.getUTCMonth() / 3) + 1}`;

/** "Mar 12, Apr 30" style counts, in calendar order, skipping empty months. */
function byMonth(dates: Iterable<Date>): string {
  const n = new Array(12).fill(0);
  for (const d of dates) n[d.getUTCMonth()] += 1;
  return n.map((c, i) => (c ? `${MONTHS[i]} ${c}` : "")).filter(Boolean).join(", ") || "none";
}

/** The most common keys, most first. */
function top<K>(counts: Map<K, number>, n: number): [K, number][] {
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
}

function bump<K>(m: Map<K, number>, k: K, by = 1) {
  m.set(k, (m.get(k) ?? 0) + by);
}

const oneLine = (s: string | null | undefined, max = 140) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

// ─── Foundry ────────────────────────────────────────────────────────────────

async function foundry({ user, clients, documentTypes, from, to }: GatherInput): Promise<string> {
  const ids = clients.map((c) => c.id);
  if (!ids.length) return "You can't see any clients in Foundry, so there's no client work to report.";
  const nameOf = new Map(clients.map((c) => [c.id, c.name]));
  const range = { gte: from, lt: to };
  const ws = user.workspaceId;
  const [done, created, releases, newClients, docs, meetings] = await Promise.all([
    prisma.task.findMany({
      where: { workspaceId: ws, clientId: { in: ids }, status: "DONE", completedAt: range },
      select: { title: true, clientId: true, completedAt: true, assigneeId: true, assignees: { select: { id: true } } },
      orderBy: { completedAt: "desc" },
      take: 6000,
    }),
    prisma.task.count({ where: { workspaceId: ws, clientId: { in: ids }, createdAt: range } }),
    prisma.clientRelease.findMany({
      where: { workspaceId: ws, clientId: { in: ids }, createdAt: range },
      select: { version: true, name: true, clientId: true, createdAt: true },
      orderBy: { createdAt: "asc" },
      take: 300,
    }),
    prisma.workspaceClient.findMany({ where: { workspaceId: ws, id: { in: ids }, createdAt: range }, select: { name: true, createdAt: true }, orderBy: { createdAt: "asc" } }),
    prisma.document.findMany({
      where: { workspaceId: ws, clientId: { in: ids }, acceptedAt: range, documentType: { in: documentTypes } },
      select: { title: true, clientId: true, acceptedAt: true, documentType: true },
      orderBy: { acceptedAt: "asc" },
      take: 100,
    }),
    prisma.meeting.findMany({
      where: { workspaceId: ws, clientId: { in: ids }, startedAt: range },
      select: { title: true, clientId: true, startedAt: true },
      orderBy: { startedAt: "asc" },
      take: 3000,
    }),
  ]);

  const mine = (t: (typeof done)[number]) => t.assigneeId === user.id || t.assignees.some((a) => a.id === user.id);
  const perClient = new Map<string, number>();
  const minePerClient = new Map<string, number>();
  const perQuarter = new Map<string, number>();
  for (const t of done) {
    bump(perClient, t.clientId);
    if (mine(t)) bump(minePerClient, t.clientId);
    if (t.completedAt) bump(perQuarter, quarter(t.completedAt));
  }
  const mineDone = done.filter(mine);
  const meetingsPerClient = new Map<string, number>();
  for (const m of meetings) if (m.clientId) bump(meetingsPerClient, m.clientId);

  const lines: string[] = [];
  lines.push(`Clients you can see: ${clients.length} (${clients.map((c) => `${c.name}${c.status === "ACTIVE" ? "" : `, ${c.status.toLowerCase()}`}`).join("; ")})`);
  lines.push(`New clients this year: ${newClients.length ? newClients.map((c) => `${c.name} (${month(c.createdAt)})`).join(", ") : "none"}`);
  lines.push(`Tasks completed on these clients: ${done.length}${done.length >= 6000 ? "+" : ""}. Assigned to you: ${mineDone.length}. Tasks created: ${created}.`);
  lines.push(`Completed by quarter: ${["Q1", "Q2", "Q3", "Q4"].map((q) => `${q} ${perQuarter.get(q) ?? 0}`).join(", ")}`);
  lines.push(`Completed by month: ${byMonth(done.map((t) => t.completedAt!).filter(Boolean))}`);
  lines.push("Completed by client (yours in brackets):");
  for (const [id, n] of top(perClient, 25)) lines.push(`- ${nameOf.get(id)}: ${n} (${minePerClient.get(id) ?? 0})`);
  lines.push(`\nReleases (${releases.length}):`);
  for (const r of releases.slice(0, 80)) lines.push(`- ${month(r.createdAt)} ${nameOf.get(r.clientId)} ${r.version}${r.name ? ` "${oneLine(r.name, 80)}"` : ""}`);
  lines.push(`\nDocuments the client accepted (${docs.length}):`);
  for (const d of docs) lines.push(`- ${month(d.acceptedAt)} ${d.clientId ? nameOf.get(d.clientId) : ""}: ${oneLine(d.title, 100)} (${String(d.documentType).toLowerCase()})`);
  lines.push(`\nRecorded client calls: ${meetings.length}. By client: ${top(meetingsPerClient, 15).map(([id, n]) => `${nameOf.get(id)} ${n}`).join(", ") || "none"}. By month: ${byMonth(meetings.map((m) => m.startedAt!).filter(Boolean))}`);
  for (const m of meetings.filter((_, i) => i % Math.max(1, Math.ceil(meetings.length / 40)) === 0).slice(0, 40)) {
    lines.push(`- ${month(m.startedAt)} ${m.clientId ? nameOf.get(m.clientId) : ""}: ${oneLine(m.title, 90)}`);
  }
  lines.push(`\nSome of what you finished yourself (newest first):`);
  for (const t of mineDone.slice(0, 70)) lines.push(`- ${month(t.completedAt)} ${nameOf.get(t.clientId)}: ${oneLine(t.title, 100)}`);
  if (!mineDone.length) {
    lines.push("(none assigned to you; the team's latest instead)");
    for (const t of done.slice(0, 40)) lines.push(`- ${month(t.completedAt)} ${nameOf.get(t.clientId)}: ${oneLine(t.title, 100)}`);
  }
  return lines.join("\n");
}

// ─── Google ─────────────────────────────────────────────────────────────────

class SourceProblem extends Error {}

async function googleClient(user: EffectiveUser, needs: "calendar" | "gmail" | "driveRead", what: string) {
  const { googleAuthForUser, googleProblemFor } = await import("@/server/google-auth");
  const g = await googleAuthForUser(user.id, { needs: [needs] });
  if (!g.ok) {
    throw new SourceProblem(
      googleProblemFor(g, g.reason === "server_misconfigured" ? "Google isn't set up on this server." : `Your Google account isn't connected to Foundry, so your ${what} couldn't be read.`),
    );
  }
  return { auth: g.client, email: g.email ?? null };
}

async function calendar({ user, from, to }: GatherInput): Promise<string> {
  const { auth, email } = await googleClient(user, "calendar", "calendar");
  const cal = google.calendar({ version: "v3", auth });
  const own = (email ?? user.email ?? "").split("@")[1]?.toLowerCase() ?? "";
  const events: import("googleapis").calendar_v3.Schema$Event[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 4; page++) {
    const res = await cal.events.list({ calendarId: "primary", timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: true, orderBy: "startTime", maxResults: 2500, pageToken });
    events.push(...(res.data.items ?? []));
    pageToken = res.data.nextPageToken ?? undefined;
    if (!pageToken) break;
  }
  const meetings = events.filter((e) => e.status !== "cancelled" && e.start?.dateTime && e.end?.dateTime && (e.attendees?.length ?? 0) >= 2);
  let hours = 0;
  const titles = new Map<string, number>();
  const domains = new Map<string, number>();
  const hoursByMonth = new Array(12).fill(0);
  let external = 0;
  let privateCount = 0;
  for (const e of meetings) {
    const start = new Date(e.start!.dateTime!);
    const h = Math.max(0, (new Date(e.end!.dateTime!).getTime() - start.getTime()) / 3_600_000);
    hours += h;
    hoursByMonth[start.getUTCMonth()] += h;
    // A private event is counted, never named.
    if (e.visibility === "private" || e.visibility === "confidential") privateCount += 1;
    else bump(titles, oneLine(e.summary, 70).replace(/\s*[-–|:].*$/, "") || "(untitled)");
    const outside = new Set(
      (e.attendees ?? [])
        .map((a) => (a.email ?? "").split("@")[1]?.toLowerCase())
        .filter((d): d is string => Boolean(d) && d !== own && !d.endsWith("calendar.google.com") && !d.endsWith("group.calendar.google.com")),
    );
    if (outside.size) external += 1;
    for (const d of outside) bump(domains, d);
  }
  const lines = [
    `Meetings with at least one other person: ${meetings.length}, about ${Math.round(hours)} hours. With people outside ${own || "your organisation"}: ${external}. Private (counted, not named): ${privateCount}.`,
    `Meetings by month: ${byMonth(meetings.map((e) => new Date(e.start!.dateTime!)))}`,
    `Hours by month: ${hoursByMonth.map((h, i) => (h ? `${MONTHS[i]} ${Math.round(h)}` : "")).filter(Boolean).join(", ") || "none"}`,
    `Organisations met most (by email domain): ${top(domains, 15).map(([d, n]) => `${d} ${n}`).join(", ") || "none"}`,
    "Most frequent meetings (title, times):",
    ...top(titles, 30).map(([t, n]) => `- ${t}: ${n}`),
  ];
  return lines.join("\n");
}

async function gmail({ user, from, to }: GatherInput): Promise<string> {
  const { auth } = await googleClient(user, "gmail", "email");
  const gm = google.gmail({ version: "v1", auth });
  const day = (d: Date) => `${d.getUTCFullYear()}/${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
  const range = `after:${day(from)} before:${day(new Date(to.getTime() + 86_400_000))}`;

  // Sent mail is counted exactly (ids only, cheap); received is Gmail's own estimate.
  const sentIds: string[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 12; page++) {
    const res = await gm.users.messages.list({ userId: "me", q: `in:sent ${range}`, maxResults: 500, pageToken });
    sentIds.push(...(res.data.messages ?? []).map((m) => m.id!).filter(Boolean));
    pageToken = res.data.nextPageToken ?? undefined;
    if (!pageToken) break;
  }
  const received = await gm.users.messages.list({ userId: "me", q: `in:inbox -category:promotions -category:social -category:forums ${range}`, maxResults: 1 });
  const important = await gm.users.messages.list({ userId: "me", q: `is:important -in:sent -category:promotions ${range}`, maxResults: 150 });

  async function headers(ids: string[], names: string[]) {
    const out: Record<string, string>[] = [];
    for (let i = 0; i < ids.length; i += 25) {
      const batch = await Promise.all(
        ids.slice(i, i + 25).map((id) =>
          gm.users.messages
            .get({ userId: "me", id, format: "metadata", metadataHeaders: names })
            .then((r) => Object.fromEntries((r.data.payload?.headers ?? []).map((h) => [String(h.name).toLowerCase(), String(h.value ?? "")])))
            .catch(() => null),
        ),
      );
      for (const b of batch) if (b) out.push(b);
    }
    return out;
  }
  // A spread of the year's sent mail, not just December's.
  const step = Math.max(1, Math.floor(sentIds.length / 180));
  const sentSample = await headers(sentIds.filter((_, i) => i % step === 0).slice(0, 180), ["To", "Subject", "Date"]);
  const inSample = await headers((important.data.messages ?? []).map((m) => m.id!).filter(Boolean), ["From", "Subject", "Date"]);

  const person = (raw: string) => {
    const first = raw.split(",")[0] ?? "";
    const m = /^\s*"?([^"<]*)"?\s*<([^>]+)>/.exec(first);
    const name = m?.[1]?.trim();
    const addr = (m?.[2] ?? first).trim().toLowerCase();
    return name || addr.split("@")[0] || "someone";
  };
  const orgOf = (raw: string) => (/@([^>\s,]+)/.exec(raw)?.[1] ?? "").toLowerCase();
  const wroteTo = new Map<string, number>();
  const wroteToOrg = new Map<string, number>();
  const heardFrom = new Map<string, number>();
  for (const h of sentSample) {
    bump(wroteTo, person(h.to ?? ""));
    if (orgOf(h.to ?? "")) bump(wroteToOrg, orgOf(h.to ?? ""));
  }
  for (const h of inSample) bump(heardFrom, person(h.from ?? ""));
  const subject = (s: string) => oneLine(s.replace(/^(\s*(re|fw|fwd)\s*:\s*)+/i, ""), 90);
  const seen = new Set<string>();
  const subjects: string[] = [];
  for (const h of [...sentSample, ...inSample].sort((a, b) => Date.parse(a.date ?? "") - Date.parse(b.date ?? ""))) {
    const s = subject(h.subject ?? "");
    if (!s || seen.has(s.toLowerCase())) continue;
    seen.add(s.toLowerCase());
    subjects.push(`- ${month(h.date ? new Date(h.date) : null)}: ${s}`);
  }
  return [
    `Emails you sent: ${sentIds.length}${sentIds.length >= 6000 ? "+" : ""}. Emails received in your inbox (Gmail's estimate, excluding promotions and social): about ${received.data.resultSizeEstimate ?? 0}.`,
    `You wrote most to (from a sample of ${sentSample.length} sent emails): ${top(wroteTo, 15).map(([p, n]) => `${p} ${n}`).join(", ") || "nobody"}`,
    `Organisations you wrote to most: ${top(wroteToOrg, 12).map(([d, n]) => `${d} ${n}`).join(", ") || "none"}`,
    `Important email came most from: ${top(heardFrom, 12).map(([p, n]) => `${p} ${n}`).join(", ") || "nobody"}`,
    "Subjects across the year (a sample, oldest first; email bodies were not read):",
    ...subjects.slice(0, 150),
  ].join("\n");
}

async function drive({ user, from, to }: GatherInput): Promise<string> {
  const { auth } = await googleClient(user, "driveRead", "Drive");
  const d = google.drive({ version: "v3", auth });
  const files: import("googleapis").drive_v3.Schema$File[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 3; page++) {
    const res = await d.files.list({
      q: `modifiedTime >= '${from.toISOString()}' and modifiedTime < '${to.toISOString()}' and trashed = false and 'me' in owners and mimeType != 'application/vnd.google-apps.folder'`,
      orderBy: "modifiedTime desc",
      pageSize: 200,
      pageToken,
      fields: "nextPageToken, files(name, mimeType, createdTime, modifiedTime)",
    });
    files.push(...(res.data.files ?? []));
    pageToken = res.data.nextPageToken ?? undefined;
    if (!pageToken) break;
  }
  const kind = (m: string | null | undefined) => (m ?? "").replace("application/vnd.google-apps.", "").replace(/^application\//, "").split(".").pop() || "file";
  const kinds = new Map<string, number>();
  for (const f of files) bump(kinds, kind(f.mimeType));
  const created = files.filter((f) => f.createdTime && new Date(f.createdTime) >= from);
  return [
    `Files you own that were edited this year: ${files.length}${files.length >= 600 ? "+" : ""}; created this year: ${created.length}. File contents were not read.`,
    `By type: ${top(kinds, 10).map(([k, n]) => `${k} ${n}`).join(", ") || "none"}`,
    `Created by month: ${byMonth(created.map((f) => new Date(f.createdTime!)))}`,
    "Files created this year (oldest first):",
    ...created
      .slice()
      .reverse()
      .slice(0, 140)
      .map((f) => `- ${month(f.createdTime)}: ${oneLine(f.name, 90)} (${kind(f.mimeType)})`),
  ].join("\n");
}

// ─── Slack ──────────────────────────────────────────────────────────────────

async function slack({ user, from, to }: GatherInput): Promise<string> {
  const { slackToken, memberChannels, namesFor } = await import("@/server/dispatch/assistant/tools-wide");
  const token = await slackToken({ user });
  if (!token) throw new SourceProblem("Slack isn't connected to Foundry.");
  const channels = (await memberChannels(token)).sort((a, b) => Number(a.shared) - Number(b.shared)).slice(0, 40);
  if (!channels.length) throw new SourceProblem("Foundry isn't in any Slack channels yet.");
  const { conversationHistory } = await import("@/server/slack/client");
  const { formatSlackText } = await import("@/server/slack-channel-updates");
  type Msg = { ts: string; user?: string; text?: string; subtype?: string; reply_count?: number };
  const oldest = String(Math.floor(from.getTime() / 1000));
  const rows: { name: string; shared: boolean; msgs: Msg[] }[] = [];
  for (let i = 0; i < channels.length; i += 6) {
    const batch = await Promise.all(
      channels.slice(i, i + 6).map(async (c) => {
        const msgs: Msg[] = [];
        let latest = String(Math.floor(to.getTime() / 1000));
        for (let page = 0; page < 6; page++) {
          const res = await conversationHistory(token, { channel: c.id, oldest, latest, limit: 200 }).catch(() => null);
          const got = ((res?.ok ? res.data.messages : []) ?? []) as Msg[];
          msgs.push(...got.filter((m) => !m.subtype));
          if (got.length < 200) break;
          latest = got[got.length - 1].ts;
        }
        return { name: c.name, shared: c.shared, msgs };
      }),
    );
    rows.push(...batch);
  }
  const posters = new Map<string, number>();
  for (const r of rows) for (const m of r.msgs) if (m.user) bump(posters, m.user);
  const names = await namesFor(token, top(posters, 30).map(([u]) => u));
  const who = (u?: string) => (u ? names.get(u) ?? "someone" : "an app");
  const active = rows.filter((r) => r.msgs.length).sort((a, b) => b.msgs.length - a.msgs.length);
  const total = active.reduce((n, r) => n + r.msgs.length, 0);
  const lines = [
    `Messages in the ${channels.length} channels Foundry is in: ${total}${total >= channels.length * 1200 ? "+" : ""}. Most active people: ${top(posters, 12).map(([u, n]) => `${who(u)} ${n}`).join(", ") || "none"}`,
  ];
  for (const r of active.slice(0, 25)) {
    const perUser = new Map<string, number>();
    for (const m of r.msgs) if (m.user) bump(perUser, m.user);
    lines.push(
      `\n#${r.name}${r.shared ? " (shared with a client: counted, not read)" : ""}: ${r.msgs.length} messages. By month: ${byMonth(r.msgs.map((m) => new Date(Number(m.ts) * 1000)))}. Most active: ${top(perUser, 5).map(([u, n]) => `${who(u)} ${n}`).join(", ")}`,
    );
    if (r.shared) continue;
    // The messages that got the most replies, then the longest: where the year's discussions were.
    const notable = r.msgs
      .filter((m) => (m.text ?? "").length > 40)
      .sort((a, b) => (b.reply_count ?? 0) - (a.reply_count ?? 0) || (b.text ?? "").length - (a.text ?? "").length)
      .slice(0, 5)
      .sort((a, b) => Number(a.ts) - Number(b.ts));
    for (const m of notable) lines.push(`- ${month(new Date(Number(m.ts) * 1000))} ${who(m.user)}: ${oneLine(formatSlackText(m.text ?? "", names), 220)}`);
  }
  return lines.join("\n");
}

// ─── GitHub ─────────────────────────────────────────────────────────────────

async function github({ user, clients, from, to }: GatherInput): Promise<string> {
  const { githubAccessFor } = await import("@/server/github-connection");
  const access = await githubAccessFor(user.workspaceId);
  if (!access) throw new SourceProblem("GitHub isn't connected for this workspace.");
  const { repoChoices } = await import("@/lib/dispatch/code");
  const { githubRequest } = await import("@/lib/github");
  const platforms = await prisma.clientPlatform.findMany({
    where: { clientId: { in: clients.map((c) => c.id) }, repoUrl: { not: null } },
    select: { name: true, repoUrl: true, clientId: true },
  });
  const nameOf = new Map(clients.map((c) => [c.id, c.name]));
  const repos = repoChoices(platforms).slice(0, 12);
  if (!repos.length) return "None of your clients has a GitHub repository linked on a platform, so there's no code to report.";
  const clientOf = (owner: string, repo: string) => {
    const p = platforms.find((x) => (x.repoUrl ?? "").toLowerCase().includes(`${owner}/${repo}`.toLowerCase()));
    return p ? nameOf.get(p.clientId) ?? "" : "";
  };
  type Commit = { commit: { message: string; author?: { name?: string; date?: string } | null } };
  const lines: string[] = [];
  let all = 0;
  for (const r of repos) {
    const commits: Commit[] = [];
    try {
      for (let page = 1; page <= 5; page++) {
        const got = await githubRequest<Commit[]>(
          `/repos/${r.owner}/${r.repo}/commits?since=${from.toISOString()}&until=${to.toISOString()}&per_page=100&page=${page}`,
          { token: access.token },
        );
        commits.push(...got);
        if (got.length < 100) break;
      }
    } catch {
      lines.push(`\n${r.owner}/${r.repo} (${clientOf(r.owner, r.repo)}): couldn't be read with Foundry's GitHub access.`);
      continue;
    }
    all += commits.length;
    const authors = new Map<string, number>();
    for (const c of commits) bump(authors, c.commit.author?.name ?? "someone");
    const dates = commits.map((c) => (c.commit.author?.date ? new Date(c.commit.author.date) : null)).filter((d): d is Date => Boolean(d));
    lines.push(
      `\n${r.owner}/${r.repo} (${clientOf(r.owner, r.repo)}, the default branch): ${commits.length}${commits.length >= 500 ? "+" : ""} commits. By month: ${byMonth(dates)}. Authors: ${top(authors, 6).map(([a, n]) => `${a} ${n}`).join(", ") || "none"}`,
    );
    const step = Math.max(1, Math.floor(commits.length / 12));
    for (const c of commits.filter((_, i) => i % step === 0).slice(0, 12).reverse()) {
      lines.push(`- ${month(c.commit.author?.date)}: ${oneLine(c.commit.message.split("\n")[0], 100)}`);
    }
  }
  return [`Commits across ${repos.length} repositories: ${all}.`, ...lines].join("\n");
}

// ─── All of it ──────────────────────────────────────────────────────────────

const READERS: Record<ReviewSource, (input: GatherInput) => Promise<string>> = { foundry, calendar, gmail, slack, drive, github };

/** Reads every source this person's review covers, side by side. Never throws: a failure is a section that says so. */
export async function gatherYear(input: GatherInput, sources: readonly ReviewSource[]): Promise<ReviewSection[]> {
  return Promise.all(
    sources.map(async (source): Promise<ReviewSection> => {
      try {
        return { source, ok: true, text: capText(await READERS[source](input)) };
      } catch (err) {
        const why =
          err instanceof SourceProblem
            ? err.message
            : `It couldn't be read this time (${oneLine(err instanceof Error ? err.message : String(err), 120)}). A Google or Slack connection may need renewing.`;
        return { source, ok: false, text: why };
      }
    }),
  );
}
