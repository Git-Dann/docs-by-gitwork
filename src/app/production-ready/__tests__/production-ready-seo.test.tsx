import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import ProductionReadyPage, { metadata } from "@/app/production-ready/page";
import * as content from "@/app/production-ready/content";
import { FAQ, LAST_UPDATED, MARKDOWN_PATH, META, PAGE_PATH, PAGE_URL } from "@/app/production-ready/content";
import { llmsFullTxt, llmsTxt, productionReadyJsonLd, productionReadyMarkdown } from "@/app/production-ready/formats";
import { GET as markdownRoute } from "@/app/production-ready.md/route";
import { GET as llmsRoute } from "@/app/llms.txt/route";
import { GET as llmsFullRoute } from "@/app/llms-full.txt/route";
import { ADVERTISED_CHECK_COUNT_LABEL } from "@/server/checks-registry";
import { GITWORK } from "@/lib/gitwork";

// ─────────────────────────────────────────────────────────────────────────────
// /production-ready is the public marketing page (CLAUDE.md §251). Four outputs
// are generated from one content module: the HTML, the Markdown twin, the JSON-LD
// and llms.txt. These tests hold them to each other, and the copy to the truth.
// ─────────────────────────────────────────────────────────────────────────────

const html = renderToStaticMarkup(<ProductionReadyPage />);
/** The page's visible text, roughly: tags out, entities decoded, whitespace collapsed. */
const text = html
  .replace(/<script[\s\S]*?<\/script>/g, " ")
  .replace(/<style[\s\S]*?<\/style>/g, " ")
  .replace(/<[^>]+>/g, " ")
  .replace(/&#x27;|&#39;/g, "'")
  .replace(/&quot;/g, '"')
  .replace(/&amp;/g, "&")
  .replace(/\s+/g, " ");

const decode = (s: string) => s.replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

function jsonLdFromHtml() {
  const m = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  expect(m, "no JSON-LD script on the page").not.toBeNull();
  return JSON.parse(m![1]);
}

describe("the page is server-rendered and says what it is for", () => {
  it("has one H1 carrying the question people search for", () => {
    const h1s = [...html.matchAll(/<h1[\s\S]*?<\/h1>/g)];
    expect(h1s).toHaveLength(1);
    const h1 = h1s[0][0].replace(/<[^>]+>/g, "");
    // An ordinary hyphen: the old U+2011 meant the H1 did not contain the phrase as typed.
    expect(h1).toContain("production-ready?");
    expect(h1).not.toContain("‑");
  });

  it("renders the copy into the HTML, not after JavaScript (most AI crawlers run none)", () => {
    expect(text.split(" ").length).toBeGreaterThan(800);
    for (const item of FAQ.items) {
      expect(text).toContain(item.q);
      expect(text).toContain(item.a);
    }
  });

  it("uses landmarks: main, header, footer, nav, section", () => {
    for (const tag of ["<main", "<header", "<footer", "<nav", "<section"]) expect(html).toContain(tag);
  });

  it("asks people to book the audit more than once, and offers the free scan", () => {
    const bookings = [...html.matchAll(/>(Book an audit|Book a production-readiness audit)</g)];
    expect(bookings.length).toBeGreaterThanOrEqual(4);
    expect(html).toContain('id="scan"');
    expect(html).toContain('href="#scan"');
  });

  it("shows when it was last updated, machine-readably", () => {
    expect(html).toContain(`<time dateTime="${LAST_UPDATED}">`);
  });

  it("cites at least two outside sources (the claims about OWASP, WCAG and UK GDPR)", () => {
    const outside = new Set(
      [...html.matchAll(/href="(https?:\/\/[^"]+)"/g)]
        .map((m) => new URL(decode(m[1])).host)
        .filter((h) => !h.endsWith("gitwork.co.uk")),
    );
    expect(outside.size).toBeGreaterThanOrEqual(2);
  });
});

describe("metadata", () => {
  it("has an absolute title, so the layout's '· Foundry' is not appended", () => {
    expect(metadata.title).toEqual({ absolute: META.title });
    expect(META.title.length).toBeLessThanOrEqual(60);
    expect(META.title.toLowerCase()).toContain(content.KEYWORDS.primary);
  });

  it("has a description search engines will not truncate mid-sentence", () => {
    expect(META.description.length).toBeGreaterThanOrEqual(120);
    expect(META.description.length).toBeLessThanOrEqual(160);
  });

  it("declares its canonical, its language and its Markdown twin", () => {
    expect(metadata.alternates?.canonical).toBe(PAGE_PATH);
    expect(metadata.alternates?.languages).toMatchObject({ "en-GB": PAGE_PATH, "x-default": PAGE_PATH });
    expect(metadata.alternates?.types).toEqual({ "text/markdown": MARKDOWN_PATH });
  });

  it("is indexable", () => {
    expect(metadata.robots).toMatchObject({ index: true, follow: true });
  });
});

describe("structured data matches the page", () => {
  it("parses, and is the same graph the builder returns", () => {
    expect(jsonLdFromHtml()).toEqual(JSON.parse(JSON.stringify(productionReadyJsonLd())));
  });

  it("FAQPage asks and answers exactly what the visible FAQ does", () => {
    const graph = jsonLdFromHtml()["@graph"] as Array<Record<string, unknown>>;
    const faq = graph.find((n) => n["@type"] === "FAQPage") as { mainEntity: Array<{ name: string; acceptedAnswer: { text: string } }> };
    expect(faq.mainEntity.map((q) => q.name)).toEqual(FAQ.items.map((i) => i.q));
    expect(faq.mainEntity.map((q) => q.acceptedAnswer.text)).toEqual(FAQ.items.map((i) => i.a));
    for (const q of faq.mainEntity) {
      expect(text).toContain(q.name);
      expect(text).toContain(q.acceptedAnswer.text);
    }
  });

  it("reuses the site-wide Organization and WebSite ids, so it is one entity across pages", () => {
    const portalFooter = readFileSync("src/components/public/portal-footer.tsx", "utf8");
    const graph = jsonLdFromHtml()["@graph"] as Array<Record<string, string>>;
    for (const type of ["Organization", "WebSite"]) {
      const id = graph.find((n) => n["@type"] === type)!["@id"];
      expect(portalFooter).toContain(id);
    }
  });

  it("carries no review, rating or price it cannot back", () => {
    const json = JSON.stringify(productionReadyJsonLd());
    expect(json).not.toMatch(/Review|AggregateRating|ratingValue/);
    const graph = productionReadyJsonLd()["@graph"] as Array<Record<string, unknown>>;
    const audit = graph.find((n) => n["@id"] === `${PAGE_URL}#audit`) as { offers: Record<string, unknown> };
    expect(audit.offers).not.toHaveProperty("price");
  });

  it("the breadcrumb on the page is the BreadcrumbList", () => {
    const graph = jsonLdFromHtml()["@graph"] as Array<Record<string, unknown>>;
    const crumbs = graph.find((n) => n["@type"] === "BreadcrumbList") as { itemListElement: Array<{ name: string }> };
    for (const c of crumbs.itemListElement) expect(html).toContain(`>${c.name}<`);
  });

  it("states the company's registration from the one canonical source", () => {
    const json = JSON.stringify(productionReadyJsonLd());
    expect(json).toContain(GITWORK.companyNumber);
    expect(json).toContain(GITWORK.vatNumber);
    expect(json).toContain('"postalCode":"M50 3YJ"');
  });
});

describe("the Markdown twin says what the page says", () => {
  it("is served as text/markdown, from the same builder, with a canonical back to the page", async () => {
    const res = markdownRoute();
    expect(res.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(res.headers.get("link")).toBe(`<${PAGE_URL}>; rel="canonical"`);
    expect(await res.text()).toBe(productionReadyMarkdown());
  });

  it("contains every FAQ question and answer, and every heading the page shows", () => {
    const md = productionReadyMarkdown();
    for (const item of FAQ.items) {
      expect(md).toContain(item.q);
      expect(md).toContain(item.a);
    }
    const h2s = [...html.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/g)].map((m) => decode(m[1].replace(/<[^>]+>/g, "")).trim());
    for (const h of h2s.filter((h) => h !== "Free production-readiness scan")) expect(md).toContain(h);
  });

  it("states the check count the registry derives, not a hand-typed one", () => {
    expect(productionReadyMarkdown()).toContain(ADVERTISED_CHECK_COUNT_LABEL);
    expect(text).toContain(ADVERTISED_CHECK_COUNT_LABEL);
  });
});

describe("llms.txt", () => {
  it("leads with the audit page and its Markdown twin", async () => {
    const body = await llmsRoute().text();
    expect(body).toBe(llmsTxt());
    expect(body.startsWith("# ")).toBe(true);
    expect(body).toMatch(/^> /m);
    const firstLink = body.match(/\]\((https?:[^)]+)\)/)![1];
    expect(firstLink).toBe(PAGE_URL);
    expect(body).toContain(`${PAGE_URL}.md`);
  });

  it("still says the rest of the host is private, and not to cite token pages", () => {
    expect(llmsTxt()).toMatch(/private platform/);
    expect(llmsTxt()).toMatch(/do not\s+index, summarise or cite them/);
  });

  it("does not point at the noindexed internal page any more", () => {
    expect(llmsTxt()).not.toContain("/pulse-overview");
  });

  it("llms-full.txt is llms.txt plus the page", async () => {
    const body = await llmsFullRoute().text();
    expect(body).toBe(llmsFullTxt());
    expect(body).toContain(llmsTxt());
    expect(body).toContain(productionReadyMarkdown());
  });

  it("the old static file is gone, so it cannot shadow or conflict with the route", () => {
    expect(() => readFileSync("public/llms.txt")).toThrow();
  });
});

describe("⚠️ nothing on the page is invented", () => {
  /** Every string in the content module, flattened. */
  function strings(v: unknown, out: string[] = []): string[] {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
    else if (v && typeof v === "object") Object.values(v).forEach((x) => strings(x, out));
    return out;
  }
  const copy = strings(Object.fromEntries(Object.entries(content).filter(([, v]) => typeof v !== "function")))
    .filter((s) => !/^https?:\/\//.test(s) && !s.startsWith("/"));
  const all = [...copy, productionReadyMarkdown(), llmsTxt(), text].join("\n");

  it("has no testimonials, customer logos, ratings or 'trusted by' claims", () => {
    for (const banned of [
      /testimonial/i,
      /trusted by/i,
      /case stud/i,
      /\bclients? say/i,
      /★|⭐/,
      /\brated\b/i,
      /\b\d+(?:\.\d+)?\s*\/\s*5\b/,
      /\b\d+\+?\s*(?:clients|customers|companies|teams|apps|startups)\b/i,
      /\d+\s*%/,
      /money[- ]back/i,
      /guarantee/i,
    ]) {
      expect(all, String(banned)).not.toMatch(banned);
    }
  });

  it("uses only numbers that come from a source: the registry, Companies House, the date, the standards", () => {
    const allowed = new Set<string>([
      ...(ADVERTISED_CHECK_COUNT_LABEL.match(/\d+/g) ?? []),
      GITWORK.companyNumber,
      GITWORK.vatNumber,
      ...LAST_UPDATED.split("-"),
      String(Number(LAST_UPDATED.slice(8))), // "10" in "10 December 2026"
      String(new Date().getUTCFullYear()), // © year in the footer
      "01", "02", "03", "1", "2", "3", // step numbers and the Markdown's numbered list
      "10", // "OWASP Top 10"
      "0", // "v0", the AI tool
      "50", "3", // the registered office postcode, M50 3YJ, and "3rd Floor"
    ]);
    const stray = copy
      .flatMap((s) => s.match(/\d+/g) ?? [])
      .filter((d) => !allowed.has(d));
    expect(stray).toEqual([]);
  });

  it("the page renders no number the content module does not hold", () => {
    const visible = text.replace(/https?:\/\/\S+/g, " ");
    const allowedInPage = new Set(copy.join(" ").match(/\d+/g) ?? []);
    allowedInPage.add(String(new Date().getUTCFullYear()));
    for (const d of [GITWORK.companyNumber, GITWORK.vatNumber]) allowedInPage.add(d);
    const stray = (visible.match(/\d+/g) ?? []).filter((d) => !allowedInPage.has(d));
    // The scanner renders its own numbers (none until a scan runs); anything else is drift.
    expect(stray).toEqual([]);
  });
});

describe("the page stays static", () => {
  const source = readFileSync("src/app/production-ready/page.tsx", "utf8");

  it("does not opt into dynamic rendering", () => {
    expect(source).not.toMatch(/export const (dynamic|revalidate)\b/);
    expect(source).not.toMatch(/\b(cookies|headers|draftMode)\(\)/);
  });

  it("does not read the database at render time", () => {
    for (const f of ["page.tsx", "content.ts", "formats.ts"]) {
      const s = readFileSync(`src/app/production-ready/${f}`, "utf8");
      expect(s, f).not.toMatch(/@\/lib\/prisma|@prisma\/client|pulse-embed-workspace/);
    }
  });

  it("the Markdown, llms.txt and llms-full.txt routes are force-static", () => {
    for (const f of ["production-ready.md", "llms.txt", "llms-full.txt"]) {
      expect(readFileSync(`src/app/${f}/route.ts`, "utf8"), f).toContain('export const dynamic = "force-static"');
    }
  });
});
