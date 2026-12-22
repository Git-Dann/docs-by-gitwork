/**
 * §430: switching chat mid-answer (New chat, an earlier chat, another client) left the old
 * stream writing into the new chat and `busy` stuck on. The panel needs a live browser and
 * a session to render, so this pins the wiring: the fetch is abortable, every way of
 * switching aborts it, and events from a stale stream are dropped.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const src = readFileSync(join(__dirname, "..", "dispatch-panel.tsx"), "utf8");
const body = (start: string) => src.slice(src.indexOf(start), src.indexOf(start) + 400);

describe("Dispatch panel: switching chat stops the stream", () => {
  it("passes an abort signal to the chat fetch", () => {
    expect(src).toMatch(/fetch\("\/api\/dispatch\/chat",[\s\S]{0,800}signal: stream\.controller\.signal/);
  });
  it("New chat and an earlier chat both stop the stream first", () => {
    expect(body("const reset = useCallback(")).toContain("stopStream();");
    expect(body("async function loadConversation(")).toContain("stopStream();");
  });
  it("aborts on unmount", () => {
    expect(src).toContain("useEffect(() => () => streamRef.current?.controller.abort(), [])");
  });
  it("ignores events, errors and busy from a stream that isn't current", () => {
    expect(src).toContain("if (done || !live()) break;");
    expect(src).toContain("if (!event || dataLine === undefined || !live()) continue;");
    expect(src).toMatch(/if \(live\(\)\) setItems\(\(prev\) => \[\.\.\.prev, \{ type: "notice"/);
    expect(src).toMatch(/if \(live\(\)\) \{\s*streamRef\.current = null;\s*setBusy\(false\);/);
  });
});
