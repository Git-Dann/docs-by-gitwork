import { describe, expect, it } from "vitest";
import { sqlStatements } from "../digest";

describe("sqlStatements", () => {
  it("gives each statement the line it starts on, past comments and dollar quotes", () => {
    const sql = "-- first\ncreate table a (id int);\n\n/* note\n */\ncreate function f() returns int as $$\n select 1; select 2;\n$$ language sql;\ndrop table a;";
    expect(sqlStatements(sql, "m.sql").map((s) => [s.line, s.text.slice(0, 12)])).toEqual([[2, "create table"], [6, "create funct"], [9, "drop table a"]]);
  });

  it("stays fast on a file of many short statements, because it runs inside the web server", () => {
    const started = performance.now();
    expect(sqlStatements("a;\n".repeat(80_000), "m.sql")).toHaveLength(80_000);
    expect(performance.now() - started).toBeLessThan(1_500);
  });
});
