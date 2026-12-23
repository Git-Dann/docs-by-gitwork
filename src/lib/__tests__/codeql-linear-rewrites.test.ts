// §435: the CodeQL alert pass. Each rewrite here must give the same answer as the regex it
// replaced on ordinary input, and must finish quickly on the input that made the old one crawl.
import { describe, expect, it } from "vitest";
import { isHostOrSubdomain, isLooseEmail, trimChars, trimCharsEnd } from "@/lib/linear-text";
import { slugifyClientName } from "@/lib/clients";
import { searchWords } from "@/lib/dispatch/library";
import { cleanGithubHandle } from "@/lib/developer-self-details";
import { targetKey } from "@/lib/pulse-projects";
import { normaliseDomain } from "@/lib/ai-answers";
import { cleanSlackText } from "@/lib/crm/signals";
import { parseListedKeys } from "@/lib/db-restore-test";
import { isExampleEmail } from "@/lib/docuseal-block-meta";
import { parseDigestEmails } from "@/server/pulse-agents/monitor-digest";
import { stripBotMention } from "@/server/dispatch/resolve";
import { emailHtmlToText } from "@/server/support-channels/shared";
import { hasImageTag } from "@/server/pulse-checks/containers";
import { shipsToBrowser } from "@/server/pulse-checks/web-repo-source";

const OLD_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OLD_TAG = /:(?:[\w.-]|\$\{?\w+\}?)+$/;

function fast(fn: () => unknown, ms = 250) {
  const t = Date.now();
  fn();
  expect(Date.now() - t).toBeLessThan(ms);
}

describe("linear-text helpers match the regexes they replace", () => {
  it("trimChars / trimCharsEnd", () => {
    for (const s of ["", "-", "--a-b--", "a", "-a", "a-", "---"]) {
      expect(trimChars(s, "-")).toBe(s.replace(/^-+|-+$/g, ""));
    }
    for (const s of ["", "/", "a/b//", "//a", "a"]) expect(trimCharsEnd(s, "/")).toBe(s.replace(/\/+$/, ""));
    expect(trimChars(".'-it's-.'", ".'-")).toBe("it's");
  });

  it("isLooseEmail agrees with the old email regex", () => {
    const cases = ["a@b.c", "a@b..c", "a@.b.c", "a@.bc", "a@bc.", "a@b.", "@b.c", "a@@b.c", "a b@c.d", "a@b\u00a0.c", "a@b", "a@b.c@d.e", "x@y.co.uk", "a@b.c\n", "a@...", "a@.."];
    for (const c of cases) expect(isLooseEmail(c), c).toBe(OLD_EMAIL.test(c));
    fast(() => isLooseEmail("!@!" + ".!".repeat(50_000)));
  });

  it("isHostOrSubdomain", () => {
    expect(isHostOrSubdomain("youtube.com", "youtube.com")).toBe(true);
    expect(isHostOrSubdomain("M.YouTube.com", "youtube.com")).toBe(true);
    expect(isHostOrSubdomain("youtube.com.evil.net", "youtube.com")).toBe(false);
    expect(isHostOrSubdomain("notyoutube.com", "youtube.com")).toBe(false);
  });
});

describe("callers keep their answers and lose the slow path", () => {
  it("slugs, search words, handles and project keys", () => {
    expect(slugifyClientName("  Big Wedge Ltd!! ")).toBe("big-wedge-ltd");
    expect(searchWords("What's the 'pricing' policy...?")).toEqual(["what's", "pricing", "policy"]);
    expect(cleanGithubHandle("https://github.com/octocat///")).toBe("octocat");
    expect(targetKey({ inputUrl: null, inputGithubRepo: "https://github.com/A/B.git", projectName: "x" })).toBe("repo:a/b");
    expect(targetKey({ inputUrl: null, inputGithubRepo: "A/B//", projectName: "x" })).toBe("repo:a/b");
    fast(() => slugifyClientName("-".repeat(100_000) + "a"));
    fast(() => searchWords("'".repeat(100_000) + "a"));
    fast(() => cleanGithubHandle("/".repeat(100_000) + "a"));
  });

  it("normaliseDomain cuts the path without backtracking, and still refuses line breaks", () => {
    expect(normaliseDomain("https://www.gitwork.co.uk/x?y#z")).toBe("gitwork.co.uk");
    expect(normaliseDomain("gitwork.co.uk:8080")).toBe("gitwork.co.uk");
    expect(normaliseDomain("a.com/x\ny")).toBeNull();
    fast(() => normaliseDomain("#".repeat(50_000) + "\n"));
  });

  it("digest emails and Slack mentions", () => {
    expect(parseDigestEmails(["A@B.co", "nope", "a@b.co"])).toEqual(["a@b.co"]);
    expect(stripBotMention("hi <@U1|howard> there", null)).toContain("howard");
    fast(() => stripBotMention("<@0|" + "<@0|=".repeat(30_000), null));
  });
});

describe("entity decoders decode &amp; last", () => {
  it("a typed &lt; stays text", () => {
    expect(cleanSlackText("a &amp;lt;b&amp;gt; &lt;c&gt; &amp;")).toBe("a &lt;b&gt; <c> &");
    expect(parseListedKeys("<Key>a&amp;lt;b&amp;c</Key>")).toEqual(["a&lt;b&c"]);
    expect(emailHtmlToText("<p>x &amp;lt; y &lt; z</p>")).toBe("x &lt; y < z");
  });
});

describe("DocuSeal placeholder addresses", () => {
  it("only example.com and its subdomains", () => {
    expect(isExampleEmail("jo@example.com")).toBe(true);
    expect(isExampleEmail("jo@mail.example.com")).toBe(true);
    expect(isExampleEmail("jo@myexample.com")).toBe(false);
    expect(isExampleEmail("jo@example.company.co")).toBe(false);
  });
});

describe("Pulse heuristics read the same, in linear time", () => {
  it("hasImageTag agrees with the old tag regex", () => {
    const refs = ["node:20-slim", "node:$NODE_VERSION", "java:0-${VARIANT}", "img:${V", "img:$V}", "img:${}", "img:$}", "host:5000/img", "img", "img:", "img:a}", "img:a.b-c_d"];
    for (const r of refs) expect(hasImageTag(r), r).toBe(OLD_TAG.test(r));
    fast(() => hasImageTag(":" + "$a".repeat(50_000) + "!"));
  });

  it("shipsToBrowser still sees a directive after comments, and doesn't hang on a comment run", () => {
    expect(shipsToBrowser("a.tsx", "// hi\n/* x */\n'use client'", null)).toBe(true);
    expect(shipsToBrowser("src/server/a.ts", "/** x **/ \"use client\"", null)).toBe(true);
    fast(() => shipsToBrowser("src/server/a.ts", "/**/".repeat(20_000) + "x", null));
  });
});
