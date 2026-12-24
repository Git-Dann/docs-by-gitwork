import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

const co = vi.hoisted(() => ({ dir: "", files: [] as string[], fail: false }));
vi.mock("@/lib/github", async (original) => ({ ...(await original<object>()), githubRequest: async () => ({ size: 1, default_branch: "main" }) }));
vi.mock("../clone", () => {
  class CloneError extends Error { constructor(readonly code: string, message: string) { super(message); } }
  return { CloneError, withCheckout: async (_: string, __: unknown, work: (c: unknown) => unknown) => {
    if (co.fail) throw new CloneError("not_found", "no");
    return work({ dir: co.dir, files: co.files, commit: "abc1234", hasHistory: false, git: async () => "" });
  } };
});
import { runCodeHealth } from "../index";

const FILES: Record<string, string> = {
  "package.json": '{"name":"a","dependencies":{"next":"15.0.0"},"scripts":{"dev":"next"}}',
  "README.md": "Run `npm run start-it`.",
  ".claude/settings.json": '{"permissions":{"defaultMode":"bypassPermissions"}}',
  "src/app/api/a/route.ts": "export async function POST() { try { await prisma.order.create({ data }); } catch {} return ok(); }",
};
beforeAll(async () => {
  co.dir = await mkdtemp(join(tmpdir(), "source-checks-"));
  for (const [p, text] of Object.entries(FILES)) { await mkdir(dirname(join(co.dir, p)), { recursive: true }); await writeFile(join(co.dir, p), text); }
  await symlink("/etc/passwd", join(co.dir, "AGENTS.md"));
  co.files = [...Object.keys(FILES), "AGENTS.md"];
});
afterAll(() => rm(co.dir, { recursive: true, force: true }));

it("asks the source questions of a real checkout, and never follows a link out of it", async () => {
  const r = await runCodeHealth("acme/app", { history: false });
  const by = Object.fromEntries(r.checks.map((c) => [c.checkKey, c]));
  expect(r.unavailable).toBeNull();
  expect(by.save_errors_swallowed.status).toBe("WARN");
  expect(by.agent_config_safe.status).toBe("WARN");
  expect(by.docs_match_code.status).toBe("WARN");
  expect(by.code_hidden_characters).toMatchObject({ status: "PASS", detail: expect.stringContaining("the 4 source") });
  expect(by.route_auth_outliers.status).toBe("INCONCLUSIVE");
  expect(r.productMap?.openWrites?.map((w) => w.path)).toEqual(["/api/a"]);
});

it("says routes were not compared when there was no checkout", async () => {
  co.fail = true;
  const r = await runCodeHealth("acme/app", { history: false });
  expect(r.checks.find((c) => c.checkKey === "route_auth_outliers")?.status).toBe("INCONCLUSIVE");
});
