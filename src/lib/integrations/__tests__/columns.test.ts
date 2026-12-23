import { describe, expect, it } from "vitest";
import { integrationSettingsSchema } from "@/server/validators";
import { parseChoices } from "../columns";
import { columnByName, parseFeed, rowItem } from "../feed-map";

const items = (body: string, choices = {}) => {
  const r = parseFeed(body, choices);
  if ("error" in r) throw new Error(r.error);
  return r.items;
};

describe("columns the team chose (§481)", () => {
  const csv = "id,title,Status,Real status,Notes\n1,A,Done,Doing,x\n2,B,Done,,y\n";

  it("wins over a name we know, blank or not", () => {
    expect(items(csv).map((i) => i.fields.status)).toEqual(["DONE", "DONE"]);
    expect(items(csv, { status: "Real status" }).map((i) => i.fields.status)).toEqual(["DOING", "TODO"]);
  });

  it("isn't then read as something else too", () => {
    const [a] = items("title,Stage,State\nA,High,Doing\n", { priority: "Stage" });
    expect(a.fields).toMatchObject({ priority: "HIGH", status: "DOING" });
    expect(columnByName("status", { columns: [{ name: "Stage", kind: "other" }, { name: "State", kind: "other" }] }, { priority: "Stage" })).toBe("State");
  });

  it("says nothing at all about a field it was told not to read", () => {
    const [a] = items(csv, { status: null, description: null });
    expect(Object.keys(a.fields).sort()).toEqual(["dueDate", "priority", "title"]);
    // The tool's own idea of the status isn't a way round that.
    expect(rowItem({}, { id: "1", title: "A", status: "Done", due: "2027-01-01" }, { status: null, due: null })!.fields).not.toHaveProperty("status");
    expect(items("title,Sprint\nA,1\n", { release: null })[0].releaseId).toBeUndefined();
  });

  it("is found by name again once the column has gone, and JSON's missing cells aren't that", () => {
    expect(items(csv, { status: "Gone" })[0].fields.status).toBe("DONE");
    expect(items('[{"title":"A","state":"Done","Real":"Doing"},{"title":"B","state":"Done"}]', { status: "Real" }).map((i) => i.fields.status)).toEqual(["DOING", "TODO"]);
  });

  it("keeps only answers that make sense", () => {
    expect(parseChoices({ columns: { status: "A", due: null, priority: 4, nonsense: "B" } })).toEqual({ status: "A", due: null });
    expect(parseChoices(null)).toEqual({});
    expect(integrationSettingsSchema.safeParse({ columns: { status: " Odd name ", due: null } }).data).toEqual({ columns: { status: " Odd name ", due: null } });
    for (const columns of [{ status: "A", due: "A" }, { nonsense: "A" }, { status: "" }]) expect(integrationSettingsSchema.safeParse({ columns }).success).toBe(false);
  });
});
