import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { signerGate } from "@/server/signatures";
import { isClientDocumentView } from "@/server/document-analytics";
import { parseWebhookReceivedAt, webhookMessageExternalId } from "@/server/support-webhook";
import { attachmentDisposition } from "@/lib/launchpad/files";

/**
 * Public token links: the fixes from the §430 quality pass. Behaviour where it is pure, and
 * source checks for the wiring in route files and pages (the house pattern, see
 * workspace-gate-entry-points.test.ts).
 */

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

describe("a signing link past its expiresAt is expired (§430)", () => {
  const now = new Date("2026-12-22T12:00:00Z");

  it("SENT and past its date → EXPIRED", () => {
    expect(signerGate("SENT", new Date("2026-12-21T12:00:00Z"), now)).toBe("EXPIRED");
  });

  it("SENT and still in date, or with no date → open", () => {
    expect(signerGate("SENT", new Date("2026-12-23T12:00:00Z"), now)).toBeNull();
    expect(signerGate("SENT", null, now)).toBeNull();
  });

  it("any other status is its own gate", () => {
    expect(signerGate("REVOKED", null, now)).toBe("REVOKED");
    expect(signerGate("COMPLETED", new Date("2026-12-21T12:00:00Z"), now)).toBe("COMPLETED");
  });

  it("findSignerByToken uses it, and stamps the request EXPIRED", () => {
    const src = read("src/server/signatures.ts");
    expect(src).toMatch(/signerGate\(signer\.request\.status, signer\.request\.expiresAt\)/);
    expect(src).toMatch(/data: \{ status: "EXPIRED" \}/);
  });
});

describe("the shared document PDF downloads whatever its title (§430)", () => {
  const filename = "Acme – Client’s proposal 🚀.pdf";

  it("a raw non-Latin-1 filename is not a valid header value", () => {
    expect(() => new Headers({ "Content-Disposition": `attachment; filename="${filename}"` })).toThrow();
  });

  it("the ASCII fallback + UTF-8 form is", () => {
    const value = attachmentDisposition(filename);
    expect(() => new Headers({ "Content-Disposition": value })).not.toThrow();
    expect(value).toContain(`filename*=UTF-8''${encodeURIComponent(filename)}`);
  });

  it("the route uses it", () => {
    const src = read("src/app/api/docs/[token]/pdf/route.ts");
    expect(src).toMatch(/"Content-Disposition": attachmentDisposition\(filename\)/);
  });
});

describe("only the client's opens of a shared document count (§430)", () => {
  it("a person with a browser and no login counts", () => {
    expect(isClientDocumentView({ device: "desktop", unfurlBot: false, viewerRole: null })).toBe(true);
  });

  it("a crawler or a link unfurler does not", () => {
    expect(isClientDocumentView({ device: "bot", unfurlBot: false, viewerRole: null })).toBe(false);
    expect(isClientDocumentView({ device: "mobile", unfurlBot: true, viewerRole: null })).toBe(false);
  });

  it("the business's own people do not; a GUEST (the client, signed in) does", () => {
    for (const role of ["ADMIN", "STAFF", "DEVELOPER", "SUPER_ADMIN"]) {
      expect(isClientDocumentView({ device: "desktop", unfurlBot: false, viewerRole: role })).toBe(false);
    }
    expect(isClientDocumentView({ device: "desktop", unfurlBot: false, viewerRole: "GUEST" })).toBe(true);
  });

  it("the view route decides before it records or notifies", () => {
    const src = read("src/app/api/docs/[token]/view/route.ts");
    const decide = src.indexOf("isClientDocumentView(");
    expect(decide).toBeGreaterThan(0);
    expect(decide).toBeLessThan(src.indexOf("recordDocumentView({"));
  });
});

describe("the onboarding link (§430)", () => {
  const src = read("src/app/onboarding/[token]/page.tsx");

  it("a link unfurler does not mark it opened", () => {
    expect(src).toMatch(/if \(!isUnfurlBot\(\(await headers\(\)\)\.get\("user-agent"\)\)\) \{\s*await recordOnboardingFirstView\(token\);/);
  });

  it("is never indexed", () => {
    expect(src).toMatch(/robots: \{ index: false, follow: false \}/);
  });
});

describe("the Care inbound webhook (§430)", () => {
  const at = new Date("2026-12-22T09:00:00Z");

  it("two messages on one conversation get different ids", () => {
    const a = webhookMessageExternalId("conv-1", { body: "Hello", receivedAt: at });
    const b = webhookMessageExternalId("conv-1", { body: "Following up", receivedAt: new Date("2026-12-22T10:00:00Z") });
    expect(a).not.toBe(b);
  });

  it("a re-delivery of the same message gets the same id", () => {
    expect(webhookMessageExternalId("conv-1", { body: "Hello", receivedAt: at })).toBe(
      webhookMessageExternalId("conv-1", { body: "Hello", receivedAt: new Date(at) }),
    );
  });

  it("the sender's own messageId wins", () => {
    expect(webhookMessageExternalId("conv-1", { messageId: " m-42 ", body: "Hello", receivedAt: at })).toBe("conv-1:msg:m-42");
    expect(webhookMessageExternalId("conv-1", { messageId: 42, body: "Hello", receivedAt: at })).toBe("conv-1:msg:42");
  });

  it("receivedAt: absent is now, a bad one is refused rather than thrown", () => {
    const now = new Date();
    expect(parseWebhookReceivedAt(undefined, now)).toBe(now);
    expect(parseWebhookReceivedAt("2026-12-22T09:00:00Z", now)?.toISOString()).toBe("2026-12-22T09:00:00.000Z");
    expect(parseWebhookReceivedAt("yesterday-ish", now)).toBeNull();
    expect(parseWebhookReceivedAt({}, now)).toBeNull();
  });

  it("the route answers a bad receivedAt with a 400", () => {
    const src = read("src/app/api/support/webhook/[token]/route.ts");
    expect(src).toMatch(/if \(!receivedAt\) return apiError\([^)]*, 400\)/);
    expect(src).not.toMatch(/`\$\{externalId\}:msg`/);
  });
});

describe("smaller public-link fixes (§430)", () => {
  it("the signing page has no canonical pointing at a truncated, 404ing token", () => {
    expect(read("src/app/sign/[token]/page.tsx")).not.toMatch(/alternates:/);
  });

  it("a revoked Pulse badge stops being served within minutes, not a day", () => {
    const src = read("src/app/api/badge/pulse/[token]/route.ts");
    expect(src).not.toMatch(/stale-while-revalidate=86400/);
    expect(src).toMatch(/stale-while-revalidate=300/);
  });

  it("a brand link's preview needs sharing still on", () => {
    expect(read("src/lib/og/load-entity.ts")).toMatch(/where: \{ shareToken: token, shareEnabled: true, client: \{ status: \{ not: "ARCHIVED" \}, workspace: ACTIVE_WORKSPACE \} \}/);
  });
});
