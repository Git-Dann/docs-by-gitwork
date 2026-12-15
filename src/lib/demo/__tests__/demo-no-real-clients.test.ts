/**
 * §354: the white-labelled demo is shown to prospects, so it must not carry Gitwork's real
 * clients or people. It showed "Big Wedge app API is down", end-user complaints "From Big Wedge
 * Golf", "Care analytics — Fellas Loaded", a client called Freeway and Dan's own address.
 *
 * Gitwork OS (`os/`) is left out on purpose: it is Gitwork's own sales site, and its case studies
 * name clients deliberately. Code comments are left out too; they never render.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

const ROOTS = ["src/lib/demo", "src/components/demo", "src/app/demo"];
const BANNED = /Big Wedge|Wedge Golf|Fellas Loaded|\bFreeway\b|dan@gitwork/i;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === "os" || name === "__tests__" ? [] : files(p);
    return /\.(ts|tsx)$/.test(name) ? [p] : [];
  });
}

describe("the demo names no real client", () => {
  it("has no real client or person in anything that renders", () => {
    const hits: string[] = [];
    for (const f of ROOTS.flatMap((r) => files(join(process.cwd(), r)))) {
      readFileSync(f, "utf8").split("\n").forEach((line, i) => {
        const code = line.trim();
        if (code.startsWith("//") || code.startsWith("*") || code.startsWith("/*")) return;
        if (BANNED.test(line)) hits.push(`${f.replace(process.cwd() + "/", "")}:${i + 1}: ${code.slice(0, 100)}`);
      });
    }
    expect(hits).toEqual([]);
  });
});

/**
 * §367: the seeds that write into Demo Co (and, before §366, wrote into Gitwork's own workspace)
 * held the same kind of thing: a Pulse scan of "Estato", DevSignal candidates whose plain GitHub
 * handles a real account could hold (and every candidate card links to github.com/<handle>), and
 * a block gallery signed by Dan with his own address. Every name in them is invented now, every
 * address and site is on a reserved example domain, and every GitHub handle or repo owner says
 * it's a demo.
 *
 * `src/server/platform/demo-cleanup-legacy.ts` is deliberately not in this list: it holds the old
 * names so the cleanup can find and delete the rows they were written into, and nothing shows it.
 */
const SEED_FILES = [
  "src/server/demo-seeds/pulse.ts",
  "src/server/demo-seeds/study.ts",
  "src/server/devsignal/seed-demo.ts",
  "src/server/provenance/demo-scenarios.ts",
  "src/server/documents/block-gallery.ts",
  "src/lib/demo-workspace-data.ts",
  ...readdirSync(join(process.cwd(), "src/app/api/dev"))
    .filter((d) => /^seed-.*demo$|^seed-block-gallery$/.test(d))
    .map((d) => `src/app/api/dev/${d}/route.ts`),
];
const SEED_BANNED = new RegExp(`${BANNED.source}|estato|Dan Lindsay`, "i");
/** Gitwork's own public site (the gallery's sample link) and a public sample video. Nothing else. */
const SEED_HOSTS_ALLOWED = new Set(["gitwork.co.uk", "www.youtube.com"]);

function seedLines(): Array<{ where: string; code: string }> {
  return SEED_FILES.flatMap((f) =>
    readFileSync(join(process.cwd(), f), "utf8")
      .split("\n")
      .map((line, i) => ({ where: `${f}:${i + 1}`, code: line.trim() }))
      .filter(({ code }) => !(code.startsWith("//") || code.startsWith("*") || code.startsWith("/*"))),
  );
}

describe("the demo seeds name no real business or person", () => {
  it("has no real client, person or old demo name", () => {
    const hits = seedLines().filter(({ code }) => SEED_BANNED.test(code));
    expect(hits.map((h) => `${h.where}: ${h.code.slice(0, 100)}`)).toEqual([]);
  });

  it("every address and site is on a reserved example domain", () => {
    const bad: string[] = [];
    for (const { where, code } of seedLines()) {
      for (const [, domain] of code.matchAll(/[A-Za-z0-9._%+-]+@((?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,})/g)) {
        if (!/\.example$/.test(domain) && domain !== "example.com") bad.push(`${where}: ${domain}`);
      }
      for (const [, host] of code.matchAll(/https?:\/\/([A-Za-z0-9.-]+)/g)) {
        if (!/\.example$/.test(host) && !SEED_HOSTS_ALLOWED.has(host)) bad.push(`${where}: ${host}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("every GitHub handle and repo owner says it's a demo", async () => {
    const { DEVSIGNAL_DEMO_CANDIDATES } = await import("@/server/devsignal/seed-demo");
    const { SCENARIOS } = await import("@/server/provenance/demo-scenarios");
    const { PULSE_DEMO_SCAN } = await import("@/server/demo-seeds/pulse");
    for (const c of DEVSIGNAL_DEMO_CANDIDATES) expect(c.githubHandle, c.name).toMatch(/^demo-/);
    const repos = [PULSE_DEMO_SCAN.inputGithubRepo, ...SCENARIOS.map((s) => s.repo).filter((r): r is string => Boolean(r))];
    for (const repo of repos) expect(repo.split("/")[0], repo).toMatch(/-demo$/);
  });
});
