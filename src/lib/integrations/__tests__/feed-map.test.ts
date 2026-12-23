import { describe, expect, it } from "vitest";
import { FEED_MAX_ITEMS, idFromTitle, parseFeed } from "../feed-map";

const items = (body: string) => {
  const r = parseFeed(body);
  if ("error" in r) throw new Error(r.error);
  return r;
};

describe("parseFeed", () => {
  it("finds the list wherever it sits, and the fields under their usual names", () => {
    const { items: [a, b] } = items(
      JSON.stringify({
        meta: { tags: [{ id: 1 }] },
        data: {
          results: [
            { ID: 7, Summary: "Fix login", State: { name: "In Progress" }, "Due Date": "2027-01-31", Priority: "High", body: "Broken on iOS", html_url: "https://x.test/7", updated_at: "2026-12-01T00:00:00Z", parent_id: 3 },
            { ID: 8, Summary: "Ship it", completed: true },
          ],
        },
      }),
    );
    expect(a).toMatchObject({ id: "7", url: "https://x.test/7", parentId: "3", fields: { title: "Fix login", status: "DOING", dueDate: "2027-01-31", priority: "HIGH", description: "Broken on iOS" } });
    expect(b.fields.status).toBe("DONE");
  });

  it("reads WordPress's rendered fields as words", () => {
    expect(items('[{"id":1,"title":{"rendered":"<b>New</b> menu"},"content":{"rendered":"<p>Big</p>"}}]').items[0].fields).toMatchObject({ title: "New menu", description: "Big" });
  });

  it("reads a published sheet's CSV, quotes and UK dates included", () => {
    const { items: rows } = items('\uFEFFTask,Status,Due,Done\r\n"Menu, footer",In progress,24/12/2026,\r\nOld thing,,,yes\r\n');
    expect(rows.map((r) => r.fields)).toMatchObject([
      { title: "Menu, footer", status: "DOING", dueDate: "2026-12-24" },
      { title: "Old thing", status: "DONE" },
    ]);
    expect(rows[0].id).toBe(idFromTitle("menu,  FOOTER"));
  });

  it("skips rows with no title or a repeated id, and counts them", () => {
    expect(items('[{"id":1,"name":"A"},{"id":1,"name":"B"},{"id":2}]')).toMatchObject({ skipped: 2, items: [{ id: "1" }] });
  });

  it("stops at its limit and says so", () => {
    const r = items(JSON.stringify(Array.from({ length: FEED_MAX_ITEMS + 5 }, (_, i) => ({ id: i, name: `n${i}` }))));
    expect([r.items.length, r.truncated]).toEqual([FEED_MAX_ITEMS, true]);
  });

  it.each([
    ["", /empty/],
    ["<!doctype html><p>hi", /web page/],
    ['{"a":[', /couldn't be read/],
    ['{"a":1}', /no list/],
    ['[{"x":1}]', /have a title/],
  ])("%j says what's wrong", (body, message) => expect(parseFeed(body)).toEqual({ error: expect.stringMatching(message) }));

  it("isn't fooled by built-in names, or by depth", () => {
    expect(items('[{"__proto__":{"title":"x"},"constructor":"y","title":"Real"}]').items[0].fields.title).toBe("Real");
    let deep = '[{"title":"far down"}]';
    for (let i = 0; i < 40; i++) deep = `{"a":${deep}}`;
    expect(parseFeed(deep)).toHaveProperty("error");
  });
});
