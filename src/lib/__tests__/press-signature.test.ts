import { describe, expect, it } from "vitest";

import { houseBlockHtml, PRESS_HOUSE_BLOCKS } from "@/lib/press-house-blocks";
import { docxText, rolesInText, signatureBlockHtml, signTag } from "@/lib/press-signature";
import { checkHouseStyle } from "@/lib/press-style-check";

describe("signature fields (§344)", () => {
  it("writes a DocuSeal text tag, and a role can't break out of it", () => {
    expect(signTag("Client signature", "Client", "signature")).toBe("{{Client signature;role=Client;type=signature}}");
    expect(signTag("x", "A;type=text}}", "date")).toBe("{{x;role=A type text;type=date}}");
  });

  it("reads the roles a document asks for, once each, in order", () => {
    const text = `${signatureBlockHtml("both")} and {{Witness sig;role=Witness;type=signature}} {{again;role=client;type=text}}`;
    expect(rolesInText(text)).toEqual(["Company", "Client", "Witness"]);
    expect(rolesInText("no fields {{here}}")).toEqual([]);
  });

  it("reads a tag the docx split across runs", () => {
    const xml = `<w:p><w:r><w:t>{{Client sig;ro</w:t></w:r><w:r><w:t xml:space="preserve">le=Client;type=signature}}</w:t></w:r></w:p><w:p><w:r><w:t>R&amp;D</w:t></w:r></w:p>`;
    expect(rolesInText(docxText(xml))).toEqual(["Client"]);
    expect(docxText(xml)).toContain("R&D");
  });

  it("one party's block asks for that party alone", () => {
    expect(rolesInText(signatureBlockHtml("client"))).toEqual(["Client"]);
    expect(rolesInText(signatureBlockHtml("company"))).toEqual(["Company"]);
  });
});

describe("house blocks", () => {
  it("every block is HTML with only bracketed placeholders, and no em dash or 'free'", () => {
    for (const { value } of PRESS_HOUSE_BLOCKS) {
      const html = houseBlockHtml(value);
      expect(html).toMatch(/^</);
      expect(html).not.toContain("—");
      expect(html).not.toMatch(/\bfree\b/i);
      expect(html).toContain("[");
    }
  });

  it("a price table reads excluding VAT, on a 2px rule", () => {
    expect(houseBlockHtml("totals")).toContain("Total, excluding VAT");
    expect(houseBlockHtml("totals")).toContain("border-top:2px solid");
  });
});

describe("the house style check", () => {
  it("finds em dashes, 'free', placeholders and US spelling, in order", () => {
    const text = "Audit — free. Fill [verify] then optimize the color.";
    expect(checkHouseStyle(text).map((i) => i.kind)).toEqual(["em-dash", "free", "placeholder", "us-spelling", "us-spelling"]);
  });

  it("leaves 'feel free', 'free of', free-text and signature fields alone", () => {
    const text = "Feel free to call. Free of charge. Free from defects. Free to disclose. A royalty-free licence. A free-text field. {{Client sig;role=Client;type=signature}}";
    expect(checkHouseStyle(text)).toEqual([]);
  });

  it("one tagline may repeat; a second, different one is flagged", () => {
    const once = "From prompt to production. ... From prompt to production.";
    expect(checkHouseStyle(once)).toEqual([]);
    const two = "From prompt to production. Fixed scope. Fixed price. Fixed timeline.";
    const issues = checkHouseStyle(two);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.found).toBe("Fixed scope. Fixed price. Fixed timeline");
  });
});

describe("reading the editor's text", () => {
  it("maps each character to its position, a paragraph at a time", async () => {
    const { textWithPositions } = await import("@/lib/press-style-check");
    const text = (t: string) => ({ isText: true, isTextblock: false, text: t, nodeSize: t.length, descendants() {}, forEach() {} });
    const para = (...kids: ReturnType<typeof text>[]) => {
      const size = kids.reduce((n, k) => n + k.nodeSize, 0) + 2;
      return {
        isText: false,
        isTextblock: true,
        nodeSize: size,
        descendants() {},
        forEach(f: (n: unknown, o: number) => void) {
          let o = 0;
          for (const k of kids) {
            f(k, o);
            o += k.nodeSize;
          }
        },
      };
    };
    const a = para(text("Hi "), text("[x]"));
    const b = para(text("ok"));
    const doc = {
      isText: false,
      isTextblock: false,
      nodeSize: 0,
      forEach() {},
      descendants(f: (n: unknown, p: number) => boolean | void) {
        f(a, 0);
        f(b, a.nodeSize);
      },
    };
    const read = textWithPositions(doc as never);
    expect(read.text).toBe("Hi [x]\nok\n");
    expect(read.positions[3]).toBe(4); // "[" sits after "Hi " inside the first paragraph
    expect(read.positions[7]).toBe(a.nodeSize + 1); // "o" opens the second
  });
});

describe("the Insert entries' icons", () => {
  it("every icon is one the editor draws, or the menu shows a blank", async () => {
    const { readFileSync } = await import("node:fs");
    const icons = readFileSync("vendor/docx-editor/packages/react/src/components/ui/Icons.tsx", "utf8");
    for (const icon of ["edit_note", ...PRESS_HOUSE_BLOCKS.map((b) => b.icon)]) expect(icons).toMatch(new RegExp(`^  ${icon}:`, "m"));
  });
});
