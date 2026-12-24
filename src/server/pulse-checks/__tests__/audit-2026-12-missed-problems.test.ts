// @vitest-environment node
/**
 * The other side of the December 2026 accuracy pass: places where clearing a false accusation
 * also let a real problem through as a pass. Each block holds both: the problem is caught, and
 * the honest input the pass was written for is still left alone.
 */
import { readFileSync, readdirSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

let site: Record<string, { body: string; type?: string; status?: number }> = {};
vi.mock("@/server/pulse-lite/url-guard", async (orig) => ({
  ...(await orig<typeof import("@/server/pulse-lite/url-guard")>()),
  fetchScannableUrl: vi.fn(async (url: string) => {
    const hit = site[url];
    return hit
      ? new Response(hit.body, { status: hit.status ?? 200, headers: { "content-type": hit.type ?? "text/javascript" } })
      : new Response("nope", { status: 404 });
  }),
}));

import type { RepoSnapshot } from "../native-mobile";
const { resetClientBundleMemo } = await import("../client-bundle");
const { readableTableIsPrivate, runVibeSecurityChecks } = await import("../vibe-security");
const { runSecurityExtended } = await import("../security-extended");
const { evaluateWebSourceChecks } = await import("../web-repo-source");
const { evaluateCiWorkflowChecks, withoutTrustedJobs, workflowRunIsTrusted } = await import("../ci-workflows");
const { evaluateBackendServiceChecks } = await import("../backend-service");
const { evaluateServiceDepthChecks } = await import("../service-depth");
const { evaluateOperationalDepthChecks } = await import("../operational-depth");
const { applyAbsencePolicy } = await import("../absence-policy");
const { judgeNext } = await import("../framework-exploits");
const { unpinnedSubresources } = await import("@/server/pulse-scan");

type Files = Record<string, string>;
const snap = (files: Files) => ({ owner: "o", repo: "r", paths: Object.keys(files), files: new Map(Object.entries(files)), truncated: false, accessible: true }) as unknown as RepoSnapshot;
const from = (run: (s: RepoSnapshot) => { checkKey: string; status: string; detail?: string | null }[]) => (files: Files, key: string) => run(snap(files)).find((c) => c.checkKey === key);
const web = from(evaluateWebSourceChecks);
const ci = from(evaluateCiWorkflowChecks);
const backend = from(evaluateBackendServiceChecks);
const service = from(evaluateServiceDepthChecks);
const operational = from(evaluateOperationalDepthChecks);
const NEXT = JSON.stringify({ dependencies: { next: "15.0.0", react: "19.0.0", stripe: "17.0.0" } });

const context = (html: string, headers: Record<string, string> = {}) => ({
  pageResult: { html, status: 200, headers, finalUrl: "https://app.test/", ok: true }, httpsUrl: "https://app.test", hostname: "app.test",
  platform: "WEB_APP", ctx: {}, htmlLower: html.toLowerCase(), catchAll200: false, targetMarkets: [], effectiveMarkets: [], detectedMarkets: [],
}) as unknown as Parameters<typeof runVibeSecurityChecks>[0];
beforeEach(() => { site = {}; resetClientBundleMemo(); });

describe("a secret in the client bundle", () => {
  const LEAK = `const k="sk-proj-aB3dE6gH9jK2mN5pQ8sT1vW4yZ7cF0hL3xR6";`;
  const check = async (html: string) => (await runVibeSecurityChecks(context(html))).find((c) => c.checkKey === "no_service_role_key_exposed");
  it("is found in a build on rented storage, in its chunks, and in a script with no .js", async () => {
    const cdn = "https://d111abc.cloudfront.net/assets/index-AbC12345.js";
    site[cdn] = { body: LEAK };
    expect((await check(`<script type="module" src="${cdn}"></script>`))?.status).toBe("FAIL");
    resetClientBundleMemo();
    site = { [cdn]: { body: `import("./Admin-Zz81kQp0.js")` }, "https://d111abc.cloudfront.net/assets/Admin-Zz81kQp0.js": { body: LEAK } };
    expect((await check(`<script type="module" src="${cdn}"></script>`))?.status).toBe("FAIL");
    resetClientBundleMemo();
    site = { "https://app.test/bundle?v=3": { body: LEAK } };
    expect((await check(`<script src="/bundle?v=3"></script>`))?.status).toBe("FAIL");
  });
  it("cannot say when the scripts are on a host it does not know, and names it", async () => {
    const c = await check(`<script src="https://assets.acme-static.example/app.js"></script>`);
    expect(c?.status).toBe("INCONCLUSIVE");
    expect(c?.detail).toContain("assets.acme-static.example");
  });
  it("cannot say when the main script timed out or was cut", async () => {
    site["https://app.test/polyfill-aa11bb22.js"] = { body: "1" };
    expect((await check(`<script src="/polyfill-aa11bb22.js"></script><script src="/assets/index-AbC12345.js"></script>`))?.status).toBe("INCONCLUSIVE");
    resetClientBundleMemo();
    site["https://app.test/big.js"] = { body: "var a=1;".repeat(376_000) + LEAK };
    const cut = await check(`<script src="/big.js"></script>`);
    expect(cut?.status).toBe("INCONCLUSIVE");
    expect(cut?.detail).toContain("3 MB");
  });
  it("says it stopped at its own limit, rather than that the files failed", async () => {
    for (let i = 0; i < 80; i++) site[`https://app.test/m${i}.js`] = { body: "1" };
    const c = await check(Array.from({ length: 80 }, (_, i) => `<script src="/m${i}.js"></script>`).join(""));
    expect(c?.status).toBe("INCONCLUSIVE");
    expect(c?.detail).toContain("Pulse reads up to 48 per page");
  });
  it("still passes a clean site, one with only vendor tags, and one missing a single chunk of many", async () => {
    site["https://app.test/a.js"] = { body: "var a=1;" };
    expect((await check(`<script src="/a.js"></script><script src="https://www.googletagmanager.com/gtag/js?id=G-1"></script>`))?.status).toBe("PASS");
    resetClientBundleMemo();
    expect((await check(`<script src="https://js.stripe.com/v3/"></script>`))?.status).toBe("PASS");
    resetClientBundleMemo();
    for (let i = 0; i < 19; i++) site[`https://app.test/c${i}.js`] = { body: "1" };
    expect((await check(Array.from({ length: 20 }, (_, i) => `<script src="/c${i}.js"></script>`).join("")))?.status).toBe("PASS");
  });
});

describe("a table anyone can read", () => {
  const row = (o: object) => JSON.stringify([o]);
  it("is private when it holds health or pay records", () => {
    expect(readableTableIsPrivate("medical_records", row({ id: 1, notes: "x" }))).toBe(true);
    expect(readableTableIsPrivate("prescriptions", row({ id: 1, drug: "x" }))).toBe(true);
    expect(readableTableIsPrivate("visits", row({ id: 1, patient_name: "x" }))).toBe(true);
    expect(readableTableIsPrivate("salaries", row({ person: "x", amount: 1 }))).toBe(true);
  });
  it("is not when it is published content", () => {
    expect(readableTableIsPrivate("medical_specialties", row({ id: 1, title: "Cardiology" }))).toBe(false);
    expect(readableTableIsPrivate("conditions", row({ title: "Flu", symptoms: "x", diagnosis: "x" }))).toBe(false);
    expect(readableTableIsPrivate("jobs", row({ title: "Engineer", salary: 1 }))).toBe(false);
    expect(readableTableIsPrivate("salaries", row({ role: "Engineer", median: 1 }))).toBe(false);
    expect(readableTableIsPrivate("posts", row({ id: 1, title: "x" }))).toBe(false);
  });
});

describe("session_cookie_httponly judges each cookie by its own value", () => {
  const check = async (setCookie: string) => (await runSecurityExtended(context("<p>hi</p>", { "set-cookie": setCookie }))).find((c) => c.checkKey === "session_cookie_httponly");
  it("a cleared cookie does not excuse the real one set after it", async () => {
    expect((await check("session=; Path=/; Max-Age=0, session=s3cr3tvalue9f8a7b6c; Path=/; Secure"))?.status).toBe("WARN");
  });
  it("a yes or no is still not a credential, and is not said to be HttpOnly", async () => {
    const c = await check("logged_in_session=1; Path=/");
    expect(c?.status).toBe("PASS");
    expect(c?.detail).not.toMatch(/HttpOnly set/);
    const both = await check("logged_in_session=1; Path=/, session=abc123def456; Path=/; HttpOnly");
    expect(both?.status).toBe("PASS");
    expect(both?.detail).toContain("HttpOnly set on `session`");
  });
});

describe("no_exposed_source_maps", () => {
  const check = async (html: string) => (await runSecurityExtended(context(html))).find((c) => c.checkKey === "no_exposed_source_maps");
  const ref = (path: string) => `<script>//# sourceMappingURL=${path}\n</script>`;
  it("recognises a map whose sources come after 16 KB of code, and opens more than the first reference", async () => {
    site["https://app.test/a.js.map"] = { body: `{"version":3,"file":"a.js","sourcesContent":[${JSON.stringify("const x=1;\n".repeat(3000))}],"sources":["a.ts"],"mappings":"AAAA"}`, type: "application/json" };
    expect((await check(ref("/a.js.map")))?.status).toBe("WARN");
    expect((await check(ref("/gone.js.map") + ref("/a.js.map")))?.status).toBe("WARN");
  });
  it("passes a reference to a file that is private, or that answers with a page", async () => {
    expect((await check(ref("/gone.js.map")))?.status).toBe("PASS");
    site["https://app.test/page.js.map"] = { body: "<!doctype html><p>Not found</p>", type: "text/html" };
    expect((await check(ref("/page.js.map")))?.status).toBe("PASS");
  });
});

describe("a workflow_run job is trusted by its own condition only", () => {
  const PUSH = "github.event.workflow_run.event == 'push'";
  const job = (name: string, extra = "") => `  ${name}:\n${extra}    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n        with:\n          ref: \${{ github.event.workflow_run.head_sha }}\n      - run: npm ci\n        env:\n          T: \${{ secrets.DEPLOY }}\n`;
  const plain = (name: string, extra = "") => `  ${name}:\n${extra}    runs-on: ubuntu-latest\n    steps:\n      - run: echo hi\n`;
  const flow = (jobs: string) => ({ "src/a.ts": "export const a = 1;", ".github/workflows/p.yml": `name: P\non:\n  workflow_run:\n    workflows: ["CI"]\n    types: [completed]\npermissions: write-all\njobs:\n${jobs}` });
  const verdict = (jobs: string) => [ci(flow(jobs), "ci_dangerous_triggers")?.status, web(flow(jobs), "pulse_ci_untrusted_checkout")?.status, web(flow(jobs), "pulse_ci_untrusted_privilege")?.status];
  const caught = ["WARN", "FAIL", "FAIL"];
  it("a guard on another job, in a comment, or with a way round it changes nothing", () => {
    expect(verdict(plain("release", `    if: ${PUSH}\n`) + job("deploy"))).toEqual(caught);
    expect(verdict(`  # only when ${PUSH}\n` + job("deploy"))).toEqual(caught);
    expect(verdict(job("deploy", `    if: ${PUSH} || github.event.workflow_run.event == 'pull_request'\n`))).toEqual(caught);
    expect(verdict(plain("gate", `    if: ${PUSH}\n`) + job("deploy", "    needs: gate\n    if: always()\n"))).toEqual(caught);
  });
  it("a guard on the job, or on the job it waits for, still clears it", () => {
    const clear = ["PASS", "PASS", "PASS"];
    expect(verdict(job("deploy", `    if: ${PUSH}\n`))).toEqual(clear);
    expect(verdict(job("deploy", `    if: \${{ github.event.workflow_run.conclusion == 'success' && (${PUSH} || github.event.workflow_run.event == 'workflow_dispatch') }}\n`))).toEqual(clear);
    expect(verdict(job("deploy", `    if: >-\n      github.event.workflow_run.conclusion == 'success' &&\n      ${PUSH}\n`))).toEqual(clear);
    expect(verdict(plain("gate", `    if: ${PUSH}\n`) + job("deploy", "    needs: [gate]\n"))).toEqual(clear);
  });
  it("an unguarded job that checks nothing out is not accused of it", () => {
    expect(verdict(plain("notify") + job("deploy", `    if: ${PUSH}\n`))).toEqual(["WARN", "PASS", "PASS"]);
    expect(withoutTrustedJobs("on: push\n")).toMatchObject({ allTrusted: false });
  });
});

describe("ci_hardcoded_credentials reads a value that starts with a symbol", () => {
  const status = (value: string) => ci({ ".github/workflows/c.yml": `on: push\njobs:\n  t:\n    container:\n      credentials:\n        password: ${value}\n` }, "ci_hardcoded_credentials")?.status;
  it("fails a password written in", () => {
    for (const v of [`"$ecretPass99"`, `$ecretPass99`, `"!Str0ngPass"`, `'&hunter2Prod'`]) expect(status(v), v).toBe("FAIL");
  });
  it("passes a reference, a placeholder and a test word", () => {
    for (const v of ["${{ secrets.X }}", "$DB_PASSWORD", `"$REGISTRY_PASS2"`, "${PW}", `"$(cat pw)"`, "*anchor", "!reference [x]", `"***"`, `"<your-password>"`, "postgres"]) expect(status(v), v).toBe("PASS");
  });
});

describe("svc_env_example_no_secrets reads the value, not the comment beside it", () => {
  const status = (line: string) => backend({ "package.json": `{"dependencies":{"express":"5"}}`, ".env.example": `${line}\n` }, "svc_env_example_no_secrets")?.status;
  it("fails a real key whatever the comment says", () => {
    expect(status(`STRIPE_SECRET_KEY=${"sk_li" + "ve_51HxQ2kLmN8pRtVwZ"} # replace in staging`)).toBe("FAIL");
    expect(status("JWT_SECRET=9fK2mQ7xR4tW8vB1nZ6c # generate with openssl")).toBe("FAIL");
    expect(status(`JWT_SECRET="9fK2mQ7xR4tW8vB1nZ6c" # change me`)).toBe("FAIL");
  });
  it("passes placeholders, in the value or beside a made-up word", () => {
    for (const l of ["API_KEY=sk-your-key-here", "JWT_SECRET=supersecretjwtkey # change this in production", `JWT_SECRET="a-long-secret replace me"`, "NEXTAUTH_SECRET=\nGITHUB_CLIENT_ID=", "TOKEN=$OTHER_TOKEN_VALUE"]) expect(status(l), l).toBe("PASS");
  });
});

describe("auth_depth_csrf_state_change", () => {
  const KEY = "auth_depth_csrf_state_change";
  it("switching protection off is not having it", () => {
    for (const [path, text] of [
      ["app.py", `app.config["WTF_CSRF_ENABLED"] = False\nlogin_user(user)`],
      ["views.py", `from django.views.decorators.csrf import csrf_exempt\n@csrf_exempt\ndef pay(r):\n    resp.set_cookie("sessionid", t)`],
      ["settings.py", `SESSION_COOKIE_SAMESITE = "None"\nMIDDLEWARE = ["django.contrib.sessions.middleware.SessionMiddleware"]`],
      ["server.ts", `app.use(session({})); const opts = { csrf: false };`],
    ]) expect(operational({ [path]: text }, KEY)?.status, text).toBe("WARN");
  });
  it("real protection still passes, beside an exempt webhook too", () => {
    for (const [path, text] of [
      ["settings.py", `MIDDLEWARE = ["django.contrib.sessions.middleware.SessionMiddleware", "django.middleware.csrf.CsrfViewMiddleware"]\n# views use csrf_exempt`],
      ["app.py", `CSRFProtect(app)\nlogin_user(user)`],
      ["app.py", `app.config["SESSION_COOKIE_SAMESITE"] = "Lax"\nlogin_user(user)`],
      ["server.ts", `app.use(session({})); app.post("/x", csrfProtection, go);`],
    ]) expect(operational({ [path]: text }, KEY)?.status, text).toBe("PASS");
  });
  it("server actions vouch for themselves, not for a route handler", () => {
    const action = { "app/actions.ts": `"use server";\nexport async function save() { (await cookies()).set("session", t); }` };
    const route = (sameSite = "") => `export async function POST() { (await cookies()).set("session", t${sameSite}); }`;
    expect(operational(action, KEY)?.status).toBe("PASS");
    expect(operational({ ...action, "app/api/webhooks/stripe/route.ts": "export async function POST() {}" }, KEY)?.status).toBe("PASS");
    expect(operational({ ...action, "app/api/pay/route.ts": route() }, KEY)?.status).toBe("INCONCLUSIVE");
    expect(operational({ ...action, "app/api/pay/route.ts": route(`, { sameSite: "none" }`) }, KEY)?.status).toBe("WARN");
  });
});

describe("CI steps that cannot fail block nothing", () => {
  const flow = (steps: string) => ({ "package.json": "{}", "src/App.tsx": "export const App = () => null;", ".github/workflows/ci.yml": `on: pull_request\njobs:\n  t:\n    runs-on: x\n    steps:\n${steps}` });
  const blocking = (steps: string) => web(flow(steps), "pulse_static_analysis_blocking")?.status;
  it("warns when the exit code is thrown away", () => {
    for (const s of ["bandit -r . --exit-zero", "gosec -no-fail ./...", "brakeman --no-exit-on-warn", "bandit -r . \\\n          --exit-zero", "semgrep ci\n        continue-on-error: true"]) expect(blocking(`      - run: ${s}\n`), s).toBe("WARN");
    expect(blocking("      - name: SAST\n        continue-on-error: true\n        run: semgrep ci\n      - run: npm test\n")).toBe("WARN");
  });
  it("passes one that fails the job, beside a step that may not", () => {
    for (const s of ["bandit -r .", "gosec ./...", "brakeman", "semgrep ci"]) expect(blocking(`      - run: ${s}\n`), s).toBe("PASS");
    expect(blocking("      - run: npm run lint\n        continue-on-error: true\n      - run: semgrep ci\n")).toBe("PASS");
    expect(blocking("      - run: semgrep ci\n      - run: npm run lint\n        continue-on-error: true\n")).toBe("PASS");
  });
  it("Puppeteer for drawing diagrams is not a browser test", () => {
    const journeys = (steps: string) => web(flow(steps), "pulse_browser_journeys")?.status;
    expect(journeys("      - run: npm install -g puppeteer @mermaid-js/mermaid-cli\n      - run: mmdc -i a.mmd -o a.svg\n")).toBe("INCONCLUSIVE");
    expect(journeys("      - run: npm install puppeteer\n      - run: node tests/checkout.js\n")).toBe("PASS");
  });
});

describe("web source", () => {
  it("pulse_ssrf sees a Next.js route handler's own query and headers", () => {
    const status = (call: string) => web({ "package.json": NEXT, "app/api/p/route.ts": `export const GET = (request) => ${call};` }, "pulse_ssrf")?.status;
    for (const c of [`fetch(request.nextUrl.searchParams.get("url"))`, `fetch(req.nextUrl.searchParams.get("u")!)`, `fetch(request.headers.get("x-target"))`]) expect(status(c), c).toBe("FAIL");
    for (const c of ["fetch(request.clone())", "fetch(request.url)", "fetch(request.nextUrl)", "fetch(request, { headers: request.headers })"]) expect(status(c), c).toBeUndefined();
  });
  it("web_dynamic_code_execution fails a Next.js component that evaluates its address, and says nothing untrue of a playground", () => {
    const at = (body: string, pkg = NEXT) => web({ "package.json": pkg, "app/calc.tsx": `"use client";\n${body}` }, "web_dynamic_code_execution");
    expect(at("export default function C({ searchParams }) { return eval(searchParams.q); }")?.status).toBe("FAIL");
    const play = at("export const run = (code: string) => new Function(code)();");
    expect(play?.status).toBe("WARN");
    expect(play?.detail).not.toContain("does not run on your server");
    expect(play?.detail).toContain("renders these components on the server");
    expect(at("export const run = (code: string) => new Function(code)();", "{}")?.detail).not.toContain("Next.js");
  });
  it("web_shell_injection is not fooled by the next triple-quoted string", () => {
    const py = (body: string) => web({ "requirements.txt": "flask", "app.py": `import os\ndef a(u):\n    ${body}\n    log("""done""")\n` }, "web_shell_injection")?.status;
    expect(py(`os.system("""convert {} out.png""".format(u))`)).toBe("FAIL");
    expect(py(`os.system("""convert a.png out.png""")`)).toBeUndefined();
    expect(py(`os.system('''convert a.png out.png''')`)).toBeUndefined();
  });
});

describe("pay_x_no_card_data", () => {
  const status = (files: Files) => service({ "package.json": NEXT, ...files }, "pay_x_no_card_data")?.status;
  it("fails a server that reads or stores the card", () => {
    expect(status({ "app/pay/route.ts": "const body = await req.json(); save({ cardNumber: body.cardNumber });" })).toBe("FAIL");
    expect(status({ "app/pay/route.ts": "const data = await req.json(); save(data.cvv);" })).toBe("FAIL");
    expect(status({ "src/a.ts": "import Stripe from 'stripe';", "prisma/schema.prisma": "model Payment {\n  id String @id\n  cardNumber String\n}" })).toBe("FAIL");
  });
  it("passes hosted fields, a loyalty card and the last four digits", () => {
    expect(status({ "src/a.ts": `const cardNumber = elements.create("cardNumber"); const cardCvc = elements.create("cardCvc");` })).toBe("PASS");
    expect(status({ "src/a.ts": "show(data.cardNumber);" })).toBe("PASS");
    expect(status({ "src/a.ts": "import Stripe from 'stripe';", "prisma/schema.prisma": "model Payment {\n  id String @id\n  cardLast4 String\n}" })).toBe("PASS");
  });
});

describe("infra_depth_database_tls", () => {
  const KEY = "infra_depth_database_tls";
  const judged = (text: string) => applyAbsencePolicy(evaluateOperationalDepthChecks(snap({ "src/db.ts": text })).find((c) => c.checkKey === KEY)!);
  it("certificate checks switched off are reported, not filed as nothing found", () => {
    const c = judged("new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });");
    expect(c.status).toBe("FAIL");
    expect(c.detail).not.toMatch(/found no sign/);
  });
  it("saying nothing about TLS is still not a finding", () => {
    expect(judged("new Pool({ connectionString: process.env.DATABASE_URL });").status).toBe("INCONCLUSIVE");
  });
});

describe("operational rules on machine-written JavaScript", () => {
  const minified = "for(var e=0;e<t.length;e++){n(t[e])}while(r){r=r.next}function a(b){return b+1}".repeat(4900);
  it("a committed bundle is neither slow nor evidence", () => {
    const started = Date.now();
    const files = { "src/server.ts": "app.use(session({}));", "public/app.js": `${minified};csrfToken()` };
    expect(operational(files, "auth_depth_csrf_state_change")?.status).toBe("WARN");
    // It took over 4 seconds for one such file. Generous, for a busy machine.
    expect(Date.now() - started).toBeLessThan(2_500);
  });
  it("the agent-loop rule stays quick on long lines it does read, and still finds a loop", () => {
    const started = Date.now();
    operational({ "src/data.ts": minified }, "ai_safety_tool_iteration_cap");
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(operational({ "src/agent.ts": "while (true) {\n  const r = await model();\n  await run(r.toolCall);\n}" }, "ai_safety_tool_iteration_cap")?.status).toBe("WARN");
  });
});

describe("judgeNext and the middleware bypass", () => {
  const at = (version: string) => judgeNext({ version, appRouter: false, server: true, managedHost: false } as Parameters<typeof judgeNext>[0]);
  it("covers 11.1.4, where NVD starts the range", () => {
    expect(at("11.1.4").status).toBe("WARN");
    expect(at("11.1.3").detail).not.toContain("CVE-2025-29927");
    expect(at("12.3.5").detail).not.toContain("CVE-2025-29927");
  });
});

describe("unpinnedSubresources", () => {
  const at = (src: string) => unpinnedSubresources(`<script src="${src}"></script>`, "https://www.acme.com/");
  it("picks out polyfill.io, a floating version and a host nobody knows", () => {
    expect(at("https://cdn.polyfill.io/v3/polyfill.min.js").polyfillIo).toHaveLength(1);
    expect(at("https://cdn.jsdelivr.net/npm/lodash@latest/lodash.min.js").floating).toHaveLength(1);
    expect(at("https://lib.somebody.example/lib.js").unknownHosts).toEqual(["lib.somebody.example"]);
  });
  it("leaves the site's own host, vendors, exact versions and hashed files alone", () => {
    const none = { polyfillIo: [], floating: [], unknownHosts: [] };
    for (const src of ["/a.js", "https://cdn.acme.com/app.js", "https://js.stripe.com/v3/", "https://www.googletagmanager.com/gtm.js", "https://unpkg.com/htmx.org@2.0.1", "https://cdnjs.cloudflare.com/polyfill/v3/polyfill.min.js"]) expect(at(src), src).toEqual(none);
    expect(unpinnedSubresources(`<script src="https://lib.somebody.example/lib.js" integrity="sha384-abc"></script>`, "https://www.acme.com/")).toEqual(none);
  });
});

describe("Foundry's own workflows, which no pull request can start", () => {
  const files = new Map(readdirSync(".github/workflows").map((f) => [`.github/workflows/${f}`, readFileSync(`.github/workflows/${f}`, "utf8")]));
  it.each(["deploy.yml", "indexnow.yml"])("trusts %s", (name) => {
    expect(workflowRunIsTrusted(files.get(`.github/workflows/${name}`)!, files)).toBe(true);
  });
  it("still doubts one that a pull request can start by either side of an or", () => {
    const text = "on:\n  workflow_run:\n    workflows: [CI]\njobs:\n  a:\n    if: github.event_name == 'workflow_dispatch' || github.event.workflow_run.conclusion == 'success'\n    steps:\n      - run: x\n";
    expect(withoutTrustedJobs(text).allTrusted).toBe(false);
  });
});
