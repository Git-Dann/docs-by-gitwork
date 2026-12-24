import { describe, expect, it } from "vitest";
import type { ExternalItem } from "@/lib/integrations/item";
import { cardPeople, itemPeople, matchPeople, peopleChange, takePeople, withPeople } from "@/lib/integrations/people";

const team = [
  { id: "sam", name: "Sam Jones", email: "Sam@Gitwork.test", github: "samj" },
  { id: "kit", name: "Kit Moss", email: "kit@gitwork.test" },
  { id: "lee", name: "Lee", email: "lee@gitwork.test" },
];
const matched = new Map([["1", "sam"], ["2", "kit"]]);
const config = { people: [{ userId: "sam", id: "1", name: "Sam J" }, { userId: "kit", id: "2", name: "Kit" }] };
const item = (one: boolean, ...on: string[]) => withPeople({ id: "e", fields: {}, meta: {}, people: itemPeople(one, on.map((id) => ({ id, name: `Person ${id}` }))) } as unknown as ExternalItem, config);

describe("matching people", () => {
  it("goes by email, then GitHub login, then a full name only one person has", () => {
    expect(matchPeople([{ id: "1", name: "S", email: "sam@gitwork.test" }, { id: "2", name: "kit  MOSS" }, { id: "3", name: "Lee" }], team, [])).toEqual([
      { userId: "sam", id: "1", name: "S" },
      { userId: "kit", id: "2", name: "kit  MOSS" },
    ]);
    expect(matchPeople([{ id: "SamJ", name: "SamJ" }], team, [], true)).toMatchObject([{ userId: "sam", id: "SamJ" }]);
    // A login means nothing anywhere else.
    expect(matchPeople([{ id: "samj", name: "samj" }], team, [])).toEqual([]);
    expect(matchPeople([{ id: "1", name: "Kit Moss" }, { id: "2", name: "Kit Moss" }], team, [])).toEqual([]);
  });

  it("leaves alone what somebody has said, nobody included, and never uses one person twice", () => {
    const there = [{ id: "1", name: "Sam Jones" }, { id: "2", name: "Kit Moss" }];
    expect(matchPeople(there, team, [{ userId: "sam", id: null, name: null, set: true }, { userId: "lee", id: "2", name: "old", set: true }])).toEqual([
      { userId: "sam", id: null, name: null, set: true },
      { userId: "lee", id: "2", name: "Kit Moss", set: true },
    ]);
    // Out of the tool's list for now is not the same as gone.
    expect(matchPeople([], team, [{ userId: "kit", id: "2", name: "Kit" }])).toEqual([{ userId: "kit", id: "2", name: "Kit" }]);
  });
});

describe("who's on it, as a field", () => {
  it("only says who is matched, in one order", () => {
    expect(item(false, "9", "2", "1").fields.assignee).toBe("1,2");
    expect(item(true, "9").fields.assignee).toBeNull();
    expect(cardPeople(["kit", "lee", "sam"], matched, false, null)).toBe("1,2");
    expect(cardPeople(["lee"], matched, false, null)).toBeNull();
    // Room for one: whichever of them it was with.
    expect(cardPeople(["kit", "sam"], matched, true, "2")).toBe("2");
  });

  it("takes theirs without losing anybody the tool doesn't know", () => {
    expect(takePeople(["sam", "lee"], matched, false, "1", "2")).toEqual(["lee", "kit"]);
    expect(takePeople(["sam", "kit", "lee"], matched, true, "1", null)).toEqual(["kit", "lee"]);
  });
});

describe("changing it there", () => {
  it("adds and takes off only people we know", () => {
    expect(peopleChange(item(false, "9", "1"), "2", "Trello")).toEqual({ add: ["2"], remove: ["1"] });
    expect(peopleChange(item(true, "1"), "2", "Jira")).toEqual({ add: ["2"], remove: ["1"] });
    expect(peopleChange(item(true, "1"), null, "Jira")).toEqual({ add: [], remove: ["1"] });
  });

  it("never takes an item from somebody of theirs where there's room for one", () => {
    expect(peopleChange(item(true, "9"), "1", "Jira")).toEqual({ why: "In Jira this is with Person 9, who isn't matched to anyone here. Change it in Jira." });
    expect(peopleChange(item(true, "9"), null, "Jira")).toEqual({ add: [], remove: [] });
    // GitLab with several on it: one change would replace the lot.
    for (const to of [null, "2"]) expect(peopleChange(item(true, "1", "9"), to, "GitLab")).toHaveProperty("why");
  });
});
