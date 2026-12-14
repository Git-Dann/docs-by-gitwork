// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MenuEntries } from "../../../../vendor/docx-editor/packages/react/src/components/ui/MenuDropdown";

/**
 * Press's Insert menu is short and grouped: headings between the groups, and anything with
 * variants behind an arrow (a submenu), as Field, Shape and Break are (§347).
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement | null = null;
afterEach(() => {
  host?.remove();
  host = null;
});

describe("menu headings and plain-entry submenus", () => {
  it("renders a heading as text, not a menu item, and a children list behind an arrow", async () => {
    const pick = vi.fn();
    const close = vi.fn();
    host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        <MenuEntries
          onClose={close}
          items={[
            { label: "Ready-made", heading: true },
            { icon: "edit_note", label: "Signature", children: [{ label: "Both parties", onClick: pick }] },
          ]}
        />,
      );
    });
    const items = [...host.querySelectorAll('[role="menuitem"]')].map((b) => b.textContent);
    expect(items).toEqual(["Signature"]);
    expect(host.textContent).toContain("Ready-made");

    const row = host.querySelector('[aria-haspopup="menu"]')!.parentElement!;
    await act(async () => {
      row.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    });
    const sub = host.querySelector('[role="menu"][aria-label="Signature"]');
    expect(sub?.textContent).toContain("Both parties");
    await act(async () => {
      (sub!.querySelector('[role="menuitem"]') as HTMLButtonElement).click();
    });
    expect(pick).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    root.unmount();
  });
});

describe("the Insert menu's shape", () => {
  const titleBar = readFileSync(join(process.cwd(), "vendor/docx-editor/packages/react/src/components/TitleBar.tsx"), "utf8");
  const insert = titleBar.slice(titleBar.indexOf("const insertItems"), titleBar.indexOf("const toolsItems"));
  const press = readFileSync(join(process.cwd(), "src/components/docs-suite/press-editor.tsx"), "utf8");

  it("is three headed groups, with page and section breaks behind one Break arrow", () => {
    expect(insert.match(/menuHeading\(/g)).toHaveLength(3);
    expect(insert).toContain("t('toolbar.insertBreak')");
    expect(insert).not.toMatch(/label: t\('toolbar\.sectionBreak'\),\s*disabled/);
  });

  it("puts Foundry's covers, signatures and house blocks behind one arrow each", () => {
    expect(press).toMatch(/label: "Cover",\s*children:/);
    expect(press).toMatch(/label: "Signature",\s*children:/);
    expect(press).toMatch(/label: "House block",\s*children:/);
    expect(press).not.toContain("`Cover: ${");
  });
});
