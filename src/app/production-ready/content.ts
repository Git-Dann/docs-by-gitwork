import { ADVERTISED_CHECK_COUNT_LABEL } from "@/server/checks-registry";
import { GITWORK } from "@/lib/gitwork";

/**
 * The copy for /production-ready — THE public marketing page (§249) — in one place.
 *
 * Four things render from this module and nothing else, so they cannot drift apart:
 *
 *   /production-ready        the HTML page (page.tsx)
 *   /production-ready.md     the same page as Markdown, for LLMs and agents (formats.ts)
 *   the page's JSON-LD       Organization, WebSite, WebPage, BreadcrumbList, two Services, FAQPage
 *   /llms.txt, /llms-full.txt
 *
 * ⚠️ NOTHING HERE IS INVENTED. No testimonials, no customer logos, no "trusted by" counts,
 * no made-up metrics. The only numbers are the check count (derived from the registry via
 * ADVERTISED_CHECK_COUNT_LABEL), the company's own registration details (from GITWORK), the
 * timings the scanner itself tells visitors (seconds for the scan; minutes, up to an hour, for
 * the emailed report — capture-fields.tsx), and the date the copy was last reviewed.
 * `__tests__/production-ready-seo.test.ts` fails on any other number, and on the usual
 * fabrication patterns. A sales page for a product whose whole pitch is "we tell you the
 * truth, including what we could not establish" cannot itself embellish.
 *
 * ⚠️ There is no published price for the audit anywhere in this repo, so none is stated. If
 * one is ever agreed, put it HERE and the page, the Markdown, the JSON-LD Offer and llms.txt
 * all pick it up together.
 *
 * Keywords (research in the §249 history entry): the primary phrase is
 * "production-readiness audit", with "is my app production-ready", "AI-built / vibe-coded
 * app", "security and code review" and "launch" as the cluster. They are used where a person
 * would naturally read them — title, H1, H2s, FAQ questions — never stuffed.
 */

export const SITE_URL = "https://foundry.gitwork.co.uk";
export const PAGE_PATH = "/production-ready";
export const PAGE_URL = `${SITE_URL}${PAGE_PATH}`;
export const MARKDOWN_PATH = "/production-ready.md";
export const MARKDOWN_URL = `${SITE_URL}${MARKDOWN_PATH}`;
/** A stable link that 307s to the configured booking page (production-ready/book/route.ts). */
export const BOOK_PATH = "/production-ready/book";
export const BOOK_URL = `${SITE_URL}${BOOK_PATH}`;
export const SCAN_ANCHOR = "scan";

/**
 * The day this copy was last reviewed by a person. Shown on the page, in the Markdown and as
 * the WebPage's dateModified. Bump it when the words change — not on every deploy, which
 * would claim freshness the content does not have.
 */
export const LAST_UPDATED = "2026-12-10";

export const KEYWORDS = {
  primary: "production-readiness audit",
  cluster: [
    "is my app production-ready",
    "AI-built app audit",
    "vibe-coded app audit",
    "app security and code review",
    "pre-launch review",
    "free production-readiness scan",
  ],
} as const;

export const META = {
  /** Absolute: the root layout's "%s · Foundry" template must not be appended. */
  title: "Production-readiness audit for AI-built apps | Gitwork",
  description:
    "Book a production-readiness audit for your web or mobile app, including apps built with AI. "
    + "Gitwork, a UK studio, checks security, performance, compliance and code. Free scan first.",
  ogTitle: "Is your app production-ready? Book an audit with Gitwork",
  ogDescription:
    "A production-readiness audit for apps built fast, often with AI. Start with a free scan: "
    + "every finding comes with its evidence, and what we could not check is listed too.",
} as const;

export const CTA = {
  book: "Book an audit",
  bookLong: "Book a production-readiness audit",
  scan: "Run the free scan",
} as const;

export const BREADCRUMB = [
  { name: "Gitwork", url: GITWORK.url },
  { name: "Production-readiness audit", url: PAGE_URL },
] as const;

export const HERO = {
  eyebrow: "Production-readiness audit · UK",
  h1Lead: "Your app works on your machine.",
  h1Question: "Is it production-ready?",
  lead:
    "Gitwork audits web and mobile apps before they meet real users: the security gaps, missing "
    + "legal pages, performance and accessibility problems and fragile code that a demo never "
    + "shows. However it was built — by hand, or with AI tools such as Cursor, Lovable, Bolt, "
    + "Replit, v0 or Claude Code.",
  sub:
    "Start with the free scan on this page. Every finding comes with the evidence we found it by, "
    + "and we list what we could not establish, and why. When you want to know what it means for "
    + "your launch, book the audit.",
} as const;

export interface CoverageItem {
  title: string;
  body: string;
  /** A primary source for the claim, where the claim needs one. */
  source?: { label: string; url: string };
}

export const COVERAGE = {
  eyebrow: "What the audit covers",
  h2: "What a production-readiness audit checks",
  lead:
    "Shipped software fails in ways local development never shows you. These are the areas that "
    + "catch teams out, and every one of them can be checked before a user finds it for you.",
  items: [
    {
      title: "Security you cannot see",
      body:
        "Missing security headers, cookies without protection, exposed endpoints, secrets in "
        + "committed code, a policy that permits what it should forbid. Invisible until someone "
        + "uses it.",
      source: { label: "OWASP Top 10", url: "https://owasp.org/www-project-top-ten/" },
    },
    {
      title: "Compliance you forgot",
      body:
        "No privacy policy, no terms, no cookie consent. A blocker for app stores and enterprise "
        + "buyers and, in the UK and EU, a legal duty to tell people how their data is used.",
      source: {
        label: "ICO: the right to be informed",
        url: "https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/individual-rights/the-right-to-be-informed/",
      },
    },
    {
      title: "Performance on real devices",
      body: "It is fast on your laptop on fibre. Your users are on a phone on mobile data.",
    },
    {
      title: "Accessibility",
      body:
        "Form labels, colour contrast, focus and keyboard use, checked against the published "
        + "standard. Not a nice-to-have: in several markets it is a legal requirement.",
      source: { label: "W3C: WCAG 2 overview", url: "https://www.w3.org/WAI/standards-guidelines/wcag/" },
    },
    {
      title: "Infrastructure and monitoring",
      body:
        "No error tracking, no uptime monitoring, nothing to tell you it broke except a customer "
        + "email. Email deliverability, DNS and certificates too.",
    },
    {
      title: "Code built fast, often with AI",
      body:
        "Patterns that work in a demo and fall over in production: placeholder content, debug "
        + "settings, test credentials, missing tests and CI, risky dependencies.",
    },
  ] satisfies CoverageItem[],
} as const;

export const OFFER = {
  eyebrow: "What you get",
  h2: "The scan is free. The audit is the judgement.",
  lead:
    "Running automated checks costs us compute, so we do not hold the results back. What the audit "
    + "adds is the part that takes judgement: what your results mean for your launch, and the "
    + "order to fix them in.",
  free: {
    label: "Free, right now",
    title: "The free scan",
    items: [
      `Pulse, the engine behind it, has ${ADVERTISED_CHECK_COUNT_LABEL} automated checks; a scan of a URL runs every one that can be answered from outside`,
      "A score, and the findings that matter most, ranked worst-first",
      "The evidence behind each finding: what we actually observed",
      "What we could not establish, and why",
      "The full report by email if you want it, still free",
    ],
    note: "No account and no card. The scan and its top findings need no email either.",
  },
  audit: {
    label: "Book it",
    title: "The production-readiness audit",
    items: [
      "What the findings actually mean for your launch",
      "The order to fix them in, and why that order",
      "An implementation brief your developers, or your AI, can work straight from",
      "The full advisory tail, not just the priorities",
      "With access to your repository: the code itself, not only the live site",
      "A person from Gitwork who has shipped this before",
    ],
  },
} as const;

export const DIFFERENTIATOR = {
  eyebrow: "What makes this different",
  h2: "A scanner that admits what it does not know.",
  paragraphs: [
    "Most tools go quiet about the checks they could not run. Silence reads as a pass, so you come "
      + "away believing you were measured on everything.",
    "We list them instead. If your content is rendered by JavaScript, or a check needs your "
      + "repository, or your site sets no cookies for us to inspect, we say so, and we leave it out "
      + "of your score rather than counting it either way.",
  ],
  exampleLabel: "From a real report",
  examples: [
    ["Multi-factor authentication", "Not assessed: no authentication system was detected on this site."],
    ["iOS build configuration", "Needs a connected repository; this was a URL-only scan."],
    ["Secure cookie attributes", "Not assessed: this response set no cookies, so there are no attributes to check."],
  ] as const,
  exampleNote: "An unanswered question is not a clean bill of health.",
} as const;

export const STEPS = {
  eyebrow: "How it works",
  h2: "How the audit works",
  items: [
    ["01", "Run the free scan", "Paste your URL. No account, no card. You get a score and the worst findings in seconds, each with its evidence."],
    ["02", "Book the audit", "Pick a time to talk it through. Tell us what you are launching, and connect a repository if you want the code checked as well."],
    ["03", "Get the plan", "What matters for your launch, in the order to fix it. Do the work yourself from the brief, or ask us to do it with you."],
  ] as const,
} as const;

export const AUDIENCE = {
  eyebrow: "Who it is for",
  h2: "Who books a production-readiness audit",
  items: [
    ["Founders who built it fast", "You shipped a working product with AI tools or a small team, and now real users, payments or investors are coming."],
    ["Teams about to launch", "You want an outside read before go-live, not after the first incident or the first app store rejection."],
    ["Anyone inheriting a codebase", "You are taking on software someone else wrote and need to know what you are taking on. It is the check we run ourselves before we agree to take on a codebase."],
  ] as const,
} as const;

export interface FaqItem {
  id: string;
  q: string;
  a: string;
}

/**
 * The FAQ. Plain text on purpose: the page, the Markdown and the FAQPage JSON-LD all print
 * these exact strings, and the test asserts they match. Each answer is written to stand on
 * its own, because an answer engine quotes one answer, not the page.
 */
export const FAQ: { eyebrow: string; h2: string; items: FaqItem[] } = {
  eyebrow: "Questions",
  h2: "Production-readiness audit: questions people ask",
  items: [
    {
      id: "what-is-it",
      q: "What is a production-readiness audit?",
      a: "An outside review of whether an app is ready for real users: its security, performance, "
        + "legal and compliance pages, accessibility, infrastructure and monitoring, and the quality "
        + "of its code. Gitwork's audit starts from an automated scan with "
        + `${ADVERTISED_CHECK_COUNT_LABEL} checks and adds a person's judgement about what matters `
        + "for your launch and the order to fix it in.",
    },
    {
      id: "is-my-app-ready",
      q: "Is my AI-built or vibe-coded app production-ready?",
      a: "Nobody can honestly say without looking. Apps built quickly with AI tools such as Cursor, "
        + "Lovable, Bolt, Replit or v0 often work well in a demo while missing security headers, "
        + "legal pages, monitoring or tests. Run the free scan on this page for a first answer in "
        + "seconds, then book the audit for the full picture.",
    },
    {
      id: "what-you-get",
      q: "What do I get from the audit?",
      a: "What the findings mean for your launch, the order to fix them in and why, an "
        + "implementation brief your developers or your AI coding tool can work straight from, the "
        + "full advisory tail rather than just the priorities, and a conversation with someone from "
        + "Gitwork who has shipped this before.",
    },
    {
      id: "who-for",
      q: "Who is the audit for?",
      a: "Founders and teams about to launch a web or mobile app, especially one built quickly or "
        + "with AI tools, and anyone taking over a codebase someone else wrote.",
    },
    {
      id: "how-long",
      q: "How long does it take?",
      a: "The free scan takes seconds. The full emailed report usually arrives within a few "
        + "minutes and can take up to an hour. How long the audit takes depends on the size of the "
        + "app and whether we can see the code, so we agree that with you when you book.",
    },
    {
      id: "cost",
      q: "How much does a production-readiness audit cost?",
      a: "The scan and its report are free. The audit is paid work and we do not publish a fixed "
        + "price, because it depends on the size of the app and how much of it we can see. Booking "
        + "a call to talk it through costs nothing.",
    },
    {
      id: "free-scan",
      q: "Is the free scan really free? Do I need to sign up?",
      a: "Yes, and no. The scan, its score and its top findings need no account, no card and no "
        + "email. If you want the full report emailed to you, you give us your name, business and "
        + "email address, and that is still free.",
    },
    {
      id: "code-access",
      q: "Do you need access to my code?",
      a: "Not for the scan. It reads only what is already public: your responses, headers, HTML "
        + "and DNS. For the audit, connecting a repository lets us check considerably more, such as "
        + "secrets in committed code, dependencies, tests and CI, but that is your choice, not a "
        + "condition.",
    },
    {
      id: "safe",
      q: "Is it safe to run on a live production site?",
      a: "Yes. The scan is read-only and behaves like an ordinary visitor. It never submits a form, "
        + "never writes anything and never tries to sign in.",
    },
    {
      id: "limits",
      q: "What can the scan not tell me?",
      a: "Anything it cannot reach from outside: pages behind a login, content that only appears "
        + "after JavaScript runs, and checks that need your repository. It is not a penetration "
        + "test. Every report lists what could not be established instead of counting it as a pass.",
    },
    {
      id: "disagree",
      q: "What if I disagree with a finding?",
      a: "Tell us. Every finding ships with the evidence it was based on precisely so you can check "
        + "our working, and we would rather fix a wrong check than defend it.",
    },
    {
      id: "who-is-gitwork",
      q: "Who is behind the audit?",
      a: `Gitwork, a UK design-and-build studio. The company is ${GITWORK.legalName}, registered `
        + `in ${GITWORK.jurisdiction}, company number ${GITWORK.companyNumber}. Foundry is the `
        + "platform Gitwork runs its client work on, and Pulse is its scanning engine.",
    },
  ],
};

export const CLOSE = {
  h2: "Find out before your users do.",
  body: "Run the free scan now, or book a production-readiness audit and talk it through with us.",
} as const;

export const ABOUT = {
  line: "A UK design-and-build studio.",
  poweredBy: "Powered by Foundry",
} as const;

/** "10 December 2026" — the visible form of LAST_UPDATED. */
export function lastUpdatedLabel(iso: string = LAST_UPDATED): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}
