/**
 * Public links on a business's own domain (CLAUDE.md §423): the custom hostname only once it is
 * verified, and exactly the old link otherwise.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ findUnique: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { workspace: { findUnique: db.findUnique } } }));

import { publicLinkUrl, publicOrigin, verifiedPublicHost } from "@/lib/public-links";
import { loadPublicHost, publicLinkForWorkspace } from "@/server/public-links";
import { connectUrl } from "@/server/integrations/connections";

const APP = "https://foundry.gitwork.co.uk";

beforeEach(() => db.findUnique.mockReset());

describe("a verified custom hostname", () => {
  const host = verifiedPublicHost({ customHostname: "Docs.Acme.test", customHostnameVerified: true });

  it("is used, lower-cased", () => expect(host).toBe("docs.acme.test"));

  it("gives a document the short link the middleware rewrites", () => {
    expect(publicLinkUrl("docs", "tok", { appOrigin: APP, host })).toBe("https://docs.acme.test/tok");
  });

  it.each(["sign", "report", "timeline", "onboarding", "connect"] as const)("keeps the path for %s", (kind) => {
    expect(publicLinkUrl(kind, "tok", { appOrigin: APP, host })).toBe(`https://docs.acme.test/${kind}/tok`);
  });

  it("is what the server builds for that workspace", async () => {
    db.findUnique.mockResolvedValue({ customHostname: "docs.acme.test", customHostnameVerified: true });
    expect(await publicLinkForWorkspace("w1", "sign", "abc", APP)).toBe("https://docs.acme.test/sign/abc");
    expect(publicOrigin({ appOrigin: APP, host: await loadPublicHost("w1") })).toBe("https://docs.acme.test");
  });
});

describe("no hostname, or one not yet verified: the link it always was", () => {
  it.each([
    null,
    { customHostname: null, customHostnameVerified: false },
    { customHostname: "docs.acme.test", customHostnameVerified: false },
    { customHostname: "  ", customHostnameVerified: true },
  ])("%o", async (row) => {
    expect(verifiedPublicHost(row)).toBeNull();
    db.findUnique.mockResolvedValue(row);
    expect(await publicLinkForWorkspace("w1", "docs", "tok", `${APP}/`)).toBe(`${APP}/docs/tok`);
    expect(await publicLinkForWorkspace("w1", "sign", "tok", APP)).toBe(`${APP}/sign/tok`);
  });

  it("when the lookup fails", async () => {
    db.findUnique.mockImplementationOnce(() => Promise.reject(new Error("down")));
    const host = await loadPublicHost("w1");
    expect(db.findUnique).toHaveBeenCalledTimes(1);
    expect(host).toBeNull();
    expect(await loadPublicHost(null)).toBeNull();
  });

  it("for a connect link", () => {
    expect(connectUrl("tok")).toMatch(/\/connect\/tok$/);
    expect(connectUrl("tok", "docs.acme.test")).toBe("https://docs.acme.test/connect/tok");
  });
});
