/**
 * The side-effect half of telling people about a reply: the in-app/push notification
 * for @mentioned team members, and the email to the client who raised the request.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ wiki: null as Record<string, unknown> | null, domains: [] as string[] }));
const dispatch = vi.hoisted(() => vi.fn());
const send = vi.hoisted(() => vi.fn(async () => ({ ok: true as const, id: "e1" })));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    clientWiki: { findUnique: vi.fn(async () => db.wiki) },
    // "ws1" is Gitwork's workspace here; any other id reads its own sign-in domains (§270).
    workspace: {
      findUnique: vi.fn(async ({ where }: { where: { slug?: string; id?: string } }) =>
        where.slug === "gitwork" ? { id: "ws1" } : where.id ? { allowedEmailDomains: db.domains } : null,
      ),
    },
  },
}));
vi.mock("@/server/notifications", () => ({ dispatchNotification: dispatch }));
vi.mock("@/server/email", () => ({ sendWorkspaceEmail: send }));

import { emailRaiserOnTeamReply, notifyTeamMentionsOnRequest } from "../wiki-intake-reply-notify";

beforeEach(() => {
  db.domains = [];
  dispatch.mockClear();
  send.mockClear();
  db.wiki = {
    shareEnabled: true,
    shareToken: "tok",
    client: { id: "c1", slug: "northwind", name: "Northwind", workspaceId: "ws1" },
    wikiUsers: [
      { email: "ayesha@client.test", name: "Ayesha Khan" },
      { email: "dev@gitwork.co.uk", name: "Gitwork Dev" },
    ],
    intakeItems: [{ title: "Search <broken>", requestedBy: "Ayesha Khan" }],
  };
});

describe("notifyTeamMentionsOnRequest", () => {
  it("notifies the mentioned team members, linking to the internal wiki", async () => {
    const res = await notifyTeamMentionsOnRequest({
      wikiId: "w1",
      itemId: "i1",
      authorUserId: "u-harry",
      authorName: "Harry",
      body: "@Sam can you look?",
      mentions: [
        { id: "team:u-sam", name: "Sam", kind: "TEAM" },
        { id: "client:wu1", name: "Ayesha", kind: "CLIENT" },
      ],
    });
    expect(res.notified).toBe(1);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch.mock.calls[0][0]).toMatchObject({
      event: "wiki.request_mention",
      workspaceId: "ws1",
      actorId: "u-harry",
      actionUrl: "/app/portal/northwind/wiki#intake",
      target: { kind: "users", userIds: ["u-sam"] },
    });
  });

  it("does not notify an author who mentioned only themselves", async () => {
    await notifyTeamMentionsOnRequest({
      wikiId: "w1",
      itemId: "i1",
      authorUserId: "u-harry",
      authorName: "Harry",
      body: "@Harry note to self",
      mentions: [{ id: "team:u-harry", name: "Harry", kind: "TEAM" }],
    });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("never throws into the caller", async () => {
    db.wiki = null;
    const { prisma } = await import("@/lib/prisma");
    vi.mocked(prisma.clientWiki.findUnique).mockRejectedValueOnce(new Error("db down"));
    await expect(
      notifyTeamMentionsOnRequest({
        wikiId: "w1",
        itemId: "i1",
        authorUserId: null,
        authorName: "Client",
        body: "x",
        mentions: [{ id: "team:u-sam", name: "Sam", kind: "TEAM" }],
      }),
      // `failed` is the point: `notified: 0` on its own reads as "nobody was mentioned".
    ).resolves.toEqual({ notified: 0, failed: true });
  });
});

describe("emailRaiserOnTeamReply", () => {
  it("emails the wiki user who raised the request, with the shared link", async () => {
    const res = await emailRaiserOnTeamReply({ wikiId: "w1", itemId: "i1", authorName: "Harry", body: "Fixed." });
    expect(res.sent).toBe(true);
    const msg = (send.mock.calls[0] as unknown as [{ to: string; html: string; workspaceId: string }])[0];
    expect(msg.to).toBe("ayesha@client.test");
    expect(msg.workspaceId).toBe("ws1");
    expect(msg.html).toContain("/wiki/northwind/tok#intake");
    expect(msg.html).toContain("Search &lt;broken&gt;");
  });

  it("does not email a request raised by a Gitwork address", async () => {
    db.wiki = { ...db.wiki!, intakeItems: [{ title: "x", requestedBy: "Gitwork Dev" }] };
    const res = await emailRaiserOnTeamReply({ wikiId: "w1", itemId: "i1", authorName: "Harry", body: "x" });
    expect(res.sent).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it("another business's own domain is internal there, and a Gitwork address is not (§270)", async () => {
    db.domains = ["acme.test"];
    db.wiki = {
      ...db.wiki!,
      client: { id: "c9", slug: "northwind", name: "Northwind", workspaceId: "ws-acme" },
      wikiUsers: [
        { email: "pat@acme.test", name: "Pat Acme" },
        { email: "dev@gitwork.co.uk", name: "Gitwork Dev" },
      ],
      intakeItems: [{ title: "x", requestedBy: "Pat Acme" }],
    };
    expect((await emailRaiserOnTeamReply({ wikiId: "w1", itemId: "i1", authorName: "Harry", body: "x" })).sent).toBe(false);
    expect(send).not.toHaveBeenCalled();

    // Gitwork's domain means nothing to Acme: a client who happens to be on it is emailed.
    db.wiki = { ...db.wiki!, intakeItems: [{ title: "x", requestedBy: "Gitwork Dev" }] };
    expect((await emailRaiserOnTeamReply({ wikiId: "w1", itemId: "i1", authorName: "Harry", body: "x" })).sent).toBe(true);
    expect((send.mock.calls[0] as unknown as [{ to: string }])[0].to).toBe("dev@gitwork.co.uk");
  });

  it("does not link to the wiki when sharing is off", async () => {
    db.wiki = { ...db.wiki!, shareEnabled: false };
    await emailRaiserOnTeamReply({ wikiId: "w1", itemId: "i1", authorName: "Harry", body: "x" });
    const msg = (send.mock.calls[0] as unknown as [{ html: string }])[0];
    expect(msg.html).not.toContain("/wiki/");
  });
});
