// @vitest-environment jsdom
/** The candidate's assessment: a step takes one answer, so nothing may leave them stuck on one they've sent. */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PublicVetSession } from "@/types/devsignal";
import { VetFlow } from "../vet-flow";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let session: Partial<PublicVetSession>;
let posts: Array<{ status: number; body: unknown }>;
let reads: number;
let root: Root;
let host: HTMLElement;

const base = {
  token: "tok", status: "RUNNING", submitted: false, detailsLocked: false, consentGiven: true, githubConnected: true, expired: false,
  candidate: { name: "Ali", githubHandle: "ali", primaryStack: "TS" },
  notice: { contactEmail: "privacy@example.com", summary: [], explanation: [], consentItems: [], humanStatement: "" },
  challenge: { id: "c", title: "T", tests: [], testCount: 0, starterCode: "", timeLimitSec: 60 },
  challengeSubmitted: true, starterFixture: null, starterFluencySubmitted: false,
  videoQuestion: "Tell us", canRecord: false, videoSubmitted: false, identitySubmitted: false,
} as unknown as PublicVetSession;

const text = () => host.textContent ?? "";
const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(label));
const click = (label: string) => act(async () => button(label)!.click());

async function open(over: Partial<PublicVetSession>) {
  session = { ...base, ...over };
  await act(async () => root.render(<VetFlow token="tok" />));
}
async function type(value: string) {
  const box = host.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, value);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  posts = [];
  reads = 0;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
    if (init?.method && init.method !== "GET") {
      const next = posts.shift() ?? { status: 200, body: { ok: true } };
      return new Response(JSON.stringify(next.body), { status: next.status });
    }
    reads += 1;
    if (reads > 1) return new Response("{}", { status: 500 }); // Every re-read fails.
    return new Response(JSON.stringify({ session }), { status: 200 });
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("the candidate's assessment", () => {
  it("a step already handed in says so and carries on, rather than showing the form again", async () => {
    await open({});
    expect(text()).toContain("A quick intro");
    await click("Back"); // Starter task, which this one doesn't have.
    await click("Back");
    expect(text()).toContain("You've done this one.");
    expect(button("Submit solution")).toBeUndefined();
  });

  it("moves on when the answer was already in, even if re-reading the session fails", async () => {
    posts = [{ status: 409, body: { error: "You've already submitted this step." } }];
    await open({});
    await type("A long enough answer about a project I shipped last year, and what I would change.".repeat(3));
    await click("Submit");
    expect(text()).toContain("Confirming who you are");
  });

  it("shows the server's own reason when an answer is refused, and stays put", async () => {
    posts = [{ status: 503, body: { error: "Try again, or type your answer instead." } }];
    await open({});
    await type("A long enough answer about a project I shipped last year, and what I would change.".repeat(3));
    await click("Submit");
    expect(text()).toContain("Try again, or type your answer instead.");
    expect(text()).toContain("A quick intro");
  });

  it("offers no recorder when nothing could transcribe it", async () => {
    await open({});
    expect(button("Record")).toBeUndefined();
  });

  it("the last page names what was skipped, instead of saying it's complete", async () => {
    await open({ videoSubmitted: true });
    await click("Skip");
    expect(text()).toContain("Nearly there.");
    expect(text()).toContain("identity");
  });
});
