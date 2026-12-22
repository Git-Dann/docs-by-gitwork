import { describe, expect, it } from "vitest";
import { stripTags } from "@/lib/strip-tags";

describe("stripTags (§430)", () => {
  it("removes ordinary tags", () => {
    expect(stripTags("<p>Hello <b>there</b></p>")).toBe("Hello there");
    expect(stripTags("Dan Lindsay <dan@example.com>")).toBe("Dan Lindsay ");
  });
  it("leaves no tag behind when tags are nested or split", () => {
    expect(stripTags("<scr<b>ipt>alert(1)</script>")).toBe("alert(1)");
    expect(stripTags("<<script>script>x")).not.toMatch(/<script/i);
  });
  it("uses the replacement given", () => {
    expect(stripTags("a<br>b", " ")).toBe("a b");
  });
  it("leaves a lone angle bracket alone", () => {
    expect(stripTags("1 < 2")).toBe("1 < 2");
    expect(stripTags("3 > 2")).toBe("3 > 2");
  });
});
