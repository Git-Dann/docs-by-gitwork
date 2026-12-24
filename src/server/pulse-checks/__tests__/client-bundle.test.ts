// @vitest-environment node
/**
 * The site's own JavaScript, read properly. The old reader took four files and 600 KB of each,
 * and decided "is this a Supabase app?" from the served HTML, so a Vite app (one empty
 * `<div id="root">` and one large entry file) was never probed at all.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

let site: Record<string, { body: string; type?: string; status?: number }> = {};
const asked: string[] = [];
vi.mock("@/server/pulse-lite/url-guard", async (orig) => ({
  ...(await orig<typeof import("@/server/pulse-lite/url-guard")>()),
  fetchScannableUrl: vi.fn(async (url: string) => {
    asked.push(url);
    const hit = site[url];
    return hit
      ? new Response(hit.body, { status: hit.status ?? 200, headers: { "content-type": hit.type ?? "text/javascript" } })
      : new Response("nope", { status: 404 });
  }),
}));

const { collectClientBundle, lazyChunkUrls, pageScriptUrls, resetClientBundleMemo } = await import("../client-bundle");
const { findClientBundleSecrets, runVibeSecurityChecks } = await import("../vibe-security");

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (role: string, iss = "supabase") => `eyJhbGciOiJIUzI1NiJ9.${b64({ role, iss })}.c2lnbmF0dXJlc2lnbmF0dXJl`;
const SUPA = "https://abcdefghijklmnopqrst.supabase.co";
const tail = (n: number) => "aB3dE5fG7hJ9kL2mN4pQ6rS8tV1wX3yZ5cD7eF9gH2jK4mP6qR8sT1uW3xY5zA7".repeat(3).slice(0, n);

const run = (html: string, base = "https://app.test") => runVibeSecurityChecks({
  pageResult: { html, status: 200, headers: {}, finalUrl: `${base}/` }, httpsUrl: base, hostname: new URL(base).hostname,
  platform: "WEB_APP", ctx: {}, htmlLower: html.toLowerCase(), catchAll200: false,
} as unknown as Parameters<typeof runVibeSecurityChecks>[0]);

beforeEach(() => { site = {}; asked.length = 0; resetClientBundleMemo(); });

describe("which scripts are the site's own", () => {
  it("takes page scripts and modulepreloads, the site's build host and Next assetPrefix; leaves vendors", () => {
    const html = `<script type="module" crossorigin src="/assets/index-C1xYz9.js"></script>
      <link rel="modulepreload" href="/assets/vendor-Bb2.js"><link rel="stylesheet" href="/a.css">
      <script src="https://cdn.app.co.uk/app.js?v=2&amp;x=1"></script>
      <script src="https://assets.vercel-storage.com/_next/static/chunks/1.js"></script>
      <script src="https://www.googletagmanager.com/gtag/js?id=G-1"></script><script src="https://js.stripe.com/v3/x.js"></script>`;
    expect(pageScriptUrls(html, "https://www.app.co.uk/")).toEqual([
      "https://www.app.co.uk/assets/index-C1xYz9.js", "https://www.app.co.uk/assets/vendor-Bb2.js",
      "https://cdn.app.co.uk/app.js?v=2&x=1", "https://assets.vercel-storage.com/_next/static/chunks/1.js",
    ]);
  });
  it("a neighbour on a shared hosting suffix is somebody else", () => {
    expect(pageScriptUrls(`<script src="https://other.vercel.app/x.js"></script>`, "https://mine.vercel.app")).toEqual([]);
  });
  it("follows the chunks a bundler named, not file names in library text", () => {
    const f = { url: "https://app.test/base/assets/index-C1.js", lazy: false,
      text: `m.f=["assets/Orders-DkX92ab3.js","assets/x.css"];import("./Admin-Zz81kQp0.js");"node.js";"./worker.js";"https://cdn.other.com/lib-A1b2C3d4.js"` };
    expect(lazyChunkUrls(f, new URL("https://app.test/base/"))).toEqual([
      "https://app.test/base/assets/Orders-DkX92ab3.js", "https://app.test/base/assets/Admin-Zz81kQp0.js",
    ]);
    const next = { url: "https://app.test/_next/static/chunks/main.js", lazy: false, text: `"static/chunks/app/page-1f2e3d4c.js"` };
    expect(lazyChunkUrls(next, new URL("https://app.test/"))).toEqual(["https://app.test/_next/static/chunks/app/page-1f2e3d4c.js"]);
  });
  it("a catch-all that serves its homepage for a missing chunk is not a script that was read", async () => {
    site["https://app.test/a.js"] = { body: "<!doctype html>", type: "text/html" };
    expect(await collectClientBundle(`<script src="/a.js"></script>`, "https://app.test")).toMatchObject({ files: [], unread: 1, declared: 1 });
  });
});

describe("a Vite app whose HTML is an empty shell", () => {
  const shell = `<div id="root"></div><script type="module" src="/assets/index-C1xYz9Aa.js"></script>`;
  const entry = "https://app.test/assets/index-C1xYz9Aa.js";

  it("finds the Supabase project after 700 KB of library code and proves the open table", async () => {
    site[entry] = { body: `${"var a=1;".repeat(90_000)}createClient("${SUPA}","${jwt("anon")}");import("./Orders-DkX92ab3.js")` };
    site["https://app.test/assets/Orders-DkX92ab3.js"] = { body: `x.from("orders").select()` };
    site[`${SUPA}/rest/v1/orders?select=*&limit=1`] = { body: JSON.stringify([{ id: 1 }]), type: "application/json" };
    const checks = await run(shell);
    expect(checks.find((c) => c.checkKey === "supabase_rls_enforced")).toMatchObject({ status: "FAIL" });
    expect(checks.find((c) => c.checkKey === "no_service_role_key_exposed")).toMatchObject({ status: "PASS" });
  });

  it("finds a service_role key in a lazy chunk, and ignores the published local-dev key", async () => {
    site[entry] = { body: `import("./Admin-Zz81kQp0.js")` };
    site["https://app.test/assets/Admin-Zz81kQp0.js"] = { body: `createClient("${SUPA}","${jwt("service_role")}")` };
    expect((await run(shell)).find((c) => c.checkKey === "no_service_role_key_exposed")!.status).toBe("FAIL");
    resetClientBundleMemo();
    site["https://app.test/assets/Admin-Zz81kQp0.js"] = { body: `"${jwt("service_role", "supabase-demo")}"` };
    expect((await run(shell)).find((c) => c.checkKey === "no_service_role_key_exposed")!.status).toBe("PASS");
  });

  it("naming Supabase in the bundle is not using it", async () => {
    site[entry] = { body: `"We integrate with supabase-js and https://supabase.com"` };
    expect((await run(shell)).find((c) => c.checkKey === "supabase_rls_enforced")!.status).toBe("SKIPPED");
  });

  it("says so when the scripts could not be read", async () => {
    expect((await run(shell)).find((c) => c.checkKey === "no_service_role_key_exposed")!.status).toBe("INCONCLUSIVE");
  });
});

describe("secret keys in client code", () => {
  it.each([
    ["OpenRouter API key", "sk-or-v1-" + "0a1b2c3d4e5f6789".repeat(4)],
    ["Groq API key", "gsk" + "_" + tail(52)],
    ["Supabase secret key", "sb_" + "secret_" + tail(31)],
    ["Stripe live secret key", "sk" + "_live_" + tail(32)],
  ])("finds a %s in minified code", (kind, key) => {
    expect(findClientBundleSecrets(`a={x:"example"},b={k:"${key}"};`)).toEqual([kind]);
  });
  it("leaves alone CSS classes, publishable keys and short look-alikes", () => {
    expect(findClientBundleSecrets(`"sk-loading-spinner-wrapper-large";"sb_publishable_${tail(31)}";"hf_model_name";"r8_buffer";"pk${"_live_"}${tail(32)}"`)).toEqual([]);
  });
});

describe("no_public_secret_env needs a value, not a name in a library's own text", () => {
  const at = async (js: string) => {
    resetClientBundleMemo();
    site = { "https://app.test/_next/static/app.js": { body: js } };
    return (await run(`<script src="/_next/static/app.js"></script>`)).find((c) => c.checkKey === "no_public_secret_env")?.status;
  };
  it("passes the Unleash SDK's warning and a token made for the browser", async () => {
    expect(await at("n.env.NEXT_PUBLIC_UNLEASH_SERVER_API_TOKEN&&console.warn(\"You are trying to set `NEXT_PUBLIC_UNLEASH_SERVER_API_TOKEN`. Server keys shouldn't be public.\")")).toBe("PASS");
    expect(await at(`var e={NEXT_PUBLIC_MAPBOX_TOKEN:"${"pk." + tail(20)}"}`)).toBe("PASS");
  });
  it("still reports a secret-looking name with its value", async () => {
    expect(await at(`var e={NEXT_PUBLIC_API_SECRET:"${tail(24)}"}`)).toBe("WARN");
    expect(await at(`env={"NEXT_PUBLIC_ADMIN_PASSWORD":"${tail(12)}"}`)).toBe("WARN");
  });
});
