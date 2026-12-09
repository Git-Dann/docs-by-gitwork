/**
 * The wiki content tools: Changelog (list, edit, approve, delete), Pages, Platforms, Designs and
 * Course Requests. Each writes through the app's own server function, only inside the client
 * named, and only for the people the app's route lets in.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown> & { id: string };

const db = vi.hoisted(() => ({
  wikis: [] as Array<{ id: string; clientId: string; pagesEnabled: boolean }>,
  changelog: [] as Row[],
  platforms: [] as Row[],
  designs: [] as Row[],
  courses: [] as Row[],
  pages: [] as Row[],
  calls: [] as Array<[string, ...unknown[]]>,
}));

vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));

vi.mock("@/lib/prisma", () => {
  const wikiOf = (id: unknown) => db.wikis.find((w) => w.id === id);
  // Just enough of Prisma's `where` for these tools: equality, `wiki: { clientId }`, and a
  // case-insensitive `equals`.
  const matches = (row: Row, where: Record<string, unknown> = {}): boolean =>
    Object.entries(where).every(([k, v]) => {
      if (k === "wiki") return wikiOf(row.wikiId)?.clientId === (v as { clientId: string }).clientId;
      if (v && typeof v === "object" && "equals" in v) {
        return String(row[k]).toLowerCase() === String((v as { equals: string }).equals).toLowerCase();
      }
      return row[k] === v;
    });
  const table = (rows: () => Row[]) => ({
    findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) => rows().filter((r) => matches(r, where))),
    findFirst: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) => rows().find((r) => matches(r, where)) ?? null),
    count: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) => rows().filter((r) => matches(r, where)).length),
  });
  return {
    prisma: {
      clientWiki: {
        findUnique: vi.fn(async ({ where }: { where: { clientId: string } }) => db.wikis.find((w) => w.clientId === where.clientId) ?? null),
        upsert: vi.fn(async ({ where }: { where: { clientId: string } }) => {
          let w = db.wikis.find((x) => x.clientId === where.clientId);
          if (!w) db.wikis.push((w = { id: `wiki-${where.clientId}`, clientId: where.clientId, pagesEnabled: false }));
          return w;
        }),
      },
      clientChangelogEntry: table(() => db.changelog),
      clientPlatform: table(() => db.platforms),
      clientDesign: table(() => db.designs),
      clientCourseRequest: table(() => db.courses),
    },
  };
});

vi.mock("@/server/wiki", async (orig) => ({
  ...(await orig<typeof import("@/server/wiki")>()),
  updateChangelogEntryStatus: vi.fn(async (id: string, status: string, byName: string) => {
    db.calls.push(["status", id, status, byName]);
    const e = db.changelog.find((r) => r.id === id)!;
    return { ...e, status, approvedByName: status === "APPROVED" ? byName : null };
  }),
  updateChangelogEntry: vi.fn(async (id: string, input: Record<string, unknown>, byName: string) => {
    db.calls.push(["editEntry", id, input, byName]);
    const e = db.changelog.find((r) => r.id === id)!;
    return { ...e, ...(input.version ? { version: input.version } : {}), ...(input.title ? { title: input.title } : {}) };
  }),
  deleteChangelogEntry: vi.fn(async (id: string) => void db.calls.push(["deleteEntry", id])),
  updateCourseRequest: vi.fn(async (id: string, input: Record<string, unknown>) => {
    db.calls.push(["editCourse", id, input]);
    return { ...db.courses.find((r) => r.id === id)!, ...input };
  }),
  deleteCourseRequest: vi.fn(async (id: string) => void db.calls.push(["deleteCourse", id])),
}));

vi.mock("@/server/wiki-text-pages", async (orig) => ({
  ...(await orig<typeof import("@/server/wiki-text-pages")>()),
  listTextPages: vi.fn(async (wikiId: string) => db.pages.filter((p) => p.wikiId === wikiId)),
  createTextPage: vi.fn(async (wikiId: string, writer: unknown, input: Record<string, unknown>) => {
    db.calls.push(["createPage", wikiId, writer, input]);
    return { id: "page-new", title: input.title, teamOnly: Boolean(input.teamOnly), updatedAt: "2026-12-09T10:00:00.000Z" };
  }),
  updateTextPage: vi.fn(async (wikiId: string, id: string, writer: unknown, input: Record<string, unknown>) => {
    db.calls.push(["updatePage", wikiId, id, writer, input]);
    const p = db.pages.find((x) => x.id === id)!;
    return { ...p, ...(input.title ? { title: input.title } : {}), updatedAt: "2026-12-09T10:00:00.000Z" };
  }),
  deleteTextPage: vi.fn(async (wikiId: string, id: string, writer: unknown) => void db.calls.push(["deletePage", wikiId, id, writer])),
}));

vi.mock("@/server/clients", async (orig) => ({
  ...(await orig<typeof import("@/server/clients")>()),
  updateClientPlatform: vi.fn(async (id: string, input: Record<string, unknown>) => {
    db.calls.push(["editPlatform", id, input]);
    return { ...db.platforms.find((r) => r.id === id)!, ...input, hasUsername: false, hasPassword: true, logins: [], links: [] };
  }),
  deleteClientPlatform: vi.fn(async (id: string) => void db.calls.push(["deletePlatform", id])),
  updateClientDesign: vi.fn(async (id: string, input: Record<string, unknown>) => {
    db.calls.push(["editDesign", id, input]);
    return { ...db.designs.find((r) => r.id === id)!, ...input };
  }),
  deleteClientDesign: vi.fn(async (id: string) => void db.calls.push(["deleteDesign", id])),
}));

import { buildWikiContentTools } from "@/server/mcp/wiki-content-tools";
import type { EffectiveUser } from "@/server/auth/effective-user";

const CLIENTS: Record<string, { id: string; slug: string; name: string }> = {
  campfire: { id: "client-a", slug: "campfire", name: "Campfire" },
  wedge: { id: "client-b", slug: "wedge", name: "Big Wedge Golf" },
};
const resolveClient = async (_u: EffectiveUser, input: string) => {
  const c = CLIENTS[input];
  if (!c) throw new Error(`No client matches "${input}".`);
  return c;
};
const textResult = (payload: unknown, summary?: string) => ({
  content: [{ type: "text" as const, text: `${summary ?? ""}\n${JSON.stringify(payload)}` }],
});
const tools = buildWikiContentTools({ resolveClient, textResult });
const call = (name: string, args: Record<string, unknown>, u: EffectiveUser = admin) => {
  const t = tools.find((x) => x.name === name);
  if (!t) throw new Error(`no tool ${name}`);
  return t.handler(u, args);
};
const text = (r: { content: { text: string }[] }) => r.content[0].text;

const person = (role: string, permissions: string[] = []): EffectiveUser =>
  ({ id: `u-${role}`, email: `${role.toLowerCase()}@gitwork.co.uk`, name: "Dan", role, permissions, workspaceId: "w", membershipId: "m" }) as unknown as EffectiveUser;
const admin = person("SUPER_ADMIN");
const developer = person("DEVELOPER", ["clients.seeAll"]);
const guest = person("GUEST", ["clients.seeAll", "clients.manage"]);

const at = (d: string) => new Date(d);

beforeEach(() => {
  db.calls = [];
  db.wikis = [
    { id: "wiki-a", clientId: "client-a", pagesEnabled: true },
    { id: "wiki-b", clientId: "client-b", pagesEnabled: true },
  ];
  const entry = (id: string, wikiId: string, version: string, platform: string, status = "PENDING", created = "2026-12-01") => ({
    id, wikiId, version, platform, status, title: `Release ${version}`, body: null, releasedAt: null,
    createdAt: at(created), approvedAt: status === "APPROVED" ? at(created) : null, approvedByName: status === "APPROVED" ? "Ellie" : null,
  });
  db.changelog = [
    entry("e-ios", "wiki-a", "1.4.0", "IOS", "PENDING", "2026-12-05"),
    entry("e-web", "wiki-a", "1.4.0", "WEB", "PENDING", "2026-12-05"),
    entry("e-old", "wiki-a", "1.3.0", "WEB", "APPROVED", "2026-11-01"),
    entry("e-other", "wiki-b", "9.9.9", "WEB"),
  ];
  db.platforms = [
    { id: "p-a", clientId: "client-a", name: "Vercel" },
    { id: "p-b", clientId: "client-b", name: "WordPress" },
  ];
  db.designs = [
    { id: "d-a", clientId: "client-a", name: "Homepage v2", url: null, notes: null },
    { id: "d-b", clientId: "client-b", name: "Brand kit", url: null, notes: null },
  ];
  db.courses = [
    { id: "c-a", wikiId: "wiki-a", courseName: "Pebble Beach", status: "NEW" },
    { id: "c-b", wikiId: "wiki-b", courseName: "St Andrews", status: "NEW" },
  ];
  db.pages = [
    { id: "pg-a", wikiId: "wiki-a", title: "FAQ", content: "x", teamOnly: false, updatedAt: "2026-12-01T00:00:00.000Z" },
    { id: "pg-b", wikiId: "wiki-b", title: "Secrets of the course", content: "y", teamOnly: true, updatedAt: "2026-12-01T00:00:00.000Z" },
  ];
});

describe("list_changelog", () => {
  it("groups by version, newest first, with status and who approved", async () => {
    const out = text(await call("list_changelog", { client: "campfire" }));
    const body = JSON.parse(out.slice(out.indexOf("\n") + 1));
    expect(body.versions.map((v: { version: string }) => v.version)).toEqual(["1.4.0", "1.3.0"]);
    expect(body.versions[0].entries.map((e: { platform: string }) => e.platform).sort()).toEqual(["IOS", "WEB"]);
    expect(body.versions[1].entries[0]).toMatchObject({ status: "APPROVED", approvedBy: "Ellie" });
    expect(out).toContain("Campfire — 2 versions, 3 entries, 2 waiting for approval.");
    expect(out).not.toContain("9.9.9"); // another client's entry
  });
});

describe("changelog writes", () => {
  it("update_changelog_entry edits by version + platform, recording the editor", async () => {
    await call("update_changelog_entry", { client: "campfire", version: "v1.4.0", platform: "WEB", title: "Trends feed" }, developer);
    expect(db.calls).toEqual([["editEntry", "e-web", expect.objectContaining({ title: "Trends feed" }), "Dan"]]);
  });

  it("a status-only change uses the status updater, as the route does", async () => {
    await call("update_changelog_entry", { client: "campfire", entry: "e-old", status: "PENDING" });
    expect(db.calls).toEqual([["status", "e-old", "PENDING", "Dan"]]);
  });

  it("asks for a platform when a version has two", async () => {
    await expect(call("update_changelog_entry", { client: "campfire", version: "1.4.0", title: "x" })).rejects.toThrow(/2 entries for 1.4.0/);
    expect(db.calls).toEqual([]);
  });

  it("approve_changelog_entry approves every waiting platform of a version, as the approver", async () => {
    const out = text(await call("approve_changelog_entry", { client: "campfire", version: "1.4.0" }, developer));
    expect(db.calls).toEqual([
      ["status", "e-ios", "APPROVED", "Dan"],
      ["status", "e-web", "APPROVED", "Dan"],
    ]);
    expect(out).toContain("approved 1.4.0 (iOS), 1.4.0 (Web) as Dan");
  });

  it("approving something already approved changes nothing", async () => {
    const out = text(await call("approve_changelog_entry", { client: "campfire", entry: "e-old" }));
    expect(db.calls).toEqual([]);
    expect(out).toContain("already approved");
  });

  it("delete_changelog_entry deletes one entry", async () => {
    await call("delete_changelog_entry", { client: "campfire", entry: "e-ios" }, developer);
    expect(db.calls).toEqual([["deleteEntry", "e-ios"]]);
  });

  it("refuses a guest, even one with 'Manage clients'", async () => {
    for (const name of ["update_changelog_entry", "approve_changelog_entry", "delete_changelog_entry"]) {
      await expect(call(name, { client: "campfire", entry: "e-ios", title: "x" }, guest)).rejects.toThrow(/Only the Gitwork team/);
    }
    expect(db.calls).toEqual([]);
  });
});

describe("Pages", () => {
  it("adds a new page as the team", async () => {
    const out = text(await call("upsert_text_page", { client: "campfire", title: "Sources of truth", content: "# Hi", teamOnly: true }, developer));
    expect(db.calls).toEqual([
      ["createPage", "wiki-a", { kind: "team", userId: "u-DEVELOPER", name: "Dan" }, { title: "Sources of truth", content: "# Hi", teamOnly: true }],
    ]);
    expect(out).toContain('added the Page "Sources of truth" (team only)');
  });

  it("updates a page found by title, and renames one found by `page`", async () => {
    await call("upsert_text_page", { client: "campfire", title: "faq", content: "new" });
    await call("upsert_text_page", { client: "campfire", page: "pg-a", title: "Questions" });
    expect(db.calls).toEqual([
      ["updatePage", "wiki-a", "pg-a", expect.anything(), { title: undefined, content: "new", teamOnly: undefined, baseUpdatedAt: undefined }],
      ["updatePage", "wiki-a", "pg-a", expect.anything(), { title: "Questions", content: undefined, teamOnly: undefined, baseUpdatedAt: undefined }],
    ]);
  });

  it("delete_text_page deletes by title", async () => {
    await call("delete_text_page", { client: "campfire", page: "FAQ" });
    expect(db.calls).toEqual([["deletePage", "wiki-a", "pg-a", expect.objectContaining({ kind: "team" })]]);
  });

  it("refuses a guest", async () => {
    await expect(call("upsert_text_page", { client: "campfire", title: "x" }, guest)).rejects.toThrow(/Only the Gitwork team/);
    await expect(call("delete_text_page", { client: "campfire", page: "FAQ" }, guest)).rejects.toThrow();
    expect(db.calls).toEqual([]);
  });
});

describe("Platforms and Designs", () => {
  it("update_platform edits by name, and never takes credentials", async () => {
    const out = text(await call("update_platform", { client: "campfire", platform: "vercel", url: "https://campfire.app" }));
    expect(db.calls).toEqual([["editPlatform", "p-a", { url: "https://campfire.app" }]]);
    expect(out).toContain('"hasCredentials":true');
    expect(out).not.toMatch(/password/i);
    await expect(call("update_platform", { client: "campfire", platform: "p-a", password: "hunter2" })).rejects.toThrow();
  });

  it("remove_platform, update_design and remove_design", async () => {
    await call("remove_platform", { client: "campfire", platform: "p-a" });
    await call("update_design", { client: "campfire", design: "Homepage v2", notes: "Signed off" });
    await call("remove_design", { client: "campfire", design: "d-a" });
    expect(db.calls).toEqual([
      ["deletePlatform", "p-a"],
      ["editDesign", "d-a", { notes: "Signed off" }],
      ["deleteDesign", "d-a"],
    ]);
  });

  it("need 'Manage clients'", async () => {
    await expect(call("remove_platform", { client: "campfire", platform: "p-a" }, developer)).rejects.toThrow(/permission/);
    await expect(call("remove_design", { client: "campfire", design: "d-a" }, developer)).rejects.toThrow(/permission/);
    expect(db.calls).toEqual([]);
  });
});

describe("Course requests", () => {
  it("update_course_request sets a status by course name", async () => {
    const out = text(await call("update_course_request", { client: "wedge", request: "st andrews", status: "SENT" }));
    expect(db.calls).toEqual([["editCourse", "c-b", { status: "SENT" }]]);
    expect(out).toContain('"St Andrews" is SENT (was NEW)');
  });

  it("delete_course_request deletes by id", async () => {
    await call("delete_course_request", { client: "wedge", request: "c-b" });
    expect(db.calls).toEqual([["deleteCourse", "c-b"]]);
  });

  it("refuses a guest", async () => {
    await expect(call("delete_course_request", { client: "wedge", request: "c-b" }, guest)).rejects.toThrow(/Only the Gitwork team/);
    expect(db.calls).toEqual([]);
  });
});

describe("another client's id is not found", () => {
  it.each([
    ["update_changelog_entry", { entry: "e-other", title: "x" }],
    ["approve_changelog_entry", { entry: "e-other" }],
    ["delete_changelog_entry", { entry: "e-other" }],
    ["upsert_text_page", { page: "pg-b", content: "x" }],
    ["delete_text_page", { page: "pg-b" }],
    ["update_platform", { platform: "p-b", url: "https://x.co" }],
    ["remove_platform", { platform: "p-b" }],
    ["update_design", { design: "d-b", notes: "x" }],
    ["remove_design", { design: "d-b" }],
    ["update_course_request", { request: "c-b", status: "ADDED" }],
    ["delete_course_request", { request: "c-b" }],
  ])("%s", async (name, args) => {
    await expect(call(name, { client: "campfire", ...args })).rejects.toThrow(/\b[Nn]o |not found/);
    expect(db.calls).toEqual([]);
  });
});
