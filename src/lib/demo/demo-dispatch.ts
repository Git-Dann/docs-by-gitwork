/**
 * Dispatch on the demo pages: canned answers streamed the way the real route streams them, so
 * the panel's layout, streaming, sources and confirm cards can be checked without a database
 * or an API key. No model is called. The brief is the real one (`buildBrief`) over sample tasks.
 */

import { buildBrief, type BriefTask } from "@/lib/dispatch/brief";
import { KNOWLEDGE_SOURCES } from "@/lib/dispatch/sources";

interface DemoEvent {
  event: string;
  data: unknown;
}

function answerFor(question: string): DemoEvent[] {
  const q = question.toLowerCase();
  const status = (text: string): DemoEvent => ({ event: "status", data: { text } });
  const words = (text: string): DemoEvent[] => text.match(/\S+\s*/g)!.map((w) => ({ event: "text", data: { delta: w } }));
  if (q.includes("feedback")) {
    return [
      status("Searching tasks"),
      ...words(
        "I checked the 3 points against the board.\n\n- **Login loop on iOS 17**: already fixed in “Session refresh on iOS”, shipped in v1.4.0. Worth telling the client.\n- **Export to CSV**: new. Suggested owner: Priya (she did the last export work).\n- **Slow search**: same as “Search paging”, still in progress. I've proposed a comment linking the report.\n\nConfirm below and I'll create the new task and add the comment.",
      ),
      { event: "action", data: { id: "demo-a1", kind: "create_tasks", title: "Create 1 task on Northwind Studio", lines: ["Add CSV export to reports · unassigned (suggested: Priya)"] } },
      { event: "action", data: { id: "demo-a2", kind: "comment", title: "Comment on “Search paging”", lines: ["Client reported slow search again on 25 Nov."] } },
      { event: "sources", data: [{ kind: "task", id: "t1", label: "Session refresh on iOS", href: "/demo/tasks" }, { kind: "task", id: "t2", label: "Search paging", href: "/demo/tasks" }] },
    ];
  }
  return [
    status("Looking at your tasks"),
    status("Checking where the project stands"),
    ...words(
      "Here's your week on Northwind Studio.\n\n- **Harden webhook retry handling** is in progress, due Friday. It's flagged: check with the client how long a retry may take.\n- **Migrate image uploads to R2** is next, due Monday.\n- **Saved searches** has been in progress for 8 days, so it may be stuck. Worth a quick check-in.\n\nI couldn't see any due dates on 3 of your tasks, so I can't say whether those are on time.",
    ),
    { event: "sources", data: [{ kind: "overview", id: "c1", label: "Northwind Studio board", href: "/demo/tasks" }, { kind: "slack", id: "s1", label: "#northwind-internal" }] },
  ];
}

/** A Response streaming canned server-sent events for one question. */
export function demoDispatchStream(body: string | null | undefined): Response {
  let question = "";
  try {
    question = String((JSON.parse(body ?? "{}") as { question?: string }).question ?? "");
  } catch {
    /* ignore */
  }
  const events: DemoEvent[] = [{ event: "conversation", data: { id: "demo-conversation" } }, ...answerFor(question), { event: "done", data: {} }];
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      for (const e of events) {
        controller.enqueue(encoder.encode(`event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`));
        await new Promise((r) => setTimeout(r, e.event === "text" ? 18 : 350));
      }
      controller.close();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
}

const DAY = 86_400_000;

/** Sample work on the demo client, dated from today so the brief always has something to say. */
function demoTasks(now: Date): BriefTask[] {
  const at = (days: number) => new Date(now.getTime() + days * DAY).toISOString();
  const t = (id: string, title: string, over: Partial<BriefTask>): BriefTask => ({
    id,
    title,
    status: "TODO",
    dueDate: null,
    startedAt: null,
    createdAt: at(-20),
    assignees: ["Priya Shah"],
    mine: true,
    flagged: false,
    blocked: false,
    subtaskCount: 0,
    subtaskDoneCount: 0,
    release: "v1.5.0",
    ...over,
  });
  return [
    t("demo-t1", "Saved searches", { status: "DOING", startedAt: at(-8), subtaskCount: 4, subtaskDoneCount: 2 }),
    t("demo-t2", "Harden webhook retry handling", { status: "DOING", startedAt: at(-2), dueDate: at(2), flagged: true }),
    t("demo-t3", "Fix receipt totals rounding", { dueDate: at(-2) }),
    t("demo-t4", "Migrate image uploads to R2", { dueDate: at(5), createdAt: at(-3) }),
    t("demo-t5", "Onboarding copy from the client", { blocked: true }),
    t("demo-t6", "Search paging", { status: "IN_REVIEW", startedAt: at(-1), assignees: ["Sam Okafor"], mine: false }),
    t("demo-t7", "Dark mode for settings", { assignees: [], mine: false, createdAt: at(-4) }),
  ];
}

function demoBrief(taskId: string | null) {
  const now = new Date();
  const open = demoTasks(now);
  const brief = buildBrief({
    now,
    clientName: "Northwind Studio",
    isAdmin: false,
    open,
    doneThisWeek: [{ ...open[0], id: "demo-d1", title: "Session refresh on iOS", status: "DONE", createdAt: new Date(now.getTime() - 5 * DAY).toISOString() }],
    releases: [{ version: "v1.5.0", startDate: null, endDate: new Date(now.getTime() + 6 * DAY).toISOString(), done: 9, total: 14 }],
    focus: open.find((t) => t.id === taskId) ?? null,
  });
  return { ...brief, client: { slug: "northwind", name: "Northwind Studio" } };
}

/** The other Dispatch routes on the demo. */
/** Sources switched off on the demo's Knowledge base, kept for the page's life. */
const demoDisabled = new Set<string>(["web"]);
/** No Figma token to begin with, so the demo shows the Figma row's connect form; saving one "connects" it. */
let demoFigmaConnected = false;

/** Dispatch → Knowledge base on sample figures (§244): the real sources list, invented state. */
function demoKnowledge() {
  const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const facts: Record<string, { state: "ready" | "partly" | "setup"; detail: string; stats: { label: string; value: string }[]; lastUsedAt: string | null; uses: number; lastSyncedAt: string | null }> = {
    foundry: { state: "ready", detail: "Always on. Read as the person asking; admins reach every action.", stats: [{ label: "Active clients", value: "13" }, { label: "Open tasks", value: "412" }, { label: "Wiki pages", value: "186" }, { label: "Documents", value: "74" }, { label: "Team", value: "21" }], lastUsedAt: ago(0.2), uses: 640, lastSyncedAt: ago(5) },
    library: { state: "partly", detail: "1 file needs a look on the Library tab.", stats: [{ label: "Files ready", value: "9 of 11" }, { label: "Open to everyone at Gitwork", value: "3" }], lastUsedAt: ago(2), uses: 41, lastSyncedAt: ago(0.5) },
    gmail: { state: "partly", detail: "Admins and Super Admins only. Each reads only their own mailbox, and never in a Slack channel.", stats: [{ label: "People connected", value: "7 of 21" }], lastUsedAt: ago(3), uses: 18, lastSyncedAt: null },
    meetings: { state: "ready", detail: "Scribe brings in Google Meet notes as they're written.", stats: [{ label: "Meetings, last 30 days", value: "38" }], lastUsedAt: ago(26), uses: 22, lastSyncedAt: ago(3) },
    drive: { state: "partly", detail: "7 of 21 people have connected Google; it reads Drive as each of them.", stats: [{ label: "Clients with a Drive folder", value: "9 of 13" }, { label: "People connected", value: "7 of 21" }], lastUsedAt: ago(4), uses: 51, lastSyncedAt: null },
    slack: { state: "ready", detail: "Foundry's app is in 16 channels; add it to a channel to include it.", stats: [{ label: "Channels Foundry is in", value: "16" }, { label: "Clients with an internal channel", value: "11 of 13" }], lastUsedAt: ago(1), uses: 133, lastSyncedAt: null },
    calendar: { state: "partly", detail: "Each person's own calendar; 7 of 21 have connected Google.", stats: [{ label: "People connected", value: "7 of 21" }], lastUsedAt: ago(30), uses: 9, lastSyncedAt: null },
    github: { state: "ready", detail: "Gitwork's GitHub account reads 14 linked repositories.", stats: [{ label: "Repositories linked", value: "14" }], lastUsedAt: ago(52), uses: 17, lastSyncedAt: null },
    figma: demoFigmaConnected
      ? { state: "ready", detail: "The workspace's Figma token reads 6 linked designs.", stats: [{ label: "Figma designs linked", value: "6" }], lastUsedAt: null, uses: 0, lastSyncedAt: null }
      : { state: "setup", detail: "No Figma token yet.", stats: [{ label: "Figma designs linked", value: "6" }], lastUsedAt: null, uses: 0, lastSyncedAt: null },
    web: { state: "ready", detail: "Screenshots only of a client's own live or staging addresses.", stats: [{ label: "Platforms with an address", value: "19" }], lastUsedAt: null, uses: 0, lastSyncedAt: null },
    memory: { state: "ready", detail: "Each person's notes, only ever read into their own chats.", stats: [{ label: "Notes", value: "23" }, { label: "People using it", value: "8" }], lastUsedAt: ago(6), uses: 12, lastSyncedAt: null },
  };
  return {
    checkedAt: new Date().toISOString(),
    sources: KNOWLEDGE_SOURCES.map(({ tools, ...s }) => {
      const f = facts[s.id];
      return { ...s, state: f.state, detail: f.detail, stats: f.stats, lastUsedAt: f.lastUsedAt, usesLast30Days: f.uses, lastSyncedAt: f.lastSyncedAt, enabled: !demoDisabled.has(s.id), toolCount: tools.length };
    }),
  };
}

/** The link check on the Knowledge base's Figma and GitHub rows (§173), on invented clients. */
function demoLinks() {
  const ok = (kind: "design" | "repo", name: string) => ({ kind, name, url: null, ok: true, problem: null, fix: null });
  return {
    checkedAt: new Date().toISOString(),
    clients: [
      {
        clientId: "demo-c1",
        clientName: "Northwind Studio",
        clientSlug: "northwind",
        links: [
          ok("repo", "northwind/web"),
          demoFigmaConnected
            ? ok("design", "Northwind app v2")
            : { kind: "design", name: "Northwind app v2", url: null, ok: false, problem: "Figma isn't connected to Foundry.", fix: "Add a Figma token on the Figma row." },
        ],
        gaps: [],
      },
      { clientId: "demo-c2", clientName: "Harbour & Co", clientSlug: "harbour", links: [ok("repo", "harbour/ios")], gaps: ["No designs linked in Portal."] },
      {
        clientId: "demo-c3",
        clientName: "Fairway Nine",
        clientSlug: "fairway-nine",
        links: [{ kind: "repo", name: "fairway-nine/backend", url: null, ok: false, problem: "GitHub says the repository doesn't exist or isn't shared.", fix: "Give Gitwork's GitHub account read access to it." }],
        gaps: [],
      },
    ],
  };
}

/** The demo library (§245): invented files, kept for the page's life so uploads and deletes show. */
type DemoLibFile = {
  id: string; title: string; fileName: string; kind: string; sizeBytes: number; charCount: number; status: string; statusDetail: string | null;
  audience: string; version: number; citedCount: number; lastCitedAt: string | null; uploadedBy: string | null; createdAt: string; updatedAt: string;
};
let demoLibrary: DemoLibFile[] | null = null;
function demoLib(): DemoLibFile[] {
  if (demoLibrary) return demoLibrary;
  const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
  const f = (id: string, title: string, fileName: string, kind: string, mb: number, status: string, audience: string, cited: number, h: number, extra: Partial<DemoLibFile> = {}): DemoLibFile => ({
    id, title, fileName, kind, sizeBytes: Math.round(mb * 1024 * 1024), charCount: status === "ready" ? Math.round(mb * 90_000) : 0, status, statusDetail: null,
    audience, version: 1, citedCount: cited, lastCitedAt: cited ? ago(h / 2) : null, uploadedBy: "Alex Rivera", createdAt: ago(h * 3), updatedAt: ago(h), ...extra,
  });
  demoLibrary = [
    f("lib1", "Gitwork staff handbook 2026", "gitwork-staff-handbook-2026.pdf", "pdf", 2.8, "ready", "everyone", 42, 30, { version: 3 }),
    f("lib2", "Day rates and rate card", "rate-card-2026.xlsx", "excel", 0.3, "ready", "admins", 31, 50, { version: 2 }),
    f("lib3", "Master services agreement template", "msa-template.docx", "word", 0.4, "ready", "admins", 12, 96),
    f("lib4", "Holiday and leave policy", "holiday-policy.pdf", "pdf", 0.6, "ready", "everyone", 27, 120),
    f("lib5", "Northwind contract 2025", "northwind-contract-2025.pdf", "pdf", 1.9, "ready", "admins", 6, 200),
    f("lib6", "Supplier list", "suppliers.csv", "csv", 0.05, "ready", "admins", 3, 240),
    f("lib7", "Brand guidelines deck", "gitwork-brand.pptx", "slides", 6.1, "ready", "everyone", 4, 300),
    f("lib8", "Security questionnaire answers", "security-answers.docx", "word", 0.2, "ready", "admins", 9, 330),
    f("lib9", "Signed NDA scan", "nda-acme-signed.pdf", "pdf", 3.4, "review", "admins", 0, 6, { statusDetail: "It's a scan or a picture, so it needs an AI key in Settings → Integrations to be read: Anthropic, OpenAI or Gemini." }),
    f("lib10", "Whiteboard photo", "IMG_2210.heic", "image", 4.2, "failed", "admins", 0, 2, { statusDetail: "HEIC photos can't be read yet. Export it as a JPG or PDF and upload that." }),
    f("lib11", "Onboarding checklist", "onboarding.md", "text", 0.01, "ready", "everyone", 15, 400),
  ];
  return demoLibrary;
}
function demoLibList() {
  const files = demoLib();
  const n = (s: string) => files.filter((x) => x.status === s).length;
  return { files, totals: { files: files.length, ready: n("ready"), processing: n("processing"), review: n("review"), failed: n("failed"), passages: files.reduce((a, x) => a + Math.ceil(x.charCount / 1400), 0) } };
}

function resolveDemoLibrary(pathname: string, init?: RequestInit): unknown | undefined {
  const method = (init?.method ?? "GET").toUpperCase();
  if (pathname === "/api/dispatch/library") {
    if (method === "GET") return demoLibList();
    if (method === "DELETE" && typeof init?.body === "string") {
      const { ids } = JSON.parse(init.body) as { ids: string[] };
      demoLibrary = demoLib().filter((x) => !ids.includes(x.id));
      return { deleted: ids.length };
    }
    if (method === "POST" && init?.body instanceof FormData) {
      const file = init.body.get("file");
      const name = file instanceof File ? file.name : "file.pdf";
      const onMatch = init.body.get("onMatch");
      const existing = demoLib().find((x) => x.fileName.toLowerCase() === name.toLowerCase());
      if (existing && onMatch === "ask") return { conflict: { id: existing.id, title: existing.title, version: existing.version } };
      const now = new Date().toISOString();
      const kind = /\.pdf$/i.test(name) ? "pdf" : /\.docx$/i.test(name) ? "word" : /\.xlsx$/i.test(name) ? "excel" : /\.(png|jpe?g|webp|gif)$/i.test(name) ? "image" : "text";
      if (existing && onMatch !== "both") {
        Object.assign(existing, { version: existing.version + 1, updatedAt: now, status: "ready", statusDetail: null });
        return { file: existing };
      }
      const size = file instanceof File ? file.size : 1000;
      const row: DemoLibFile = {
        id: `lib-${Date.now()}`, title: name.replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " "), fileName: name, kind, sizeBytes: size, charCount: Math.max(400, Math.round(size / 12)),
        status: "ready", statusDetail: null, audience: init.body.get("audience") === "everyone" ? "everyone" : "admins", version: 1, citedCount: 0, lastCitedAt: null,
        uploadedBy: "Alex Rivera", createdAt: now, updatedAt: now,
      };
      demoLibrary = [row, ...demoLib()];
      return { file: row };
    }
  }
  const m = pathname.match(/^\/api\/dispatch\/library\/([^/]+)(\/reread)?$/);
  if (m) {
    const row = demoLib().find((x) => x.id === m[1]);
    if (!row) return { error: "That file isn't in the library." };
    if (m[2]) return { file: row };
    if (method === "PATCH" && typeof init?.body === "string") {
      Object.assign(row, JSON.parse(init.body) as Partial<DemoLibFile>, { updatedAt: new Date().toISOString() });
      return { file: row };
    }
    const text =
      row.status === "ready"
        ? `${row.title}\n\n1. Purpose\nThis document sets out how Gitwork handles the matters below. It applies to everyone working on Gitwork projects.\n\n2. Summary\nThe key points are listed in each section, with the detail and any exceptions after them.\n\n(Sample text: the demo doesn't keep real files.)`
        : "";
    return { file: row, preview: { text, total: row.charCount } };
  }
  return undefined;
}

export function resolveDemoDispatch(pathname: string, search?: URLSearchParams, init?: RequestInit): unknown | undefined {
  if (pathname === "/api/dispatch/knowledge") return demoKnowledge();
  if (pathname === "/api/dispatch/links") return demoLinks();
  if (pathname.startsWith("/api/dispatch/library")) return resolveDemoLibrary(pathname, init);
  if (pathname === "/api/dispatch/settings" && init?.method === "PATCH" && typeof init.body === "string") {
    const body = JSON.parse(init.body) as { disabledSources?: string[]; figmaToken?: string | null };
    if (body.disabledSources) {
      demoDisabled.clear();
      for (const id of body.disabledSources) demoDisabled.add(id);
    }
    if (body.figmaToken !== undefined) demoFigmaConnected = Boolean(body.figmaToken);
    return {};
  }
  if (pathname === "/api/dispatch/brief") return demoBrief(search?.get("taskId") ?? null);
  if (pathname === "/api/dispatch/conversations") return { available: true, conversations: [] };
  if (pathname === "/api/dispatch/memories") return { memories: [{ id: "demo-m1", text: "Works on the iOS app for Northwind." }, { id: "demo-m2", text: "Prefers short answers with bullet points." }] };
  if (pathname.startsWith("/api/dispatch/memories/")) return { deleted: true };
  if (pathname.startsWith("/api/dispatch/actions/")) return { status: "done", message: "Done. (Demo: nothing was changed.)" };
  return undefined;
}
