/**
 * wiki-course-feedback.ts — bridge from the Care/support module into the Wedge
 * wiki's Course Requests tracker.
 *
 * Wedge users' course requests arrive as support emails titled
 * "New Feedback from {username}". This lists those conversations as import
 * candidates and turns selected ones into draft ClientCourseRequest rows.
 *
 * Performance: the candidate scan and keyword match use the conversation's own
 * `preview` column (no per-row message join), so it stays cheap even with a
 * large support inbox. Full message bodies are fetched only for the small set
 * actually being imported.
 */

import { prisma } from "@/lib/prisma";
import { addCourseRequest, type CourseRequestRecord } from "@/server/wiki";
import { resolveAiConfig, completeText, parseJsonObject } from "@/server/ai-provider";
import { checkCourseName } from "@/lib/wiki-course-name";
import { isAiBudgetStopped } from "@/server/ai-budget-gate";

const FEEDBACK_SUBJECT = "New Feedback";
const PREVIEW_LEN = 240;
const SCAN_LIMIT = 150;
// The scan pages newest-first until it has SCAN_LIMIT *candidates* (not yet imported,
// not already declined). Without paging, 150 newer settled rows hid every older
// unseen one forever. Hard cap so a huge settled inbox can't make one sync unbounded.
const SCAN_PAGE = 150;
const SCAN_MAX_PAGES = 10;
// AI extraction batching — one completion per chunk, chunks run in parallel.
const AI_CHUNK = 25;
const AI_TEXT_CAP = 700;

export interface CourseFeedbackCandidate {
  conversationId: string;
  username: string;
  subject: string;
  preview: string;
  receivedAt: string;
  alreadyImported: boolean;
}

/**
 * Resolve the Care SupportClient for a Portal WorkspaceClient — by explicit
 * link first, then by a name/slug match (Wedge ↔ "Big Wedge").
 */
async function resolveSupportClient(workspaceClientId: string) {
  const linked = await prisma.supportClient.findFirst({
    where: { workspaceClientId },
    select: { id: true, workspaceId: true },
  });
  if (linked) return linked;

  const wc = await prisma.workspaceClient.findUnique({
    where: { id: workspaceClientId },
    select: { workspaceId: true, slug: true, name: true },
  });
  if (!wc) return null;

  return prisma.supportClient.findFirst({
    where: {
      workspaceId: wc.workspaceId,
      OR: [
        { slug: wc.slug },
        { name: { contains: wc.name, mode: "insensitive" } },
        { name: { contains: "wedge", mode: "insensitive" } },
      ],
    },
    select: { id: true, workspaceId: true },
  });
}

/**
 * Bounded scan of "New Feedback" conversations + their first message body.
 * The `preview` column here is just the subject, so the request text only lives
 * in the message body — fetched via the indexed [conversationId, createdAt]
 * lookup.
 *
 * ⚠️ The SCAN_LIMIT cap applies to CANDIDATES, not raw rows. `exclude` drops rows
 * already imported or already declined (with nothing new since), and the scan keeps
 * paging newest-first until it has SCAN_LIMIT candidates, runs out of rows, or hits
 * SCAN_MAX_PAGES. Capping raw rows meant that once the 150 newest were all settled,
 * older unseen conversations were never reached. With no `exclude` (the operator
 * picker, which shows imported rows flagged) this is simply the SCAN_LIMIT newest.
 */
async function scanFeedback(
  supportClientId: string,
  exclude: (c: { id: string; lastInboundAt: Date | null }) => boolean = () => false,
) {
  const out: Array<{
    id: string;
    customerLabel: string;
    subject: string;
    receivedAt: Date;
    lastInboundAt: Date | null;
    text: string;
  }> = [];
  const visited = new Set<string>();
  for (let page = 0; page < SCAN_MAX_PAGES && out.length < SCAN_LIMIT; page++) {
    const convos = await prisma.supportConversation.findMany({
      where: {
        clientId: supportClientId,
        subject: { contains: FEEDBACK_SUBJECT, mode: "insensitive" },
      },
      select: {
        id: true,
        customerLabel: true,
        subject: true,
        preview: true,
        receivedAt: true,
        lastInboundAt: true,
        messages: { orderBy: { createdAt: "asc" }, take: 1, select: { body: true } },
      },
      // `id` tiebreaker keeps skip-based paging stable when receivedAt ties.
      orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
      skip: page * SCAN_PAGE,
      take: SCAN_PAGE,
    });
    for (const c of convos) {
      // A row inserted mid-scan shifts the window; never take one twice.
      if (visited.has(c.id)) continue;
      visited.add(c.id);
      const lastInboundAt = c.lastInboundAt ?? null;
      if (exclude({ id: c.id, lastInboundAt })) continue;
      out.push({
        id: c.id,
        customerLabel: c.customerLabel,
        subject: c.subject,
        receivedAt: c.receivedAt,
        lastInboundAt,
        // Real request text is the first message body; subject/preview is just the title.
        text: (c.messages[0]?.body ?? c.preview ?? "").trim(),
      });
      if (out.length >= SCAN_LIMIT) break;
    }
    if (convos.length < SCAN_PAGE) break;
  }
  return out;
}

/** Why the classifier declined a conversation — the `verdict` stored on a seen row. */
export type CourseFeedbackSeenVerdict =
  | "not_course"
  | "no_named_course"
  | "rejected_name"
  | "duplicate_name";

interface ImportState {
  /** The wiki's id — null when the client has no wiki yet (nothing can be recorded). */
  wikiId: string | null;
  /** Conversations already turned into a course request. */
  imported: Set<string>;
  /** Conversations the classifier already declined → when it did. */
  seen: Map<string, Date>;
}

/**
 * One read of the wiki's import bookkeeping: what was imported (by source conversation)
 * and what the classifier already looked at and declined.
 */
async function loadImportState(workspaceClientId: string): Promise<ImportState> {
  const wiki = await prisma.clientWiki.findUnique({
    where: { clientId: workspaceClientId },
    select: {
      id: true,
      courseRequests: { select: { sourceConversationId: true } },
      courseFeedbackSeen: { select: { conversationId: true, seenAt: true } },
    },
  });
  return {
    wikiId: wiki?.id ?? null,
    imported: new Set(
      (wiki?.courseRequests ?? [])
        .map((r) => r.sourceConversationId)
        .filter((id): id is string => !!id),
    ),
    seen: new Map((wiki?.courseFeedbackSeen ?? []).map((r) => [r.conversationId, r.seenAt])),
  };
}

/**
 * Has the classifier already declined this conversation, with nothing new since?
 *
 * A customer message newer than the verdict re-opens it: the golfer may have replied
 * with the course name the first message lacked. `lastInboundAt` null with a seen row
 * means no newer evidence — stay declined.
 */
export function isSettledAsSeen(
  seenAt: Date | undefined,
  lastInboundAt: Date | null | undefined,
): boolean {
  if (!seenAt) return false;
  if (!lastInboundAt) return true;
  return lastInboundAt.getTime() <= seenAt.getTime();
}

async function alreadyImportedIds(workspaceClientId: string): Promise<Set<string>> {
  const wiki = await prisma.clientWiki.findUnique({
    where: { clientId: workspaceClientId },
    select: { courseRequests: { select: { sourceConversationId: true } } },
  });
  return new Set(
    (wiki?.courseRequests ?? [])
      .map((r) => r.sourceConversationId)
      .filter((id): id is string => !!id),
  );
}

/**
 * Normalized set of existing non-rejected course names — for name-based dedup so the
 * auto-import never adds a course that's already tracked (e.g. one already synced from
 * the Big Wedge API), only genuinely new ones.
 */
async function existingCourseNames(workspaceClientId: string): Promise<Set<string>> {
  const wiki = await prisma.clientWiki.findUnique({
    where: { clientId: workspaceClientId },
    select: { courseRequests: { select: { courseName: true, status: true } } },
  });
  return new Set(
    (wiki?.courseRequests ?? [])
      .filter((r) => r.status !== "REJECTED")
      .map((r) => r.courseName.trim().toLowerCase())
      .filter(Boolean),
  );
}

/** List "New Feedback from …" support conversations as course-request import candidates. */
export async function listCourseFeedbackCandidates(
  workspaceClientId: string,
): Promise<CourseFeedbackCandidate[]> {
  const support = await resolveSupportClient(workspaceClientId);
  if (!support) return [];

  const [convos, imported] = await Promise.all([
    scanFeedback(support.id),
    alreadyImportedIds(workspaceClientId),
  ]);

  return convos.map((c) => ({
    conversationId: c.id,
    username: c.customerLabel,
    subject: c.subject,
    preview: c.text.slice(0, PREVIEW_LEN),
    receivedAt: c.receivedAt.toISOString(),
    alreadyImported: imported.has(c.id),
  }));
}

interface FeedbackItem {
  id: string;
  customerLabel: string;
  subject: string;
  receivedAt: Date;
  lastInboundAt?: Date | null;
  text: string;
}

/** Fetch the bodies for a specific set of conversation ids (for explicit-selection imports). */
async function fetchConvoBodies(supportClientId: string, ids: string[]): Promise<FeedbackItem[]> {
  if (ids.length === 0) return [];
  const convos = await prisma.supportConversation.findMany({
    where: { id: { in: ids }, clientId: supportClientId },
    select: {
      id: true,
      customerLabel: true,
      subject: true,
      receivedAt: true,
      preview: true,
      messages: { orderBy: { createdAt: "asc" }, take: 1, select: { body: true } },
    },
  });
  return convos.map((c) => ({
    id: c.id,
    customerLabel: c.customerLabel,
    subject: c.subject,
    receivedAt: c.receivedAt,
    text: (c.messages[0]?.body ?? c.preview ?? "").trim(),
  }));
}

interface AiCourseVerdict {
  isCourseRequest: boolean;
  courseName: string;
  country: string;
}

/**
 * Batched AI extraction: classify each feedback as a golf-course request (add or
 * a correction to a specific named course) vs. an app bug / feature idea / general
 * feedback, and pull out the course name + country. One completion per AI_CHUNK
 * items, chunks run in parallel. Returns a map keyed by conversation id.
 *
 * Graceful: if no AI key is configured or a chunk fails, those items are simply
 * absent from the map (the caller imports them unfilled rather than erroring).
 */
async function aiExtractCourses(
  workspaceClientId: string,
  items: FeedbackItem[],
): Promise<{ verdicts: Map<string, AiCourseVerdict>; aiUsed: boolean }> {
  const verdicts = new Map<string, AiCourseVerdict>();
  if (items.length === 0) return { verdicts, aiUsed: false };

  const wc = await prisma.workspaceClient.findUnique({
    where: { id: workspaceClientId },
    select: {
      workspaceId: true,
      workspace: {
        select: {
          aiProvider: true,
          anthropicApiKey: true,
          platformAiKeysAllowed: true,
          anthropicModel: true,
          openaiApiKey: true,
          openaiModel: true,
          geminiApiKey: true,
          geminiModel: true,
          localLlmUrl: true,
          localLlmModel: true,
        },
      },
    },
  });
  if (!wc?.workspace) return { verdicts, aiUsed: false };
  const config = resolveAiConfig(wc.workspace);
  if (!config.apiKey) return { verdicts, aiUsed: false };

  const system =
    "You triage user feedback for the Big Wedge Golf scoring app. A feedback item is a " +
    "COURSE REQUEST only if it asks to add a specific named golf course, or reports that a " +
    "specific named course's data (holes, tees, pars, yardages, layout) is wrong. App bugs " +
    "(sign-in/search/sync errors), feature ideas, praise, and general comments are NOT course " +
    "requests. Extract the golf course's name and the country it is in.\n" +
    // Everything below exists because of three real rows where the golfer never named a
    // course and the model supplied one anyway — "home course", "HS2 Renovated Course
    // (Home Course)", and "Ardlodge" taken from the sender's email domain.
    "CRITICAL — the course must be NAMED BY THE USER:\n" +
    "- If the message complains about a course but never states its name, set " +
    "isCourseRequest false. A complaint you cannot act on is not a request.\n" +
    "- \"my home course\", \"my local club\", \"the course near me\" are NOT names.\n" +
    "- NEVER take a name from the sender's email address, domain or signature.\n" +
    "- NEVER build a name out of surrounding words (e.g. from \"my home course was " +
    "renovated due to hs2\", do not produce \"HS2 Renovated Course\").\n" +
    "- If you are not copying a name the user wrote, return an empty courseName.";

  const chunks: FeedbackItem[][] = [];
  for (let i = 0; i < items.length; i += AI_CHUNK) chunks.push(items.slice(i, i + AI_CHUNK));

  const results = await Promise.all(
    chunks.map(async (chunk) => {
      const list = chunk
        .map((c, i) => `[${i}] ${(c.text || c.subject).slice(0, AI_TEXT_CAP).replace(/\s+/g, " ")}`)
        .join("\n");
      const user =
        `Feedback items:\n${list}\n\n` +
        `Return ONLY JSON: {"results":[{"i":<index>,"isCourseRequest":true|false,` +
        `"courseName":"<name or empty>","country":"<full country name or empty>"}]}. ` +
        `One entry per item. If it is not a course request, set isCourseRequest false and leave ` +
        `courseName/country empty. If a course is named but you cannot tell the country, leave ` +
        `country empty — do not guess.`;
      try {
        // Pure classification (course-request? + name + country) — Haiku-class work.
        // "light" routes to the cheaper model (~3.75× less) with no quality loss here.
        const raw = await completeText({
          config,
          system,
          user,
          maxTokens: 1500,
          tier: "light",
          usageContext: { module: "WIKI", workspaceId: wc.workspaceId, operation: "courseFeedback" },
        });
        const parsed = parseJsonObject<{ results?: Array<{ i: number; isCourseRequest?: boolean; courseName?: string; country?: string }> }>(raw);
        for (const r of parsed?.results ?? []) {
          const item = chunk[r.i];
          if (!item) continue;
          verdicts.set(item.id, {
            isCourseRequest: Boolean(r.isCourseRequest),
            courseName: (r.courseName ?? "").trim(),
            country: (r.country ?? "").trim(),
          });
        }
      } catch (err) {
        // §376: the AI budget's hard stop is expected, not a fault: the items wait for a later run.
        if (isAiBudgetStopped(err)) return;
        // ⚠️ This used to be a bare `catch {}` with the comment "chunk failed — leave
        // its items unfilled". That is how a RETIRED MODEL ID looked identical to "the
        // feedback simply contained no courses": every call 404'd, every chunk was
        // swallowed, and the only visible symptom was 389 rows named "Untitled Course"
        // on a client's wiki three days later (§53). Name the model, because the
        // likeliest cause of a total classifier failure is that the pin went stale.
        console.error(
          `[course-feedback] AI chunk failed (${chunk.length} item(s), provider ` +
            `${config.provider}, model ${config.model}, light tier) — items left ` +
            `unclassified and will NOT be imported:`,
          err,
        );
      }
    }),
  );
  void results;

  return { verdicts, aiUsed: verdicts.size > 0 };
}

export interface CourseImportOptions {
  /** Explicit conversations to import (manual triage). */
  conversationIds?: string[];
  /** Keyword filter when scanning all not-yet-imported feedback. */
  keywords?: string[];
  /** Run AI extraction to pre-fill course name + country. Default true. */
  aiExtract?: boolean;
  /** Skip items AI judges not to be course requests. Default: true unless conversationIds given. */
  onlyCourseRequests?: boolean;
}

export interface CourseImportResult {
  created: CourseRequestRecord[];
  skipped: number;
  scanned: number;
  aiUsed: boolean;
  /** Auto mode found work but the classifier did not run, so NOTHING was imported.
   *  Distinct from `scanned: 0` — "we could not look" is not "there was nothing there". */
  classifierUnavailable?: boolean;
}

/**
 * Unified course-feedback import. Resolves which conversations to process
 * (explicit ids, keyword-matched, or all not-yet-imported), runs one batched AI
 * pass to classify + extract course name/country, then creates pre-filled draft
 * requests — skipping non-course feedback when onlyCourseRequests is on.
 */
export async function runCourseFeedbackImport(
  workspaceClientId: string,
  opts: CourseImportOptions,
): Promise<CourseImportResult> {
  const support = await resolveSupportClient(workspaceClientId);
  if (!support) return { created: [], skipped: 0, scanned: 0, aiUsed: false };

  const state = await loadImportState(workspaceClientId);
  const already = state.imported;

  let items: FeedbackItem[];
  if (opts.conversationIds?.length) {
    // ⚠️ Explicit selection ignores the seen list: an operator who ticked a row the
    // classifier declined is overruling it, and is about to name the course themselves.
    const ids = opts.conversationIds.filter((id) => !already.has(id));
    items = await fetchConvoBodies(support.id, ids);
  } else {
    // Excluded inside the scan, so the cap counts only real candidates: already
    // imported, or already judged and declined with no new customer message since
    // (don't pay to re-classify it on every sync forever).
    const all = await scanFeedback(
      support.id,
      (c) => already.has(c.id) || isSettledAsSeen(state.seen.get(c.id), c.lastInboundAt),
    );
    const needles = (opts.keywords ?? []).map((k) => k.toLowerCase()).filter(Boolean);
    items = all.filter((c) => {
      if (needles.length === 0) return true;
      const hay = `${c.subject} ${c.text}`.toLowerCase();
      return needles.some((n) => hay.includes(n));
    });
  }

  if (items.length === 0) return { created: [], skipped: 0, scanned: 0, aiUsed: false };

  const aiExtract = opts.aiExtract ?? true;
  const { verdicts, aiUsed } = aiExtract
    ? await aiExtractCourses(workspaceClientId, items)
    : { verdicts: new Map<string, AiCourseVerdict>(), aiUsed: false };

  const wantOnlyCourse = opts.onlyCourseRequests ?? !opts.conversationIds?.length;

  /**
   * ⚠️ Auto mode FAILS CLOSED when the classifier did not run. It used to fail OPEN —
   * `onlyCourse = wantOnlyCourse && aiUsed` — on the reasoning that "an AI outage can't
   * silently drop everything, so fall back to importing unfilled".
   *
   * That reasoning is wrong twice over, and it produced 389 junk rows on a live client
   * wiki (Wedge, 16 Sept 2026) that the client then reported:
   *
   *   1. `aiUsed` false disables EVERY guard at once — the is-this-even-a-course-request
   *      filter, the require-a-real-name check, and the dedupe. So one failed AI call
   *      turns every "New Feedback" email into a course request named "" — rendered to
   *      the client as "Untitled Course". Handicap questions and Apple Watch requests
   *      filed as courses to go and license.
   *   2. Nothing is actually "dropped" by importing none of them. The scan re-runs on
   *      every sync and dedupes on `sourceConversationId`, so a skipped batch is picked
   *      up whole by the next run that has a working classifier. The cost of waiting is
   *      one sync; the cost of importing unfilled is junk in front of the client and a
   *      person deleting rows by hand.
   *
   * This is §35's rule one layer out: a failed check must not become a confident
   * assertion. "We could not classify these" is not "these are all course requests".
   *
   * Explicit manual selection is unaffected — an operator who ticked specific rows chose
   * them, and is about to fill the name in themselves.
   */
  if (wantOnlyCourse && !aiUsed) {
    console.error(
      `[course-feedback] classifier unavailable — skipped ${items.length} item(s) for ` +
        `client ${workspaceClientId} rather than importing them unclassified. ` +
        `They will be re-scanned on the next sync.`,
    );
    return {
      created: [],
      skipped: items.length,
      scanned: items.length,
      aiUsed: false,
      classifierUnavailable: true,
    };
  }

  const onlyCourse = wantOnlyCourse;

  // In auto / only-course mode, dedupe by course name against what's already tracked
  // AND within this batch, and require a real name — so we never create duplicates or
  // empty-named junk, only genuinely new course requests. (Explicit manual selection
  // keeps the old behaviour — nothing is silently dropped there.)
  const existingNames = onlyCourse ? await existingCourseNames(workspaceClientId) : new Set<string>();
  const batchNames = new Set<string>();

  const created: CourseRequestRecord[] = [];
  /**
   * Declined items to remember. ⚠️ Only items with a REAL verdict `v` go in here. An item
   * whose chunk failed (no verdict) is skipped by the name check below too, but must be
   * re-classified next sync, so it is never recorded — "we could not classify it" is not
   * "it is not a course request" (§53.3).
   */
  const declined: DeclinedItem[] = [];
  let skipped = 0;
  for (const c of items) {
    const v = verdicts.get(c.id);
    if (onlyCourse && v && !v.isCourseRequest) {
      declined.push({ id: c.id, verdict: "not_course", reason: null });
      skipped++;
      continue;
    }
    const name = (v?.courseName || "").trim();
    if (onlyCourse) {
      // ⚠️ The name must be one the GOLFER wrote, not one the model assembled. A prompt
      // instruction is a request, not a guarantee — see `checkCourseName`, which rejects
      // placeholders ("home course") and names that appear nowhere in the golfer's own
      // message ("Ardlodge", lifted from the sender's email domain).
      const verdict = checkCourseName(name, c.text);
      if (!verdict.usable) {
        console.warn(
          `[course-feedback] rejected extracted name ${JSON.stringify(name)} ` +
            `(${verdict.reason}) for conversation ${c.id} — not imported.`,
        );
        if (v) {
          declined.push({
            id: c.id,
            verdict: verdict.reason === "empty" ? "no_named_course" : "rejected_name",
            reason: verdict.reason === "empty" ? null : `${verdict.reason}: ${name.slice(0, 200)}`,
          });
        }
        skipped++;
        continue;
      }
      const norm = name.toLowerCase();
      if (existingNames.has(norm) || batchNames.has(norm)) {
        declined.push({ id: c.id, verdict: "duplicate_name", reason: name.slice(0, 200) });
        skipped++;
        continue;
      }
      batchNames.add(norm);
    }
    const date = c.receivedAt.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
    const notes = `From ${c.customerLabel} (${date}):\n${c.text}`;
    created.push(
      await addCourseRequest(workspaceClientId, {
        courseName: name,
        country: v?.country || null,
        notes,
        status: "NEW",
        sourceConversationId: c.id,
      }),
    );
  }
  await recordSeen(state.wikiId, declined);
  return { created, skipped, scanned: items.length, aiUsed };
}

interface DeclinedItem {
  id: string;
  verdict: CourseFeedbackSeenVerdict;
  reason: string | null;
}

/**
 * Remember declined conversations so the next sync skips them. Upsert, because a
 * conversation re-opened by a new customer message and declined again must move its
 * `seenAt` forward. Best-effort: a failure here costs one re-classification, never the
 * import that already happened.
 */
async function recordSeen(wikiId: string | null, declined: DeclinedItem[]): Promise<void> {
  if (!wikiId || declined.length === 0) return;
  const now = new Date();
  const results = await Promise.allSettled(
    declined.map((d) =>
      prisma.wikiCourseFeedbackSeen.upsert({
        where: { wikiId_conversationId: { wikiId, conversationId: d.id } },
        create: { wikiId, conversationId: d.id, verdict: d.verdict, reason: d.reason, seenAt: now },
        update: { verdict: d.verdict, reason: d.reason, seenAt: now },
      }),
    ),
  );
  const failed = results.filter((r) => r.status === "rejected").length;
  if (failed > 0) {
    console.error(
      `[course-feedback] could not record ${failed} of ${declined.length} declined ` +
        `conversation(s) as seen — they will be re-classified next sync.`,
    );
  }
}

/**
 * Import all not-yet-imported "New Feedback" conversations whose subject or body
 * mentions any of the given keywords. Thin wrapper over runCourseFeedbackImport.
 */
export async function importMatchingCourseFeedback(
  workspaceClientId: string,
  keywords: string[],
): Promise<CourseRequestRecord[]> {
  if (keywords.length === 0) return [];
  return (await runCourseFeedbackImport(workspaceClientId, { keywords })).created;
}

/** Import explicitly-selected feedback conversations (AI pre-fills, keeps all selected). */
export async function importCourseFeedback(
  workspaceClientId: string,
  conversationIds: string[],
): Promise<CourseRequestRecord[]> {
  if (conversationIds.length === 0) return [];
  return (await runCourseFeedbackImport(workspaceClientId, { conversationIds, onlyCourseRequests: false })).created;
}
