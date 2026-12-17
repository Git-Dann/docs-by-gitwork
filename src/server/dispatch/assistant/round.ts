/**
 * One round of Dispatch's tool calls, with a client switch made first (§400).
 *
 * The model is told to call `switch_client` on its own, then look things up. It doesn't always:
 * asked "how many open tasks on Wedge?" from a chat on After Desk, it called `switch_client` and
 * the board count in the same round. Every call in a round ran at once against the client the
 * round started on, so the count read After Desk's board and the answer called it Wedge's.
 *
 * So a switch in a round runs first, on its own, and the rest of the round runs on the client it
 * moved to: what the model plainly meant. If the switch didn't happen (no such client, or two
 * that match), the rest isn't run at all, because it would read the wrong client. One switch per
 * round: a second is refused.
 */

import type { DispatchScope } from "./scope";
import type { ToolOutcome } from "./tools";

export interface RoundCall {
  name: string;
  input: unknown;
}

export const SWITCH_TOOL = "switch_client";

export async function runRound<S extends DispatchScope>(
  calls: RoundCall[],
  scope: S,
  run: (scope: S, call: RoundCall) => Promise<ToolOutcome>,
  /** The scope the rest of the round runs on after a switch (the loop adds its timezone). */
  adopt: (switched: DispatchScope) => S,
): Promise<ToolOutcome[]> {
  const first = calls.findIndex((c) => c.name === SWITCH_TOOL);
  if (first < 0) return Promise.all(calls.map((c) => run(scope, c)));

  const switched = await run(scope, calls[first]);
  const moved = switched.switchTo && switched.switchTo.client.id !== scope.client.id;
  const next = moved ? adopt(switched.switchTo!) : scope;
  const failed = Boolean(switched.isError);

  return Promise.all(
    calls.map((c, i): Promise<ToolOutcome> => {
      if (i === first) return Promise.resolve(switched);
      if (c.name === SWITCH_TOOL) {
        return Promise.resolve({
          text: `Not run: one switch_client at a time. The chat is on ${next.client.name}.`,
          isError: true,
        });
      }
      if (failed) {
        return Promise.resolve({
          text: `Not run: the switch to another client didn't happen, so this would have looked at ${scope.client.name} instead. Settle which client first.`,
          isError: true,
        });
      }
      return run(next, c);
    }),
  );
}
