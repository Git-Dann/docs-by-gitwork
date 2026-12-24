/** Fixes for what is inside the page: its head tags, structured data, labels, alt text and language. */

import type { FixFacts, SeenElement } from "./facts";
import type { StackId } from "./stacks";
import { PLACEHOLDER, type FixDraft, type FixFile, type Generator, type HeadPart, type KitContext } from "./types";

const attr = (s: string) => s.replace(/\s+/g, " ").trim().replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const js = (s: string) => JSON.stringify(s);

/** JSON that can sit inside a script element: a `</script>` in a name cannot end it. */
export const jsonForScript = (value: unknown) => JSON.stringify(value, null, 2).replace(/</g, "\\u003c");

function pageUrl(ctx: KitContext): string | null {
  const at = ctx.facts?.site?.url;
  if (!at) return null;
  try { const u = new URL(at); return `${u.origin}${u.pathname}`; } catch { return null; }
}

const isHome = (url: string) => new URL(url).pathname === "/";

function canonical(ctx: KitContext): FixDraft | null {
  const self = pageUrl(ctx);
  if (!self || ctx.facts?.site?.canonical) return null;
  return {
    title: "Canonical address for each page",
    why: "The same page can be reached at several addresses. This says which one is real, so search engines do not split it.",
    appliesTo: ctx.open(["canonical_url", "canonical_self_referencing", "aeo_canonical", "crawl_canonical_tags"]),
    parts: [{ kind: "head", canonical: { self } }],
    confidence: ctx.stack === "next" ? "ready" : "check first",
    mustCheck: ctx.stack === "next"
      ? ['"./" means the page\'s own address, so this one setting covers every page. A page that sets its own alternates replaces it.']
      : [`This is the tag for ${isHome(self) ? "the home page" : self}. Every other page needs its own address in it, never this one: put it in your template with the page's address filled in.`],
    verify: [`curl -s ${self} | grep -io '<link[^>]*canonical[^>]*>'`],
  };
}

function share(ctx: KitContext): FixDraft | null {
  const site = ctx.facts?.site;
  const url = pageUrl(ctx);
  if (!site || !url) return null;
  const title = site.ogTitle ?? site.title;
  const description = site.ogDescription ?? site.description;
  const have = [
    ...(site.ogTitle ? ["og:title"] : []), ...(site.ogDescription ? ["og:description"] : []), ...(site.ogImage ? ["og:image"] : []),
    ...(site.siteName && ctx.check("og_site_name")?.status === "PASS" ? ["og:site_name"] : []),
    ...(ctx.check("social_og_url")?.status === "PASS" ? ["og:url"] : []), ...(ctx.check("social_og_type")?.status === "PASS" ? ["og:type"] : []),
    ...(site.twitterCard ? ["twitter:card"] : []),
  ];
  const missing = [...(title ? [] : ["title"]), ...(description ? [] : ["description"]), ...(site.ogImage ? [] : ["picture"]), ...(site.siteName ? [] : ["site name"])];
  return {
    title: "Tags for how links to this page look when shared",
    why: `When someone posts a link to this page, the card is built from these. ${have.length > 0 ? "Some are missing." : "There are none, so each app guesses."}`,
    appliesTo: ctx.open(["og_tags", "og_image", "og_site_name", "twitter_card", "social_og_image_present", "social_og_title", "social_twitter_card", "social_og_type", "social_og_url"]),
    parts: [{ kind: "head", share: { title, description, image: site.ogImage, url, siteName: site.siteName, have } }],
    confidence: missing.some((m) => ctx.stack !== "next" || m === "picture" || m === "site name") || ctx.stack !== "next" ? "check first" : "ready",
    mustCheck: [
      ...(site.ogImage ? [] : [`Swap ${PLACEHOLDER} in the picture's address for a real one, 1200 by 630 pixels, as PNG or JPG. ${site.logo ? "Your logo alone is the wrong shape and gets cropped." : ""}`.trim()]),
      ...(ctx.stack !== "next" && missing.filter((m) => m !== "picture").length > 0 ? [`Pulse could not find the ${missing.filter((m) => m !== "picture").join(" or ")} on the page, so fill in ${PLACEHOLDER}.`] : []),
      ...(ctx.stack !== "next" && (title || description) ? ["The words are the ones on the page now. A shorter title and a plainer description often read better in a chat."] : []),
      ...(ctx.stack === "next" ? ["In the root layout this covers every page. A page that sets its own openGraph replaces all of it, so repeat the picture and site name there."] : ["These describe one page. Each page you want people to share needs its own."]),
    ],
    verify: [`curl -s ${url} | grep -io '<meta[^>]*\\(og:\\|twitter:\\)[^>]*>'`],
  };
}

function organization(ctx: KitContext): FixDraft | null {
  const site = ctx.facts?.site;
  if (!site || !ctx.origin || site.jsonLdTypes.some((t) => /Organization|LocalBusiness|Corporation/.test(t))) return null;
  return {
    title: "Structured data for who runs the site",
    why: "It tells search engines and AI tools the organisation's name, logo and profiles as facts, not guesses.",
    appliesTo: ctx.open(["organization_schema", "structured_data", "social_org_logo_schema", "social_schema_sameas"]),
    parts: [{ kind: "head", organization: { name: site.siteName, url: `${ctx.origin}/`, logo: site.logo, sameAs: site.profiles } }],
    confidence: site.siteName && site.logo ? "ready" : "check first",
    mustCheck: [
      site.siteName ? `The name, ${site.siteName}, is the one your page gives. Use the name people know you by.` : `Swap ${PLACEHOLDER} for your organisation's name.`,
      ...(site.logo ? [] : [`Pulse could not tell which picture is your logo. Put its full address where it says ${PLACEHOLDER}, or delete that line.`]),
      ...(site.profiles.length > 0 ? [`Make sure these are your own profiles: ${site.profiles.join(", ")}.`] : []),
      "Put it on the home page only.",
    ],
    verify: ["Paste the page's address into https://validator.schema.org"],
  };
}

// ── Head renderer ─────────────────────────────────────────────────────────────

function organizationJson(o: NonNullable<HeadPart["organization"]>) {
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: o.name ?? PLACEHOLDER,
    url: o.url,
    logo: o.logo ?? `${o.url}${PLACEHOLDER}`,
    ...(o.sameAs.length > 0 ? { sameAs: o.sameAs } : {}),
  };
}

/** Everything for one page's head, as one file. */
export function renderHead(stack: StackId, parts: HeadPart[], facts: FixFacts | null, detected: StackId[] = []): FixFile[] {
  const head = Object.assign({}, ...parts) as HeadPart;
  if (stack !== "next" && !(stack !== "generic" && detected.includes("next"))) return html(head);
  const paths = facts?.repo ? [...facts.repo.files.map((f) => f.path), ...facts.repo.otherFiles] : [];
  const layout = paths.find((p) => /^(?:src\/)?app\/layout\.(?:tsx|jsx|js)$/.test(p));
  if (paths.length > 0 && !layout && paths.some((p) => /^(?:src\/)?pages\//.test(p)) && !paths.some((p) => /^(?:src\/)?app\//.test(p))) {
    return html(head).map((f) => (f.path !== "head-tags.html" ? f : { ...f, note: "Inside <Head> from next/head on the page. In JSX, write property and content the same way and close each tag with />." }));
  }
  const out: string[] = [];
  const s = head.share;
  if (head.lang) out.push("// On the <html> element this file already returns:", `// <html lang="${head.lang}">`);
  if (head.canonical || s) {
    const origin = new URL(head.canonical?.self ?? s!.url).origin;
    if (out.length > 0) out.push("");
    out.push('import type { Metadata } from "next";', "", "export const metadata: Metadata = {", `  metadataBase: new URL(${js(origin)}),`);
    if (head.canonical) out.push('  alternates: { canonical: "./" },');
    if (s) {
      const image = s.image ?? `/${PLACEHOLDER}`;
      out.push(
        "  openGraph: {", '    type: "website",', '    url: "./",',
        `    siteName: ${js(s.siteName ?? PLACEHOLDER)},`,
        `    images: [${js(image)}],`,
        "    // No title or description: Next.js takes each page's own.",
        "  },",
        '  twitter: { card: "summary_large_image" },',
      );
    }
    out.push("};");
  }
  const files: FixFile[] = [];
  if (out.length > 0) files.push({ path: layout ?? "app/layout.tsx", language: "tsx", mode: "merge", note: head.canonical || s ? "Add these to the metadata your root layout exports. Keep the title and description you have." : undefined, content: `${out.join("\n")}\n` });
  if (head.organization) {
    files.push({
      path: (layout ?? "app/layout.tsx").replace(/layout\.\w+$/, "organization-json-ld.tsx"),
      language: "tsx",
      mode: "create",
      note: "Put <OrganizationJsonLd /> at the top of your home page.",
      content: [
        "const organization = " + JSON.stringify(organizationJson(head.organization), null, 2) + ";",
        "",
        "export function OrganizationJsonLd() {",
        "  return (",
        "    <script",
        '      type="application/ld+json"',
        '      dangerouslySetInnerHTML={{ __html: JSON.stringify(organization).replace(/</g, "\\\\u003c") }}',
        "    />",
        "  );",
        "}",
        "",
      ].join("\n"),
    });
  }
  return files;
}

function html(head: HeadPart): FixFile[] {
  const out: string[] = [];
  if (head.canonical) out.push(`<link rel="canonical" href="${attr(head.canonical.self)}">`);
  const s = head.share;
  if (s) {
    const origin = new URL(s.url).origin;
    const og = (property: string, value: string) => { if (!s.have.includes(property)) out.push(`<meta property="${property}" content="${attr(value)}">`); };
    og("og:type", "website");
    og("og:url", s.url);
    og("og:site_name", s.siteName ?? PLACEHOLDER);
    og("og:title", s.title ?? PLACEHOLDER);
    og("og:description", s.description ?? PLACEHOLDER);
    og("og:image", s.image ?? `${origin}/${PLACEHOLDER}`);
    if (!s.have.includes("twitter:card")) out.push('<meta name="twitter:card" content="summary_large_image">');
  }
  if (head.organization) out.push('<script type="application/ld+json">', jsonForScript(organizationJson(head.organization)), "</script>");
  return [
    ...(head.lang ? [{ path: "html-tag.html", language: "html", mode: "merge" as const, note: "On the <html> element your page or template already has.", content: `<html lang="${head.lang}">\n` }] : []),
    ...(out.length > 0 ? [{ path: "head-tags.html", language: "html", mode: "merge" as const, note: "Inside <head>, in the template or page that makes it.", content: `${out.join("\n")}\n` }] : []),
  ];
}

// ── Elements ──────────────────────────────────────────────────────────────────

/** Puts one attribute into the opening tag of an element, in place of any it had. */
export function withAttribute(markup: string, name: string, value: string): string {
  return markup.replace(/^<([a-z][\w-]*)([^>]*?)(\s*\/?)>/i, (_, tag: string, attrs: string, end: string) => {
    const rest = attrs.replace(new RegExp(`\\s${name}(?:\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s"'>]+))?(?=\\s|$)`, "i"), "");
    return `<${tag}${rest} ${name}="${attr(value)}"${end}>`;
  });
}

const openTag = (markup: string) => /^<[^>]*>/.exec(markup)?.[0] ?? null;

function elementFile(path: string, items: SeenElement[], fix: (e: SeenElement) => string): FixFile {
  return {
    path, language: "html", mode: "merge",
    note: "Find each element in your templates and make the same change. The markup is as the browser had it, so your source may look a little different.",
    content: `${items.map((e) => `<!-- ${e.page.replace(/--/g, "")} -->\n${fix(e)}`).join("\n\n")}\n`,
  };
}

function labels(ctx: KitContext): FixDraft | null {
  const fields = (ctx.facts?.site?.unlabelledFields ?? []).filter((f) => openTag(f.html));
  if (fields.length === 0) return null;
  const unknown = fields.filter((f) => !f.hint).length;
  return {
    title: `Names for ${fields.length === 1 ? "a form field" : `${fields.length} form fields`}`,
    why: "A screen reader reads out a field's name. These have none, so the person hears only \"edit text\".",
    appliesTo: ctx.open(["form_labels_present"]),
    parts: [{ kind: "file", file: elementFile("form-labels.html", fields, (f) => withAttribute(openTag(f.html)!, "aria-label", f.hint ?? PLACEHOLDER)) }],
    confidence: "check first",
    mustCheck: [
      "A visible <label for=\"…\"> with the field's id is better than aria-label where the design has room for one: everyone can see it.",
      ...(unknown > 0 ? [`Swap ${PLACEHOLDER} for what the person should type, such as "Email address".`] : []),
      ...(fields.some((f) => f.hint) ? ["Names Pulse filled in come from the placeholder. Check that each reads well on its own."] : []),
    ],
    verify: ["Click the field's label: the cursor should land in the field. Or check again in Pulse."],
  };
}

function altText(ctx: KitContext): FixDraft | null {
  const images = (ctx.facts?.site?.imagesWithoutAlt ?? []).filter((i) => openTag(i.html));
  if (images.length === 0) return null;
  return {
    title: `Alt text for ${images.length === 1 ? "a picture" : `${images.length} pictures`}`,
    why: "Someone who cannot see a picture gets its alt text instead. These have none, and some screen readers read out the file name.",
    appliesTo: ctx.open(["images_have_alt", "image_alt_coverage", "vibe_empty_alt_images", "crawl_image_alt_text", "social_image_alt_coverage"]),
    parts: [{ kind: "file", file: elementFile("image-alt-text.html", images, (i) => withAttribute(openTag(i.html)!, "alt", PLACEHOLDER)) }],
    confidence: "check first",
    mustCheck: [`Swap each ${PLACEHOLDER} for what the picture shows, in a few words. Only a person can write this.`, 'If a picture is only decoration, write alt="" instead, with nothing between the quotes.'],
    verify: [`curl -s ${ctx.facts?.site?.url} | grep -io '<img[^>]*>' | grep -v 'alt='   # should print nothing`],
  };
}

function lang(ctx: KitContext): FixDraft | null {
  const site = ctx.facts?.site;
  if (!site || site.lang) return null;
  const value = site.textLang ?? PLACEHOLDER;
  return {
    title: "Language of the page",
    why: "It tells a screen reader which voice to use and a browser whether to offer a translation.",
    appliesTo: ctx.open(["html_lang", "language_attribute_body", "crawl_html_lang"]),
    parts: [{ kind: "head", lang: value }],
    confidence: "check first",
    mustCheck: [site.textLang ? `The page's words read as ${site.textLang}. Use a longer code such as en-GB if it matters, and the right one on any page in another language.` : `Swap ${PLACEHOLDER} for the code of the language the page is written in, such as en or fr.`],
    verify: [`curl -s ${site.url} | grep -io '<html[^>]*>'`],
  };
}

const HEAD_STACKS: StackId[] = ["next", "nuxt", "express", "django", "rails", "laravel", "generic"];

export const PAGE_GENERATORS: Generator[] = [
  { id: "canonical", keys: ["canonical_url", "canonical_self_referencing", "aeo_canonical", "crawl_canonical_tags"], stacks: HEAD_STACKS, build: canonical },
  { id: "share-tags", keys: ["og_tags", "og_image", "og_site_name", "twitter_card", "social_og_image_present", "social_og_title", "social_twitter_card", "social_og_type", "social_og_url"], stacks: HEAD_STACKS, build: share },
  { id: "organization", keys: ["organization_schema", "structured_data", "social_org_logo_schema", "social_schema_sameas"], stacks: HEAD_STACKS, build: organization },
  { id: "form-labels", keys: ["form_labels_present"], build: labels },
  { id: "alt-text", keys: ["images_have_alt", "image_alt_coverage", "vibe_empty_alt_images", "crawl_image_alt_text", "social_image_alt_coverage"], build: altText },
  { id: "lang", keys: ["html_lang", "language_attribute_body", "crawl_html_lang"], build: lang },
];
