// Screenshots for the marketplace listings (§426), taken from a local Foundry running on a
// throwaway database seeded with Demo Co, the invented demo business. Never point it at a
// database with real data in it: --seed writes to whatever DATABASE_URL names.
//
// 1. A scratch database (Postgres with pgvector) and its schema:
//      sudo -u postgres psql -c "CREATE DATABASE foundry_shots OWNER foundry"
//      sudo -u postgres psql -d foundry_shots -c "CREATE EXTENSION IF NOT EXISTS vector"
//      export DATABASE_URL=postgresql://foundry:foundry@localhost:5432/foundry_shots DIRECT_URL=$DATABASE_URL
//      npx prisma db push --skip-generate
// 2. Seed Demo Co and a reviewer who signs in with a password:
//      npx tsx scripts/marketplace-screenshots.ts --seed
// 3. Start Foundry against it (another terminal, same DATABASE_URL). The placeholder app keys
//    only make Settings → Integrations show Slack, Google and Jira as connectable, as they are in
//    production; nothing is ever sent to those services from the screenshots:
//      export AUTH_SECRET=shots AUTH_TRUST_HOST=true NEXTAUTH_URL=http://localhost:3000 \
//        SLACK_CLIENT_ID=shots SLACK_CLIENT_SECRET=shots SLACK_SIGNING_SECRET=shots \
//        AUTH_GOOGLE_BUSINESS_ID=shots AUTH_GOOGLE_BUSINESS_SECRET=shots \
//        ATLASSIAN_CLIENT_ID=shots ATLASSIAN_CLIENT_SECRET=shots
//      npx next build && npx next start
// 4. Capture (needs Playwright's Chromium; Playwright is not a dependency of this repo):
//      npx tsx scripts/marketplace-screenshots.ts --base http://localhost:3000
//    Add --only consent,connectors,support to take just those. Under `next dev` the app pages can
//    come back blank when the dev server restarts itself for memory; run against `next start`
//    (a production build) for the in-app screens.
//
// Writes PNGs into docs/marketplaces/<platform>/screenshots/ at each platform's size:
//   slack 1600×1000 · google-workspace 1280×800 · claude and chatgpt 1280×800 (reference only;
//   neither directory asks for screenshots at the time of writing, see the listing packs).

import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";

const ROOT = join(__dirname, "..");
const STATE_FILE = join(tmpdir(), "foundry-marketplace-shots.json");

export const REVIEWER = {
  email: "reviewer@demo-co.example",
  name: "Robin Reviewer",
  // Only ever used against a scratch database on this machine.
  password: "demo-co-screenshots",
};

type ShotState = { clientSlug: string; scanId: string | null };

function argValue(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

// ── seed ──────────────────────────────────────────────────────────────────

async function seed() {
  const url = process.env.DATABASE_URL ?? "";
  if (!/localhost|127\.0\.0\.1/.test(url)) {
    throw new Error("--seed only runs against a local database (DATABASE_URL on localhost).");
  }
  const { prisma } = await import("../src/lib/prisma");
  const { ensureDemoWorkspace } = await import("../src/server/platform/demo-workspace");
  const bcrypt = (await import("bcryptjs")).default;

  const user = await prisma.user.upsert({
    where: { email: REVIEWER.email },
    create: { email: REVIEWER.email, name: REVIEWER.name, passwordHash: await bcrypt.hash(REVIEWER.password, 12) },
    update: { name: REVIEWER.name, passwordHash: await bcrypt.hash(REVIEWER.password, 12) },
    select: { id: true },
  });
  const { id: workspaceId } = await ensureDemoWorkspace(user.id);
  // The consent screen needs MCP switched on for this business (§426).
  await prisma.workspace.update({ where: { id: workspaceId }, data: { mcpEnabled: true } });
  // The reviewer has accepted the current Terms, so the review banner (§425) stays out of the shots.
  const { TERMS_VERSION } = await import("../src/lib/legal");
  const acceptedAt = new Date();
  await prisma.user.update({ where: { id: user.id }, data: { termsAcceptedVersion: TERMS_VERSION, termsAcceptedAt: acceptedAt } });
  await prisma.workspace.update({
    where: { id: workspaceId },
    data: { termsAcceptedVersion: TERMS_VERSION, termsAcceptedAt: acceptedAt, termsAcceptedById: user.id },
  });

  const client = await prisma.workspaceClient.findFirst({
    where: { workspaceId, status: "ACTIVE" },
    orderBy: { createdAt: "asc" },
    select: { slug: true },
  });
  const scan = await prisma.pulseScan.findFirst({ where: { workspaceId }, select: { id: true } });
  const state: ShotState = { clientSlug: client?.slug ?? "", scanId: scan?.id ?? null };
  writeFileSync(STATE_FILE, JSON.stringify(state));
  console.log(`Seeded Demo Co (${workspaceId}). Sign in as ${REVIEWER.email} / ${REVIEWER.password}`);
  await prisma.$disconnect();
}

// ── capture ───────────────────────────────────────────────────────────────

/** The parts of Playwright this script uses (it is not a dependency, so no types). */
type Page = {
  goto(url: string, opts?: { waitUntil?: string; timeout?: number }): Promise<unknown>;
  screenshot(opts: { path: string; fullPage?: boolean }): Promise<unknown>;
  click(selector: string, opts?: { timeout?: number }): Promise<void>;
  fill(selector: string, value: string): Promise<void>;
  press(selector: string, key: string): Promise<void>;
  waitForURL(url: RegExp, opts?: { timeout?: number }): Promise<void>;
  waitForTimeout(ms: number): Promise<void>;
  setViewportSize(size: { width: number; height: number }): Promise<void>;
  evaluate(script: string): Promise<unknown>;
  setExtraHTTPHeaders(headers: Record<string, string>): Promise<void>;
  waitForSelector(selector: string, opts?: { state?: string; timeout?: number }): Promise<unknown>;
  request: {
    post(url: string, opts: { data: unknown; timeout?: number }): Promise<{ ok(): boolean; json(): Promise<unknown>; status(): number }>;
  };
};
type Browser = {
  newContext(opts: Record<string, unknown>): Promise<{ newPage(): Promise<Page>; close(): Promise<void> }>;
  close(): Promise<void>;
};
type Playwright = { chromium: { launch(opts?: Record<string, unknown>): Promise<Browser> } };

const SIZES: Record<string, { width: number; height: number }> = {
  slack: { width: 1600, height: 1000 },
  "google-workspace": { width: 1280, height: 800 },
  claude: { width: 1280, height: 800 },
  chatgpt: { width: 1280, height: 800 },
};

/** Screens that print absolute URLs (only these get the production host; sign-in must not). */
const PUBLIC_SCREENS = new Set(["connectors", "support"]);

/** Hide what only `next dev` and a signed-in browser add: the dev badge and floating buttons in the
 *  bottom corners (theme switch, help), which aren't part of the page. */
const HIDE_DEV_CHROME = `(() => {
  document.querySelectorAll("nextjs-portal").forEach((el) => el.remove());
  for (const el of Array.from(document.querySelectorAll("body *"))) {
    const cs = getComputedStyle(el);
    if (cs.position !== "fixed") continue;
    const r = el.getBoundingClientRect();
    if (r.width < 120 && r.height < 120 && r.bottom > innerHeight - 120) el.style.visibility = "hidden";
  }
})()`;

/** Which screens each listing gets. */
const PLAN: Record<string, string[]> = {
  slack: ["hq", "client", "integrations", "support"],
  "google-workspace": ["hq", "client", "document", "integrations", "pulse", "support"],
  claude: ["consent", "connectors", "hq"],
  chatgpt: ["consent", "connectors", "hq"],
};

async function capture(base: string) {
  const req = createRequire(__filename);
  let pw: Playwright;
  try {
    pw = req("playwright") as Playwright;
  } catch {
    throw new Error("Playwright isn't installed here. Install it outside the repo (npm i -g playwright) and try again.");
  }
  let state: ShotState = { clientSlug: "", scanId: null };
  try {
    state = JSON.parse(readFileSync(STATE_FILE, "utf8")) as ShotState;
  } catch {
    console.warn(`No ${STATE_FILE}: run --seed first for the client and Pulse screens.`);
  }

  const browser = await pw.chromium.launch();
  const ctx = await browser.newContext({ viewport: SIZES.slack, deviceScaleFactor: 1, colorScheme: "light", locale: "en-GB" });
  const page = await ctx.newPage();
  const done: string[] = [];
  const failed: string[] = [];

  // Sign in with the password form on /login.
  await page.goto(`${base}/login?callbackUrl=%2Fapp`, { waitUntil: "load", timeout: 180_000 });
  await page.click("text=Not at Gitwork?");
  await page.fill('input[name="email"]', REVIEWER.email);
  await page.fill('input[name="password"]', REVIEWER.password);
  // Enter in the password field submits its own form (the page has a Google form too).
  await page.press('input[name="password"]', "Enter");
  await page.waitForURL(/\/app(\/|$|\?)/, { timeout: 180_000 });

  // A document to show, made through the app's own API as the reviewer.
  const only = argValue("only")?.split(",").filter(Boolean);
  const wants = (name: string) => !only || only.includes(name);
  let documentId: string | null = null;
  const created = !wants("document") ? null : await page.request.post(`${base}/api/proposals`, {
    data: { title: "Website rebuild proposal", documentType: "PROPOSAL" },
    timeout: 180_000,
  });
  if (created?.ok()) {
    const body = (await created.json()) as { data?: { proposal?: { id?: string } }; proposal?: { id?: string } };
    documentId = body.data?.proposal?.id ?? body.proposal?.id ?? null;
  }

  // A registered client for the consent screen, as Claude or ChatGPT would register itself.
  let consentPath: string | null = null;
  const reg = !wants("consent") ? null : await page.request.post(`${base}/api/oauth/register`, {
    data: { client_name: "Claude", redirect_uris: ["https://claude.ai/api/mcp/auth_callback"], token_endpoint_auth_method: "none" },
    timeout: 180_000,
  });
  if (reg?.ok()) {
    const clientId = ((await reg.json()) as { client_id?: string }).client_id ?? "";
    const challenge = createHash("sha256").update(randomBytes(48).toString("base64url")).digest("base64url");
    consentPath = `/oauth/consent?${new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: "https://claude.ai/api/mcp/auth_callback",
      scope: "mcp",
      state: "screenshot",
      code_challenge: challenge,
      code_challenge_method: "S256",
    })}`;
  }

  const screens: Record<string, string | null> = {
    hq: "/app",
    client: state.clientSlug ? `/app/portal/${state.clientSlug}` : null,
    document: documentId ? `/app/docs/${documentId}` : null,
    integrations: "/app/settings/integrations",
    pulse: state.scanId ? `/app/pulse/${state.scanId}` : null,
    consent: consentPath,
    connectors: "/foundry/connectors",
    support: "/foundry/support",
  };

  const publicHost = argValue("public-host") ?? "foundry.gitwork.co.uk";
  // --only consent,connectors limits the run to those screens (and the folders that use them).
  for (const [platform, all] of Object.entries(PLAN)) {
    const names = only ? all.filter((n) => only.includes(n)) : all;
    const dir = join(ROOT, "docs/marketplaces", platform, "screenshots");
    mkdirSync(dir, { recursive: true });
    await page.setViewportSize(SIZES[platform]);
    let n = 0;
    for (const name of names) {
      const path = screens[name];
      if (!path) {
        failed.push(`${platform}/${name} (nothing to show: run --seed)`);
        continue;
      }
      n += 1;
      // `next dev` restarts itself when it nears its memory limit, which drops the connection
      // mid-page; wait for it and try again rather than give up on the screen.
      // Public pages print the MCP address from the request's host: show production's, not localhost.
      await page.setExtraHTTPHeaders(
        PUBLIC_SCREENS.has(name) ? { "x-forwarded-host": publicHost, "x-forwarded-proto": "https" } : {},
      );
      let lastError = "";
      for (let attempt = 1; attempt <= 4; attempt += 1) {
        try {
          await page.goto(`${base}${path}`, { waitUntil: "load", timeout: 240_000 });
          // A blank page is not a screenshot: wait for a VISIBLE heading or main area, then let
          // entrance motion and count-ups settle. `:visible` matters: Playwright waits on the
          // first match, and app pages carry a hidden mobile-header h1 ahead of the real one.
          await page.waitForSelector("h1:visible, h2:visible, main:visible", { timeout: 60_000 });
          await page.waitForTimeout(2500);
          await page.evaluate(HIDE_DEV_CHROME);
          const file = join(dir, `${String(n).padStart(2, "0")}-${name}.png`);
          await page.screenshot({ path: file });
          done.push(file.replace(`${ROOT}/`, ""));
          lastError = "";
          break;
        } catch (err) {
          lastError = err instanceof Error ? err.message.split("\n")[0] : String(err);
          await new Promise((r) => setTimeout(r, 20_000));
        }
      }
      if (lastError) failed.push(`${platform}/${name}: ${lastError}`);
    }
  }
  await ctx.close();
  await browser.close();
  console.log(`Captured ${done.length}:\n  ${done.join("\n  ")}`);
  if (failed.length) console.log(`Not captured:\n  ${failed.join("\n  ")}`);
}

async function main() {
  if (process.argv.includes("--seed")) return seed();
  return capture((argValue("base") ?? "http://localhost:3000").replace(/\/+$/, ""));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
