import { describe, expect, it } from "vitest";
import { htmlToPlainText, stripTags } from "@/lib/strip-tags";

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

describe("htmlToPlainText (§430)", () => {
  const t = (h: string) => htmlToPlainText(h, " ").replace(/\s+/g, " ").trim();
  it("removes script and style elements, including end tags with spaces or attributes", () => {
    expect(t("a<script>x()</script >b<style>p{}</style\t\nbar>c")).toBe("a b c");
  });
  it("loops until no element a pass could have joined is left", () => {
    expect(t("<scr<script>1</script>ipt>2</script>ok")).not.toMatch(/<|>/);
  });
  it("drops an unclosed script with the rest of the page, and any stray <", () => {
    expect(t("words here<script>evil(")).toBe("words here");
    expect(t("a < b")).toBe("a b");
  });
});
