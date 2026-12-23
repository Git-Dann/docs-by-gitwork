/**
 * The web chat's stream: a browser that leaves mid-answer must not break the turn (its answer is
 * still stored), and an unexpected error reaches the browser as a plain line, not its message.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/auth/effective-user", () => ({ requireAuthedUser: vi.fn(async () => ({ id: "u", workspaceId: "ws" })) }));
vi.mock("@/server/dispatch/assistant/access-gate", () => ({ assertAssistantAvailable: vi.fn(async () => undefined) }));
vi.mock("@/server/dispatch/assistant/store", () => ({ getOwnConversation: vi.fn() }));
vi.mock("@/server/dispatch/assistant/scope", () => ({
  openScope: vi.fn(async () => ({ client: { id: "c1" } })),
  DispatchAccessError: class DispatchAccessError extends Error {},
}));
const turn = vi.hoisted(() => ({ impl: null as null | ((args: { emit: { text: (d: string) => void } }) => Promise<unknown>) }));
vi.mock("@/server/dispatch/assistant/loop", () => ({
  runTurn: vi.fn((args: { emit: { text: (d: string) => void } }) => turn.impl!(args)),
  DispatchLimitError: class DispatchLimitError extends Error {},
}));

const { POST } = await import("../route");
const { DispatchLimitError } = await import("@/server/dispatch/assistant/loop");

const request = () =>
  new Request("http://x.test/api/dispatch/chat", { method: "POST", body: JSON.stringify({ question: "Hi", clientSlug: "acme" }) });

async function readAll(res: Response): Promise<string> {
  return new Response(res.body).text();
}

beforeEach(() => vi.clearAllMocks());

describe("POST /api/dispatch/chat stream", () => {
  it("keeps the turn running after the browser goes away, without throwing", async () => {
    let finished = false;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    turn.impl = async ({ emit }) => {
      emit.text("first");
      await gate;
      // The browser has gone by now: these must be no-ops, not throws.
      emit.text("second");
      emit.text("third");
      finished = true;
      return {};
    };
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await POST(request());
    const reader = res.body!.getReader();
    await reader.read();
    await reader.cancel();
    release();
    await vi.waitFor(() => expect(finished).toBe(true));
    // Give the finally block its turn: closing a cancelled stream must not throw either.
    await new Promise((r) => setTimeout(r, 0));
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it("sends a plain line for an unexpected error, and logs the real one", async () => {
    turn.impl = async () => {
      throw new Error('relation "DispatchMessage" does not exist at db:5432');
    };
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const text = await readAll(await POST(request()));
    expect(text).not.toContain("db:5432");
    expect(text).toContain("Something went wrong answering that.");
    expect(text).toContain("event: done");
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });

  it("still passes Dispatch's own refusals through as written", async () => {
    turn.impl = async () => {
      throw new DispatchLimitError("You've asked a lot this hour.");
    };
    const text = await readAll(await POST(request()));
    expect(text).toContain("You've asked a lot this hour.");
  });
});
