// §430: a reply sent from Care is stored with the provider's message id, so the next sync
// recognises it coming back from the mailbox instead of importing it a second time.

import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const db = vi.hoisted(() => ({
  supportMessage: { create: vi.fn() },
  supportConversation: { findUnique: vi.fn(), update: vi.fn() },
  supportTicket: { findFirst: vi.fn(), update: vi.fn() },
}));
const sendReply = vi.hoisted(() => vi.fn());
const createMessage = vi.hoisted(() => vi.fn());

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/server/support-reply", () => ({ sendReply }));
vi.mock("@/server/support-scope", () => ({ requireSupportClient: vi.fn(), requireSupportRow: vi.fn() }));
// support.ts's other imports reach NextAuth; createMessage uses none of them.
vi.mock("@/server/auth/effective-user", () => ({ canSeeAllClients: vi.fn(), ForbiddenError: class extends Error {} }));
vi.mock("@/server/notifications", () => ({ dispatchNotification: vi.fn() }));
vi.mock("@/server/tasks", () => ({ assignedClientIds: vi.fn() }));

describe("createMessage", () => {
  it("stores the externalId it is given", async () => {
    const { createMessage: real } = await vi.importActual<typeof import("@/server/support")>("@/server/support");
    const row = { id: "m1", conversationId: "c1", direction: "outbound", authorLabel: "Support", body: "Hi", externalId: "gm-1", createdAt: new Date() };
    db.supportMessage.create.mockResolvedValue(row);
    db.supportConversation.findUnique.mockResolvedValue({ lastInboundAt: null, lastOutboundAt: null, lastMessageAt: null, unread: false });
    db.supportConversation.update.mockResolvedValue({});
    db.supportTicket.findFirst.mockResolvedValue(null);
    await real("c1", { direction: "outbound", authorLabel: "Support", body: "Hi", externalId: "gm-1" }).catch(() => undefined);
    expect(db.supportMessage.create.mock.calls[0][0].data).toMatchObject({ externalId: "gm-1" });
  });
});

describe("the messages route", () => {
  it("passes the sent reply's id to createMessage, and ignores one in the request body", async () => {
    vi.doMock("@/server/support", () => ({ listMessages: vi.fn(), createMessage }));
    sendReply.mockResolvedValue({ sent: true, manual: false, externalId: "<abc@mail.test>" });
    createMessage.mockResolvedValue({ id: "m1" });
    const { POST } = await import("@/app/api/support/clients/[clientId]/conversations/[convId]/messages/route");
    const req = new NextRequest("http://localhost/x", {
      method: "POST",
      body: JSON.stringify({ direction: "outbound", authorLabel: "Support", body: "Hi", externalId: "forged" }),
    });
    const res = await POST(req, { params: Promise.resolve({ clientId: "cl1", convId: "c1" }) });
    expect(res.status).toBe(201);
    expect(createMessage).toHaveBeenCalledWith("c1", {
      direction: "outbound",
      authorLabel: "Support",
      body: "Hi",
      externalId: "<abc@mail.test>",
    });
  });
});
