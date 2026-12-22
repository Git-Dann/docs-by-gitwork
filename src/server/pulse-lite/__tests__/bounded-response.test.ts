import { describe, expect, it } from "vitest";
import { boundedResponse } from "../url-guard";

/** A body that never ends: one 1 KB chunk after another, for ever. */
function endless(): ReadableStream<Uint8Array> {
  const chunk = new Uint8Array(1024).fill(97);
  return new ReadableStream({
    pull(controller) {
      controller.enqueue(chunk);
    },
  });
}

describe("boundedResponse", () => {
  it("ends a body that never stops at the size cap", async () => {
    const text = await boundedResponse(new Response(endless()), 10_000, 5_000).text();
    expect(text.length).toBe(10_000);
  });

  it("ends a body that trickles for ever at the time cap", async () => {
    const slow = new ReadableStream<Uint8Array>({
      async pull(controller) {
        await new Promise((r) => setTimeout(r, 20));
        controller.enqueue(new Uint8Array([97]));
      },
    });
    const started = Date.now();
    await boundedResponse(new Response(slow), 1_000_000, 150).text();
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("leaves a small body, its status and its headers as they were", async () => {
    const res = boundedResponse(new Response("hello", { status: 404, headers: { "x-a": "1" } }));
    expect(res.status).toBe(404);
    expect(res.headers.get("x-a")).toBe("1");
    expect(await res.text()).toBe("hello");
  });
});
