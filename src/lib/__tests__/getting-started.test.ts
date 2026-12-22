import { describe, expect, it } from "vitest";
import { gettingStartedSteps, showGettingStarted } from "@/lib/getting-started";

const empty = { isHome: false, hasLogo: false, otherPeople: 0, pendingInvites: 0, hasAiKey: false, clients: 0 };

describe("the new-business checklist", () => {
  it("shows a new business every step as to do", () => {
    expect(showGettingStarted(empty)).toBe(true);
    expect(gettingStartedSteps(empty).every((s) => !s.done)).toBe(true);
  });
  it("counts a pending invite as inviting the team", () => {
    expect(gettingStartedSteps({ ...empty, pendingInvites: 1 }).find((s) => s.id === "people")?.done).toBe(true);
  });
  it("disappears once every step is done", () => {
    expect(showGettingStarted({ ...empty, hasLogo: true, otherPeople: 2, hasAiKey: true, clients: 1 })).toBe(false);
  });
  it("is never shown to Gitwork", () => {
    expect(showGettingStarted({ ...empty, isHome: true })).toBe(false);
  });
});

import { setupSteps, showSetupChecklist, type SetupFacts } from "@/lib/getting-started";

describe("HQ's Getting set up checklist (§424)", () => {
  const fresh: SetupFacts = {
    isHome: false,
    dismissed: false,
    hasLogo: false,
    otherPeople: 0,
    pendingInvites: 0,
    slackConnected: false,
    googleConnected: false,
    clients: 0,
    documents: 0,
    hasClientsModule: true,
    hasDocsModule: true,
  };
  const allDone: SetupFacts = { ...fresh, hasLogo: true, otherPeople: 1, slackConnected: true, googleConnected: true, clients: 1, documents: 1 };

  it("has the six first-week steps, all to do for a new business", () => {
    expect(setupSteps(fresh).map((s) => s.id)).toEqual(["team", "slack", "google", "client", "document", "branding"]);
    expect(setupSteps(fresh).every((s) => !s.done)).toBe(true);
    expect(showSetupChecklist(fresh)).toBe(true);
  });
  it("marks each step done from real facts", () => {
    expect(setupSteps(allDone).every((s) => s.done)).toBe(true);
    expect(setupSteps({ ...fresh, pendingInvites: 1 }).find((s) => s.id === "team")?.done).toBe(true);
  });
  it("disappears once done, or once dismissed", () => {
    expect(showSetupChecklist(allDone)).toBe(false);
    expect(showSetupChecklist({ ...fresh, dismissed: true })).toBe(false);
  });
  it("leaves out a step for a product the business doesn't have", () => {
    const ids = setupSteps({ ...fresh, hasClientsModule: false, hasDocsModule: false }).map((s) => s.id);
    expect(ids).toEqual(["team", "slack", "google", "branding"]);
  });
  it("is never shown to Gitwork", () => {
    expect(showSetupChecklist({ ...fresh, isHome: true })).toBe(false);
  });
});
