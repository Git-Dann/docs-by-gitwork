import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Portal's Add client, Add lead and New onboarding link dialogs were hand-rolled: their own
 * backdrop, a NEW CLIENT strip plus a second "Add client" heading, no Escape or focus trap, and a
 * Slack channel name that wrapped mid-word. Dan: "this pop up is not a house one" (§278). They
 * now use the shared Modal, which carries the header, close button and keyboard handling.
 */
const src = readFileSync(join(process.cwd(), "src/components/clients/client-management.tsx"), "utf8");

describe("Portal's dialogs", () => {
  it("use the shared Modal, not a hand-rolled backdrop", () => {
    expect(src).not.toContain("app-dialog-backdrop");
    for (const title of ['title="Add client"', 'title="Add lead"', 'title="New onboarding link"']) {
      expect(src, title).toContain(title);
    }
  });

  it("drop the shouted strip labels the Modal header replaces", () => {
    for (const label of ["NEW CLIENT", "NEW LEAD", "NEW ONBOARDING LINK"]) {
      expect(src, label).not.toContain(`>${label}<`);
    }
  });

  it("never break a Slack channel name mid-word", () => {
    const pill = src.slice(src.indexOf("function SlackChannelName"), src.indexOf("function SlackChannelName") + 600);
    expect(pill).toContain("whitespace-nowrap");
  });
});
