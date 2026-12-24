import { describe, expect, it } from "vitest";
import { handoverMarkdown } from "@/lib/pulse-map/handover";
import { routeProtectionCheck, routeProtectionUnavailable } from "@/server/pulse-checks/route-protection";
import { productMapFromFiles } from "@/server/pulse-map/from-checkout";
import type { RouteGuards } from "@/server/pulse-map/route-guards";

function read(files: Record<string, string>) {
  const heard: RouteGuards[] = [];
  const map = productMapFromFiles({ owner: "acme", repo: "app" }, Object.keys(files), { files: new Map(Object.entries(files)), of: Object.keys(files).length, partRead: false }, (g) => { heard.push(g); });
  const guards = heard[0];
  return { map, guards, kinds: Object.fromEntries(guards.handlers.map((h) => [`${h.method ?? "ANY"} ${h.route.path}`, h.guard.kind])) };
}
const NEXT = { "package.json": '{"dependencies":{"next":"15"}}', "tsconfig.json": '{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}' };
const WRITE = "await prisma.thing.create({ data });";
const route = (body: string, head = "") => `${head}\nexport async function POST(req: Request) { ${body} }`;

describe("what stands in front of a Next.js route", () => {
  it("follows the project's own helper through an import or two", () => {
    const { kinds } = read({ ...NEXT,
      "src/lib/session.ts": 'import { getServerSession } from "next-auth";\nexport async function whoIs() { const s = await getServerSession(); if (!s) throw new Error("401"); return s; }',
      "src/lib/gate.ts": 'import { whoIs } from "./session";\nexport const gate = async () => whoIs();',
      "src/app/api/orders/route.ts": route(`await gate(); ${WRITE}`, 'import { gate } from "@/lib/gate";'),
      "src/app/api/open/route.ts": route(WRITE),
    });
    expect(kinds).toEqual({ "POST /api/orders": "signin", "POST /api/open": "none" });
  });

  it("tells a webhook, a scheduled job and an address meant for anyone from a missing check", () => {
    const { kinds, guards } = read({ ...NEXT,
      "src/app/api/webhooks/stripe/route.ts": route(`const e = stripe.webhooks.constructEvent(body, sig, secret); ${WRITE}`),
      "src/app/api/cron/tidy/route.ts": route(`if (req.headers.get("authorization") !== \`Bearer \${process.env.CRON_SECRET}\`) return no(); ${WRITE}`),
      "src/app/api/auth/login/route.ts": route(WRITE),
      "src/app/api/invites/[token]/route.ts": route(WRITE),
    });
    expect(kinds).toEqual({ "POST /api/webhooks/stripe": "signature", "POST /api/cron/tidy": "job", "POST /api/auth/login": "public", "POST /api/invites/:token": "key" });
    expect(guards.handlers.every((h) => h.exempt)).toBe(true);
  });

  it("credits middleware only for the addresses it covers", () => {
    const { kinds } = read({ ...NEXT,
      "src/middleware.ts": 'import { getToken } from "next-auth/jwt";\nexport async function middleware(req) { const t = await getToken({ req }); if (!t) return new Response("no", { status: 401 }); }\nexport const config = { matcher: ["/api/admin/:path*"] };',
      "src/app/api/admin/users/route.ts": route(WRITE),
      "src/app/api/things/route.ts": route(WRITE),
    });
    expect(kinds).toEqual({ "POST /api/admin/users": "middleware", "POST /api/things": "none" });
  });

  it("does not take a comment or a string for a check", () => {
    const { kinds } = read({ ...NEXT, "src/app/api/a/route.ts": `// requireUser()\nexport async function POST() { const m = "requireUser()"; ${WRITE} }` });
    expect(kinds["POST /api/a"]).toBe("none");
  });

  it("says it could not tell when the helper's file is missing", () => {
    const { kinds } = read({ ...NEXT, "src/app/api/a/route.ts": route(`await begin(); ${WRITE}`, 'import { begin } from "@/lib/gone";') });
    expect(kinds["POST /api/a"]).toBe("unclear");
  });

  it("reads server actions", () => {
    const { map } = read({ ...NEXT, "src/app/actions.ts": `"use server";\nexport async function keepThing() { const { userId } = await auth(); if (!userId) return; ${WRITE} }\nexport async function removeThing(id) { ${WRITE.replace("create", "delete")} }`, "src/app/api/a/route.ts": route(WRITE) });
    const actions = map.api.find((a) => a.name === "server actions")!.routes;
    expect(actions.map((r) => [r.path, r.guard?.kind])).toEqual([["removeThing()", "none"], ["keepThing()", "signin"]]);
    expect(map.openWrites!.map((r) => r.path).sort()).toEqual(["/api/a", "removeThing()"]);
  });
});

it("reads Express middleware on a route", () => {
  const { kinds } = read({ "package.json": '{"dependencies":{"express":"4"}}',
    "src/auth.js": 'const requireAuth = (req, res, next) => { if (!req.session.userId) return res.status(401).end(); next(); };\nmodule.exports = { requireAuth };',
    "src/app.js": 'const express = require("express");\nconst { requireAuth } = require("./auth");\nconst app = express();\napp.post("/open", (req, res) => { db.save(req.body); });\napp.post("/orders", requireAuth, (req, res) => { db.save(req.body); });\napp.listen(3000);',
  });
  expect(kinds).toEqual({ "POST /open": "none", "POST /orders": "signin" });
});

describe("the outlier check", () => {
  const app = (safe: number, open: number, extra: Record<string, string> = {}) => read({ ...NEXT, "src/lib/auth.ts": "export async function requireUser() { return getServerSession(); }",
    ...Object.fromEntries(Array.from({ length: safe }, (_, i) => [`src/app/api/s${i}/route.ts`, route(`await requireUser(); ${WRITE}`, 'import { requireUser } from "@/lib/auth";')])),
    ...Object.fromEntries(Array.from({ length: open }, (_, i) => [`src/app/api/o${i}/route.ts`, route(WRITE)])), ...extra }).guards;

  it("names the few that differ, with the count and the usual helper", () => {
    const r = routeProtectionCheck(app(38, 3), true)!;
    expect(r.status).toBe("WARN");
    expect(r.detail).toContain("38 of the 41 routes that change data ask who is calling, with `requireUser`. These 3 do not: `POST /api/o0`");
    expect(r.evidence).toContain("src/app/api/o0/route.ts");
  });
  it("passes when none differs, and ignores public addresses and webhooks", () => {
    expect(routeProtectionCheck(app(20, 0, { "src/app/api/auth/signup/route.ts": route(WRITE), "src/app/api/webhooks/x/route.ts": route(WRITE) }), true)!.status).toBe("PASS");
  });
  it("makes no claim without a clear habit, from part of the code, or with nothing that writes", () => {
    expect(routeProtectionCheck(app(5, 5), true)!.status).toBe("INCONCLUSIVE");
    expect(routeProtectionCheck(app(20, 2), false)!.status).toBe("INCONCLUSIVE");
    expect(routeProtectionUnavailable("the repository could not be downloaded.").status).toBe("INCONCLUSIVE");
    expect(routeProtectionCheck(app(0, 0), true)).toBeNull();
  });
  it("does not pass while actions nobody can compare are open", () => {
    expect(routeProtectionCheck(app(20, 0, { "src/app/actions.ts": `"use server";\nexport async function removeThing(id) { ${WRITE} }` }), true)!.status).toBe("INCONCLUSIVE");
  });
});

describe("in the handover", () => {
  it("lists the open writes first and says how each route is protected", () => {
    const { map } = read({ ...NEXT, "src/app/api/open/route.ts": route(WRITE), "src/app/api/mine/route.ts": route(`const s = await getServerSession(); if (!s) return; ${WRITE}`) });
    const md = handoverMarkdown({ projectName: "Acme", url: null, repo: "acme/app", score: null, scannedAt: null, issues: [], map, health: null, origin: "https://a.example", scanId: "s1" });
    expect(md).toContain("### Check these first");
    expect(md).toContain("Asks who is signed in");
    expect(md.indexOf("/api/open")).toBeLessThan(md.indexOf("/api/mine"));
  });
  it("says nothing of protection when the code was only part read", () => {
    const files = new Map([["package.json", NEXT["package.json"]], ["src/app/api/a/route.ts", route(WRITE)]]);
    const map = productMapFromFiles({ owner: "a", repo: "b" }, [...files.keys()], { files, of: 9000, partRead: true });
    expect(map.openWrites).toBeUndefined();
    expect(map.api.flatMap((a) => a.routes)[0].guard).toBeUndefined();
  });
});

it("stays quick on hostile code", () => {
  const start = Date.now();
  read({ ...NEXT, "src/app/api/a/route.ts": route("(".repeat(40_000)), "src/app/api/b/route.ts": route("a(b,".repeat(40_000)), "src/middleware.ts": `if (${"pathname.startsWith('/a') && ".repeat(8_000)}` });
  expect(Date.now() - start).toBeLessThan(6000);
});
