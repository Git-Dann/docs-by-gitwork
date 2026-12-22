/** `/desk` refuses a caller who isn't an active member, even when it names a teammate (§430). */
import { afterEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ created: 0 }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: {
      // Only harry@x.com is an active member; the caller (guest@x.com) is not.
      findFirst: async ({ where }: { where: { email: { equals: string } } }) =>
        where.email.equals === "harry@x.com" ? { id: "u2", name: "Harry", email: "harry@x.com" } : null,
    },
    workspaceMember: { findMany: async () => [] },
  },
}));
vi.mock("@/server/my-work", () => ({ createMyWorkItemFromSlack: async () => { calls.created++; } }));
vi.mock("@/server/dispatch/assistant/time-zone", () => ({ askerTimeZone: async () => "Europe/London" }));
vi.mock("@/server/workspaces/home", () => ({ isGitworkWorkspace: async () => false }));

import { handleDeskCommand } from "../commands";

afterEach(() => vi.unstubAllGlobals());

const usersInfo = (emails: Record<string, string>) => async (url: string) => {
  const id = new URL(url).searchParams.get("user") ?? "";
  return new Response(JSON.stringify({ ok: true, user: { profile: { email: emails[id] } } }));
};

describe("/desk caller check", () => {
  it("refuses a non-member adding to a teammate's My work", async () => {
    vi.stubGlobal("fetch", usersInfo({ UGUEST: "guest@x.com", UHARRY: "harry@x.com" }));
    const reply = await handleDeskCommand({ workspaceId: "w", text: "<@UHARRY> chase the DPA", callerName: "guest", callerSlackId: "UGUEST", botToken: "xoxb" });
    expect(calls.created).toBe(0);
    expect(reply).toMatch(/isn't linked/);
  });

  it("lets an active member add to a teammate's My work", async () => {
    vi.stubGlobal("fetch", usersInfo({ UHARRY: "harry@x.com" }));
    const reply = await handleDeskCommand({ workspaceId: "w", text: "<@UHARRY> chase the DPA", callerName: "harry", callerSlackId: "UHARRY", botToken: "xoxb" });
    expect(calls.created).toBe(1);
    expect(reply).toMatch(/Added to Harry's My work/);
  });
});
