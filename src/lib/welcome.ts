/**
 * Who is shown round, and what they are shown (CLAUDE.md §274). Pure, so the pages, the API and
 * the tests agree.
 *
 * ⚠️ The one rule everything here follows: a workspace that existed before onboarding, Gitwork
 * above all, never sees any of it. `Workspace.onboardingRequired` defaults to false, so every
 * existing row is false the moment the column lands; only createBusinessWorkspace (the public
 * sign-up and Platform → Add business) sets it true. Gitwork is refused by slug as well, so even
 * a hand-edited flag cannot show Gitwork a welcome page.
 */

import { hasModuleAccess } from "@/server/auth/module-gate";
import { isGitworkSlug } from "@/lib/workspace-identity";
import { workspaceHasModule } from "@/lib/workspace-modules";
import { CARE_UI_VISIBLE } from "@/lib/care-links";
import { isAtLeast, isSuperAdmin } from "@/types/auth";

export const WELCOME_PATH = "/app/welcome";

/** What a sample client's name starts with, so it can't be mistaken for a real one. */
export const SAMPLE_PREFIX = "Sample · ";

export interface OnboardingWorkspace {
  slug: string;
  onboardingRequired: boolean;
  onboardingCompletedAt?: Date | string | null;
  onboardingDismissedAt?: Date | string | null;
}

/** Is this business one that gets onboarding at all? */
export function onboardingEligible(ws: OnboardingWorkspace | null | undefined): boolean {
  return !!ws && ws.onboardingRequired === true && !isGitworkSlug(ws.slug);
}

/** May this person open /app/welcome? The business's owners (Super Admins) only. */
export function canOpenWelcome(ws: OnboardingWorkspace | null | undefined, role: string | null | undefined): boolean {
  return onboardingEligible(ws) && isSuperAdmin(role ?? "");
}

/** Has the owner finished with the welcome page, by completing it or skipping it? */
export function onboardingSettled(ws: OnboardingWorkspace): boolean {
  return !!ws.onboardingCompletedAt || !!ws.onboardingDismissedAt;
}

/** Does HQ offer "Finish setting up", and does signing in land on the welcome page? */
export function offerWelcome(ws: OnboardingWorkspace | null | undefined, role: string | null | undefined): boolean {
  return canOpenWelcome(ws, role) && !onboardingSettled(ws!);
}

/**
 * Where an invited person goes once their account is made: the welcome page for the owner of a
 * new business who hasn't finished with it, HQ for everyone else (always HQ for Gitwork).
 */
export function landingAfterJoin(ws: OnboardingWorkspace | null | undefined, role: string | null | undefined): string {
  return offerWelcome(ws, role) ? WELCOME_PATH : "/app";
}

/**
 * The one-time "What you can see" panel on HQ: for people who joined a new business, not its
 * owners (they have the welcome page). Dismissal is per browser (localStorage).
 */
export function showMemberTour(ws: OnboardingWorkspace | null | undefined, role: string | null | undefined): boolean {
  return onboardingEligible(ws) && !!role && !isSuperAdmin(role);
}

export interface TourModule {
  id: string;
  label: string;
  href: string;
  line: string;
}

/** The products a member might be given, in the order the sidebar shows them. */
const TOUR: readonly TourModule[] = [
  { id: "clients", label: "Portal", href: "/app/portal", line: "Your clients, their projects, tasks and wikis." },
  { id: "proposals", label: "Docs", href: "/app/docs", line: "Proposals, contracts and documents, shared and signed online." },
  { id: "support", label: "Care", href: "/app/care", line: "Client support conversations and reports." },
  { id: "codeclear", label: "Staff", href: "/app/staff", line: "The people in the business and who is working on what." },
  { id: "backstage", label: "Backstage", href: "/app/backstage", line: "Book leave and log expenses." },
  { id: "handbook", label: "Handbook", href: "/app/handbook", line: "How the business works, written down." },
  { id: "pulse", label: "Pulse", href: "/app/pulse", line: "Health checks on the products you build." },
];

/**
 * What this person can open: the business must have the module, and the person must hold it
 * (an Admin holds everything their business has).
 */
export function tourModulesFor(input: {
  role: string;
  permissions: readonly string[];
  workspaceModules: readonly string[] | null | undefined;
}): TourModule[] {
  return TOUR.filter(
    (m) =>
      (CARE_UI_VISIBLE || m.id !== "support") &&
      workspaceHasModule(m.id, input.workspaceModules ?? null) &&
      (isAtLeast(input.role, "ADMIN") || hasModuleAccess(m.href, [...input.permissions], input.role)),
  );
}
