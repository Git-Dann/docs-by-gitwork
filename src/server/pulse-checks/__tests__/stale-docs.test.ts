import { describe, expect, it } from "vitest";
import { DOC_FILE, staleDocsCheck } from "../stale-docs";

const PATHS = ["README.md", "package.json", "src/app/page.tsx", "src/lib/db.ts", "packages/web/src/lib/api.ts", "src/app/[slug]/page.tsx"];
const PKG = new Map([["package.json", '{ "scripts": { "dev": "next", "db:push": "x" } }']]);
const check = (readme: string, manifests = PKG) => staleDocsCheck(new Map([["README.md", readme]]), PATHS, manifests);

describe("documents against the code", () => {
  it("names a file and a command that are not there, commands first", () => {
    const r = check("See `src/lib/auth.ts` for sign-in.\n\n```bash\nnpm run migrate\n```")!;
    expect(r.status).toBe("WARN");
    expect(r.evidence).toBe("README.md:4 names npm run migrate · README.md:1 names src/lib/auth.ts");
  });
  it("accepts what is there, in every way people write it", () => {
    expect(check("Run `npm run dev`, `pnpm run db:push`. See `src/lib/db.ts:12`, `./src/app/page.tsx`, `src/lib/db.ts`, `src/app/[slug]/page.tsx`, `src/lib/api.ts`.")!.status).toBe("PASS");
  });
  it("leaves history, examples, build output and other projects alone", () => {
    expect(check("`src/lib/old.ts` was removed.\nCreate `src/lib/new.ts`.\n`src/dist/a.js` is built.\n`other/thing/a.ts` in your app.\n`https://a.example/b.html`\n`src/**/*.ts` `<a>/b.ts` `npm run <name>` `npm run your-script`\nThe upstream file is `src/lib/x.ts`.")).toBeNull();
  });
  it("cannot judge a command without a readable package.json", () => {
    expect(check("`npm run ship`", new Map())).toBeNull();
    expect(check("`npm run ship`", new Map([["package.json", "{"]]))).toBeNull();
  });
  it("reads the documents people start from, not the history", () => {
    for (const yes of ["README.md", "CLAUDE.md", "AGENTS.md", "docs/setup.md"]) expect(DOC_FILE.test(yes), yes).toBe(true);
    for (const no of ["CHANGELOG.md", "docs/changelog.md", "docs/history/2026.md", "docs/roadmap.md", "src/README.md"]) expect(DOC_FILE.test(no), no).toBe(false);
  });
});
