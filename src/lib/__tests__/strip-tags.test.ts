import { describe, expect, it } from "vitest";
import { stripScriptsAndStyles, stripTags } from "@/lib/strip-tags";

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

describe("stripScriptsAndStyles (§430)", () => {
  it("removes script and style elements, including end tags with spaces or attributes", () => {
    expect(stripScriptsAndStyles("a<script>x()</script >b<style>p{}</style\t\nbar>c")).toBe("abc");
  });
  it("loops until no element a pass could have joined is left", () => {
    expect(stripScriptsAndStyles("<scr<script>1</script>ipt>2</script>ok")).toBe("ok");
  });
});
