import { describe, expect, it } from "vitest";
import { compareWork, groupOf, workWhy, type WorkTask } from "../client-work";

const NOW = new Date("2026-12-24T09:00:00Z");
const at = (d: string) => new Date(`${d}T00:00:00Z`);
const task = (over: Partial<WorkTask> = {}): WorkTask => ({ status: "TODO", dueDate: null, startedAt: null, blockedReason: null, blockedAt: null, blockedResponseAt: null, ...over });
const why = (over: Partial<WorkTask>) => {
  const g = groupOf(task(over), NOW);
  return g && [g.group, workWhy(g)];
};

describe("what needs a look (§482)", () => {
  it("puts each task in one group, and says why", () => {
    expect(why({})).toBeNull();
    expect(why({ status: "DONE", dueDate: at("2026-12-01"), blockedReason: "Key?" })).toBeNull();
    expect(why({ dueDate: at("2026-12-23") })).toEqual(["late", "1 day late"]);
    expect(why({ dueDate: at("2026-12-24") })).toEqual(["soon", "Due today"]);
    expect(why({ dueDate: at("2026-12-25") })).toEqual(["soon", "Due tomorrow"]);
    expect(why({ dueDate: at("2026-12-30") })).toEqual(["soon", "Due in 6 days"]);
    expect(why({ dueDate: at("2026-12-31") })).toBeNull();
    expect(why({ status: "DOING", startedAt: at("2026-12-19") })).toEqual(["stuck", "In progress 5 days"]);
    expect(why({ status: "DOING", startedAt: at("2026-12-20") })).toBeNull();
  });

  it("counts a task waiting on the client there, late or not, until they answer", () => {
    const asked = { blockedReason: "Which logo?", blockedAt: at("2026-12-21"), dueDate: at("2026-12-22") };
    expect(why(asked)).toEqual(["waiting", "Waiting 3 days, 2 days late"]);
    expect(why({ ...asked, blockedResponseAt: new Date("2026-12-24T08:00:00Z") })).toEqual(["replied", "Replied today, 2 days late"]);
    expect(why({ blockedReason: "Which logo?" })).toEqual(["waiting", "Asked today"]);
  });

  it("lists replies first, the longest late first, and the soonest due first", () => {
    const rows = [
      { group: "soon", days: 4 },
      { group: "late", days: 2 },
      { group: "soon", days: 0 },
      { group: "replied", days: 0 },
      { group: "late", days: 9 },
    ] as const;
    expect([...rows].sort(compareWork).map((r) => `${r.group} ${r.days}`)).toEqual(["replied 0", "late 9", "late 2", "soon 0", "soon 4"]);
  });
});
