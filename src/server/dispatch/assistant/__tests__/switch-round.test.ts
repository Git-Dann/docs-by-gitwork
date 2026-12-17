import { describe, expect, it } from "vitest";
import { runRound, type RoundCall } from "../round";
import type { DispatchScope } from "../scope";
import type { ToolOutcome } from "../tools";

/**
 * §400: "how many open tasks on Wedge?" asked from a chat on After Desk. The model called
 * switch_client and the board count in one round; both ran on After Desk, so After Desk's count
 * was given as Wedge's. A switch now runs first and the rest of the round follows it.
 */

const scopeOn = (id: string, name: string): DispatchScope =>
  ({ user: { id: "u1", workspaceId: "w1" }, client: { id, name, slug: id }, surface: "web" }) as unknown as DispatchScope;

const AFTER_DESK = scopeOn("after-desk", "After Desk");
const WEDGE = scopeOn("wedge", "Wedge");

function fakeRun(switchResult: (s: DispatchScope) => ToolOutcome) {
  const seen: string[] = [];
  const run = async (scope: DispatchScope, call: RoundCall): Promise<ToolOutcome> => {
    if (call.name === "switch_client") {
      seen.push(`switch@${scope.client.name}`);
      return switchResult(scope);
    }
    seen.push(`${call.name}@${scope.client.name}`);
    return { text: `${call.name} on ${scope.client.name}` };
  };
  return { run, seen };
}

const adopt = (s: DispatchScope) => ({ ...s, timeZone: "Europe/London" }) as DispatchScope;

describe("a client switch in a round (§400)", () => {
  it("runs first, and the lookups beside it read the client it moved to", async () => {
    const { run, seen } = fakeRun(() => ({ text: "Now on Wedge.", switchTo: WEDGE }));
    const out = await runRound(
      [
        { name: "board_summary", input: {} },
        { name: "switch_client", input: { client: "Wedge" } },
        { name: "list_tasks", input: {} },
      ],
      AFTER_DESK,
      run,
      adopt,
    );
    expect(seen[0]).toBe("switch@After Desk");
    expect(out.map((o) => o.text)).toEqual(["board_summary on Wedge", "Now on Wedge.", "list_tasks on Wedge"]);
  });

  it("doesn't run the lookups at all when the switch failed, rather than read the old client", async () => {
    const { run, seen } = fakeRun(() => ({ text: '"Wedgie" isn\'t one of this person\'s clients.', isError: true }));
    const out = await runRound(
      [
        { name: "switch_client", input: { client: "Wedgie" } },
        { name: "board_summary", input: {} },
      ],
      AFTER_DESK,
      run,
      adopt,
    );
    expect(seen).toEqual(["switch@After Desk"]);
    expect(out[1].isError).toBe(true);
    expect(out[1].text).toContain("After Desk");
  });

  it("stays put when already on that client, and refuses a second switch", async () => {
    const { run } = fakeRun(() => ({ text: "Already on After Desk." }));
    const out = await runRound(
      [
        { name: "switch_client", input: { client: "After Desk" } },
        { name: "switch_client", input: { client: "Wedge" } },
        { name: "board_summary", input: {} },
      ],
      AFTER_DESK,
      run,
      adopt,
    );
    expect(out[1].isError).toBe(true);
    expect(out[2].text).toBe("board_summary on After Desk");
  });

  it("runs a round without a switch as before, all at once", async () => {
    const { run, seen } = fakeRun(() => ({ text: "" }));
    const out = await runRound([{ name: "a", input: {} }, { name: "b", input: {} }], WEDGE, run, adopt);
    expect(seen).toEqual(["a@Wedge", "b@Wedge"]);
    expect(out).toHaveLength(2);
  });
});
