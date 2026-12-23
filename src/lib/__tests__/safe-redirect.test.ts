import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { safeRedirectPath, sameOriginRedirect } from "@/lib/safe-redirect";
import { constantTimeEqual } from "@/lib/constant-time";

const BASE = "https://foundry.gitwork.co.uk";

describe("sameOriginRedirect (NextAuth redirect callback, §430)", () => {
  it("keeps relative paths and the exact same origin", () => {
    expect(sameOriginRedirect("/app/docs", BASE)).toBe(`${BASE}/app/docs`);
    expect(sameOriginRedirect(`${BASE}/oauth/consent?x=1`, BASE)).toBe(`${BASE}/oauth/consent?x=1`);
  });

  it("refuses hosts that merely start with the base URL", () => {
    expect(sameOriginRedirect("https://foundry.gitwork.co.uk.evil.com/x", BASE)).toBe(`${BASE}/app`);
    expect(sameOriginRedirect("https://foundry.gitwork.co.uk@evil.com/x", BASE)).toBe(`${BASE}/app`);
    expect(sameOriginRedirect("https://evil.com", BASE)).toBe(`${BASE}/app`);
    expect(sameOriginRedirect("not a url", BASE)).toBe(`${BASE}/app`);
  });

  it("is what auth.config uses", () => {
    const src = readFileSync(join(process.cwd(), "src/auth.config.ts"), "utf8");
    expect(src).toContain("return sameOriginRedirect(url, baseUrl);");
    expect(src).not.toContain("url.startsWith(baseUrl)");
  });
});

describe("safeRedirectPath (login callbackUrl, §430)", () => {
  it("keeps a path on this site", () => {
    expect(safeRedirectPath("/app/portal?x=1#y")).toBe("/app/portal?x=1#y");
  });

  it("refuses anything a browser would read as another host", () => {
    for (const bad of ["//evil.com", "/\\evil.com", "/\t/evil.com", "javascript:alert(1)", "evil.com", ""]) {
      expect(safeRedirectPath(bad), JSON.stringify(bad)).toBe("/app");
    }
    expect(safeRedirectPath("https://evil.com")).toBe("/");
    expect(safeRedirectPath(null)).toBe("/app");
  });

  it("an absolute URL keeps only its path, so it can never leave the site", () => {
    expect(safeRedirectPath("https://evil.com/steal?x=1")).toBe("/steal?x=1");
    expect(safeRedirectPath(`${BASE}/oauth/consent?client_id=c`)).toBe("/oauth/consent?client_id=c");
    expect(safeRedirectPath("https://evil.com//other.com/")).toBe("/app");
  });

  it("the login page and its actions use it", () => {
    const page = readFileSync(join(process.cwd(), "src/app/login/page.tsx"), "utf8");
    const actions = readFileSync(join(process.cwd(), "src/app/login/actions.ts"), "utf8");
    expect(page).toContain('safeRedirectPath(searchParams.get("callbackUrl"))');
    expect(actions.match(/safeRedirectPath\(formData\.get\("callbackUrl"\)\)/g)).toHaveLength(3);
  });
});

describe("constantTimeEqual (middleware API key, §430)", () => {
  it("compares by value", async () => {
    expect(await constantTimeEqual("secret-key", "secret-key")).toBe(true);
    expect(await constantTimeEqual("secret-key", "secret-kez")).toBe(false);
    expect(await constantTimeEqual("", "secret-key")).toBe(false);
  });

  it("the middleware no longer compares the key with ===", () => {
    const src = readFileSync(join(process.cwd(), "src/middleware.ts"), "utf8");
    expect(src).not.toContain("bearerToken === apiKey");
    expect(src).toContain("await constantTimeEqual(bearerToken, apiKey)");
  });
});
