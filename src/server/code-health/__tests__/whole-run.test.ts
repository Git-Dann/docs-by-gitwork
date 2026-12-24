import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

const at = vi.hoisted(() => ({ dir: "", files: [] as string[] }));
vi.mock("../clone", async (orig) => ({
  ...(await orig<object>()),
  withCheckout: (_slug: string, _opts: unknown, fn: (c: unknown) => unknown) => fn({ dir: at.dir, files: at.files, git: async () => "", hasHistory: false, commit: "abc" }),
}));
vi.mock("@/lib/github", async (orig) => ({ ...(await orig<object>()), githubRequest: vi.fn(async () => null) }));

const KEY = ["sk", "live", "4eC39HqLyjWDarjtT1zdp7dc9Zq"].join("_");
beforeAll(() => {
  at.dir = mkdtempSync(join(tmpdir(), "run-"));
  const files: Record<string, string> = {
    "package.json": JSON.stringify({ name: "app", engines: { node: "18" }, dependencies: { a: "1.0.0" } }),
    "package-lock.json": JSON.stringify({ lockfileVersion: 3, packages: { "": { dependencies: { a: "1.0.0" } }, "node_modules/a": { version: "1.0.0", resolved: "https://registry.npmjs.org/a/-/a-1.0.0.tgz" } } }),
    "src/index.ts": 'import a from "a";\nimport made from "made-up-name";\nexport const x = a(made);\n',
    "src/pay/keys.ts": `export const k = "${KEY}";\n`,
  };
  for (const [p, t] of Object.entries(files)) { mkdirSync(dirname(join(at.dir, p)), { recursive: true }); writeFileSync(join(at.dir, p), t); }
  at.files = Object.keys(files);
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("/querybatch")) return Response.json({ results: [{}] });
    if (url.includes("deps.dev")) return Response.json({ licenses: ["MIT"], isDeprecated: true, deprecatedReason: "Use b instead" });
    if (url.includes("endoflife.date")) return Response.json([{ cycle: "18", eol: "2025-04-30" }]);
    return new Response(null, { status: 404 });
  }));
});
afterAll(() => { rmSync(at.dir, { recursive: true, force: true }); vi.unstubAllGlobals(); });

it("one checkout answers the credential, library and support-date questions, and says which it settled", async () => {
  const { runCodeHealth } = await import("..");
  const r = await runCodeHealth("acme/app");
  const status = Object.fromEntries(r.checks.map((c) => [c.checkKey, c.status]));
  expect(status).toMatchObject({
    repo_secret_keys: "FAIL", dependency_osv_vulnerabilities: "PASS", dependency_deprecated_packages: "WARN",
    runtime_end_of_life: "FAIL", dependency_undeclared_imports: "FAIL", dependency_registry_sources: "PASS",
  });
  expect(r.answered).toContain("repo_secret_keys");
  expect(r.exposedSecrets).toEqual([{ file: "src/pay/keys.ts", type: "Stripe live secret key" }]);
  expect(JSON.stringify(r)).not.toContain(KEY.slice(8));
});
