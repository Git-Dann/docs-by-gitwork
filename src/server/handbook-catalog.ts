import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { estimateReadMinutes } from "@/lib/handbook";
import { deriveKeywords } from "@/server/handbook-search";
import { HANDBOOK_BODIES } from "@/server/handbook-bodies";
import shipped from "@/server/handbook-shipped.json";

// ── Built-in Handbook seed ───────────────────────────────────────────────────────
// The articles Gitwork's Handbook starts with: titles, sections and tags here, the text in
// handbook-bodies.ts. Seeded from bootstrap.ts, for the Gitwork workspace only.
//
// To change a built-in article: edit it, bump HANDBOOK_SEED_VERSION, run `npm run handbook:shipped`.
// The next deploy updates it, unless somebody has edited that article in the app: their version
// is kept (§488). handbook-shipped.json remembers the fingerprint of every article each version
// shipped, which is how "edited" is told from "untouched".

// v1 = initial skeletons; v2 = fleshed-out articles; v3 = language guides, hidden search keywords;
// v4 = infographic-style content; v5 = Using Pulse; v6 = every article rewritten
// with checked figures and sources, and nine new ones (§488).
export const HANDBOOK_SEED_VERSION = 10;

export interface SeedArticle {
  slug: string;
  title: string;
  category: string;
  summary: string;
  tags: string[];
  /** Optional extra hidden search terms; related ones are derived from the title, section and tags. */
  keywords?: string[];
  featured?: boolean;
}

export const HANDBOOK_SEED: SeedArticle[] = [
  // ── Getting Started ──────────────────────────────────────────────────────────
  {
    slug: "welcome-how-we-work",
    title: "Welcome to Gitwork: how we work",
    category: "Getting Started",
    summary: "How we work, what we expect of each other, and where everything is. Start here.",
    tags: ["culture", "principles", "onboarding"],
    featured: true,
  },
  {
    slug: "first-week-checklist",
    title: "Your first week",
    category: "Getting Started",
    summary: "From no access to your first change live, day by day.",
    tags: ["onboarding", "checklist", "setup"],
  },
  {
    slug: "local-environment-setup",
    title: "Setting up your computer",
    category: "Getting Started",
    summary: "Get Foundry running on your own machine, with the errors people hit and how to fix them.",
    tags: ["setup", "environment", "local-dev"],
  },

  // ── Standards ────────────────────────────────────────────────────────────────
  {
    slug: "code-style-and-conventions",
    title: "Code style and conventions",
    category: "Standards",
    summary: "Where things go, what to call them, and what to reuse before you write your own.",
    tags: ["typescript", "style", "conventions"],
    featured: true,
  },
  {
    slug: "definition-of-done",
    title: "Definition of done",
    category: "Standards",
    summary: "What has to be true before you say something's finished.",
    tags: ["quality", "process", "checklist"],
  },
  {
    slug: "testing-strategy",
    title: "Testing: what to test and how",
    category: "Standards",
    summary: "Which tests are worth writing, how to stop them being flaky, and what coverage does and doesn't tell you.",
    tags: ["testing", "quality"],
  },
  {
    slug: "writing-great-pull-requests",
    title: "Writing great pull requests",
    category: "Standards",
    summary: "Keep them small and explain why. What the research says about size, and what to put in the description.",
    tags: ["pull-requests", "review", "collaboration"],
  },
  {
    slug: "code-review-standards",
    title: "Code review standards",
    category: "Standards",
    summary: "How fast, how thorough, what to look for first, and how to say it.",
    tags: ["review", "quality", "collaboration"],
  },
  {
    slug: "writing-ui-copy-and-docs",
    title: "Writing UI copy and docs",
    category: "Standards",
    summary: "Words people understand first time: buttons, errors, empty screens and documentation.",
    tags: ["writing", "ux"],
  },

  // ── Git & Workflow ─────────────────────────────────────────────────────────────
  {
    slug: "branching-and-commits",
    title: "Branches and commits",
    category: "Git & Workflow",
    summary: "Naming, commit messages, and why every merge is squashed.",
    tags: ["git", "commits", "conventions"],
  },
  {
    slug: "keeping-a-branch-in-sync",
    title: "Keeping a branch in sync",
    category: "Git & Workflow",
    summary: "Rebase onto main, a little and often, and sort out conflicts without losing work.",
    tags: ["git", "rebase", "workflow"],
  },
  {
    slug: "git-hygiene-and-repo-health",
    title: "Git hygiene and repo health",
    category: "Git & Workflow",
    summary: "Clearing out old branches and worktrees safely, getting lost work back, and fixing a broken repo.",
    tags: ["git", "maintenance", "hygiene"],
  },

  // ── Release & Deploys ──────────────────────────────────────────────────────────
  {
    slug: "release-process",
    title: "Our release process: staging, QA, production",
    category: "Release & Deploys",
    summary: "The checks a client's change passes before it goes live, and how Foundry's differ.",
    tags: ["release", "qa", "process"],
    featured: true,
  },
  {
    slug: "deploying-foundry",
    title: "Deploying Foundry",
    category: "Release & Deploys",
    summary: "What happens after a push to main, how long it takes, and how to undo it.",
    tags: ["deploy", "ci-cd", "infrastructure"],
  },
  {
    slug: "database-changes-prisma-footgun",
    title: "Database changes and the Prisma trap",
    category: "Release & Deploys",
    summary: "What the deploy will refuse, how to change a table safely, and what to do when it's stuck.",
    tags: ["prisma", "database", "schema", "gotcha"],
  },
  {
    slug: "monitoring-and-backups",
    title: "Monitoring and backups",
    category: "Release & Deploys",
    summary: "Alerts worth having, how Foundry is watched, and backups you've actually restored.",
    tags: ["monitoring", "backups"],
  },

  // ── Frontend ─────────────────────────────────────────────────────────────────
  {
    slug: "frontend-standards",
    title: "Frontend standards",
    category: "Frontend",
    summary: "Loading data, the four states every screen needs, forms, and when not to use an effect.",
    tags: ["react", "nextjs", "frontend"],
  },
  {
    slug: "building-on-the-design-system",
    title: "Building on the design system",
    category: "Design System",
    summary: "Colours, type, spacing and the parts to reuse, with the contrast figures.",
    tags: ["design-system", "ui", "brand"],
    featured: true,
  },
  {
    slug: "responsive-and-mobile-standards",
    title: "Responsive and mobile standards",
    category: "Frontend",
    summary: "The widths to check, the sizes to hit, and the fixes for the usual breakages.",
    tags: ["responsive", "mobile", "css"],
  },
  {
    slug: "accessibility",
    title: "Accessibility",
    category: "Frontend",
    summary: "The figures to hit, the six failures behind most problems, and how to test for them.",
    tags: ["accessibility", "ui"],
  },
  {
    slug: "web-performance",
    title: "Web performance",
    category: "Frontend",
    summary: "The three numbers Google measures, what usually makes a page slow, and how to prove you fixed it.",
    tags: ["performance", "ui"],
  },

  // ── Backend ─────────────────────────────────────────────────────────────────
  {
    slug: "api-route-conventions",
    title: "API route conventions",
    category: "Backend",
    summary: "The shape of every route, which status code to send, and the checks nobody should skip.",
    tags: ["api", "backend", "conventions"],
  },
  {
    slug: "data-and-prisma-conventions",
    title: "Data and Prisma conventions",
    category: "Backend",
    summary: "Keeping businesses apart, asking for less, and saving things safely.",
    tags: ["prisma", "database", "backend"],
  },
  {
    slug: "working-with-ai-providers",
    title: "Working with AI providers",
    category: "Backend",
    summary: "Which model to use, what it costs, and what to do about slow, wrong or unsafe answers.",
    tags: ["ai", "anthropic", "backend"],
  },
  {
    slug: "webhooks-and-integrations",
    title: "Webhooks and integrations",
    category: "Backend",
    summary: "Receiving and sending safely: signatures, retries, duplicates and time limits.",
    tags: ["integrations", "api"],
  },

  // ── Security ─────────────────────────────────────────────────────────────────
  {
    slug: "security-baseline",
    title: "Security baseline",
    category: "Security",
    summary: "The checks on every change, and what the most common attacks look like in our code.",
    tags: ["security", "auth", "baseline"],
    featured: true,
  },
  {
    slug: "handling-secrets-and-credentials",
    title: "Handling secrets and credentials",
    category: "Security",
    summary: "Where keys live, how to share one, and what to do in the first minutes after a leak.",
    tags: ["security", "secrets", "credentials"],
  },
  {
    slug: "data-protection-and-privacy",
    title: "Data protection and privacy",
    category: "Security",
    summary: "What UK law asks of us, the deadlines, and what it means in the code.",
    tags: ["privacy", "gdpr"],
  },
  {
    slug: "dependencies-and-supply-chain",
    title: "Dependencies and supply-chain attacks",
    category: "Security",
    summary: "Choosing packages, installing them safely, support dates, and what to do if one's hijacked.",
    tags: ["dependencies", "security"],
  },

  // ── Process ────────────────────────────────────────────────────────────────────
  {
    slug: "standups-and-communication",
    title: "Standups and communication",
    category: "Process",
    summary: "What to post each day, when to have a meeting, and how to tell a client bad news.",
    tags: ["communication", "standups", "process"],
  },
  {
    slug: "scoping-and-estimation",
    title: "Scoping and estimating",
    category: "Process",
    summary: "Turning a vague request into a plan, a range and a price you can stand behind.",
    tags: ["estimation", "scoping", "planning"],
  },
  {
    slug: "using-ai-coding-tools",
    title: "Using AI coding tools",
    category: "Process",
    summary: "Where they help, where they don't, and how to check what they wrote.",
    tags: ["ai", "tools"],
  },

  // ── Playbooks ──────────────────────────────────────────────────────────────────
  {
    slug: "incident-response",
    title: "When production breaks",
    category: "Playbooks",
    summary: "What to do in the first five minutes, who to tell, and what to write down afterwards.",
    tags: ["incident", "production", "playbook"],
  },
  {
    slug: "using-pulse",
    title: "Using Pulse: what to work on, and picking up a product",
    category: "Playbooks",
    summary: "How to find your next job, fix it, prove it is fixed, and learn a product you have never seen.",
    tags: ["pulse", "handover", "quality", "playbook"],
    keywords: ["scan", "findings", "to do", "audit", "fix kit", "journeys", "deploy gate", "sbom"],
  },
  {
    slug: "client-handover-checklist",
    title: "Client handover checklist",
    category: "Playbooks",
    summary: "Everything a client needs to run it without us, and proof that it works.",
    tags: ["handover", "client", "playbook"],
  },

  // ── Languages ────────────────────────────────────────────────────────────────
  {
    slug: "language-typescript",
    title: "TypeScript",
    category: "Languages",
    summary: "Be exact at the edges, never use any, and make wrong states impossible.",
    tags: ["typescript", "language", "types"],
    keywords: ["ts", "tsx", "generics", "zod", "type-safety", "javascript"],
    featured: true,
  },
  {
    slug: "language-javascript-node",
    title: "JavaScript and Node",
    category: "Languages",
    summary: "Doing things at once, the small traps, and what Node already has built in.",
    tags: ["javascript", "node", "language", "async"],
    keywords: ["js", "nodejs", "promises", "npm", "esm", "runtime", "typescript"],
  },
  {
    slug: "language-swift-ios",
    title: "Swift and SwiftUI for iOS",
    category: "Languages",
    summary: "How we build for iPhone, the dates Apple has set, and getting through review.",
    tags: ["swift", "swiftui", "ios", "mobile", "language"],
    keywords: ["apple", "xcode", "iphone", "app", "foundry", "async await"],
  },
  {
    slug: "language-sql",
    title: "SQL and queries",
    category: "Languages",
    summary: "Reading a plan, choosing an index, and changing live data without a disaster.",
    tags: ["sql", "postgres", "database", "language", "query"],
    keywords: ["prisma", "join", "index", "query", "pgvector", "performance"],
  },
  {
    slug: "language-css-tailwind",
    title: "CSS and Tailwind",
    category: "Languages",
    summary: "Tokens, layers, what cn() does and doesn't do, and what browsers support now.",
    tags: ["css", "tailwind", "styling", "language", "frontend"],
    keywords: ["design system", "responsive", "dark mode", "layout", "tokens", "utility"],
  },
  {
    slug: "language-bash-shell",
    title: "Bash and shell scripts",
    category: "Languages",
    summary: "Safe defaults, what they miss, and when to switch to TypeScript.",
    tags: ["bash", "shell", "scripting", "language", "cli"],
    keywords: ["sh", "zsh", "terminal", "cron", "deploy", "script", "automation"],
  },
];

type Fingerprinted = Pick<SeedArticle, "title" | "summary" | "category" | "tags"> & { content: string };

/** Identifies an article's text. Two articles match only when everything a reader sees matches. */
export function handbookFingerprint(a: Fingerprinted): string {
  return createHash("sha256")
    .update(JSON.stringify([a.title, a.summary, a.category, a.tags, a.content]))
    .digest("hex")
    .slice(0, 16);
}

/**
 * version → slug → fingerprint, for every version of the seed that has shipped. The "-first" keys
 * are the text a version first went out with, for articles changed later without a version bump:
 * live has the first text, and without it here an article nobody edited would be kept for good.
 */
export const HANDBOOK_SHIPPED: Record<string, Record<string, string>> = shipped;

/** True when this is exactly the text some version of Foundry shipped, so nobody has edited it. */
export function isShippedText(slug: string, article: Fingerprinted): boolean {
  const print = handbookFingerprint(article);
  return Object.values(HANDBOOK_SHIPPED).some((version) => version[slug] === print);
}

/**
 * Seed / refresh the built-in articles. Runs only when the workspace's `handbookSeedVersion` is
 * behind, so it is safe on every boot. For each article: create it if it has never been here,
 * refresh it if it still reads exactly as shipped, and otherwise leave it alone, because someone
 * edited it, or deleted it on purpose. Status, order, pins and view counts are never touched.
 */
export async function seedHandbookArticles(workspaceId: string): Promise<number> {
  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { handbookSeedVersion: true },
  });
  const from = workspace?.handbookSeedVersion ?? 0;
  if (from >= HANDBOOK_SEED_VERSION) return 0;

  const now = new Date();
  let written = 0;
  for (const [i, a] of HANDBOOK_SEED.entries()) {
    const content = HANDBOOK_BODIES[a.slug];
    const text = {
      title: a.title,
      summary: a.summary,
      category: a.category,
      content,
      tags: a.tags,
      keywords: deriveKeywords({ title: a.title, category: a.category, tags: a.tags, explicit: a.keywords }),
      readMinutes: estimateReadMinutes(content),
    };
    const existing = await prisma.handbookArticle.findUnique({
      where: { slug: a.slug },
      select: { id: true, workspaceId: true, title: true, summary: true, category: true, content: true, tags: true },
    });

    if (!existing) {
      // It came with an earlier version and isn't here now: an Admin deleted it. Leave it deleted.
      if (HANDBOOK_SHIPPED[from]?.[a.slug]) continue;
      await prisma.handbookArticle.create({
        data: {
          ...text,
          workspaceId,
          slug: a.slug,
          status: "PUBLISHED",
          featured: a.featured ?? false,
          orderKey: i,
          publishedAt: now,
        },
      });
    } else {
      // Slugs are unique across every business, so this could be somebody else's article.
      if (existing.workspaceId !== workspaceId || !isShippedText(a.slug, existing)) continue;
      // Nobody wrote on it, so nobody is its author: pinning used to record one (§488).
      await prisma.handbookArticle.update({ where: { id: existing.id }, data: { ...text, authorId: null } });
    }
    written += 1;
  }

  await prisma.workspace.update({
    where: { id: workspaceId },
    data: { handbookSeedVersion: HANDBOOK_SEED_VERSION },
  });
  return written;
}
