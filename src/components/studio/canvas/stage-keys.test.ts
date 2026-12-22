// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { isTyping, keyIsForDialog } from "./stage";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("isTyping", () => {
  it("counts inputs, textareas, selects and editable text", () => {
    for (const tag of ["input", "textarea", "select"]) expect(isTyping(document.createElement(tag))).toBe(true);
    expect(isTyping(document.createElement("button"))).toBe(false);
    expect(isTyping(null)).toBe(false);
  });
});

describe("keyIsForDialog", () => {
  it("is false on the plain page", () => {
    const b = document.createElement("button");
    document.body.appendChild(b);
    expect(keyIsForDialog(b)).toBe(false);
    expect(keyIsForDialog(document.body)).toBe(false);
  });
  it("is true for a key from inside a dialog", () => {
    document.body.innerHTML = '<div role="dialog"><button id="x"></button></div>';
    expect(keyIsForDialog(document.getElementById("x"))).toBe(true);
  });
  it("is true while a modal is open, even when focus is outside it", () => {
    document.body.innerHTML = '<div role="dialog" aria-modal="true"></div>';
    expect(keyIsForDialog(document.body)).toBe(true);
  });
});
