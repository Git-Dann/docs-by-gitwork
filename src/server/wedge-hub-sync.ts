/**
 * Sends what Foundry knows about Wedge to the Wedge data hub (§464), nightly from
 * GET /api/cron/wedge-hub-sync.
 *
 * Two things go, over the hub's intake routes, with a key that can send and never read:
 *   - notes: wiki pages, Pages, meetings, releases, changelog and platforms;
 *   - course requests: a name, a country and how many times it was asked for.
 *
 * ⚠️ The ids are `foundry:<kind>:<database id>`, and a copy is already there under them. Changing
 * the shape makes a second copy of everything instead of updating the first.
 *
 * ⚠️ WHAT NEVER GOES. The hub is another system with its own readers, so this is a list of what
 * is sent, not of what is held back: a new kind of record goes nowhere until it is added here.
 *   - Only rows filed to the Wedge client, in Gitwork's workspace.
 *   - Meetings: Google Meet only (a Foundry OS recording is its owner's private record, §430), and
 *     only the summary, decisions and action items. The transcript, attendees and action owners
 *     are never loaded, and email addresses in the text are hidden.
 *   - Pages: never a `teamOnly` one, never an archived one.
 *   - Platforms: name, purpose and link. Logins, credentials and notes are never loaded.
 *   - Documents, estimates, costs, invoices, staff, tasks and My work are not read at all.
 *   - All text goes through the redaction Dispatch uses for someone who can't see costs:
 *     credentials and amounts of money are hidden.
 *
 * Off, and quietly fine, until WEDGE_COURSE_API_URL and WEDGE_HUB_SEND_KEY are both set. Sending
 * everything every night is deliberate: the hub ignores a note that hasn't changed, so there is
 * nothing to remember here. Counts only are returned and logged, never content or the key.
 */

import { prisma } from "@/lib/prisma";
import { safeReleaseDocUrl } from "@/lib/tasks/releases";
import { safePlatformUrl } from "@/lib/wiki-platforms";
import { COURSE_REQUESTS_SLUGS } from "@/lib/wiki-sections";
import { redactMoney, redactSecrets } from "@/server/dispatch/assistant/redact";
import { jsonText } from "@/server/knowledge/sources";
import { sendOpsAlert } from "@/server/ops-alert";
import { readDecisions } from "@/server/wiki-meetings";

type Env = Record<string, string | undefined>;

export const NOTES_PER_CALL = 50;
export const REQUESTS_PER_CALL = 200;
/** The hub refuses a body over 4 MB, a note over 200,000 characters and a title over 300. */
export const MAX_CALL_BYTES = 3_000_000;
export const MAX_NOTE_CHARS = 199_000;
const MAX_TITLE_CHARS = 300;
const CUT = "\n\n[Cut here: this was longer than the hub takes. The rest is in Foundry.]";

const TIMEOUT_MS = 30_000;
const PAUSE_MS = 500;
const RETRY_MS = 3_000;
const MAX_RETRY_MS = 20_000;
/** No new call starts after this, so the run ends inside the route's 300 seconds. */
const BUDGET_MS = 230_000;

export const HUB_NOTE_KINDS = ["wiki", "page", "meeting", "release", "changelog", "platform"] as const;
export type HubNoteKind = (typeof HUB_NOTE_KINDS)[number];

export interface HubNote {
  id: string;
  title: string;
  body: string;
  url: string | null;
  /** YYYY-MM-DD. */
  date: string | null;
}

export interface HubCourseRequest {
  name: string;
  country: string | null;
  count: number;
}

interface HubConfig {
  origin: string;
  key: string;
}

/** Where to send and with what key, or why it is off. */
export function hubConfig(env: Env = process.env): HubConfig | { skipped: string } | { error: string } {
  const base = env.WEDGE_COURSE_API_URL?.trim();
  const key = env.WEDGE_HUB_SEND_KEY?.trim();
  if (!base || !key) return { skipped: "Off: set WEDGE_COURSE_API_URL and WEDGE_HUB_SEND_KEY to send Wedge's notes to its data hub." };
  try {
    const url = new URL(base);
    // The key and the notes only ever go over TLS.
    if (url.protocol === "https:") return { origin: url.origin, key };
  } catch {
    // Falls through to the same message.
  }
  return { error: "WEDGE_COURSE_API_URL must be a full https:// address." };
}

// ── Notes ────────────────────────────────────────────────────────────────────

const day = (d: Date | null | undefined) => (d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null);
const hide = (text: string) => redactMoney(redactSecrets(text));
const hideEmails = (text: string) => text.replace(/[^\s<>()[\]@,;:"']+@[^\s<>()[\]@,;:"']+\.[a-z]{2,}/gi, "[email hidden]");

function cut(text: string): string {
  if (text.length <= MAX_NOTE_CHARS) return text;
  // Never leave half of an emoji at the end.
  return text.slice(0, MAX_NOTE_CHARS).replace(/[\uD800-\uDBFF]$/, "") + CUT;
}

/** One note as the hub takes it, or null when there is nothing in it. */
export function hubNote(kind: HubNoteKind, id: string, note: { title: string; body: string; url: string | null; date: Date | null }): HubNote | null {
  const body = cut(hide(note.body).trim());
  if (!body) return null;
  return {
    id: `foundry:${kind}:${id}`,
    title: hide(note.title).replace(/\s+/g, " ").trim().slice(0, MAX_TITLE_CHARS) || "Untitled",
    body,
    url: note.url?.startsWith("https://") ? note.url : null,
    date: day(note.date),
  };
}

const SECRET_FIELD = /pass(word|wd)|secret|token|credential|api[-_]?key/i;
const SECRET_PARAM = /pass|secret|token|credential|key|sig|auth|code/i;

/** A platform's address without anything that signs someone in: no user:password, no keyed query, no fragment. */
export function platformLink(raw: string | null): string | null {
  const safe = safePlatformUrl(raw);
  if (!safe) return null;
  const url = new URL(safe);
  url.username = "";
  url.password = "";
  url.hash = "";
  for (const name of [...url.searchParams.keys()]) if (SECRET_PARAM.test(name)) url.searchParams.delete(name);
  return url.toString();
}

/** Structured wiki content without any field named like a credential, whose name jsonText would drop. */
function withoutSecretFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutSecretFields);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([k, v]) => !(typeof v === "string" && SECRET_FIELD.test(k)))
      .map(([k, v]) => [k, withoutSecretFields(v)]),
  );
}

const appBaseUrl = () => (process.env.NEXT_PUBLIC_APP_URL ?? "https://foundry.gitwork.co.uk").replace(/\/+$/, "");

/** Everything about this client that the hub is sent, as notes. Every query names the client. */
export async function loadHubNotes(client: { id: string; workspaceId: string; slug: string }): Promise<HubNote[]> {
  const { id: clientId, workspaceId } = client;
  const portal = `${appBaseUrl()}/app/portal/${client.slug}`;
  const inWiki = { wiki: { clientId } };

  // ⚠️ Explicit selects, never an include: what must not be sent is never even loaded.
  const [wiki, pages, meetings, releases, changelog, platforms] = await Promise.all([
    prisma.clientWikiPage.findMany({
      where: inWiki,
      select: { id: true, title: true, content: true, updatedAt: true },
      orderBy: { id: "asc" },
    }),
    prisma.wikiTextPage.findMany({
      where: { ...inWiki, teamOnly: false, archivedAt: null },
      select: { id: true, title: true, content: true, updatedAt: true },
      orderBy: { id: "asc" },
    }),
    prisma.meeting.findMany({
      // Named, not "anything but FOUNDRY_OS", so a new private source stays out by itself.
      where: { workspaceId, clientId, source: "GOOGLE_MEET" },
      select: {
        id: true,
        title: true,
        startedAt: true,
        createdAt: true,
        summary: true,
        decisions: true,
        actionItems: { select: { text: true, done: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
      },
      orderBy: { id: "asc" },
    }),
    prisma.clientRelease.findMany({
      where: { workspaceId, clientId },
      select: {
        id: true,
        version: true,
        name: true,
        changelogVersion: true,
        startDate: true,
        endDate: true,
        docUrl: true,
        updatedAt: true,
        // Counted, never named: a card's title can be an internal note.
        tasks: { where: { parentId: null, archivedAt: null }, select: { status: true } },
      },
      orderBy: { id: "asc" },
    }),
    prisma.clientChangelogEntry.findMany({
      where: inWiki,
      select: { id: true, platform: true, version: true, title: true, body: true, status: true, releasedAt: true, createdAt: true },
      orderBy: { id: "asc" },
    }),
    prisma.clientPlatform.findMany({
      where: { clientId },
      select: { id: true, name: true, platformType: true, url: true, updatedAt: true },
      orderBy: { id: "asc" },
    }),
  ]);

  const lines = (...parts: Array<string | null | false | undefined>) => parts.filter(Boolean).join("\n");
  const notes: Array<HubNote | null> = [
    ...wiki.map((p) =>
      hubNote("wiki", p.id, {
        title: p.title,
        body: typeof p.content === "string" ? p.content : jsonText(withoutSecretFields(p.content)).join("\n"),
        url: `${portal}/wiki`,
        date: p.updatedAt,
      }),
    ),
    ...pages.map((p) => hubNote("page", p.id, { title: p.title, body: p.content, url: `${portal}/wiki#pages`, date: p.updatedAt })),
    ...meetings.map((m) => {
      const decisions = readDecisions(m.decisions);
      const body = [
        m.summary?.trim() ? `Summary: ${m.summary.trim()}` : "",
        decisions.length ? `Decisions:\n${decisions.map((d) => `- ${d}`).join("\n")}` : "",
        m.actionItems.length ? `Action items:\n${m.actionItems.map((a) => `- ${a.done ? "(done) " : ""}${a.text}`).join("\n")}` : "",
      ]
        .filter(Boolean)
        .join("\n\n");
      return hubNote("meeting", m.id, { title: hideEmails(m.title), body: hideEmails(body), url: portal, date: m.startedAt ?? m.createdAt });
    }),
    ...releases.map((r) => {
      const doc = safeReleaseDocUrl(r.docUrl);
      return hubNote("release", r.id, {
        title: `Release ${r.version}${r.name ? `: ${r.name}` : ""}`,
        body: lines(
          `Version: ${r.version}`,
          r.name && `Name: ${r.name}`,
          r.changelogVersion && `Ships as: ${r.changelogVersion}`,
          r.startDate && `Starts: ${day(r.startDate)}`,
          r.endDate && `Ends: ${day(r.endDate)}`,
          r.tasks.length > 0 && `Cards done: ${r.tasks.filter((t) => t.status === "DONE").length} of ${r.tasks.length}`,
          doc && `Release document: ${doc}`,
        ),
        url: `${portal}/wiki#board`,
        date: r.endDate ?? r.startDate ?? r.updatedAt,
      });
    }),
    ...changelog.map((e) =>
      hubNote("changelog", e.id, {
        title: `${e.version} (${e.platform}): ${e.title}`,
        body: lines(
          `Version: ${e.version}`,
          `Platform: ${e.platform}`,
          e.status === "APPROVED" ? "Release notes: approved" : "Release notes: draft, not approved yet",
          e.releasedAt && `Released: ${day(e.releasedAt)}`,
          e.body?.trim() && `\n${e.body.trim()}`,
        ),
        url: `${portal}/wiki#changelog`,
        date: e.releasedAt ?? e.createdAt,
      }),
    ),
    ...platforms.map((p) => {
      const link = platformLink(p.url);
      return hubNote("platform", p.id, {
        title: hideEmails(p.name),
        body: hideEmails(lines(`Platform: ${p.name}`, p.platformType && `Purpose: ${p.platformType}`, link && `Link: ${link}`)),
        url: link ?? portal,
        date: p.updatedAt,
      });
    }),
  ];
  return notes.filter((n): n is HubNote => n !== null);
}

/** Batches of at most 50 notes and about 3 MB, in order. */
export function noteBatches(notes: readonly HubNote[], perCall = NOTES_PER_CALL, maxBytes = MAX_CALL_BYTES): HubNote[][] {
  const out: HubNote[][] = [];
  let batch: HubNote[] = [];
  let bytes = 0;
  for (const note of notes) {
    const size = Buffer.byteLength(JSON.stringify(note));
    if (batch.length && (batch.length >= perCall || bytes + size > maxBytes)) {
      out.push(batch);
      batch = [];
      bytes = 0;
    }
    batch.push(note);
    bytes += size;
  }
  if (batch.length) out.push(batch);
  return out;
}

// ── Course requests ──────────────────────────────────────────────────────────

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** An email, a link or a phone number typed into the box isn't a course. The hub drops these too. */
const NOT_A_NAME = /@|https?:|\d{7,}/;

/**
 * Running totals per course and country. A country that is an id (an old intake bug) can't be
 * turned into a name anywhere in Foundry, so those rows are left out and counted rather than
 * sent as "no country".
 */
export function groupCourseRequests(rows: ReadonlyArray<{ courseName: string; country: string | null }>): {
  requests: HubCourseRequest[];
  countryIsId: number;
  notAName: number;
} {
  const groups = new Map<string, HubCourseRequest>();
  let countryIsId = 0;
  let notAName = 0;
  for (const row of rows) {
    const name = row.courseName.trim();
    const country = row.country?.trim() || null;
    if (country && UUID.test(country)) {
      countryIsId++;
      continue;
    }
    if (!name || name.length > 100 || NOT_A_NAME.test(name) || (country && NOT_A_NAME.test(country))) {
      notAName++;
      continue;
    }
    const key = JSON.stringify([name.toLowerCase(), country?.toLowerCase() ?? null]);
    const group = groups.get(key);
    if (group) group.count++;
    else groups.set(key, { name, country, count: 1 });
  }
  return { requests: [...groups.values()], countryIsId, notAName };
}

// ── Sending ──────────────────────────────────────────────────────────────────

interface Delivery {
  sent: number;
  notSent: number;
  /** One line per refused call: its status and the hub's own error code, nothing else. */
  errors: string[];
  /** Set when the key was refused: nothing more is worth sending. */
  keyRefused: boolean;
  replies: Array<Record<string, unknown>>;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Answer = { ok: true; reply: Record<string, unknown> } | { ok: false; status: number | null; reason: string; retryAfterMs: number | null };

async function post(config: HubConfig, path: string, body: string): Promise<Answer> {
  try {
    const res = await fetch(`${config.origin}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "Foundry/1.0", Authorization: `Bearer ${config.key}` },
      body,
      cache: "no-store",
      // Never followed: the notes go to the address that was set, or nowhere.
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json = ((await res.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    if (res.ok) return { ok: true, reply: json };
    // Only the hub's short error code is kept. Its message could quote what was sent.
    const code = (json.error as { code?: unknown } | undefined)?.code;
    const after = Number(res.headers.get("retry-after"));
    return {
      ok: false,
      status: res.status,
      reason: `HTTP ${res.status}${typeof code === "string" && /^[a-z_]{1,40}$/.test(code) ? ` (${code})` : ""}`,
      retryAfterMs: Number.isFinite(after) && after > 0 ? after * 1000 : null,
    };
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    return { ok: false, status: null, reason: timedOut ? "no answer in time" : "couldn't be reached", retryAfterMs: null };
  }
}

/** Sends each batch in turn. A refused one is recorded and the next still goes, unless it was the key. */
async function deliver<T>(config: HubConfig, path: string, batches: T[][], toBody: (batch: T[]) => unknown, deadline: number): Promise<Delivery> {
  const out: Delivery = { sent: 0, notSent: 0, errors: [], keyRefused: false, replies: [] };
  for (const [i, batch] of batches.entries()) {
    if (out.keyRefused || Date.now() > deadline) {
      if (!out.keyRefused && !out.errors.includes("ran out of time")) out.errors.push("ran out of time");
      out.notSent += batch.length;
      continue;
    }
    if (i > 0) await sleep(PAUSE_MS);
    const body = JSON.stringify(toBody(batch));
    let answer = await post(config, path, body);
    if (!answer.ok && (answer.status === null || answer.status === 429 || answer.status >= 500)) {
      await sleep(Math.min(answer.retryAfterMs ?? RETRY_MS, MAX_RETRY_MS));
      answer = await post(config, path, body);
    }
    if (answer.ok) {
      out.sent += batch.length;
      out.replies.push(answer.reply);
      continue;
    }
    out.notSent += batch.length;
    out.errors.push(answer.reason);
    if (answer.status === 401 || answer.status === 403) out.keyRefused = true;
  }
  return out;
}

const total = (replies: Array<Record<string, unknown>>, field: string) =>
  replies.reduce((sum, r) => sum + (typeof r[field] === "number" ? (r[field] as number) : 0), 0);

export interface HubSyncCounts {
  notes: { found: Record<HubNoteKind, number>; sent: number; notSent: number; secretsRemovedByHub: number };
  courseRequests: { rows: number; courses: number; sent: number; notSent: number; keptByHub: number; countryIsId: number; notAName: number };
}

export type HubSyncResult = { skipped: string } | ({ ok: true } & HubSyncCounts) | ({ ok: false; error: string } & Partial<HubSyncCounts>);

/** A failure is reported as the backup's is: logged, and Gitwork's admins told. Counts and statuses only. */
async function failed(error: string, counts: Partial<HubSyncCounts> = {}): Promise<HubSyncResult> {
  console.error(`[wedge-hub-sync] ${error}`);
  await sendOpsAlert({ key: "wedge-hub-sync", title: "Wedge's notes didn't all reach its data hub", body: `${error} It tries again tomorrow night.` });
  return { ok: false, error, ...counts };
}

export async function runWedgeHubSync(workspaceId: string, env: Env = process.env): Promise<HubSyncResult> {
  const config = hubConfig(env);
  if ("skipped" in config) return config;
  if ("error" in config) return failed(config.error);
  const deadline = Date.now() + BUDGET_MS;

  const client = await prisma.workspaceClient.findFirst({
    where: { workspaceId, slug: { in: COURSE_REQUESTS_SLUGS } },
    select: { id: true, slug: true, wiki: { select: { id: true } } },
  });
  if (!client?.wiki) return failed("No wiki for this client.");

  const notes = await loadHubNotes({ id: client.id, workspaceId, slug: client.slug });
  const rows = await prisma.clientCourseRequest.findMany({
    where: { wikiId: client.wiki.id, status: { in: ["NEW", "SENT"] } },
    // Never `notes`: it holds what the golfer wrote.
    select: { courseName: true, country: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const grouped = groupCourseRequests(rows);
  const requestBatches: HubCourseRequest[][] = [];
  for (let i = 0; i < grouped.requests.length; i += REQUESTS_PER_CALL) requestBatches.push(grouped.requests.slice(i, i + REQUESTS_PER_CALL));

  const noteRun = await deliver(config, "/intake/notes", noteBatches(notes), (batch) => ({ name: "Foundry", notes: batch }), deadline);
  // The same key sends both, so a refused key stops here.
  const requestRun: Delivery = noteRun.keyRefused
    ? { sent: 0, notSent: grouped.requests.length, errors: [], keyRefused: true, replies: [] }
    : await deliver(config, "/intake/course-requests", requestBatches, (batch) => ({ requests: batch }), deadline);

  const counts: HubSyncCounts = {
    notes: {
      found: Object.fromEntries(HUB_NOTE_KINDS.map((k) => [k, notes.filter((n) => n.id.startsWith(`foundry:${k}:`)).length])) as Record<HubNoteKind, number>,
      sent: noteRun.sent,
      notSent: noteRun.notSent,
      secretsRemovedByHub: total(noteRun.replies, "removed_secrets"),
    },
    courseRequests: {
      rows: rows.length,
      courses: grouped.requests.length,
      sent: requestRun.sent,
      notSent: requestRun.notSent,
      keptByHub: total(requestRun.replies, "kept"),
      countryIsId: grouped.countryIsId,
      notAName: grouped.notAName,
    },
  };

  const errors = [...new Set([...noteRun.errors, ...requestRun.errors])];
  if (!errors.length) return { ok: true, ...counts };
  const missed = `${noteRun.notSent} notes and ${requestRun.notSent} course requests weren't sent`;
  return failed(
    noteRun.keyRefused || requestRun.keyRefused
      ? `The hub refused the key: ${errors.join(", ")}. Check WEDGE_HUB_SEND_KEY is a current key for sending, made for Foundry. ${missed}.`
      : `The hub didn't take everything: ${errors.join(", ")}. ${missed}.`,
    counts,
  );
}
