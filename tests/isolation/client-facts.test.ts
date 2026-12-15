/**
 * The client fact sheet (§374) against a real database with two businesses:
 *
 *  - The extractor reads each business's own meetings and request threads (never a client-less
 *    recording), once per version, replaces a changed source's facts, marks what a later source
 *    supersedes and puts it back when that source changes, and never brings back a line someone
 *    marked wrong.
 *  - Business B can't read A's facts or mark one wrong through the API, by A's client or by its
 *    own; a guest of A can't read them at all; prices follow the money permissions.
 *  - Dispatch's client_facts reads only a client the asker can still open.
 *
 * The model is a fake: it answers from a script and records what it was sent.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { extractWorkspaceFacts, type Complete } from "@/server/client-facts/extract";
import { runTool } from "@/server/dispatch/assistant/tools";
import type { DispatchScope } from "@/server/dispatch/assistant/scope";
import { ctx } from "./context";
import { IDS, MARK, seedBoth } from "./fixtures";

const A = IDS.a;
const B = IDS.b;

/** A fake model: each call gets the next scripted answer (or none), and the prompt is kept. */
function fakeModel(answer: (user: string) => unknown) {
  const prompts: string[] = [];
  const complete: Complete = async ({ user }) => {
    prompts.push(user);
    return JSON.stringify(answer(user) ?? { items: [] });
  };
  return { prompts, complete };
}

const facts = (workspaceId: string) =>
  prisma.clientFact.findMany({ where: { workspaceId }, orderBy: [{ sourceDate: "asc" }, { createdAt: "asc" }] });

/** Call a route handler as this person, the way the suite's harness does. */
async function callAs(user: { id: string; email: string; workspaceId: string; role: string }, method: "GET" | "PATCH", slug: string, body?: unknown) {
  ctx.session = { user };
  ctx.headers = new Headers({ "content-type": "application/json" });
  const req = new NextRequest(`http://localhost/api/clients/${slug}/facts`, { method, headers: ctx.headers, body: body ? JSON.stringify(body) : undefined });
  const mod = await import("@/app/api/clients/[slug]/facts/route");
  const res = await mod[method](req, { params: Promise.resolve({ slug }) });
  return { status: res.status, text: await res.text() };
}

const superAdmin = (side: "a" | "b") => ({ id: IDS[side].user, email: `iso-${side}@iso-${side}.test`, role: "SUPER_ADMIN", workspaceId: IDS[side].workspace });

beforeAll(async () => {
  await seedBoth(prisma);
}, 120_000);

afterAll(async () => {
  await prisma.$disconnect();
});

describe("the fact extractor", () => {
  beforeEach(async () => {
    await seedBoth(prisma);
    // The fixtures carry a fact already; A's extractor starts from nothing here. B's stays.
    await prisma.clientFact.deleteMany({ where: { workspaceId: A.workspace } });
  }, 120_000);

  it("reads A's meetings and request threads once each, and nothing of B's or any client-less recording", async () => {
    await prisma.meeting.create({
      data: { id: "cisoaprivate", workspaceId: A.workspace, clientId: null, title: "Private recording", summary: "ISO-A-private never read", source: "FOUNDRY_OS" },
    });
    const model = fakeModel((user) =>
      user.includes('type="meeting"') ? { items: [{ kind: "decision", text: "The launch moves to 14 March 2027.", price: false, supersedes: [] }] } : { items: [{ kind: "fact", text: "Login bugs go through the Requests page.", price: false }] },
    );
    const report = await extractWorkspaceFacts(A.workspace, model.complete);
    expect(report.error).toBeNull();
    // The fixture meeting and the fixture request (it has a reply). Not the private recording.
    expect(model.prompts).toHaveLength(2);
    expect(model.prompts.join("\n")).not.toContain("private never read");
    expect(model.prompts.join("\n")).not.toContain(MARK("b"));
    const rows = await facts(A.workspace);
    expect(rows.map((r) => [r.sourceType, r.kind, r.clientId])).toEqual(
      expect.arrayContaining([
        ["meeting", "decision", A.client],
        ["request", "fact", A.client],
      ]),
    );
    // B's sheet is only its own fixture line: nothing of A's was written there.
    expect((await facts(B.workspace)).map((f) => f.id)).toEqual([B.clientFact]);

    // Unchanged: not sent again.
    const again = fakeModel(() => ({ items: [] }));
    await extractWorkspaceFacts(A.workspace, again.complete);
    expect(again.prompts).toHaveLength(0);

    // A new reply on the request: that thread is read again, its facts replaced.
    await prisma.clientWikiIntakeComment.create({
      data: { intakeItemId: A.intakeItem, authorKind: "CLIENT", authorName: "Client", body: "Please use the new staging URL from now on." },
    });
    const thread = fakeModel(() => ({ items: [{ kind: "fact", text: "Staging lives at the new URL from now on.", price: false }] }));
    await extractWorkspaceFacts(A.workspace, thread.complete);
    expect(thread.prompts).toHaveLength(1);
    expect(thread.prompts[0]).toContain("new staging URL");
    const after = await facts(A.workspace);
    expect(after.filter((f) => f.sourceType === "request").map((f) => f.text)).toEqual(["Staging lives at the new URL from now on."]);
  });

  it("a later source supersedes an earlier fact; changing that source puts the earlier one back", async () => {
    await prisma.meeting.update({ where: { id: A.meeting }, data: { startedAt: new Date("2026-11-01T10:00:00Z") } });
    await extractWorkspaceFacts(A.workspace, fakeModel(() => ({ items: [{ kind: "decision", text: "The launch is on 1 March 2027." }] })).complete);
    const [first] = await prisma.clientFact.findMany({ where: { workspaceId: A.workspace, sourceType: "meeting" } });
    expect(first.text).toBe("The launch is on 1 March 2027.");

    await prisma.meeting.create({
      data: { id: "cisoalater", workspaceId: A.workspace, clientId: A.client, title: "Later call", startedAt: new Date("2026-12-01T10:00:00Z"), summary: "Launch moved." },
    });
    const later = fakeModel((user) =>
      user.includes("Later call") ? { items: [{ kind: "decision", text: "The launch moves to 14 March 2027.", supersedes: [first.id] }] } : { items: [] },
    );
    await extractWorkspaceFacts(A.workspace, later.complete);
    // The later call was shown the earlier fact by id.
    expect(later.prompts.find((p) => p.includes("Later call"))).toContain(`[${first.id}]`);
    const replaced = await prisma.clientFact.findUniqueOrThrow({ where: { id: first.id } });
    const newer = await prisma.clientFact.findFirstOrThrow({ where: { workspaceId: A.workspace, sourceId: "cisoalater" } });
    expect(replaced.supersededById).toBe(newer.id);

    // The later call's notes change and it no longer says so: the earlier fact is current again.
    await prisma.meeting.update({ where: { id: "cisoalater" }, data: { summary: "Nothing about the launch after all." } });
    await extractWorkspaceFacts(A.workspace, fakeModel(() => ({ items: [] })).complete);
    expect((await prisma.clientFact.findUniqueOrThrow({ where: { id: first.id } })).supersededById).toBeNull();
    expect(await prisma.clientFact.count({ where: { sourceId: "cisoalater" } })).toBe(0);
  });

  it("an older source can't overturn a newer fact, and ids it wasn't shown are ignored", async () => {
    await prisma.meeting.update({ where: { id: A.meeting }, data: { startedAt: new Date("2026-12-10T10:00:00Z") } });
    await extractWorkspaceFacts(A.workspace, fakeModel(() => ({ items: [{ kind: "decision", text: "Payments go live in January." }] })).complete);
    const [newer] = await prisma.clientFact.findMany({ where: { workspaceId: A.workspace, sourceType: "meeting" } });
    await prisma.meeting.create({
      data: { id: "cisoaolder", workspaceId: A.workspace, clientId: A.client, title: "Older call", startedAt: new Date("2026-10-01T10:00:00Z"), summary: "Payments later." },
    });
    await extractWorkspaceFacts(
      A.workspace,
      fakeModel((user) => (user.includes("Older call") ? { items: [{ kind: "fact", text: "Payments were planned for spring.", supersedes: [newer.id, B.clientFact] }] } : { items: [] })).complete,
    );
    expect((await prisma.clientFact.findUniqueOrThrow({ where: { id: newer.id } })).supersededById).toBeNull();
    expect((await prisma.clientFact.findUniqueOrThrow({ where: { id: B.clientFact } })).supersededById).toBeNull();
  });

  it("a line marked wrong stays hidden and isn't extracted again from the same source", async () => {
    await extractWorkspaceFacts(A.workspace, fakeModel((u) => (u.includes('type="meeting"') ? { items: [{ kind: "fact", text: "Their CTO owns the API." }] } : { items: [] })).complete);
    const fact = await prisma.clientFact.findFirstOrThrow({ where: { workspaceId: A.workspace, sourceType: "meeting" } });
    await prisma.clientFact.update({ where: { id: fact.id }, data: { hiddenAt: new Date(), hiddenById: A.user } });
    await prisma.meeting.update({ where: { id: A.meeting }, data: { summary: "Edited summary, same point." } });
    await extractWorkspaceFacts(A.workspace, fakeModel((u) => (u.includes('type="meeting"') ? { items: [{ kind: "fact", text: "their CTO owns the API" }] } : { items: [] })).complete);
    const rows = await prisma.clientFact.findMany({ where: { workspaceId: A.workspace, sourceType: "meeting" } });
    expect(rows.map((r) => [r.id, Boolean(r.hiddenAt)])).toEqual([[fact.id, true]]);
  });

  it("a meeting that loses its client loses its facts", async () => {
    await extractWorkspaceFacts(A.workspace, fakeModel(() => ({ items: [{ kind: "fact", text: "The app targets iOS 17 and later." }] })).complete);
    expect(await prisma.clientFact.count({ where: { sourceId: A.meeting } })).toBe(1);
    await prisma.meeting.update({ where: { id: A.meeting }, data: { clientId: null } });
    await extractWorkspaceFacts(A.workspace, fakeModel(() => ({ items: [] })).complete);
    expect(await prisma.clientFact.count({ where: { sourceId: A.meeting } })).toBe(0);
    expect(await prisma.clientFactSource.count({ where: { sourceId: A.meeting } })).toBe(0);
  });

  it("a provider error stops the run without losing the source", async () => {
    const report = await extractWorkspaceFacts(A.workspace, async () => {
      throw new Error("overloaded");
    });
    expect(report.error).toBe("overloaded");
    const model = fakeModel(() => ({ items: [] }));
    await extractWorkspaceFacts(A.workspace, model.complete);
    expect(model.prompts.length).toBeGreaterThan(0);
  });
});

describe("the facts API", () => {
  beforeAll(async () => {
    await seedBoth(prisma);
    await prisma.clientFact.create({
      data: {
        id: "cisoapricedfact", workspaceId: A.workspace, clientId: A.client, kind: "decision", text: `${MARK("a")}priced day rate £650`,
        sourceType: "meeting", sourceId: A.meeting, sourceTitle: "Money call", sourceDate: new Date("2026-12-02T10:00:00Z"), price: true,
      },
    });
  }, 120_000);

  it("A's owner reads A's facts, prices included", async () => {
    const r = await callAs(superAdmin("a"), "GET", A.clientSlug);
    expect(r.status).toBe(200);
    expect(r.text).toContain(`${MARK("a")}client-fact`);
    expect(r.text).toContain("priced day rate");
  });

  it("B can't read A's facts through A's client", async () => {
    const r = await callAs(superAdmin("b"), "GET", A.clientSlug);
    expect([403, 404]).toContain(r.status);
    expect(r.text).not.toContain(MARK("a"));
  });

  it("B can't mark A's fact wrong, through A's client or its own", async () => {
    for (const slug of [A.clientSlug, B.clientSlug]) {
      const r = await callAs(superAdmin("b"), "PATCH", slug, { id: A.clientFact, hidden: true });
      expect([403, 404]).toContain(r.status);
    }
    expect((await prisma.clientFact.findUniqueOrThrow({ where: { id: A.clientFact } })).hiddenAt).toBeNull();
    // The control: A's owner can.
    const ok = await callAs(superAdmin("a"), "PATCH", A.clientSlug, { id: A.clientFact, hidden: true });
    expect(ok.status).toBe(200);
    expect((await prisma.clientFact.findUniqueOrThrow({ where: { id: A.clientFact } })).hiddenById).toBe(A.user);
    await callAs(superAdmin("a"), "PATCH", A.clientSlug, { id: A.clientFact, hidden: false });
    expect((await prisma.clientFact.findUniqueOrThrow({ where: { id: A.clientFact } })).hiddenAt).toBeNull();
  });

  it("a guest of A never sees the facts; a developer sees them without prices", async () => {
    await prisma.user.create({ data: { id: "cisoaguest", email: "guest@iso-a.test", name: "Guest" } });
    await prisma.workspaceMember.create({ data: { workspaceId: A.workspace, userId: "cisoaguest", role: "GUEST" } });
    await prisma.clientAssignment.create({ data: { workspaceId: A.workspace, userId: "cisoaguest", clientId: A.client } });
    const guest = await callAs({ id: "cisoaguest", email: "guest@iso-a.test", role: "GUEST", workspaceId: A.workspace }, "GET", A.clientSlug);
    expect(guest.status).toBe(403);
    expect(guest.text).not.toContain(MARK("a"));

    await prisma.user.create({ data: { id: "cisoadev", email: "dev@iso-a.test", name: "Dev" } });
    await prisma.workspaceMember.create({ data: { workspaceId: A.workspace, userId: "cisoadev", role: "DEVELOPER" } });
    await prisma.clientAssignment.create({ data: { workspaceId: A.workspace, userId: "cisoadev", clientId: A.client } });
    const dev = await callAs({ id: "cisoadev", email: "dev@iso-a.test", role: "DEVELOPER", workspaceId: A.workspace }, "GET", A.clientSlug);
    expect(dev.status).toBe(200);
    expect(dev.text).toContain(`${MARK("a")}client-fact`);
    expect(dev.text).not.toContain("priced day rate");
    expect(JSON.parse(dev.text).pricedHidden).toBe(1);
    // Nor can they hide the line they can't see.
    const hide = await callAs({ id: "cisoadev", email: "dev@iso-a.test", role: "DEVELOPER", workspaceId: A.workspace }, "PATCH", A.clientSlug, { id: "cisoapricedfact", hidden: true });
    expect(hide.status).toBe(404);
  });
});

describe("Dispatch's client_facts", () => {
  beforeAll(async () => {
    await seedBoth(prisma);
    await prisma.workspaceClient.create({ data: { id: "cisoaother", workspaceId: A.workspace, name: "Other client", slug: "iso-a-other" } });
    await prisma.clientFact.create({
      data: {
        workspaceId: A.workspace, clientId: "cisoaother", kind: "fact", text: "Other client's secret fact.",
        sourceType: "meeting", sourceId: "nope", sourceTitle: "Other call", sourceDate: new Date("2026-12-02T10:00:00Z"),
      },
    });
    await prisma.user.create({ data: { id: "cisoadev2", email: "dev2@iso-a.test", name: "Dev" } });
    await prisma.workspaceMember.create({ data: { workspaceId: A.workspace, userId: "cisoadev2", role: "DEVELOPER" } });
    await prisma.clientAssignment.create({ data: { workspaceId: A.workspace, userId: "cisoadev2", clientId: A.client } });
  }, 120_000);

  const dev = { id: "cisoadev2", email: "dev2@iso-a.test", name: "Dev", avatarUrl: null, role: "DEVELOPER", permissions: ["clients", "dispatch.use"], workspaceId: A.workspace, membershipId: "m" };
  const scopeFor = (client: { id: string; name: string; slug: string }) =>
    ({ user: dev, client, surface: "web", canSeeMoney: false, isAdmin: false, documentTypes: [] }) as unknown as DispatchScope;
  const toolCtx = { conversationId: "c", imagesLeft: 0 };

  it("reads the client the asker is assigned to", async () => {
    const out = await runTool(scopeFor({ id: A.client, name: "A", slug: A.clientSlug }), "client_facts", {}, toolCtx);
    expect(out.isError).toBeFalsy();
    expect(out.text).toContain(`${MARK("a")}client-fact`);
    expect(out.text).not.toContain("secret fact");
  });

  it("reads nothing from a client the asker isn't on, or from another business's client", async () => {
    for (const client of [{ id: "cisoaother", name: "Other", slug: "iso-a-other" }, { id: B.client, name: "B", slug: B.clientSlug }]) {
      const out = await runTool(scopeFor(client), "client_facts", {}, toolCtx);
      expect(out.isError).toBe(true);
      expect(out.text).not.toContain("secret fact");
      expect(out.text).not.toContain(MARK("b"));
    }
  });
});
