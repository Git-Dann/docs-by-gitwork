/**
 * §430: signature evidence and document-view analytics recorded the LEFTMOST X-Forwarded-For
 * hop, which the client writes itself, so a signer could put any address on the audit trail.
 * They now use the proxy-trusted rule rate limiting already used.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { clientIpFromRequest } from "@/server/visitor-context";

function req(headers: Record<string, string>) {
  return new Request("https://foundry.test/x", { headers });
}

describe("evidence client IP", () => {
  it("ignores the client's own X-Forwarded-For claim", () => {
    expect(clientIpFromRequest(req({ "x-forwarded-for": "6.6.6.6, 203.0.113.9" }))).toBe("203.0.113.9");
  });

  it("prefers X-Real-IP, which nginx overwrites", () => {
    expect(clientIpFromRequest(req({ "x-real-ip": "198.51.100.7", "x-forwarded-for": "6.6.6.6" }))).toBe("198.51.100.7");
  });

  it("the signing routes use the same rule", () => {
    for (const f of ["sign", "decline", "view"]) {
      const src = readFileSync(join(process.cwd(), `src/app/api/sign/[token]/${f}/route.ts`), "utf8");
      expect(src, f).toContain("clientIpFrom(request.headers)");
      expect(src, f).not.toMatch(/x-forwarded-for/);
    }
  });
});
