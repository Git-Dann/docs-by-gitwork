/**
 * Every client-facing surface reads the business it belongs to (CLAUDE.md §271).
 *
 * A public token page or an email builder that imports `@/lib/gitwork` is printing Gitwork's
 * identity on another business's document. Gitwork's own details reach those surfaces only
 * through `workspaceIdentity` (src/lib/workspace-identity.ts), which returns them for Gitwork and
 * never for anyone else. A file that genuinely needs Gitwork's constants goes on the allow-list
 * below with the reason.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");

/** The public token pages, by directory. */
const PUBLIC_DIRS = ["docs", "sign", "onboarding", "wiki", "timeline", "report", "connect", "invite"].map((d) =>
  join("src", "app", d),
);

/** Builders of mail and generated documents that leave the building. */
const BUILDERS = [
  "src/server/email-templates.ts",
  "src/server/send-completion-email.ts",
  "src/app/api/documents/[id]/signatures/send-email/route.ts",
  "src/server/onboarding-pdf.ts",
  "src/server/support-report-doc.ts",
  "src/server/documents/press-template.ts",
  "src/lib/sections/cover.tsx",
  "src/components/proposals/paged-document.tsx",
  "src/components/proposals/legal-editors.tsx",
  "src/components/proposals/link-manager.tsx",
  "src/components/proposals/cta-editor.tsx",
  "src/components/clients/wiki/wiki-dashboard.tsx",
];

/** Files allowed to import gitwork.ts, and why. */
const ALLOWED: Record<string, string> = {
  "src/server/email-templates.ts":
    "Defines GITWORK_EMAIL_BRAND, Gitwork's own footer, which emailBrandFor returns only for Gitwork.",
  "src/server/documents/press-template.ts":
    "agency() returns Gitwork's register line only when the identity is Gitwork or absent.",
};

const GITWORK_IMPORT = /from\s+["']@\/lib\/gitwork["']/;

function walk(dir: string): string[] {
  const abs = join(ROOT, dir);
  const out: string[] = [];
  for (const name of readdirSync(abs)) {
    if (name === "__tests__") continue;
    const path = join(abs, name);
    if (statSync(path).isDirectory()) out.push(...walk(relative(ROOT, path)));
    else if (/\.(ts|tsx)$/.test(name)) out.push(relative(ROOT, path));
  }
  return out;
}

const files = [...PUBLIC_DIRS.flatMap(walk), ...BUILDERS];

describe("branding sweep", () => {
  it("covers the surfaces it names", () => {
    expect(files.length).toBeGreaterThan(20);
    for (const file of BUILDERS) expect(() => statSync(join(ROOT, file))).not.toThrow();
  });

  it("no public page or outgoing builder imports Gitwork's identity directly", () => {
    const offenders = files.filter(
      (file) => !(file in ALLOWED) && GITWORK_IMPORT.test(readFileSync(join(ROOT, file), "utf8")),
    );
    expect(offenders).toEqual([]);
  });

  it("every allow-listed file still needs its exemption, and says why", () => {
    for (const [file, why] of Object.entries(ALLOWED)) {
      expect(why.length).toBeGreaterThan(40);
      expect(GITWORK_IMPORT.test(readFileSync(join(ROOT, file), "utf8"))).toBe(true);
    }
  });

  it("every public page that renders a record loads that record's workspace brand", () => {
    const pages = PUBLIC_DIRS.flatMap(walk).filter((f) => f.endsWith("page.tsx"));
    // The legacy /wiki/<token> page only redirects to /wiki/<slug>/<token>.
    const renders = pages.filter((f) => !f.endsWith(join("wiki", "[slug]", "page.tsx")));
    const missing = renders.filter((f) => !/loadWorkspaceBrand\(/.test(readFileSync(join(ROOT, f), "utf8")));
    expect(missing).toEqual([]);
  });
});
