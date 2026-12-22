/** `/desk` never adds to an archived member's My work (§430). */
import { afterEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ where: null as unknown, created: 0 }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: {
      findFirst: async ({ where }: { where: unknown }) => {
        calls.where = where;
        // The fake treats the membership filter as the database would: an archived member matches
        // only when the query doesn't ask for active members.
        const some = (where as { memberships: { some: Record<string, unknown> } }).memberships.some;
        return "archivedAt" in some && some.archivedAt === null ? null : { id: "u1", name: "Leaver", email: "leaver@x.com" };
      },
    },
    workspaceMember: { findMany: async () => [] },
  },
}));
vi.mock("@/server/my-work", () => ({ createMyWorkItemFromSlack: async () => { calls.created++; } }));
vi.mock("@/server/dispatch/assistant/time-zone", () => ({ askerTimeZone: async () => "Europe/London" }));
vi.mock("@/server/workspaces/home", () => ({ isGitworkWorkspace: async () => false }));

import { handleDeskCommand } from "../commands";

afterEach(() => vi.unstubAllGlobals());

describe("/desk for an archived member", () => {
  it("is refused rather than added", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ ok: true, user: { profile: { email: "leaver@x.com" } } })));
    const reply = await handleDeskCommand({ workspaceId: "w", text: "chase the DPA", callerName: "dan", callerSlackId: "U1", botToken: "xoxb" });
    expect(calls.created).toBe(0);
    expect(reply).toMatch(/isn't linked/);
  });
});
