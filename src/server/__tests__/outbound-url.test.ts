/**
 * §353: addresses a business saves (local AI server, SMTP host) that the server then connects to.
 * A business may only use public ones; Gitwork's own workspace may use a private one.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/workspaces/home", () => ({
  isGitworkWorkspace: vi.fn(async (id: string) => id === "ws-gitwork"),
}));

import { assertOutboundHost, assertOutboundUrl, pinOutboundHost, safeLocalLlmUrl, UnsafeOutboundAddressError } from "@/server/outbound-url";

const publicLookup = async () => [{ address: "93.184.216.34", family: 4 }];
const privateLookup = async () => [{ address: "10.0.0.5", family: 4 }];

describe("outbound addresses a business saves", () => {
  it("refuses loopback, private and metadata addresses for a business", async () => {
    for (const url of ["http://localhost:11434/v1", "http://127.0.0.1:3000", "http://169.254.169.254/latest", "http://10.1.2.3/v1", "http://db:5432"]) {
      await expect(assertOutboundUrl(url, "ws-b", "The local AI server", privateLookup)).rejects.toBeInstanceOf(UnsafeOutboundAddressError);
    }
  });

  it("refuses a public-looking name that resolves inside the network", async () => {
    await expect(assertOutboundUrl("https://llm.example.com/v1", "ws-b", "The local AI server", privateLookup)).rejects.toThrow(/public address/);
  });

  it("accepts a public host for a business", async () => {
    await expect(assertOutboundUrl("https://llm.example.com/v1", "ws-b", "The local AI server", publicLookup)).resolves.toBeUndefined();
    await expect(assertOutboundHost("smtp.example.com", "ws-b", "The SMTP host", publicLookup)).resolves.toBeUndefined();
  });

  it("refuses anything but http(s)", async () => {
    await expect(assertOutboundUrl("file:///etc/passwd", "ws-b", "The local AI server", publicLookup)).rejects.toThrow(/http/);
    await expect(assertOutboundUrl("not a url", "ws-b", "The local AI server", publicLookup)).rejects.toThrow(/valid URL/);
  });

  it("lets Gitwork's own workspace use a private address", async () => {
    await expect(assertOutboundUrl("http://localhost:11434/v1", "ws-gitwork", "The local AI server", privateLookup)).resolves.toBeUndefined();
  });

  it("safeLocalLlmUrl: the localhost default is Gitwork's alone", async () => {
    expect(await safeLocalLlmUrl(null, "ws-b", privateLookup)).toBeNull();
    expect(await safeLocalLlmUrl(null, "ws-gitwork", privateLookup)).toBe("http://localhost:11434/v1");
    expect(await safeLocalLlmUrl("https://llm.example.com/v1", "ws-b", publicLookup)).toBe("https://llm.example.com/v1");
  });
});

describe("pinOutboundHost (Care's saved IMAP and SMTP connectors)", () => {
  it("connects to the address it checked, keeping the name for TLS", async () => {
    await expect(pinOutboundHost("imap.example.com", "ws-b", "The IMAP server", publicLookup)).resolves.toEqual({
      host: "93.184.216.34",
      servername: "imap.example.com",
    });
  });

  it("refuses a saved host that now resolves inside the network", async () => {
    await expect(pinOutboundHost("imap.example.com", "ws-b", "The IMAP server", privateLookup)).rejects.toBeInstanceOf(
      UnsafeOutboundAddressError,
    );
    await expect(pinOutboundHost("127.0.0.1", "ws-b", "The SMTP server", publicLookup)).rejects.toThrow(/public address/);
  });

  it("keeps a public IP as it is, and Gitwork's own host as typed", async () => {
    await expect(pinOutboundHost("93.184.216.34", "ws-b", "The IMAP server", publicLookup)).resolves.toEqual({ host: "93.184.216.34" });
    await expect(pinOutboundHost("mail.internal", "ws-gitwork", "The IMAP server", privateLookup)).resolves.toEqual({ host: "mail.internal" });
  });
});
