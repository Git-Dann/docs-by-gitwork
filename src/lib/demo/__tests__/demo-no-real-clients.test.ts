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
import { describe, expect, it } from "vitest";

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
