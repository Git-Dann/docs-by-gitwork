import { describe, expect, it } from "vitest";
import { buildProductMap, cronInWords, firstParagraph, type MapSource } from "../build";
import { findRoutes } from "../routes";
import { handoverMarkdown } from "../handover";

const src = (files: Record<string, string>, more: string[] = []): MapSource =>
  ({ owner: "acme", repo: "app", paths: [...Object.keys(files), ...more], files: new Map(Object.entries(files)), truncated: false });
const pkg = (o: object) => JSON.stringify(o);
const all = (m: ReturnType<typeof findRoutes>) => ({ pages: m.pages.map((r) => r.path), api: m.api.map((r) => `${r.methods?.join("+") ?? "?"} ${r.path}`) });
const routes = (files: Record<string, string>) => all(findRoutes(Object.keys(files), new Map(Object.entries(files))));

describe("routes", () => {
  it("reads the Next.js app router, without groups, slots or private folders", () => {
    expect(routes({
      "package.json": pkg({ dependencies: { next: "15" } }),
      "src/app/page.tsx": "", "src/app/(app)/app/pulse/[scanId]/page.tsx": "", "src/app/docs/[[...slug]]/page.mdx": "",
      "src/app/_parts/page.tsx": "", "src/app/homepage.tsx": "", "src/app/api/users/[id]/route.ts": "export async function GET() {}\nexport const DELETE = 1",
      "src/app/page.test.tsx": "",
    })).toEqual({ pages: ["/", "/app/pulse/:scanId", "/docs/*"], api: ["GET+DELETE /api/users/:id"] });
  });
  it("does not take a pages folder for routes when nothing routes by it", () => {
    expect(routes({ "package.json": pkg({ dependencies: { react: "19", "react-router-dom": "7" } }), "src/pages/Home.tsx": "", "src/App.tsx": 'import { Route } from "react-router-dom"; <Route path="/pricing" element={<P />} />; const nav = [{ path: "/not-a-route", label: "x" }]' }))
      .toEqual({ pages: ["/pricing"], api: [] });
  });
  it("reads SvelteKit, Remix and Nuxt files", () => {
    expect(routes({ "src/routes/(site)/blog/[slug]/+page.svelte": "", "src/routes/api/ping/+server.ts": "export const GET = () => {}" })).toEqual({ pages: ["/blog/:slug"], api: ["GET /api/ping"] });
    expect(routes({ "package.json": pkg({ dependencies: { "@remix-run/react": "2" } }), "app/routes/_auth.sign-in.tsx": "export default function X(){}", "app/routes/teams+/$id.tsx": "export default 1", "app/routes/hook.ts": "export const action = 1" })).toEqual({ pages: ["/sign-in", "/teams/:id"], api: ["? /hook"] });
    expect(routes({ "nuxt.config.ts": "", "pages/index.vue": "", "server/api/users/[id].get.ts": "" })).toEqual({ pages: ["/"], api: ["GET /api/users/:id"] });
  });
  it("reads servers that declare routes in code, and joins the methods", () => {
    expect(routes({ "package.json": pkg({ dependencies: { express: "4" } }), "server.js": 'app.get("/users", a); app.post("/users", b); map.get("/no-verb-object")' })).toEqual({ pages: [], api: ["GET+POST /users"] });
    expect(routes({ "main.py": 'from fastapi import FastAPI\n@app.get("/items/{id}")\n@app.route("/old", methods=["GET", "POST"])' }).api).toEqual(["GET /items/{id}", "GET+POST /old"]);
  });
});

describe("the map", () => {
  it("lists models with what they link to, most linked first", () => {
    const m = buildProductMap(src({ "prisma/schema.prisma": "model Post {\n  id String @id\n  title String\n  author User @relation(fields: [authorId], references: [id])\n  authorId String\n}\n\nmodel User {\n  id String @id\n  posts Post[]\n}\n\nmodel Tag {\n  id String @id\n  user User\n}\n" }));
    expect(m.models.map((x) => [x.name, x.fields, x.links])).toEqual([["User", 1, ["Post"]], ["Post", 3, ["User"]], ["Tag", 1, ["User"]]]);
  });
  it("replays SQL, so a dropped table is not listed", () => {
    const m = buildProductMap({ ...src({}), sql: { files: new Map([["supabase/migrations/1.sql", "create table public.a (\n id uuid primary key,\n b_id uuid references public.b(id),\n constraint x check (id is not null)\n);\ncreate table old (\n id int\n);"], ["supabase/migrations/2.sql", "drop table if exists old;"]]) } });
    expect(m.models).toEqual([{ name: "a", fields: 2, links: ["b"], file: "supabase/migrations/1.sql", personal: [] }]);
  });
  it("names settings, says which are undocumented, and never keeps a value", () => {
    const m = buildProductMap(src({ "package.json": pkg({}), ".env.example": "STRIPE_KEY=sk_live_realvalue\n# OLD_THING=x", ".env": "DB_URL=postgres://u:hunter2@h", "src/a.ts": "process.env.STRIPE_KEY; process.env.DB_URL; process.env.NODE_ENV; import.meta.env.VITE_URL" }));
    expect(m.settings.map((s) => [s.name, s.documented, s.inBrowser])).toEqual([["DB_URL", false, false], ["OLD_THING", true, false], ["STRIPE_KEY", true, false], ["VITE_URL", false, true]]);
    expect(JSON.stringify(m)).not.toMatch(/realvalue|hunter2/);
    expect(m.gaps.map((g) => g.title)).toContain("2 settings are not in the example file");
  });
  it("says how to run it, in order, with the project's own package manager", () => {
    const m = buildProductMap(src({ "package.json": pkg({ engines: { node: ">=22" }, scripts: { dev: "x", "db:migrate": "x", test: "x" } }), "compose.yml": "services:\n  db:\n    image: postgres:16\n", ".env.example": "A_B=1" }, ["pnpm-lock.yaml"]));
    expect(m.run.needs).toEqual(["Node.js >=22", "pnpm", "Docker"]);
    expect(m.run.steps.map((s) => s.command)).toEqual(["pnpm install", "cp .env.example .env", "docker compose -f compose.yml up -d", "pnpm db:migrate", "pnpm dev"]);
  });
  it("only reports a gap that is one", () => {
    const good = src({ "README.md": "# App\n\nKeeps track of the orders a shop has open.\n\n## Run\n```\nnpm run dev\n```", "package.json": pkg({ engines: { node: "22" }, scripts: { dev: "x", test: "x" } }), "a.ts": "" });
    expect(buildProductMap(good).gaps).toEqual([]);
    expect(buildProductMap(src({ "package.json": pkg({}) })).gaps.map((g) => g.title)).toEqual(["There is no README", "It does not say which Node.js version it needs", "There is no command to run tests"]);
  });
  it("reads the introduction, not the instructions", () => {
    expect(firstParagraph("# X\n\n[![b](c)](d)\n\nA **small** tool for [teams](u) that ship.\n")).toBe("A small tool for teams that ship.");
    expect(firstParagraph("# X\n\n## Setup\n\nWhen deploying this, follow these steps in order.")).toBeNull();
  });
  it("puts common schedules in words and leaves the rest alone", () => {
    expect(["*/5 * * * *", "0 3 * * *", "7 9 * * 1-5", "17 4 * * 1", "0 0 1 * *"].map(cronInWords)).toEqual(["Every 5 minutes", "Every day at 03:00", "Weekdays at 09:07", "Mondays at 04:17", "0 0 1 * *"]);
  });
  it("says when only a sample of the code was read", () => {
    const files = { "package.json": pkg({ dependencies: { next: "15" } }), "app/page.tsx": "" };
    expect(buildProductMap(src(files)).read.truncated).toBe(false);
    expect(buildProductMap(src(files, Array.from({ length: 20 }, (_, i) => `lib/${i}.ts`))).read.truncated).toBe(true);
  });
  it("stays quick on text written to be slow", () => {
    const long = "{ path: \"/a\", b: c, ".repeat(20_000);
    const t = performance.now();
    buildProductMap(src({
      "package.json": pkg({ dependencies: { "react-router": "7", express: "4" } }), "a.tsx": `react-router <Route ${long}`, "b.ts": `export {${"GET ".repeat(50_000)}`,
      "models.py": `class A(models.Model):\n${"    \n\t \n".repeat(30_000)}`, "c.py": `flask @app.route("/x", ${"methods=".repeat(30_000)}`,
      "s.sql": `create table x (${"( , \n".repeat(30_000)}`, "README.md": `${"<a ".repeat(30_000)}`, "schema.prisma": `model A {${"\n x".repeat(30_000)}`, "d.ts": `const t = pgTable("x", ${"{ a: b, ".repeat(20_000)}`,
    }));
    expect(performance.now() - t).toBeLessThan(3_000);
  });
});

describe("the handover document", () => {
  const map = buildProductMap(src({ "package.json": pkg({ scripts: { dev: "x" } }), "README.md": "# A\n\nDoes <script>one</script> thing | for [people](x) who ask." }));
  const base = { projectName: "Acme", url: "https://acme.test", repo: "acme/app", score: 80, scannedAt: "2026-12-23T00:00:00Z", issues: [], health: null, origin: "https://foundry.test", scanId: "s1" };
  it("still says what it can with no code", () => {
    const text = handoverMarkdown({ ...base, map: null });
    expect(text).toContain("Nothing open.");
    expect(text).not.toContain("## Run it");
  });
  it("cannot be broken out of by a repository's own words", () => {
    const text = handoverMarkdown({ ...base, map: { ...map, about: "x\n# Fake heading <img src=x>", jobs: [{ name: "a`b\n## no", when: "Every day", file: "f`g" }] } });
    expect(text).not.toMatch(/^# Fake|^## no|(?<!\\)<img|a`b/m);
  });
});
