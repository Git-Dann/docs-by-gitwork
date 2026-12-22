/**
 * The first-run checklist a new business sees on HQ (multi-tenant Phase 3). Pure, so the
 * route and the tests agree on what "done" means.
 */

import { parseWorkspaceBranding } from "@/lib/workspace-branding";

export interface GettingStartedFacts {
  isHome: boolean;
  /** The business has put its own face on Foundry: a logo, or its name (§271). */
  hasLogo: boolean;
  otherPeople: number;
  pendingInvites: number;
  hasAiKey: boolean;
  clients: number;
  /**
   * A connected tool: Slack for the business, or Google for anyone in it (§274). Optional so the
   * HQ checklist, which predates it, is unchanged.
   */
  toolsConnected?: boolean;
}

export interface GettingStartedStep {
  id: "logo" | "people" | "ai" | "client";
  label: string;
  href: string;
  done: boolean;
}

export function gettingStartedSteps(f: GettingStartedFacts): GettingStartedStep[] {
  return [
    { id: "logo", label: "Add your logo and name", href: "/app/settings/general", done: f.hasLogo },
    { id: "people", label: "Invite your team", href: "/app/settings/team", done: f.otherPeople > 0 || f.pendingInvites > 0 },
    { id: "ai", label: "Add an AI key", href: "/app/settings/integrations", done: f.hasAiKey },
    { id: "client", label: "Add your first client", href: "/app/portal", done: f.clients > 0 },
  ];
}

/** Shown to a new business until every step is done. Gitwork never sees it. */
export function showGettingStarted(f: GettingStartedFacts): boolean {
  return !f.isHome && gettingStartedSteps(f).some((s) => !s.done);
}

/**
 * Has the business branded its workspace? A logo of any kind or a business name of its own
 * counts (§271). Reads the stored JSON, so a value the parser would drop does not count.
 */
export function hasOwnBranding(stored: unknown): boolean {
  const b = parseWorkspaceBranding(stored);
  return Boolean(
    b.brandLogoUrl?.trim() ||
      b.logoLightUrl?.trim() ||
      b.markUrl?.trim() ||
      b.companyName?.trim(),
  );
}

/**
 * The six steps of /app/welcome (CLAUDE.md §274), each done or not from real data. The first
 * four HQ steps are reused as they are, so the two lists can never disagree about "done".
 */
export type WelcomeStepId = "welcome" | "branding" | "team" | "tools" | "ai" | "client";

export interface WelcomeStep {
  id: WelcomeStepId;
  title: string;
  done: boolean;
}

export function welcomeSteps(f: GettingStartedFacts): WelcomeStep[] {
  const hq = new Map(gettingStartedSteps(f).map((s) => [s.id, s.done]));
  return [
    // Done by being here: whoever can open the page has signed in to their business.
    { id: "welcome", title: "Welcome", done: true },
    { id: "branding", title: "Your brand", done: hq.get("logo") === true },
    { id: "team", title: "Invite your team", done: hq.get("people") === true },
    { id: "tools", title: "Connect your tools", done: f.toolsConnected === true },
    { id: "ai", title: "Turn on AI", done: hq.get("ai") === true },
    { id: "client", title: "Your first client", done: hq.get("client") === true },
  ];
}

/**
 * HQ's "Getting set up" checklist (CLAUDE.md §424): what a business does in its first week.
 * It replaces the four-step checklist above on HQ (that list still feeds the welcome page). Shown
 * to the business's Admins until every step is done or someone dismisses it; never to Gitwork.
 * A step for a product the business doesn't have is left out rather than shown undoable.
 */
export interface SetupFacts {
  isHome: boolean;
  dismissed: boolean;
  hasLogo: boolean;
  otherPeople: number;
  pendingInvites: number;
  slackConnected: boolean;
  /** Anyone in the business has connected Google. */
  googleConnected: boolean;
  clients: number;
  documents: number;
  /** The business has Portal (clients) and Docs (documents). */
  hasClientsModule: boolean;
  hasDocsModule: boolean;
}

export type SetupStepId = "team" | "slack" | "google" | "client" | "document" | "branding";

export interface SetupStep {
  id: SetupStepId;
  label: string;
  href: string;
  done: boolean;
}

export function setupSteps(f: SetupFacts): SetupStep[] {
  const steps: (SetupStep | null)[] = [
    { id: "team", label: "Invite your team", href: "/app/settings/people", done: f.otherPeople > 0 || f.pendingInvites > 0 },
    { id: "slack", label: "Connect Slack", href: "/app/settings/integrations#connection-slack", done: f.slackConnected },
    { id: "google", label: "Connect Google", href: "/app/settings/integrations#connection-google", done: f.googleConnected },
    f.hasClientsModule ? { id: "client", label: "Add your first client", href: "/app/portal", done: f.clients > 0 } : null,
    f.hasDocsModule ? { id: "document", label: "Create your first document", href: "/app/docs", done: f.documents > 0 } : null,
    { id: "branding", label: "Set your branding", href: "/app/settings/general", done: f.hasLogo },
  ];
  return steps.filter((s): s is SetupStep => s !== null);
}

export function showSetupChecklist(f: SetupFacts): boolean {
  return !f.isHome && !f.dismissed && setupSteps(f).some((s) => !s.done);
}
