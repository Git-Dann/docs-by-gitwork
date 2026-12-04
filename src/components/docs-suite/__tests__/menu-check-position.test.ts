/**
 * The tick moves to the end, and nothing else is touched.
 *
 * Driven against real DOM nodes shaped like the editor's own menu items — an <svg> icon followed
 * by a <span> label — because the whole fix rests on where the tick lives in that markup (§216).
 */
// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";

import { moveTickToEnd, startMenuTickNormaliser } from "@/components/docs-suite/menu-check-position";

function menuItem(label: string): HTMLElement {
  const item = document.createElement("button");
  item.setAttribute("role", "menuitem");
  item.appendChild(document.createElementNS("http://www.w3.org/2000/svg", "svg"));
  const span = document.createElement("span");
  span.textContent = label;
  item.appendChild(span);
  return item;
}

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("moveTickToEnd", () => {
  it("moves a leading tick to the end of the label", () => {
    const item = menuItem("✓ Theme: match system");

    expect(moveTickToEnd(item)).toBe(true);
    expect(item.querySelector("span")?.textContent).toBe("Theme: match system ✓");
  });

  it("leaves an unticked item exactly as it is", () => {
    const item = menuItem("Theme: dark");

    expect(moveTickToEnd(item)).toBe(false);
    expect(item.querySelector("span")?.textContent).toBe("Theme: dark");
  });

  it("does not run twice on the same item", () => {
    const item = menuItem("✓ Theme: match system");
    moveTickToEnd(item);
    moveTickToEnd(item);

    expect(item.querySelector("span")?.textContent).toBe("Theme: match system ✓");
  });

  it("ignores a tick that is not at the start", () => {
    const item = menuItem("Show ✓ marks");

    expect(moveTickToEnd(item)).toBe(false);
    expect(item.querySelector("span")?.textContent).toBe("Show ✓ marks");
  });
});

describe("the observer", () => {
  it("fixes a menu that opens after it starts", async () => {
    // The menus are portalled and rebuilt on every open, so a one-off pass at mount would only
    // ever catch a menu that was already showing.
    const stop = startMenuTickNormaliser();

    const menu = document.createElement("div");
    menu.appendChild(menuItem("✓ Theme: match system"));
    document.body.appendChild(menu);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(menu.querySelector("span")?.textContent).toBe("Theme: match system ✓");
    stop();
  });

  it("stops watching once it is stopped", async () => {
    const stop = startMenuTickNormaliser();
    stop();

    const menu = document.createElement("div");
    menu.appendChild(menuItem("✓ Theme: match system"));
    document.body.appendChild(menu);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(menu.querySelector("span")?.textContent).toBe("✓ Theme: match system");
  });
});
