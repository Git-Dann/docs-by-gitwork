import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  canOpenWelcome,
  landingAfterJoin,
  offerWelcome,
  onboardingEligible,
  showMemberTour,
  tourModulesFor,
  WELCOME_PATH,
} from "@/lib/welcome";
import { welcomeSteps } from "@/lib/getting-started";

/**
 * Onboarding (CLAUDE.md §274). The rule: Gitwork and every workspace that existed before it never
 * see any of it; a business made by the sign-up or Platform → Add business does.
 */

const GITWORK = { slug: "gitwork", onboardingRequired: false };
const EXISTING = { slug: "canary", onboardingRequired: false };
const NEW = { slug: "acme", onboardingRequired: true };

describe("who is shown round", () => {
  it("the column defaults to false, so every workspace made before it, Gitwork included, is left alone", () => {
    const schema = readFileSync(join(process.cwd(), "prisma", "schema.prisma"), "utf8");
    const model = /model Workspace \{[\s\S]*?\n\}/.exec(schema)?.[0] ?? "";
    expect(model).toMatch(/\bonboardingRequired\s+Boolean\s+@default\(false\)/);
  });

  it("only a new business is eligible", () => {
    expect(onboardingEligible(NEW)).toBe(true);
    expect(onboardingEligible(EXISTING)).toBe(false);
    expect(onboardingEligible(GITWORK)).toBe(false);
    expect(onboardingEligible(null)).toBe(false);
  });

  it("Gitwork is refused even if its flag were set by hand", () => {
    const flagged = { ...GITWORK, onboardingRequired: true };
    expect(onboardingEligible(flagged)).toBe(false);
    expect(canOpenWelcome(flagged, "SUPER_ADMIN")).toBe(false);
    expect(landingAfterJoin(flagged, "SUPER_ADMIN")).toBe("/app");
    expect(showMemberTour(flagged, "DEVELOPER")).toBe(false);
  });

  it("the welcome page is for a new business's Super Admins", () => {
    expect(canOpenWelcome(NEW, "SUPER_ADMIN")).toBe(true);
    expect(canOpenWelcome(NEW, "ADMIN")).toBe(false);
    expect(canOpenWelcome(EXISTING, "SUPER_ADMIN")).toBe(false);
    expect(canOpenWelcome(GITWORK, "SUPER_ADMIN")).toBe(false);
  });

  it("HQ stops offering it once it is completed or skipped", () => {
    expect(offerWelcome(NEW, "SUPER_ADMIN")).toBe(true);
    expect(offerWelcome({ ...NEW, onboardingCompletedAt: new Date() }, "SUPER_ADMIN")).toBe(false);
    expect(offerWelcome({ ...NEW, onboardingDismissedAt: new Date() }, "SUPER_ADMIN")).toBe(false);
  });

  it("an owner joining a new business lands on the welcome page; everyone else on HQ", () => {
    expect(landingAfterJoin(NEW, "SUPER_ADMIN")).toBe(WELCOME_PATH);
    expect(landingAfterJoin(NEW, "DEVELOPER")).toBe("/app");
    expect(landingAfterJoin(EXISTING, "SUPER_ADMIN")).toBe("/app");
    expect(landingAfterJoin(GITWORK, "SUPER_ADMIN")).toBe("/app");
  });

  it("the member panel is for people who joined a new business, not its owners, never Gitwork", () => {
    expect(showMemberTour(NEW, "DEVELOPER")).toBe(true);
    expect(showMemberTour(NEW, "ADMIN")).toBe(true);
    expect(showMemberTour(NEW, "SUPER_ADMIN")).toBe(false);
    expect(showMemberTour(EXISTING, "DEVELOPER")).toBe(false);
    expect(showMemberTour(GITWORK, "DEVELOPER")).toBe(false);
  });
});

describe("what a member can see", () => {
  it("lists only modules the business has and the person holds", () => {
    const ids = tourModulesFor({ role: "DEVELOPER", permissions: ["clients"], workspaceModules: ["clients", "proposals"] }).map((m) => m.id);
    expect(ids).toContain("clients");
    expect(ids).not.toContain("proposals");
    expect(ids).not.toContain("pulse");
  });

  it("gives an Admin everything the business has, and nothing it doesn't", () => {
    const ids = tourModulesFor({ role: "ADMIN", permissions: [], workspaceModules: ["clients", "proposals"] }).map((m) => m.id);
    expect(ids).toEqual(["clients", "proposals"]);
  });

  it("gives a guest with nothing switched on nothing", () => {
    expect(tourModulesFor({ role: "GUEST", permissions: [], workspaceModules: ["clients", "proposals"] })).toEqual([]);
  });
});

describe("the six welcome steps", () => {
  const empty = { isHome: false, hasLogo: false, otherPeople: 0, pendingInvites: 0, hasAiKey: false, clients: 0 };
  it("start with only the welcome done", () => {
    const steps = welcomeSteps(empty);
    expect(steps.map((s) => s.id)).toEqual(["welcome", "branding", "team", "tools", "ai", "client"]);
    expect(steps.filter((s) => s.done).map((s) => s.id)).toEqual(["welcome"]);
  });
  it("read each step from the facts", () => {
    const steps = welcomeSteps({ ...empty, hasLogo: true, pendingInvites: 1, toolsConnected: true, hasAiKey: true, clients: 1 });
    expect(steps.every((s) => s.done)).toBe(true);
  });
});
