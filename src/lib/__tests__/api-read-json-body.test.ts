import { describe, expect, it } from "vitest";
import { readJsonBody } from "../api";

describe("readJsonBody", () => {
  it("reads a JSON error body", async () => {
    const res = new Response(JSON.stringify({ error: "Nope" }), { status: 400 });
    expect(await readJsonBody(res)).toEqual({ error: "Nope" });
  });
  it("gives null for an HTML error page (an nginx 502 or 413), not a parse error", async () => {
    const res = new Response("<html><body>502 Bad Gateway</body></html>", { status: 502 });
    expect(await readJsonBody(res)).toBeNull();
  });
  it("still throws when a successful response is not JSON", async () => {
    const res = new Response("<html></html>", { status: 200 });
    await expect(readJsonBody(res)).rejects.toThrow();
  });
});
