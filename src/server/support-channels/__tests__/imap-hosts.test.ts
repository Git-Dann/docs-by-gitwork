/**
 * A Care email connector's IMAP and SMTP servers must be public addresses (§429): refused when the
 * connector is saved, and again when it syncs or sends, for one saved before the check existed.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const gitwork = { value: false };
vi.mock("@/server/workspaces/home", () => ({ isGitworkWorkspace: vi.fn(async () => gitwork.value) }));

// No DNS in tests: names ending .internal resolve to a private address, anything else to a public one.
vi.mock("node:dns/promises", () => ({
  lookup: vi.fn(async (host: string) =>
    host.endsWith(".internal") ? [{ address: "10.0.0.5", family: 4 }] : [{ address: "93.184.216.34", family: 4 }],
  ),
}));

const imapConnect = vi.fn();
vi.mock("imapflow", () => ({
  ImapFlow: vi.fn(() => ({ connect: imapConnect, logout: vi.fn(), on: vi.fn() })),
}));
const createTransport = vi.fn();
vi.mock("nodemailer", () => ({ default: { createTransport } }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    supportConversation: {
      findFirst: vi.fn(async () => ({ subject: "Hi", customerLabel: "a@example.com" })),
    },
  },
}));
vi.mock("@/server/support", () => ({ oldestUnansweredInboundAt: vi.fn(async () => null) }));

beforeEach(() => {
  gitwork.value = false;
  imapConnect.mockReset();
  createTransport.mockReset();
});

function ctx(scraperConfig: Record<string, unknown>) {
  return {
    connection: {
      id: "c1",
      source: "IMAP",
      scraperConfig,
      syncCursor: null,
      lastSyncedAt: null,
      ingestFrom: null,
      health: "CONNECTED",
      lastSyncStats: null,
      label: "Inbox",
    },
    client: { id: "cl1", name: "Client", slug: "client" },
    workspace: { id: "ws-other" },
  } as never;
}

describe("assertImapHostsPublic", () => {
  it("refuses a private IP or a name that resolves inside, for either server", async () => {
    const { assertImapHostsPublic } = await import("@/server/support-channels/imap-hosts");
    await expect(assertImapHostsPublic({ imapHost: "127.0.0.1" }, "ws-other")).rejects.toThrow(/IMAP server/);
    await expect(assertImapHostsPublic({ smtpHost: "db.internal" }, "ws-other")).rejects.toThrow(/SMTP server/);
    await expect(assertImapHostsPublic({ imapHost: "169.254.169.254" }, "ws-other")).rejects.toMatchObject({ status: 400 });
  });

  it("lets a public mail server through, and ignores a config with no hosts", async () => {
    const { assertImapHostsPublic } = await import("@/server/support-channels/imap-hosts");
    await expect(assertImapHostsPublic({ imapHost: "imap.example.com", smtpHost: "smtp.example.com" }, "ws-other")).resolves.toBeUndefined();
    await expect(assertImapHostsPublic({ syncIntervalMinutes: 5 } as never, "ws-other")).resolves.toBeUndefined();
    await expect(assertImapHostsPublic(null, "ws-other")).resolves.toBeUndefined();
  });

  it("checks only the server asked about", async () => {
    const { assertImapHostsPublic } = await import("@/server/support-channels/imap-hosts");
    const cfg = { imapHost: "imap.example.com", smtpHost: "10.0.0.1" };
    await expect(assertImapHostsPublic(cfg, "ws-other", "imap")).resolves.toBeUndefined();
    await expect(assertImapHostsPublic(cfg, "ws-other", "smtp")).rejects.toThrow(/SMTP server/);
  });

  it("lets Gitwork's own workspace through, as every outbound check does", async () => {
    gitwork.value = true;
    const { assertImapHostsPublic } = await import("@/server/support-channels/imap-hosts");
    await expect(assertImapHostsPublic({ imapHost: "10.0.0.1" }, "gw")).resolves.toBeUndefined();
  });
});

describe("a connector saved with a private host", () => {
  const saved = { imapHost: "10.0.0.1", smtpHost: "10.0.0.1", username: "u", password: "p" };

  it("syncs nothing and never opens the connection", async () => {
    const { fetchImapItems } = await import("@/server/support-channels/imap");
    const result = await fetchImapItems(ctx(saved));
    expect(result.items).toEqual([]);
    expect(result.diagnostics.errors[0]).toMatch(/IMAP server must be a public address/);
    expect(imapConnect).not.toHaveBeenCalled();
  });

  it("sends no reply through it", async () => {
    const { sendImapReply } = await import("@/server/support-channels/imap");
    await expect(sendImapReply(ctx(saved), "thread-1", "Thanks")).rejects.toThrow(/SMTP server/);
    expect(createTransport).not.toHaveBeenCalled();
  });
});
