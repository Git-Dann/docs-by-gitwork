/**
 * Wedge's notes and course requests, sent to its data hub (§464). What matters: only what belongs
 * to Wedge and isn't private goes, the ids never change shape, and a refusal is never reported as
 * a success. The database is a small fake that applies the real `where`, so a dropped filter
 * shows up as a leaked row, not as a mock that still answers.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

const h = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]>, selects: {} as Record<string, unknown>, alerts: [] as Array<{ title: string; body?: string }> }));

vi.mock("@/lib/prisma", () => {
  const matches = (row: Row, where: Row): boolean =>
    Object.entries(where).every(([k, want]) => {
      const have = row[k];
      if (want === null || typeof want !== "object") return have === want;
      if (Array.isArray((want as { in?: unknown[] }).in)) return (want as { in: unknown[] }).in.includes(have);
      return have !== null && typeof have === "object" && matches(have as Row, want as Row);
    });
  const table = (name: string) => ({
    findMany: async (args: { where: Row; select: unknown }) => {
      h.selects[name] = args.select;
      return (h.tables[name] ?? []).filter((r) => matches(r, args.where));
    },
    findFirst: async (args: { where: Row }) => (h.tables[name] ?? []).find((r) => matches(r, args.where)) ?? null,
  });
  return { prisma: new Proxy({}, { get: (_t, name: string) => table(name) }) };
});
vi.mock("@/server/ops-alert", () => ({ sendOpsAlert: async (a: { title: string; body?: string }) => void h.alerts.push(a) }));

import { groupCourseRequests, hubConfig, hubNote, loadHubNotes, noteBatches, platformLink, runWedgeHubSync, type HubNote } from "../wedge-hub-sync";

const WS = "ws_gitwork";
const WEDGE = { id: "client_wedge", workspaceId: WS, slug: "wedge" };
const ENV = { WEDGE_COURSE_API_URL: "https://hub.example.test/foundry", WEDGE_HUB_SEND_KEY: "test-send-key" };
const AT = new Date("2026-12-01T10:00:00Z");
const PRIVATE = "MUST-NOT-LEAVE";

const wedgeWiki = { clientId: WEDGE.id };
const otherWiki = { clientId: "client_other" };
const meeting = (over: Row): Row => ({ workspaceId: WS, clientId: WEDGE.id, source: "GOOGLE_MEET", title: "Weekly call", startedAt: AT, createdAt: AT, summary: "We agreed the map colours.", decisions: ["Greens are lime"], actionItems: [{ text: "Send the palette", done: true }], attendees: [`${PRIVATE}@example.test`], transcriptText: PRIVATE, ...over });

function seed() {
  h.tables = {
    workspaceClient: [
      { id: "client_twin", workspaceId: "ws_other", slug: "wedge", wiki: { id: "wiki_twin" } },
      { id: WEDGE.id, workspaceId: WS, slug: "wedge", wiki: { id: "wiki_wedge" } },
    ],
    clientWikiPage: [
      { id: "w1", wiki: wedgeWiki, title: "Architecture", content: { markdown: "Two services.", login: { password: PRIVATE } }, updatedAt: AT },
      { id: "w2", wiki: otherWiki, title: PRIVATE, content: PRIVATE, updatedAt: AT },
      { id: "w3", wiki: wedgeWiki, title: "Empty", content: null, updatedAt: AT },
    ],
    wikiTextPage: [
      { id: "p1", wiki: wedgeWiki, title: "FAQ", content: "How GPS works. The build cost £12,000. password: hunter22", teamOnly: false, archivedAt: null, updatedAt: AT },
      { id: "p2", wiki: wedgeWiki, title: PRIVATE, content: PRIVATE, teamOnly: true, archivedAt: null, updatedAt: AT },
      { id: "p3", wiki: wedgeWiki, title: PRIVATE, content: PRIVATE, teamOnly: false, archivedAt: AT, updatedAt: AT },
      { id: "p4", wiki: otherWiki, title: PRIVATE, content: PRIVATE, teamOnly: false, archivedAt: null, updatedAt: AT },
    ],
    meeting: [
      meeting({ id: "m1", summary: "We agreed the map colours with sam@example.test." }),
      meeting({ id: "m2", source: "FOUNDRY_OS", summary: PRIVATE }),
      meeting({ id: "m3", clientId: null, summary: PRIVATE }),
      meeting({ id: "m4", clientId: "client_other", summary: PRIVATE }),
      meeting({ id: "m5", workspaceId: "ws_other", summary: PRIVATE }),
      // Nothing but a transcript: there is no summary to send, so nothing goes.
      meeting({ id: "m6", summary: null, decisions: null, actionItems: [] }),
    ],
    clientRelease: [
      { id: "r1", workspaceId: WS, clientId: WEDGE.id, version: "2.1", name: "Maps", changelogVersion: null, startDate: null, endDate: AT, docUrl: "https://docs.example.test/r", updatedAt: AT, tasks: [{ status: "DONE", title: PRIVATE }, { status: "TODO", title: PRIVATE }] },
      { id: "r2", workspaceId: WS, clientId: "client_other", version: PRIVATE, name: null, changelogVersion: null, startDate: null, endDate: null, docUrl: null, updatedAt: AT, tasks: [] },
    ],
    clientChangelogEntry: [
      { id: "c1", wiki: wedgeWiki, platform: "IOS", version: "2.1", title: "Maps", body: "Faster maps.", status: "APPROVED", releasedAt: AT, createdAt: AT },
      { id: "c2", wiki: otherWiki, platform: "IOS", version: "1", title: PRIVATE, body: PRIVATE, status: "APPROVED", releasedAt: AT, createdAt: AT },
    ],
    clientPlatform: [
      { id: "x1", clientId: WEDGE.id, name: "App admin", platformType: "Web", url: `https://admin:${PRIVATE}@app.example.test/home?tab=1&token=${PRIVATE}`, notes: PRIVATE, credentials: PRIVATE, usernameCipher: PRIVATE, passwordCipher: PRIVATE, logins: [{ username: PRIVATE }], stagingUrl: PRIVATE, repoUrl: PRIVATE, updatedAt: AT },
      { id: "x2", clientId: "client_other", name: PRIVATE, platformType: null, url: null, updatedAt: AT },
    ],
    clientCourseRequest: [
      { id: "q1", wikiId: "wiki_wedge", courseName: "Old Mill", country: "Scotland", status: "NEW", notes: PRIVATE },
      { id: "q2", wikiId: "wiki_wedge", courseName: " old mill ", country: "scotland", status: "SENT", notes: PRIVATE },
      { id: "q3", wikiId: "wiki_wedge", courseName: PRIVATE, country: null, status: "ADDED" },
      { id: "q4", wikiId: "wiki_other", courseName: PRIVATE, country: null, status: "NEW" },
    ],
  };
}

const fetchMock = vi.fn();
const sentTo = (path: string) => fetchMock.mock.calls.filter(([url]) => String(url).endsWith(path)).map(([, init]) => JSON.parse(init.body));
const answer = (status: number, body: unknown = {}, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });
/** Runs with the waits between calls skipped. */
async function run(env: Record<string, string | undefined> = ENV) {
  const pending = runWedgeHubSync(WS, env);
  await vi.runAllTimersAsync();
  return pending;
}

beforeEach(() => {
  seed();
  h.alerts.length = 0;
  h.selects = {};
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => answer(200, { kept: 1, removed_secrets: 0 }));
  vi.stubGlobal("fetch", fetchMock);
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("what is sent", () => {
  it("sends Wedge's own records under the ids the first copy used, and nothing else's", async () => {
    const notes = await loadHubNotes(WEDGE);
    expect(notes.map((n) => n.id)).toEqual([
      "foundry:wiki:w1",
      "foundry:page:p1",
      "foundry:meeting:m1",
      "foundry:release:r1",
      "foundry:changelog:c1",
      "foundry:platform:x1",
    ]);
    // Other clients, team-only and archived pages, private and client-less meetings, transcripts,
    // attendees, card titles and every login or note on a platform carry this marker.
    expect(JSON.stringify(notes)).not.toContain(PRIVATE);
  });

  it("a meeting is its summary, decisions and actions, with email addresses hidden", async () => {
    const note = (await loadHubNotes(WEDGE)).find((n) => n.id === "foundry:meeting:m1")!;
    expect(note.body).toBe("Summary: We agreed the map colours with [email hidden].\n\nDecisions:\n- Greens are lime\n\nAction items:\n- (done) Send the palette");
    expect(note.date).toBe("2026-12-01");
  });

  it("a platform is its name, purpose and a link that signs nobody in", async () => {
    const note = (await loadHubNotes(WEDGE)).find((n) => n.id === "foundry:platform:x1")!;
    expect(note.body).toBe("Platform: App admin\nPurpose: Web\nLink: https://app.example.test/home?tab=1");
    expect(platformLink("javascript:alert(1)")).toBeNull();
  });

  it("hides credentials and amounts of money in the text", async () => {
    const note = (await loadHubNotes(WEDGE)).find((n) => n.id === "foundry:page:p1")!;
    expect(note.body).toContain("How GPS works.");
    expect(note.body).not.toMatch(/12,000|hunter22/);
  });

  it("never even loads what it must not send", async () => {
    await loadHubNotes(WEDGE);
    expect(Object.keys(h.selects.clientPlatform as object).sort()).toEqual(["id", "name", "platformType", "updatedAt", "url"]);
    for (const field of ["transcriptText", "transcriptData", "attendees", "analysis", "owner"]) expect(h.selects.meeting).not.toHaveProperty(field);
    expect((h.selects.meeting as { actionItems: { select: object } }).actionItems.select).toEqual({ text: true, done: true });
    await run();
    expect(h.selects.clientCourseRequest).toEqual({ courseName: true, country: true });
  });

  it("cuts a very long note, and says so", () => {
    const note = hubNote("page", "p", { title: "x".repeat(400), body: "a".repeat(250_000), url: "http://plain.example.test", date: null })!;
    expect(note.body.length).toBeLessThan(200_000);
    expect(note.body).toContain("[Cut here:");
    expect(note.title).toHaveLength(300);
    expect(note.url).toBeNull();
  });
});

describe("course requests", () => {
  const id = "3f2b1c4d-0000-4000-8000-123456789abc";

  it("adds up one course in one country, whatever the case or spaces", () => {
    const out = groupCourseRequests([
      { courseName: "Old Mill", country: "Scotland" },
      { courseName: " OLD MILL", country: "scotland " },
      { courseName: "Old Mill", country: "Wales" },
      { courseName: "Old Mill", country: null },
      { courseName: "Old Mill", country: "  " },
    ]);
    expect(out.requests).toEqual([
      { name: "Old Mill", country: "Scotland", count: 2 },
      { name: "Old Mill", country: "Wales", count: 1 },
      { name: "Old Mill", country: null, count: 2 },
    ]);
  });

  it("leaves out and counts a country that is an id, and a name that isn't a course", () => {
    const out = groupCourseRequests([
      { courseName: "Old Mill", country: id },
      { courseName: "Old Mill", country: id.toUpperCase() },
      { courseName: "me@example.test", country: null },
      { courseName: "call 07700900000", country: null },
      { courseName: "Hill Top", country: "Ireland" },
    ]);
    expect(out).toEqual({ requests: [{ name: "Hill Top", country: "Ireland", count: 1 }], countryIsId: 2, notAName: 2 });
  });

  it("sends only New and Sent ones, as name, country and count", async () => {
    await run();
    expect(sentTo("/intake/course-requests")).toEqual([{ requests: [{ name: "Old Mill", country: "Scotland", count: 2 }] }]);
  });
});

describe("batches", () => {
  const note = (i: number, body = "x"): HubNote => ({ id: `foundry:page:${i}`, title: "t", body, url: null, date: null });

  it("holds at most 50 notes a call", () => {
    expect(noteBatches(Array.from({ length: 120 }, (_, i) => note(i))).map((b) => b.length)).toEqual([50, 50, 20]);
  });

  it("splits earlier when the notes are big", () => {
    const batches = noteBatches(Array.from({ length: 20 }, (_, i) => note(i, "é".repeat(190_000))));
    expect(batches.length).toBeGreaterThan(1);
    for (const b of batches) expect(Buffer.byteLength(JSON.stringify({ name: "Foundry", notes: b }))).toBeLessThan(3_100_000);
    expect(batches.flat()).toHaveLength(20);
  });

  it("holds at most 200 course requests a call", async () => {
    h.tables.clientCourseRequest = Array.from({ length: 450 }, (_, i) => ({ wikiId: "wiki_wedge", courseName: `Course ${i}`, country: null, status: "NEW" }));
    await run();
    expect(sentTo("/intake/course-requests").map((b) => b.requests.length)).toEqual([200, 200, 50]);
  });
});

describe("sending", () => {
  it("does nothing, quietly, until both settings are there", async () => {
    for (const env of [{}, { ...ENV, WEDGE_HUB_SEND_KEY: "" }, { ...ENV, WEDGE_COURSE_API_URL: undefined }]) {
      expect(await run(env)).toEqual({ skipped: expect.stringContaining("Off") });
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(h.alerts).toEqual([]);
  });

  it("goes to the root of the address, over https only, with the send key", async () => {
    expect(hubConfig(ENV)).toEqual({ origin: "https://hub.example.test", key: "test-send-key" });
    expect(hubConfig({ ...ENV, WEDGE_COURSE_API_URL: "http://hub.example.test" })).toHaveProperty("error");
    expect(hubConfig({ ...ENV, WEDGE_COURSE_API_URL: "hub" })).toHaveProperty("error");
    const result = await run();
    expect(result).toMatchObject({ ok: true, notes: { sent: 6, notSent: 0 }, courseRequests: { rows: 2, courses: 1, sent: 1 } });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://hub.example.test/intake/notes");
    expect(init.headers.Authorization).toBe("Bearer test-send-key");
    expect(init.redirect).toBe("manual");
    expect(sentTo("/intake/notes")[0].name).toBe("Foundry");
  });

  it("answers with counts only", async () => {
    const text = JSON.stringify(await run());
    for (const secret of ["test-send-key", "map colours", "Old Mill", "hub.example.test"]) expect(text).not.toContain(secret);
  });

  it.each([401, 403])("stops at once when the key is refused (%i), and says which key", async (status) => {
    fetchMock.mockImplementation(async () => answer(status, { error: { code: "unauthorised", message: `quoted ${PRIVATE}` } }));
    const result = await run();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("WEDGE_HUB_SEND_KEY"), notes: { sent: 0, notSent: 6 }, courseRequests: { notSent: 1 } });
    expect(h.alerts).toHaveLength(1);
    expect(JSON.stringify([result, h.alerts])).not.toMatch(new RegExp(`${PRIVATE}|test-send-key`));
  });

  it.each([429, 503])("tries once more after a %i", async (status) => {
    fetchMock.mockImplementationOnce(async () => answer(status, {}, { "retry-after": "1" }));
    expect(await run()).toMatchObject({ ok: true, notes: { sent: 6 } });
    expect(sentTo("/intake/notes")).toHaveLength(2);
  });

  it("reports a refused batch as a failure, and still sends the rest", async () => {
    fetchMock.mockImplementationOnce(async () => answer(400, { error: { code: "invalid_field", message: PRIVATE } }));
    const result = await run();
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("HTTP 400 (invalid_field)"), notes: { notSent: 6 }, courseRequests: { sent: 1 } });
    expect(JSON.stringify([result, h.alerts])).not.toContain(PRIVATE);
    expect(sentTo("/intake/notes")).toHaveLength(1);
  });

  it("gives up after one retry when the hub doesn't answer", async () => {
    fetchMock.mockImplementation(async () => { throw new TypeError(`fetch failed ${PRIVATE}`); });
    const result = await run();
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("couldn't be reached") });
    expect(sentTo("/intake/notes")).toHaveLength(2);
    expect(JSON.stringify(result)).not.toContain(PRIVATE);
  });
});

describe("the deploy carries the settings", () => {
  const deploy = readFileSync(join(process.cwd(), ".github/workflows/deploy.yml"), "utf8");
  const envs = /^\s+envs: (.+)$/m.exec(deploy)![1].split(",");
  const example = readFileSync(join(process.cwd(), ".env.example"), "utf8");

  it.each(["WEDGE_COURSE_API_URL", "WEDGE_COURSE_API_USER", "WEDGE_COURSE_API_PASSWORD", "WEDGE_HUB_SEND_KEY"])("%s: read from Actions, passed over SSH and written to .env", (name) => {
    expect(deploy).toContain(`${name}: \${{ secrets.${name} }}`);
    expect(envs).toContain(name);
    expect(deploy).toContain(`upsert_env ${name} "\${${name}:-}"`);
    expect(example).toContain(`${name}=""`);
  });
});
