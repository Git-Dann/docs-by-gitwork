import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Inside a client's wiki the URL hash is the page (`#design-system`). The design system's jump nav
 * used plain `#ds-logo` links, so any click set the hash to something the wiki doesn't know and it
 * fell back to the dashboard (Dan, 10 Dec 2026: "I clicked logo, it kicked me back", §279). The
 * links now scroll in place and cancel the default.
 */
const src = readFileSync(join(process.cwd(), "src/components/clients/design-system/design-system-viewer.tsx"), "utf8");

describe("design system jump nav", () => {
  it("scrolls in place instead of changing the URL hash", () => {
    const nav = src.slice(src.indexOf('<nav className="sticky'), src.indexOf("</nav>"));
    expect(nav).toContain("e.preventDefault()");
    expect(nav).toContain("scrollIntoView");
  });
});
