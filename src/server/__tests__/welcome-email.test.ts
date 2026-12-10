import { describe, expect, it } from "vitest";
import { renderWelcomeEmail } from "@/server/welcome-email";
import { workspaceIdentity } from "@/lib/workspace-identity";
import { parseWorkspaceBranding } from "@/lib/workspace-branding";

/** The welcome email (§274) wears the new business's own identity, and names the trial. */

const NOW = new Date("2026-12-10T12:00:00Z");
const identity = workspaceIdentity({
  slug: "acme",
  name: "Acme Studio",
  branding: parseWorkspaceBranding({ companyName: "Acme Studio", markUrl: "https://cdn.acme.test/mark.png", emailFooter: "Acme Studio Ltd, Leeds" }),
});

describe("renderWelcomeEmail", () => {
  it("is the business's own, with the steps, the link and the trial", () => {
    const mail = renderWelcomeEmail({
      identity,
      firstName: "Ada",
      actionUrl: "https://foundry.test/app/welcome",
      actionLabel: "Open the welcome page",
      trialEndsAt: new Date("2026-12-24T12:00:00Z"),
      appOrigin: "https://foundry.test",
      now: NOW,
    });
    expect(mail.subject).toContain("Acme Studio");
    expect(mail.text).toContain("Hi Ada,");
    expect(mail.text).toContain("https://foundry.test/app/welcome");
    expect(mail.text).toContain("14 days, until 24 December 2026");
    expect(mail.html).toContain("https://cdn.acme.test/mark.png");
    expect(mail.html).toContain("Acme Studio Ltd, Leeds");
    expect(mail.html).not.toMatch(/Gitwork/);
    expect(mail.text).not.toMatch(/Gitwork/);
  });

  it("says nothing about a trial when there isn't one", () => {
    const mail = renderWelcomeEmail({
      identity,
      firstName: null,
      actionUrl: "https://foundry.test/invite/tok",
      actionLabel: "Create your account",
      appOrigin: "https://foundry.test",
      now: NOW,
    });
    expect(mail.text).toContain("Hi there,");
    expect(mail.text).not.toMatch(/trial/i);
  });
});
