import type { Metadata } from "next";
import { ADVERTISED_CHECK_COUNT_LABEL } from "@/server/checks-registry";
import { GITWORK } from "@/lib/gitwork";
import { BookingLink } from "./booking-link";
import { PublicScanner } from "@/components/pulse/public-scanner";
import {
  ABOUT,
  AUDIENCE,
  CLOSE,
  COVERAGE,
  CTA,
  DIFFERENTIATOR,
  FAQ,
  HERO,
  LAST_UPDATED,
  MARKDOWN_PATH,
  META,
  OFFER,
  PAGE_PATH,
  SCAN_ANCHOR,
  STEPS,
  lastUpdatedLabel,
} from "./content";
import { jsonLdScript, productionReadyJsonLd } from "./formats";

/**
 * PUBLIC marketing page — THE one (§251). Its job is to get someone who is asking whether
 * their app (often AI-built) is ready for real users to BOOK AN AUDIT with Gitwork, with the
 * free scanner as the instant value on the way. gitwork.co.uk links here; the embeddable
 * widget (/embed/pulse) is the other door to the same scanner.
 *
 * ⚠️ NOTHING ON THIS PAGE IS INVENTED. No testimonials, no customer logos, no "trusted by"
 * counts, no made-up metrics. Every word comes from content.ts, which carries the rule and
 * the test that enforces it; this file only lays it out.
 *
 * ⚠️ It must stay STATIC (prerendered, ○ in the build's route table): fast for people, and
 * complete HTML for crawlers, most of which do not run JavaScript. Nothing here may read the
 * database at render time — that is why BookingLink resolves the configured booking URL on
 * the client, and why the JSON-LD and the Markdown twin are built from constants.
 *
 * Brand: the counted Gitwork palette from DESIGN.md, and only its TWO text colours. A third
 * would be inventing.
 */

const PAPER = "#F2EDE4";
const PANEL = "#FFFFFF";
const INK = "#1A1A1E";
const MUTED = "#6B6B6B";
const LINE = "#EAE5DC";
const ACCENT = "#6B52FF";
const DISPLAY = "var(--font-fraunces), 'Fraunces', Georgia, serif";
const SANS = "var(--font-sans), Inter, -apple-system, system-ui, sans-serif";
const MONO = "var(--font-mono), 'JetBrains Mono', ui-monospace, monospace";

export const metadata: Metadata = {
  // Absolute, so the root layout's "%s · Foundry" template is not appended. It was, and the
  // live title read "Is your app actually production-ready? · Gitwork · Foundry".
  title: { absolute: META.title },
  description: META.description,
  alternates: {
    canonical: PAGE_PATH,
    // One language, declared: en-GB plus x-default, both this page.
    languages: { "en-GB": PAGE_PATH, "x-default": PAGE_PATH },
    // The Markdown twin, per llmstxt.org.
    types: { "text/markdown": MARKDOWN_PATH },
  },
  openGraph: {
    title: META.ogTitle,
    description: META.ogDescription,
    type: "website",
    url: PAGE_PATH,
    siteName: "Gitwork",
    locale: "en_GB",
  },
  twitter: {
    card: "summary_large_image",
    title: META.ogTitle,
    description: META.ogDescription,
  },
  robots: { index: true, follow: true, "max-snippet": -1, "max-image-preview": "large" },
};

function Eyebrow({ children, color = ACCENT }: { children: React.ReactNode; color?: string }) {
  return (
    <p style={{ fontFamily: MONO, fontSize: 11, fontWeight: 700, letterSpacing: 1.6, textTransform: "uppercase", color, margin: "0 0 14px" }}>
      {children}
    </p>
  );
}

function Section({
  children,
  id,
  labelledBy,
  ground = PAPER,
  bordered = false,
}: { children: React.ReactNode; id?: string; labelledBy?: string; ground?: string; bordered?: boolean }) {
  return (
    <section
      id={id}
      aria-labelledby={labelledBy}
      style={{ background: ground, borderTop: bordered ? `1px solid ${LINE}` : undefined, padding: "clamp(56px, 9vw, 96px) 24px", scrollMarginTop: 72 }}
    >
      <div style={{ maxWidth: 1080, margin: "0 auto" }}>{children}</div>
    </section>
  );
}

function H2({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h2 id={id} style={{ fontFamily: DISPLAY, fontSize: "clamp(26px, 4.2vw, 40px)", fontWeight: 700, color: INK, lineHeight: 1.15, letterSpacing: "-0.02em", margin: "0 0 16px", textWrap: "balance" }}>
      {children}
    </h2>
  );
}

function Lead({ children }: { children: React.ReactNode }) {
  return <p style={{ fontSize: 17, color: MUTED, lineHeight: 1.65, margin: "0 0 32px", maxWidth: 640 }}>{children}</p>;
}

/** The primary call to action: book the audit. Same shape everywhere it appears. */
const PRIMARY_BUTTON: React.CSSProperties = {
  display: "inline-block", background: ACCENT, color: PANEL, fontSize: 15.5, fontWeight: 700,
  padding: "14px 26px", borderRadius: 10, textDecoration: "none", textAlign: "center",
};
const SECONDARY_BUTTON: React.CSSProperties = {
  display: "inline-block", border: `1px solid ${INK}`, color: INK, fontSize: 15.5, fontWeight: 600,
  padding: "13px 24px", borderRadius: 10, textDecoration: "none", textAlign: "center",
};

/**
 * The one place this page needs real CSS: inline styles cannot express a media query. The
 * hero wants two columns on a wide screen (copy beside the working tool), and the header's
 * "Free scan" link is dropped below 640px so the bar never wraps on a phone.
 *
 * Single column below 900px so the scanner is never squeezed: it is responsive, but a
 * ~380px column crowds its URL field and its finding rows.
 */
const PAGE_CSS = `
  .pr-hero { display: grid; gap: clamp(32px, 5vw, 56px); grid-template-columns: minmax(0, 1fr); align-items: start; }
  @media (min-width: 900px) {
    .pr-hero { grid-template-columns: minmax(0, 1fr) minmax(0, 1.05fr); gap: 48px; align-items: center; }
  }
  .pr-header-scan { display: none; }
  @media (min-width: 640px) { .pr-header-scan { display: inline-block; } }
  .pr-ctas { display: flex; flex-wrap: wrap; gap: 12px; }
  @media (max-width: 479px) { .pr-ctas > a { flex: 1 1 100%; } }
  .pr-link { color: ${INK}; text-decoration: underline; text-underline-offset: 3px; text-decoration-color: ${LINE}; }
  .pr-link:hover { text-decoration-color: ${ACCENT}; }
`;

export default function ProductionReadyPage() {
  return (
    <div style={{ background: PAPER, color: INK, fontFamily: SANS, minHeight: "100vh" }}>
      <style>{PAGE_CSS}</style>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(productionReadyJsonLd()) }} />

      <a
        href="#main-content"
        className="sr-only focus:not-sr-only"
        style={{ position: "absolute", left: 16, top: 12, zIndex: 30, background: INK, color: PAPER, padding: "8px 12px", borderRadius: 6 }}
      >
        Skip to content
      </a>

      {/* ── Header ──────────────────────────────────────────────────────────── */}
      <header
        style={{
          position: "sticky", top: 0, zIndex: 20,
          display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16,
          padding: "14px clamp(16px, 4vw, 32px)",
          background: "rgba(242,237,228,0.9)", backdropFilter: "blur(8px)",
          borderBottom: `1px solid ${LINE}`,
        }}
      >
        <a
          href={GITWORK.url}
          aria-label="Gitwork home"
          style={{ fontFamily: DISPLAY, fontWeight: 700, fontSize: 23, letterSpacing: "-0.02em", color: INK, textDecoration: "none", display: "flex", alignItems: "center", gap: 1, flexShrink: 0 }}
        >
          Gitwork<span style={{ color: ACCENT }}>.</span>
        </a>
        <nav aria-label="Page actions" style={{ display: "flex", alignItems: "center", gap: 18 }}>
          <a href={`#${SCAN_ANCHOR}`} className="pr-header-scan" style={{ fontSize: 14, fontWeight: 600, color: INK, textDecoration: "none", whiteSpace: "nowrap" }}>
            Free scan
          </a>
          <BookingLink style={{ fontSize: 14, fontWeight: 700, padding: "10px 18px", borderRadius: 10, background: INK, color: PAPER, textDecoration: "none", whiteSpace: "nowrap" }}>
            {CTA.book}
          </BookingLink>
        </nav>
      </header>

      <main id="main-content">
        {/* ── Hero: the question, the offer, then the tool. ───────────────────── */}
        <Section labelledBy="pr-title">
          <div className="pr-hero">
            <div>
              <nav aria-label="Breadcrumb" style={{ marginBottom: 18 }}>
                <ol style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexWrap: "wrap", gap: 6, fontFamily: MONO, fontSize: 11, letterSpacing: 1.2, textTransform: "uppercase", color: MUTED }}>
                  <li><a href={GITWORK.url} style={{ color: MUTED, textDecoration: "none" }}>Gitwork</a></li>
                  <li aria-hidden="true">/</li>
                  <li aria-current="page">Production-readiness audit</li>
                </ol>
              </nav>
              <Eyebrow>{HERO.eyebrow}</Eyebrow>
              {/* The phrase never splits across the hyphen. It used to do that with a
                  non-breaking hyphen (U+2011), which also meant the H1 did not contain the
                  words "production-ready" as anyone types them. nowrap does the same job and
                  keeps the ordinary hyphen. */}
              <h1 id="pr-title" style={{ fontFamily: DISPLAY, fontSize: "clamp(32px, 3.6vw, 46px)", fontWeight: 700, lineHeight: 1.08, letterSpacing: "-0.03em", margin: "0 0 20px", textWrap: "balance" }}>
                {HERO.h1Lead}<br />
                {HERO.h1Question.replace(/production-ready\?$/, "")}
                <span style={{ color: ACCENT, whiteSpace: "nowrap" }}>production-ready?</span>
              </h1>
              <p style={{ fontSize: 18.5, color: MUTED, lineHeight: 1.6, margin: "0 0 14px", maxWidth: 640 }}>{HERO.lead}</p>
              <p style={{ fontSize: 16.5, color: MUTED, lineHeight: 1.6, margin: "0 0 26px", maxWidth: 640 }}>{HERO.sub}</p>
              <div className="pr-ctas">
                <BookingLink style={PRIMARY_BUTTON}>{CTA.bookLong}</BookingLink>
                <a href={`#${SCAN_ANCHOR}`} style={SECONDARY_BUTTON}>{CTA.scan}</a>
              </div>
            </div>

            {/* The tool itself, rendered inline — not iframed. This page is on the same
                origin as the widget, so framing it bought nothing and cost a visible seam.
                /embed/pulse is for THIRD-PARTY sites. Same component, `variant="page"`. */}
            <div
              id={SCAN_ANCHOR}
              style={{
                scrollMarginTop: 88,
                background: PANEL,
                border: `1px solid ${LINE}`,
                borderRadius: 18,
                padding: "clamp(18px, 3.5vw, 28px)",
                boxShadow: "0 24px 48px -28px rgba(26,26,30,0.18)",
              }}
            >
              <h2 style={{ fontFamily: MONO, fontSize: 11, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", color: ACCENT, margin: "0 0 14px" }}>
                Free production-readiness scan
              </h2>
              <PublicScanner
                variant="page"
                defaultSource="production-ready"
                checkCountLabel={ADVERTISED_CHECK_COUNT_LABEL}
              />
            </div>
          </div>
        </Section>

        {/* ── What the audit covers ─────────────────────────────────────────────── */}
        <Section ground={PANEL} bordered labelledBy="pr-coverage">
          <Eyebrow>{COVERAGE.eyebrow}</Eyebrow>
          <H2 id="pr-coverage">{COVERAGE.h2}</H2>
          <Lead>{COVERAGE.lead}</Lead>
          <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 20, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 260px), 1fr))" }}>
            {COVERAGE.items.map((item) => (
              <li key={item.title} style={{ border: `1px solid ${LINE}`, borderRadius: 12, padding: "20px 22px", background: PAPER }}>
                <h3 style={{ fontSize: 16, fontWeight: 700, margin: "0 0 8px", color: INK }}>{item.title}</h3>
                <p style={{ fontSize: 14.5, color: MUTED, lineHeight: 1.6, margin: 0 }}>{item.body}</p>
                {"source" in item && item.source ? (
                  <p style={{ fontSize: 13, color: MUTED, lineHeight: 1.5, margin: "10px 0 0" }}>
                    Reference:{" "}
                    <a href={item.source.url} className="pr-link" rel="noopener" target="_blank">{item.source.label}</a>
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </Section>

        {/* ── The offer: free scan, then the audit ─────────────────────────────── */}
        <Section labelledBy="pr-offer">
          <Eyebrow>{OFFER.eyebrow}</Eyebrow>
          <H2 id="pr-offer">{OFFER.h2}</H2>
          <Lead>{OFFER.lead}</Lead>
          <div style={{ display: "grid", gap: 24, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 300px), 1fr))" }}>
            <article style={{ border: `1px solid ${LINE}`, borderRadius: 14, padding: "26px 26px 28px", background: PANEL }}>
              <p style={{ fontFamily: MONO, fontSize: 11, letterSpacing: 1.4, textTransform: "uppercase", color: ACCENT, margin: "0 0 4px" }}>{OFFER.free.label}</p>
              <h3 style={{ fontFamily: DISPLAY, fontSize: 24, fontWeight: 700, margin: "0 0 18px", color: INK }}>{OFFER.free.title}</h3>
              <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 11 }}>
                {OFFER.free.items.map((t) => (
                  <li key={t} style={{ display: "flex", gap: 10, fontSize: 15, color: MUTED, lineHeight: 1.55 }}>
                    <span aria-hidden="true" style={{ color: ACCENT, fontWeight: 700, flexShrink: 0 }}>✓</span>
                    <span>{t}</span>
                  </li>
                ))}
              </ul>
              <p style={{ fontSize: 13.5, color: MUTED, margin: "20px 0 18px", paddingTop: 16, borderTop: `1px solid ${LINE}` }}>
                {OFFER.free.note}
              </p>
              <a href={`#${SCAN_ANCHOR}`} style={SECONDARY_BUTTON}>{CTA.scan}</a>
            </article>

            <article style={{ border: `1px solid ${INK}`, borderRadius: 14, padding: "26px 26px 28px", background: INK, color: PAPER }}>
              <p style={{ fontFamily: MONO, fontSize: 11, letterSpacing: 1.4, textTransform: "uppercase", color: "#B9AFFF", margin: "0 0 4px" }}>{OFFER.audit.label}</p>
              <h3 style={{ fontFamily: DISPLAY, fontSize: 24, fontWeight: 700, margin: "0 0 18px", color: PAPER }}>{OFFER.audit.title}</h3>
              <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 11 }}>
                {OFFER.audit.items.map((t) => (
                  <li key={t} style={{ display: "flex", gap: 10, fontSize: 15, lineHeight: 1.55, color: "rgba(242,237,228,0.82)" }}>
                    <span aria-hidden="true" style={{ color: "#B9AFFF", fontWeight: 700, flexShrink: 0 }}>→</span>
                    <span>{t}</span>
                  </li>
                ))}
              </ul>
              <BookingLink style={{ display: "inline-block", marginTop: 22, background: PAPER, color: INK, fontSize: 15, fontWeight: 700, padding: "13px 22px", borderRadius: 10, textDecoration: "none" }}>
                {CTA.book}
              </BookingLink>
            </article>
          </div>
        </Section>

        {/* ── The differentiator ───────────────────────────────────────────────── */}
        <Section ground={PANEL} bordered labelledBy="pr-honest">
          <div style={{ display: "grid", gap: "clamp(28px, 4vw, 56px)", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 320px), 1fr))", alignItems: "start" }}>
            <div>
              <Eyebrow>{DIFFERENTIATOR.eyebrow}</Eyebrow>
              <H2 id="pr-honest">{DIFFERENTIATOR.h2}</H2>
              {DIFFERENTIATOR.paragraphs.map((p, i) => (
                <p key={i} style={{ fontSize: 17, color: MUTED, lineHeight: 1.65, margin: i === DIFFERENTIATOR.paragraphs.length - 1 ? 0 : "0 0 16px" }}>{p}</p>
              ))}
            </div>
            <figure style={{ border: `1px solid ${LINE}`, borderRadius: 14, background: PAPER, padding: "22px 24px", margin: 0 }}>
              <figcaption style={{ fontFamily: MONO, fontSize: 10.5, letterSpacing: 1.3, textTransform: "uppercase", color: MUTED, margin: "0 0 14px" }}>
                {DIFFERENTIATOR.exampleLabel}
              </figcaption>
              <dl style={{ margin: 0 }}>
                {DIFFERENTIATOR.examples.map(([label, reason]) => (
                  <div key={label} style={{ paddingBottom: 12, marginBottom: 12, borderBottom: `1px solid ${LINE}` }}>
                    <dt style={{ fontSize: 14, fontWeight: 600, margin: "0 0 3px", color: INK }}>{label}</dt>
                    <dd style={{ fontSize: 13.5, color: MUTED, lineHeight: 1.5, margin: 0 }}>{reason}</dd>
                  </div>
                ))}
              </dl>
              <p style={{ fontSize: 13, color: MUTED, margin: 0, lineHeight: 1.5 }}>{DIFFERENTIATOR.exampleNote}</p>
            </figure>
          </div>
        </Section>

        {/* ── How it works ─────────────────────────────────────────────────────── */}
        <Section labelledBy="pr-steps">
          <Eyebrow>{STEPS.eyebrow}</Eyebrow>
          <H2 id="pr-steps">{STEPS.h2}</H2>
          <ol style={{ listStyle: "none", padding: 0, display: "grid", gap: 22, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 240px), 1fr))", margin: "8px 0 0" }}>
            {STEPS.items.map(([n, title, body]) => (
              <li key={n}>
                <p aria-hidden="true" style={{ fontFamily: MONO, fontSize: 12, fontWeight: 700, color: ACCENT, letterSpacing: 1.4, margin: "0 0 10px" }}>{n}</p>
                <h3 style={{ fontSize: 17, fontWeight: 700, margin: "0 0 8px", color: INK }}>{title}</h3>
                <p style={{ fontSize: 15, color: MUTED, lineHeight: 1.6, margin: 0 }}>{body}</p>
              </li>
            ))}
          </ol>
        </Section>

        {/* ── Who it is for ────────────────────────────────────────────────────── */}
        <Section ground={PANEL} bordered labelledBy="pr-audience">
          <Eyebrow>{AUDIENCE.eyebrow}</Eyebrow>
          <H2 id="pr-audience">{AUDIENCE.h2}</H2>
          <ul style={{ listStyle: "none", padding: 0, margin: "8px 0 0", display: "grid", gap: 22, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 260px), 1fr))" }}>
            {AUDIENCE.items.map(([title, body]) => (
              <li key={title}>
                <h3 style={{ fontSize: 17, fontWeight: 700, margin: "0 0 8px", color: INK }}>{title}</h3>
                <p style={{ fontSize: 15, color: MUTED, lineHeight: 1.6, margin: 0 }}>{body}</p>
              </li>
            ))}
          </ul>
          <div className="pr-ctas" style={{ marginTop: 32 }}>
            <BookingLink style={PRIMARY_BUTTON}>{CTA.bookLong}</BookingLink>
          </div>
        </Section>

        {/* ── FAQ. Plain text, the same strings as the FAQPage JSON-LD. ─────────── */}
        <Section id="faq" labelledBy="pr-faq">
          <Eyebrow>{FAQ.eyebrow}</Eyebrow>
          <H2 id="pr-faq">{FAQ.h2}</H2>
          <div style={{ display: "grid", gap: 26, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 320px), 1fr))", marginTop: 8 }}>
            {FAQ.items.map((item) => (
              <div key={item.id} id={`faq-${item.id}`} style={{ scrollMarginTop: 88 }}>
                <h3 style={{ fontSize: 16.5, fontWeight: 700, margin: "0 0 8px", color: INK }}>{item.q}</h3>
                <p style={{ fontSize: 15, color: MUTED, lineHeight: 1.65, margin: 0 }}>{item.a}</p>
              </div>
            ))}
          </div>
        </Section>

        {/* ── Close ────────────────────────────────────────────────────────────── */}
        <Section labelledBy="pr-close">
          <div style={{ background: INK, borderRadius: 18, padding: "clamp(34px, 6vw, 60px) clamp(24px, 5vw, 56px)", textAlign: "center" }}>
            <h2 id="pr-close" style={{ fontFamily: DISPLAY, fontSize: "clamp(26px, 4.4vw, 40px)", fontWeight: 700, color: PAPER, lineHeight: 1.15, letterSpacing: "-0.02em", margin: "0 0 14px", textWrap: "balance" }}>
              {CLOSE.h2}
            </h2>
            <p style={{ fontSize: 17, color: "rgba(242,237,228,0.72)", lineHeight: 1.6, margin: "0 auto 28px", maxWidth: 520 }}>
              {CLOSE.body}
            </p>
            <div className="pr-ctas" style={{ justifyContent: "center" }}>
              <BookingLink style={{ background: PAPER, color: INK, fontSize: 15.5, fontWeight: 700, padding: "15px 30px", borderRadius: 12, textDecoration: "none", textAlign: "center" }}>
                {CTA.bookLong}
              </BookingLink>
              <a href={`#${SCAN_ANCHOR}`} style={{ border: "1px solid rgba(242,237,228,0.28)", color: PAPER, fontSize: 15.5, fontWeight: 600, padding: "15px 28px", borderRadius: 12, textDecoration: "none", textAlign: "center" }}>
                {CTA.scan}
              </a>
            </div>
          </div>
        </Section>
      </main>

      {/* ── Footer: Gitwork owns it, Foundry powers it. ──────────────────────── */}
      <footer style={{ borderTop: `1px solid ${LINE}`, padding: "36px 24px 56px", background: PAPER }}>
        <div style={{ maxWidth: 1080, margin: "0 auto", display: "flex", gap: 20, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
          <p style={{ fontSize: 14, color: MUTED, margin: 0 }}>
            © {new Date().getUTCFullYear()}{" "}
            <a href={GITWORK.url} style={{ color: INK, fontWeight: 600, textDecoration: "none" }}>{GITWORK.name}</a>
            {" "}· {ABOUT.line}
          </p>
          <p style={{ fontFamily: MONO, fontSize: 11, letterSpacing: 1.2, textTransform: "uppercase", color: MUTED, margin: 0 }}>
            {ABOUT.poweredBy}
          </p>
        </div>
        <p style={{ maxWidth: 1080, margin: "14px auto 0", fontSize: 12.5, color: MUTED, lineHeight: 1.6 }}>
          {GITWORK.legalName} · Company No. {GITWORK.companyNumber} · VAT {GITWORK.vatNumber} · Registered in {GITWORK.jurisdiction}
          {" "}· Last updated <time dateTime={LAST_UPDATED}>{lastUpdatedLabel()}</time>
        </p>
        <nav aria-label="Legal and more" style={{ maxWidth: 1080, margin: "18px auto 0", display: "flex", gap: 18, flexWrap: "wrap" }}>
          {/* Relative on purpose: next.config.ts 308s these to gitwork.co.uk, and Pulse's
              legal-page checks read the href (see portal-footer.tsx). */}
          <a href="/privacy" style={{ fontSize: 13.5, color: MUTED, textDecoration: "none" }}>Privacy</a>
          <a href="/terms" style={{ fontSize: 13.5, color: MUTED, textDecoration: "none" }}>Terms</a>
          <a href="/cookies" style={{ fontSize: 13.5, color: MUTED, textDecoration: "none" }}>Cookies</a>
          <a href={MARKDOWN_PATH} style={{ fontSize: 13.5, color: MUTED, textDecoration: "none" }}>This page as Markdown</a>
          <a href={`mailto:${GITWORK.email}`} style={{ fontSize: 13.5, color: MUTED, textDecoration: "none" }}>{GITWORK.email}</a>
          <a href={GITWORK.url} style={{ fontSize: 13.5, color: MUTED, textDecoration: "none" }}>gitwork.co.uk</a>
        </nav>
      </footer>
    </div>
  );
}
