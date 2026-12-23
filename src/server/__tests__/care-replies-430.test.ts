// §430: Care's replies — a Gmail reply goes to an address (the stored label is a name), keeps the
// provider's message id so the next sync doesn't import it again, and the inbound side recognises
// the mailbox exactly; a webhook re-delivery joins its conversation; IMAP skips huge messages.

import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  supportConversation: { findUnique: vi.fn() },
  supportClient: { findUnique: vi.fn() },
  accountConnection: { findFirst: vi.fn() },
}));
const gmailApi = vi.hoisted(() => ({
  users: {
    threads: { get: vi.fn() },
    messages: { get: vi.fn(), send: vi.fn() },
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/server/support", () => ({ decryptScraperConfig: (c: unknown) => c, recordMessageActivity: vi.fn() }));
vi.mock("@/server/stored-secret", () => ({ readSecret: (s: string) => s }));
vi.mock("@/server/discord-sync", () => ({ sendDiscordMessage: vi.fn() }));
vi.mock("googleapis", () => ({
  google: {
    auth: { GoogleAuth: class { async getClient() { return {}; } } },
    gmail: () => gmailApi,
  },
}));

import { encodeMimeHeader, pickGmailRecipient, sendReply } from "@/server/support-reply";
import { isFromMailbox } from "@/server/support-channels/gmail";
import { webhookConversationExternalId, webhookMessageExternalId } from "@/server/support-webhook";
import { MAX_MESSAGE_BYTES, partitionBySize } from "@/server/support-channels/imap";

const hdrs = (h: Record<string, string>) => ({ headers: Object.entries(h).map(([name, value]) => ({ name, value })) });

describe("a Gmail reply", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.supportConversation.findUnique.mockResolvedValue({
      source: "GMAIL", externalId: "thread-1", subject: "Commande échouée", customerLabel: "Björn Khermik",
    });
    db.supportClient.findUnique.mockResolvedValue({ workspace: { googleServiceAccountJson: "{}", googleSubjectEmail: null } });
    db.accountConnection.findFirst.mockResolvedValue({ scraperConfig: { impersonateEmail: "support@acme.test" } });
    gmailApi.users.threads.get.mockResolvedValue({
      data: {
        messages: [
          { id: "m1", payload: hdrs({ From: '"Björn Khermik" <bjorn@customer.test>', "Message-ID": "<a1@customer.test>" }) },
          { id: "m2", payload: hdrs({ From: "Support <support@acme.test>" }) },
        ],
      },
    });
    gmailApi.users.messages.send.mockResolvedValue({ data: { id: "gm-sent-9" } });
  });

  it("goes to the customer's address read from the thread, not the stored display name", async () => {
    const out = await sendReply("conv1", "client1", "Hej!");
    expect(out).toEqual({ sent: true, manual: false, externalId: "gm-sent-9" });
    const raw = Buffer.from(gmailApi.users.messages.send.mock.calls[0][0].requestBody.raw, "base64url").toString("utf8");
    expect(raw).toMatch(/^To: bjorn@customer\.test\r$/m);
    expect(raw).toContain("In-Reply-To: <a1@customer.test>");
    // Non-ASCII subject is RFC 2047-encoded.
    expect(raw).toMatch(/^Subject: =\?UTF-8\?B\?/m);
    expect(raw).not.toContain("Commande échouée");
  });

  it("fails honestly when no address can be found", async () => {
    gmailApi.users.threads.get.mockResolvedValue({ data: { messages: [{ id: "m2", payload: hdrs({ From: "support@acme.test" }) }] } });
    const out = await sendReply("conv1", "client1", "Hej!");
    expect(out).toMatchObject({ sent: false, manual: false });
    expect(gmailApi.users.messages.send).not.toHaveBeenCalled();
  });
});

describe("pickGmailRecipient", () => {
  const none = async () => "";
  it("looks past a contact-form forwarder to the customer in the body", async () => {
    const msgs = [{ id: "m1", payload: hdrs({ From: "Fellas Loaded <noreply@fellas.test>", Subject: "New enquiry" }) }];
    const got = await pickGmailRecipient(msgs, "support@acme.test", null, async () => "Email: jesse@person.test\nHello");
    expect(got?.address).toBe("jesse@person.test");
  });
  it("prefers a usable Reply-To", async () => {
    const msgs = [{ id: "m1", payload: hdrs({ From: "Form <noreply@form.test>", "Reply-To": "Ann <ann@person.test>" }) }];
    expect((await pickGmailRecipient(msgs, "support@acme.test", null, none))?.address).toBe("ann@person.test");
  });
  it("never answers a no-reply forwarder it couldn't see past", async () => {
    const msgs = [{ id: "m1", payload: hdrs({ From: "noreply@form.test" }) }];
    expect(await pickGmailRecipient(msgs, "support@acme.test", null, none)).toBeNull();
  });
});

describe("encodeMimeHeader", () => {
  it("leaves ASCII alone and encodes the rest in words of at most 75 characters", () => {
    expect(encodeMimeHeader("Re: Hello")).toBe("Re: Hello");
    const long = encodeMimeHeader("Re: " + "ünïcødé ".repeat(20));
    for (const word of long.split("\r\n ")) expect(word.length).toBeLessThanOrEqual(75);
    const decoded = long
      .split("\r\n ")
      .map((w) => Buffer.from(w.slice(10, -2), "base64").toString("utf8"))
      .join("");
    expect(decoded).toBe("Re: " + "ünïcødé ".repeat(20).trim());
  });
  it("strips line breaks so a subject can't add a header", () => {
    expect(encodeMimeHeader("Hi\r\nBcc: x@y.test")).not.toMatch(/[\r\n]/);
  });
});

describe("isFromMailbox", () => {
  it("compares the parsed address exactly, lowercased", () => {
    expect(isFromMailbox("Support <SUPPORT@acme.test>", "support@acme.test")).toBe(true);
    expect(isFromMailbox("bob.support@acme.test", "support@acme.test")).toBe(false);
    expect(isFromMailbox('"support@acme.test via Form" <noreply@form.test>', "support@acme.test")).toBe(false);
    expect(isFromMailbox("support@acme.test", null)).toBe(false);
  });
});

describe("webhook ids", () => {
  it("a re-delivery without externalId lands on the same conversation; different content doesn't", () => {
    const a = webhookConversationExternalId({ customerLabel: "Ann", subject: "Hi", body: "Help" });
    expect(webhookConversationExternalId({ customerLabel: "Ann", subject: "Hi", body: "Help" })).toBe(a);
    expect(webhookConversationExternalId({ customerLabel: "Ann", subject: "Hi", body: "Other" })).not.toBe(a);
    expect(webhookConversationExternalId({ messageId: "x1", body: "Help" })).toBe("webhook:x1");
  });
  it("a message with no receivedAt hashes the same on re-delivery", () => {
    expect(webhookMessageExternalId("c", { body: "b", receivedAt: null })).toBe(
      webhookMessageExternalId("c", { body: "b", receivedAt: null }),
    );
  });
});

describe("IMAP message size", () => {
  it("skips messages over the limit and reads the rest, including unknown sizes", () => {
    const out = partitionBySize([
      { uid: 1, size: 1000 },
      { uid: 2, size: MAX_MESSAGE_BYTES + 1 },
      { uid: 3, size: null },
    ]);
    expect(out).toEqual({ keep: [1, 3], skipped: 1 });
  });
});
