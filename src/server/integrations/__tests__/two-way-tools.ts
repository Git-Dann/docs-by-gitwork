/**
 * Small stand-ins for the tools Foundry can change (CLAUDE.md §452), each keeping its items the way
 * the real API does and answering the way its documentation says, awkward parts included: GitLab
 * makes any label it's sent, Linear ignores a null description, Trello answers a mistake in plain
 * text. `put` and `see` speak Foundry's language so one set of tests can cover them all.
 */

export interface Seen {
  title: string;
  description: string | null;
  /** The tool's own word for it. */
  status: string;
  priority: string | null;
  due: string | null;
  release?: string | null;
}
export interface FakeTool {
  provider: string;
  scopeKey: string;
  siteId?: string;
  host: string;
  /** Its words for our statuses. */
  words: { todo: string; doing: string; done: string; high: string | null };
  /** Fields it has no place for. */
  lacks: string[];
  reset(): void;
  put(id: string, title?: string): void;
  see(id: string): Seen;
  /** The client changing something there. */
  client(id: string, change: Partial<Pick<Seen, "title" | "description" | "status">>): void;
  /** Who's on it, and the client changing that. Only where people can be matched (§484). */
  on?(id: string): string[];
  give?(id: string, people: string[]): void;
  remove(id: string): void;
  count(): number;
  handle(method: string, url: URL, body: Record<string, unknown>): Response;
  /** Is this request a change? */
  writes(method: string, url: URL, body: Record<string, unknown>): boolean;
  /** What a key that can only read gets for one. */
  denied(): Response;
}

type Rec = Record<string, unknown>;
/** Everybody in each tool. Ana is the client's; the ids are numbers where a tool's are. */
export const PEOPLE = [
  { id: "11", name: "Ana Client", email: "ana@acme.test" },
  { id: "12", name: "Sam Jones", email: "sam@gitwork.test" },
  { id: "13", name: "Kit Moss", email: "kit@gitwork.test" },
];
const person = (id: unknown) => PEOPLE.find((p) => p.id === String(id))!;
export const json = (v: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(v), { status });
let clock = 0;
export const stamp = () => new Date(Date.parse("2026-12-02T00:00:00.000Z") + ++clock * 1000).toISOString();
const rest = (m: string) => m !== "GET";

// ── GitHub ───────────────────────────────────────────────────────────────────────────────────────
export function github(): FakeTool & { issues: Map<string, Rec>; labels: string[]; milestones: Rec[]; mute: string[] } {
  const t = {
    provider: "GITHUB",
    scopeKey: "acme/web",
    host: "api.github.com",
    words: { todo: "open:", doing: "open:in progress", done: "closed:", high: "P1" },
    lacks: ["dueDate"],
    issues: new Map<string, Rec>(),
    labels: [] as string[],
    milestones: [] as Rec[],
    /** Fields dropped without a word, as they are for somebody who can't push. */
    mute: [] as string[],
    reset() {
      t.issues.clear();
      t.labels = ["bug", "in progress", "in review", "P1", "low priority", "high traffic"];
      t.milestones = [{ id: 901, number: 1, title: "2.1", state: "open", due_on: "2027-01-31T08:00:00Z" }, { id: 902, number: 2, title: "2.2", state: "open", due_on: null }];
      t.mute = [];
    },
    put(id: string, title = `Item ${id}`) {
      t.issues.set(id, { id: 5000 + Number(id), number: Number(id), title, body: null, state: "open", state_reason: null, labels: [] as Rec[], assignees: [] as Rec[], milestone: null, html_url: `https://github.com/acme/web/issues/${id}`, updated_at: stamp() });
    },
    see(id: string) {
      const i = t.issues.get(id)!;
      const names = (i.labels as Rec[]).map((l) => String(l.name));
      const work = names.filter((n) => /progress|review/.test(n));
      return { title: String(i.title), description: (i.body as string) || null, status: `${i.state}:${i.state === "open" ? work.join() : ""}`, priority: names.find((n) => /^P\d|priority/.test(n)) ?? null, due: null, release: ((i.milestone as Rec | null)?.title as string) ?? null };
    },
    client(id: string, c: Partial<Seen>) {
      Object.assign(t.issues.get(id)!, { ...(c.title ? { title: c.title } : {}), ...("description" in c ? { body: c.description } : {}), ...(c.status ? { state: c.status.split(":")[0] } : {}), updated_at: stamp() });
    },
    on: (id: string) => (t.issues.get(id)!.assignees as Rec[]).map((a) => String(a.login)),
    give(id: string, people: string[]) {
      Object.assign(t.issues.get(id)!, { assignees: people.map((login) => ({ login })) }, { updated_at: stamp() });
    },
    remove: (id: string) => void t.issues.delete(id),
    count: () => t.issues.size,
    writes: rest,
    denied: () => json({ message: "Resource not accessible by personal access token" }, 403),
    handle(m: string, url: URL, body: Rec) {
      const p = url.pathname.replace("/repos/acme/web", "");
      if (p === "/assignees") return json(PEOPLE.map((x) => ({ login: x.id })));
      if (p === "/labels") return json(t.labels.map((name) => ({ name })));
      if (p === "/milestones") return json(t.milestones);
      if (p === "/issues" && m === "POST") {
        const id = String(t.issues.size + 100);
        t.put(id, String(body.title));
        Object.assign(t.issues.get(id)!, { body: body.body ?? null });
        return json(t.issues.get(id), 201);
      }
      if (p === "/issues") return json([...t.issues.values()]);
      const [, n, sub, name] = /^\/issues\/(\d+)(?:\/(labels|assignees)(?:\/(.+))?)?$/.exec(p) ?? [];
      const i = t.issues.get(n);
      if (!i) return json({ message: "Not Found" }, 404);
      if (sub === "assignees") {
        const who = body.assignees as string[];
        const rest = (i.assignees as Rec[]).filter((a) => !who.includes(String(a.login)));
        // Somebody it doesn't know is dropped without a word.
        Object.assign(i, { assignees: m === "POST" ? [...rest, ...who.filter((x) => PEOPLE.some((q) => q.id === x)).map((login) => ({ login }))] : rest, updated_at: stamp() });
        return json(i, m === "POST" ? 201 : 200);
      }
      const on = i.labels as Rec[];
      if (sub && m === "POST") {
        for (const l of body.labels as string[]) if (!on.some((o) => o.name === l)) on.push({ name: l });
        i.updated_at = stamp();
        return json(on);
      }
      if (sub && m === "DELETE") {
        const at = on.findIndex((o) => o.name === decodeURIComponent(name));
        if (at < 0) return json({ message: "Label does not exist" }, 404);
        on.splice(at, 1);
        i.updated_at = stamp();
        return json(on);
      }
      if (m === "PATCH") {
        if (String(body.title ?? "").includes("forbidden words")) return json({ message: "Validation Failed", errors: [{ message: "title has forbidden words" }] }, 422);
        const set = Object.fromEntries(Object.entries(body).filter(([k]) => !t.mute.includes(k)));
        if ("milestone" in set) set.milestone = t.milestones.find((x) => x.number === set.milestone) ?? null;
        Object.assign(i, set, { updated_at: stamp() });
      }
      return json(i);
    },
  };
  t.reset();
  return t;
}

// ── GitLab ───────────────────────────────────────────────────────────────────────────────────────
export function gitlab(): FakeTool & { issues: Map<string, Rec>; labels: string[]; ran: string[]; mute: string[] } {
  const MILESTONES = [{ id: 71, title: "2.1", state: "active", start_date: "2027-01-01", due_date: "2027-01-31" }, { id: 72, title: "2.2", state: "active" }];
  const t = {
    provider: "GITLAB",
    scopeKey: "77",
    host: "gitlab.com",
    words: { todo: "opened:", doing: "opened:workflow::in progress", done: "closed:", high: "priority::high" },
    lacks: [],
    issues: new Map<string, Rec>(),
    labels: [] as string[],
    /** Quick actions that would have run. */
    ran: [] as string[],
    mute: [] as string[],
    reset() {
      t.issues.clear();
      t.labels = ["workflow::in progress", "workflow::in review", "priority::high", "priority::low"];
      t.ran = [];
      t.mute = [];
    },
    put(id: string, title = `Item ${id}`) {
      t.issues.set(id, { id: 9000 + Number(id), iid: Number(id), title, description: null, state: "opened", labels: [] as string[], assignees: [] as Rec[], due_date: null, milestone: null, web_url: `https://gitlab.com/acme/web/-/issues/${id}`, updated_at: stamp() });
    },
    see(id: string) {
      const i = t.issues.get(id)!;
      const names = i.labels as string[];
      return { title: String(i.title), description: (i.description as string) || null, status: `${i.state}:${i.state === "opened" ? names.filter((n) => n.startsWith("workflow")).join() : ""}`, priority: names.find((n) => n.startsWith("priority")) ?? null, due: (i.due_date as string) ?? null, release: ((i.milestone as Rec | null)?.title as string) ?? null };
    },
    client(id: string, c: Partial<Seen>) {
      Object.assign(t.issues.get(id)!, { ...(c.title ? { title: c.title } : {}), ...("description" in c ? { description: c.description } : {}), ...(c.status ? { state: c.status.split(":")[0] } : {}), updated_at: stamp() });
    },
    on: (id: string) => (t.issues.get(id)!.assignees as Rec[]).map((a) => String(a.id)),
    give(id: string, people: string[]) {
      Object.assign(t.issues.get(id)!, { assignees: people.map((x) => ({ id: Number(x), name: person(x).name })) }, { updated_at: stamp() });
    },
    remove: (id: string) => void t.issues.delete(id),
    count: () => t.issues.size,
    writes: rest,
    denied: () => json({ error: "insufficient_scope", error_description: "The request requires higher privileges than provided by the access token.", scope: "api" }, 403),
    handle(m: string, url: URL, body: Rec) {
      const p = url.pathname.replace("/api/v4/projects/77", "");
      if (p === "/members/all") return json(PEOPLE.map((x) => ({ id: Number(x.id), name: x.name, state: "active" })));
      if (p === "/labels") return json(t.labels.map((name) => ({ name })));
      if (p === "/milestones") return json(MILESTONES);
      const text = String(body.description ?? "");
      t.ran.push(...(text.match(/^\s*\/[a-z]+/gim) ?? []));
      if (p === "/issues" && m === "POST") {
        const id = String(t.issues.size + 100);
        t.put(id, String(body.title));
        Object.assign(t.issues.get(id)!, { description: body.description ?? null });
        return json(t.issues.get(id), 201);
      }
      if (p === "/issues") return json([...t.issues.values()]);
      const i = t.issues.get(/^\/issues\/(\d+)$/.exec(p)?.[1] ?? "");
      if (!i) return json({ message: "404 Not found" }, 404);
      if (m === "PUT") {
        const b = Object.fromEntries(Object.entries(body).filter(([k]) => !t.mute.includes(k)));
        if (b.title !== undefined) i.title = b.title;
        if (b.description !== undefined) i.description = b.description;
        if (b.due_date !== undefined) i.due_date = b.due_date || null;
        if (b.milestone_id !== undefined) i.milestone = MILESTONES.find((x) => x.id === b.milestone_id) ?? null;
        // Only the first is kept without a paid plan.
        if (b.assignee_ids) i.assignees = (b.assignee_ids as number[]).filter(Boolean).slice(0, 1).map((x) => ({ id: x, name: person(x).name }));
        if (b.state_event) i.state = b.state_event === "close" ? "closed" : "opened";
        const add = String(b.add_labels ?? "").split(",").filter(Boolean);
        t.labels.push(...add.filter((l) => !t.labels.includes(l)));
        const off = String(b.remove_labels ?? "").split(",");
        i.labels = [...new Set([...(i.labels as string[]), ...add])].filter((l) => !off.includes(l));
        i.updated_at = stamp();
      }
      return json(i);
    },
  };
  t.reset();
  return t;
}

// ── Linear ───────────────────────────────────────────────────────────────────────────────────────
export function linear(): FakeTool & { issues: Map<string, Rec>; states: Rec[] } {
  const PROJECTS = [{ id: "p1", name: "2.1", targetDate: "2027-01-31" }, { id: "p2", name: "2.2" }];
  const t = {
    provider: "LINEAR",
    scopeKey: "team1",
    host: "api.linear.app",
    words: { todo: "Todo", doing: "In Progress", done: "Done", high: "2" },
    lacks: [],
    issues: new Map<string, Rec>(),
    states: [] as Rec[],
    reset() {
      t.issues.clear();
      t.states = [
        { id: "s0", name: "Triage", type: "triage" },
        { id: "s1", name: "Todo", type: "unstarted" },
        { id: "s2", name: "In Progress", type: "started" },
        { id: "s3", name: "Shipped", type: "completed" },
        { id: "s4", name: "Done", type: "completed" },
        { id: "s5", name: "Canceled", type: "canceled" },
        { id: "s6", name: "Duplicate", type: "duplicate" },
      ];
    },
    put(id: string, title = `Item ${id}`) {
      t.issues.set(id, { id, identifier: `ENG-${id}`, title, description: null, url: `https://linear.app/acme/issue/ENG-${id}`, updatedAt: stamp(), archivedAt: null, dueDate: null, priority: 3, state: t.states[1], parent: null, project: null, assignee: null });
    },
    see(id: string) {
      const i = t.issues.get(id)!;
      return { title: String(i.title), description: (i.description as string) || null, status: String((i.state as Rec).name), priority: String(i.priority), due: (i.dueDate as string) ?? null, release: ((i.project as Rec | null)?.name as string) ?? null };
    },
    client(id: string, c: Partial<Seen>) {
      Object.assign(t.issues.get(id)!, { ...(c.title ? { title: c.title } : {}), ...("description" in c ? { description: c.description } : {}), ...(c.status ? { state: t.states.find((s) => s.name === c.status) } : {}), updatedAt: stamp() });
    },
    on: (id: string) => (t.issues.get(id)!.assignee ? [String((t.issues.get(id)!.assignee as Rec).id)] : []),
    give(id: string, people: string[]) {
      Object.assign(t.issues.get(id)!, { assignee: people[0] ? { id: people[0], displayName: person(people[0]).name } : null }, { updatedAt: stamp() });
    },
    remove: (id: string) => void t.issues.delete(id),
    count: () => t.issues.size,
    writes: (_m: string, _u: URL, b: Rec) => String(b.query).startsWith("mutation"),
    denied: () => json({ errors: [{ message: "Invalid scope: `write` required", extensions: { code: "FORBIDDEN" } }] }, 400),
    handle(_m: string, _url: URL, body: Rec) {
      const q = String(body.query);
      const v = body.variables as Record<string, never>;
      const data = (d: unknown) => json({ data: d });
      const page = (nodes: unknown[]) => ({ nodes, pageInfo: { hasNextPage: false } });
      if (q.startsWith("query Issue(")) return data({ issues: { nodes: v.team === "team1" && t.issues.has(v.id) ? [t.issues.get(v.id)] : [] } });
      if (q.startsWith("query Issues(")) return data({ issues: page([...t.issues.values()]) });
      if (q.startsWith("query Projects(")) return data({ team: { projects: page(PROJECTS) } });
      if (q.startsWith("query People(")) return data({ team: { members: { nodes: PEOPLE.map((x) => ({ ...x, active: true })) } } });
      if (q.startsWith("query States(")) return data({ team: { states: { nodes: t.states } } });
      const input = v.input as Rec;
      const bad = (userPresentableMessage: string) => json({ errors: [{ message: "Argument Validation Error", extensions: { code: "INVALID_INPUT", userPresentableMessage } }] }, 400);
      if (q.startsWith("mutation Create(")) {
        const id = String(t.issues.size + 100);
        t.put(id, String(input.title));
        Object.assign(t.issues.get(id)!, { description: input.description ?? null, priority: 0, state: t.states[0] });
        return data({ issueCreate: { success: true, issue: t.issues.get(id) } });
      }
      const i = t.issues.get(v.id)!;
      if ("title" in input && !input.title) return bad("title should not be empty");
      if (input.stateId === "s6") return bad("a duplicate needs the issue it duplicates");
      if (input.title) i.title = input.title;
      // Null leaves it as it is; empty text clears it.
      if (typeof input.description === "string") i.description = input.description || null;
      if (input.stateId) i.state = t.states.find((s) => s.id === input.stateId);
      if ("priority" in input) i.priority = input.priority;
      if ("assigneeId" in input) i.assignee = input.assigneeId ? { id: input.assigneeId, displayName: person(input.assigneeId).name } : null;
      if ("dueDate" in input) i.dueDate = input.dueDate;
      if ("projectId" in input) i.project = PROJECTS.find((p) => p.id === input.projectId) ?? null;
      i.updatedAt = stamp();
      return data({ issueUpdate: { success: true, issue: i } });
    },
  };
  t.reset();
  return t;
}

// ── Trello ───────────────────────────────────────────────────────────────────────────────────────
export function trello(): FakeTool & { cards: Map<string, Rec>; lists: Rec[]; labels: Rec[] } {
  const t = {
    provider: "TRELLO",
    scopeKey: "board1",
    host: "api.trello.com",
    words: { todo: "To do", doing: "Doing", done: "Done", high: "High priority" },
    lacks: [],
    cards: new Map<string, Rec>(),
    lists: [] as Rec[],
    labels: [] as Rec[],
    reset() {
      t.cards.clear();
      t.lists = [{ id: "l0", name: "Resources", closed: false }, { id: "l1", name: "To do", closed: false }, { id: "l2", name: "Doing", closed: false }, { id: "l3", name: "Done", closed: false }, { id: "l9", name: "In progress", closed: true }];
      t.labels = [{ id: "x1", name: "" }, { id: "x2", name: "High priority" }, { id: "x3", name: "Low" }];
    },
    put(id: string, title = `Item ${id}`) {
      t.cards.set(id, { id, idShort: Number(id), name: title, desc: "", due: null, dueComplete: false, closed: false, idList: "l1", idBoard: "board1", labels: [] as Rec[], idMembers: [] as string[], dateLastActivity: stamp(), shortUrl: `https://trello.com/c/${id}` });
    },
    see(id: string) {
      const c = t.cards.get(id)!;
      return { title: String(c.name), description: (c.desc as string) || null, status: String(t.lists.find((l) => l.id === c.idList)!.name) + (c.dueComplete ? " ticked" : ""), priority: ((c.labels as Rec[])[0]?.name as string) ?? null, due: (c.due as string)?.slice(0, 10) ?? null };
    },
    client(id: string, c: Partial<Seen>) {
      Object.assign(t.cards.get(id)!, { ...(c.title ? { name: c.title } : {}), ...("description" in c ? { desc: c.description } : {}), ...(c.status ? { idList: t.lists.find((l) => l.name === c.status)!.id } : {}), dateLastActivity: stamp() });
    },
    on: (id: string) => t.cards.get(id)!.idMembers as string[],
    give(id: string, people: string[]) {
      Object.assign(t.cards.get(id)!, { idMembers: people }, { dateLastActivity: stamp() });
    },
    remove: (id: string) => void t.cards.delete(id),
    count: () => t.cards.size,
    writes: rest,
    denied: () => new Response("unauthorized permission requested", { status: 401 }),
    handle(m: string, url: URL, body: Rec) {
      const p = url.pathname.replace("/1/", "/");
      if (p === "/boards/board1/lists") return json(t.lists.filter((l) => url.searchParams.get("filter") !== "open" || !l.closed));
      if (p === "/boards/board1/cards") return json([...t.cards.values()]);
      // Fifty unless it's asked for more.
      if (p === "/boards/board1/labels") return json(url.searchParams.get("limit") === "1000" ? t.labels : []);
      if (p === "/boards/board1/members") return json(PEOPLE.map((x) => ({ id: x.id, fullName: x.name })));
      if (p === "/cards" && m === "POST") {
        if (!body.idList) return new Response("invalid value for idList", { status: 400 });
        const id = String(t.cards.size + 100);
        t.put(id, String(body.name));
        Object.assign(t.cards.get(id)!, { desc: body.desc ?? "", idList: body.idList });
        return json(t.cards.get(id));
      }
      const [, id, sub, label] = /^\/cards\/(\w+)(?:\/(idLabels|idMembers)(?:\/(\w+))?)?$/.exec(p) ?? [];
      const c = t.cards.get(id);
      if (!c) return new Response("The requested resource was not found.", { status: 404 });
      if (sub === "idMembers") {
        const who = label ?? url.searchParams.get("value")!;
        const rest = (c.idMembers as string[]).filter((x) => x !== who);
        c.idMembers = m === "POST" ? [...rest, who] : rest;
      } else if (sub && m === "POST") c.labels = [...(c.labels as Rec[]), t.labels.find((l) => l.id === url.searchParams.get("value"))!];
      else if (sub) c.labels = (c.labels as Rec[]).filter((l) => l.id !== label);
      else if (m === "PUT") {
        if (String(body.desc ?? "").length > 16_384) return new Response("invalid value for desc", { status: 400 });
        Object.assign(c, body);
      }
      if (m !== "GET") c.dateLastActivity = stamp();
      return json(c);
    },
  };
  t.reset();
  return t;
}

// ── Asana ────────────────────────────────────────────────────────────────────────────────────────
export function asana(): FakeTool & { tasks: Map<string, Rec>; sections: Rec[] } {
  const t = {
    provider: "ASANA",
    scopeKey: "proj1",
    host: "app.asana.com",
    words: { todo: "To do", doing: "Doing", done: "Done ticked", high: null },
    lacks: ["priority"],
    tasks: new Map<string, Rec>(),
    sections: [] as Rec[],
    reset() {
      t.tasks.clear();
      t.sections = [{ gid: "s1", name: "To do" }, { gid: "s2", name: "Doing" }, { gid: "s3", name: "Done" }];
    },
    put(id: string, title = `Item ${id}`) {
      t.tasks.set(id, { gid: id, name: title, notes: "", html_notes: "<body></body>", completed: false, due_on: null, due_at: null, modified_at: stamp(), parent: null, permalink_url: `https://app.asana.com/0/proj1/${id}`, memberships: [{ project: { gid: "other" }, section: { gid: "o1", name: "Done" } }, { project: { gid: "proj1" }, section: t.sections[0] }], assignee: null });
    },
    see(id: string) {
      const i = t.tasks.get(id)!;
      return { title: String(i.name), description: (i.notes as string) || null, status: String((((i.memberships as Rec[])[1]).section as Rec).name) + (i.completed ? " ticked" : ""), priority: null, due: (i.due_on as string) ?? null };
    },
    client(id: string, c: Partial<Seen>) {
      const i = t.tasks.get(id)!;
      Object.assign(i, { ...(c.title ? { name: c.title } : {}), ...("description" in c ? { notes: c.description, html_notes: `<body>${c.description}</body>` } : {}), modified_at: stamp() });
      if (c.status) {
        i.completed = c.status.endsWith("ticked");
        (i.memberships as Rec[])[1].section = t.sections.find((s) => c.status!.startsWith(String(s.name)));
      }
    },
    on: (id: string) => (t.tasks.get(id)!.assignee ? [String((t.tasks.get(id)!.assignee as Rec).gid)] : []),
    give(id: string, people: string[]) {
      Object.assign(t.tasks.get(id)!, { assignee: people[0] ? { gid: people[0], name: person(people[0]).name } : null }, { modified_at: stamp() });
    },
    remove: (id: string) => void t.tasks.delete(id),
    count: () => t.tasks.size,
    writes: rest,
    denied: () => json({ errors: [{ message: "Forbidden", help: "" }] }, 403),
    handle(m: string, url: URL, body: Rec) {
      const p = url.pathname.replace("/api/1.0", "");
      const data = (body.data ?? {}) as Rec;
      if (p === "/projects/proj1") return json({ data: { members: PEOPLE.map((x) => ({ gid: x.id, name: x.name, email: x.email })) } });
      if (p === "/projects/proj1/sections") return json({ data: t.sections });
      if (p === "/tasks" && m === "POST") {
        const id = String(t.tasks.size + 100);
        t.put(id, String(data.name));
        Object.assign(t.tasks.get(id)!, { notes: data.notes ?? "", html_notes: `<body>${data.notes ?? ""}</body>` });
        return json({ data: t.tasks.get(id) }, 201);
      }
      if (p === "/tasks") return json({ data: [...t.tasks.values()] });
      const into = /^\/sections\/(\w+)\/addTask$/.exec(p)?.[1];
      if (into) {
        const i = t.tasks.get(String(data.task))!;
        (i.memberships as Rec[])[1].section = t.sections.find((s) => s.gid === into);
        i.modified_at = stamp();
        return json({ data: {} });
      }
      const i = t.tasks.get(p.replace("/tasks/", ""));
      if (!i) return json({ errors: [{ message: "task: Unknown object" }] }, 404);
      if (data.assignee) data.assignee = { gid: data.assignee, name: person(data.assignee).name };
      if (m === "PUT" && data.due_at) data.due_on = String(data.due_at).slice(0, 10);
      if (m === "PUT") Object.assign(i, data, "notes" in data ? { html_notes: `<body>${data.notes}</body>` } : {}, { modified_at: stamp() });
      return json({ data: i });
    },
  };
  t.reset();
  return t;
}

// ── ClickUp ──────────────────────────────────────────────────────────────────────────────────────
export function clickup(): FakeTool & { tasks: Map<string, Rec>; statuses: Rec[] } {
  const P: Record<number, string> = { 1: "urgent", 2: "high", 3: "normal", 4: "low" };
  const t = {
    provider: "CLICKUP",
    scopeKey: "list1",
    host: "api.clickup.com",
    words: { todo: "to do", doing: "in progress", done: "complete", high: "high" },
    lacks: [],
    tasks: new Map<string, Rec>(),
    statuses: [] as Rec[],
    reset() {
      t.tasks.clear();
      t.statuses = [{ status: "to do", type: "open" }, { status: "in progress", type: "custom" }, { status: "complete", type: "closed" }];
    },
    put(id: string, title = `Item ${id}`) {
      t.tasks.set(id, { id, custom_id: null, name: title, markdown_description: "", url: `https://app.clickup.com/t/${id}`, date_updated: String(Date.parse(stamp())), status: t.statuses[0], assignees: [] as Rec[], priority: null, due_date: null, parent: null, archived: false, list: { id: "home" }, locations: [{ id: "list1" }] });
    },
    see(id: string) {
      const i = t.tasks.get(id)!;
      return { title: String(i.name), description: (i.markdown_description as string).trim() || null, status: String((i.status as Rec).status), priority: ((i.priority as Rec | null)?.priority as string) ?? null, due: i.due_date ? new Date(Number(i.due_date)).toISOString().slice(0, 10) : null };
    },
    client(id: string, c: Partial<Seen>) {
      Object.assign(t.tasks.get(id)!, { ...(c.title ? { name: c.title } : {}), ...("description" in c ? { markdown_description: c.description } : {}), ...(c.status ? { status: t.statuses.find((s) => s.status === c.status) } : {}), date_updated: String(Date.parse(stamp())) });
    },
    on: (id: string) => (t.tasks.get(id)!.assignees as Rec[]).map((a) => String(a.id)),
    give(id: string, people: string[]) {
      Object.assign(t.tasks.get(id)!, { assignees: people.map((x) => ({ id: Number(x), username: person(x).name })) }, { date_updated: String(Date.parse(stamp())) });
    },
    remove: (id: string) => void t.tasks.delete(id),
    count: () => t.tasks.size,
    writes: rest,
    denied: () => json({ err: "You do not have access to this task", ECODE: "ACCESS_083" }, 401),
    handle(m: string, url: URL, body: Rec) {
      const p = url.pathname.replace("/api/v2", "");
      if (p === "/list/list1/member") return json({ members: PEOPLE.map((x) => ({ id: Number(x.id), username: x.name, email: x.email })) });
      if (p === "/list/home") return json({ id: "home", statuses: t.statuses });
      if (p === "/list/list1/task" && m === "POST") {
        const id = String(t.tasks.size + 100);
        t.put(id, String(body.name));
        Object.assign(t.tasks.get(id)!, { markdown_description: body.markdown_content ?? "" });
        return json(t.tasks.get(id));
      }
      if (p === "/list/list1/task") return json({ tasks: [...t.tasks.values()], last_page: true });
      const i = t.tasks.get(p.replace("/task/", ""));
      if (!i) return json({ err: "Task not found, deleted", ECODE: "ITEM_013" }, 404);
      if (m === "PUT") {
        if ("status" in body) {
          const s = t.statuses.find((x) => x.status === body.status);
          if (!s) return json({ err: "Status not found", ECODE: "ITEM_114" }, 400);
          i.status = s;
        }
        if (body.name) i.name = body.name;
        // Empty text changes nothing, and it adds lines of its own.
        if (body.markdown_content) i.markdown_description = `${body.markdown_content}\n`;
        if ("priority" in body) i.priority = { id: String(body.priority), priority: P[body.priority as number] };
        if (body.assignees) {
          const { add, rem } = body.assignees as { add: number[]; rem: number[] };
          i.assignees = [...(i.assignees as Rec[]).filter((a) => !rem.includes(Number(a.id))), ...add.map((x) => ({ id: x, username: person(x).name }))];
        }
        if ("due_date" in body) i.due_date = body.due_date === null ? null : String(body.due_date);
        i.date_updated = String(Date.parse(stamp()));
      }
      return json(i);
    },
  };
  t.reset();
  return t;
}

// ── Notion ───────────────────────────────────────────────────────────────────────────────────────
const plainRun = (content: string) => (/[\uD800-\uDBFF]$/.test(content) ? { type: "text", plain_text: "\uFFFD" } : { type: "text", text: { content }, plain_text: content, href: null, annotations: { bold: false, color: "default" } });
export function notion(): FakeTool & { pages: Map<string, Rec>; schema: Rec; cell(id: string, name: string): Rec } {
  const opts = (...names: string[]) => names.map((name) => ({ name }));
  const t = {
    provider: "NOTION",
    scopeKey: "d9824bdc-8445-4327-be8b-5b47500af6ce",
    host: "api.notion.com",
    words: { todo: "Not started", doing: "In progress", done: "Done", high: "High" },
    lacks: [],
    pages: new Map<string, Rec>(),
    schema: {} as Rec,
    reset() {
      t.pages.clear();
      t.schema = {
        Task: { id: "title", type: "title", title: {} },
        Notes: { id: "n%3A1", type: "rich_text", rich_text: {} },
        Stage: { id: "st", type: "status", status: { options: opts("Not started", "In progress", "Done", "Cancelled") } },
        Priority: { id: "pr", type: "select", select: { options: opts("High", "Low", "High traffic") } },
        When: { id: "wh", type: "date", date: {} },
        Sprint: { id: "sp", type: "select", select: { options: opts("Sprint 4", "Sprint 5") } },
        Owner: { id: "ow", type: "people", people: {} },
      };
    },
    cell: (id: string, name: string) => (t.pages.get(id)!.properties as Rec)[name] as Rec,
    put(id: string, title = `Item ${id}`) {
      const blank: Rec = { title: [], rich_text: [], people: [] };
      const properties = Object.fromEntries(Object.entries(t.schema).map(([n, s]) => [n, { id: (s as Rec).id, type: (s as Rec).type, [(s as Rec).type as string]: blank[(s as Rec).type as string] ?? null }]));
      (properties.Task as Rec).title = [plainRun(title)];
      if (properties.Stage) (properties.Stage as Rec).status = { name: "Not started" };
      t.pages.set(id, { object: "page", id, url: `https://www.notion.so/${id}`, last_edited_time: stamp(), in_trash: false, parent: { type: "data_source_id", data_source_id: t.scopeKey.replace(/-/g, "") }, properties });
    },
    see(id: string) {
      const words = (v: unknown) => (v as Rec[]).map((r) => r.plain_text).join("");
      const c = (n: string, k: string) => t.cell(id, n)?.[k] as Rec | null;
      return { title: words(t.cell(id, "Task").title), description: words(t.cell(id, "Notes")?.rich_text ?? []) || null, status: String(c("Stage", "status")?.name), priority: (c("Priority", "select")?.name as string) ?? null, due: ((c("When", "date")?.end ?? c("When", "date")?.start) as string)?.slice(0, 10) ?? null, release: (c("Sprint", "select")?.name as string) ?? null };
    },
    client(id: string, c: Partial<Seen>) {
      if (c.title) t.cell(id, "Task").title = [plainRun(c.title)];
      if (c.description) t.cell(id, "Notes").rich_text = [plainRun(c.description)];
      if (c.status) t.cell(id, "Stage").status = { name: c.status };
      t.pages.get(id)!.last_edited_time = stamp();
    },
    remove: (id: string) => void t.pages.delete(id),
    count: () => t.pages.size,
    writes: (m: string, u: URL) => m === "PATCH" || (m === "POST" && u.pathname === "/v1/pages"),
    denied: () => json({ object: "error", code: "restricted_resource", message: "Insufficient permissions for this endpoint." }, 403),
    handle(m: string, url: URL, body: Rec) {
      const p = url.pathname.replace("/v1", "");
      if (p === `/data_sources/${t.scopeKey}`) return json({ properties: t.schema });
      if (p === `/data_sources/${t.scopeKey}/query`) return json({ results: [...t.pages.values()], has_more: false });
      const bad = (message: string) => json({ object: "error", code: "validation_error", message }, 400);
      let id = /^\/pages\/(\w+)$/.exec(p)?.[1] ?? "";
      if (p === "/pages") {
        if ((body.parent as Rec).data_source_id !== t.scopeKey) return bad("no parent");
        id = String(t.pages.size + 100);
        t.put(id, "");
      }
      if (!t.pages.has(id)) return json({ object: "error", code: "object_not_found", message: "Could not find page" }, 404);
      for (const [k, v] of Object.entries((body.properties ?? {}) as Rec)) {
        const name = Object.keys(t.schema).find((n) => n === k || (t.schema[n] as Rec).id === k);
        if (!name) return bad(`${k} is not a property that exists.`);
        const type = (t.schema[name] as Rec).type as string;
        const value = (v as Rec)[type];
        if (value === undefined) return bad(`${name} is expected to be ${type}.`);
        if (Array.isArray(value)) {
          if (value.length > 100 || value.some((r) => r.text.content.length > 2000)) return bad("text.content.length should be ≤ 2000");
          t.cell(id, name)[type] = value.map((r) => plainRun(r.text.content));
          continue;
        }
        const options = ((t.schema[name] as Rec)[type] as Rec).options as Rec[] | undefined;
        if (options && value && !options.some((o) => o.name === (value as Rec).name)) {
          if (type === "status") return bad("Status option does not exist");
          options.push({ name: (value as Rec).name });
        }
        t.cell(id, name)[type] = value;
      }
      if (rest(m)) t.pages.get(id)!.last_edited_time = stamp();
      return json(t.pages.get(id));
    },
  };
  t.reset();
  return t;
}

// ── Airtable ─────────────────────────────────────────────────────────────────────────────────────
export function airtable(): FakeTool & { records: Map<string, Rec>; fields: Rec[] } {
  const t = {
    provider: "AIRTABLE",
    scopeKey: "tbl1",
    siteId: "app1",
    host: "api.airtable.com",
    words: { todo: "To do", doing: "Doing", done: "Done", high: "P1" },
    lacks: [],
    records: new Map<string, Rec>(),
    fields: [] as Rec[],
    reset() {
      t.records.clear();
      const pick = (...names: string[]) => ({ choices: names.map((name) => ({ name })) });
      t.fields = [
        { id: "f1", name: "Thing", type: "singleLineText" },
        { id: "f2", name: "Details", type: "multilineText" },
        { id: "f3", name: "Status", type: "singleSelect", options: pick("To do", "Doing", "Done") },
        { id: "f4", name: "Priority", type: "singleSelect", options: pick("P1", "P2", "P3") },
        { id: "f5", name: "Deadline", type: "date" },
        { id: "f6", name: "Milestone", type: "singleSelect", options: pick("2.1", "2.2") },
      ];
    },
    put(id: string, title = `Item ${id}`) {
      t.records.set(id, { id, createdTime: stamp(), fields: { Thing: title, Status: "To do" } });
    },
    see(id: string) {
      const f = t.records.get(id)!.fields as Record<string, string | undefined>;
      return { title: f.Thing!, description: f.Details || null, status: f.Status ?? "", priority: f.Priority ?? null, due: f.Deadline?.slice(0, 10) ?? null, release: f.Milestone ?? null };
    },
    client(id: string, c: Partial<Seen>) {
      Object.assign(t.records.get(id)!.fields as Rec, { ...(c.title ? { Thing: c.title } : {}), ...(c.description ? { Details: c.description } : {}), ...(c.status ? { Status: c.status } : {}) });
    },
    remove: (id: string) => void t.records.delete(id),
    count: () => t.records.size,
    writes: rest,
    denied: () => json({ error: { type: "INVALID_PERMISSIONS", message: "You are not permitted to perform this operation" } }, 403),
    handle(m: string, url: URL, body: Rec) {
      const p = url.pathname.replace("/v0", "");
      if (p === "/meta/bases/app1/tables") return json({ tables: [{ id: "tbl1", name: "Tasks", primaryFieldId: "f1", fields: t.fields }] });
      if (p === "/app1/tbl1" && m === "GET") return json({ records: [...t.records.values()] });
      let id = /^\/app1\/tbl1\/(\w+)$/.exec(p)?.[1] ?? "";
      if (p === "/app1/tbl1") {
        id = String(t.records.size + 100);
        t.records.set(id, { id, createdTime: stamp(), fields: {} });
      }
      const r = t.records.get(id);
      if (!r) return json({ error: "NOT_FOUND" }, 404);
      for (const [k, v] of Object.entries((body.fields ?? {}) as Rec)) {
        const f = t.fields.find((x) => x.id === k || x.name === k);
        const bad = (message: string) => json({ error: { type: "INVALID_VALUE_FOR_COLUMN", message } }, 422);
        if (!f) return bad(`Unknown field name: "${k}"`);
        if (f.type === "singleSelect" && v !== null && !(f.options as { choices: Rec[] }).choices.some((c) => c.name === v)) return bad(`Insufficient permissions to create new select option "${v}"`);
        // A blank cell is left out of the record.
        if (v === null || v === "" || v === false) delete (r.fields as Rec)[f.name as string];
        else (r.fields as Rec)[f.name as string] = v;
      }
      return json(r);
    },
  };
  t.reset();
  return t;
}

// ── monday.com ───────────────────────────────────────────────────────────────────────────────────
export function monday(): FakeTool & { items: Map<string, Rec>; columns: Rec[]; groups: Rec[]; html: string; cell(id: string, column: string): Rec } {
  const t = {
    provider: "MONDAY",
    scopeKey: "555",
    host: "api.monday.com",
    words: { todo: "To do", doing: "Working on it", done: "Done", high: "High" },
    lacks: [],
    items: new Map<string, Rec>(),
    html: "<p>Plain</p>",
    columns: [] as Rec[],
    groups: [] as Rec[],
    reset() {
      t.items.clear();
      const labels = (...names: string[]) => ({ labels: names.map((label, id) => ({ id, label })) });
      t.columns = [
        { id: "c1", title: "Description", type: "long_text", settings: {} },
        { id: "c2", title: "Status", type: "status", settings: labels("To do", "Working on it", "Done", "Stuck") },
        { id: "c3", title: "Priority", type: "status", settings: labels("High", "Medium", "Low") },
        { id: "c4", title: "Due date", type: "date", settings: {} },
        { id: "c5", title: "Release", type: "status", settings: labels("2.1", "2.2") },
        { id: "c6", title: "People", type: "people", settings: {} },
      ];
      t.groups = [{ id: "g1", title: "To do" }, { id: "g2", title: "Doing" }, { id: "g3", title: "Done" }];
    },
    cell: (id: string, column: string) => (t.items.get(id)!.column_values as Rec[]).find((c) => c.id === column)!,
    put(id: string, name = `Item ${id}`) {
      t.items.set(id, { id, name, url: `https://acme.monday.com/boards/555/pulses/${id}`, updated_at: stamp(), state: "active", group: t.groups[0], column_values: t.columns.map((c) => ({ id: c.id, type: c.type, text: c.title === "Status" ? "To do" : "", value: null, column: { title: c.title } })) });
    },
    see(id: string) {
      const v = (c: string) => (t.cell(id, c)?.text as string) || null;
      return { title: String(t.items.get(id)!.name), description: v("c1"), status: v("c2") ?? String((t.items.get(id)!.group as Rec).title), priority: v("c3"), due: v("c4")?.match(/\d{4}-\d\d-\d\d/g)?.at(-1) ?? null, release: v("c5") };
    },
    client(id: string, c: Partial<Seen>) {
      Object.assign(t.items.get(id)!, { ...(c.title ? { name: c.title } : {}), updated_at: stamp() });
      if (c.description) t.cell(id, "c1").text = c.description;
      if (c.status) t.cell(id, "c2").text = c.status;
    },
    remove: (id: string) => void t.items.delete(id),
    count: () => t.items.size,
    writes: (_m: string, _u: URL, b: Rec) => String(b.query).startsWith("mutation"),
    denied: () => json({ errors: [{ message: "User unauthorized to perform action", extensions: { code: "UserUnauthorizedException" } }] }, 403),
    handle(_m: string, _u: URL, body: Rec) {
      const q = String(body.query);
      const v = body.variables as Record<string, string>;
      const data = (d: unknown) => json({ data: d });
      const bad = (code: string, message: string) => json({ data: null, errors: [{ message, extensions: { code } }] });
      if (q.includes("columns { id title type }")) return data({ boards: [{ columns: [{ id: "name", title: "Name", type: "name" }, ...t.columns] }] });
      if (q.includes("items_page")) return data({ boards: [{ items_page: { cursor: null, items: [...t.items.values()] } }] });
      if (q.includes("rich_text")) return data({ items: [{ column_values: [{ rich_text: t.html }] }] });
      if (q.includes("items(ids")) return data({ items: (v.id as unknown as string[]).flatMap((id): Rec[] => (t.items.has(id) ? [t.items.get(id)!] : [])).map((i) => ({ board: { id: "555", groups: t.groups, columns: t.columns }, ...i })) });
      if (q.startsWith("mutation Create")) {
        const id = String(t.items.size + 100);
        t.put(id, v.name);
        return data({ create_item: { id } });
      }
      const i = t.items.get(v.item)!;
      if (q.includes("move_item_to_group")) i.group = t.groups.find((g) => g.id === v.group);
      else {
        for (const [k, w] of Object.entries(JSON.parse(v.values) as Rec)) {
          const x = w as Rec | null;
          if (k === "name") {
            i.name = w;
            continue;
          }
          const c = t.cell(v.item, k);
          const labels = (t.columns.find((y) => y.id === k)!.settings as { labels?: Rec[] }).labels;
          if (labels && x && !labels.some((l) => l.label === x.label)) return bad("ColumnValueException", "This status label doesn't exist");
          if (c.type === "long_text" && String(x?.text ?? "").length > 2000) return bad("ColumnValueException", "Text is over 2,000 characters");
          c.value = x && JSON.stringify(x);
          c.text = !x ? "" : typeof x === "string" ? x : c.type === "timeline" ? `${x.from} - ${x.to}` : c.type === "checkbox" ? "v" : c.type === "date" ? `${x.date}${x.time ? ` ${String(x.time).slice(0, 5)}` : ""}` : (x.label ?? x.text);
        }
      }
      i.updated_at = stamp();
      return data({ ok: { id: v.item } });
    },
  };
  t.reset();
  return t;
}
